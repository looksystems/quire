//! Other apps: opening a file in its default app, and the system Quick Look panel.

use std::path::Path;

use tauri::AppHandle;

use crate::error::Result;

fn exists(path: &str) -> Result<()> {
    if Path::new(path).exists() { Ok(()) } else { Err(format!("“{path}” doesn’t exist").into()) }
}

/// Open a local (non-Markdown) file with its default app. Done here rather than via the
/// opener plugin's `open_path` so arbitrary paths (dot-folders included) work without a
/// blanket file system scope.
#[tauri::command]
pub fn open_local(app: AppHandle, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    exists(&path)?;
    app.opener().open_path(path, None::<&str>)?;
    Ok(())
}

/// Preview a local file with the system Quick Look panel.
#[tauri::command]
pub fn quick_look_file(path: String) -> Result<()> {
    exists(&path)?;
    std::process::Command::new("/usr/bin/qlmanage").arg("-p").arg(&path).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null()).spawn()?;
    Ok(())
}
