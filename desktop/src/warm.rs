//! Warming previews. A song still on YouTube Music plays through
//! /api/preview, and before its first byte the server spends ~5 s resolving
//! the YouTube URL. POST /api/preview/warm has it resolve the likely next ones
//! in the background (the queue's next, the first rows a page shows, the row
//! under the mouse), so playing them starts at once. Everything here runs on
//! the UI thread; the request goes out on the network runtime and its result,
//! good or bad, changes nothing on screen.

use crate::api::Api;
use crate::app::App;
use crate::lists::Target;
use crate::model::Track;
use crate::player::{Queue, Repeat};
use crate::*;
use slint::ComponentHandle;
use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;
use std::time::{Duration, Instant};

/// Most wanted first.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug)]
pub enum Prio {
    /// The row under the mouse, or pressed.
    Intent,
    /// Next in the queue.
    Next,
    /// The first rows a page shows.
    List,
}

/// The server takes up to 20 ids a request.
const MAX_IDS: usize = 20;
/// Asks this close together go out as one request.
const GATHER: Duration = Duration::from_millis(150);
/// The server keeps a resolution for hours: an id sent isn't sent again for this long.
const REMEMBER: Duration = Duration::from_secs(3600);
/// A list warms once it has stayed this long, so search results replaced
/// while typing don't.
const SETTLE: Duration = Duration::from_millis(600);
/// How long the pointer rests on a row before it counts.
const HOVER: Duration = Duration::from_millis(150);
/// Per list, the first previews among its first rows.
const PER_LIST: usize = 5;
const SCAN: usize = 20;
/// Queue entries looked at after the current one.
const AHEAD: usize = 3;

/// Ids waiting for the next request, and the ones sent lately.
#[derive(Default)]
struct Batcher {
    pending: Vec<(Prio, u64, String)>,
    seq: u64,
    sent: HashMap<String, Instant>,
}

impl Batcher {
    /// Queue the ids not sent lately; a more urgent ask moves one up. True
    /// when something new is waiting.
    fn add(&mut self, ids: Vec<String>, prio: Prio, now: Instant) -> bool {
        let mut added = false;
        for id in ids {
            if id.is_empty() || self.sent.get(&id).is_some_and(|at| now.duration_since(*at) < REMEMBER) {
                continue;
            }
            self.seq += 1;
            match self.pending.iter_mut().find(|p| p.2 == id) {
                Some(p) if prio < p.0 => *p = (prio, self.seq, id),
                Some(_) => {}
                None => {
                    self.pending.push((prio, self.seq, id));
                    added = true;
                }
            }
        }
        added
    }

    /// The next request: up to MAX_IDS, most urgent first and in the order
    /// asked. What doesn't fit is dropped; a later ask can bring it back.
    fn take(&mut self, now: Instant) -> Vec<String> {
        self.pending.sort();
        let ids: Vec<String> = self.pending.drain(..).take(MAX_IDS).map(|p| p.2).collect();
        self.sent.retain(|_, at| now.duration_since(*at) < REMEMBER);
        for id in &ids {
            self.sent.insert(id.clone(), now);
        }
        ids
    }

    /// A request that didn't get through: these may go again.
    fn forget(&mut self, ids: &[String]) {
        for id in ids {
            self.sent.remove(id);
        }
    }
}

#[derive(Default)]
struct Warm {
    batch: Batcher,
    api: Option<Api>,
    scheduled: bool,
    /// The server has no warm-up (an older version): not asked again this run.
    off: bool,
    /// Lists waiting to settle, by name.
    lists: HashMap<String, (Vec<String>, slint::Timer)>,
    /// The row or card the pointer rests on (card?, list, index).
    hover: Option<((bool, String, i32), slint::Timer)>,
}

thread_local! {
    static WARM: RefCell<Warm> = RefCell::default();
}

/// The songs among `tracks` that would play as previews, at most `max`.
fn preview_ids<'a>(tracks: impl IntoIterator<Item = &'a Track>, max: usize) -> Vec<String> {
    let mut ids: Vec<String> = vec![];
    for t in tracks {
        let t = crate::lists::resolved(t);
        if !t.playable() && !t.video_id.is_empty() && !ids.contains(&t.video_id) {
            ids.push(t.video_id);
            if ids.len() == max {
                break;
            }
        }
    }
    ids
}

