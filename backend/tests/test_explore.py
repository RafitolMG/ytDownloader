"""Explore: YouTube Music genre pages parsed, cached and crossed with the catalog."""
import json
import os
import time
from datetime import UTC, datetime, timedelta

import pytest

from src import db, explore
from src.engine import model, related

USER = "u-explore"
FIXTURE = os.path.join(os.path.dirname(__file__), "fixtures", "ytm_genre_latina.json")


# ── raw innertube shapes ──────────────────────────────────────────────────────

def _thumb(key):
    return {"musicThumbnailRenderer": {"thumbnail": {"thumbnails": [
        {"url": f"https://lh3.googleusercontent.com/{key}=w60-h60-l90-rj", "width": 60, "height": 60},
        {"url": f"https://lh3.googleusercontent.com/{key}=w120-h120-l90-rj", "width": 120, "height": 120},
    ]}}}


def _song(vid, title, artist):
    col = lambda runs: {"musicResponsiveListItemFlexColumnRenderer": {"text": {"runs": runs}}}  # noqa: E731
    return {"musicResponsiveListItemRenderer": {
        "thumbnail": _thumb(vid),
        "flexColumns": [
            col([{"text": title, "navigationEndpoint": {"watchEndpoint": {"videoId": vid}}}]),
            col([{"text": artist, "navigationEndpoint": {"browseEndpoint": {"browseId": "UC" + vid}}},
                 {"text": " • "}, {"text": "1 M de visualizaciones"}]),
        ],
        "playlistItemData": {"videoId": vid},
    }}


def _playlist(pid, title, subtitle):
    return {"musicTwoRowItemRenderer": {
        "thumbnailRenderer": _thumb(pid), "title": {"runs": [{"text": title}]},
        "subtitle": {"runs": [{"text": subtitle}]},
        "navigationEndpoint": {"browseEndpoint": {"browseId": "VL" + pid}},
    }}


def _album(aid, title, artist):
    return {"musicTwoRowItemRenderer": {
        "thumbnailRenderer": _thumb(aid), "title": {"runs": [{"text": title}]},
        "subtitle": {"runs": [{"text": "Álbum"}, {"text": " • "},
                              {"text": artist, "navigationEndpoint": {"browseEndpoint": {"browseId": "UC" + aid}}}]},
        "navigationEndpoint": {"browseEndpoint": {"browseId": aid}},
    }}


def _page(*shelves):
    return {"contents": {"singleColumnBrowseResultsRenderer": {"tabs": [{"tabRenderer": {"content": {
        "sectionListRenderer": {"contents": [
            {"musicCarouselShelfRenderer": {
                "header": {"musicCarouselShelfBasicHeaderRenderer": {"title": {"runs": [{"text": title}]}}},
                "contents": items,
            }} for title, items in shelves
        ]}}}}]}}}


PAGES = {
    "p-hiphop": _page(
        ("Canciones", [_song("expS0000001", "Calle Fría", "Rapero Dos"), _song("expH0000001", "Bloque", "Rapero Dos")]),
        ("Listas destacadas", [_playlist("RDCLAK5uy_other", "Rap Alemán", "Kurt Brandt, Hans Vogel"),
                               _playlist("RDCLAK5uy_mine", "Rap Nacional", "Otro Más, Rapero Dos")]),
        ("Comunidad", [_playlist("PLcommunity01", "Mi lista", "Alguien")]),
        ("Álbumes", [_album("MPREb_exp0001", "Barrio", "Rapero Dos")]),
    ),
    "p-latin": _page(("Listas destacadas", [_playlist("RDCLAK5uy_latin", "Latin Now", "Cantante Uno, Feid")])),
    "p-scores": _page(("Canciones", [_song("expS0000002", "Tema Épico", "Orquesta Seis"),
                                     _song("expS0000003", "Coral", "Coro Siete"),
                                     _song("expS0000004", "Marcha", "Banda Ocho")])),
    "p-party": _page(("Hoy fiesta", [_playlist("RDCLAK5uy_party", "Fiesta", "Lista de reproducción • YouTube Music"),
                                     _playlist("RDCLAK5uy_prty2", "Más Fiesta", "Playlist • YouTube Music")]),
                     ("Fiesta turca", [_playlist("RDCLAK5uy_turk1", "Türkçe", "Playlist • YouTube Music")]),
                     ("Fiesta hiphop", [_playlist("RDCLAK5uy_hip01", "Hip Hop Party", "Playlist • YouTube Music")])),
}
CATEGORIES = {
    "es": {"Estados de ánimo y momentos": [{"title": "Fiesta", "params": "p-party"}],
           "Géneros": [{"title": "Hip hop", "params": "p-hiphop"}, {"title": "Latina", "params": "p-latin"},
                       {"title": "Bandas sonoras", "params": "p-scores"}]},
    "en": {"Moods & moments": [{"title": "Party", "params": "p-party"}],
           "Genres": [{"title": "Hip-Hop", "params": "p-hiphop"}, {"title": "Latin", "params": "p-latin"},
                      {"title": "Soundtracks", "params": "p-scores"}]},
}


