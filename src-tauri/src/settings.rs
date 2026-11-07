//! User settings shared by every window, stored as JSON in the config dir.
//! The frontend owns the schema and defaults; this side only stores keys and
//! broadcasts `settings-changed` so every window applies them at once.

use std::path::PathBuf;

use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("settings.json"))
}

pub fn load(app: &AppHandle) -> Map<String, Value> {
    path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| match v {
            Value::Object(m) => Some(m),
            _ => None,
        })
        .unwrap_or_default()
}

/// A boolean setting, with the frontend's default when unset.
pub fn flag(app: &AppHandle, key: &str, default: bool) -> bool {
    load(app).get(key).and_then(Value::as_bool).unwrap_or(default)
}

#[tauri::command]
pub fn get_settings(app: AppHandle) -> Value {
    Value::Object(load(&app))
}

#[tauri::command]
pub fn set_setting(app: AppHandle, key: String, value: Value) -> Result<(), String> {
    let mut map = load(&app);
    if value.is_null() {
        map.remove(&key);
    } else {
        map.insert(key, value);
    }
    let p = path(&app).ok_or("no config dir")?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&p, serde_json::to_string_pretty(&map).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let _ = app.emit("settings-changed", Value::Object(map));
    Ok(())
}

pub const WINDOW_LABEL: &str = "settings";

/// Show the Settings window (one instance; focus it if already open).
pub fn open_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(WINDOW_LABEL) {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let script = format!(
        "window.__QUIRE_VIEW__ = 'settings'; window.__QUIRE_INIT__ = {{ folder: null, file: null, appearance: {} }};",
        serde_json::to_string(&crate::appearance::load(app)).unwrap_or_else(|_| "\"system\"".into())
    );
    let mut b = WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::App("index.html".into()))
        .title("Settings")
        .inner_size(620.0, 640.0)
        .min_inner_size(520.0, 420.0)
        .resizable(true)
        .maximizable(false)
        .center()
        .initialization_script(&script);
    #[cfg(target_os = "macos")]
    {
        // Its own tab group, so it never merges into document tabs.
        b = b.tabbing_identifier("quire-settings");
    }
    let _ = b.build();
}

#[tauri::command]
pub fn open_settings(app: AppHandle) {
    open_window(&app);
}
