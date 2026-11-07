//! Website link previews (title, description, image), like Discord or Slack.
//!
//! The page is fetched here rather than in the webview (which can't read other
//! origins). Only http(s), GET, at most the first 1.5 MB of an HTML response,
//! 8 s timeout, no loopback/private hosts. Results are cached for the session.
//!
//! Whether previews load by themselves is a user setting (View ▸ Load Link
//! Previews Automatically), off by default: fetching contacts every linked site.

use std::collections::HashMap;
use std::io::Read;
use std::net::IpAddr;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::menu::{CheckMenuItem, MenuItemKind};
use tauri::{AppHandle, Emitter, Manager, Wry};
use ureq::ResponseExt;
use url::Url;

pub const MENU_ID: &str = "link_previews_auto";
const MAX_BYTES: u64 = 1_500_000;

#[derive(Serialize, Clone, Debug, Default)]
pub struct LinkPreview {
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
    pub site_name: Option<String>,
    pub icon: Option<String>,
    pub theme_color: Option<String>,
}

#[derive(Default)]
pub struct PreviewCache(pub Mutex<HashMap<String, Option<LinkPreview>>>);

// ---------- setting ----------

fn setting_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("link-previews"))
}

pub fn auto_enabled(app: &AppHandle) -> bool {
    setting_path(app)
        .and_then(|p| std::fs::read_to_string(p).ok())
        .is_some_and(|s| s.trim() == "auto")
}

pub fn check_item(app: &AppHandle) -> tauri::Result<CheckMenuItem<Wry>> {
    CheckMenuItem::with_id(app, MENU_ID, "Load Link Previews Automatically", true, auto_enabled(app), None::<&str>)
}

fn set_auto(app: &AppHandle, on: bool) {
    if let Some(p) = setting_path(app) {
        if let Some(dir) = p.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let _ = std::fs::write(p, if on { "auto" } else { "click" });
    }
    if let Some(menu) = app.menu() {
        if let Some(MenuItemKind::Check(item)) = find(&menu.items().unwrap_or_default()) {
            let _ = item.set_checked(on);
        }
    }
    let _ = app.emit("link-previews-changed", on);
}

fn find(items: &[MenuItemKind<Wry>]) -> Option<MenuItemKind<Wry>> {
    for item in items {
        if item.id().as_ref() == MENU_ID {
            return Some(item.clone());
        }
        if let MenuItemKind::Submenu(sub) = item {
            if let Some(found) = find(&sub.items().unwrap_or_default()) {
                return Some(found);
            }
        }
    }
    None
}

pub fn toggle(app: &AppHandle) {
    set_auto(app, !auto_enabled(app));
}

#[tauri::command]
pub fn get_link_previews_auto(app: AppHandle) -> bool {
    auto_enabled(&app)
}

#[tauri::command]
pub fn set_link_previews_auto(app: AppHandle, on: bool) {
    set_auto(&app, on);
}

// ---------- fetching ----------

fn host_allowed(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(d)) => {
            let d = d.to_ascii_lowercase();
            !(d == "localhost" || d.ends_with(".localhost") || d.ends_with(".local") || d.ends_with(".internal"))
        }
        Some(url::Host::Ipv4(ip)) => public_ip(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => public_ip(IpAddr::V6(ip)),
        None => false,
    }
}

fn public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => !(v.is_loopback() || v.is_private() || v.is_link_local() || v.is_unspecified() || v.is_broadcast()),
        IpAddr::V6(v) => !(v.is_loopback() || v.is_unspecified() || (v.segments()[0] & 0xfe00) == 0xfc00 || (v.segments()[0] & 0xffc0) == 0xfe80),
    }
}

