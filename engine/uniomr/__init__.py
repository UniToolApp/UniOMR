"""UniOMR engine.

The engine is a self-contained, fully offline Python package. It owns:

* the SQLite data store (``uniomr.db``),
* the sheet *design* model and the *layout compiler* that turns a design into a
  machine-readable layout definition with exact bubble coordinates
  (``uniomr.design``),
* the print-ready PDF renderer (``uniomr.pdf``),
* the classical computer-vision OMR reader (``uniomr.omr``),
* a JSON-RPC server used by the desktop shell (``uniomr.rpc``).

It has no network code and no machine-learning dependencies.
"""

__version__ = "0.21.11"
