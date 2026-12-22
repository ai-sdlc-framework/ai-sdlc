//! The desktop shell's Rust core (RFC-0066 section 3). Its only job beyond hosting the web view is
//! to read the control service's token file and hand the token to the web client. It runs no
//! commands, opens no other file and exposes no other command. It has two plugins: the dialog, for
//! the folder picker of "Add project" (`dialog:allow-open`), and the log, which writes the app's
//! log file (`log:allow-log`, see [`logging`]).

mod logging;

use std::path::PathBuf;

/// The largest token file read, in bytes. The service writes 43 characters.
const MAX_TOKEN_BYTES: u64 = 1024;

/// The service's token file: `$XDG_CONFIG_HOME/ai-sdlc/control-service.token` when
/// `XDG_CONFIG_HOME` is absolute, else `~/.config/ai-sdlc/control-service.token`.
fn token_path(xdg: Option<String>, home: Option<String>) -> Option<PathBuf> {
    let base = match xdg {
        Some(x) if PathBuf::from(&x).is_absolute() => PathBuf::from(x),
        _ => PathBuf::from(home?).join(".config"),
    };
    Some(base.join("ai-sdlc").join("control-service.token"))
}

fn read_token_from(path: &std::path::Path) -> Result<String, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|_| "the service token file is missing".to_string())?;
    let mut text = String::new();
    file.take(MAX_TOKEN_BYTES)
        .read_to_string(&mut text)
        .map_err(|_| "the service token file cannot be read".to_string())?;
    let token = text.trim().to_string();
    if token.is_empty() {
        return Err("the service token file is empty".to_string());
    }
    Ok(token)
}

/// Reads the token and remembers it, so that no log record can carry it.
fn read_token_redacted(path: &std::path::Path) -> Result<String, String> {
    let token = read_token_from(path)?;
    logging::keep_secret(&token);
    Ok(token)
}

/// The one command the web view may call: returns the service's token.
#[tauri::command]
fn read_token() -> Result<String, String> {
    let path = token_path(std::env::var("XDG_CONFIG_HOME").ok(), std::env::var("HOME").ok())
        .ok_or_else(|| "the home directory is unknown".to_string())?;
    read_token_redacted(&path)
}

/// The View menu items, as (id, label, accelerator, zoom step sent to the page).
const ZOOM_ITEMS: [(&str, &str, &str, &str); 3] = [
    ("zoom-in", "Zoom In", "CmdOrCtrl+=", "in"),
    ("zoom-out", "Zoom Out", "CmdOrCtrl+-", "out"),
    ("zoom-reset", "Actual Size", "CmdOrCtrl+0", "reset"),
];

/// The script a zoom menu item runs in the page: it raises the event the web client listens for.
/// The page owns the zoom level and remembers it; the core touches no file for it.
fn zoom_script(step: &str) -> String {
    format!("window.dispatchEvent(new CustomEvent('ai-sdlc-zoom', {{ detail: '{step}' }}))")
}

/// The Go menu item: Cmd+K opens the "go to anything" palette (AISDLC-1604). The page owns the
/// palette; the menu only raises the event the web client listens for.
const PALETTE_ITEM: (&str, &str, &str) = ("go-to-anything", "Go to Anything…", "CmdOrCtrl+K");
const PALETTE_SCRIPT: &str = "window.dispatchEvent(new CustomEvent('ai-sdlc-palette'))";

/// The window the web client opens for a popped-out terminal (AISDLC-1652).
const TERMINAL_WINDOW: &str = "terminal";
/// Tells the app window that the terminal window is gone, so the terminal returns to its pane.
const TERMINAL_CLOSED_SCRIPT: &str =
    "window.dispatchEvent(new CustomEvent('ai-sdlc-terminal-closed'))";

/// The terminal window lives only while the app window does, and the app window hears of its end.
fn on_window_gone(app: &tauri::AppHandle, label: &str) {
    use tauri::Manager;
    if label == TERMINAL_WINDOW {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.eval(TERMINAL_CLOSED_SCRIPT);
        }
    } else if label == "main" {
        if let Some(window) = app.get_webview_window(TERMINAL_WINDOW) {
            let _ = window.destroy();
        }
    }
}