fn fetch(url: &Url) -> Result<(String, Url), String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(8)))
        .max_redirects(5)
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15 Quire/0.1 (link preview)")
        .build()
        .into();
    let mut resp = agent
        .get(url.as_str())
        .header("Accept", "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1")
        .header("Accept-Language", "en")
        .call()
        .map_err(|e| e.to_string())?;
    let final_url = Url::parse(&resp.get_uri().to_string()).unwrap_or_else(|_| url.clone());
    if !host_allowed(&final_url) {
        return Err("redirected to a local address".into());
    }
    let ctype = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_ascii_lowercase();
    if !ctype.is_empty() && !ctype.contains("html") {
        return Err(format!("not a web page ({ctype})"));
    }
    let mut buf = Vec::new();
    resp.body_mut().as_reader().take(MAX_BYTES).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok((String::from_utf8_lossy(&buf).into_owned(), final_url))
}

/// Attributes of one tag, lower-cased names, entity-decoded values.
fn attrs(tag: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let b = tag.as_bytes();
    let mut i = 0;
    // skip the tag name
    while i < b.len() && !b[i].is_ascii_whitespace() {
        i += 1;
    }
    while i < b.len() {
        while i < b.len() && (b[i].is_ascii_whitespace() || b[i] == b'/') {
            i += 1;
        }
        let start = i;
        while i < b.len() && !b[i].is_ascii_whitespace() && b[i] != b'=' && b[i] != b'/' {
            i += 1;
        }
        if start == i {
            break;
        }
        let name = tag[start..i].to_ascii_lowercase();
        while i < b.len() && b[i].is_ascii_whitespace() {
            i += 1;
        }
        let mut value = String::new();
        if i < b.len() && b[i] == b'=' {
            i += 1;
            while i < b.len() && b[i].is_ascii_whitespace() {
                i += 1;
            }
            if i < b.len() && (b[i] == b'"' || b[i] == b'\'') {
                let q = b[i];
                i += 1;
                let vs = i;
                while i < b.len() && b[i] != q {
                    i += 1;
                }
                value = tag[vs..i].to_string();
                i += 1;
            } else {
                let vs = i;
                while i < b.len() && !b[i].is_ascii_whitespace() {
                    i += 1;
                }
                value = tag[vs..i].to_string();
            }
        }
        out.entry(name).or_insert_with(|| decode_entities(&value));
    }
    out
}

