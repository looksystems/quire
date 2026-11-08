//! Links and tags of every note in the folder, for backlinks and the tag browser.
//!
//! Only extraction happens here; resolving a link target to a file is done by the
//! frontend's file index (the same rules as clicking the link).

use std::sync::LazyLock;

use regex::Regex;
use serde::Serialize;

use crate::search::{snippet, utf16_len};
use crate::error::Result;

/// A link or tag occurrence: the (trimmed) line it is on, with its range in UTF-16 units.
#[derive(Serialize, Debug)]
pub struct Mention {
    /// Link target as written (`Note`, `folder/Note.md`) or tag name (`syntax/callouts`).
    pub value: String,
    pub line: u32,
    pub text: String,
    pub start: u32,
    pub end: u32,
}

#[derive(Serialize, Debug)]
pub struct NoteMeta {
    pub path: String,
    pub links: Vec<Mention>,
    pub tags: Vec<Mention>,
    /// Links to the note's own headings (`[[#Heading]]`, `[x](#id)`); `value` is the fragment.
    pub anchors: Vec<Mention>,
    /// The YAML between the `---` lines at the top, if any (parsed by the app).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub front: Option<String>,
}

static WIKILINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!?\[\[([^\]\|#\n]*)(?:#[^\]\|\n]*)?(?:\|[^\]\n]*)?\]\]").unwrap());
static MDLINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"!?\[[^\]\n]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)"#).unwrap());
static SELF_WIKILINK: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"!?\[\[#([^\]\|\n]+)(?:\|[^\]\n]*)?\]\]").unwrap());
static TAG: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:^|[\s(,])#([\p{L}\p{N}_\-/]+)").unwrap());
static FENCE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^ {0,3}(`{3,}|~{3,})").unwrap());
static INLINE_CODE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"`+[^`]*`+").unwrap());
/// Link destinations — `[x](#anchor)` is not a tag.
static LINK_DEST: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\]\([^)\n]*\)").unwrap());

fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn mention(line: &str, n: usize, value: String, start: usize, end: usize) -> Mention {
    let (text, from, to) = snippet(line, start);
    let lead = if from > 0 { 1 } else { 0 };
    let (s, e) = if start >= from && end <= to {
        let a = utf16_len(&line[from..start]) + lead;
        (a, a + utf16_len(&line[start..end]))
    } else {
        (0, 0)
    };
    Mention { value, line: n as u32 + 1, text, start: s, end: e }
}

fn is_tag(name: &str) -> bool {
    !name.is_empty() && !name.chars().all(|c| c.is_ascii_digit() || c == '/')
}

/// Tags listed in front matter: `tags: [a, b]`, `tags: a, b` or a `- a` list.
fn front_matter_tags(lines: &[&str]) -> (usize, Vec<(String, usize)>) {
    if lines.first().map(|l| l.trim()) != Some("---") {
        return (0, vec![]);
    }
    let Some(end) = lines.iter().skip(1).position(|l| matches!(l.trim(), "---" | "...")) else { return (0, vec![]) };
    let body = &lines[1..=end];
    let mut out = Vec::new();
    let mut in_list = false;
    for (i, raw) in body.iter().enumerate() {
        let n = i + 1;
        let line = raw.trim_end();
        if let Some(rest) = line.strip_prefix("tags:").or_else(|| line.strip_prefix("tag:")) {
            let rest = rest.trim().trim_start_matches('[').trim_end_matches(']');
            in_list = rest.is_empty();
            for t in rest.split(',') {
                let t = t.trim().trim_matches(|c| c == '"' || c == '\'').trim_start_matches('#');
                if is_tag(t) {
                    out.push((t.to_string(), n));
                }
            }
        } else if in_list {
            match line.trim_start().strip_prefix("- ") {
                Some(t) => {
                    let t = t.trim().trim_matches(|c| c == '"' || c == '\'').trim_start_matches('#');
                    if is_tag(t) {
                        out.push((t.to_string(), n));
                    }
                }
                None if line.trim().is_empty() => {}
                None => in_list = false,
            }
        }
    }
    (end + 2, out)
}

pub fn scan(path: &str, text: &str) -> NoteMeta {
    let lines: Vec<&str> = text.lines().collect();
    let (body_start, fm_tags) = front_matter_tags(&lines);
    let mut links = Vec::new();
    let mut anchors = Vec::new();
    let mut tags: Vec<Mention> = fm_tags
        .into_iter()
        .map(|(t, n)| {
            let line = lines[n];
            let at = line.find(&t).unwrap_or(0);
            mention(line, n, t.clone(), at, at + t.len())
        })
        .collect();

    let mut fence: Option<String> = None;
    for (n, &line) in lines.iter().enumerate().skip(body_start) {
        if let Some(m) = FENCE.captures(line) {
            let marker = &m[1];
            match &fence {
                None => fence = Some(marker.chars().next().unwrap().to_string().repeat(marker.len())),
                Some(open) if marker.starts_with(open.as_str()) => fence = None,
                _ => {}
            }
            continue;
        }
        if fence.is_some() {
            continue;
        }
        // Blank out inline code (same length, so offsets still line up).
        let masked = INLINE_CODE.replace_all(line, |c: &regex::Captures| " ".repeat(c[0].len()));

        for c in WIKILINK.captures_iter(&masked) {
            let target = c[1].trim();
            if !target.is_empty() {
                let m = c.get(0).unwrap();
                links.push(mention(line, n, target.to_string(), m.start(), m.end()));
            }
        }
        for c in SELF_WIKILINK.captures_iter(&masked) {
            let m = c.get(0).unwrap();
            anchors.push(mention(line, n, c[1].trim().to_string(), m.start(), m.end()));
        }
        for c in MDLINK.captures_iter(&masked) {
            let target = &c[1];
            let lower = target.to_ascii_lowercase();
            if let Some(fragment) = target.strip_prefix('#') {
                if !fragment.is_empty() {
                    let m = c.get(0).unwrap();
                    anchors.push(mention(line, n, percent_decode(fragment), m.start(), m.end()));
                }
                continue;
            }
            if lower.contains("://") || lower.starts_with("mailto:") || lower.starts_with("data:") {
                continue;
            }
            let file = target.split('#').next().unwrap_or("");
            if file.is_empty() {
                continue;
            }
            let m = c.get(0).unwrap();
            links.push(mention(line, n, percent_decode(file), m.start(), m.end()));
        }
        let masked = LINK_DEST.replace_all(&masked, |c: &regex::Captures| format!("]{}", " ".repeat(c[0].len() - 1)));
        for c in TAG.captures_iter(&masked) {
            let name = c[1].trim_end_matches('/');
            if is_tag(name) {
                let g = c.get(1).unwrap();
                tags.push(mention(line, n, name.to_string(), g.start() - 1, g.start() + name.len()));
            }
        }
    }
    let front = (body_start > 0).then(|| lines[1..body_start - 1].join("\n"));
    NoteMeta { path: path.to_string(), links, tags, anchors, front }
}

#[tauri::command]
pub async fn scan_notes(files: Vec<String>) -> Result<Vec<NoteMeta>> {
    tauri::async_runtime::spawn_blocking(move || {
        files
            .into_iter()
            .filter_map(|p| {
                let bytes = std::fs::read(&p).ok()?;
                Some(scan(&p, &String::from_utf8_lossy(&bytes)))
            })
            .collect()
    })
    .await
    .map_err(Into::into)
}

#[cfg(test)]
mod tests {

    #[test]
    fn links_to_own_headings() {
        let m = super::scan("/n.md", "# Setup\n\nSee [[#Setup|above]] and [x](#set%20up), not [y](other.md#z) or `[[#code]]`.\n");
        let a: Vec<_> = m.anchors.iter().map(|x| x.value.as_str()).collect();
        assert_eq!(a, ["Setup", "set up"]);
        assert_eq!(m.links.len(), 1);
    }

    use super::*;

    #[test]
    fn finds_links_and_tags() {
        let text = "---\ntags: [project, area/work]\naliases:\n  - x\n---\n# Title #notatag?\nSee [[Other Note|alias]] and [[Folder/Deep#Heading]], [md](../a%20b.md#x), [web](https://x.com).\nTagged #idea and #2024 and #nested/tag. See [section](#anchor).\n```\n[[InCode]] #incode\n```\n`[[inline]] #inline` done";
        let m = scan("/n.md", text);
        let links: Vec<_> = m.links.iter().map(|l| l.value.as_str()).collect();
        assert_eq!(links, ["Other Note", "Folder/Deep", "../a b.md"]);
        let tags: Vec<_> = m.tags.iter().map(|t| t.value.as_str()).collect();
        assert_eq!(tags, ["project", "area/work", "notatag", "idea", "nested/tag"]);
        let idea = m.tags.iter().find(|t| t.value == "idea").unwrap();
        assert_eq!(&idea.text[idea.start as usize..idea.end as usize], "#idea");
    }

    #[test]
    fn front_matter_list_tags() {
        let m = scan("/n.md", "---\ntags:\n  - one\n  - \"two\"\ntitle: T\n---\nbody");
        let tags: Vec<_> = m.tags.iter().map(|t| t.value.as_str()).collect();
        assert_eq!(tags, ["one", "two"]);
    }
}