/// Previews among the next `n` entries in play order. Repeat-all wraps
/// around, unless shuffled: the next round is reshuffled.
fn upcoming(q: &Queue, n: usize) -> Vec<String> {
    let Some(pos) = q.pos else { return vec![] };
    let len = q.order.len();
    let ahead = if q.repeat == Repeat::All && !q.shuffle { len.saturating_sub(1) } else { len.saturating_sub(pos + 1) };
    preview_ids((1..=ahead.min(n)).filter_map(|k| q.order.get((pos + k) % len)).filter_map(|i| q.tracks.get(*i)), n)
}

fn queue(api: Api, ids: Vec<String>, prio: Prio) {
    if ids.is_empty() {
        return;
    }
    let send_now = WARM.with(|w| {
        let mut w = w.borrow_mut();
        if w.api.as_ref().is_some_and(|a| a.base != api.base) {
            // another server: what the last one resolved doesn't count there
            w.batch = Batcher::default();
            w.off = false;
        }
        w.api = Some(api);
        if w.off {
            return false;
        }
        let added = w.batch.add(ids, prio, Instant::now());
        if prio == Prio::Intent {
            return !w.batch.pending.is_empty();
        }
        if added && !w.scheduled {
            w.scheduled = true;
            slint::Timer::single_shot(GATHER, || {
                WARM.with(|w| w.borrow_mut().scheduled = false);
                flush();
            });
        }
        false
    });
    // the pointer already waited: no point in waiting more
    if send_now {
        flush();
    }
}

fn flush() {
    let (api, ids) = WARM.with(|w| {
        let mut w = w.borrow_mut();
        let ids = w.batch.take(Instant::now());
        (w.api.clone(), ids)
    });
    let Some(api) = api.filter(|_| !ids.is_empty()) else { return };
    rt().spawn(async move {
        let body = serde_json::json!({ "ids": ids });
        if let Err(e) = api.call(reqwest::Method::POST, "/api/preview/warm", Some(body)).await {
            eprintln!("preview warm-up: {e}");
            let off = e.status == 404 || e.status == 405;
            let _ = slint::invoke_from_event_loop(move || {
                WARM.with(|w| {
                    let mut w = w.borrow_mut();
                    w.batch.forget(&ids);
                    w.off |= off;
                })
            });
        }
    });
}

impl App {
    /// Have the server resolve these previews ahead (video ids, most wanted
    /// first). Asks close together share a request; never blocks.
    pub fn warm_previews(&self, ids: Vec<String>, prio: Prio) {
        queue(self.api(), ids, prio);
    }

    /// A list a page put up: its first previews, once it stays on screen.
    /// The same songs again keep the wait already under way.
    pub fn warm_list(&self, name: &str, tracks: &[Track], shown: usize) {
        let ids = preview_ids(tracks.iter().take(shown.min(SCAN)), PER_LIST);
        let api = self.api();
        WARM.with(|w| {
            let mut w = w.borrow_mut();
            if ids.is_empty() {
                w.lists.remove(name);
                return;
            }
            if w.lists.get(name).is_some_and(|(waiting, _)| *waiting == ids) {
                return;
            }
            let key = name.to_string();
            let timer = slint::Timer::default();
            timer.start(slint::TimerMode::SingleShot, SETTLE, move || {
                let ids = WARM.with(|w| w.borrow_mut().lists.get_mut(&key).map(|l| std::mem::take(&mut l.0)).unwrap_or_default());
                queue(api.clone(), ids, Prio::List);
            });
            w.lists.insert(name.to_string(), (ids, timer));
        });
    }

    /// The next few in the queue, after any change to it or a new track.
    pub fn warm_upcoming(&self) {
        let ids = upcoming(&self.player.borrow().queue, AHEAD);
        self.warm_previews(ids, Prio::Next);
    }

    /// The song a row (or a card) would preview, if it previews.
    fn preview_at(&self, card: bool, list: &str, i: i32) -> Option<String> {
        let lists = self.lists.borrow();
        let l = lists.get(list)?;
        let t = if card {
            match l.targets.get(i as usize)? {
                Target::Track(ti) => l.tracks.get(*ti)?,
                Target::Mix(m) if m.tracks.is_empty() => m.external.first()?,
                _ => return None,
            }
        } else {
            l.tracks.get(i as usize)?
        };
        preview_ids([t], 1).pop()
    }

    fn warm_hover(&self, card: bool, list: &str, i: i32, on: bool) {
        let key = (card, list.to_string(), i);
        if !on {
            WARM.with(|w| {
                let mut w = w.borrow_mut();
                if w.hover.as_ref().is_some_and(|h| h.0 == key) {
                    w.hover = None;
                }
            });
            return;
        }
        let Some(id) = self.preview_at(card, list, i) else { return };
        let api = self.api();
        let timer = slint::Timer::default();
        timer.start(slint::TimerMode::SingleShot, HOVER, move || queue(api.clone(), vec![id.clone()], Prio::Intent));
        WARM.with(|w| w.borrow_mut().hover = Some((key, timer)));
    }

