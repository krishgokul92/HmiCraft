//! The Play page's own origin and Content Security Policy (spec 09 § 9.7, 08 § 8.1, 08 § 8.5).
//!
//! Tauri applies one CSP to every page it serves, so the Play page (`play.html`, loaded in the
//! sandboxed Play iframe) is served from its own URI scheme, `hmicraft-play:`
//! (`http://hmicraft-play.localhost/play.html` on Windows), with a CSP of its own:
//!
//! - `connect-src` lists `blob:` (the asset bytes and the engine's files the player turns into
//!   object URLs), `data:` and the URLs
//!   of the data feeds that are **enabled** in the project, and nothing else. The editor sets that
//!   list with [`play_set_feeds`] right before it creates the iframe, so the page itself cannot
//!   widen it (a page reloading itself gets the same list);
//! - the inline player script is allowed by its hash (Tauri's build-time hash of `play.html`,
//!   or `play.csp.json` written by the editor's Vite build), plus `'wasm-unsafe-eval'` (the
//!   engine's logic and drawing are WebAssembly);
//! - images, fonts and workers only from `blob:`/`data:`; no `'self'`, no IPC, no asset protocol;
//! - `sandbox allow-scripts`, so the page stays sandboxed even when opened on its own.
//!
//! Each editor window (07 § 7.2, P1) has its own list: the page gets the feeds of the window whose
//! webview requests it.

use std::collections::HashMap;
use std::sync::Mutex;

use tauri::http::{header, Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime};

/// The URI scheme of the Play page.
pub const SCHEME: &str = "hmicraft-play";

/// Most feed URLs one run may list (a project has one feed per data source).
const MAX_FEEDS: usize = 64;
/// Longest feed URL accepted.
const MAX_URL_LEN: usize = 2048;

/// The enabled feed URLs of the current Play run of each editor window, by webview label.
#[derive(Default)]
pub struct PlayFeeds(Mutex<HashMap<String, Vec<String>>>);

impl PlayFeeds {
    /// Sets the feeds of a window's next Play page.
    pub fn set(&self, label: &str, urls: Vec<String>) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(label.to_owned(), urls);
    }

    /// The feeds of a window's Play page (none until its editor sets them).
    pub fn get(&self, label: &str) -> Vec<String> {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(label)
            .cloned()
            .unwrap_or_default()
    }

    /// A window closed.
    pub fn remove(&self, label: &str) {
        self.0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }
}

/// Checks a data feed URL (02 § 2.13 `feed.url`) for use as a CSP source: `ws://` or `wss://`,
/// a host, and none of the characters that would end or split a CSP source expression.
pub fn check_feed_url(url: &str) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("ws://")
        .or_else(|| lower.strip_prefix("wss://"))
        .ok_or_else(|| format!("\"{url}\" is not a ws:// or wss:// URL"))?;
    if url.len() > MAX_URL_LEN {
        return Err("The feed URL is too long".into());
    }
    if url
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, ';' | ',' | '\'' | '"'))
    {
        return Err(format!(
            "\"{url}\" contains characters a feed URL cannot have"
        ));
    }
    let host_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    if rest[..host_end].is_empty() {
        return Err(format!("\"{url}\" has no host"));
    }
    Ok(())
}

/// Sets the enabled feed URLs the calling window's next Play page may connect to (09 § 9.7).
#[tauri::command]
pub fn play_set_feeds(
    webview: tauri::Webview,
    state: tauri::State<'_, PlayFeeds>,
    urls: Vec<String>,
) -> Result<(), String> {
    if urls.len() > MAX_FEEDS {
        return Err(format!("At most {MAX_FEEDS} data feeds"));
    }
    let mut clean: Vec<String> = Vec::new();
    for url in urls {
        check_feed_url(&url)?;
        if !clean.contains(&url) {
            clean.push(url);
        }
    }
    state.set(webview.label(), clean);
    Ok(())
}

/// The `'sha256-…'`-style sources of the `script-src` directive of a CSP header.
pub fn script_hashes(csp: &str) -> Vec<String> {
    csp.split(';')
        .map(str::trim)
        .filter_map(|d| d.strip_prefix("script-src"))
        .flat_map(|sources| sources.split_whitespace())
        .filter(|s| {
            s.starts_with("'sha256-") || s.starts_with("'sha384-") || s.starts_with("'sha512-")
        })
        .map(str::to_owned)
        .collect()
}

/// The hashes listed in `play.csp.json` (`{"scriptHashes": ["'sha256-…'"]}`).
pub fn hashes_from_json(bytes: &[u8]) -> Vec<String> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(bytes) else {
        return Vec::new();
    };
    value
        .get("scriptHashes")
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|v| v.as_str())
                .filter(|s| s.starts_with("'sha256-") && s.ends_with('\'') && !s.contains(';'))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// The Play page's CSP (module docs).
