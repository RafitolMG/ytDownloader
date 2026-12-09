"""The preview proxy picks a format the client can play."""
from src import ytDownloaderFunctions as ytf


class _FakeYDL:
    def __init__(self, opts):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def extract_info(self, url, download=False):
        return {
            "url": "https://top",
            "formats": [
                {"url": "https://opus50", "ext": "webm", "acodec": "opus", "vcodec": "none", "abr": 50},
                {"url": "https://opus130", "ext": "webm", "acodec": "opus", "vcodec": "none", "abr": 130},
                {"url": "https://aac128", "ext": "m4a", "acodec": "mp4a.40.2", "vcodec": "none", "abr": 128},
                {"url": "https://video", "ext": "mp4", "acodec": "mp4a.40.2", "vcodec": "avc1", "tbr": 900},
            ],
        }


def test_preview_prefers_aac_when_asked(monkeypatch):
    monkeypatch.setattr(ytf.yt_dlp, "YoutubeDL", _FakeYDL)
    got = ytf.get_audio_stream_url("https://www.youtube.com/watch?v=aaaaaaaaaaa", prefer="m4a")
    assert got["url"] == "https://aac128"
    assert got["ext"] == "m4a"


def test_preview_default_is_unchanged(monkeypatch):
    monkeypatch.setattr(ytf.yt_dlp, "YoutubeDL", _FakeYDL)
    got = ytf.get_audio_stream_url("https://www.youtube.com/watch?v=aaaaaaaaaaa")
    # lowest audio-only format at or above 96 kbps
    assert got["url"] == "https://aac128"

