fn main() {
    // Listing the command here makes it need an explicit permission (`allow-read-token`,
    // `allow-restart-app`) in a capability file; no other command exists.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["read_token", "restart_app"])),
    )
    .expect("failed to run the tauri build script");
}
