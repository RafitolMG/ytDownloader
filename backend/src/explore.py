"""Explore: YouTube Music's genre and mood pages for one region, and which
catalog tracks belong to each genre.

YT Music publishes ~24 genres and ~12 moods. A genre page carries the region's
current songs, editorial playlists (subtitled with a few of their artists) and
recent albums; a mood page is only playlists. Pages are cached for a day in
SQLite and refreshed in the background.

Every artist named on a genre page is tagged with that genre. A catalog artist
named nowhere borrows tags from YT Music's radio for one of their tracks, then
from their neighbours in the engine graph (collaborations, shared playlists,
co-listening): that is what places a local scene no global page names.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

from src import config, db
from src.engine import graph as engine_graph
from src.engine import model as engine_model
from src.engine import related as engine_related
from src.engine import taste as engine_taste
from src.engine import text
from src.engine.model import Snapshot, Track

log = logging.getLogger(__name__)

FRESH_SEC = 86400
PLAYLIST_FRESH_SEC = 3600
YOURS_MIN_TRACKS = 3
YOURS_MAX = 6
SHELF_MAX = 20
MOOD_SHELVES_MAX = 10
_BROWSE_ID = "FEmusic_moods_and_genres_category"
_CATEGORIES_KEY = "explore:categories"
_TAGS_MIN_INTERVAL = 300.0
_RADIO_MIN_VOTES = 3
_RADIO_PRIME_BATCH = 20
_RADIO_PRIME_EVERY = 3600.0
_PROPAGATION_ROUNDS = 3
_PAGES_WAIT_SEC = 2.0
_RETRY_AFTER_SEC = 600.0

_pool = ThreadPoolExecutor(max_workers=3, thread_name_prefix="ytdl-explore")
_inflight: set[str] = set()
_inflight_lock = threading.Lock()
_mem_cache: dict[str, tuple[float, object]] = {}
_mem_lock = threading.Lock()
_miss_cache: dict[str, float] = {}
_playlist_cache: dict[str, tuple[float, dict]] = {}
_tags_cache: tuple | None = None
_tags_lock = threading.Lock()
_prime_cache: dict[str, float] = {}
_clients: dict[str, object] = {}
_clients_lock = threading.Lock()


class Unavailable(Exception):
    """YouTube Music didn't answer and nothing is cached."""


def _client(language: str):
    if not config.YTMUSIC_ENABLED:
        return None
    with _clients_lock:
        if language not in _clients:
            try:
                from ytmusicapi import YTMusic

                _clients[language] = YTMusic(language=language, location=config.EXPLORE_REGION)
            except Exception as e:
                log.warning("explore: ytmusicapi client unavailable: %s", e)
                _clients[language] = None
        return _clients[language]


# ── cache ─────────────────────────────────────────────────────────────────────

def _load(key: str) -> tuple[float, object] | None:
    with _mem_lock:
        hit = _mem_cache.get(key)
    if hit is not None:
        return hit
    try:
        row = db.ytm_cache_get(key)
    except Exception:
        return None
    if row is None:
        return None
    hit = (row[0], json.loads(row[1]))
    with _mem_lock:
        _mem_cache[key] = hit
    return hit


def _store(key: str, value: object) -> None:
    now = time.time()
    with _mem_lock:
        _mem_cache[key] = (now, value)
    try:
        db.ytm_cache_put(key, now, json.dumps(value, separators=(",", ":"), ensure_ascii=False))
    except Exception:
        log.warning("explore: cache write failed for %s", key, exc_info=True)


def _refresh(key: str, fetch) -> object | None:
    try:
        value = fetch()
    except Exception as e:
        log.info("explore: fetch failed for %s: %s", key, e)
        value = None
    if value is None:
        _miss_cache[key] = time.monotonic()
    else:
        _miss_cache.pop(key, None)
        _store(key, value)
    return value


def _missed(key: str) -> bool:
    """Whether the last fetch of `key` came back empty a moment ago."""
    at = _miss_cache.get(key)
    return at is not None and time.monotonic() - at < _RETRY_AFTER_SEC


