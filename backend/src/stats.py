"""
Listening stats over calendar periods, in minutes listened.

Only what plays inside the app counts. Minutes come from listen_events, the
time actually listened; before those existed each play counts as the whole
song, and the answer says when a period leans on that estimate. Periods are
calendar weeks, months and years in the listener's time zone, each compared
with the one before it (up to the same point, while the period is running).
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from src import db, explore
from src.engine import model as engine_model

PERIODS = ("week", "month", "year", "all", "days")
LISTEN_MIN_SEC = 30
TOP_TRACKS = 10
TOP_ARTISTS = 10
TOP_ALBUMS = 8
TOP_GENRES = 6
TOP_NEW = 8


@dataclass(frozen=True)
class Listen:
    video_id: str
    at: datetime
    seconds: float
    estimated: bool


def _zone(tz: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(tz or "UTC")
    except Exception:
        return ZoneInfo("UTC")


def _add_months(d: date, n: int) -> date:
    years, month = divmod(d.month - 1 + n, 12)
    return date(d.year + years, month + 1, 1)


def bounds(period: str, offset: int, today: date, days: int = 30) -> tuple[date, date]:
    if period == "days":
        end = today + timedelta(days=1 - days * offset)
        return end - timedelta(days=days), end
    if period == "week":
        start = today - timedelta(days=today.weekday(), weeks=offset)
        return start, start + timedelta(days=7)
    if period == "month":
        start = _add_months(today.replace(day=1), -offset)
        return start, _add_months(start, 1)
    start = date(today.year - offset, 1, 1)
    return start, date(start.year + 1, 1, 1)


def _previous(period: str, start: date, days: int = 30) -> tuple[date, date]:
    if period == "days":
        return start - timedelta(days=days), start
    if period == "week":
        return start - timedelta(days=7), start
    if period == "month":
        return _add_months(start, -1), start
    return date(start.year - 1, 1, 1), start


def _artists(row: dict | None) -> list[str]:
    return [a.strip() for a in ((row or {}).get("artist") or "").split(",") if a.strip()]


def _display(key: str, spellings: Counter[str]) -> str:
    """The name on the artist's YouTube Music page when known, else the
    spelling the library uses most."""
    mapped = db.artist_name(key)
    row = db.get_artist(mapped["artist_id"]) if mapped and mapped["artist_id"] else None
    return row["name"] if row else spellings.most_common(1)[0][0]


def _minutes(seconds: float) -> int:
    return round(seconds / 60)


def _timeline(period: str, start: date, end: date, listens: list[Listen]) -> tuple[str, list[dict]]:
    if period in ("week", "month") or (period == "days" and (end - start).days <= 62):
        unit, keys = "day", [(start + timedelta(days=i)).isoformat() for i in range((end - start).days)]
        key = lambda d: d.isoformat()  # noqa: E731
    elif period == "year" or (end.year - start.year) * 12 + end.month - start.month <= 36:
        unit = "month"
        first = start.replace(day=1)
        keys, d = [], first
        while d < end:
            keys.append(d.strftime("%Y-%m"))
            d = _add_months(d, 1)
        key = lambda d: d.strftime("%Y-%m")  # noqa: E731
    else:
        unit, keys = "year", [str(y) for y in range(start.year, end.year + 1)]
        key = lambda d: str(d.year)  # noqa: E731
    seconds: Counter[str] = Counter()
    for listen in listens:
        seconds[key(listen.at.date())] += listen.seconds
    return unit, [{"bucket": k, "minutes": _minutes(seconds[k])} for k in keys]


def _genres(listens: list[Listen]) -> list[dict]:
    cats = {c.slug: c for c in explore.categories(wait=False) if c.kind == "genre"}
    if not cats:
        return []
    snap = engine_model.snapshot()
    tags = explore.tags(snap)
    seconds: Counter[str] = Counter()
    for listen in listens:
        track = snap.tracks.get(listen.video_id)
        slugs = [s for s in explore.track_genres(track, tags) if s in cats] if track else []
        for slug in slugs:
            seconds[slug] += listen.seconds / len(slugs)
    total = sum(seconds.values())
    return [
        {"slug": slug, "title": cats[slug].title, "title_en": cats[slug].title_en,
         "minutes": _minutes(sec), "share": round(sec / total, 3)}
        for slug, sec in seconds.most_common(TOP_GENRES)
    ] if total else []


def build(
    user_id: str, period: str, offset: int, tz: str | None, now: datetime | None = None, days: int = 30,
) -> dict:
    zone = _zone(tz)
    local_now = (now or datetime.now(timezone.utc)).astimezone(zone)
    today = local_now.date()
    log = [
        Listen(vid, datetime.fromisoformat(at).astimezone(zone), sec, est)
        for vid, at, sec, est in db.listen_log(user_id)
    ]
    log.sort(key=lambda listen: listen.at)
    first_day = log[0].at.date() if log else today

    if period == "all":
        start, end = first_day, today + timedelta(days=1)
    else:
        start, end = bounds(period, offset, today, days)
    listens = [listen for listen in log if start <= listen.at.date() < end]
    meta = db.catalog_items([listen.video_id for listen in log], user_id)

    out: dict = {
        "period": period,
        "offset": offset,
        "start": start.isoformat(),
        "end": end.isoformat(),
        "has_listens": bool(log),
        "has_previous": period != "all" and start > first_day,
        "has_next": period != "all" and offset > 0,
        "estimated_until": None,
    }
    if any(listen.estimated for listen in listens):
        real = next((listen.at.date() for listen in log if not listen.estimated), None)
        out["estimated_until"] = (real or today).isoformat()

    out["totals"] = {
        "minutes": _minutes(sum(listen.seconds for listen in listens)),
        "listens": sum(1 for listen in listens if listen.seconds >= LISTEN_MIN_SEC),
        "tracks": len({listen.video_id for listen in listens if listen.video_id in meta}),
        "artists": len({db.fold(a) for listen in listens for a in _artists(meta.get(listen.video_id))}),
        "days": len({listen.at.date() for listen in listens}),
    }

    out["previous"] = None
    if period != "all":
        pstart, pend = _previous(period, start, days)
        lo = datetime.combine(pstart, time(), zone)
        hi = datetime.combine(pend, time(), zone)
        if offset == 0:
            hi = min(hi, lo + (local_now - datetime.combine(start, time(), zone)))
        prev = [listen for listen in log if lo <= listen.at < hi]
        out["previous"] = {
            "minutes": _minutes(sum(listen.seconds for listen in prev)),
            "listens": sum(1 for listen in prev if listen.seconds >= LISTEN_MIN_SEC),
            "partial": offset == 0,
        }

    out["unit"], out["timeline"] = _timeline(period, start, end, listens)

    hours = [0.0] * 24
    weekdays = [0.0] * 7
    for listen in listens:
        hours[listen.at.hour] += listen.seconds
        weekdays[listen.at.weekday()] += listen.seconds
    out["clock"] = {"hours": [_minutes(s) for s in hours], "weekdays": [_minutes(s) for s in weekdays]}

    track_sec: Counter[str] = Counter()
    track_n: Counter[str] = Counter()
    artist_sec: Counter[str] = Counter()
    artist_n: Counter[str] = Counter()
    spellings: dict[str, Counter[str]] = {}
    albums: dict[tuple[str, str], dict] = {}
    for listen in listens:
        row = meta.get(listen.video_id)
        if row is None:
            continue
        heard = listen.seconds >= LISTEN_MIN_SEC
        track_sec[listen.video_id] += listen.seconds
        track_n[listen.video_id] += heard
        names = _artists(row)
        for name in names:
            k = db.fold(name)
            artist_sec[k] += listen.seconds
            artist_n[k] += heard
            spellings.setdefault(k, Counter())[name] += 1
        if row.get("album"):
            lead = row.get("album_artist") or (names[0] if names else "")
            a = albums.setdefault((db.fold(row["album"]), db.fold(lead)), {
                "album": row["album"], "artist": lead or None, "seconds": 0.0,
                "tracks": Counter(),
            })
            a["seconds"] += listen.seconds
            a["tracks"][listen.video_id] += listen.seconds

    names: dict[str, str] = {}

    def name_of(k: str) -> str:
        if k not in names:
            names[k] = _display(k, spellings[k])
        return names[k]

    out["top_tracks"] = [
        {**meta[vid], "minutes": _minutes(sec), "listens": track_n[vid]}
        for vid, sec in track_sec.most_common(TOP_TRACKS) if sec >= LISTEN_MIN_SEC
    ]
    out["top_artists"] = [
        {"artist": name_of(k), "minutes": _minutes(sec), "listens": artist_n[k]}
        for k, sec in artist_sec.most_common(TOP_ARTISTS) if sec >= LISTEN_MIN_SEC
    ]
    # An album counts once more than one of its songs was played: otherwise a
    # library of singles would repeat the top songs under another heading.
    ranked = sorted(
        (a for a in albums.values() if len(a["tracks"]) > 1 and a["seconds"] >= LISTEN_MIN_SEC),
        key=lambda a: -a["seconds"],
    )
    out["top_albums"] = [
        {"album": a["album"], "artist": a["artist"], "minutes": _minutes(a["seconds"]),
         "tracks": len(a["tracks"]),
         "thumbnail_url": meta[a["tracks"].most_common(1)[0][0]].get("thumbnail_url")}
        for a in ranked[:TOP_ALBUMS]
    ]
    out["top_genres"] = _genres(listens)

    out["discoveries"] = None
    if period != "all":
        first_track: dict[str, date] = {}
        first_artist: dict[str, date] = {}
        for listen in log:
            first_track.setdefault(listen.video_id, listen.at.date())
            for name in _artists(meta.get(listen.video_id)):
                first_artist.setdefault(db.fold(name), listen.at.date())
        new_artists = [
            k for k in artist_sec
            if start <= first_artist.get(k, start) < end and artist_sec[k] >= LISTEN_MIN_SEC
        ]
        new_tracks = [
            v for v in track_sec
            if start <= first_track.get(v, start) < end and track_sec[v] >= LISTEN_MIN_SEC
        ]
        out["discoveries"] = {
            "artists": [
                {"artist": name_of(k), "minutes": _minutes(artist_sec[k])}
                for k in sorted(new_artists, key=lambda k: -artist_sec[k])[:TOP_NEW]
            ],
            "artist_count": len(new_artists),
            "tracks": [
                {**meta[v], "minutes": _minutes(track_sec[v])}
                for v in sorted(new_tracks, key=lambda v: -track_sec[v])[:TOP_NEW]
            ],
            "track_count": len(new_tracks),
        }
    return out
