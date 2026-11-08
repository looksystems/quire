//! Quire's native side: windows, menus, the file system and other apps, for the
//! Svelte interface. Each module owns one concern; the commands the interface can call
//! are registered below (and declared for it in `src/lib/ipc.ts`).

mod appearance;
mod default_app;
mod embed_host;
mod error;
mod external;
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
mod windows;

use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{Manager, RunEvent, WindowEvent};

use crate::windows::{EmptyWindows, new_window, open_paths};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(EmptyWindows::default())
        .manage(watch::Watchers::default())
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
            windows::open_window,
            windows::set_window_empty,
            fs::resolve_path,
            fs::path_kind,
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
            external::open_local,
            embed_host::embed_port,
            fs::file_modified,
            fs::files_modified,
            menu::menu_action,
            external::quick_look_file,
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
            let args: Vec<PathBuf> = std::env::args().skip(1).filter(|a| !a.starts_with('-')).map(PathBuf::from).filter(|p| p.exists()).collect();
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
                        let _ = new_window(&handle);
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
                let _ = new_window(app);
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
            app.state::<EmptyWindows>().forget(&label);
            app.state::<watch::Watchers>().stop(&label);
        }
        // Like other document apps on macOS, keep running with no windows open.
        RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
        RunEvent::ExitRequested { .. } => session::quitting(app),
        _ => {}
    });
}