def _refresh_async(key: str, fetch) -> None:
    with _inflight_lock:
        if key in _inflight:
            return
        _inflight.add(key)

    def run():
        try:
            _refresh(key, fetch)
        finally:
            with _inflight_lock:
                _inflight.discard(key)

    _pool.submit(run)


def _get(key: str, fetch, *, wait: bool) -> tuple[float, object] | None:
    """(fetched_at, value). Stale entries are served and refreshed behind;
    a missing one is fetched now (`wait`) or queued."""
    hit = _load(key)
    if hit is not None:
        if time.time() - hit[0] > FRESH_SEC:
            _refresh_async(key, fetch)
        return hit
    if not wait:
        if not _missed(key):
            _refresh_async(key, fetch)
        return None
    value = _refresh(key, fetch)
    return None if value is None else (time.time(), value)


# ── categories ────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Category:
    slug: str
    kind: str          # "genre" | "mood"
    title: str         # in EXPLORE_LANGUAGE
    title_en: str
    params: str

    def head(self) -> dict:
        return {"slug": self.slug, "kind": self.kind, "title": self.title, "title_en": self.title_en}


def _slug(name: str) -> str:
    return "-".join(text.fold(name).split()) or "x"


def _fetch_categories() -> list[dict] | None:
    local = _client(config.EXPLORE_LANGUAGE)
    if local is None:
        return None
    sections = local.get_mood_categories()
    english: dict[str, tuple[str, str]] = {}
    if config.EXPLORE_LANGUAGE == "en":
        english = {it["params"]: (sec, it["title"]) for sec, items in sections.items() for it in items}
    else:
        try:
            en = _client("en")
            for sec, items in (en.get_mood_categories() if en else {}).items():
                for it in items:
                    english[it["params"]] = (sec, it["title"])
        except Exception as e:
            log.info("explore: english category names unavailable: %s", e)
    names = list(sections)
    out: list[dict] = []
    used: set[str] = set()
    for i, (sec, items) in enumerate(sections.items()):
        for it in items:
            params, title = it.get("params"), (it.get("title") or "").strip()
            if not params or not title:
                continue
            sec_en, title_en = english.get(params, ("", title))
            if sec_en:
                kind = "genre" if "genre" in sec_en.casefold() else "mood"
            else:
                kind = "genre" if len(names) > 1 and i == len(names) - 1 else "mood"
            slug = base = _slug(title_en)
            n = 2
            while slug in used:
                slug, n = f"{base}-{n}", n + 1
            used.add(slug)
            out.append({"slug": slug, "kind": kind, "title": title, "title_en": title_en, "params": params})
    return out or None


def categories(*, wait: bool = True) -> list[Category]:
    hit = _get(_CATEGORIES_KEY, _fetch_categories, wait=wait)
    return [Category(**c) for c in hit[1]] if hit else []


def by_slug(slug: str) -> Category | None:
    return next((c for c in categories() if c.slug == slug), None)


# ── pages ─────────────────────────────────────────────────────────────────────

_SIZE_RE = re.compile(r"=w\d+-h\d+")


def _runs(o) -> list[dict]:
    return (o or {}).get("runs") or []


def _txt(o) -> str:
    return "".join(r.get("text", "") for r in _runs(o)).strip()


def _browse_id(o) -> str:
    return (((o or {}).get("navigationEndpoint") or {}).get("browseEndpoint") or {}).get("browseId") or ""


def _cover(holder) -> str | None:
    thumbs = (((holder or {}).get("musicThumbnailRenderer") or {}).get("thumbnail") or {}).get("thumbnails") or []
    if not thumbs:
        return None
    url = max(thumbs, key=lambda t: t.get("width") or 0).get("url")
    return _SIZE_RE.sub("=w544-h544", url) if url else None


def _is_bullet(run: dict) -> bool:
    return run.get("text", "").strip() == "•"


