"""FastAPI app exposing POST /ocr.

This service is intentionally "dumb": it only runs PaddleOCR and returns regions.
All business logic (label heuristic, language detection, aggregation) lives in
the Node orchestrator. The service must stay easily replaceable.

Accepts the image either as JSON base64 (OcrRequest) or as a multipart file
upload, so the orchestrator can use whichever is convenient.
"""

from __future__ import annotations

import base64
from contextlib import asynccontextmanager

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from ocr_engine import OcrError, init_engine, reconocer
from schemas import OcrRequest, RespuestaOcr


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Load the model ONCE at startup, not per request.
    init_engine()
    yield


app = FastAPI(title="PaddleOCR Service", version="1.0.0", lifespan=lifespan)


@app.get("/health")
async def health() -> dict:
    return {"status": "ok"}


def _run(imagen_base64: str, max_lado_largo_px: int) -> RespuestaOcr:
    try:
        regiones, ancho, alto = reconocer(imagen_base64, max_lado_largo_px)
    except OcrError as exc:
        # 422: the request reached us but the payload was not a usable image.
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return RespuestaOcr(regiones=regiones, anchoImagen=ancho, altoImagen=alto)


@app.post("/ocr", response_model=RespuestaOcr)
async def ocr_json(body: OcrRequest) -> RespuestaOcr:
    """OCR an image sent as base64 JSON."""
    return _run(body.imagen_base64, body.max_lado_largo_px)


@app.post("/ocr/upload", response_model=RespuestaOcr)
async def ocr_upload(
    file: UploadFile = File(...),
    max_lado_largo_px: int = Form(1600),
) -> RespuestaOcr:
    """OCR an image sent as a multipart file upload."""
    contenido = await file.read()
    imagen_base64 = base64.b64encode(contenido).decode("ascii")
    return _run(imagen_base64, max_lado_largo_px)


@app.exception_handler(Exception)
async def unhandled_exception_handler(request, exc):  # pragma: no cover
    return JSONResponse(status_code=500, content={"detail": f"OCR service error: {exc}"})
