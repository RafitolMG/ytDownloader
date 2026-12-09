#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod app;
mod backdrop;
mod covers;
mod downloads;
mod fmt;
mod i18n;
mod lists;
mod menu;
mod model;
mod pages;
mod player;
mod settings;

slint::include_modules!();

use std::sync::OnceLock;

/// Network and decoding run here; the UI thread only awaits their results.
pub fn rt() -> &'static tokio::runtime::Runtime {
    static RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .max_blocking_threads(4)
            .thread_name("ytdl-net")
            .enable_all()
            .build()
            .expect("tokio runtime")
    })
}

fn main() {
    // OpenGL when there is one; the software renderer when not (VMs, remote
    // sessions). SLINT_BACKEND still wins when set.
    if std::env::var_os("SLINT_BACKEND").is_none() {
        let gl = slint::BackendSelector::new().renderer_name("femtovg".into()).select();
        if gl.is_err() {
            let _ = slint::BackendSelector::new().renderer_name("software".into()).select();
        }
    }
    let ui = AppWindow::new().expect("window");
    // Wayland and X11 match the window to ytdl.desktop (and its icon) by
    // this; it needs the platform up, and goes in before the window is shown
    let _ = slint::set_xdg_app_id("ytdl");
    let app = app::App::start(&ui);
    // The OS media controls want the window up (Windows needs its handle).
    let weak = std::rc::Rc::downgrade(&app);
    slint::Timer::single_shot(std::time::Duration::from_millis(200), move || {
        if let Some(app) = weak.upgrade() {
            app.media_init();
        }
    });
    ui.run().expect("event loop");
}
