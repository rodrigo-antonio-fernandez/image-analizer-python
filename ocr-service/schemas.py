"""Pydantic models for the OCR microservice request/response contract.

The response shape is mirrored 1:1 by the Node orchestrator's zod schema in
`orchestrator/src/ocrClient.ts`. Keep both in sync.
"""

from __future__ import annotations

from typing import List, Tuple

from pydantic import BaseModel, Field

# A bbox is the four corners returned by PaddleOCR: [[x1,y1],[x2,y2],[x3,y3],[x4,y4]].
Punto = Tuple[float, float]
BBox = Tuple[Punto, Punto, Punto, Punto]


class OcrRequest(BaseModel):
    """JSON body for POST /ocr when sending the image as base64.

    Multipart upload is handled separately by FastAPI's UploadFile and does not
    use this model.
    """

    imagen_base64: str = Field(
        ...,
        description="Image bytes encoded as base64. A data URL prefix "
        "(data:image/...;base64,) is tolerated and stripped.",
    )
    max_lado_largo_px: int = Field(
        1600,
        ge=64,
        le=8192,
        description="Resize only if the long side exceeds this. Keep high so "
        "small regulatory print is not lost.",
    )


class RegionOcr(BaseModel):
    texto: str
    confianza: float = Field(..., ge=0.0, le=1.0)
    bbox: BBox


class RespuestaOcr(BaseModel):
    regiones: List[RegionOcr]
    anchoImagen: int
    altoImagen: int
