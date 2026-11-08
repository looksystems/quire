//! Creating, renaming and trashing notes and folders from the sidebar.

use std::path::{Path, PathBuf};

/// `base.ext`, or `base 2.ext`, `base 3.ext`… — the first name not taken in `dir`.
fn unique(dir: &Path, base: &str, ext: &str) -> PathBuf {
    let name = |n: u32| {
        let stem = if n == 1 { base.to_string() } else { format!("{base} {n}") };
        if ext.is_empty() { stem } else { format!("{stem}.{ext}") }
    };
    (1..).map(|n| dir.join(name(n))).find(|p| !p.exists()).unwrap()
}

fn check_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("The name can’t be empty.".into());
    }
    if name.contains('/') || name.contains(':') {
        return Err("Names can’t contain “/” or “:”.".into());
    }
    if name.starts_with('.') {
        return Err("Names starting with “.” are hidden — choose another name.".into());
    }
    Ok(name)
}

/// A new empty note in `dir` ("Untitled.md", "Untitled 2.md", …), returning its path.
#[tauri::command]
pub fn create_note(dir: String, name: Option<String>) -> Result<String, String> {
    let dir = Path::new(&dir);
    let path = match name {
        Some(n) => {
            let n = check_name(&n)?;
            let p = dir.join(if crate::fs::is_markdown(Path::new(n)) { n.to_string() } else { format!("{n}.md") });
            if p.exists() {
                return Err(format!("“{}” already exists.", p.file_name().unwrap().to_string_lossy()));
            }
            p
        }
        None => unique(dir, "Untitled", "md"),
    };
    std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn create_folder(dir: String) -> Result<String, String> {
    let path = unique(Path::new(&dir), "New Folder", "");
    std::fs::create_dir(&path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Rename a file or folder in place, returning the new path (`dry_run`: only work it out).
/// A file keeps its extension unless the new name already ends with it ("v1.2" → "v1.2.md").
#[tauri::command]
pub fn rename_path(path: String, name: String, dry_run: Option<bool>) -> Result<String, String> {
    let from = Path::new(&path);
    let name = check_name(&name)?;
    let parent = from.parent().ok_or("Can’t rename this item.")?;
    let mut file = name.to_string();
    if from.is_file() {
        if let Some(ext) = from.extension().map(|e| e.to_string_lossy().to_lowercase()) {
            let new_ext = Path::new(name).extension().map(|e| e.to_string_lossy().to_lowercase());
            let both_md = crate::fs::is_markdown(from) && crate::fs::is_markdown(Path::new(name));
            if new_ext.as_deref() != Some(ext.as_str()) && !both_md {
                file = format!("{name}.{}", from.extension().unwrap().to_string_lossy());
            }
        }
    }
    let to = parent.join(&file);
    if to == from {
        return Ok(path);
    }
    // Only a change of case (same file on a case-insensitive disk) may "overwrite" itself.
    let same_file = to.exists()
        && std::fs::canonicalize(&to).ok() == std::fs::canonicalize(from).ok()
        && to.to_string_lossy().to_lowercase() == from.to_string_lossy().to_lowercase();
    if to.exists() && !same_file {
        return Err(format!("“{file}” already exists."));
    }
    if dry_run == Some(true) {
        return Ok(to.to_string_lossy().into_owned());
    }
    std::fs::rename(from, &to).map_err(|e| e.to_string())?;
    Ok(to.to_string_lossy().into_owned())
}

/// Move a file or folder into another folder, keeping its name. Returns the new path.
#[tauri::command]
pub fn move_path(path: String, dir: String) -> Result<String, String> {
    let from = Path::new(&path);
    let dir = Path::new(&dir);
    let name = from.file_name().ok_or("Can’t move this item.")?;
    if !dir.is_dir() {
        return Err(format!("“{}” isn’t a folder.", dir.display()));
    }
    if dir.starts_with(from) {
        return Err("A folder can’t be moved into itself.".into());
    }
    let to = dir.join(name);
    if to == from {
        return Ok(path);
    }
    if to.exists() {
        return Err(format!("“{}” already exists in “{}”.", name.to_string_lossy(), dir.file_name().unwrap_or_default().to_string_lossy()));
    }
    std::fs::rename(from, &to).map_err(|e| {
        if e.raw_os_error() == Some(18) { "Can’t move between disks — use Finder for that.".to_string() } else { e.to_string() }
    })?;
    Ok(to.to_string_lossy().into_owned())
}

/// What's inside a folder, counted on disk (not just what the sidebar shows).
#[derive(serde::Serialize, Default, Debug, PartialEq)]
pub struct FolderStats {
    /// Every file, at any depth, hidden ones included.
    files: u64,
    /// Of those, the hidden ones (name starts with ".", or inside a hidden folder).
    hidden: u64,
}

/// Count a folder's files. Finder's `.DS_Store` bookkeeping isn't counted; symlinks are
/// counted, not followed.
#[tauri::command]
pub fn folder_stats(path: String) -> FolderStats {
    fn walk(dir: &Path, hidden: bool, out: &mut FolderStats) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for e in entries.flatten() {
            let name = e.file_name();
            let name = name.to_string_lossy();
            if name == ".DS_Store" {
                continue;
            }
            let h = hidden || name.starts_with('.');
            match e.file_type() {
                Ok(t) if t.is_dir() => walk(&e.path(), h, out),
                Ok(_) => {
                    out.files += 1;
                    out.hidden += h as u64;
                }
                Err(_) => {}
            }
        }
    }
    let mut out = FolderStats::default();
    walk(Path::new(&path), false, &mut out);
    out
}

/// The macOS account name (a default for the OKF `human:<id>` actor).
#[tauri::command]
pub fn user_name() -> String {
    std::env::var("USER").unwrap_or_default()
}

/// A file name safe to create: no path separators, not hidden; split into stem and extension.
fn file_parts(name: &str) -> (String, String) {
    let clean: String = name.trim().chars().map(|c| if c == '/' || c == ':' { '-' } else { c }).collect();
    let clean = clean.trim_start_matches('.');
    let p = Path::new(clean);
    let stem = p.file_stem().map(|s| s.to_string_lossy().into_owned()).filter(|s| !s.is_empty()).unwrap_or_else(|| "Attachment".into());
    let ext = p.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    (stem, ext)
}

/// Save pasted data (base64) as a new file in `dir`, returning its path.
#[tauri::command]
pub fn save_attachment(dir: String, name: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.as_bytes()).map_err(|e| e.to_string())?;
    let (stem, ext) = file_parts(&name);
    let path = unique(Path::new(&dir), &stem, &ext);
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Copy a dropped file into `dir` (keeping its name, made unique), returning the copy's path.
#[tauri::command]
pub fn import_attachment(src: String, dir: String) -> Result<String, String> {
    let from = Path::new(&src);
    if !from.is_file() {
        return Err(format!("“{src}” isn’t a file."));
    }
    let (stem, ext) = file_parts(&from.file_name().unwrap_or_default().to_string_lossy());
    let path = unique(Path::new(&dir), &stem, &ext);
    std::fs::copy(from, &path).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

/// Move to the Trash (recoverable from Finder). Returns where it went in the Trash, if known.
#[tauri::command]
pub fn trash_path(path: String) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::rc::Retained;
        use objc2_foundation::{NSFileManager, NSString, NSURL};
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path));
        let fm = NSFileManager::defaultManager();
        let mut out: Option<Retained<NSURL>> = None;
        fm.trashItemAtURL_resultingItemURL_error(&url, Some(&mut out)).map_err(|e| e.localizedDescription().to_string())?;
        Ok(out.and_then(|u| u.path()).map(|p| p.to_string()))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let p = Path::new(&path);
        if p.is_dir() { std::fs::remove_dir_all(p) } else { std::fs::remove_file(p) }.map_err(|e| e.to_string())?;
        Ok(None)
    }
}