class FakeYTM:
    def __init__(self, language):
        self.language = language
        self.calls = 0

    def get_mood_categories(self):
        return CATEGORIES[self.language]

    def _send_request(self, endpoint, body):
        self.calls += 1
        return PAGES[body["params"]]

    def get_playlist(self, playlistId, limit=100):
        if playlistId != "RDCLAK5uy_mine":
            raise Exception("Server returned HTTP 404: Not Found")
        return {"title": "Rap Nacional", "author": {"name": "YouTube Music"}, "thumbnails": [], "tracks": [
            {"videoId": "expH0000001", "title": "Bloque", "artists": [{"name": "Rapero Dos"}], "duration_seconds": 180},
            {"videoId": "expNew00001", "title": "Nueva", "artists": [{"name": "Otro Más"}], "duration_seconds": 200},
            {"videoId": None, "title": "No disponible"},
        ]}


@pytest.fixture
def ytm(monkeypatch):
    clients = {lang: FakeYTM(lang) for lang in ("es", "en")}
    monkeypatch.setattr(explore, "_client", lambda language: clients[language])
    monkeypatch.setattr(explore, "_mem_cache", {})
    monkeypatch.setattr(explore, "_miss_cache", {})
    monkeypatch.setattr(explore, "_playlist_cache", {})
    monkeypatch.setattr(explore, "_tags_cache", None)
    monkeypatch.setattr(related, "prime", lambda seeds: None)
    with db._write() as c:
        c.execute("DELETE FROM ytm_cache")
    return clients


def _track(vid, title, artist, owner=USER):
    db.register_track(
        video_id=vid, codec="mp3", bitrate="320", title=title, artist=artist, duration_sec=200,
        thumbnail_url=f"https://i.ytimg.com/vi/{vid}/mqdefault.jpg",
        source_url=f"https://www.youtube.com/watch?v={vid}",
        file_path=f"/nonexistent/{vid}.mp3", file_size=1, sha256=None,
    )
    if owner:
        db.link_owner(owner_id=owner, video_id=vid, codec="mp3", bitrate="320")