fn build_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let mut view = SubmenuBuilder::new(app, "View");
    for (id, label, accelerator, _) in ZOOM_ITEMS {
        view = view.item(&MenuItemBuilder::with_id(id, label).accelerator(accelerator).build(app)?);
    }
    let go = SubmenuBuilder::new(app, "Go").item(
        &MenuItemBuilder::with_id(PALETTE_ITEM.0, PALETTE_ITEM.1)
            .accelerator(PALETTE_ITEM.2)
            .build(app)?,
    );
    let app_menu = SubmenuBuilder::new(app, "AI-SDLC").quit().build()?;
    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    MenuBuilder::new(app).items(&[&app_menu, &edit, &go.build()?, &view.build()?]).build()
}

pub fn run() {
    use tauri::Manager;
    logging::install_panic_hook();
    let result = tauri::Builder::default()
        .plugin(logging::plugin())
        .plugin(tauri_plugin_dialog::init())
        .setup(|_| {
            log::info!("desktop app {} started", env!("CARGO_PKG_VERSION"));
            Ok(())
        })
        .on_window_event(|window, event| {
            use tauri::Manager;
            if matches!(event, tauri::WindowEvent::Destroyed) {
                on_window_gone(window.app_handle(), window.label());
            }
        })
        .menu(|app| build_menu(app))
        .on_menu_event(|app, event| {
            if event.id().0.as_str() == PALETTE_ITEM.0 {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval(PALETTE_SCRIPT);
                }
            }
            if let Some((_, _, _, step)) = ZOOM_ITEMS.iter().find(|i| i.0 == event.id().0.as_str()) {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.eval(&zoom_script(step));
                }
            }
        })
        .invoke_handler(tauri::generate_handler![read_token])
        .run(tauri::generate_context!());
    if let Err(error) = result {
        let message = format!("error while running the desktop app: {error}");
        logging::fatal(&message);
        // A failure before the log plugin started has no log file to go to.
        eprintln!("{message}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_uses_an_absolute_xdg_directory() {
        let p = token_path(Some("/x".into()), Some("/home/u".into())).unwrap();
        assert_eq!(p, PathBuf::from("/x/ai-sdlc/control-service.token"));
    }

    #[test]
    fn path_falls_back_to_home_config() {
        let p = token_path(Some("relative".into()), Some("/home/u".into())).unwrap();
        assert_eq!(p, PathBuf::from("/home/u/.config/ai-sdlc/control-service.token"));
        assert!(token_path(None, None).is_none());
    }

    #[test]
    fn zoom_items_map_to_the_three_steps() {
        let steps: Vec<_> = ZOOM_ITEMS.iter().map(|i| i.3).collect();
        assert_eq!(steps, ["in", "out", "reset"]);
        assert!(zoom_script("in").contains("detail: 'in'"));
    }

    #[test]
    fn palette_item_is_cmd_k() {
        assert_eq!(PALETTE_ITEM.2, "CmdOrCtrl+K");
        assert!(PALETTE_SCRIPT.contains("ai-sdlc-palette"));
    }

    #[test]
    fn the_closed_script_raises_the_event_the_client_listens_for() {
        assert!(TERMINAL_CLOSED_SCRIPT.contains("ai-sdlc-terminal-closed"));
        assert_eq!(TERMINAL_WINDOW, "terminal");
    }

    #[test]
    fn a_token_that_was_read_is_in_no_log_record() {
        let path = std::env::temp_dir().join(format!("ai-sdlc-token-{}", std::process::id()));
        std::fs::write(&path, "read-token-value\n").unwrap();
        let token = read_token_redacted(&path).unwrap();
        std::fs::remove_file(&path).unwrap();
        let line = logging::record_line("t", log::Level::Info, "webview", &format!("got {token}"));
        assert!(!line.contains("read-token-value"), "{line}");
    }

    #[test]
    fn a_missing_file_is_an_error() {
        assert!(read_token_from(std::path::Path::new("/nonexistent/token")).is_err());
    }
}
