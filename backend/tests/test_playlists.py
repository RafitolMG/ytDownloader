"""Playlist covers and what an import carries over from the original list."""
import base64
import io
import os
import uuid

import pytest
from fastapi import HTTPException
from PIL import Image

from src import config, covers, db
from src.api import routes
from src.auth import CurrentUser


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


# ── uploaded covers ───────────────────────────────────────────────────────────

OWNER = CurrentUser("s", "u-cover", "owner", "USER")
STRANGER = CurrentUser("s", "u-cover-other", "other", "USER")


@pytest.fixture(autouse=True)
def _covers_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "PLAYLIST_COVERS_DIR", str(tmp_path / "covers"))
    monkeypatch.setattr(routes, "_cover_limiter", routes.rate_limit.SlidingWindowLimiter(100, 60))


def _data_url(img: Image.Image, fmt: str = "PNG", **save) -> str:
    buf = io.BytesIO()
    img.save(buf, fmt, **save)
    return f"data:image/{fmt.lower()};base64," + base64.b64encode(buf.getvalue()).decode()


def _upload(pid: str, image: str, user: CurrentUser = OWNER) -> str:
    return routes.upload_playlist_cover(pid, routes.PlaylistCoverUpload(image=image), user=user)["cover_url"]


def _stored(url: str) -> Image.Image:
    path = covers.path_for(url.removeprefix(covers.URL_PREFIX))
    return Image.open(path)


def test_an_upload_is_stored_as_a_square_jpeg_without_metadata():
    pid = _playlist(OWNER.user_id, [])
    exif = Image.Exif()
    exif[0x8825] = {2: (40.0, 25.0, 0.0)}  # GPS latitude
    url = _upload(pid, _data_url(Image.new("RGB", (1600, 900), "red"), "JPEG", exif=exif))

    assert db.get_playlist(pid)["cover_url"] == url
    with _stored(url) as im:
        assert (im.format, im.size) == ("JPEG", (900, 900))
        assert not im.getexif()


def test_a_big_image_is_scaled_down_and_a_small_one_kept():
    pid = _playlist(OWNER.user_id, [])
    with _stored(_upload(pid, _data_url(Image.new("RGB", (3000, 2000))))) as im:
        assert im.size == (covers.SIZE, covers.SIZE)
    with _stored(_upload(pid, _data_url(Image.new("RGBA", (300, 400), (0, 0, 0, 0))))) as im:
        assert (im.mode, im.size) == ("RGB", (300, 300))


@pytest.mark.parametrize("image", [
    "data:image/png;base64,bm90IGFuIGltYWdl",  # "not an image"
    "data:image/png;base64,%%%",
    "data:image/svg+xml;base64," + base64.b64encode(b"<svg xmlns='http://www.w3.org/2000/svg'/>").decode(),
])
def test_anything_but_a_bitmap_is_refused(image):
    pid = _playlist(OWNER.user_id, [])
    with pytest.raises(HTTPException) as e:
        _upload(pid, image)
    assert e.value.status_code == 422
    assert db.get_playlist(pid)["cover_url"] is None


def test_a_huge_canvas_is_refused_before_it_is_decoded():
    pid = _playlist(OWNER.user_id, [])
    with pytest.raises(HTTPException) as e:
        _upload(pid, _data_url(Image.new("1", (5000, 5000))))
    assert e.value.status_code == 422


def test_only_the_owner_can_change_the_cover():
    pid = _playlist(OWNER.user_id, [])
    with pytest.raises(HTTPException) as e:
        _upload(pid, _data_url(Image.new("RGB", (10, 10))), user=STRANGER)
    assert e.value.status_code == 403
    with pytest.raises(HTTPException):
        routes.delete_playlist_cover(pid, user=STRANGER)


def test_replacing_or_removing_a_cover_deletes_the_old_file():
    pid = _playlist(OWNER.user_id, [])
    first = _upload(pid, _data_url(Image.new("RGB", (10, 10))))
    second = _upload(pid, _data_url(Image.new("RGB", (10, 10), "blue")))
    assert first != second
    assert not os.path.exists(covers.path_for(first.removeprefix(covers.URL_PREFIX)))

    routes.delete_playlist_cover(pid, user=OWNER)
    assert db.get_playlist(pid)["cover_url"] is None
    assert os.listdir(config.PLAYLIST_COVERS_DIR) == []


def test_deleting_a_playlist_deletes_its_cover():
    pid = _playlist(OWNER.user_id, [])
    _upload(pid, _data_url(Image.new("RGB", (10, 10))))
    routes.delete_playlist(pid, user=OWNER)
    assert os.listdir(config.PLAYLIST_COVERS_DIR) == []


def test_the_cover_route_only_serves_names_it_made():
    pid = _playlist(OWNER.user_id, [])
    url = _upload(pid, _data_url(Image.new("RGB", (10, 10))))
    res = routes.playlist_cover_file(url.removeprefix(covers.URL_PREFIX))
    assert res.media_type == "image/jpeg"
    assert res.headers["x-content-type-options"] == "nosniff"
    for name in ("../queue.db", "x.jpg", "0" * 32 + ".png"):
        with pytest.raises(HTTPException) as e:
            routes.playlist_cover_file(name)
        assert e.value.status_code == 404


def test_a_null_description_in_a_patch_clears_it():
    pid = _playlist(OWNER.user_id, [])
    db.update_playlist(pid, description="from the original")
    routes.patch_playlist(pid, routes.PlaylistUpdate(name="kept"), user=OWNER)
    assert db.get_playlist(pid)["description"] == "from the original"
    routes.patch_playlist(pid, routes.PlaylistUpdate(description=None), user=OWNER)
    assert db.get_playlist(pid)["description"] is None