def _names(runs: list[dict]) -> list[str]:
    """Artist names from a subtitle: the channel links, else the text before
    the first bullet ("KAROL G • 120 M views")."""
    linked = [r["text"].strip() for r in runs if _browse_id(r).startswith("UC") and r.get("text", "").strip()]
    if linked:
        return linked
    head: list[str] = []
    for r in runs:
        if _is_bullet(r):
            break
        head.append(r.get("text", ""))
    return text.artist_members("".join(head))


def _song(r: dict) -> dict | None:
    cols = r.get("flexColumns") or []

    def col(i: int) -> dict:
        try:
            return cols[i]["musicResponsiveListItemFlexColumnRenderer"]["text"]
        except (IndexError, KeyError, TypeError):
            return {}

    vid = (r.get("playlistItemData") or {}).get("videoId")
    if not vid:
        for run in _runs(col(0)):
            vid = (((run.get("navigationEndpoint") or {}).get("watchEndpoint")) or {}).get("videoId")
            if vid:
                break
    title = _txt(col(0))
    if not vid or not title:
        return None
    album = next(({"id": _browse_id(x), "title": x.get("text")} for x in _runs(col(2)) if _browse_id(x).startswith("MPRE")), None)
    return {
        "video_id": vid, "title": title, "artists": _names(_runs(col(1))), "album": album,
        "thumbnail_url": _cover(r.get("thumbnail")),
    }


def _two_row(r: dict) -> tuple[str, dict] | None:
    bid = _browse_id(r)
    title = _txt(r.get("title"))
    if not bid or not title:
        return None
    sub = _runs(r.get("subtitle"))
    cover = _cover(r.get("thumbnailRenderer"))
    # Only YT Music's own playlists (RD…): community ones (PL…) are anyone's.
    if bid.startswith("VLRD"):
        subtitle = _txt(r.get("subtitle"))
        artists = [] if "•" in subtitle else text.artist_members(subtitle)
        return "playlist", {"id": bid[2:], "title": title, "subtitle": subtitle if artists else "", "artists": artists, "thumbnail_url": cover}
    if bid.startswith("MPRE"):
        artists = [x["text"].strip() for x in sub if _browse_id(x).startswith("UC")]
        if not artists and any(_is_bullet(x) for x in sub):
            tail = _txt({"runs": sub[max(i for i, x in enumerate(sub) if _is_bullet(x)) + 1:]})
            artists = text.artist_members(tail)
        return "album", {"id": bid, "title": title, "artist": ", ".join(artists) or None, "artists": artists, "thumbnail_url": cover}
    return None


def _sections(raw: dict) -> list[dict]:
    try:
        tab = raw["contents"]["singleColumnBrowseResultsRenderer"]["tabs"][0]["tabRenderer"]
        return tab["content"]["sectionListRenderer"]["contents"]
    except (KeyError, IndexError, TypeError):
        return []


def parse_page(raw: dict) -> dict:
    """A moods-and-genres category page, by what its shelves hold rather than
    their (localised) titles: songs, playlist shelves, albums."""
    songs: list[dict] = []
    albums: list[dict] = []
    shelves: list[dict] = []
    for sec in _sections(raw):
        shelf = sec.get("musicCarouselShelfRenderer") or sec.get("gridRenderer")
        if not shelf:
            continue
        header = shelf.get("header") or {}
        title = _txt((header.get("musicCarouselShelfBasicHeaderRenderer") or header.get("gridHeaderRenderer") or {}).get("title"))
        playlists: list[dict] = []
        for item in shelf.get("contents") or shelf.get("items") or []:
            if "musicResponsiveListItemRenderer" in item:
                s = _song(item["musicResponsiveListItemRenderer"])
                if s:
                    songs.append(s)
            elif "musicTwoRowItemRenderer" in item:
                got = _two_row(item["musicTwoRowItemRenderer"])
                if got is not None:
                    (playlists if got[0] == "playlist" else albums).append(got[1])
        if playlists:
            shelves.append({"title": title, "playlists": playlists})
    songs = list({s["video_id"]: s for s in reversed(songs)}.values())[::-1]
    albums = list({a["id"]: a for a in reversed(albums)}.values())[::-1]
    named = [n for s in songs for n in s["artists"]] + [n for a in albums for n in a["artists"]]
    named += [n for sh in shelves for p in sh["playlists"] for n in p["artists"]]
    artists = sorted({k for n in named if (k := text.fold(n))})
    return {"songs": songs[:50], "shelves": shelves, "albums": albums[:50], "artists": artists}


