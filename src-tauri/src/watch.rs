//! Watching a window's folder and open notes, so it shows changes made elsewhere.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use notify_debouncer_mini::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_mini::{DebounceEventResult, Debouncer, new_debouncer};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

use crate::error::Result;

/// Each window's watcher, by label (dropping one stops it).
#[derive(Default)]
pub struct Watchers(Mutex<HashMap<String, Debouncer<RecommendedWatcher>>>);

impl Watchers {
    pub fn stop(&self, label: &str) {
        self.0.lock().unwrap().remove(label);
    }
}

fn canon(p: &Path) -> PathBuf {
    std::fs::canonicalize(p).unwrap_or_else(|_| p.to_path_buf())
}

/// Watch every pane's document (and the sidebar folder) for one window.
/// Emits `fs:file-changed` (payload: the path) when a document changes and `fs:tree-changed`
/// when something in the folder is added/removed/renamed.
#[tauri::command]
pub fn watch_paths(app: AppHandle, window: WebviewWindow, root: Option<String>, files: Vec<String>) -> Result<()> {
    let label = window.label().to_string();
    let watchers = app.state::<Watchers>();
    watchers.stop(&label);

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
    })?;

    let w = debouncer.watcher();
    if let Some(r) = &root_path {
        w.watch(r, RecursiveMode::Recursive)?;
    }
    let mut parents: Vec<&Path> = Vec::new();
    for (f, _) in &watched {
        let inside_root = root_path.as_ref().is_some_and(|r| f.starts_with(r));
        // Watch the parent directory: editors often save by replacing the file.
        if let Some(parent) = f.parent().filter(|_| !inside_root)
            && !parents.contains(&parent)
        {
            parents.push(parent);
            w.watch(parent, RecursiveMode::NonRecursive)?;
        }
    }

    watchers.0.lock().unwrap().insert(label, debouncer);
    Ok(())
}
