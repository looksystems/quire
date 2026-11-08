//! Document windows: creating them (as native tabs, cascaded, or where they were),
//! what each starts with, and opening paths handed over by Finder or `open`.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::error::Result;
use crate::fs::canonical;
use crate::{appearance, session};

/// Windows in one group can be tabs of each other.
const TAB_GROUP: &str = "quire-documents";
/// WKWebView's default user agent lacks the Safari token, and some embedded players
/// (Vimeo) then refuse with "unsupported browser". It *is* Safari's engine.
const SAFARI_UA: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

static WINDOW_COUNTER: AtomicUsize = AtomicUsize::new(0);

/// Windows showing nothing (the start screen), by label: a file opened from Finder
/// reuses one of these rather than opening another window.
#[derive(Default)]
pub struct EmptyWindows(Mutex<HashMap<String, bool>>);

impl EmptyWindows {
    fn set(&self, label: &str, empty: bool) {
        self.0.lock().unwrap().insert(label.to_string(), empty);
    }

    fn take_one(&self) -> Option<String> {
        let mut map = self.0.lock().unwrap();
        let label = map.iter().find(|(_, empty)| **empty).map(|(l, _)| l.clone())?;
        map.insert(label.clone(), false);
        Some(label)
    }

    pub fn forget(&self, label: &str) {
        self.0.lock().unwrap().remove(label);
    }
}

/// What a window starts with, handed to the page as `window.__QUIRE_INIT__` (and sent
/// with `open-path` to a window that's reused).
#[derive(Serialize, Clone, Default)]
struct InitState {
    folder: Option<String>,
    file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    appearance: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    anchor: Option<String>,
    /// Saved window state to restore (layout, panes, scroll, sidebar).
    #[serde(skip_serializing_if = "Option::is_none")]
    session: Option<serde_json::Value>,
    /// Opened as a single file from Finder / the command line: start with the sidebar hidden.
    #[serde(rename = "hideSidebar", skip_serializing_if = "std::ops::Not::not")]
    hide_sidebar: bool,
    /// Opened from outside the app: offer the bundle or repository it's in.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    discover: bool,
}

#[derive(Default)]
pub struct WindowOpts {
    pub folder: Option<String>,
    pub file: Option<String>,
    pub anchor: Option<String>,
    /// Attach as a native tab of this window.
    pub tab_of: Option<String>,
    pub session: Option<serde_json::Value>,
    pub frame: Option<session::Frame>,
    pub hide_sidebar: bool,
    pub discover: bool,
}

/// A window with nothing open: the start screen.
pub fn new_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    create(app, WindowOpts::default())
}

pub fn create(app: &AppHandle, opts: WindowOpts) -> tauri::Result<WebviewWindow> {
    let WindowOpts { folder, file, anchor, tab_of, session, frame, hide_sidebar, discover } = opts;
    let label = format!("doc-{}", WINDOW_COUNTER.fetch_add(1, Ordering::SeqCst));
    let restoring = session.is_some();
    let init = InitState {
        folder: folder.as_deref().map(canonical),
        file: file.as_deref().map(canonical),
        appearance: Some(appearance::load(app)),
        anchor,
        session,
        hide_sidebar,
        discover,
    };
    let script = format!("window.__QUIRE_INIT__ = {};", serde_json::to_string(&init).unwrap_or_else(|_| "{}".into()));

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Quire")
        .inner_size(1120.0, 800.0)
        .min_inner_size(520.0, 360.0)
        .user_agent(SAFARI_UA)
        .initialization_script(&script);

    #[cfg(target_os = "macos")]
    {
        builder = builder.tabbing_identifier(TAB_GROUP);
    }

    if let Some(f) = frame {
        builder = builder.position(f.x, f.y).inner_size(f.w.max(520.0), f.h.max(360.0));
    } else if tab_of.is_none() {
        // Cascade standalone windows so they don't stack exactly on top of each other.
        match focused_window(app) {
            Some(prev) => {
                if let Ok(pos) = prev.outer_position() {
                    let p = pos.to_logical::<f64>(prev.scale_factor().unwrap_or(1.0));
                    builder = builder.position(p.x + 28.0, p.y + 28.0);
                }
            }
            None => builder = builder.center(),
        }
    }

    let window = builder.build()?;
    app.state::<EmptyWindows>().set(&label, !restoring && init.file.is_none() && init.folder.is_none());

    #[cfg(target_os = "macos")]
    if let Some(parent) = tab_of.and_then(|l| app.get_webview_window(&l)) {
        attach_as_tab(&parent, &window);
    }

    Ok(window)
}

#[cfg(target_os = "macos")]
fn attach_as_tab(parent: &WebviewWindow, child: &WebviewWindow) {
    use objc2_app_kit::{NSWindow, NSWindowOrderingMode};
    let (Ok(p), Ok(c)) = (parent.ns_window(), child.ns_window()) else { return };
    let (p, c) = (p as usize, c as usize);
    let _ = parent.run_on_main_thread(move || unsafe {
        let p = &*(p as *const NSWindow);
        let c = &*(c as *const NSWindow);
        p.addTabbedWindow_ordered(c, NSWindowOrderingMode::Above);
        c.makeKeyAndOrderFront(None);
    });
}

pub fn focused_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false))
}

/// The focused window, else any.
pub fn front_window(app: &AppHandle) -> Option<WebviewWindow> {
    focused_window(app).or_else(|| app.webview_windows().into_values().next())
}

/// Open paths handed over by Finder, `open` or the command line: in an empty window if
/// there is one, else as a tab of the front window.
pub fn open_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    for path in paths {
        let path_str = path.to_string_lossy().into_owned();
        let single_file = !path.is_dir();
        let (folder, file) = if single_file { (path.parent().map(|p| p.to_string_lossy().into_owned()), Some(path_str)) } else { (Some(path_str), None) };

        if let Some(w) = app.state::<EmptyWindows>().take_one().and_then(|label| app.get_webview_window(&label)) {
            let init = InitState {
                folder: folder.as_deref().map(canonical),
                file: file.as_deref().map(canonical),
                hide_sidebar: single_file,
                discover: true,
                ..Default::default()
            };
            let _ = app.emit_to(w.label(), "open-path", init);
            let _ = w.set_focus();
            continue;
        }

        let tab_of = front_window(app).map(|w| w.label().to_string());
        let _ = create(app, WindowOpts { folder, file, tab_of, hide_sidebar: single_file, discover: true, ..Default::default() });
    }
}

#[tauri::command]
pub async fn open_window(
    app: AppHandle,
    window: WebviewWindow,
    folder: Option<String>,
    file: Option<String>,
    anchor: Option<String>,
    tab: bool,
    discover: Option<bool>,
) -> Result<()> {
    let tab_of = tab.then(|| window.label().to_string());
    create(&app, WindowOpts { folder, file, anchor, tab_of, discover: discover.unwrap_or(false), ..Default::default() })?;
    Ok(())
}

#[tauri::command]
pub fn set_window_empty(app: AppHandle, window: WebviewWindow, empty: bool) {
    app.state::<EmptyWindows>().set(window.label(), empty);
}
