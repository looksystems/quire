use tauri::menu::{Menu, MenuItemBuilder, SubmenuBuilder};

use crate::{appearance, preview, recent};
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::windows::{focused_window, front_window, new_window};

fn item(app: &AppHandle, id: &str, text: &str, accel: Option<&str>) -> tauri::Result<tauri::menu::MenuItem<Wry>> {
    let mut b = MenuItemBuilder::with_id(id, text);
    if let Some(a) = accel {
        b = b.accelerator(a);
    }
    b.build(app)
}

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let app_menu = SubmenuBuilder::new(app, "Quire")
        .about(None)
        .item(&item(app, "check_updates", "Check for Updates…", None)?)
        .separator()
        .item(&item(app, "settings", "Settings…", Some("CmdOrCtrl+,"))?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        // Our own Quit (not the predefined one) so the session is saved first.
        .item(&item(app, "quit", "Quit Quire", Some("CmdOrCtrl+Q"))?)
        .build()?;

    let open_recent = SubmenuBuilder::with_id(app, recent::MENU_ID, "Open Recent").build()?;
    recent::fill(app, &open_recent, &app.state::<recent::RecentState>().0.lock().unwrap())?;

    // Open Knowledge Format (OKF) concepts: front matter and bundle housekeeping.
    let concept = SubmenuBuilder::new(app, "Concept")
        .item(&item(app, "new_concept", "New Concept…", None)?)
        .separator()
        .item(&item(app, "okf_verify", "Mark Verified", None)?)
        .item(&item(app, "okf_stable", "Mark Stable", None)?)
        .item(&item(app, "okf_draft", "Mark Draft", None)?)
        .item(&item(app, "okf_deprecated", "Mark Deprecated", None)?)
        .separator()
        .item(&item(app, "okf_log", "Add Log Entry", None)?)
        .item(&item(app, "okf_index", "Update index.md Files…", None)?)
        .build()?;

    let page_width = SubmenuBuilder::new(app, "Page Width")
        .item(&item(app, "width_narrow", "Narrow", None)?)
        .item(&item(app, "width_medium", "Medium", None)?)
        .item(&item(app, "width_wide", "Wide", None)?)
        .item(&item(app, "width_full", "Full Width", None)?)
        .separator()
        .item(&item(app, "toggle_width", "Toggle Full Width", Some("CmdOrCtrl+Alt+W"))?)
        .build()?;

    let file = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new_tab", "New Tab", Some("CmdOrCtrl+T"))?)
        .item(&item(app, "new_window", "New Window", Some("CmdOrCtrl+N"))?)
        .item(&item(app, "new_note", "New Note", Some("CmdOrCtrl+Alt+N"))?)
        .item(&item(app, "new_folder", "New Folder", None)?)
        .item(&concept)
        .separator()
        .item(&item(app, "open_file", "Open File…", Some("CmdOrCtrl+Shift+O"))?)
        .item(&item(app, "open_folder", "Open Folder…", Some("CmdOrCtrl+Alt+O"))?)
        .item(&open_recent)
        .item(&item(app, "quick_open", "Quick Open…", Some("CmdOrCtrl+O"))?)
        .separator()
        .item(&item(app, "save", "Save", Some("CmdOrCtrl+S"))?)
        .item(&item(app, "rename_note", "Rename…", None)?)
        .item(&item(app, "move_note", "Move To…", None)?)
        .item(&item(app, "trash_note", "Move to Trash", None)?)
        .separator()
        .item(&item(app, "export_pdf", "Export as PDF…", None)?)
        .item(&item(app, "export_html", "Export as HTML…", None)?)
        .item(&item(app, "print", "Print…", Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&item(app, "reveal", "Reveal in Finder", Some("CmdOrCtrl+Alt+R"))?)
        .item(&item(app, "open_external", "Open in Default Editor", Some("CmdOrCtrl+E"))?)
        .separator()
        .item(&item(app, "close", "Close Pane or Tab", Some("CmdOrCtrl+W"))?)
        .item(&item(app, "close_window", "Close Window", Some("CmdOrCtrl+Shift+W"))?)
        .build()?;

    // Undo/Redo go to the page: text fields and the editor undo typing as usual,
    // anywhere else they undo the last rename, move or trash.
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item(app, "undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item(app, "redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut()
        .copy()
        .item(&item(app, "copy_rich", "Copy Note as Rich Text", Some("CmdOrCtrl+Alt+Shift+C"))?)
        .item(&item(app, "copy_markdown", "Copy Note as Markdown", None)?)
        .item(&item(app, "copy_context_note", "Copy Note and Linked Notes as Context", None)?)
        .item(&item(app, "copy_context_related", "Copy Note and Related Notes as Context", None)?)
        .item(&item(app, "copy_context_bundle", "Copy Bundle as Context", None)?)
        .paste()
        .select_all()
        .separator()
        .item(&item(app, "find", "Find…", Some("CmdOrCtrl+F"))?)
        .item(&item(app, "find_next", "Find Next", Some("CmdOrCtrl+G"))?)
        .item(&item(app, "find_prev", "Find Previous", Some("CmdOrCtrl+Shift+G"))?)
        .separator()
        .item(&item(app, "find_in_files", "Find in Files…", Some("CmdOrCtrl+Shift+F"))?)
        .build()?;

    let current = appearance::load(app);
    let appearance_menu = SubmenuBuilder::new(app, "Appearance")
        .item(&appearance::check_item(app, "system", "Use System Setting", &current)?)
        .separator()
        .item(&appearance::check_item(app, "light", "Light", &current)?)
        .item(&appearance::check_item(app, "dark", "Dark", &current)?)
        .separator()
        .item(&item(app, "appearance_toggle", "Toggle Light/Dark", Some("CmdOrCtrl+Shift+D"))?)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "command_palette", "Command Palette…", Some("CmdOrCtrl+Shift+P"))?)
        .separator()
        .item(&appearance_menu)
        .separator()
        .item(&item(app, "split_right", "Split Right", Some("CmdOrCtrl+D"))?)
        .item(&item(app, "split_down", "Split Down", Some("CmdOrCtrl+Alt+D"))?)
        .separator()
        .item(&item(app, "toggle_sidebar", "Toggle Sidebar", Some("CmdOrCtrl+\\"))?)
        .item(&item(app, "show_files", "Show Files", Some("CmdOrCtrl+Shift+E"))?)
        .item(&item(app, "show_outline", "Show Outline", Some("CmdOrCtrl+Shift+L"))?)
        .item(&item(app, "show_problems", "Show Problems", Some("CmdOrCtrl+Shift+M"))?)
        .separator()
        .item(&item(app, "zoom_reset", "Actual Size", Some("CmdOrCtrl+0"))?)
        .item(&item(app, "zoom_in", "Zoom In", Some("CmdOrCtrl+="))?)
        .item(&item(app, "zoom_out", "Zoom Out", Some("CmdOrCtrl+-"))?)
        .separator()
        .item(&item(app, "toggle_source", "Edit Markdown", Some("CmdOrCtrl+Alt+U"))?)
        .item(&item(app, "toggle_graph", "Graph View", Some("CmdOrCtrl+Alt+G"))?)
        .item(&page_width)
        .item(&preview::check_item(app)?)
        .item(&item(app, "toggle_hidden", "Show Hidden Files", Some("CmdOrCtrl+Shift+."))?)
        .item(&item(app, "reload", "Reload", Some("CmdOrCtrl+R"))?)
        .separator()
        .item(&item(app, "tab_bar", "Show Tab Bar", Some("CmdOrCtrl+Shift+T"))?)
        .item(&item(app, "tab_overview", "Show All Tabs", Some("CmdOrCtrl+Shift+\\"))?)
        .separator()
        .fullscreen()
        .build()?;

    let go = SubmenuBuilder::new(app, "Go")
        .item(&item(app, "back", "Back", Some("CmdOrCtrl+["))?)
        .item(&item(app, "forward", "Forward", Some("CmdOrCtrl+]"))?)
        .build()?;

    // Registering this as the NSApp windows menu makes macOS add the native
    // tab items (Show Tab Bar, Merge All Windows, Move Tab to New Window…).
    let window = SubmenuBuilder::with_id(app, "window_menu", "Window")
        .minimize()
        .maximize()
        .separator()
        .item(&item(app, "tab_prev", "Show Previous Tab", Some("CmdOrCtrl+Shift+["))?)
        .item(&item(app, "tab_next", "Show Next Tab", Some("CmdOrCtrl+Shift+]"))?)
        .item(&item(app, "tab_detach", "Move Tab to New Window", None)?)
        .item(&item(app, "tab_merge", "Merge All Windows", None)?)
        .separator()
        .item(&item(app, "focus_prev_pane", "Focus Previous Pane", Some("CmdOrCtrl+Alt+["))?)
        .item(&item(app, "focus_next_pane", "Focus Next Pane", Some("CmdOrCtrl+Alt+]"))?)
        .separator()
        .build()?;

    let help = SubmenuBuilder::with_id(app, "help_menu", "Help").item(&item(app, "user_guide", "Quire User Guide", None)?).build()?;

    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &go, &window, &help])
}

