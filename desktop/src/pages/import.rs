//! Import a wishlist: a public Spotify playlist link, or a list (Exportify
//! CSV or "Artist - Title" lines). The server finds each song on YouTube
//! Music and downloads it; the job is followed over its progress socket.

use crate::app::App;
use crate::*;
use serde_json::{json, Value};
use slint::{ComponentHandle, ModelRc, SharedString, VecModel};
use std::rc::Rc;

#[derive(Default)]
pub struct ImportState {
    gen: u64,
    phase: &'static str,
    error: String,
    playlist: String,
    capped: bool,
    total: i64,
    pct: f64,
    current: String,
    imported: i64,
    reused: i64,
    no_match: i64,
    skipped: i64,
    skips: Vec<(String, String)>,
    socket: Option<tokio::task::JoinHandle<()>>,
}

/// Exportify names its files after the playlist, lowercased and with `_` for
/// spaces: "late_night_drive.csv" → "Late night drive".
fn name_from_file(file: &str) -> String {
    let base = file.rsplit_once('.').map(|(b, _)| b).unwrap_or(file);
    let base = base.split('_').filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
    let mut c = base.trim().chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

impl App {
    pub fn wire_import(self: &Rc<Self>, ui: &AppWindow) {
        let g = ui.global::<Imp>();
        let weak = Rc::downgrade(self);
        g.on_start(move || {
            if let Some(app) = weak.upgrade() {
                app.import_start();
            }
        });
        let weak = Rc::downgrade(self);
        g.on_upload(move || {
            let Some(app) = weak.upgrade() else { return };
            let title = app.t("import.uploadCsv");
            app.fetch(
                async move {
                    let file = rfd::AsyncFileDialog::new().set_title(&title).add_filter("CSV", &["csv", "txt"]).pick_file().await;
                    let Some(file) = file else { return Ok(None) };
                    let bytes = file.read().await;
                    Ok(Some((String::from_utf8_lossy(&bytes).into_owned(), file.file_name())))
                },
                |app, r| {
                    if let Ok(Some((text, file))) = r {
                        let ui = app.ui();
                        let g = ui.global::<Imp>();
                        g.set_source(text.into());
                        g.set_name(name_from_file(&file).into());
                    }
                },
            );
        });
    }

    fn import_start(self: &Rc<Self>) {
        let ui = self.ui();
        let g = ui.global::<Imp>();
        let source = g.get_source().trim().to_string();
        let name = g.get_name().trim().to_string();
        if source.is_empty() || self.import.borrow().phase == "running" {
            return;
        }
        let gen = {
            let mut s = self.import.borrow_mut();
            if let Some(h) = s.socket.take() {
                h.abort();
            }
            let gen = s.gen + 1;
            *s = ImportState { gen, phase: "running", ..Default::default() };
            gen
        };
        self.import_render();
        let api = self.api();
        let body = json!({ "source": source, "name": if name.is_empty() { Value::Null } else { Value::String(name) } });
        self.fetch(async move { api.post::<Value>("/api/import/tracklist", body).await }, move |app, r| {
            if app.import.borrow().gen != gen {
                return;
            }
            match r.map(|v| v.get("job_id").and_then(Value::as_str).map(str::to_string)) {
                Ok(Some(id)) => {
                    app.import_follow(&id, gen);
                    app.poll_jobs();
                }
                Ok(None) => app.import_failed(gen, String::new()),
                Err(e) => app.import_failed(gen, e.message),
            }
        });
    }

    fn import_failed(self: &Rc<Self>, gen: u64, msg: String) {
        if self.import.borrow().gen != gen {
            return;
        }
        {
            let mut s = self.import.borrow_mut();
            s.phase = "error";
            if s.error.is_empty() {
                s.error = msg;
            }
        }
        self.import_render();
    }

    fn import_follow(self: &Rc<Self>, id: &str, gen: u64) {
        let (task, mut rx) = self.job_socket(id);
        self.import.borrow_mut().socket = Some(task);
        let weak = Rc::downgrade(self);
        let _ = slint::spawn_local(async move {
            let mut ended = false;
            let mut snapshot = String::new();
            while let Some(ev) = rx.recv().await {
                let Some(app) = weak.upgrade() else { return };
                if app.import.borrow().gen != gen {
                    return;
                }
                if let Some(s) = ev.get("job").and_then(|j| j.get("status")).and_then(Value::as_str) {
                    snapshot = s.to_string();
                }
                if app.import_event(&ev) {
                    ended = true;
                    break;
                }
            }
            let Some(app) = weak.upgrade() else { return };
            if ended || app.import.borrow().gen != gen {
                return;
            }
            // the socket closed without a last word
            if snapshot == "done" {
                {
                    let mut s = app.import.borrow_mut();
                    s.pct = 100.0;
                    s.phase = "done";
                }
                app.import_landed();
                app.import_render();
                return;
            }
            let msg = app.t("import.maybeRunning");
            app.import_failed(gen, msg);
        });
    }

    /// One live event; true when the import has ended.
    fn import_event(self: &Rc<Self>, ev: &Value) -> bool {
        let str_of = |k: &str| ev.get(k).and_then(Value::as_str).map(str::to_string);
        let num = |k: &str| ev.get(k).and_then(Value::as_i64).unwrap_or(0);
        let kind = ev.get("type").and_then(Value::as_str).unwrap_or_default();
        let mut end = false;
        {
            let mut s = self.import.borrow_mut();
            match kind {
                "snapshot" => {
                    let j = &ev["job"];
                    if let Some(t) = j.get("playlist_title").and_then(Value::as_str) {
                        s.playlist = t.to_string();
                    }
                    if let Some(n) = j.get("playlist_count").and_then(Value::as_i64).filter(|n| *n > 0) {
                        s.total = n;
                    }
                }
                "metadata" => {
                    s.playlist = str_of("title").unwrap_or_default();
                    s.total = num("count");
                    s.capped = ev.get("capped").and_then(Value::as_bool).unwrap_or(false);
                }
                "track" => s.current = str_of("title").unwrap_or_default(),
                "progress" => s.pct = ev.get("value").and_then(Value::as_f64).unwrap_or(0.0),
                "track_skipped" => {
                    let message = str_of("message").unwrap_or_default();
                    if message.contains("no match") {
                        s.no_match += 1;
                    } else {
                        s.skipped += 1;
                    }
                    s.skips.push((str_of("title").unwrap_or_else(|| "?".into()), message));
                }
                "done" => {
                    s.imported = num("imported");
                    s.reused = num("reused");
                    s.no_match = num("no_match");
                    s.skipped = num("skipped");
                    s.pct = 100.0;
                    s.current.clear();
                    s.phase = "done";
                    end = true;
                }
                "error" => {
                    s.error = str_of("message").unwrap_or_else(|| self.t("import.failed"));
                    s.phase = "error";
                    end = true;
                }
                "cancelled" => {
                    s.phase = "idle";
                    end = true;
                }
                _ => return false,
            }
        }
        if self.import.borrow().phase == "done" {
            self.import_landed();
        }
        if end {
            if let Some(h) = self.import.borrow_mut().socket.take() {
                h.abort();
            }
        }
        self.import_render();
        end
    }

    /// The new songs and the playlist show up everywhere.
    fn import_landed(self: &Rc<Self>) {
        self.refresh_library();
        self.refresh_lists();
        self.poll_jobs();
    }

    pub fn import_render(self: &Rc<Self>) {
        let ui = self.ui();
        let g = ui.global::<Imp>();
        let s = self.import.borrow();
        g.set_phase(if s.phase.is_empty() { "idle" } else { s.phase }.into());
        g.set_error(s.error.clone().into());
        g.set_playlist(s.playlist.clone().into());
        g.set_capped(s.capped);
        g.set_total(if s.total > 0 { self.tp("common.tracks", &[("n", &s.total.to_string())]) } else { String::new() }.into());
        g.set_pct(s.pct as f32);
        g.set_current(s.current.clone().into());
        let count = |k: &str, n: i64| if n > 0 { self.tp(k, &[("n", &n.to_string())]) } else { String::new() };
        g.set_new_text(self.tp("import.new", &[("n", &s.imported.to_string())]).into());
        g.set_reused_text(count("import.reused", s.reused).into());
        g.set_no_match_text(count("import.noMatch", s.no_match).into());
        g.set_skipped_text(count("import.skipped", s.skipped).into());
        g.set_problems(count("import.problems", s.skips.len() as i64).into());
        let skips: Vec<ImportSkip> = s.skips.iter().map(|(t, m)| ImportSkip { title: SharedString::from(t.as_str()), message: SharedString::from(m.as_str()) }).collect();
        g.set_skips(ModelRc::new(VecModel::from(skips)));
    }
}