/// Undo a trash: move `from` (in the Trash) back to `to`, if nothing has taken its place.
#[tauri::command]
pub fn put_back(from: String, to: String) -> Result<(), String> {
    let (src, dest) = (Path::new(&from), Path::new(&to));
    if !src.exists() {
        return Err("It’s no longer in the Trash.".into());
    }
    if dest.exists() {
        return Err(format!("“{}” already exists.", dest.file_name().unwrap_or_default().to_string_lossy()));
    }
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    std::fs::rename(src, dest).map_err(|e| e.to_string())
}

/// Replace a link's markup on one line of a note.
#[derive(serde::Deserialize)]
pub struct LineEdit {
    path: String,
    /// 1-based.
    line: usize,
    old: String,
    new: String,
}

/// Apply link edits (renaming a note). Returns the notes that changed.
#[tauri::command]
pub fn replace_in_lines(edits: Vec<LineEdit>) -> Result<Vec<String>, String> {
    let mut by_file: std::collections::BTreeMap<String, Vec<LineEdit>> = Default::default();
    for e in edits {
        by_file.entry(e.path.clone()).or_default().push(e);
    }
    let mut changed = Vec::new();
    for (path, edits) in by_file {
        let text = std::fs::read_to_string(&path).map_err(|e| format!("{path}: {e}"))?;
        let mut lines: Vec<String> = text.split('\n').map(str::to_string).collect();
        let mut dirty = false;
        for e in &edits {
            if let Some(l) = lines.get_mut(e.line.wrapping_sub(1)) {
                if !e.old.is_empty() && l.contains(&e.old) {
                    *l = l.replace(&e.old, &e.new);
                    dirty = true;
                }
            }
        }
        if dirty {
            std::fs::write(&path, lines.join("\n")).map_err(|e| format!("{path}: {e}"))?;
            changed.push(path);
        }
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn create_rename_unique() {
        let dir = std::env::temp_dir().join(format!("quire-fileops-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_string_lossy().to_string();
        let a = create_note(d.clone(), None).unwrap();
        let b = create_note(d.clone(), None).unwrap();
        assert!(a.ends_with("/Untitled.md") && b.ends_with("/Untitled 2.md"));
        let r = rename_path(b.clone(), "Ideas".into(), None).unwrap();
        assert!(r.ends_with("/Ideas.md"));
        assert!(rename_path(r.clone(), "Untitled".into(), None).is_err());
        assert!(rename_path(r.clone(), "a/b".into(), None).is_err());
        let dot = rename_path(r.clone(), "v1.2".into(), Some(true)).unwrap();
        assert!(dot.ends_with("/v1.2.md") && std::path::Path::new(&r).exists(), "dry run doesn't rename");
        assert!(rename_path(r.clone(), "Notes.markdown".into(), Some(true)).unwrap().ends_with("/Notes.markdown"));
        let case = rename_path(r, "ideas".into(), None).unwrap();
        assert!(case.ends_with("/ideas.md"));
        assert!(create_note(d.clone(), Some("ideas".into())).is_err());
        let f = create_folder(d.clone()).unwrap();
        assert!(f.ends_with("/New Folder"));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn replaces_links_on_lines() {
        let dir = std::env::temp_dir().join(format!("quire-relink-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("a.md");
        std::fs::write(&p, "x [[Old]]\r\ny [[Old]] and [[Old]]\nz [[Old]]").unwrap();
        let path = p.to_string_lossy().to_string();
        let e = |line| LineEdit { path: path.clone(), line, old: "[[Old]]".into(), new: "[[New]]".into() };
        let changed = replace_in_lines(vec![e(2), e(3)]).unwrap();
        assert_eq!(changed.len(), 1);
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "x [[Old]]\r\ny [[New]] and [[New]]\nz [[New]]");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn attachments_get_unique_names() {
        let dir = std::env::temp_dir().join(format!("quire-attach-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_string_lossy().to_string();
        let a = save_attachment(d.clone(), "shot.png".into(), "aGk=".into()).unwrap();
        let b = save_attachment(d.clone(), "shot.png".into(), "aGk=".into()).unwrap();
        assert!(a.ends_with("/shot.png") && b.ends_with("/shot 2.png"));
        assert_eq!(std::fs::read(&a).unwrap(), b"hi");
        let c = import_attachment(a.clone(), d.clone()).unwrap();
        assert!(c.ends_with("/shot 3.png"));
        let h = save_attachment(d.clone(), "../.x/y:z.gif".into(), "aGk=".into()).unwrap();
        assert!(h.starts_with(&d) && h.ends_with("y-z.gif"), "{h}");
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn moves_into_folders() {
        let dir = std::env::temp_dir().join(format!("quire-move-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("a/inner")).unwrap();
        std::fs::create_dir_all(dir.join("b")).unwrap();
        std::fs::write(dir.join("n.md"), "x").unwrap();
        std::fs::write(dir.join("b/n.md"), "y").unwrap();
        let p = |s: &str| dir.join(s).to_string_lossy().to_string();
        assert!(move_path(p("n.md"), p("b")).is_err(), "name taken");
        let m = move_path(p("n.md"), p("a")).unwrap();
        assert!(m.ends_with("/a/n.md"));
        assert!(move_path(p("a"), p("a/inner")).is_err(), "into itself");
        let f = move_path(p("a"), p("b")).unwrap();
        assert!(f.ends_with("/b/a") && dir.join("b/a/n.md").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn counts_hidden_files() {
        let dir = std::env::temp_dir().join(format!("quire-stats-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".git/objects")).unwrap();
        std::fs::create_dir_all(dir.join("empty")).unwrap();
        std::fs::write(dir.join(".DS_Store"), "").unwrap();
        std::fs::write(dir.join(".env"), "").unwrap();
        std::fs::write(dir.join(".git/objects/x"), "").unwrap();
        std::fs::write(dir.join("a.md"), "").unwrap();
        let d = |p: &str| dir.join(p).to_string_lossy().to_string();
        assert_eq!(folder_stats(d("")), FolderStats { files: 3, hidden: 2 });
        assert_eq!(folder_stats(d("empty")), FolderStats { files: 0, hidden: 0 });
        std::fs::remove_dir_all(dir).unwrap();
    }
}