pub fn play_csp(hashes: &[String], feeds: &[String]) -> String {
    let mut script = hashes.to_vec();
    script.dedup();
    script.push("'wasm-unsafe-eval'".into());
    let mut connect = vec!["blob:".to_owned(), "data:".to_owned()];
    connect.extend(feeds.iter().cloned());
    [
        "default-src 'none'".to_owned(),
        format!("script-src {}", script.join(" ")),
        "style-src 'unsafe-inline'".to_owned(),
        "img-src blob: data:".to_owned(),
        "font-src blob: data:".to_owned(),
        "media-src blob:".to_owned(),
        format!("connect-src {}", connect.join(" ")),
        "worker-src blob:".to_owned(),
        "base-uri 'none'".to_owned(),
        "form-action 'none'".to_owned(),
        "sandbox allow-scripts".to_owned(),
    ]
    .join("; ")
}

fn plain(status: StatusCode, text: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .body(text.as_bytes().to_vec())
        .unwrap_or_default()
}

/// Answers a request on the `hmicraft-play:` scheme from the webview `label`: `play.html` with
/// the Play CSP (that window's feeds), the player's source map (debug builds, for the developer
/// tools), and 404 for anything else.
pub fn handle<R: Runtime>(
    app: &AppHandle<R>,
    label: &str,
    request: &Request<Vec<u8>>,
) -> Response<Vec<u8>> {
    if request.method() != tauri::http::Method::GET {
        return plain(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed");
    }
    let path = request.uri().path().trim_start_matches('/');
    let resolver = app.asset_resolver();
    if path.starts_with("play/") && path.ends_with(".js.map") && !path.contains("..") {
        return match resolver.get(path.to_owned()) {
            Some(asset) => Response::builder()
                .header(header::CONTENT_TYPE, "application/json")
                .body(asset.bytes)
                .unwrap_or_default(),
            None => plain(StatusCode::NOT_FOUND, "Not found"),
        };
    }
    if path != "play.html" && !path.is_empty() {
        return plain(StatusCode::NOT_FOUND, "Not found");
    }
    let Some(page) = resolver.get("play.html".to_owned()) else {
        return plain(
            StatusCode::NOT_FOUND,
            "The Play page is missing from this build",
        );
    };
    let mut hashes = page
        .csp_header
        .as_deref()
        .map(script_hashes)
        .unwrap_or_default();
    if let Some(json) = resolver.get("play.csp.json".to_owned()) {
        for h in hashes_from_json(&json.bytes) {
            if !hashes.contains(&h) {
                hashes.push(h);
            }
        }
    }
    let feeds = app.state::<PlayFeeds>().get(label);
    Response::builder()
        .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
        .header("Content-Security-Policy", play_csp(&hashes, &feeds))
        .header(header::CACHE_CONTROL, "no-store")
        .header("X-Content-Type-Options", "nosniff")
        .body(page.bytes)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn feed_urls_must_be_websocket_urls_without_csp_syntax() {
        assert!(check_feed_url("ws://127.0.0.1:9100").is_ok());
        assert!(check_feed_url("WSS://feeds.example.com/car?x=1").is_ok());
        assert!(check_feed_url("ws://[::1]:9100/").is_ok());
        assert!(check_feed_url("http://127.0.0.1").is_err());
        assert!(check_feed_url("ws://").is_err());
        assert!(check_feed_url("ws:///path").is_err());
        assert!(check_feed_url("ws://a; script-src *").is_err());
        assert!(check_feed_url("ws://a,b").is_err());
        assert!(check_feed_url("ws://a'b").is_err());
        assert!(check_feed_url(&format!("ws://{}", "a".repeat(3000))).is_err());
    }

    #[test]
    fn each_window_has_its_own_feeds() {
        let feeds = PlayFeeds::default();
        feeds.set("main", vec!["ws://a".to_owned()]);
        feeds.set("editor-2", vec!["ws://b".to_owned()]);
        assert_eq!(feeds.get("main"), vec!["ws://a".to_owned()]);
        assert_eq!(feeds.get("editor-2"), vec!["ws://b".to_owned()]);
        assert!(feeds.get("editor-3").is_empty());
        feeds.remove("main");
        assert!(feeds.get("main").is_empty());
    }

    #[test]
    fn the_csp_lists_only_the_enabled_feeds() {
        let csp = play_csp(
            &["'sha256-abc='".to_owned()],
            &[
                "ws://127.0.0.1:9100".to_owned(),
                "wss://x.example".to_owned(),
            ],
        );
        assert_eq!(
            csp,
            "default-src 'none'; script-src 'sha256-abc=' 'wasm-unsafe-eval'; \
             style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; \
             media-src blob:; connect-src blob: data: ws://127.0.0.1:9100 wss://x.example; \
             worker-src blob:; base-uri 'none'; form-action 'none'; sandbox allow-scripts"
        );
        assert!(play_csp(&[], &[]).contains("connect-src blob: data:;"));
    }

    #[test]
    fn hashes_come_from_tauri_and_the_vite_build() {
        assert_eq!(
            script_hashes(
                "default-src 'self'; script-src 'self' 'wasm-unsafe-eval' 'sha256-AAA=' 'nonce-1' 'sha384-BBB'"
            ),
            vec!["'sha256-AAA='".to_owned(), "'sha384-BBB'".to_owned()]
        );
        assert_eq!(
            hashes_from_json(br#"{"scriptHashes":["'sha256-CCC='","bad; x","'sha256-D'"]}"#),
            vec!["'sha256-CCC='".to_owned(), "'sha256-D'".to_owned()]
        );
        assert!(hashes_from_json(b"not json").is_empty());
    }
}