def _seed_catalog():
    if "expH0000001" in model.snapshot().tracks:
        return
    for i in range(1, 5):
        _track(f"expH000000{i}", f"Rima {i}", "Rapero Dos")
        _track(f"expL000000{i}", f"Verso {i}", "Local Tres")
    _track("expC0000001", "Canción", "Cantante Uno")
    for i in range(1, 4):
        _track(f"expK000000{i}", f"Pieza {i}", "Compositor Cuatro")
    _track("expZ0000001", "Polka", "Banda Suelta")
    _track("expZ0000002", "Vals", "Banda Suelta")
    # Local Tres is named on no page; a session that keeps moving between him
    # and Rapero Dos is what places him.
    start = datetime.now(UTC) - timedelta(days=1)
    order = ["expH0000001", "expL0000001", "expH0000002", "expL0000002", "expH0000003", "expL0000003",
             "expH0000004", "expL0000004"]
    with db._write() as c:
        for i, v in enumerate(order * 2):
            at = (start + timedelta(seconds=i * 200)).isoformat(timespec="seconds")
            c.execute("INSERT INTO plays (user_id, video_id, codec, bitrate, played_at) VALUES (?,?,?,?,?)",
                      (USER, v, "mp3", "320", at))
    # YT Music's radio for Compositor Cuatro is all scores.
    db.related_cache_put("expK0000001", time.time(), json.dumps([
        {"video_id": f"expR000000{i}", "title": f"Tema {i}", "artist": a}
        for i, a in enumerate(["Orquesta Seis", "Coro Siete", "Banda Ocho", "Alguien Más"], 1)
    ]))


# ── parsing ───────────────────────────────────────────────────────────────────

def test_parses_a_real_genre_page():
    with open(FIXTURE, encoding="utf-8") as f:
        page = explore.parse_page(json.load(f))
    assert [s["artists"] for s in page["songs"]][0] == ["KAROL G"]
    assert page["songs"][0]["album"]["id"].startswith("MPRE")
    assert page["songs"][0]["thumbnail_url"].endswith("=w544-h544-l90-rj")
    # Only YouTube Music's own playlists; the community shelf disappears.
    assert [sh["title"] for sh in page["shelves"]] == ["Listas de reproducción destacadas"]
    latin_now = page["shelves"][0]["playlists"][0]
    assert latin_now["id"].startswith("RDCLAK") and "Feid" in latin_now["artists"]
    assert page["albums"][0]["artist"] == "Bad Bunny"
    assert {"karol g", "bad bunny", "feid"} <= set(page["artists"])


def test_a_mood_page_is_playlists_without_artists():
    page = explore.parse_page(PAGES["p-party"])
    assert page["songs"] == [] and page["albums"] == []
    assert [p["title"] for p in page["shelves"][0]["playlists"]] == ["Fiesta", "Más Fiesta"]
    assert page["shelves"][0]["playlists"][1]["artists"] == []


def test_a_page_upstream_reshaped_parses_to_nothing():
    assert explore.parse_page({"contents": {"twoColumnBrowseResultsRenderer": {}}})["songs"] == []


# ── categories and cache ──────────────────────────────────────────────────────

def test_categories_get_english_slugs_and_kinds(ytm):
    cats = explore.categories()
    assert [(c.slug, c.kind, c.title) for c in cats] == [
        ("party", "mood", "Fiesta"), ("hip-hop", "genre", "Hip hop"),
        ("latin", "genre", "Latina"), ("soundtracks", "genre", "Bandas sonoras"),
    ]
    assert explore.by_slug("hip-hop").title_en == "Hip-Hop"


def test_pages_are_cached_and_survive_a_restart(ytm):
    cat = explore.by_slug("hip-hop")
    explore.page(cat)
    explore.page(cat)
    assert ytm["es"].calls == 1
    explore._mem_cache.clear()
    assert explore.page(cat)[1]["songs"]
    assert ytm["es"].calls == 1


# ── genre tags and payloads ───────────────────────────────────────────────────

def _warm():
    for c in explore.categories():
        explore.page(c)


def test_unnamed_artists_inherit_genres_from_radio_and_neighbours(ytm):
    _seed_catalog()
    _warm()
    tags = explore.tags(model.snapshot())
    assert "hip-hop" in tags["rapero dos"]
    assert "hip-hop" in tags["local tres"]
    assert tags["compositor cuatro"] == {"soundtracks"}
    assert "banda suelta" not in tags


