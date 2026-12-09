use std::{
    fs,
    io::{self, Write},
    path::{Path, PathBuf},
};

use serde::Serialize;
use tauri::{
    ipc::CapabilityBuilder,
    webview::{Color, NewWindowResponse},
    AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;

const DEFAULT_SITE: &str = "https://ytdl.rafitolmg.dev";

/// The server the app shows. The app is the live site, so it is always the
/// deployed version; `YTDL_URL` points a build at another one (a local stack).
struct Site(Url);

fn site_from_env() -> Url {
    std::env::var("YTDL_URL")
        .ok()
        .and_then(|s| Url::parse(&s).ok())
        .unwrap_or_else(|| Url::parse(DEFAULT_SITE).expect("default site URL"))
}

fn origin(url: &Url) -> String {
    url.origin().ascii_serialization()
}

/// The bundled start page: tauri://localhost, or http(s)://tauri.localhost on Windows.
fn is_start_page(url: &Url) -> bool {
    url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost")
}

/// Anything outside the app (sign-up page, YouTube links) belongs in the browser.
fn open_outside(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

#[derive(Serialize)]
struct Saved {
    name: String,
    folder: String,
}

/// A file name that is safe on every OS, taken from what the server suggested.
fn clean_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c })
        .collect();
    let cleaned = cleaned.trim().trim_end_matches(['.', ' ']);
    if cleaned.is_empty() { "download".into() } else { cleaned.into() }
}

/// `name`, or `name (1)`, `name (2)`... as the browsers do, never overwriting.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => name.split_at(i),
        _ => (name, ""),
    };
    (1..)
        .map(|n| dir.join(format!("{stem} ({n}){ext}")))
        .find(|p| !p.exists())
        .expect("a free file name")
}

fn downloads(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Written under a temporary name first, so a dropped connection never leaves
/// a truncated file that looks complete.
fn write_into(dir: &Path, name: &str, fill: impl FnOnce(&mut fs::File) -> io::Result<()>) -> Result<Saved, String> {
    let name = clean_name(name);
    let partial = free_path(dir, &format!(".{name}.part"));
    let result = fs::File::create(&partial).and_then(|mut f| {
        fill(&mut f)?;
        f.flush()
    });
    if let Err(e) = result {
        let _ = fs::remove_file(&partial);
        return Err(e.to_string());
    }
    let target = free_path(dir, &name);
    fs::rename(&partial, &target).map_err(|e| e.to_string())?;
    Ok(Saved {
        name: target.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        folder: dir.file_name().unwrap_or_default().to_string_lossy().into_owned(),
    })
}

/// Saves a file the server hands out (a downloaded video) to Downloads.
#[tauri::command]
async fn save_url(app: AppHandle, site: State<'_, Site>, url: String, filename: String) -> Result<Saved, String> {
    let url = Url::parse(&url).map_err(|e| e.to_string())?;
    if origin(&url) != origin(&site.0) {
        return Err("only files from the YTDL server can be saved".into());
    }
    let dir = downloads(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut response = ureq::get(url.as_str()).call().map_err(|e| e.to_string())?;
        let mut body = response.body_mut().as_reader();
        write_into(&dir, &filename, |f| io::copy(&mut body, f).map(|_| ()))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Saves text made in the page (a playlist export) to Downloads.
#[tauri::command]
async fn save_text(app: AppHandle, filename: String, text: String) -> Result<Saved, String> {
    let dir = downloads(&app)?;
    write_into(&dir, &filename, |f| f.write_all(text.as_bytes()))
}

#[cfg(target_os = "linux")]
fn tune_linux_gpu() {
    // WebKitGTK's DMABUF renderer flickers or paints black on NVIDIA's driver
    // under explicit sync; turning that sync off keeps it smooth. A value the
    // user already set wins.
    if Path::new("/proc/driver/nvidia/version").exists()
        && std::env::var_os("__NV_DISABLE_EXPLICIT_SYNC").is_none()
    {
        std::env::set_var("__NV_DISABLE_EXPLICIT_SYNC", "1");
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    tune_linux_gpu();

    let site = site_from_env();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![save_url, save_text])
        .setup(move |app| {
            // capabilities/site.json lets the live site save files; a server
            // picked with YTDL_URL gets the same, and nothing else does.
            if origin(&site) != DEFAULT_SITE {
                app.add_capability(
                    CapabilityBuilder::new("site-override")
                        .remote(format!("{}/*", origin(&site)))
                        .local(false)
                        .window("main")
                        .permission("allow-save-url")
                        .permission("allow-save-text"),
                )?;
            }

            let marker = serde_json::json!({
                "version": app.package_info().version.to_string(),
                "site": origin(&site),
            });
            let nav_app = app.handle().clone();
            let nav_site = origin(&site);
            let popup_app = app.handle().clone();

            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("YTDL")
                .inner_size(1280.0, 820.0)
                .min_inner_size(380.0, 560.0)
                .background_color(Color(13, 4, 32, 255))
                .zoom_hotkeys_enabled(true)
                .initialization_script(format!("window.__YTDL_DESKTOP__ = {marker};"))
                .on_navigation(move |url| {
                    if is_start_page(url) || origin(url) == nav_site || url.scheme() == "about" {
                        return true;
                    }
                    open_outside(&nav_app, url);
                    false
                })
                .on_new_window(move |url, _features| {
                    open_outside(&popup_app, &url);
                    NewWindowResponse::Deny
                })
                .build()?;

            app.manage(Site(site));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running YTDL");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_safe_everywhere() {
        assert_eq!(clean_name("Late Night Drive.json"), "Late Night Drive.json");
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("C:\\Users\\x\\song.mp3"), "song.mp3");
        assert_eq!(clean_name("what?: <yes>.mp4"), "what__ _yes_.mp4");
        assert_eq!(clean_name("trailing. . "), "trailing");
        assert_eq!(clean_name(""), "download");
        assert_eq!(clean_name(".."), "download");
    }

    #[test]
    fn never_overwrites() {
        let dir = std::env::temp_dir().join(format!("ytdl-free-path-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.mp3"), b"").unwrap();
        fs::write(dir.join("a (1).mp3"), b"").unwrap();
        assert_eq!(free_path(&dir, "a.mp3"), dir.join("a (2).mp3"));
        assert_eq!(free_path(&dir, "b.mp3"), dir.join("b.mp3"));
        fs::write(dir.join(".hidden"), b"").unwrap();
        assert_eq!(free_path(&dir, ".hidden"), dir.join(".hidden (1)"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
