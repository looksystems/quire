//! Restore windows, tabs and panes on launch.
//!
//! Each document window sends its state (folder, pane layout, files, scroll
//! positions, sidebar) whenever it changes; we keep the latest per window and
//! write `session.json` with window frames and native tab groups. Closing a
//! window yourself drops it from the session; quitting keeps everything.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Manager, WebviewWindow};

#[derive(Default)]
pub struct Sessions {
    states: Mutex<HashMap<String, Value>>,
    quitting: AtomicBool,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug)]
pub struct Frame {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
struct SavedWindow {
    /// Windows sharing a group were native tabs of one window, in `order`.
    group: i64,
    order: usize,
    frame: Option<Frame>,
    state: Value,
}

#[derive(Serialize, Deserialize, Default)]
struct SessionFile {
    windows: Vec<SavedWindow>,
}

fn file(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("session.json"))
}

fn is_doc(w: &WebviewWindow) -> bool {
    w.label().starts_with("doc-")
}

fn frame_of(w: &WebviewWindow) -> Option<Frame> {
    let scale = w.scale_factor().ok()?;
    let pos = w.outer_position().ok()?.to_logical::<f64>(scale);
    let size = w.inner_size().ok()?.to_logical::<f64>(scale);
    Some(Frame { x: pos.x, y: pos.y, w: size.width, h: size.height })
}

/// (group, position in group) from the native tab group. Main thread only.
#[cfg(target_os = "macos")]
fn tab_position(w: &WebviewWindow) -> (i64, usize) {
    use objc2_app_kit::NSWindow;
    let Ok(ptr) = w.ns_window() else { return (0, 0) };
    let ns = unsafe { &*(ptr as *const NSWindow) };
    let own = ns.windowNumber() as i64;
    match ns.tabbedWindows() {
        Some(tabs) if tabs.count() > 1 => {
            let numbers: Vec<i64> = (0..tabs.count()).map(|i| tabs.objectAtIndex(i).windowNumber() as i64).collect();
            let group = *numbers.iter().min().unwrap_or(&own);
            (group, numbers.iter().position(|n| *n == own).unwrap_or(0))
        }
        _ => (own, 0),
    }
}

#[cfg(not(target_os = "macos"))]
fn tab_position(_w: &WebviewWindow) -> (i64, usize) {
    (0, 0)
}

/// Write session.json. Must run on the main thread (reads AppKit tab groups).
fn persist_now(app: &AppHandle) {
    let states = app.state::<Sessions>().states.lock().unwrap().clone();
    let mut windows: Vec<SavedWindow> = app
        .webview_windows()
        .into_values()
        .filter(is_doc)
        .filter_map(|w| {
            let state = states.get(w.label())?.clone();
            let (group, order) = tab_position(&w);
            Some(SavedWindow { group, order, frame: frame_of(&w), state })
        })
        .collect();
    windows.sort_by_key(|w| (w.group, w.order));
    let Some(p) = file(app) else { return };
    if let Some(dir) = p.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if let Ok(json) = serde_json::to_string(&SessionFile { windows }) {
        let _ = std::fs::write(p, json);
    }
}

fn persist(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || persist_now(&handle));
}

#[tauri::command]
pub fn save_session(app: AppHandle, window: WebviewWindow, state: Value) {
    let sessions = app.state::<Sessions>();
    if sessions.quitting.load(Ordering::SeqCst) || !is_doc(&window) {
        return;
    }
    sessions.states.lock().unwrap().insert(window.label().to_string(), state);
    persist(&app);
}

/// The user closed a window: forget it (unless we're quitting).
pub fn forget(app: &AppHandle, label: &str) {
    let sessions = app.state::<Sessions>();
    if sessions.quitting.load(Ordering::SeqCst) {
        return;
    }
    if sessions.states.lock().unwrap().remove(label).is_some() {
        persist(app);
    }
}

/// Called on the main thread before exiting: write the final state and stop updating it.
pub fn quitting(app: &AppHandle) {
    let sessions = app.state::<Sessions>();
    if !sessions.quitting.swap(true, Ordering::SeqCst) {
        persist_now(app);
    }
}

/// Reopen the saved windows. Returns false if there was nothing to restore.
pub fn restore(app: &AppHandle) -> bool {
    if !crate::settings::flag(app, "restoreSession", true) {
        return false;
    }
    let Some(saved) = file(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .and_then(|s| serde_json::from_str::<SessionFile>(&s).ok())
    else {
        return false;
    };
    let mut opened = false;
    let mut current: Option<(i64, String)> = None;
    for w in saved.windows {
        let tab_of = match &current {
            Some((group, label)) if *group == w.group => Some(label.clone()),
            _ => None,
        };
        let opts = crate::WindowOpts {
            session: Some(w.state),
            frame: if tab_of.is_none() { w.frame } else { None },
            tab_of: tab_of.clone(),
            ..Default::default()
        };
        if let Ok(win) = crate::create_window_with(app, opts) {
            opened = true;
            if tab_of.is_none() {
                current = Some((w.group, win.label().to_string()));
            }
        }
    }
    opened
}
