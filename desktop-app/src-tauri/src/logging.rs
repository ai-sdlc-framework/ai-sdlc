//! The app's one log file (AISDLC-1673): Rust and webview records, written by `tauri-plugin-log`
//! into the app's log directory (on macOS `~/Library/Logs/dev.ai-sdlc.desktop/`) and nowhere else.
//! Every record passes [`record_line`], which names its source and removes the service token.

use std::sync::{Mutex, PoisonError};

use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy, WEBVIEW_TARGET};

/// The size at which the log file rotates.
pub const MAX_FILE_BYTES: u128 = 1_000_000;
/// The rotated files kept beside the active one.
pub const KEPT_ROTATED_FILES: usize = 4;
/// The log file's name, without `.log`.
pub const FILE_NAME: &str = "desktop";
/// A record with this target is written at level `fatal`: the process is about to end.
pub const FATAL_TARGET: &str = "fatal";

const REDACTED: &str = "[redacted]";

/// Values that must never reach the log: each service token handed to the web view.
static SECRETS: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Remembers `secret` so that every later record has it removed.
pub fn keep_secret(secret: &str) {
    let mut secrets = SECRETS.lock().unwrap_or_else(PoisonError::into_inner);
    if !secret.is_empty() && !secrets.iter().any(|s| s == secret) {
        secrets.push(secret.to_string());
    }
}

fn redact(message: &str) -> String {
    let secrets = SECRETS.lock().unwrap_or_else(PoisonError::into_inner);
    secrets.iter().fold(message.to_string(), |text, secret| text.replace(secret, REDACTED))
}

/// One record as written: timestamp, level, source and the message without secrets.
pub fn record_line(timestamp: &str, level: log::Level, target: &str, message: &str) -> String {
    let level = if target == FATAL_TARGET {
        "fatal".to_string()
    } else {
        level.as_str().to_ascii_lowercase()
    };
    let source = if target.starts_with(WEBVIEW_TARGET) { "desktop-web" } else { "desktop-rust" };
    format!("[{timestamp}][{level}][{source}] {}", redact(message))
}

fn rotation() -> RotationStrategy {
    RotationStrategy::KeepSome(KEPT_ROTATED_FILES)
}

/// The log plugin with the log directory as its only target.
pub fn plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::LogDir { file_name: Some(FILE_NAME.to_string()) }))
        .level(log::LevelFilter::Info)
        .max_file_size(MAX_FILE_BYTES)
        .rotation_strategy(rotation())
        .format(|out, message, record| {
            let now = TimezoneStrategy::UseUtc.get_now().to_string();
            let line = record_line(&now, record.level(), record.target(), &message.to_string());
            out.finish(format_args!("{line}"))
        })
        .build()
}

/// Writes a `fatal` record.
pub fn fatal(message: &str) {
    log::error!(target: FATAL_TARGET, "{message}");
    log::logger().flush();
}

/// Writes a `fatal` record with the message and location of every panic, then runs the hook that
/// was there before.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let message = payload
            .downcast_ref::<&str>()
            .copied()
            .or_else(|| payload.downcast_ref::<String>().map(String::as_str))
            .unwrap_or("no message");
        let location = info.location().map_or_else(|| "unknown".to_string(), ToString::to_string);
        fatal(&format!("panic at {location}: {message}"));
        previous(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;

    static RECORDS: Mutex<Vec<String>> = Mutex::new(Vec::new());

    struct Capture;

    impl log::Log for Capture {
        fn enabled(&self, _: &log::Metadata) -> bool {
            true
        }
        fn log(&self, r: &log::Record) {
            let line = record_line("t", r.level(), r.target(), &r.args().to_string());
            RECORDS.lock().unwrap_or_else(PoisonError::into_inner).push(line);
        }
        fn flush(&self) {}
    }

    #[test]
    fn a_panic_writes_a_fatal_record_with_message_and_location() {
        log::set_logger(&Capture).expect("the only logger of the tests");
        log::set_max_level(log::LevelFilter::Info);
        install_panic_hook();
        keep_secret("tok-in-a-panic");
        assert!(std::panic::catch_unwind(|| panic!("boom {}", "tok-in-a-panic")).is_err());
        let records = RECORDS.lock().unwrap_or_else(PoisonError::into_inner);
        let record = records.iter().find(|r| r.contains("boom")).expect("a record of the panic");
        assert!(record.starts_with("[t][fatal][desktop-rust] panic at "));
        assert!(record.contains("logging.rs"));
        assert!(record.ends_with("boom [redacted]"));
    }

    #[test]
    fn records_name_their_level_and_source() {
        let rust = record_line("t", log::Level::Info, "ai_sdlc_desktop_lib", "up");
        assert_eq!(rust, "[t][info][desktop-rust] up");
        let web = record_line("t", log::Level::Error, "webview::f@a.js:1:2", "down");
        assert_eq!(web, "[t][error][desktop-web] down");
    }

    #[test]
    fn a_kept_secret_is_in_no_record() {
        keep_secret("");
        keep_secret("known-token-value");
        keep_secret("known-token-value");
        for target in ["webview", "ai_sdlc_desktop_lib", FATAL_TARGET] {
            let line = record_line("t", log::Level::Error, target, "a known-token-value b");
            assert!(line.ends_with("a [redacted] b"), "{line}");
        }
    }

    #[test]
    fn files_rotate_by_size_and_their_number_is_bounded() {
        assert_eq!(MAX_FILE_BYTES, 1_000_000);
        assert!(matches!(rotation(), RotationStrategy::KeepSome(4)));
    }
}