def test_overview_puts_the_users_genres_first(ytm):
    _seed_catalog()
    _warm()
    ov = explore.overview(USER)
    assert ov["pending"] == 0
    assert ov["yours"] == ["hip-hop", "soundtracks"]
    hip = ov["genres"][0]
    assert hip["slug"] == "hip-hop" and hip["mine"] == 8
    assert set(hip["artists"]) <= {"Rapero Dos", "Local Tres"} and hip["artists"]
    assert len(hip["covers"]) == 2  # one per artist
    others = [c for g in ov["genres"] if g["slug"] != "hip-hop" for c in g["covers"]]
    assert not set(hip["covers"]) & set(others)
    assert [m["slug"] for m in ov["moods"]] == ["party"]


def test_overview_asks_again_while_pages_load(ytm, monkeypatch):
    explore.categories()
    monkeypatch.setattr(explore, "_refresh_async", lambda key, fetch: None)
    monkeypatch.setattr(explore, "_PAGES_WAIT_SEC", 0.0)
    assert explore.overview(USER)["pending"] == 4


def test_a_page_that_fails_is_not_asked_for_again_right_away(ytm, monkeypatch):
    explore.categories()
    broken = explore.by_slug("party").params
    queued = []
    real_send = FakeYTM._send_request

    def send(self, endpoint, body):
        if body["params"] == broken:
            raise Exception("HTTP Error 400")
        return real_send(self, endpoint, body)

    monkeypatch.setattr(FakeYTM, "_send_request", send)
    monkeypatch.setattr(explore, "_refresh_async", lambda key, fetch: (queued.append(key), explore._refresh(key, fetch)))
    monkeypatch.setattr(explore, "_PAGES_WAIT_SEC", 0.0)
    explore.overview(USER)
    assert explore._missed(f"explore:page:{broken}")
    queued.clear()
    assert explore.overview(USER)["pending"] == 0
    assert queued == []


def test_genre_page_has_the_users_tracks_and_ranks_by_their_artists(ytm):
    _seed_catalog()
    _warm()
    d = explore.detail(USER, "hip-hop")
    assert d["library_total"] == 8
    assert {r["artist"] for r in d["library"]} == {"Rapero Dos", "Local Tres"}
    by_id = {s["video_id"]: s for s in d["songs"]}
    assert by_id["expH0000001"]["catalog"]["video_id"] == "expH0000001"
    assert by_id["expS0000001"]["catalog"] is None
    assert [p["id"] for p in d["shelves"][0]["playlists"]] == ["RDCLAK5uy_mine", "RDCLAK5uy_other"]
    assert d["albums"][0]["id"] == "MPREb_exp0001"
    assert explore.detail(USER, "nope") is None


def test_mood_page_puts_the_users_scenes_after_the_headline(ytm):
    _seed_catalog()
    _warm()
    d = explore.detail(USER, "party")
    assert d["library"] == [] and d["songs"] == []
    assert [sh["title"] for sh in d["shelves"]] == ["Hoy fiesta", "Fiesta hiphop", "Fiesta turca"]
    assert {p["subtitle"] for sh in d["shelves"] for p in sh["playlists"]} == {""}


def test_shelf_titles_map_to_genres():
    keys = {"hiphop": "hip-hop", "rb": "r-b-soul", "pop": "pop", "kpop": "k-pop"}
    assert explore._shelf_genre("Fiesta R&B", keys) == "r-b-soul"
    assert explore._shelf_genre("Fiesta k-pop", keys) == "k-pop"
    assert explore._shelf_genre("Fiesta Hip Hop", keys) == "hip-hop"
    assert explore._shelf_genre("Turbo fiesta", keys) is None


def test_playlist_matches_tracks_to_the_catalog(ytm):
    _seed_catalog()
    pl = explore.playlist(USER, "RDCLAK5uy_mine")
    assert pl["playlist"]["title"] == "Rap Nacional"
    assert pl["playlist"]["url"].endswith("list=RDCLAK5uy_mine")
    assert [t["video_id"] for t in pl["tracks"]] == ["expH0000001", "expNew00001"]
    assert pl["tracks"][0]["catalog"] is not None and pl["tracks"][1]["catalog"] is None
    assert explore.playlist(USER, "RDCLAK5uy_gone") is None