    fn warm_press(&self, card: bool, list: &str, i: i32) {
        if let Some(id) = self.preview_at(card, list, i) {
            self.warm_previews(vec![id], Prio::Intent);
        }
    }

    pub fn wire_warm(self: &Rc<Self>, ui: &AppWindow) {
        let app = Rc::downgrade(self);
        ui.global::<Act>().on_hover(move |list, i, on| {
            if let Some(app) = app.upgrade() {
                app.warm_hover(false, &list, i, on);
            }
        });
        let app = Rc::downgrade(self);
        ui.global::<Act>().on_press(move |list, i| {
            if let Some(app) = app.upgrade() {
                app.warm_press(false, &list, i);
            }
        });
        let app = Rc::downgrade(self);
        ui.global::<Cards>().on_hover(move |list, i, on| {
            if let Some(app) = app.upgrade() {
                app.warm_hover(true, &list, i, on);
            }
        });
        let app = Rc::downgrade(self);
        ui.global::<Cards>().on_press(move |list, i| {
            if let Some(app) = app.upgrade() {
                app.warm_press(true, &list, i);
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn local(id: &str) -> Track {
        Track { video_id: id.into(), codec: "mp3".into(), bitrate: "192".into(), ..Default::default() }
    }

    fn ext(id: &str) -> Track {
        Track { video_id: id.into(), ..Default::default() }
    }

    fn ids(v: &[&str]) -> Vec<String> {
        v.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn batches_most_urgent_first() {
        let mut b = Batcher::default();
        let now = Instant::now();
        assert!(b.add(ids(&["a", "b"]), Prio::List, now));
        assert!(b.add(ids(&["c"]), Prio::Next, now));
        // already waiting: moves up, nothing new
        assert!(!b.add(ids(&["b"]), Prio::Intent, now));
        assert_eq!(b.take(now), ids(&["b", "c", "a"]));
        assert!(b.take(now).is_empty());
    }

    #[test]
    fn caps_a_request() {
        let mut b = Batcher::default();
        let now = Instant::now();
        b.add((0..30).map(|i| format!("l{i}")).collect(), Prio::List, now);
        b.add(ids(&["next"]), Prio::Next, now);
        let sent = b.take(now);
        assert_eq!(sent.len(), MAX_IDS);
        assert_eq!(sent[0], "next");
        assert_eq!(sent[1], "l0");
        // the rest was dropped, and can be asked for again
        assert!(b.take(now).is_empty());
        assert!(b.add(ids(&["l25"]), Prio::List, now));
    }

    #[test]
    fn remembers_what_went_for_an_hour() {
        let mut b = Batcher::default();
        let now = Instant::now();
        b.add(ids(&["a", "b"]), Prio::List, now);
        b.take(now);
        assert!(!b.add(ids(&["a"]), Prio::Intent, now + Duration::from_secs(60)));
        assert!(b.add(ids(&["a"]), Prio::Intent, now + REMEMBER + Duration::from_secs(1)));
        // a request that failed doesn't count
        b.forget(&ids(&["b"]));
        assert!(b.add(ids(&["b"]), Prio::List, now));
    }

    #[test]
    fn picks_the_previews() {
        let mut twin = ext("y");
        twin.catalog = Some(Box::new(local("y")));
        let tracks = vec![local("a"), ext("x"), twin, ext("x"), ext("z"), ext("w")];
        assert_eq!(preview_ids(&tracks, 2), ids(&["x", "z"]));
        assert_eq!(preview_ids(&tracks, 5), ids(&["x", "z", "w"]));
    }

    #[test]
    fn looks_ahead_in_play_order() {
        let mut q = Queue::default();
        q.play(vec![ext("a"), local("b"), ext("c"), ext("d"), ext("e")], 0);
        assert_eq!(upcoming(&q, AHEAD), ids(&["c", "d"]));
        q.pos = Some(3);
        assert_eq!(upcoming(&q, AHEAD), ids(&["e"]));
        q.repeat = Repeat::All;
        assert_eq!(upcoming(&q, AHEAD), ids(&["e", "a"]));
        q.order = vec![4, 3, 2, 1, 0];
        q.pos = Some(0);
        q.repeat = Repeat::Off;
        assert_eq!(upcoming(&q, AHEAD), ids(&["d", "c"]));
    }
}
