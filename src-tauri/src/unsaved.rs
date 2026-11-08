//! Unsaved edits: which windows have notes with changes not yet written to disk.
//!
//! Windows report their unsaved notes with `set_unsaved`. That marks the window as
//! edited (the dot in its close button) and makes closing it or quitting ask first —
//! or, with Auto-save on, quietly save first.

use std::collections::HashMap;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

#[derive(Default)]
pub struct Unsaved(pub Mutex<HashMap<String, Vec<String>>>);

/// A save prompt is showing (don't stack another one).
static PROMPTING: AtomicBool = AtomicBool::new(false);

/// Claim the prompt; false if one is already up.
fn begin_prompt() -> bool {
    !PROMPTING.swap(true, Ordering::SeqCst)
}
fn end_prompt() {
    PROMPTING.store(false, Ordering::SeqCst);
}

const SAVE: &str = "Save";
const DONT_SAVE: &str = "Don’t Save";

/// Notes' titles, as the windows show them (for the prompts).
static TITLES: std::sync::LazyLock<Mutex<HashMap<String, String>>> = std::sync::LazyLock::new(Default::default);

fn name(path: &str) -> String {
    if let Some(t) = TITLES.lock().unwrap().get(path) {
        return t.clone();
    }
    let file = path.rsplit('/').next().unwrap_or(path);
    file.rsplit_once('.').map_or(file, |(stem, _)| stem).to_string()
}

fn files(app: &AppHandle, label: &str) -> Vec<String> {
    app.state::<Unsaved>().0.lock().unwrap().get(label).cloned().unwrap_or_default()
}

fn all(app: &AppHandle) -> Vec<(String, Vec<String>)> {
    app.state::<Unsaved>().0.lock().unwrap().iter().map(|(k, v)| (k.clone(), v.clone())).collect()
}

#[tauri::command]
pub fn set_unsaved(app: AppHandle, window: WebviewWindow, files: Vec<String>, titles: Option<Vec<String>>) {
    let edited = !files.is_empty();
    if let Some(titles) = titles {
        let mut known = TITLES.lock().unwrap();
        for (f, t) in files.iter().zip(titles) {
            known.insert(f.clone(), t);
        }
    }
    {
        let state = app.state::<Unsaved>();
        let mut map = state.0.lock().unwrap();
        if edited {
            map.insert(window.label().to_string(), files);
        } else {
            map.remove(window.label());
        }
    }
    #[cfg(target_os = "macos")]
    {
        let w = window.clone();
        let _ = window.run_on_main_thread(move || {
            if let Ok(ptr) = w.ns_window() {
                // SAFETY: on the main thread, with a live NSWindow pointer from Tauri.
                unsafe { (*(ptr as *const objc2_app_kit::NSWindow)).setDocumentEdited(edited) };
            }
        });
    }
}

/// Ask windows to save, then wait (off the main thread) until they report clean.
fn save_then(app: AppHandle, labels: Vec<String>, done: impl FnOnce(&AppHandle, bool) + Send + 'static) {
    for l in &labels {
        let _ = app.emit_to(l.as_str(), "app:save-all", ());
    }
    std::thread::spawn(move || {
        let start = Instant::now();
        let clean = loop {
            if labels.iter().all(|l| files(&app, l).is_empty()) {
                break true;
            }
            if start.elapsed() > Duration::from_secs(5) {
                break false;
            }
            std::thread::sleep(Duration::from_millis(40));
        };
        done(&app, clean);
    });
}

enum Choice {
    Save,
    Discard,
    Cancel,
}

fn choice(res: MessageDialogResult) -> Choice {
    match res {
        MessageDialogResult::Yes => Choice::Save,
        MessageDialogResult::No => Choice::Discard,
        MessageDialogResult::Custom(s) if s == DONT_SAVE => Choice::Discard,
        MessageDialogResult::Custom(s) if s == SAVE || s == "Save All" => Choice::Save,
        _ => Choice::Cancel,
    }
}

fn auto_save(app: &AppHandle) -> bool {
    crate::settings::flag(app, "autoSave", false)
}

/// A window is closing: returns true if the close was held back (to ask or save first).
pub fn on_close_requested(app: &AppHandle, label: &str) -> bool {
    let unsaved = files(app, label);
    if unsaved.is_empty() {
        return false;
    }
    let label = label.to_string();
    let close = |app: &AppHandle, label: &str| {
        app.state::<Unsaved>().0.lock().unwrap().remove(label);
        if let Some(w) = app.get_webview_window(label) {
            let _ = w.close();
        }
    };
    if auto_save(app) {
        save_then(app.clone(), vec![label.clone()], move |app, ok| {
            if ok {
                close(app, &label)
            }
        });
        return true;
    }
    if !begin_prompt() {
        return true;
    }
    let msg = if unsaved.len() == 1 {
        format!("Do you want to save the changes you made to “{}”?", name(&unsaved[0]))
    } else {
        format!("Do you want to save the changes you made to {} notes?", unsaved.len())
    };
    let mut dialog = app
        .dialog()
        .message("Your changes will be lost if you don’t save them.")
        .title(msg)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(SAVE.into(), DONT_SAVE.into(), "Cancel".into()));
    if let Some(w) = app.get_webview_window(&label) {
        dialog = dialog.parent(&w);
    }
    let handle = app.clone();
    dialog.show_with_result(move |res| match { end_prompt(); choice(res) } {
        Choice::Save => save_then(handle, vec![label.clone()], move |app, ok| {
            if ok {
                close(app, &label)
            }
        }),
        Choice::Discard => close(&handle, &label),
        Choice::Cancel => {}
    });
    true
}

/// Quit, asking about (or auto-saving) unsaved notes first.
pub fn quit(app: &AppHandle) {
    fn exit(app: &AppHandle) {
        crate::session::quitting(app);
        app.exit(0);
    }
    let pending = all(app);
    if pending.is_empty() {
        return exit(app);
    }
    let labels: Vec<String> = pending.iter().map(|(l, _)| l.clone()).collect();
    if auto_save(app) {
        return save_then(app.clone(), labels, |app: &AppHandle, _| exit(app));
    }
    if !begin_prompt() {
        return;
    }
    let notes: Vec<&String> = pending.iter().flat_map(|(_, f)| f).collect();
    let msg = if notes.len() == 1 {
        format!("Do you want to save the changes you made to “{}”?", name(notes[0]))
    } else {
        format!("You have unsaved changes in {} notes. Save them before quitting?", notes.len())
    };
    let handle = app.clone();
    // Attach to a window with unsaved edits (the focused one if it has some).
    let parent = crate::focused_window(app)
        .filter(|w| labels.iter().any(|l| l == w.label()))
        .or_else(|| app.get_webview_window(&labels[0]));
    if let Some(w) = &parent {
        let _ = w.set_focus();
    }
    let mut dialog = app
        .dialog()
        .message("Your changes will be lost if you don’t save them.")
        .title(msg)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            if notes.len() == 1 { SAVE.into() } else { "Save All".into() },
            DONT_SAVE.into(),
            "Cancel".into(),
        ));
    if let Some(w) = &parent {
        dialog = dialog.parent(w);
    }
    dialog.show_with_result(move |res| match { end_prompt(); choice(res) } {
            Choice::Discard => exit(&handle),
            Choice::Cancel => {}
            Choice::Save => save_then(handle, labels, |app, ok| {
                // A save failed (the window shows why): stay open.
                if ok {
                    exit(app)
                }
            }),
        });
}
