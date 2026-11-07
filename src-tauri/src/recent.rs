//! Recently opened files and folders, shared by every window and mirrored
//! into File ▸ Open Recent. Persisted to `app_config_dir/recent.json`.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::menu::{MenuItemBuilder, MenuItemKind, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Emitter, Manager, Wry};

const MAX: usize = 15;
pub const MENU_ID: &str = "recent_menu";
pub const CLEAR_ID: &str = "recent_clear";
const ITEM_PREFIX: &str = "recent_open:";

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
pub struct Recent {
    pub path: String,
    pub kind: String,
}

#[derive(Default)]
pub struct RecentState(pub Mutex<Vec<Recent>>);

fn store_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("recent.json"))
}

pub fn load(app: &AppHandle) -> Vec<Recent> {
    store_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

fn persist(app: &AppHandle, list: &[Recent]) {
    if let Some(p) = store_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string_pretty(list) {
            let _ = std::fs::write(p, json);
        }
    }
}

/// Store, refresh the menu and tell every window.
fn changed(app: &AppHandle, list: Vec<Recent>) {
    persist(app, &list);
    *app.state::<RecentState>().0.lock().unwrap() = list.clone();
    rebuild_menu(app, &list);
    let _ = app.emit("recent-changed", list);
}

fn home_relative(p: &Path) -> String {
    let s = p.to_string_lossy().into_owned();
    match std::env::var("HOME") {
        Ok(h) if s.starts_with(&h) => format!("~{}", &s[h.len()..]),
        _ => s,
    }
}

fn shorten(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let head: String = s.chars().take(max - 1).collect();
    format!("{}…", head.trim_end())
}

/// Fill the Open Recent submenu: one item per entry, then Clear Menu.
pub fn fill(app: &AppHandle, sub: &Submenu<Wry>, list: &[Recent]) -> tauri::Result<()> {
    for item in sub.items()? {
        sub.remove(&item)?;
    }
    for (i, r) in list.iter().enumerate() {
        let p = Path::new(&r.path);
        let name = shorten(&p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| r.path.clone()), 48);
        let parent = p.parent().map(home_relative).unwrap_or_default();
        let label = if r.kind == "folder" { format!("{name}/  —  {parent}") } else { format!("{name}  —  {parent}") };
        sub.append(&MenuItemBuilder::with_id(format!("{ITEM_PREFIX}{i}"), label).build(app)?)?;
    }
    if !list.is_empty() {
        sub.append(&PredefinedMenuItem::separator(app)?)?;
    }
    sub.append(&MenuItemBuilder::with_id(CLEAR_ID, "Clear Menu").enabled(!list.is_empty()).build(app)?)?;
    Ok(())
}

fn rebuild_menu(app: &AppHandle, list: &[Recent]) {
    let Some(menu) = app.menu() else { return };
    let Ok(items) = menu.items() else { return };
    for top in items {
        let MenuItemKind::Submenu(sub) = top else { continue };
        for child in sub.items().unwrap_or_default() {
            if let MenuItemKind::Submenu(recent) = child {
                if recent.id().as_ref() == MENU_ID {
                    let _ = fill(app, &recent, list);
                    return;
                }
            }
        }
    }
}

pub fn add(app: &AppHandle, path: String, kind: String) {
    if kind != "file" && kind != "folder" {
        return;
    }
    let mut list = app.state::<RecentState>().0.lock().unwrap().clone();
    if list.first().is_some_and(|r| r.path == path && r.kind == kind) {
        return;
    }
    list.retain(|r| r.path != path);
    list.insert(0, Recent { path, kind });
    list.truncate(MAX);
    changed(app, list);
}

pub fn clear(app: &AppHandle) {
    changed(app, Vec::new());
}

/// Handle `recent_open:N` / `recent_clear` from the menu. Returns true if handled.
pub fn handle_menu(app: &AppHandle, id: &str) -> bool {
    if id == CLEAR_ID {
        clear(app);
        return true;
    }
    let Some(i) = id.strip_prefix(ITEM_PREFIX).and_then(|n| n.parse::<usize>().ok()) else { return false };
    let entry = app.state::<RecentState>().0.lock().unwrap().get(i).cloned();
    if let Some(r) = entry {
        if Path::new(&r.path).exists() {
            crate::open_paths(app, vec![PathBuf::from(&r.path)]);
        } else {
            // Gone: drop it rather than opening an error window.
            let mut list = app.state::<RecentState>().0.lock().unwrap().clone();
            list.retain(|x| x.path != r.path);
            changed(app, list);
        }
    }
    true
}

#[tauri::command]
pub fn get_recent(app: AppHandle) -> Vec<Recent> {
    app.state::<RecentState>().0.lock().unwrap().clone()
}

#[tauri::command]
pub fn add_recent(app: AppHandle, path: String, kind: String) {
    add(&app, path, kind);
}

#[tauri::command]
pub fn remove_recent(app: AppHandle, path: String) {
    let mut list = app.state::<RecentState>().0.lock().unwrap().clone();
    list.retain(|r| r.path != path);
    changed(&app, list);
}

#[tauri::command]
pub fn clear_recent(app: AppHandle) {
    clear(&app);
}
