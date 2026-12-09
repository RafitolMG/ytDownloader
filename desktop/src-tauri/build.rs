fn main() {
    let manifest = tauri_build::AppManifest::new().commands(&["save_url", "save_text"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("failed to run tauri-build");
}
