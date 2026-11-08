//! Find in Files: search every markdown file under the open folder.
//!
//! A newer search cancels an older one still running (each call bumps a
//! generation counter that the loop checks between files).

use std::sync::atomic::{AtomicU64, Ordering};

use regex::RegexBuilder;
use serde::{Deserialize, Serialize};
use crate::error::Result;

static GENERATION: AtomicU64 = AtomicU64::new(0);

const MAX_TOTAL: usize = 5_000;
const MAX_PER_FILE: usize = 200;
const SNIPPET: usize = 220;

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct SearchOpts {
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub regex: bool,
}

#[derive(Serialize)]
pub struct LineMatch {
    /// 1-based line number.
    line: u32,
    /// The line (trimmed to a window around the first match).
    text: String,
    /// Match ranges within `text`, in UTF-16 code units (JS string indices).
    ranges: Vec<(u32, u32)>,
}

#[derive(Serialize)]
pub struct FileMatches {
    path: String,
    matches: Vec<LineMatch>,
    /// All matches in the file, even if `matches` was capped.
    total: u32,
}

#[derive(Serialize)]
pub struct SearchResult {
    files: Vec<FileMatches>,
    total: u32,
    truncated: bool,
    searched: u32,
}

pub(crate) fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Cut a long line down to a window around its first match, on char boundaries.
/// Returns the text plus the byte range of `line` it shows.
pub(crate) fn snippet(line: &str, first: usize) -> (String, usize, usize) {
    if line.len() <= SNIPPET {
        return (line.to_string(), 0, line.len());
    }
    let mut start = first.saturating_sub(SNIPPET / 3);
    while !line.is_char_boundary(start) {
        start -= 1;
    }
    let mut end = (start + SNIPPET).min(line.len());
    while !line.is_char_boundary(end) {
        end -= 1;
    }
    let prefix = if start > 0 { "…" } else { "" };
    let suffix = if end < line.len() { "…" } else { "" };
    (format!("{prefix}{}{suffix}", &line[start..end]), start, end)
}

#[tauri::command]
pub async fn search_files(files: Vec<String>, query: String, opts: SearchOpts) -> Result<Option<SearchResult>> {
    let this_search = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    if query.trim().is_empty() {
        return Ok(Some(SearchResult { files: vec![], total: 0, truncated: false, searched: 0 }));
    }
    let mut pattern = if opts.regex { query.clone() } else { regex::escape(&query) };
    if opts.whole_word {
        pattern = format!(r"\b(?:{pattern})\b");
    }
    let re = RegexBuilder::new(&pattern)
        .case_insensitive(!opts.case_sensitive)
        .size_limit(1 << 20)
        .build()
        .map_err(|e| format!("Invalid pattern: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        let mut total = 0usize;
        let mut truncated = false;
        let mut searched = 0u32;
        for path in files {
            if GENERATION.load(Ordering::SeqCst) != this_search {
                return None; // superseded by a newer search
            }
            let Ok(bytes) = std::fs::read(&path) else { continue };
            searched += 1;
            let text = String::from_utf8_lossy(&bytes);
            let mut matches = Vec::new();
            let mut file_total = 0u32;
            for (i, line) in text.lines().enumerate() {
                let found: Vec<(usize, usize)> = re.find_iter(line).filter(|m| m.end() > m.start()).map(|m| (m.start(), m.end())).collect();
                if found.is_empty() {
                    continue;
                }
                file_total += found.len() as u32;
                if matches.len() >= MAX_PER_FILE || total >= MAX_TOTAL {
                    truncated = true;
                    continue;
                }
                total += found.len();
                let (snip, offset, end) = snippet(line, found[0].0);
                let lead = if offset > 0 { 1 } else { 0 }; // the "…" is one UTF-16 unit
                let ranges = found
                    .iter()
                    .filter(|(s, e)| *s >= offset && *e <= end)
                    .map(|(s, e)| {
                        let a = utf16_len(&line[offset..*s]) + lead;
                        (a, a + utf16_len(&line[*s..*e]))
                    })
                    .collect();
                matches.push(LineMatch { line: i as u32 + 1, text: snip, ranges });
            }
            if !matches.is_empty() {
                out.push(FileMatches { path, matches, total: file_total });
            }
        }
        Some(SearchResult { files: out, total: total as u32, truncated, searched })
    })
    .await
    .map_err(Into::into)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snippet_keeps_short_lines() {
        assert_eq!(snippet("hello", 0), ("hello".into(), 0, 5));
    }

    #[test]
    fn snippet_windows_long_lines() {
        let line = "é".repeat(400) + "needle" + &"x".repeat(400);
        let pos = line.find("needle").unwrap();
        let (s, offset, _) = snippet(&line, pos);
        assert!(s.contains("needle"));
        assert!(s.starts_with('…') && s.ends_with('…'));
        assert!(line.is_char_boundary(offset));
    }
}
