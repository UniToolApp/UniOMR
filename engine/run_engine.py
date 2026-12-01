"""Entry point for the frozen (PyInstaller) engine executable."""

import multiprocessing

from uniomr.rpc.server import main

if __name__ == "__main__":
    # Required for worker processes of the frozen (PyInstaller) engine.
    multiprocessing.freeze_support()
    main()
