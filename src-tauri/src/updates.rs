//! Auto-update via tauri-plugin-updater (manifest + signed archives on GitHub Releases).
//!
//! "Check for Updates…" asks right away and always reports back. The automatic
//! check runs once a day at launch (release builds only, if enabled in Settings)
//! and only says something when there is an update.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_updater::UpdaterExt;

const DAY: u64 = 24 * 60 * 60;

fn stamp_path(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("last-update-check"))
}

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn info(app: &AppHandle, title: &str, msg: String) {
    app.dialog().message(msg).title(title).kind(MessageDialogKind::Info).show(|_| {});
}

/// What went wrong checking, in words (the updater's own error follows, for reference).
fn check_failed(error: &str) -> String {
    let e = error.to_lowercase();
    let what = if e.contains("release json") || e.contains("404") || e.contains("not found") {
        "Quire couldn’t find information about new versions. Releases may not be published yet."
    } else if e.contains("dns") || e.contains("connect") || e.contains("network") || e.contains("timed out") || e.contains("offline") {
        "Quire couldn’t reach the update server. Check your internet connection and try again."
    } else if e.contains("signature") {
        "An update was found, but its signature couldn’t be verified, so it wasn’t offered."
    } else {
        "Something went wrong while checking for a new version."
    };
    format!("{what}\n\n({error})")
}

#[cfg(test)]
mod tests {
    use super::check_failed;

    #[test]
    fn explains_common_failures() {
        assert!(check_failed("Could not fetch a valid release JSON from the remote").starts_with("Quire couldn’t find information"));
        assert!(check_failed("error sending request: dns error").starts_with("Quire couldn’t reach"));
        assert!(check_failed("weird").starts_with("Something went wrong"));
        assert!(check_failed("weird").ends_with("(weird)"));
    }
}

/// Check for an update; with `interactive`, also report "up to date" and errors.
pub fn check(app: AppHandle, interactive: bool) {
    tauri::async_runtime::spawn(async move {
        if let Some(p) = stamp_path(&app) {
            let _ = std::fs::write(p, now().to_string());
        }
        let result = match app.updater() {
            Ok(updater) => updater.check().await,
            Err(e) => Err(e),
        };
        let current = app.package_info().version.to_string();
        match result {
            Ok(Some(update)) => {
                let notes = update.body.clone().filter(|b| !b.trim().is_empty()).map(|b| format!("\n\n{b}")).unwrap_or_default();
                let msg = format!("Quire {} is available — you have {current}.{notes}", update.version);
                let handle = app.clone();
                app.dialog()
                    .message(msg)
                    .title("Update Available")
                    .kind(MessageDialogKind::Info)
                    .buttons(MessageDialogButtons::OkCancelCustom("Install and Relaunch".into(), "Later".into()))
                    .show(move |install| {
                        if !install {
                            return;
                        }
                        tauri::async_runtime::spawn(async move {
                            match update.download_and_install(|_, _| {}, || {}).await {
                                Ok(()) => {
                                    crate::session::quitting(&handle);
                                    handle.restart();
                                }
                                Err(e) => info(&handle, "Update Failed", format!("The update couldn’t be installed:\n{e}")),
                            }
                        });
                    });
            }
            Ok(None) if interactive => info(&app, "No Updates", format!("You’re up to date — Quire {current} is the latest version.")),
            Err(e) if interactive => info(&app, "Couldn’t Check for Updates", check_failed(&e.to_string())),
            _ => {}
        }
    });
}

/// At launch: check if enabled and not done in the last day (skipped in debug builds).
pub fn check_on_launch(app: &AppHandle) {
    if cfg!(debug_assertions) || !crate::settings::flag(app, "autoUpdate", true) {
        return;
    }
    let last = stamp_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(0);
    if now().saturating_sub(last) < DAY {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Let windows open first.
        tokio_sleep(Duration::from_secs(8)).await;
        check(app, false);
    });
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

#[tauri::command]
pub fn check_for_updates(app: AppHandle) {
    check(app, true);
}

#[tauri::command]
pub fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}
