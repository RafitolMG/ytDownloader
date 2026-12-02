"""
Cross-refresh memory for the rotating recommendation surfaces (suggestions,
radio). The recommendation logic itself lives in src.engine.
"""
from __future__ import annotations

import threading
from collections import OrderedDict
from typing import Iterable


# ── Cross-refresh memory ──────────────────────────────────────────────────────
# Each ↻ is an independent weighted draw over the same candidate pool, so
# consecutive rolls can resurface the same items. We remember the video_ids shown
# in the last few rolls per (user, surface) and hold them back from a *newer*
# roll — until the pool is exhausted, at which point callers relax so a roll is
# never starved. Determinism per nonce holds: the exclusion for nonce N is the
# union of the shown sets of the earlier nonces still in the window, stable as the
# client increments N. Bounded and in-memory, like the radio / lineup caches.

_ROLL_MEMORY_DEPTH = 6   # how many recent rolls to remember per (user, surface)
# ...and how many (user, surface) pairs to keep at all. Surfaces are derived from
# user-supplied ids, so without this cap the outer map grows for the lifetime of
# the process — one permanent entry per distinct id ever rolled.
_ROLL_MEMORY_MAX_KEYS = 512
_roll_memory: "OrderedDict[tuple[str, str], OrderedDict[int, frozenset[str]]]" = OrderedDict()
_roll_lock = threading.Lock()


def roll_exclusions(user_id: str, surface: str, nonce: int) -> set[str]:
    """video_ids shown in remembered rolls *older* than `nonce` — the set a new
    roll should hold back. Empty for the initial load (nonce 0) or an unseen
    surface."""
    if nonce <= 0:
        return set()
    with _roll_lock:
        hist = _roll_memory.get((user_id, surface))
        if not hist:
            return set()
        out: set[str] = set()
        for n, ids in hist.items():
            if n < nonce:
                out |= ids
    return out


def record_roll(user_id: str, surface: str, nonce: int, video_ids: Iterable[str]) -> None:
    """Remember the ids a roll surfaced, capped to the last `_ROLL_MEMORY_DEPTH`
    rolls per (user, surface). Idempotent per nonce (re-recording overwrites)."""
    key = (user_id, surface)
    ids = frozenset(v for v in video_ids if v)
    with _roll_lock:
        hist = _roll_memory.get(key)
        if hist is None:
            hist = OrderedDict()
            _roll_memory[key] = hist
        hist[nonce] = ids
        hist.move_to_end(nonce)
        while len(hist) > _ROLL_MEMORY_DEPTH:
            hist.popitem(last=False)
        _roll_memory.move_to_end(key)
        while len(_roll_memory) > _ROLL_MEMORY_MAX_KEYS:
            _roll_memory.popitem(last=False)