def _fetch_page(params: str) -> dict | None:
    c = _client(config.EXPLORE_LANGUAGE)
    if c is None:
        return None
    # ytmusicapi's get_mood_playlists only reads playlists and breaks on pages
    # with songs, so the raw browse is parsed here.
    page = parse_page(c._send_request("browse", {"browseId": _BROWSE_ID, "params": params}))
    return page if (page["songs"] or page["shelves"] or page["albums"]) else None


def _page_key(cat: Category) -> str:
    return f"explore:page:{cat.params}"


def page(cat: Category, *, wait: bool = True) -> tuple[float, dict] | None:
    return _get(_page_key(cat), lambda: _fetch_page(cat.params), wait=wait)


# ── genre tags ────────────────────────────────────────────────────────────────

def _untagged(snap: Snapshot, tagged) -> list[tuple[str, str]]:
    """(artist, representative track) for catalog lead artists with no tag and
    at least two tracks, most tracks first."""
    count: Counter[str] = Counter()
    best: dict[str, str] = {}
    for vid, t in snap.tracks.items():
        if not t.members or t.primary in tagged:
            continue
        count[t.primary] += 1
        b = best.get(t.primary)
        if b is None or len(t.owners) > len(snap.tracks[b].owners):
            best[t.primary] = vid
    return [(a, best[a]) for a, n in count.most_common() if n >= 2]


def _track_tags(t: Track, tags: dict) -> set[str]:
    out: set[str] = set()
    for m in t.members:
        out |= tags.get(m, frozenset())
    return out


def track_genres(t: Track, tags: dict) -> set[str]:
    return _track_tags(t, tags)


def _compute_tags(snap: Snapshot, seeds: dict[str, set[str]]) -> dict[str, frozenset[str]]:
    direct: dict[str, set[str]] = {}
    for slug, artists in seeds.items():
        for a in artists:
            direct.setdefault(a, set()).add(slug)
    tags = {a: set(s) for a, s in direct.items()}

    for artist, seed in _untagged(snap, direct):
        items = engine_related.peek(seed)
        if not items:
            continue
        votes: Counter[str] = Counter()
        for k in {k for it in items for k in text.artist_keys(it.get("artist"))[:2]}:
            votes.update(direct.get(k, ()))
        top = max(votes.values(), default=0)
        if top >= _RADIO_MIN_VOTES:
            tags[artist] = {g for g, n in votes.items() if n >= max(_RADIO_MIN_VOTES, top / 2)}

    g = engine_graph.graph(snap)
    pending: dict[str, list[str]] = {}
    for vid, t in snap.tracks.items():
        if t.members and t.primary not in tags:
            pending.setdefault(t.primary, []).append(vid)
    for _ in range(_PROPAGATION_ROUNDS):
        new: dict[str, set[str]] = {}
        for artist, vids in pending.items():
            acc: Counter[str] = Counter()
            total = 0.0
            for v in vids[:30]:
                for n in g.neighbors(v):
                    s = g.sim(v, n)
                    nt = snap.tracks.get(n)
                    if s <= 0 or nt is None:
                        continue
                    total += s
                    for slug in _track_tags(nt, tags):
                        acc[slug] += s
            if not acc:
                continue
            top = max(acc.values())
            keep = {slug for slug, w in acc.items() if w / total >= 0.25 and w >= 0.5 * top}
            if keep:
                new[artist] = keep
        if not new:
            break
        tags.update(new)
        for a in new:
            pending.pop(a, None)
    return {a: frozenset(s) for a, s in tags.items()}


