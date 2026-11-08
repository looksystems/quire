mod appearance;
mod default_app;
mod embed_host;
mod error;
mod fileops;
mod fs;
mod menu;
mod notes;
mod preview;
mod print;
mod recent;
mod search;
mod session;
mod settings;
mod unsaved;
mod updates;
mod watch;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use crate::error::Result;

/// Native macOS tab group shared by every document window.
const TAB_GROUP: &str = "quire-documents";

const SAFARI_UA: &str =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15";

static WINDOW_COUNTER: AtomicUsize = AtomicUsize::new(0);

#[derive(Default)]
pub struct AppState {
    /// Windows currently showing nothing (welcome screen). Files opened from
    /// Finder reuse one of these instead of spawning another window.
    empty_windows: Mutex<HashMap<String, bool>>,
    watchers: Mutex<HashMap<String, watch::WindowWatcher>>,
}

#[derive(Serialize, Clone)]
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
    /// Opened from outside the app: offer the bundle or repository it's in instead.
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

fn canonical(p: &str) -> String {
    std::fs::canonicalize(p)
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|_| p.to_string())
}

pub fn create_window(
    app: &AppHandle,
    folder: Option<String>,
    file: Option<String>,
    tab_of: Option<String>,
) -> tauri::Result<WebviewWindow> {
    create_window_at(app, folder, file, None, tab_of)
}

pub fn create_window_at(
    app: &AppHandle,
    folder: Option<String>,
    file: Option<String>,
    anchor: Option<String>,
    tab_of: Option<String>,
) -> tauri::Result<WebviewWindow> {
    create_window_with(app, WindowOpts { folder, file, anchor, tab_of, ..Default::default() })
}

pub fn create_window_with(app: &AppHandle, opts: WindowOpts) -> tauri::Result<WebviewWindow> {
    let WindowOpts { folder, file, anchor, tab_of, session, frame, hide_sidebar, discover } = opts;
    let n = WINDOW_COUNTER.fetch_add(1, Ordering::SeqCst);
    let label = format!("doc-{n}");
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
    let script = format!(
        "window.__QUIRE_INIT__ = {};",
        serde_json::to_string(&init).unwrap_or_else(|_| "{}".into())
    );

    let mut builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App("index.html".into()))
        .title("Quire")
        .inner_size(1120.0, 800.0)
        .min_inner_size(520.0, 360.0)
        // WKWebView's default UA lacks the Safari token, and some embedded players
        // (Vimeo) then refuse with "unsupported browser". It *is* Safari's engine.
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
        if let Some(prev) = focused_window(app) {
            if let Ok(pos) = prev.outer_position() {
                let scale = prev.scale_factor().unwrap_or(1.0);
                let p = pos.to_logical::<f64>(scale);
                builder = builder.position(p.x + 28.0, p.y + 28.0);
            }
        } else {
            builder = builder.center();
        }
    }

    let window = builder.build()?;
    app.state::<AppState>()
        .empty_windows
        .lock()
        .unwrap()
        .insert(label.clone(), !restoring && init.file.is_none() && init.folder.is_none());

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
    app.webview_windows()
        .into_values()
        .find(|w| w.is_focused().unwrap_or(false))
}

/// Open paths handed to us by Finder / `open` / the command line.
pub(crate) fn open_paths(app: &AppHandle, paths: Vec<PathBuf>) {
    for path in paths {
        let path_str = path.to_string_lossy().into_owned();
        let opened_file = !path.is_dir();
        let (folder, file) = if path.is_dir() {
            (Some(path_str), None)
        } else {
            let parent = path.parent().map(|p| p.to_string_lossy().into_owned());
            (parent, Some(path_str))
        };

        // Reuse an empty window if there is one.
        let empty = {
            let state = app.state::<AppState>();
            let map = state.empty_windows.lock().unwrap();
            map.iter().find(|(_, e)| **e).map(|(l, _)| l.clone())
        };
        if let Some(label) = empty {
            if let Some(w) = app.get_webview_window(&label) {
                app.state::<AppState>().empty_windows.lock().unwrap().insert(label.clone(), false);
                let _ = app.emit_to(
                    &label,
                    "open-path",
                    InitState {
                        folder: folder.as_deref().map(canonical),
                        file: file.as_deref().map(canonical),
                        appearance: None,
                        anchor: None,
                        session: None,
                        hide_sidebar: opened_file,
                        discover: true,
                    },
                );
                let _ = w.set_focus();
                continue;
            }
        }

        let tab_of = focused_window(app)
            .or_else(|| app.webview_windows().into_values().next())
            .map(|w| w.label().to_string());
        let _ = create_window_with(app, WindowOpts { folder, file, tab_of, hide_sidebar: opened_file, discover: true, ..Default::default() });
    }
}

#[tauri::command]
async fn open_window(
    app: AppHandle,
    window: WebviewWindow,
    folder: Option<String>,
    file: Option<String>,
    anchor: Option<String>,
    tab: bool,
    discover: Option<bool>,
) -> Result<()> {
    let tab_of = tab.then(|| window.label().to_string());
    let discover = discover.unwrap_or(false);
    create_window_with(&app, WindowOpts { folder, file, anchor, tab_of, discover, ..Default::default() })
        .map(|_| ())
        .map_err(Into::into)
}

