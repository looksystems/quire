//! App-wide appearance (System / Light / Dark), persisted to the config dir.
//!
//! Setting the app theme changes NSApp's appearance on macOS, so title bars,
//! native tabs and menus follow; webviews get `appearance-changed` and set
//! `data-theme` so the page CSS follows too.

use std::path::PathBuf;

use tauri::menu::{CheckMenuItem, MenuItemKind};
use tauri::{AppHandle, Emitter, Manager, Theme, Wry};

pub const MODES: [&str; 3] = ["system", "light", "dark"];

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("appearance"))
}

pub fn load(app: &AppHandle) -> String {
    settings_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .map(|s| s.trim().to_string())
        .filter(|s| MODES.contains(&s.as_str()))
        .unwrap_or_else(|| "system".into())
}

pub fn apply(app: &AppHandle, mode: &str) {
    app.set_theme(match mode {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    });
    sync_menu(app, mode);
}

fn sync_menu(app: &AppHandle, mode: &str) {
    let Some(menu) = app.menu() else { return };
    for m in MODES {
        let id = format!("appearance_{m}");
        if let Some(MenuItemKind::Check(item)) = find(&menu.items().unwrap_or_default(), &id) {
            let _ = item.set_checked(m == mode);
        }
    }
}

fn find(items: &[MenuItemKind<Wry>], id: &str) -> Option<MenuItemKind<Wry>> {
    for item in items {
        if item.id().as_ref() == id {
            return Some(item.clone());
        }
        if let MenuItemKind::Submenu(sub) = item {
            if let Some(found) = find(&sub.items().unwrap_or_default(), id) {
                return Some(found);
            }
        }
    }
    None
}

pub fn set(app: &AppHandle, mode: &str) {
    if !MODES.contains(&mode) {
        return;
    }
    apply(app, mode);
    if let Some(p) = settings_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, mode);
    }
    let _ = app.emit("appearance-changed", mode);
}

pub fn check_item(app: &AppHandle, mode: &str, label: &str, current: &str) -> tauri::Result<CheckMenuItem<Wry>> {
    CheckMenuItem::with_id(app, format!("appearance_{mode}"), label, true, mode == current, None::<&str>)
}

#[tauri::command]
pub fn get_appearance(app: AppHandle) -> String {
    load(&app)
}

#[tauri::command]
pub fn set_appearance(app: AppHandle, mode: String) {
    set(&app, &mode);
}