def _seed_sets(cats: list[Category]) -> tuple[tuple, dict[str, set[str]]]:
    version: list[tuple[str, float]] = []
    sets: dict[str, set[str]] = {}
    for c in cats:
        if c.kind != "genre":
            continue
        hit = page(c, wait=False)
        if hit and hit[1].get("artists"):
            version.append((c.slug, hit[0]))
            sets[c.slug] = set(hit[1]["artists"])
    return tuple(version), sets


def tags(snap: Snapshot, cats: list[Category] | None = None) -> dict[str, frozenset[str]]:
    """Artist key → genre slugs. Recomputed when a genre page changes, and on
    a newer snapshot at most every few minutes."""
    global _tags_cache
    version, seeds = _seed_sets(categories(wait=False) if cats is None else cats)
    now = time.monotonic()
    hit = _tags_cache
    if hit and hit[0] == version and (hit[2] == snap.generation or now - hit[1] < _TAGS_MIN_INTERVAL):
        return hit[3]
    with _tags_lock:
        hit = _tags_cache
        if hit and hit[0] == version and hit[2] == snap.generation:
            return hit[3]
        result = _compute_tags(snap, seeds)
        _tags_cache = (version, now, snap.generation, result)
        _prime_radio(snap, result)
    return result


def _prime_radio(snap: Snapshot, tags: dict) -> None:
    """Queue YT Music radio for the biggest untagged artists, so the next
    computation can place them."""
    now = time.monotonic()
    if now - _prime_cache.get("at", -_RADIO_PRIME_EVERY) < _RADIO_PRIME_EVERY:
        return
    _prime_cache["at"] = now
    engine_related.prime([seed for _, seed in _untagged(snap, tags)[:_RADIO_PRIME_BATCH]])


# ── API payloads ──────────────────────────────────────────────────────────────

def _external(s: dict) -> dict:
    vid = s["video_id"]
    return {
        "video_id": vid, "title": s["title"], "artist": ", ".join(s.get("artists") or []) or None,
        "thumbnail_url": s.get("thumbnail_url"), "duration_sec": s.get("duration_sec"),
        "source_url": f"https://www.youtube.com/watch?v={vid}",
    }


def _with_catalog(snap: Snapshot, user_id: str, songs: list[dict]) -> list[dict]:
    out = []
    for s in songs:
        item = _external(s)
        vid = engine_related.match_catalog(snap, item)
        out.append({**item, "catalog": snap.tracks[vid].row(user_id) if vid else None})
    return out


def _rank(items: list[dict], taste: engine_taste.Taste, limit: int = SHELF_MAX) -> list[dict]:
    """The user's artists first; YT Music's order otherwise. A subtitle is
    kept only when it names artists ("Playlist • YouTube Music" says nothing)."""
    def score(it: dict) -> float:
        return sum(max(0.0, taste.artist.get(text.fold(n), 0.0)) for n in it.get("artists") or [])
    order = sorted(range(len(items)), key=lambda i: (-score(items[i]), i))[:limit]
    out = []
    for i in order:
        it = {k: v for k, v in items[i].items() if k != "artists"}
        if "subtitle" in it and not items[i].get("artists"):
            it["subtitle"] = ""
        out.append(it)
    return out


def _affinity(taste: engine_taste.Taste, tags: dict) -> Counter[str]:
    """Genre slug → the share of the user's artist taste that falls in it."""
    total = sum(w for w in taste.artist.values() if w > 0) or 1.0
    out: Counter[str] = Counter()
    for a, w in taste.artist.items():
        if w > 0:
            for g in tags.get(a, ()):
                out[g] += w / total
    return out


def _shelf_genre(title: str, keys: dict[str, str]) -> str | None:
    """The genre a mood shelf is about ("Fiesta hiphop", "Fiesta R&B"), by the
    genre's leading word(s) among the title's words."""
    words = text.fold(title).split()
    found = set(words) | {a + b for a, b in zip(words, words[1:])}
    hits = [k for k in keys if k in found]
    return keys[max(hits, key=len)] if hits else None