/// Must run after `set_menu`: installing the main menu resets NSApp's
/// windows/help menu registration.
#[cfg(target_os = "macos")]
pub fn register_special_menus(app: &AppHandle) -> tauri::Result<()> {
    if let Some(menu) = app.menu() {
        if let Some(w) = menu.get("window_menu").and_then(|m| m.as_submenu().cloned()) {
            w.set_as_windows_menu_for_nsapp()?;
        }
        if let Some(h) = menu.get("help_menu").and_then(|m| m.as_submenu().cloned()) {
            h.set_as_help_menu_for_nsapp()?;
        }
    }
    Ok(())
}

/// Native NSWindow tab actions on the focused window.
#[cfg(target_os = "macos")]
fn tab_action(app: &AppHandle, id: &str) -> bool {
    use objc2_app_kit::NSWindow;
    if !matches!(id, "tab_prev" | "tab_next" | "tab_detach" | "tab_merge" | "tab_bar" | "tab_overview") {
        return false;
    }
    let Some(ptr) = focused_window(app).and_then(|w| w.ns_window().ok()) else { return true };
    let (ptr, id) = (ptr as usize, id.to_string());
    let _ = app.run_on_main_thread(move || unsafe {
        let w = &*(ptr as *const NSWindow);
        match id.as_str() {
            "tab_prev" => w.selectPreviousTab(None),
            "tab_next" => w.selectNextTab(None),
            "tab_detach" => w.moveTabToNewWindow(None),
            "tab_merge" => w.mergeAllWindows(None),
            "tab_bar" => w.toggleTabBar(None),
            "tab_overview" => w.toggleTabOverview(None),
            _ => {}
        }
    });
    true
}

