"""Memory watchdog for long eval runs on a small machine.

A long run that pushes Windows into heavy paging can freeze the whole laptop (it did, once). Before
each unit of work, ``wait_for_memory`` checks free RAM and page-file use. Under pressure it pauses and
re-checks; if memory has not recovered after ``max_wait_s`` it raises ``MemoryPressure`` so the run
stops cleanly with its progress saved, instead of the machine locking up.
"""

from __future__ import annotations

import asyncio
import os

from groundwork.logging import get_logger

log = get_logger(__name__)
MIN_FREE_GB = float(os.environ.get("GW_MIN_FREE_GB", "0.7"))
MAX_SWAP_PCT = float(os.environ.get("GW_MAX_SWAP_PCT", "75"))


class MemoryPressure(RuntimeError):
    pass


def snapshot() -> dict[str, float]:
    import psutil

    v, s = psutil.virtual_memory(), psutil.swap_memory()
    return {"free_gb": round(v.available / 2**30, 2), "swap_pct": s.percent}


def under_pressure(m: dict[str, float]) -> bool:
    return m["free_gb"] < MIN_FREE_GB or m["swap_pct"] > MAX_SWAP_PCT


async def wait_for_memory(label: str, max_wait_s: int = 300, poll_s: int = 30) -> None:
    try:
        m = snapshot()
    except ImportError:  # psutil missing: no watchdog rather than no run
        return
    waited = 0
    while under_pressure(m):
        if waited >= max_wait_s:
            raise MemoryPressure(f"memory did not recover before {label}: {m}")
        log.warning("memguard.pause", at=label, waited_s=waited, **m)
        await asyncio.sleep(poll_s)
        waited += poll_s
        m = snapshot()
