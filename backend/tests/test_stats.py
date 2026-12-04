"""Listening stats: calendar bounds, minutes from listen events vs. estimated
legacy plays, the like-for-like comparison and the album / discovery rules."""
from datetime import date, datetime, timezone

import pytest

from src import db, explore, stats

U = "u-stats"
NOW = datetime(2026, 12, 4, 12, 0, tzinfo=timezone.utc)


def _track(vid, artist, *, album=None, duration=200):
    db.register_track(
        video_id=vid, codec="mp3", bitrate="320", title=f"song {vid}", artist=artist,
        album=album, duration_sec=duration, thumbnail_url=f"th-{vid}", source_url="u",
        file_path="/nonexistent", file_size=1, sha256=None,
    )


def _play(vid, at):
    with db._write() as c:
        c.execute("INSERT INTO plays (user_id, video_id, codec, bitrate, played_at) VALUES (?,?,?,?,?)",
                  (U, vid, "mp3", "320", at))


def _listen(vid, at, sec, outcome="complete"):
    with db._write() as c:
        c.execute("INSERT INTO listen_events (user_id, video_id, at, listened_sec, outcome) VALUES (?,?,?,?,?)",
                  (U, vid, at, sec, outcome))


@pytest.fixture(autouse=True)
def world(monkeypatch):
    monkeypatch.setattr(explore, "categories", lambda wait=True: [])
    with db._write() as c:
        c.execute("DELETE FROM plays WHERE user_id = ?", (U,))
        c.execute("DELETE FROM listen_events WHERE user_id = ?", (U,))
    _track("stA00000001", "Rels B", album="LA CURVA", duration=180)
    _track("stA00000002", "Rels B, Duki", album="LA CURVA", duration=240)
    _track("stB00000001", "Kristina", album="Solo", duration=120)
    # Legacy: plays only, before the first listen event → whole song each.
    _play("stA00000001", "2026-11-10T10:00:00+00:00")
    _play("stB00000001", "2026-11-11T10:00:00+00:00")
    # Real listens from Dec 3 on.
    _listen("stA00000001", "2026-12-03T09:00:00+00:00", 150)
    _listen("stA00000002", "2026-12-03T23:30:00+00:00", 240)
    _listen("stB00000001", "2026-12-04T10:00:00+00:00", 9, "skip")


def test_calendar_bounds():
    d = date(2026, 12, 4)
    assert stats.bounds("week", 0, d) == (date(2026, 11, 30), date(2026, 12, 7))
    assert stats.bounds("month", 1, d) == (date(2026, 11, 1), date(2026, 12, 1))
    assert stats.bounds("month", 12, d) == (date(2025, 12, 1), date(2026, 1, 1))
    assert stats.bounds("year", 1, d) == (date(2025, 1, 1), date(2026, 1, 1))


def test_minutes_come_from_listen_events_and_skips_are_not_listens():
    r = stats.build(U, "month", 0, "Europe/Madrid", now=NOW)
    assert r["totals"]["minutes"] == round((150 + 240 + 9) / 60)
    assert r["totals"]["listens"] == 2
    assert r["estimated_until"] is None
    assert [a["artist"] for a in r["top_artists"]] == ["Rels B", "Duki"]
    assert r["top_artists"][0]["minutes"] == round(390 / 60)


def test_legacy_plays_count_the_whole_song_and_are_flagged():
    r = stats.build(U, "month", 1, "Europe/Madrid", now=NOW)
    assert r["totals"]["minutes"] == round((180 + 120) / 60)
    assert r["estimated_until"] == "2026-12-03"
    assert r["has_next"] and r["has_previous"] is False


def test_days_follow_the_listeners_time_zone():
    r = stats.build(U, "week", 0, "Europe/Madrid", now=NOW)
    by_day = {b["bucket"]: b["minutes"] for b in r["timeline"]}
    # 23:30 UTC on the 3rd is already the 4th in Madrid.
    assert by_day["2026-12-03"] == round(150 / 60)
    assert by_day["2026-12-04"] == round((240 + 9) / 60)
    assert r["clock"]["hours"][0] == 4


def test_running_period_is_compared_up_to_the_same_point():
    r = stats.build(U, "month", 0, "Europe/Madrid", now=NOW)
    # November 1–4 had nothing; the plays on the 10th and 11th are past that point.
    assert r["previous"] == {"minutes": 0, "listens": 0, "partial": True}
    full = stats.build(U, "month", 0, "Europe/Madrid", now=datetime(2026, 12, 31, 12, tzinfo=timezone.utc))
    assert full["previous"]["minutes"] == round(300 / 60)


def test_an_album_needs_two_of_its_songs_and_discoveries_are_first_listens():
    r = stats.build(U, "month", 0, "Europe/Madrid", now=NOW)
    assert [a["album"] for a in r["top_albums"]] == ["LA CURVA"]
    assert r["top_albums"][0]["tracks"] == 2
    new = r["discoveries"]
    # Rels B and Kristina were first heard in November; Duki is new.
    assert [a["artist"] for a in new["artists"]] == ["Duki"]
    assert [t["video_id"] for t in new["tracks"]] == ["stA00000002"]


def test_genres_split_a_song_between_its_genres(monkeypatch):
    cat = explore.Category(slug="hip-hop", kind="genre", title="Hip hop", title_en="Hip-hop", params="p")
    pop = explore.Category(slug="pop", kind="genre", title="Pop", title_en="Pop", params="q")
    monkeypatch.setattr(explore, "categories", lambda wait=True: [cat, pop])
    monkeypatch.setattr(explore, "tags", lambda snap: {})
    monkeypatch.setattr(explore, "track_genres", lambda t, tags: {"hip-hop", "pop"})
    r = stats.build(U, "month", 0, "Europe/Madrid", now=NOW)
    shares = {g["slug"]: g["share"] for g in r["top_genres"]}
    assert shares == {"hip-hop": 0.5, "pop": 0.5}


def test_rolling_days_and_the_old_app_shape(monkeypatch):
    from src.api import routes
    from src.auth import CurrentUser

    r = stats.build(U, "days", 0, "Europe/Madrid", now=NOW, days=30)
    assert (r["start"], r["end"]) == ("2026-11-05", "2026-12-05")
    assert r["totals"]["listens"] == 4
    monkeypatch.setattr(stats, "build", lambda *a, **k: r)
    old = routes.my_stats(window_days=30, user=CurrentUser("s", U, U, "USER"), tz="Europe/Madrid")
    assert old["total_plays"] == 4 and old["top_artists"][0] == {"artist": "Rels B", "play_count": r["top_artists"][0]["listens"]}
    assert old["top_tracks"][0]["play_count"] == r["top_tracks"][0]["listens"]
