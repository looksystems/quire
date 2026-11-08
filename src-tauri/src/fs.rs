//! Reading the file system: folders, notes, where a folder sits (bundle, vault,
//! repository), and when files changed.

use std::cmp::Ordering;
use std::path::Path;

use ignore::WalkBuilder;
use serde::Serialize;

use crate::error::Result;

const MARKDOWN_EXTS: &[&str] = &["md", "markdown", "mdown", "mkd", "mkdn", "mdx", "mdwn"];
const MAX_INDEX: usize = 50_000;

pub fn is_markdown(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).map(|e| MARKDOWN_EXTS.contains(&e.to_ascii_lowercase().as_str())).unwrap_or(false)
}

/// The real path (symlinks resolved), or the path as given if it doesn't exist.
pub fn canonical(p: &str) -> String {
    std::fs::canonicalize(p).map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| p.to_string())
}

#[tauri::command]
pub fn resolve_path(path: String) -> String {
    canonical(&path)
}

#[tauri::command]
pub fn path_kind(path: String) -> &'static str {
    let p = Path::new(&path);
    if p.is_dir() {
        "dir"
    } else if p.is_file() {
        "file"
    } else {
        "missing"
    }
}

/// Last-modified time of a file, in ms since the epoch.
#[tauri::command]
pub fn file_modified(path: String) -> Option<u64> {
    let t = std::fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(std::time::UNIX_EPOCH).ok()?.as_millis() as u64)
}

/// Last-modified times of many files at once (ms since the epoch; None if missing).
#[tauri::command]
pub fn files_modified(paths: Vec<String>) -> Vec<Option<u64>> {
    paths.into_iter().map(file_modified).collect()
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    is_dir: bool,
}

fn walker(root: &str, show_hidden: bool) -> WalkBuilder {
    let mut b = WalkBuilder::new(root);
    b.hidden(!show_hidden).git_ignore(true).git_global(true).git_exclude(true).require_git(false).follow_links(false);
    b
}

/// Natural, case-insensitive ordering so "Note 2" sorts before "Note 10".
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let (mut a, mut b) = (a.chars().peekable(), b.chars().peekable());
    loop {
        match (a.peek(), b.peek()) {
            (None, None) => return Ordering::Equal,
            (None, _) => return Ordering::Less,
            (_, None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let mut na = String::new();
                while let Some(c) = a.peek().filter(|c| c.is_ascii_digit()) {
                    na.push(*c);
                    a.next();
                }
                let mut nb = String::new();
                while let Some(c) = b.peek().filter(|c| c.is_ascii_digit()) {
                    nb.push(*c);
                    b.next();
                }
                let (ta, tb) = (na.trim_start_matches('0'), nb.trim_start_matches('0'));
                let ord = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if ord != Ordering::Equal {
                    return ord;
                }
            }
            (Some(x), Some(y)) => {
                let ord = x.to_lowercase().cmp(y.to_lowercase());
                if ord != Ordering::Equal {
                    return ord;
                }
                a.next();
                b.next();
            }
        }
    }
}

/// One level of a directory: sub-directories and markdown files.
#[tauri::command]
pub fn list_dir(path: String, show_hidden: bool) -> Result<Vec<Entry>> {
    let mut out: Vec<Entry> = walker(&path, show_hidden)
        .max_depth(Some(1))
        .build()
        .filter_map(Result::ok)
        .filter(|e| e.depth() == 1)
        .filter_map(|e| {
            let p = e.path();
            let is_dir = p.is_dir();
            if !is_dir && !is_markdown(p) {
                return None;
            }
            Some(Entry { name: e.file_name().to_string_lossy().into_owned(), path: p.to_string_lossy().into_owned(), is_dir })
        })
        .collect();
    out.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| natural_cmp(&a.name, &b.name)));
    Ok(out)
}

#[derive(Serialize)]
pub struct FileIndex {
    files: Vec<String>,
    truncated: bool,
}

/// Every non-ignored file under `root` (markdown, images, attachments).
/// Used for wikilink resolution, quick open and pruning empty folders.
#[tauri::command]
pub async fn list_files(root: String, show_hidden: bool) -> Result<FileIndex> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut files = Vec::new();
        let mut truncated = false;
        for e in walker(&root, show_hidden).build().filter_map(Result::ok) {
            if e.file_type().map(|t| t.is_file()).unwrap_or(false) {
                if files.len() >= MAX_INDEX {
                    truncated = true;
                    break;
                }
                files.push(e.path().to_string_lossy().into_owned());
            }
        }
        FileIndex { files, truncated }
    })
    .await
    .map_err(Into::into)
}

#[tauri::command]
pub async fn read_text(path: String) -> Result<String> {
    let bytes = tokio_read(&path).await?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

async fn tokio_read(path: &str) -> Result<Vec<u8>> {
    let path = path.to_string();
    tauri::async_runtime::spawn_blocking(move || std::fs::read(&path).map_err(|e| format!("{path}: {e}").into())).await?
}

#[derive(Serialize, Debug, PartialEq)]
pub struct ProjectRoots {
    /// The OKF bundle around `path`: the nearest folder whose index.md declares
    /// `okf_version`, else the top of the run of folders with an index.md.
    okf: Option<String>,
    /// The nearest folder holding a `.git` (a repository or a worktree).
    git: Option<String>,
    /// The nearest Obsidian vault (a folder holding `.obsidian/`).
    vault: Option<String>,
}

fn declares_okf(index: &Path) -> bool {
    let Ok(text) = std::fs::read_to_string(index) else { return false };
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return false;
    }
    lines.take_while(|l| !matches!(l.trim_end(), "---" | "...")).any(|l| l.strip_prefix("okf_version").is_some_and(|r| r.trim_start().starts_with(':')))
}