#[tauri::command]
fn set_window_empty(app: AppHandle, window: WebviewWindow, empty: bool) {
    app.state::<AppState>()
        .empty_windows
        .lock()
        .unwrap()
        .insert(window.label().to_string(), empty);
}

#[tauri::command]
fn resolve_path(path: String) -> String {
    canonical(&path)
}

#[tauri::command]
fn path_kind(path: String) -> &'static str {
    let p = Path::new(&path);
    if p.is_dir() {
        "dir"
    } else if p.is_file() {
        "file"
    } else {
        "missing"
    }
}

/// Last-modified times of many files at once (ms since the epoch; None if missing).
#[tauri::command]
fn files_modified(paths: Vec<String>) -> Vec<Option<u64>> {
    paths.into_iter().map(file_modified).collect()
}

/// Last-modified time of a file, in ms since the epoch.
#[tauri::command]
fn file_modified(path: String) -> Option<u64> {
    let t = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// Preview a local file with the system Quick Look panel.
#[tauri::command]
fn quick_look_file(path: String) -> Result<()> {
    if !Path::new(&path).exists() {
        return Err(format!("“{path}” doesn’t exist").into());
    }
    std::process::Command::new("/usr/bin/qlmanage")
        .arg("-p")
        .arg(&path)
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(Into::into)
}

/// Run a menu command from the frontend (command palette).
#[tauri::command]
fn menu_action(app: AppHandle, id: String) {
    menu::handle(&app, &id);
}

/// Open a local (non-Markdown) file with its default app. Done here rather than via
/// the opener plugin's `open_path` so arbitrary paths (including dot-folders) work
/// without a blanket filesystem scope.
#[tauri::command]
fn open_local(app: AppHandle, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    if !Path::new(&path).exists() {
        return Err(format!("“{path}” doesn’t exist").into());
    }
    app.opener().open_path(path, None::<&str>).map_err(Into::into)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(AppState::default())
        .manage(preview::PreviewCache::default())
        .manage(preview::OEmbedCache::default())
        .manage(session::Sessions::default())
        .manage(unsaved::Unsaved::default())
        .setup(|app| {
            embed_host::start();
            app.manage(recent::RecentState(Mutex::new(recent::load(app.handle()))));
            let menu = menu::build(app.handle())?;
            app.set_menu(menu)?;
            #[cfg(target_os = "macos")]
            menu::register_special_menus(app.handle())?;
            appearance::apply(app.handle(), &appearance::load(app.handle()));
            app.on_menu_event(|app, event| menu::handle(app, event.id().as_ref()));
            updates::check_on_launch(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            open_window,
            set_window_empty,
            resolve_path,
            path_kind,
            fs::list_dir,
            fs::list_files,
            fs::read_text,
            fs::project_roots,
            watch::watch_paths,
            appearance::get_appearance,
            appearance::set_appearance,
            recent::get_recent,
            recent::add_recent,
            recent::remove_recent,
            recent::clear_recent,
            open_local,
            embed_host::embed_port,
            file_modified,
            files_modified,
            menu_action,
            quick_look_file,
            default_app::default_app_status,
            default_app::make_default_app,
            updates::check_for_updates,
            updates::app_version,
            fileops::user_name,
            print::print_window,
            print::export_pdf,
            print::write_text_file,
            search::search_files,
            notes::scan_notes,
            session::save_session,
            unsaved::set_unsaved,
            fileops::create_note,
            fileops::create_folder,
            fileops::rename_path,
            fileops::move_path,
            fileops::folder_stats,
            fileops::trash_path,
            fileops::put_back,
            fileops::replace_in_lines,
            fileops::save_attachment,
            fileops::import_attachment,
            settings::get_settings,
            settings::set_setting,
            settings::open_settings,
            preview::fetch_link_preview,
            preview::fetch_oembed,
            preview::get_link_previews_auto,
            preview::set_link_previews_auto,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app, event| match event {
        RunEvent::Ready => {
            let args: Vec<PathBuf> = std::env::args()
                .skip(1)
                .filter(|a| !a.starts_with('-'))
                .map(PathBuf::from)
                .filter(|p| p.exists())
                .collect();
            if !args.is_empty() {
                open_paths(app, args);
                return;
            }
            if session::restore(app) {
                return;
            }
            // Give macOS a moment to deliver any "open file" Apple events
            // before deciding to show an empty window.
            let app = app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(350));
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if handle.webview_windows().is_empty() {
                        let _ = create_window(&handle, None, None, None);
                    }
                });
            });
        }
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        RunEvent::Opened { urls } => {
            let paths = urls.into_iter().filter_map(|u| u.to_file_path().ok()).collect();
            open_paths(app, paths);
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { has_visible_windows, .. } => {
            if !has_visible_windows {
                let _ = create_window(app, None, None, None);
            }
        }
        RunEvent::WindowEvent { label, event: WindowEvent::CloseRequested { api, .. }, .. } => {
            if unsaved::on_close_requested(app, &label) {
                api.prevent_close();
            } else {
                session::forget(app, &label);
            }
        }
        RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } => {
            app.state::<unsaved::Unsaved>().0.lock().unwrap().remove(&label);
            let state = app.state::<AppState>();
            state.empty_windows.lock().unwrap().remove(&label);
            state.watchers.lock().unwrap().remove(&label);
        }
        // Like other document apps on macOS, keep running with no windows open.
        RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
        RunEvent::ExitRequested { .. } => session::quitting(app),
        _ => {}
    });
}
