"""Thread-safe PDF rasterisation with PDFium (pypdfium2, Apache-2.0/BSD-3).

PDFium is not thread-safe; every use in the engine goes through this module.
"""

from __future__ import annotations

import threading

import numpy as np

_LOCK = threading.Lock()


def page_count(pdf: bytes) -> int:
    import pypdfium2 as pdfium

    with _LOCK:
        doc = pdfium.PdfDocument(pdf)
        try:
            return len(doc)
        finally:
            doc.close()


def render_page(pdf: bytes, page: int = 0, dpi: float = 150, grayscale: bool = False):
    """Render one page to a PIL image."""
    import pypdfium2 as pdfium

    with _LOCK:
        doc = pdfium.PdfDocument(pdf)
        try:
            return doc[page].render(scale=dpi / 72.0, grayscale=grayscale).to_pil()
        finally:
            doc.close()


def render_gray(pdf: bytes, page: int = 0, dpi: float = 200) -> np.ndarray:
    return np.array(render_page(pdf, page, dpi, grayscale=True).convert("L"))
