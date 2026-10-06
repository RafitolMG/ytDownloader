"""Daily-mix lineup cache regression tests.

The lineup is cached for the whole day, so every serve must re-check it against
the catalog: a track an admin deleted kept showing (and playing from the browser
cache) in the home page mixes until the next day's rebuild.
"""
from src import db, discovery
from src.auth import CurrentUser

USER = CurrentUser(session_id="s-mix", user_id="u-mix", username="u-mix", role="USER")


def _register(vid):
    db.register_track(
        video_id=vid, codec="mp3", bitrate="192", title=f"song {vid}", artist="Band",
        duration_sec=200, thumbnail_url=f"thumb-{vid}", source_url="u",
        file_path=f"/nonexistent/{vid}.mp3", file_size=1, sha256=None,
    )


def _cache_lineup(monkeypatch, mixes):
    monkeypatch.setattr(discovery, "_lineup_cache", {})
    monkeypatch.setattr(
        discovery, "_build_daily_mixes", lambda *a: {"mixes": mixes, "personalized": False}
    )


def _mix(track_ids, external_ids=()):
    rows = db.list_catalog_by_video_ids(USER.user_id, list(track_ids))
    return {
        "tracks": rows,
        "external": [{"video_id": v, "thumbnail_url": f"ext-{v}"} for v in external_ids],
        "cover_urls": [],
    }


def test_deleted_track_drops_out_of_the_cached_lineup(monkeypatch):
    for vid in ("mixDelA0001", "mixKeepA001", "mixGoneOnly"):
        _register(vid)
    _cache_lineup(monkeypatch, [_mix(["mixDelA0001", "mixKeepA001"]), _mix(["mixGoneOnly"])])
    discovery._daily_mixes_impl(4, 40, USER)  # build + cache today's lineup

    db.delete_track_master("mixDelA0001", "mp3", "192")
    db.delete_track_master("mixGoneOnly", "mp3", "192")
    mixes = discovery._daily_mixes_impl(4, 40, USER)["mixes"]

    assert [[t["video_id"] for t in m["tracks"]] for m in mixes] == [["mixKeepA001"]]
    assert mixes[0]["cover_urls"] == ["thumb-mixKeepA001"]


def test_downloaded_external_is_promoted_into_tracks(monkeypatch):
    _register("mixOwnedB01")
    _cache_lineup(monkeypatch, [_mix(["mixOwnedB01"], external_ids=["mixLaterB01"])])
    discovery._daily_mixes_impl(4, 40, USER)

    _register("mixLaterB01")
    mix = discovery._daily_mixes_impl(4, 40, USER)["mixes"][0]

    assert [t["video_id"] for t in mix["tracks"]] == ["mixOwnedB01", "mixLaterB01"]
    assert mix["external"] == []