/// Run a menu command from the page (the command palette).
#[tauri::command]
pub fn menu_action(app: AppHandle, id: String) {
    handle(&app, &id);
}

pub fn handle(app: &AppHandle, id: &str) {
    if let Some(mode) = id.strip_prefix("appearance_") {
        let mode = if mode == "toggle" { toggled(app) } else { mode.to_string() };
        appearance::set(app, &mode);
        return;
    }
    if id == "settings" {
        crate::settings::open_window(app);
        return;
    }
    if id == "check_updates" {
        crate::updates::check(app.clone(), true);
        return;
    }
    if id == "user_guide" {
        open_guide(app);
        return;
    }
    if id == "quit" {
        crate::unsaved::quit(app);
        return;
    }
    if id == preview::MENU_ID {
        preview::toggle(app);
        return;
    }
    if recent::handle_menu(app, id) {
        return;
    }
    #[cfg(target_os = "macos")]
    if tab_action(app, id) {
        return;
    }
    if id == "new_window" {
        let _ = new_window(app);
        return;
    }
    if id == "close_window" {
        if let Some(w) = focused_window(app) {
            let _ = w.close();
        }
        return;
    }
    // ⌘W with nothing focused (e.g. all windows closed) does nothing.
    if id == "close" && focused_window(app).is_none() {
        return;
    }
    match front_window(app) {
        Some(w) => {
            let _ = app.emit_to(w.label(), "menu", id);
        }
        None => {
            let _ = new_window(app);
        }
    }
}

/// Flip to the opposite of what is currently showing (resolving "system").
fn toggled(app: &AppHandle) -> String {
    let showing_dark = match appearance::load(app).as_str() {
        "dark" => true,
        "light" => false,
        _ => front_window(app).and_then(|w| w.theme().ok()).is_some_and(|t| t == tauri::Theme::Dark),
    };
    if showing_dark { "light" } else { "dark" }.to_string()
}

/// Help › Quire User Guide: the guide shipped in the app (docs/guide), in a new window.
fn open_guide(app: &AppHandle) {
    let bundled = app.path().resource_dir().ok().map(|d| d.join("guide"));
    // Running from the source tree (pnpm tauri dev), the resources may not be copied yet.
    let source = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../docs/guide");
    let Some(dir) = bundled.filter(|d| d.join("README.md").is_file()).or_else(|| source.join("README.md").is_file().then_some(source)) else {
        return;
    };
    let dir = dir.canonicalize().unwrap_or(dir);
    let folder = dir.to_string_lossy().into_owned();
    let file = dir.join("README.md").to_string_lossy().into_owned();
    let _ = crate::windows::create(app, crate::windows::WindowOpts { folder: Some(folder), file: Some(file), ..Default::default() });
}
