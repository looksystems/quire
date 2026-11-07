use std::path::{Path, PathBuf};
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, Debouncer, new_debouncer};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::AppState;

pub type WindowWatcher = Debouncer<RecommendedWatcher>;

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

/// Watch every pane's document (and the sidebar folder) for one window.
/// Emits `fs:file-changed` (payload: the path) when a document changes and `fs:tree-changed`
/// when something in the folder is added/removed/renamed.
#[tauri::command]
pub fn watch_paths(
    app: AppHandle,
    window: WebviewWindow,
    root: Option<String>,
    files: Vec<String>,
) -> Result<(), String> {
    let label = window.label().to_string();
    let state = app.state::<AppState>();
    state.watchers.lock().unwrap().remove(&label);

    if root.is_none() && files.is_empty() {
        return Ok(());
    }

    let root_path = root.as_deref().map(|r| canon(Path::new(r)));
    // (canonical path, path as the window knows it) for every open pane
    let watched: Vec<(PathBuf, String)> = files.iter().map(|f| (canon(Path::new(f)), f.clone())).collect();

    let (emit_app, emit_label) = (app.clone(), label.clone());
    let (cb_root, cb_files) = (root_path.clone(), watched.clone());
    let mut debouncer = new_debouncer(Duration::from_millis(150), move |res: DebounceEventResult| {
        let Ok(events) = res else { return };
        let mut changed: Vec<&str> = Vec::new();
        let mut tree_changed = false;
        for ev in &events {
            let p = canon(&ev.path);
            for (c, orig) in &cb_files {
                if (*c == p || *c == ev.path) && !changed.contains(&orig.as_str()) {
                    changed.push(orig);
                }
            }
            if let Some(r) = &cb_root {
                let structural = !p.exists() || p.is_dir() || crate::fs::is_markdown(&p);
                if p.starts_with(r) && structural {
                    tree_changed = true;
                }
            }
        }
        for path in changed {
            let _ = emit_app.emit_to(&emit_label, "fs:file-changed", path);
        }
        if tree_changed {
            let _ = emit_app.emit_to(&emit_label, "fs:tree-changed", ());
        }
    })
    .map_err(|e| e.to_string())?;

    let w = debouncer.watcher();
    if let Some(r) = &root_path {
        w.watch(r, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    }
    let mut parents: Vec<&Path> = Vec::new();
    for (f, _) in &watched {
        let inside_root = root_path.as_ref().is_some_and(|r| f.starts_with(r));
        // Watch the parent directory: editors often save by replacing the file.
        if let Some(parent) = f.parent().filter(|_| !inside_root) {
            if !parents.contains(&parent) {
                parents.push(parent);
                w.watch(parent, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
            }
        }
    }

    state.watchers.lock().unwrap().insert(label, debouncer);
    Ok(())
}
