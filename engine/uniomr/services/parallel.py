"""Process pool for CPU-bound recognition.

Recognition (OpenCV, NumPy, PDFium) is CPU bound; one worker process per core
gives a near-linear speed-up for batches. Workers are started once (lazily)
and reused. The "spawn" start method is used everywhere: it is the only one
available on Windows, works inside the frozen engine (PyInstaller, with
``multiprocessing.freeze_support()``), and avoids forking a threaded process.
"""

from __future__ import annotations

import atexit
import multiprocessing as mp
import os
import sys
import threading
from concurrent.futures import ProcessPoolExecutor
from typing import Any, Callable

_pool: ProcessPoolExecutor | None = None
_lock = threading.Lock()


def worker_count() -> int:
    env = os.environ.get("UNIOMR_WORKERS")
    if env and env.isdigit():
        return max(1, int(env))
    cores = os.cpu_count() or 1
    # Leave one core for the UI; cap memory use (each worker holds OpenCV).
    return max(1, min(cores - 1, 6))


def _pid_alive(pid: int) -> bool:
    if sys.platform == "win32":
        import ctypes

        SYNCHRONIZE, WAIT_TIMEOUT = 0x00100000, 0x102
        k32 = ctypes.windll.kernel32  # type: ignore[attr-defined]
        h = k32.OpenProcess(SYNCHRONIZE, False, pid)
        if not h:
            return False
        try:
            return k32.WaitForSingleObject(h, 0) == WAIT_TIMEOUT
        finally:
            k32.CloseHandle(h)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return os.getppid() == pid


def _watch_parent(pid: int) -> None:
    """Exit this worker as soon as the engine process is gone (e.g. the app
    was closed or the engine was killed), so no workers are left behind."""
    import time

    while True:
        time.sleep(1.0)
        if not _pid_alive(pid):
            os._exit(0)


def _init_worker(parent_pid: int) -> None:
    # Workers must never write to stdout: in --stdio mode it is the protocol
    # channel shared with the parent. Send any stray output to stderr.
    try:
        os.dup2(2, 1)
    except OSError:
        pass
    sys.stdout = sys.stderr
    threading.Thread(target=_watch_parent, args=(parent_pid,), daemon=True).start()


def _get_pool() -> ProcessPoolExecutor | None:
    global _pool
    n = worker_count()
    if n <= 1:
        return None
    with _lock:
        if _pool is None:
            _pool = ProcessPoolExecutor(max_workers=n, mp_context=mp.get_context("spawn"), initializer=_init_worker,
                                        initargs=(os.getpid(),))
            atexit.register(shutdown)
        return _pool


def run_parallel(fn: Callable[..., Any], args_list: list[tuple]) -> list[Any]:
    """Run ``fn(*args)`` for every args tuple; results in input order.
    Falls back to sequential execution on single-core machines or if the
    pool cannot be used."""
    if len(args_list) <= 1:
        return [fn(*a) for a in args_list]
    pool = _get_pool()
    if pool is None:
        return [fn(*a) for a in args_list]
    try:
        futures = [pool.submit(fn, *a) for a in args_list]
        return [f.result() for f in futures]
    except Exception:  # noqa: BLE001 - broken pool (e.g. a worker was killed): reset and do it here
        shutdown()
        return [fn(*a) for a in args_list]


def iter_parallel(fn: Callable[..., Any], args_list: list[tuple], inflight: int | None = None, stop: Callable[[], bool] = lambda: False):
    """Yield ``(index, result)`` as each job finishes (pipelined: the workers
    never wait for a whole batch). Sequential on one core or a broken pool."""
    from concurrent.futures import FIRST_COMPLETED, wait

    pool = _get_pool()
    if pool is None or len(args_list) <= 1:
        for i, a in enumerate(args_list):
            if stop():
                return
            yield i, fn(*a)
        return
    limit = inflight or worker_count() * 3
    todo = iter(enumerate(args_list))
    running: dict = {}
    try:
        while True:
            while len(running) < limit and not stop():
                nxt = next(todo, None)
                if nxt is None:
                    break
                running[pool.submit(fn, *nxt[1])] = nxt[0]
            if not running:
                return
            done, _ = wait(list(running), return_when=FIRST_COMPLETED)
            for f in done:
                i = running.pop(f)
                yield i, f.result()
    except Exception:  # noqa: BLE001 - broken pool: finish what is left here
        shutdown()
        left = sorted(set(range(len(args_list))) - set(running.values()))
        for i in left:
            if stop():
                return
            yield i, fn(*args_list[i])


def shutdown() -> None:
    global _pool
    with _lock:
        if _pool is not None:
            _pool.shutdown(wait=False, cancel_futures=True)
            _pool = None


def _warm() -> int:
    import uniomr.omr.reader  # noqa: F401 - loads OpenCV/NumPy in the worker

    return os.getpid()


def warm_up() -> int:
    """Start the worker processes in the background (returns immediately)."""
    pool = _get_pool()
    if pool is None:
        return 1
    for _ in range(worker_count()):
        pool.submit(_warm)
    return worker_count()
