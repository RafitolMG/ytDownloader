//! Artwork cache behind the `Covers` global. A cover is fetched, cropped
//! square and scaled to the size it's drawn at once, then kept decoded; the
//! least recently used go when the cache passes its budget.

use crate::api::Api;
use slint::{Image, Rgba8Pixel, SharedPixelBuffer};
use std::cell::{Cell, RefCell};
use std::collections::{HashMap, HashSet};
use std::rc::Rc;
use std::sync::Arc;
use tokio::sync::Semaphore;

const BUDGET: usize = 48 * 1024 * 1024;
const BUCKETS: [u32; 8] = [64, 96, 128, 192, 256, 384, 512, 768];

#[derive(Clone)]
pub struct Covers(Rc<Inner>);

struct Inner {
    api: RefCell<Api>,
    scale: Cell<f32>,
    map: RefCell<HashMap<(String, u32), (Image, usize, u64)>>,
    pending: RefCell<HashSet<(String, u32)>>,
    failed: RefCell<HashSet<(String, u32)>>,
    bytes: Cell<usize>,
    clock: Cell<u64>,
    gate: Arc<Semaphore>,
    rev_pending: Cell<bool>,
    on_rev: RefCell<Option<Box<dyn Fn()>>>,
}

/// i.ytimg.com frames are 16:9; slots are square. Small ones take the
/// bar-free 320×180 frame, big ones the 480×360 one (letterboxed: its 16:9
/// picture is the middle 270 rows). Anything else passes through.
fn source(url: &str, px: u32) -> (String, bool) {
    if let Some(rest) = url.split("i.ytimg.com/vi/").nth(1) {
        if let Some(id) = rest.split('/').next() {
            return if px <= 192 {
                (format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg"), false)
            } else {
                (format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg"), true)
            };
        }
    }
    (url.to_string(), false)
}

/// Size 0 is the now-playing backdrop: a few pixels of the art, blurred
/// and saturated, for the GPU to stretch over the window.
fn backdrop(sq: image::DynamicImage) -> image::RgbaImage {
    use image::imageops::FilterType;
    let tiny = sq.resize_exact(12, 12, FilterType::Triangle).to_rgba8();
    let up = image::imageops::resize(&tiny, 96, 96, FilterType::Triangle);
    let mut out = image::imageops::blur(&up, 6.0);
    for p in out.pixels_mut() {
        let [r, g, b, _] = p.0.map(|c| c as f32);
        let l = 0.299 * r + 0.587 * g + 0.114 * b;
        let sat = |c: f32| (l + (c - l) * 1.4).clamp(0.0, 255.0) as u8;
        p.0 = [sat(r), sat(g), sat(b), 255];
    }
    out
}

fn decode(bytes: &[u8], px: u32, letterboxed: bool) -> Option<SharedPixelBuffer<Rgba8Pixel>> {
    let img = image::load_from_memory(bytes).ok()?;
    let (w, h) = (img.width(), img.height());
    // Centre square; a letterboxed frame first loses its bars.
    let frame_h = if letterboxed { (w * 9 / 16).min(h) } else { h };
    let side = w.min(frame_h);
    let x = (w - side) / 2;
    let y = (h - side) / 2;
    let sq = img.crop_imm(x, y, side, side);
    if px == 0 {
        let b = backdrop(sq);
        return Some(SharedPixelBuffer::clone_from_slice(b.as_raw(), b.width(), b.height()));
    }
    let out = if side > px { sq.resize_exact(px, px, image::imageops::FilterType::Triangle) } else { sq };
    let rgba = out.to_rgba8();
    Some(SharedPixelBuffer::clone_from_slice(rgba.as_raw(), rgba.width(), rgba.height()))
}

impl Covers {
    pub fn new(api: Api) -> Covers {
        Covers(Rc::new(Inner {
            api: RefCell::new(api),
            scale: Cell::new(1.0),
            map: RefCell::default(),
            pending: RefCell::default(),
            failed: RefCell::default(),
            bytes: Cell::new(0),
            clock: Cell::new(0),
            gate: Arc::new(Semaphore::new(8)),
            rev_pending: Cell::new(false),
            on_rev: RefCell::new(None),
        }))
    }

    pub fn set_api(&self, api: Api) {
        *self.0.api.borrow_mut() = api;
    }

    pub fn set_scale(&self, s: f32) {
        self.0.scale.set(s.max(1.0));
    }

    /// Called (coalesced) when new covers are in, to bump `Covers.rev`.
    pub fn on_rev(&self, f: impl Fn() + 'static) {
        *self.0.on_rev.borrow_mut() = Some(Box::new(f));
    }

    pub fn get(&self, url: &str, logical: i32) -> Image {
        if url.is_empty() {
            return Image::default();
        }
        let want = (logical.max(16) as f32 * self.0.scale.get()).ceil() as u32;
        let px = if logical == 0 { 0 } else { BUCKETS.iter().copied().find(|b| *b >= want).unwrap_or(*BUCKETS.last().unwrap()) };
        let key = (url.to_string(), px);
        let tick = self.0.clock.get() + 1;
        self.0.clock.set(tick);
        if let Some(e) = self.0.map.borrow_mut().get_mut(&key) {
            e.2 = tick;
            return e.0.clone();
        }
        if self.0.failed.borrow().contains(&key) || !self.0.pending.borrow_mut().insert(key.clone()) {
            return Image::default();
        }
        self.fetch(key);
        Image::default()
    }

    fn fetch(&self, key: (String, u32)) {
        let api = self.0.api.borrow().clone();
        let gate = self.0.gate.clone();
        let (src, letterboxed) = source(&key.0, key.1);
        let px = key.1;
        let job = crate::rt().spawn(async move {
            let _permit = gate.acquire_owned().await.ok()?;
            let res = api.http.get(api.url(&src)).send().await.ok()?;
            if !res.status().is_success() {
                return None;
            }
            let bytes = res.bytes().await.ok()?;
            tokio::task::spawn_blocking(move || decode(&bytes, px, letterboxed)).await.ok()?
        });
        let this = self.clone();
        let _ = slint::spawn_local(async move {
            let buf = job.await.ok().flatten();
            this.0.pending.borrow_mut().remove(&key);
            match buf {
                Some(buf) => {
                    let size = (buf.width() * buf.height() * 4) as usize;
                    let img = Image::from_rgba8(buf);
                    this.0.map.borrow_mut().insert(key, (img, size, this.0.clock.get()));
                    this.0.bytes.set(this.0.bytes.get() + size);
                    this.evict();
                    this.bump();
                }
                None => {
                    this.0.failed.borrow_mut().insert(key);
                }
            }
        });
    }

    fn evict(&self) {
        let mut map = self.0.map.borrow_mut();
        while self.0.bytes.get() > BUDGET && !map.is_empty() {
            let oldest = map.iter().min_by_key(|(_, v)| v.2).map(|(k, _)| k.clone()).unwrap();
            if let Some((_, size, _)) = map.remove(&oldest) {
                self.0.bytes.set(self.0.bytes.get() - size);
            }
        }
    }

    fn bump(&self) {
        if self.0.rev_pending.replace(true) {
            return;
        }
        let this = self.clone();
        slint::Timer::single_shot(std::time::Duration::from_millis(40), move || {
            this.0.rev_pending.set(false);
            if let Some(f) = this.0.on_rev.borrow().as_ref() {
                f();
            }
        });
    }

    /// Forget every size of the covers whose URL starts with `prefix`.
    pub fn forget_prefix(&self, prefix: &str) {
        let urls: Vec<String> = self.0.map.borrow().keys().filter(|k| k.0.contains(prefix)).map(|k| k.0.clone()).collect();
        for u in urls {
            self.forget(&u);
        }
    }

    /// Forget an uploaded cover so its new version loads.
    pub fn forget(&self, url: &str) {
        let mut map = self.0.map.borrow_mut();
        let keys: Vec<_> = map.keys().filter(|k| k.0 == url).cloned().collect();
        for k in keys {
            if let Some((_, size, _)) = map.remove(&k) {
                self.0.bytes.set(self.0.bytes.get() - size);
            }
        }
        self.0.failed.borrow_mut().retain(|k| k.0 != url);
    }
}
