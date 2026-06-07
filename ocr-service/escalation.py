"""Pure escalation logic for the two-pass OCR (no heavy deps → unit-testable anywhere).

Rationale (from the YEYA investigation): PaddleOCR's default det_db_box_thresh
misses low-contrast light-on-dark regulatory panels entirely (0 regions). A second
pass with a lower box threshold recovers them. We only pay for the second pass when
the first comes back (near-)empty, so normal images keep the fast single pass.
"""

from __future__ import annotations

from typing import List


def necesita_escalar(n_regiones_default: int, umbral: int) -> bool:
    """True when the default pass found too few regions and we should retry harder."""
    return n_regiones_default <= umbral


def elegir_regiones(regiones_default: List, regiones_agresivo: List) -> List:
    """Keep whichever pass detected more regions; prefer the default on a tie."""
    if len(regiones_agresivo) > len(regiones_default):
        return regiones_agresivo
    return regiones_default
