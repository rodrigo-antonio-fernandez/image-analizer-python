"""PaddleOCR wrapper with two-pass low-contrast escalation.

Responsibilities:
- Hold PaddleOCR instances loaded once at process startup (loading per request
  would be unusably slow).
- Two engines: a DEFAULT one (standard detection params) and an AGGRESSIVE one
  (lower det_db_box_thresh / higher unclip) for low-contrast panels. The default
  pass runs first; only if it returns too few regions do we retry with the
  aggressive engine and keep whichever found more. This recovers light-on-dark
  regulatory panels (which the default params miss entirely) without adding noise
  or cost to normal images.
- Serialize access with per-engine locks: a PaddleOCR instance is NOT thread-safe.
- Light preprocessing: decode, fix EXIF orientation, downscale only if the long
  side exceeds `max_lado_largo_px` (never upscale; never over-reduce — small
  regulatory print must survive).

Pinned API: paddleocr==2.7.3 (PaddleOCR(use_angle_cls=True, lang='latin'),
.ocr(img, cls=True)). PaddleOCR 3.x renamed params and the call; if you bump the
version, this is the file to change.

Aggressive detection params are tunable via env:
  OCR_DET_DB_BOX_THRESH      (default 0.3)
  OCR_DET_DB_THRESH          (default 0.2)
  OCR_DET_DB_UNCLIP_RATIO    (default 2.0)
  OCR_ESCALATION_MIN_REGIONES (default 1 — escalate when default pass <= this)
"""

from __future__ import annotations

import base64
import binascii
import io
import os
import threading
from typing import List, Tuple

import numpy as np
from PIL import Image, ImageOps

from escalation import elegir_regiones, necesita_escalar
from schemas import RegionOcr

# Module-level singletons, populated by init_engine() at app startup.
_ocr_default = None
_ocr_agresivo = None
_lock_default = threading.Lock()
_lock_agresivo = threading.Lock()

_BOX_THRESH = float(os.getenv("OCR_DET_DB_BOX_THRESH", "0.3"))
_DB_THRESH = float(os.getenv("OCR_DET_DB_THRESH", "0.2"))
_UNCLIP_RATIO = float(os.getenv("OCR_DET_DB_UNCLIP_RATIO", "2.0"))
_ESCALATION_MIN = int(os.getenv("OCR_ESCALATION_MIN_REGIONES", "1"))


class OcrError(Exception):
    """Raised when an image cannot be decoded or OCR fails."""


def init_engine() -> None:
    """Load both PaddleOCR engines once. Call from the FastAPI lifespan startup."""
    global _ocr_default, _ocr_agresivo
    if _ocr_default is not None:
        return
    # Imported lazily so importing this module (e.g. in tests) does not pull in
    # the heavy paddle runtime.
    from paddleocr import PaddleOCR

    _ocr_default = PaddleOCR(use_angle_cls=True, lang="latin", show_log=False)
    _ocr_agresivo = PaddleOCR(
        use_angle_cls=True,
        lang="latin",
        show_log=False,
        det_db_box_thresh=_BOX_THRESH,
        det_db_thresh=_DB_THRESH,
        det_db_unclip_ratio=_UNCLIP_RATIO,
    )


def _decode_image(imagen_base64: str) -> Image.Image:
    raw = imagen_base64.strip()
    # Tolerate a data URL prefix: data:image/png;base64,XXXX
    if raw.startswith("data:"):
        comma = raw.find(",")
        if comma != -1:
            raw = raw[comma + 1 :]
    try:
        data = base64.b64decode(raw, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise OcrError(f"Invalid base64 image data: {exc}") from exc
    try:
        img = Image.open(io.BytesIO(data))
        img.load()
    except Exception as exc:  # PIL raises a variety of errors for bad images
        raise OcrError(f"Could not decode image: {exc}") from exc
    # Respect EXIF orientation, then drop alpha → RGB.
    img = ImageOps.exif_transpose(img)
    return img.convert("RGB")


def _maybe_downscale(img: Image.Image, max_lado_largo_px: int) -> Image.Image:
    lado_largo = max(img.size)
    if lado_largo <= max_lado_largo_px:
        return img
    escala = max_lado_largo_px / float(lado_largo)
    nuevo = (max(1, round(img.width * escala)), max(1, round(img.height * escala)))
    return img.resize(nuevo, Image.LANCZOS)


def _to_unit_confidence(score: float) -> float:
    # PaddleOCR returns 0..1 already; clamp defensively.
    if score < 0.0:
        return 0.0
    if score > 1.0:
        return 1.0
    return float(score)


def _run_engine(engine, lock: threading.Lock, arr: np.ndarray) -> List[RegionOcr]:
    with lock:
        resultado = engine.ocr(arr, cls=True)

    regiones: List[RegionOcr] = []
    # paddleocr 2.7 returns [ [ [bbox, (texto, score)], ... ] ] — one list per
    # image; we pass a single image. An image with no text yields [None] or [[]].
    if resultado and resultado[0]:
        for linea in resultado[0]:
            bbox_raw, (texto, score) = linea[0], linea[1]
            if not texto:
                continue
            bbox = tuple((float(p[0]), float(p[1])) for p in bbox_raw)
            regiones.append(
                RegionOcr(
                    texto=str(texto),
                    confianza=_to_unit_confidence(float(score)),
                    bbox=bbox,  # type: ignore[arg-type]
                )
            )
    return regiones


def reconocer(imagen_base64: str, max_lado_largo_px: int) -> Tuple[List[RegionOcr], int, int]:
    """Run OCR on a base64 image. Returns (regiones, ancho, alto).

    Runs the default detection pass; if it finds too few regions, retries with the
    aggressive (low-contrast) pass and keeps whichever read more. Raises OcrError on
    undecodable input. Assumes init_engine() already ran.
    """
    if _ocr_default is None or _ocr_agresivo is None:
        raise OcrError("OCR engine not initialized. Call init_engine() at startup.")

    img = _decode_image(imagen_base64)
    img = _maybe_downscale(img, max_lado_largo_px)
    ancho, alto = img.size
    arr = np.asarray(img)

    regiones = _run_engine(_ocr_default, _lock_default, arr)
    if necesita_escalar(len(regiones), _ESCALATION_MIN):
        regiones_agr = _run_engine(_ocr_agresivo, _lock_agresivo, arr)
        regiones = elegir_regiones(regiones, regiones_agr)

    return regiones, ancho, alto