def _genre_keys(cats: list[Category]) -> dict[str, str]:
    keys: dict[str, str] = {}
    for c in cats:
        if c.kind == "genre":
            lead = re.split(r"\s+(?:y|e|and|&)\s+", c.title, maxsplit=1)[0]
            keys.setdefault("".join(text.fold(lead).split()), c.slug)
    return keys


def _genre_tracks(snap: Snapshot, taste: engine_taste.Taste, tags: dict) -> dict[str, list[str]]:
    """Genre slug → the user's tracks in it, favourites first."""
    out: dict[str, list[str]] = {}
    for vid in taste.owned:
        t = snap.tracks.get(vid)
        if t is None:
            continue
        for g in _track_tags(t, tags):
            out.setdefault(g, []).append(vid)

    def key(v: str):
        t = snap.tracks[v]
        return (-(taste.track.get(v, 0.0) + taste.artist_score(t.members)), t.title_key)

    for vids in out.values():
        vids.sort(key=key)
    return out


def _distinct_covers(snap: Snapshot, vids: list[str], taken: set[str], n: int = 4) -> list[str]:
    """One cover per artist, none another card already shows."""
    covers: list[str] = []
    artists: set[str] = set()
    for v in vids:
        t = snap.tracks[v]
        if t.thumbnail_url and t.primary not in artists and t.thumbnail_url not in taken:
            artists.add(t.primary)
            covers.append(t.thumbnail_url)
            if len(covers) >= n:
                break
    taken.update(covers)
    return covers


def _page_covers(p: dict, n: int = 4) -> list[str]:
    urls = [a["thumbnail_url"] for a in p.get("albums") or []]
    urls += [pl["thumbnail_url"] for sh in p.get("shelves") or [] for pl in sh["playlists"]]
    urls += [s["thumbnail_url"] for s in p.get("songs") or []]
    return [u for u in dict.fromkeys(urls) if u][:n]


def overview(user_id: str) -> dict:
    cats = categories()
    if not cats:
        raise Unavailable("no categories")
    pages = {c.slug: page(c, wait=False) for c in cats}

    def loading() -> list[Category]:
        return [c for c in cats if pages[c.slug] is None and not _missed(_page_key(c))]

    # On a cold cache the fetches were just queued: give them a moment so the
    # first answer is usually complete.
    deadline = time.monotonic() + _PAGES_WAIT_SEC
    while loading() and time.monotonic() < deadline:
        time.sleep(0.1)
        for c in loading():
            pages[c.slug] = _load(_page_key(c))
    snap = engine_model.snapshot()
    taste = engine_taste.taste(snap, user_id)
    tg = tags(snap, cats)
    mine = _genre_tracks(snap, taste, tg)
    affinity = _affinity(taste, tg)
    shown: dict[str, str] = {}
    for vid in taste.owned:
        t = snap.tracks.get(vid)
        for name in text.artist_members(t.artist if t else None):
            shown.setdefault(text.fold(name), name)

    def card(c: Category) -> dict:
        hit = pages[c.slug]
        vids = mine.get(c.slug, [])
        top = sorted((a for a in shown if c.slug in tg.get(a, ())), key=lambda a: -taste.artist.get(a, 0.0))[:3]
        return {
            **c.head(),
            "mine": len(vids),
            "affinity": round(affinity[c.slug], 4),
            "artists": [shown[a] for a in top],
            "covers": _page_covers(hit[1]) if hit else [],
        }

    genres = [card(c) for c in cats if c.kind == "genre"]
    order = {g["slug"]: i for i, g in enumerate(genres)}
    genres.sort(key=lambda g: (-g["affinity"], order[g["slug"]]))
    yours = [g["slug"] for g in genres if g["mine"] >= YOURS_MIN_TRACKS][:YOURS_MAX]
    # The user's genres wear their own covers; every other tile shows the genre's.
    taken: set[str] = set()
    for g in genres:
        if g["slug"] in yours:
            g["covers"] = _distinct_covers(snap, mine[g["slug"]], taken) or g["covers"]
    return {
        "genres": genres,
        "moods": [card(c) for c in cats if c.kind == "mood"],
        "yours": yours,
        "pending": len(loading()),
    }


