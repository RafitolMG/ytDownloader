"""Artist identity from YouTube Music: credits by channel id resolve to the
name on each artist's page, and photos are looked up behind the request."""
import pytest

from src import artists, config, db, ytmusic

PAGES = {
    "UCnatos": {"name": "Natos y Waor", "thumbnails": [{"url": "https://lh3/x=w540-h225-p-l90-rj"}]},
    "UCwaor": {"name": "Waor", "thumbnails": []},
    "UCrels": {"name": "Rels B", "thumbnails": [{"url": "https://lh3/r=w1920-h800-p-l90-rj"}]},
}


class FakeClient:
    def __init__(self):
        self.watch_calls = 0

    def get_watch_playlist(self, videoId, limit=25):
        self.watch_calls += 1
        if videoId == "boom0000001":
            raise RuntimeError("network down")
        credits = {
            "rumba000001": [{"name": "Natos", "id": "UCnatos"}, {"name": "Waor", "id": "UCwaor"}],
            "monte000001": [{"name": "Natos y Waor", "id": "UCnatos"}, {"name": "Natos", "id": "UCnatos"}],
            "baila000001": [{"name": "Rels B", "id": "UCrels"}],
        }.get(videoId)
        if credits is None:
            return {"tracks": [{"videoId": "someOtherId", "artists": [{"name": "X", "id": "UCx"}]}]}
        return {"tracks": [{"videoId": videoId, "artists": credits}]}

    def get_artist(self, channel_id):
        return PAGES[channel_id]

    def search(self, query, filter=None, limit=20):
        if query.lower() == "rels b":
            return [{"artist": "Rels B", "browseId": "UCrels"}]
        return [{"artist": "Someone Else", "browseId": "UCother"}]


@pytest.fixture
def client(monkeypatch):
    fake = FakeClient()
    monkeypatch.setattr(config, "YTMUSIC_ENABLED", True)
    monkeypatch.setattr(ytmusic, "_get_client", lambda: fake)
    monkeypatch.setattr(artists, "_schedule", lambda key, fn, *args: fn(*args))
    with db._write() as c:
        for table in ("artists", "artist_names", "artist_credits"):
            c.execute(f"DELETE FROM {table}")
    return fake


def test_credits_use_each_artists_page_name_once(client):
    assert artists.credits("rumba000001") == ["Natos y Waor", "Waor"]
    assert artists.credits("monte000001") == ["Natos y Waor"]


def test_credits_are_remembered_and_unknown_videos_answer_empty(client):
    artists.credits("rumba000001")
    artists.credits("rumba000001")
    assert client.watch_calls == 1
    assert artists.credits("notinytm001") == []
    assert artists.credits("boom0000001") is None
    assert db.get_artist_credits("boom0000001") is None


def test_clean_artists_prefers_the_credits(client, monkeypatch):
    monkeypatch.setattr(client, "get_song", lambda vid: pytest.fail("author string not needed"), raising=False)
    assert ytmusic.clean_artists("baila000001") == ["Rels B"]


def test_repair_rewrites_stored_credit_lists(client):
    db.register_track(
        video_id="baila000001", codec="mp3", bitrate="320", title="Baila Más",
        artist="Rels B, Javier Simón", duration_sec=200, thumbnail_url=None, source_url="u",
        file_path="/nonexistent", file_size=1, sha256=None,
    )
    assert artists.repair_once(limit=500) >= 1
    assert db.get_track("baila000001", "mp3", "320")["artist"] == "Rels B"


def test_images_come_square_from_the_page_and_misses_settle(client):
    found, pending = artists.images(["Rels B", "Nadie"])
    assert (found, pending) == ({}, ["Rels B", "Nadie"])
    found, pending = artists.images(["Rels B", "Nadie"])
    assert pending == []
    assert found == {"Rels B": "https://lh3/r=w544-h544-p-l90-rj", "Nadie": None}
