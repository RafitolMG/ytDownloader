//! Every row and card on screen belongs to a named list. The UI only holds
//! the drawn fields (`TrackItem`, `CardItem`); the full tracks and what a card
//! leads to stay here, so a click (`list`, `index`) finds them.

use crate::app::{App, Route};
use crate::model::{DailyMix, Track};
use crate::*;
use slint::{Model, ModelRc, SharedString, VecModel};
use std::rc::Rc;

#[derive(Clone, Debug)]
pub enum Target {
    /// A song in `List::tracks`, at the card's index.
    Track(usize),
    Mix(DailyMix),
    Artist(String),
    Playlist(String),
    Liked,
    Album(String),
    Genre(String),
    YtmPlaylist(String),
}

#[derive(Default)]
pub struct List {
    pub tracks: Vec<Track>,
    pub targets: Vec<Target>,
    /// Where playback started, for the player's "playing from".
    pub label: String,
    pub from: Option<Route>,
    pub rows: Option<Rc<VecModel<TrackItem>>>,
    pub cards: Option<Rc<VecModel<CardItem>>>,
}

pub fn key(t: &Track) -> String {
    if t.playable() { format!("{}/{}/{}", t.video_id, t.codec, t.bitrate) } else { format!("{}/preview", t.video_id) }
}

/// A YouTube Music row with its catalog twin plays that instead.
pub fn resolved(t: &Track) -> Track {
    match &t.catalog {
        Some(c) if c.playable() => (**c).clone(),
        _ => t.clone(),
    }
}

impl App {
    fn unknown(&self) -> String {
        self.t("common.unknownArtist")
    }

    pub fn track_item(&self, t: &Track, show_album: bool) -> TrackItem {
        let title = if t.title.is_empty() { t.video_id.clone() } else { t.title.clone() };
        let artist = if t.artist.is_empty() { self.unknown() } else { t.artist.clone() };
        let sub = if show_album && !t.album.is_empty() && t.playable() { format!("{artist} · {}", t.album) } else { artist };
        TrackItem {
            key: key(t).into(),
            id: t.video_id.clone().into(),
            title: title.into(),
            sub: sub.into(),
            sub2: SharedString::default(),
            cover: t.thumbnail_url.clone().into(),
            duration: fmt::opt_duration(t.duration_sec).into(),
            remote: !t.playable(),
            liked: t.playable() && self.is_liked(t),
            dl: 0,
            pct: 0,
            dl_error: SharedString::default(),
        }
    }

    pub fn track_card(&self, t: &Track, sub: Option<String>) -> CardItem {
        let title = if t.title.is_empty() { t.video_id.clone() } else { t.title.clone() };
        CardItem {
            kind: if t.playable() { "track".into() } else { "remote".into() },
            id: t.video_id.clone().into(),
            title: title.into(),
            sub: sub.unwrap_or_else(|| if t.artist.is_empty() { self.unknown() } else { t.artist.clone() }).into(),
            cover: t.thumbnail_url.clone().into(),
            covers: ModelRc::default(),
            label: SharedString::default(),
            accent: 0,
            key: key(t).into(),
            playable: true,
            dl: 0,
            pct: 0,
        }
    }

    /// Register rows; returns the model the page shows.
    pub fn set_rows(&self, name: &str, tracks: Vec<Track>, items: Vec<TrackItem>, label: String, from: Option<Route>) -> ModelRc<TrackItem> {
        let model = Rc::new(VecModel::from(items));
        self.lists.borrow_mut().insert(
            name.to_string(),
            List { tracks, targets: vec![], label, from, rows: Some(model.clone()), cards: None },
        );
        ModelRc::from(model)
    }

    /// Register cards; `tracks` holds the songs `Target::Track` points at.
    pub fn set_cards(&self, name: &str, tracks: Vec<Track>, cards: Vec<(CardItem, Target)>, label: String, from: Option<Route>) -> ModelRc<CardItem> {
        let (items, targets): (Vec<_>, Vec<_>) = cards.into_iter().unzip();
        let model = Rc::new(VecModel::from(items));
        self.lists.borrow_mut().insert(
            name.to_string(),
            List { tracks, targets, label, from, rows: None, cards: Some(model.clone()) },
        );
        ModelRc::from(model)
    }

    /// Light every visible ♥ for `key` after a like or unlike.
    pub fn refresh_liked(&self, key: &str, liked: bool) {
        for list in self.lists.borrow().values() {
            if let Some(rows) = &list.rows {
                for i in 0..rows.row_count() {
                    let mut r = rows.row_data(i).unwrap();
                    if r.key == key && r.liked != liked {
                        r.liked = liked;
                        rows.set_row_data(i, r);
                    }
                }
            }
        }
    }

    /// Download progress of a remote song on every row and card showing it.
    pub fn refresh_download(&self, video_id: &str, dl: i32, pct: i32, error: &str) {
        for list in self.lists.borrow().values() {
            if let Some(rows) = &list.rows {
                for i in 0..rows.row_count() {
                    let mut r = rows.row_data(i).unwrap();
                    if r.remote && r.id == video_id {
                        r.dl = dl;
                        r.pct = pct;
                        r.dl_error = error.into();
                        rows.set_row_data(i, r);
                    }
                }
            }
            if let Some(cards) = &list.cards {
                for i in 0..cards.row_count() {
                    let mut c = cards.row_data(i).unwrap();
                    if c.kind == "remote" && c.id == video_id {
                        c.dl = dl;
                        c.pct = pct;
                        cards.set_row_data(i, c);
                    }
                }
            }
        }
    }
}

pub fn strings(v: &[String]) -> ModelRc<SharedString> {
    ModelRc::new(VecModel::from(v.iter().map(SharedString::from).collect::<Vec<_>>()))
}