def detail(user_id: str, slug: str) -> dict | None:
    cat = by_slug(slug)
    if cat is None:
        return None
    hit = page(cat)
    if hit is None:
        raise Unavailable(f"no page for {slug}")
    p = hit[1]
    snap = engine_model.snapshot()
    taste = engine_taste.taste(snap, user_id)
    cats = categories()
    tg = tags(snap, cats)
    library = _genre_tracks(snap, taste, tg).get(cat.slug, []) if cat.kind == "genre" else []
    shelves = p.get("shelves") or []
    if cat.kind == "mood" and len(shelves) > 1:
        # A mood page is one shelf per scene ("Fiesta hiphop", "Fiesta turca"…):
        # YT Music's headline first, then the scenes the user listens to.
        affinity = _affinity(taste, tg)
        keys = _genre_keys(cats)
        rest = sorted(range(1, len(shelves)), key=lambda i: (-affinity[_shelf_genre(shelves[i]["title"], keys) or ""], i))
        shelves = [shelves[0]] + [shelves[i] for i in rest][: MOOD_SHELVES_MAX - 1]
    return {
        "category": cat.head(),
        "library": [snap.tracks[v].row(user_id) for v in library[:300]],
        "library_total": len(library),
        "songs": _with_catalog(snap, user_id, p.get("songs") or []),
        "shelves": [{"title": sh["title"], "playlists": _rank(sh["playlists"], taste)} for sh in shelves],
        "albums": _rank(p.get("albums") or [], taste),
    }


def _fetch_playlist(playlist_id: str) -> dict | None:
    c = _client(config.EXPLORE_LANGUAGE)
    if c is None:
        raise Unavailable("youtube music disabled")
    try:
        data = c.get_playlist(playlist_id, limit=100)
    except Exception as e:
        if "404" in str(e) or "400" in str(e):
            return None
        raise Unavailable(str(e)) from e
    songs = []
    for t in data.get("tracks") or []:
        vid = t.get("videoId")
        if not vid or t.get("isAvailable") is False:
            continue
        thumbs = t.get("thumbnails") or []
        url = max(thumbs, key=lambda x: x.get("width") or 0).get("url") if thumbs else None
        songs.append({
            "video_id": vid, "title": t.get("title") or "",
            "artists": [a["name"] for a in t.get("artists") or [] if a.get("name")],
            "thumbnail_url": _SIZE_RE.sub("=w544-h544", url) if url else None,
            "duration_sec": t.get("duration_seconds"),
        })
    thumbs = data.get("thumbnails") or []
    author = data.get("author")
    return {
        "id": playlist_id,
        "title": data.get("title") or "",
        "author": (author.get("name") if isinstance(author, dict) else author) or None,
        "description": data.get("description") or None,
        "thumbnail_url": max(thumbs, key=lambda x: x.get("width") or 0).get("url") if thumbs else None,
        "url": f"https://music.youtube.com/playlist?list={playlist_id}",
        "songs": songs,
    }


def playlist(user_id: str, playlist_id: str) -> dict | None:
    hit = _playlist_cache.get(playlist_id)
    if hit is None or time.time() - hit[0] > PLAYLIST_FRESH_SEC:
        data = _fetch_playlist(playlist_id)
        if data is None:
            return None
        if len(_playlist_cache) >= 64:
            _playlist_cache.pop(next(iter(_playlist_cache)), None)
        _playlist_cache[playlist_id] = hit = (time.time(), data)
    data = hit[1]
    snap = engine_model.snapshot()
    return {
        "playlist": {k: v for k, v in data.items() if k != "songs"},
        "tracks": _with_catalog(snap, user_id, data["songs"]),
    }