fn decode_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(pos) = rest.find('&') {
        out.push_str(&rest[..pos]);
        rest = &rest[pos..];
        let Some(end) = rest[..rest.len().min(12)].find(';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let ent = &rest[1..end];
        let ch = match ent {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" | "#39" => Some('\''),
            "nbsp" => Some(' '),
            "ndash" => Some('–'),
            "mdash" => Some('—'),
            "hellip" => Some('…'),
            "rsquo" => Some('’'),
            "lsquo" => Some('‘'),
            "rdquo" => Some('”'),
            "ldquo" => Some('“'),
            _ if ent.starts_with("#x") || ent.starts_with("#X") => u32::from_str_radix(&ent[2..], 16).ok().and_then(char::from_u32),
            _ if ent.starts_with('#') => ent[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn clean(s: &str, max: usize) -> Option<String> {
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if s.is_empty() {
        return None;
    }
    Some(if s.chars().count() > max { format!("{}…", s.chars().take(max - 1).collect::<String>().trim_end()) } else { s })
}

fn absolute(base: &Url, href: &str) -> Option<String> {
    let u = base.join(href.trim()).ok()?;
    matches!(u.scheme(), "http" | "https").then(|| u.to_string())
}

fn parse(html: &str, base: &Url) -> LinkPreview {
    // Metadata lives in <head>; don't scan megabytes of body.
    let lower = html.to_ascii_lowercase();
    let head_end = lower.find("</head>").unwrap_or(html.len().min(300_000));
    let head = &html[..head_end];
    let lhead = &lower[..head_end];

    let mut meta: HashMap<String, String> = HashMap::new();
    let mut icon: Option<String> = None;
    let mut title_tag: Option<String> = None;
    let mut i = 0;
    while let Some(pos) = lhead[i..].find('<') {
        let start = i + pos;
        let Some(len) = lhead[start..].find('>') else { break };
        let tag = &head[start + 1..start + len];
        let ltag = &lhead[start + 1..start + len];
        if ltag.starts_with("meta") {
            let a = attrs(tag);
            if let (Some(key), Some(content)) = (a.get("property").or_else(|| a.get("name")), a.get("content")) {
                meta.entry(key.to_ascii_lowercase()).or_insert_with(|| content.clone());
            }
        } else if ltag.starts_with("link") {
            let a = attrs(tag);
            let rel = a.get("rel").map(|r| r.to_ascii_lowercase()).unwrap_or_default();
            if rel.split_whitespace().any(|r| r == "icon" || r == "apple-touch-icon") && (icon.is_none() || rel.contains("apple")) {
                if let Some(h) = a.get("href") {
                    icon = absolute(base, h);
                }
            }
        } else if ltag.starts_with("title") && title_tag.is_none() {
            let after = start + len + 1;
            if let Some(end) = lhead[after..].find("</title>") {
                title_tag = Some(decode_entities(&head[after..after + end]));
            }
        }
        i = start + len + 1;
    }

    let get = |keys: &[&str]| keys.iter().find_map(|k| meta.get(*k)).cloned();
    LinkPreview {
        url: base.to_string(),
        title: get(&["og:title", "twitter:title"]).or(title_tag).and_then(|t| clean(&t, 200)),
        description: get(&["og:description", "twitter:description", "description"]).and_then(|d| clean(&d, 400)),
        image: get(&["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src"]).and_then(|h| absolute(base, &h)),
        site_name: get(&["og:site_name", "application-name"]).and_then(|s| clean(&s, 80)),
        icon: icon.or_else(|| absolute(base, "/favicon.ico")),
        theme_color: get(&["theme-color"]).filter(|c| c.len() <= 32 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || "#(),. %".contains(ch))),
    }
}

#[tauri::command]
pub async fn fetch_link_preview(app: AppHandle, url: String) -> Result<Option<LinkPreview>, String> {
    let parsed = Url::parse(&url).map_err(|e| e.to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") || !host_allowed(&parsed) {
        return Ok(None);
    }
    if let Some(hit) = app.state::<PreviewCache>().0.lock().unwrap().get(&url) {
        return Ok(hit.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || fetch(&parsed).map(|(html, base)| parse(&html, &base)))
        .await
        .map_err(|e| e.to_string())?;
    let preview = match result {
        Ok(p) if p.title.is_some() || p.description.is_some() => Some(p),
        Ok(_) => None,
        Err(e) => return Err(e),
    };
    app.state::<PreviewCache>().0.lock().unwrap().insert(url, preview.clone());
    Ok(preview)
}

// ---------- oEmbed (real video dimensions + title) ----------

#[derive(Serialize, Clone, Debug, Default)]
pub struct OEmbed {
    pub width: Option<f64>,
    pub height: Option<f64>,
    pub title: Option<String>,
    pub thumbnail_url: Option<String>,
}

#[derive(Default)]
pub struct OEmbedCache(pub Mutex<HashMap<String, Option<OEmbed>>>);

/// The provider's own oEmbed endpoint for a video URL (only these hosts are ever contacted).
fn oembed_endpoint(url: &Url) -> Option<String> {
    let host = url.host_str()?.trim_start_matches("www.").trim_start_matches("m.");
    let base = match host {
        "youtube.com" | "youtu.be" | "music.youtube.com" => "https://www.youtube.com/oembed?format=json&url=",
        "vimeo.com" => "https://vimeo.com/api/oembed.json?url=",
        "loom.com" => "https://www.loom.com/v1/oembed?url=",
        "tiktok.com" => "https://www.tiktok.com/oembed?url=",
        _ => return None,
    };
    let encoded: String = url::form_urlencoded::byte_serialize(url.as_str().as_bytes()).collect();
    Some(format!("{base}{encoded}"))
}

fn num(v: Option<&serde_json::Value>) -> Option<f64> {
    match v? {
        serde_json::Value::Number(n) => n.as_f64(),
        serde_json::Value::String(s) => s.trim().parse().ok(),
        _ => None,
    }
    .filter(|n: &f64| *n > 0.0 && n.is_finite())
}

fn fetch_oembed_blocking(endpoint: &str) -> Result<OEmbed, String> {
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .timeout_global(Some(Duration::from_secs(6)))
        .max_redirects(3)
        .build()
        .into();
    let mut resp = agent.get(endpoint).header("Accept", "application/json").call().map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    resp.body_mut().as_reader().take(256_000).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    let v: serde_json::Value = serde_json::from_slice(&buf).map_err(|e| e.to_string())?;
    let thumb = (num(v.get("thumbnail_width")), num(v.get("thumbnail_height")));
    // Prefer the player size; fall back to the thumbnail's shape.
    let (width, height) = match (num(v.get("width")), num(v.get("height"))) {
        (Some(w), Some(h)) => (Some(w), Some(h)),
        _ => thumb,
    };
    Ok(OEmbed {
        width,
        height,
        title: v.get("title").and_then(|t| t.as_str()).and_then(|t| clean(t, 200)),
        thumbnail_url: v.get("thumbnail_url").and_then(|t| t.as_str()).filter(|t| t.starts_with("https://")).map(String::from),
    })
}

#[tauri::command]
pub async fn fetch_oembed(app: AppHandle, url: String) -> Result<Option<OEmbed>, String> {
    let Some(endpoint) = Url::parse(&url).ok().as_ref().and_then(oembed_endpoint) else { return Ok(None) };
    if let Some(hit) = app.state::<OEmbedCache>().0.lock().unwrap().get(&url) {
        return Ok(hit.clone());
    }
    let result = tauri::async_runtime::spawn_blocking(move || fetch_oembed_blocking(&endpoint).ok())
        .await
        .map_err(|e| e.to_string())?;
    app.state::<OEmbedCache>().0.lock().unwrap().insert(url, result.clone());
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_open_graph() {
        let html = r#"<html><head><title>Fallback &amp; title</title>
            <meta property="og:title" content="The &quot;Real&quot; Title">
            <meta name=description content='A page about things'>
            <meta property="og:image" content="/img/card.png">
            <meta property="og:site_name" content="Example">
            <link rel="icon" href="favicon.svg"></head><body>…</body></html>"#;
        let p = parse(html, &Url::parse("https://example.com/a/b").unwrap());
        assert_eq!(p.title.as_deref(), Some("The \"Real\" Title"));
        assert_eq!(p.description.as_deref(), Some("A page about things"));
        assert_eq!(p.image.as_deref(), Some("https://example.com/img/card.png"));
        assert_eq!(p.site_name.as_deref(), Some("Example"));
        assert_eq!(p.icon.as_deref(), Some("https://example.com/a/favicon.svg"));
    }

    #[test]
    fn falls_back_to_title_tag() {
        let p = parse("<head><title> Hello\n world </title></head>", &Url::parse("https://x.test/").unwrap());
        assert_eq!(p.title.as_deref(), Some("Hello world"));
    }

    /// `cargo test --lib preview -- --ignored --nocapture` (needs network).
    #[test]
    #[ignore]
    fn fetches_real_page() {
        let url = Url::parse("https://github.com/obsidianmd/pele").unwrap();
        let (html, base) = fetch(&url).expect("fetch");
        let p = parse(&html, &base);
        println!("{p:#?}");
        assert!(p.title.is_some());
    }

    #[test]
    fn oembed_only_for_known_providers() {
        let e = oembed_endpoint(&Url::parse("https://youtu.be/abc123").unwrap()).unwrap();
        assert!(e.starts_with("https://www.youtube.com/oembed?format=json&url=https%3A%2F%2Fyoutu.be%2Fabc123"));
        assert!(oembed_endpoint(&Url::parse("https://example.com/v").unwrap()).is_none());
        assert_eq!(num(Some(&serde_json::json!("578"))), Some(578.0));
    }

    #[test]
    fn rejects_local_hosts() {
        for u in ["http://localhost/", "http://127.0.0.1/", "http://10.0.0.1/", "http://[::1]/", "http://printer.local/"] {
            assert!(!host_allowed(&Url::parse(u).unwrap()), "{u}");
        }
        assert!(host_allowed(&Url::parse("https://example.com/").unwrap()));
    }
}