/// Folders above `path` (a folder, or a file's folder) that could be opened instead:
/// the bundle or repository it belongs to. Never climbs to the home folder or above it.
pub fn project_roots_of(path: &Path, home: Option<&Path>) -> ProjectRoots {
    let start = if path.is_dir() { path } else { path.parent().unwrap_or(path) };
    let stop = |d: &Path| d.parent().is_none() || home.is_some_and(|h| h.starts_with(d));
    let mut git = None;
    for d in start.ancestors() {
        if stop(d) {
            break;
        }
        if d.join(".git").exists() {
            git = Some(d.to_path_buf());
            break;
        }
    }
    // A bundle doesn't reach above its repository.
    let ceiling = |d: &Path| stop(d) || git.as_deref().is_some_and(|g| !d.starts_with(g));
    let mut okf = None;
    let mut run_top = None;
    let mut in_run = true;
    for d in start.ancestors() {
        if ceiling(d) {
            break;
        }
        let index = d.join("index.md");
        let has = index.is_file();
        if has && declares_okf(&index) {
            okf = Some(d.to_path_buf());
            break;
        }
        if in_run && has {
            run_top = Some(d.to_path_buf());
        } else {
            in_run = false;
        }
    }
    let okf = okf.or(run_top.filter(|t| t != start));
    let vault = start.ancestors().take_while(|d| !stop(d)).find(|d| d.join(".obsidian").is_dir()).map(Path::to_path_buf);
    let s = |p: std::path::PathBuf| p.to_string_lossy().into_owned();
    ProjectRoots { okf: okf.map(s), git: git.map(s), vault: vault.map(s) }
}

#[tauri::command]
pub fn project_roots(path: String) -> ProjectRoots {
    let home = std::env::var_os("HOME").map(std::path::PathBuf::from);
    project_roots_of(Path::new(&path), home.as_deref())
}

#[cfg(test)]
mod roots_tests {
    use super::*;
    use std::fs;

    fn tmp() -> std::path::PathBuf {
        let d = std::env::temp_dir().join(format!("quire-roots-{}-{}", std::process::id(), rand_suffix()));
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }
    fn rand_suffix() -> usize {
        // Tests run in parallel: the clock alone can repeat.
        static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
        N.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
    }
    fn s(p: &Path) -> Option<String> {
        Some(p.to_string_lossy().into_owned())
    }

    #[test]
    fn finds_declared_bundle_and_repo() {
        let t = tmp();
        let repo = t.join("repo");
        let bundle = repo.join("docs/kb");
        fs::create_dir_all(bundle.join("metrics")).unwrap();
        fs::create_dir_all(repo.join(".git")).unwrap();
        fs::write(bundle.join("index.md"), "---\nokf_version: 0.2\n---\n# KB\n").unwrap();
        fs::write(bundle.join("metrics/churn.md"), "x").unwrap();
        let r = project_roots_of(&bundle.join("metrics/churn.md"), None);
        assert_eq!(r, ProjectRoots { okf: s(&bundle), git: s(&repo), vault: None });
        // Opening the bundle itself: it is the bundle.
        assert_eq!(project_roots_of(&bundle, None).okf, s(&bundle));
        fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn undeclared_bundle_is_the_run_of_index_files() {
        let t = tmp();
        let top = t.join("kb");
        fs::create_dir_all(top.join("a/b")).unwrap();
        fs::write(top.join("index.md"), "# KB").unwrap();
        fs::write(top.join("a/index.md"), "# A").unwrap();
        fs::write(top.join("a/b/index.md"), "# B").unwrap();
        assert_eq!(project_roots_of(&top.join("a/b"), None).okf, s(&top));
        // A lone index.md in the folder itself isn't a bundle above it.
        fs::create_dir_all(t.join("solo")).unwrap();
        fs::write(t.join("solo/index.md"), "# Solo").unwrap();
        assert_eq!(project_roots_of(&t.join("solo"), None).okf, None);
        fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn finds_obsidian_vault() {
        let t = tmp();
        fs::create_dir_all(t.join("vault/.obsidian")).unwrap();
        fs::create_dir_all(t.join("vault/daily/2026")).unwrap();
        let r = project_roots_of(&t.join("vault/daily/2026"), None);
        assert_eq!(r.vault, s(&t.join("vault")));
        // A file named .obsidian isn't a vault.
        fs::create_dir_all(t.join("other/sub")).unwrap();
        fs::write(t.join("other/.obsidian"), "").unwrap();
        assert_eq!(project_roots_of(&t.join("other/sub"), None).vault, None);
        fs::remove_dir_all(&t).unwrap();
    }

    #[test]
    fn stops_at_repo_and_home() {
        let t = tmp();
        // A declared index.md above the repository doesn't count.
        fs::write(t.join("index.md"), "---\nokf_version: 0.2\n---\n").unwrap();
        fs::create_dir_all(t.join("repo/.git")).unwrap();
        fs::create_dir_all(t.join("repo/notes")).unwrap();
        let r = project_roots_of(&t.join("repo/notes"), None);
        assert_eq!(r, ProjectRoots { okf: None, git: s(&t.join("repo")), vault: None });
        // Nothing at or above home.
        let r = project_roots_of(&t.join("repo/notes"), Some(&t.join("repo")));
        assert_eq!(r, ProjectRoots { okf: None, git: None, vault: None });
        fs::remove_dir_all(&t).unwrap();
    }
}
