"""
Artists as YouTube Music knows them: by channel id, with the name and photo
from their own page.

A track's credits come from the watch-playlist entry, which lists each
performer with the id of their channel. Resolving every id to the name on its
page is what makes one artist out of a stage name, a legal name and a spelling
variant ("Natos" and "Natos y Waor" are the same channel; YT Music never credits
"Javier Simón" next to Rels B). The yt-dlp credit list, which mixes performers
with songwriters, stays the fallback for videos YT Music doesn't know.
"""
from __future__ import annotations

import asyncio
import logging
import re
import threading
import time
import traceback
from concurrent.futures import ThreadPoolExecutor

from src import config, db, ytmusic

log = logging.getLogger(__name__)

PAGE_TTL_SEC = 30 * 86400
MISS_TTL_SEC = 7 * 86400
IMAGE_SIZE = 544
_REPAIR_EVERY_SEC = 60
_REPAIR_BATCH = 10

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="ytdl-artists")
_inflight: set[str] = set()
_inflight_lock = threading.Lock()


def _square(url: str | None) -> str | None:
    # Page images are wide banners; the size suffix with `-p` crops them, so the
    # same URL asked for a square gives the avatar YT Music shows in search.
    return re.sub(r"=w\d+-h\d+", f"=w{IMAGE_SIZE}-h{IMAGE_SIZE}", url) if url else None


def _read_page(artist_id: str) -> dict | None:
    client = ytmusic._get_client()
    if client is None:
        return None
    try:
        page = client.get_artist(artist_id)
    except Exception as e:
        log.info("artists: page %s failed: %s", artist_id, e)
        return None
    name = (page.get("name") or "").strip()
    if not name:
        return None
    thumbs = page.get("thumbnails") or []
    now = time.time()
    db.upsert_artist(
        artist_id=artist_id, name=name,
        image_url=_square(thumbs[-1].get("url")) if thumbs else None, fetched_at=now,
    )
    db.map_artist_name(db.fold(name), artist_id, now)
    return db.get_artist(artist_id)


def page(artist_id: str) -> dict | None:
    row = db.get_artist(artist_id)
    if row and time.time() - row["fetched_at"] < PAGE_TTL_SEC:
        return row
    return _read_page(artist_id) or row


def credits(video_id: str) -> list[str] | None:
    """The performers of a track, by their page names. [] when YouTube Music
    answered but doesn't know the video; None when it couldn't be asked."""
    cached = db.get_artist_credits(video_id)
    if cached is not None:
        return cached
    if not config.YTMUSIC_ENABLED or not video_id:
        return None
    client = ytmusic._get_client()
    if client is None:
        return None
    try:
        wp = client.get_watch_playlist(videoId=video_id, limit=1)
    except Exception as e:
        log.info("artists: credits for %s failed: %s", video_id, e)
        return None
    first = (wp.get("tracks") or [None])[0] or {}
    names: list[str] = []
    if first.get("videoId") == video_id:
        seen: set[str] = set()
        now = time.time()
        for credit in first.get("artists") or []:
            name = (credit.get("name") or "").strip()
            artist_id = credit.get("id")
            if artist_id:
                db.map_artist_name(db.fold(name), artist_id, now)
                row = page(artist_id)
                if row:
                    name = row["name"]
            key = artist_id or db.fold(name)
            if name and key not in seen:
                seen.add(key)
                names.append(name)
    db.put_artist_credits(video_id, names, time.time())
    return names


# ── Photos ────────────────────────────────────────────────────────────────────

def _search(name: str) -> None:
    key = db.fold(name)
    client = ytmusic._get_client()
    if client is None:
        return
    try:
        results = client.search(name, filter="artists", limit=5)
    except Exception as e:
        log.info("artists: search %r failed: %s", name, e)
        return
    match = next((r for r in results if db.fold(r.get("artist") or "") == key and r.get("browseId")), None)
    now = time.time()
    if match is None:
        db.map_artist_name(key, None, now)
        return
    db.map_artist_name(key, match["browseId"], now)
    _read_page(match["browseId"])


def _schedule(key: str, fn, *args) -> None:
    with _inflight_lock:
        if key in _inflight:
            return
        _inflight.add(key)

    def work() -> None:
        try:
            fn(*args)
        except Exception:
            traceback.print_exc()
        finally:
            with _inflight_lock:
                _inflight.discard(key)

    _pool.submit(work)


def images(names: list[str]) -> tuple[dict[str, str | None], list[str]]:
    """Photo per name as far as known now; names still being looked up come
    back in `pending` and are fetched behind the request."""
    found: dict[str, str | None] = {}
    pending: list[str] = []
    now = time.time()
    for name in names:
        key = db.fold(name)
        if not key:
            continue
        mapped = db.artist_name(key)
        if mapped is None or (mapped["artist_id"] is None and now - mapped["checked_at"] > MISS_TTL_SEC):
            _schedule(f"search:{key}", _search, name)
            pending.append(name)
            continue
        if mapped["artist_id"] is None:
            found[name] = None
            continue
        row = db.get_artist(mapped["artist_id"])
        if row is None:
            _schedule(f"page:{mapped['artist_id']}", _read_page, mapped["artist_id"])
            pending.append(name)
            continue
        if now - row["fetched_at"] > PAGE_TTL_SEC:
            _schedule(f"page:{row['id']}", _read_page, row["id"])
        found[name] = row["image_url"]
    return found, pending


# ── Library repair ────────────────────────────────────────────────────────────

def repair_once(limit: int = _REPAIR_BATCH) -> int:
    """Resolve credits for tracks downloaded before this existed, or whose
    lookup failed at download time. Returns how many rows changed."""
    changed = 0
    for video_id in db.tracks_without_credits(limit):
        names = credits(video_id)
        if names:
            changed += db.set_track_artist(video_id, ", ".join(names))
    return changed


async def repair_loop() -> None:
    if not config.YTMUSIC_ENABLED:
        return
    while True:
        await asyncio.sleep(_REPAIR_EVERY_SEC)
        try:
            changed = await asyncio.to_thread(repair_once)
            if changed:
                log.info("artists: rewrote the credits of %d track row(s)", changed)
        except Exception:
            traceback.print_exc()
