"""Playlist covers and what an import carries over from the original list."""
import uuid

from src import db


def _track(video_id: str, album: str | None) -> None:
    db.register_track(
        video_id=video_id, codec="mp3", bitrate="320", title=video_id, artist="a",
        album=album, album_artist=None, release_year=None, duration_sec=200,
        thumbnail_url=f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
        source_url=f"https://www.youtube.com/watch?v={video_id}",
        file_path=f"/tmp/{video_id}.mp3", file_size=1, sha256=None,
    )


def _playlist(owner: str, tracks: list[tuple[str, str | None]]) -> str:
    pid = f"pl-{uuid.uuid4().hex[:8]}"
    db.create_playlist(playlist_id=pid, owner_id=owner, name=pid)
    for vid, album in tracks:
        _track(vid, album)
        db.add_track_to_playlist(pid, vid, "mp3", "320")
    return pid


def _cover_ids(owner: str, pid: str) -> list[str]:
    row = next(p for p in db.list_playlists(owner) if p["id"] == pid)
    return [u.split("/vi/")[1].split("/")[0] for u in row["cover_urls"]]


def test_the_collage_takes_one_cover_per_album_in_playlist_order():
    pid = _playlist("u-collage", [
        ("c-a1", "Album A"), ("c-a2", "album a "), ("c-b1", "Album B"),
        ("c-x1", None), ("c-a3", "Album A"), ("c-c1", "Album C"), ("c-d1", "Album D"),
    ])
    # Album titles match case- and space-insensitively; a track with no album is its own.
    assert _cover_ids("u-collage", pid) == ["c-a1", "c-b1", "c-x1", "c-c1"]


def test_a_single_album_playlist_has_a_single_cover():
    pid = _playlist("u-collage-one", [(f"c-s{i}", "Same Album") for i in range(6)])
    assert _cover_ids("u-collage-one", pid) == ["c-s0"]


def test_an_empty_playlist_has_no_collage():
    pid = _playlist("u-collage-empty", [])
    assert _cover_ids("u-collage-empty", pid) == []
