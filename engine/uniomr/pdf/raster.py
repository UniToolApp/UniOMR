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


# ---------------------------------------------------------------- scanned PDFs
# A scanner PDF is one big image per page. Reading the whole file again for
# every page (700 pages x 38 MB) was most of the cost of grading a batch, so
# documents stay open per process, and a page that is just one image is taken
# as is (no re-rendering).
_DOCS: dict = {}


def _doc(path: str):
    import os

    import pypdfium2 as pdfium

    key = (path, os.path.getmtime(path))
    d = _DOCS.get(path)
    if d and d[0] == key:
        return d[1]
    if d:
        d[1].close()
        del _DOCS[path]
    while len(_DOCS) >= 3:
        _DOCS.pop(next(iter(_DOCS)))[1].close()
    # Opened by Python, not by PDFium's own path handling: PDFium cannot open
    # paths with Arabic (non-ASCII) letters on Windows, e.g. a user folder
    # named in Arabic. The file is read on demand, never all at once.
    doc = pdfium.PdfDocument(open(path, "rb"), autoclose=True)  # noqa: SIM115
    _DOCS[path] = (key, doc)
    return doc


def page_gray_from_file(path: str, page: int = 0, dpi: float = 200) -> np.ndarray:
    """One page of a PDF file as 8-bit grayscale."""
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw

    with _LOCK:
        doc = _doc(str(path))
        if page >= len(doc):
            raise IndexError(page)
        pg = doc[page]
        try:
            img = _single_image(pg, raw, pdfium)
            if img is not None:
                return img
            return np.array(pg.render(scale=dpi / 72.0, grayscale=True).to_pil().convert("L"))
        finally:
            pg.close()


def _single_image(pg, raw, pdfium) -> np.ndarray | None:
    """The page's image when the page is exactly one upright image covering it."""
    try:
        if pg.get_rotation() != 0:
            return None
        objs = list(pg.get_objects(max_depth=1))
        if len(objs) != 1 or objs[0].type != raw.FPDF_PAGEOBJ_IMAGE:
            return None
        o = objs[0]
        m = o.get_matrix()
        if abs(m.b) > 1e-6 or abs(m.c) > 1e-6 or m.a <= 0 or m.d <= 0:
            return None
        w, h = pg.get_size()
        if abs(m.a - w) > 2 or abs(m.d - h) > 2:
            return None
        pil = o.get_bitmap(render=False).to_pil()
        if min(pil.size) < 600:
            return None
        return np.array(pil.convert("L"))
    except Exception:  # noqa: BLE001 - any doubt: render the page instead
        return None
