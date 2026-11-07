//! Tiny loopback HTTP server that hosts embedded players (YouTube, Vimeo…).
//!
//! YouTube refuses to play embeds without an http(s) Referer ("Error 153"), and
//! pages served from the app's own `tauri://` scheme can't send one. Wrapping the
//! player in a page from `http://127.0.0.1:<port>` gives it an ordinary origin.
//! Vimeo has the same check. The server only answers `GET /embed?u=<player URL>`
//! for player URLs on the allowlist, with a fixed template; anything else is a 404.

use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::OnceLock;

static PORT: OnceLock<u16> = OnceLock::new();

pub fn start() {
    let Ok(listener) = TcpListener::bind("127.0.0.1:0") else { return };
    let Ok(addr) = listener.local_addr() else { return };
    let _ = PORT.set(addr.port());
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || {
                let _ = serve(stream);
            });
        }
    });
}

/// Player URLs the host page may wrap (same services as the CSP / `FRAME_ORIGINS`).
const ALLOWED: [&str; 6] = [
    "https://www.youtube-nocookie.com/embed/",
    "https://player.vimeo.com/video/",
    "https://www.loom.com/embed/",
    "https://open.spotify.com/embed/",
    "https://w.soundcloud.com/player/",
    "https://codepen.io/",
];

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        match b[i] {
            b'%' if i + 2 < b.len() => {
                let hex = std::str::from_utf8(&b[i + 1..i + 3]).ok()?;
                out.push(u8::from_str_radix(hex, 16).ok()?);
                i += 3;
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            c => {
                out.push(c);
                i += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn escape_attr(s: &str) -> String {
    s.replace('&', "&amp;").replace('"', "&quot;").replace('<', "&lt;").replace('>', "&gt;")
}

fn page(target: &str) -> Option<String> {
    let (path, query) = target.split_once('?')?;
    if path != "/embed" {
        return None;
    }
    let url = percent_decode(query.split('&').find_map(|kv| kv.strip_prefix("u="))?)?;
    if !ALLOWED.iter().any(|p| url.starts_with(p)) || url.chars().any(|c| c.is_control() || c == ' ') {
        return None;
    }
    let src = escape_attr(&url);
    Some(format!(
        r#"<!doctype html><html><head><meta charset="utf-8"><meta name="referrer" content="strict-origin-when-cross-origin"><title>Embed</title>
<style>html,body{{margin:0;height:100%;background:transparent;overflow:hidden}}iframe{{border:0;width:100%;height:100%;display:block}}</style></head>
<body><iframe src="{src}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>
<script>/* pass the player's size messages up to the app */addEventListener('message',function(e){{var f=document.querySelector('iframe');if(f&&e.source===f.contentWindow)parent.postMessage(e.data,'*')}})</script></body></html>"#
    ))
}

fn serve(mut stream: TcpStream) -> std::io::Result<()> {
    let mut line = String::new();
    BufReader::new(&stream).read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let (method, target) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let response = match (method, page(target)) {
        ("GET", Some(body)) => format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nReferrer-Policy: strict-origin-when-cross-origin\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
            body.len()
        ),
        _ => "HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string(),
    };
    stream.write_all(response.as_bytes())
}

#[tauri::command]
pub fn embed_port() -> Option<u16> {
    PORT.get().copied()
}
