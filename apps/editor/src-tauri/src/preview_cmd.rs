//! Tauri commands of the on-device preview server ([`crate::preview`], spec 08 § 8.4) and of the
//! web export's folder picker (08 § 8.6).
//!
//! The webview drives everything: it starts and stops the server, hands it the player page, the
//! bundle and the project's asset files, and runs the protocol for each device through
//! [`PreviewEvent`]s and `preview_send`.

use std::collections::HashMap;
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::{Arc, Mutex};

use qrcode::render::svg;
use qrcode::{EcLevel, QrCode};
use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeBody, Request};
use tauri::{AppHandle, State, Webview};
use tauri_plugin_dialog::DialogExt;

use crate::net::{self, NetInterface};
use crate::preview::{self, AssetFile, PreviewEvent, Server};
use crate::scope::{FsError, FsResult, Scope};

/// The running server, if any, and the editor window that owns it. Off until a window starts it
/// (08 § 8.4). One server serves one project, so with several windows (07 § 7.2) the window that
/// started it owns it until it stops it or closes.
#[derive(Default)]
pub struct PreviewState {
    server: Mutex<Option<(String, Server)>>,
}

impl PreviewState {
    /// Runs `f` on the server if window `owner` owns it.
    fn with<T>(&self, owner: &str, f: impl FnOnce(&Server) -> T) -> Option<T> {
        self.server
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .filter(|(o, _)| o == owner)
            .map(|(_, s)| f(s))
    }

    /// The window that owns the running server.
    fn owner(&self) -> Option<String> {
        self.server
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .as_ref()
            .map(|(o, _)| o.clone())
    }

    /// Stops the server if window `owner` owns it (the window stopped sharing or closed).
    pub fn stop_owned(&self, owner: &str) {
        let mut guard = self.server.lock().unwrap_or_else(|e| e.into_inner());
        if guard.as_ref().is_some_and(|(o, _)| o == owner) {
            if let Some((_, server)) = guard.take() {
                drop(guard);
                server.stop();
            }
        }
    }
}

const OTHER_WINDOW: &str = "Device preview is running in another window; stop it there first";

/// The error for a window that does not own the running server.
fn not_owner(owner: Option<String>, label: &str) -> Option<String> {
    owner
        .filter(|o| o != label)
        .map(|_| OTHER_WINDOW.to_owned())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewInfo {
    /// The address devices open, with the token: `http://192.168.1.23:7420/?t=…`.
    url: String,
    /// The bound address (`0.0.0.0` for all interfaces).
    address: String,
    port: u16,
    token: String,
    /// The URL as a QR code (SVG).
    qr_svg: String,
}

#[derive(Deserialize)]
pub struct AssetEntry {
    id: String,
    /// Absolute path of the file, inside an opened project folder.
    path: String,
    mime: String,
}

/// The URL as a QR code, as an SVG document.
pub fn qr_svg(url: &str) -> String {
    QrCode::with_error_correction_level(url, EcLevel::M)
        .map(|code| {
            code.render::<svg::Color<'_>>()
                .min_dimensions(240, 240)
                .dark_color(svg::Color("#000000"))
                .light_color(svg::Color("#ffffff"))
                .build()
        })
        .unwrap_or_default()
}

/// The host devices should use for a bound address: the address itself, or for "All interfaces"
/// the first LAN address.
fn url_host(bound: IpAddr, known: &[NetInterface]) -> String {
    if bound.is_unspecified() {
        known
            .iter()
            .find(|i| !i.loopback)
            .map_or_else(|| Ipv4Addr::LOCALHOST.to_string(), |i| i.address.clone())
    } else {
        bound.to_string()
    }
}

/// The machine's IPv4 interfaces, LAN addresses first (the default is the first one).
#[tauri::command]
pub fn preview_interfaces() -> Vec<NetInterface> {
    net::interfaces()
}

/// Starts the server on `address` (an interface address, loopback, or `0.0.0.0` when the user
/// picked "All interfaces") and `port` (or the next free one), with a new token. A running
/// server is stopped first, so re-enabling rotates the token.
#[tauri::command]
pub async fn preview_start(
    webview: Webview,
    state: State<'_, PreviewState>,
    address: String,
    port: u16,
    on_event: Channel<PreviewEvent>,
) -> Result<PreviewInfo, String> {
    let label = webview.label().to_owned();
    if let Some(e) = not_owner(state.owner(), &label) {
        return Err(e);
    }
    let ip: IpAddr = address
        .parse()
        .map_err(|_| format!("'{address}' is not an IP address"))?;
    let known = net::interfaces();
    if !net::bindable(ip, &known) {
        return Err(format!("{address} is not an address of this computer"));
    }
    state.stop_owned(&label);
    let sink: preview::EventSink = Arc::new(move |event| {
        // The webview may be gone (reloaded); its next start replaces this server.
        let _ = on_event.send(event);
    });
    let server = preview::start(ip, port, sink)
        .await
        .map_err(|e| format!("Could not start the preview server on {address}: {e}"))?;
    let token = server.shared.token().to_owned();
    let url = format!(
        "http://{}:{}/?t={}",
        url_host(ip, &known),
        server.addr.port(),
        token
    );
    let info = PreviewInfo {
        qr_svg: qr_svg(&url),
        url,
        address: ip.to_string(),
        port: server.addr.port(),
        token,
    };
    {
        let mut guard = state.server.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_some() {
            // Another window started one meanwhile: keep it, stop this one.
            drop(guard);
            server.stop();
            return Err(OTHER_WINDOW.to_owned());
        }
        *guard = Some((label, server));
    }
    Ok(info)
}

/// Stop sharing: closes every device connection and stops the server (the calling window's).
#[tauri::command]
pub async fn preview_stop(webview: Webview, state: State<'_, PreviewState>) -> Result<(), String> {
    state.stop_owned(webview.label());
    Ok(())
}

/// Sends protocol messages (JSON text) to a device, in order. False if it is not connected.
///
/// The webview sends one batch at a time per device, so messages keep their order even though
/// async commands may run concurrently.
#[tauri::command]
pub async fn preview_send(
    webview: Webview,
    state: State<'_, PreviewState>,
    id: u32,
    texts: Vec<String>,
) -> Result<bool, String> {
    Ok(state
        .with(webview.label(), |s| {
            texts.into_iter().all(|text| s.shared.send(id, text))
        })
        .unwrap_or(false))
}

/// Disconnects one device.
#[tauri::command]
pub async fn preview_disconnect(
    webview: Webview,
    state: State<'_, PreviewState>,
    id: u32,
) -> Result<bool, String> {
    Ok(state
        .with(webview.label(), |s| s.shared.disconnect(id))
        .unwrap_or(false))
}

/// True for the paths the editor may publish: the page, player files and bundles.
pub fn publishable(path: &str) -> bool {
    if path == "index.html" || path == "bundle.json" {
        return true;
    }
    if let Some(v) = path.strip_prefix("bundle.json?v=") {
        return !v.is_empty() && v.bytes().all(|b| b.is_ascii_alphanumeric());
    }
    path.strip_prefix("player/").is_some_and(|rest| {
        !rest.is_empty()
            && rest.split('/').all(|seg| {
                !seg.is_empty()
                    && seg != "."
                    && seg != ".."
                    && seg
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
            })
    })
}

fn header<'a>(request: &'a Request<'_>, name: &str) -> Result<&'a str, String> {
    request
        .headers()
        .get(name)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| format!("missing header {name}"))
}

/// Publishes a file (raw request body) at the path in the `x-hmicraft-path` header, with the
/// MIME type in `x-hmicraft-mime`.
#[tauri::command]
pub async fn preview_put_file(
    webview: Webview,
    state: State<'_, PreviewState>,
    request: Request<'_>,
) -> Result<(), String> {
    let path = header(&request, "x-hmicraft-path")?;
    let mime = header(&request, "x-hmicraft-mime")?;
    if !publishable(path) {
        return Err(format!("the preview server does not serve '{path}'"));
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the file as raw bytes".into());
    };
    state
        .with(webview.label(), |s| {
            s.shared.put_file(path, bytes.clone(), mime)
        })
        .ok_or_else(|| "the preview server is not running".to_owned())
}

/// Replaces the asset table: `GET /assets/<id>` streams these files. Every path must be a file
/// inside an opened project folder.
#[tauri::command]
pub async fn preview_set_assets(
    webview: Webview,
    state: State<'_, PreviewState>,
    scope: State<'_, Scope>,
    assets: Vec<AssetEntry>,
) -> Result<(), String> {
    let mut table = HashMap::with_capacity(assets.len());
    for a in assets {
        let path = scope.resolve(&a.path).map_err(|e| e.to_string())?;
        if !path.is_file() {
            continue;
        }
        table.insert(a.id, AssetFile { path, mime: a.mime });
    }
    state
        .with(webview.label(), |s| s.shared.set_assets(table))
        .ok_or_else(|| "the preview server is not running".to_owned())
}

/// Refusal for a picked export folder that holds other files (the export writer's wording,
/// apps/editor/src/export/export-writer.ts).
const EXPORT_FOLDER_NOT_EMPTY: &str =
    "That folder is not empty. Choose an empty folder, or one that holds an earlier web export.";

/// True if `dir` may take a web export: it is empty, or holds an earlier one (a `bundle.json`
/// of ours), the rule of the export writer. Checked before anything is granted.
fn export_folder_ok(dir: &Path) -> std::io::Result<bool> {
    if std::fs::read_dir(dir)?.next().is_none() {
        return Ok(true);
    }
    let bundle = dir.join("bundle.json");
    if !std::fs::symlink_metadata(&bundle).is_ok_and(|m| m.is_file()) {
        return Ok(false);
    }
    let mut head = Vec::new();
    std::fs::File::open(&bundle)?
        .take(BUNDLE_MARKER.len() as u64)
        .read_to_end(&mut head)?;
    Ok(head == BUNDLE_MARKER.as_bytes())
}

/// How a bundle written by the editor starts (export-writer.ts `MARKER`).
const BUNDLE_MARKER: &str = r#"{"format":"hmicraft.bundle""#;

/// The export dialog's title unless the webview names one.
const EXPORT_TITLE: &str = "Export prototype to folder";

/// The dialog title: the webview's (trimmed, at most 100 characters), else [`EXPORT_TITLE`].
fn export_title(title: Option<&str>) -> String {
    match title.map(str::trim) {
        Some(t) if !t.is_empty() => t.chars().take(100).collect(),
        _ => EXPORT_TITLE.to_owned(),
    }
}

/// Shows the folder dialog for an export, titled `title` (default [`EXPORT_TITLE`]). Unlike a
/// project folder, the asset protocol never serves the folder and it is not remembered for
/// reopening. What the webview may do there, for this session:
///
/// - A web export (08 § 8.6, the default): the folder must be empty or hold an earlier web
///   export, so a mistaken pick (a home or documents folder) never becomes readable. Then it may
///   list, read, write and trash in it, which replacing an earlier export needs.
/// - `any_folder` (exports of single files, such as the string table CSV): any folder, but it may
///   only list it and create or replace files ([`Scope::allow_write_dir`]), not read or trash
///   what is there.
#[tauri::command]
pub async fn pick_export_folder(
    app: AppHandle,
    scope: State<'_, Scope>,
    title: Option<String>,
    any_folder: Option<bool>,
) -> FsResult<Option<String>> {
    let Some(picked) = app
        .dialog()
        .file()
        .set_title(export_title(title.as_deref()))
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| FsError::Other(e.to_string()))?;
    let root = dunce::canonicalize(path)?;
    if any_folder == Some(true) {
        scope.allow_write_dir(root.clone());
    } else if export_folder_ok(&root)? {
        scope.allow_dir(root.clone());
    } else {
        return Err(FsError::Other(EXPORT_FOLDER_NOT_EMPTY.into()));
    }
    Ok(Some(root.to_string_lossy().into_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_publishes_page_player_and_bundle_paths() {
        for ok in [
            "index.html",
            "bundle.json",
            "bundle.json?v=12",
            "player/player-CRG0qnKV.js",
            "player/artz_logic-Ll1.wasm",
        ] {
            assert!(publishable(ok), "{ok}");
        }
        for bad in [
            "",
            "assets/x",
            "player/",
            "player/../secret",
            "player/./x.js",
            "player//x.js",
            "player/a b.js",
            "bundle.json?v=",
            "bundle.json?v=1&t=x",
            "../index.html",
        ] {
            assert!(!publishable(bad), "{bad}");
        }
    }

    #[test]
    fn url_host_uses_a_lan_address_for_all_interfaces() {
        let known = vec![
            NetInterface {
                name: "Wi-Fi".into(),
                address: "192.168.1.23".into(),
                private: true,
                loopback: false,
            },
            NetInterface {
                name: "lo".into(),
                address: "127.0.0.1".into(),
                private: false,
                loopback: true,
            },
        ];
        assert_eq!(url_host("0.0.0.0".parse().unwrap(), &known), "192.168.1.23");
        assert_eq!(url_host("127.0.0.1".parse().unwrap(), &known), "127.0.0.1");
        assert_eq!(
            url_host("0.0.0.0".parse().unwrap(), &known[1..]),
            "127.0.0.1"
        );
    }

    #[test]
    fn only_the_owning_window_may_restart_the_server() {
        assert_eq!(not_owner(None, "main"), None);
        assert_eq!(not_owner(Some("main".to_owned()), "main"), None);
        assert_eq!(
            not_owner(Some("main".to_owned()), "editor-2"),
            Some(OTHER_WINDOW.to_owned())
        );
    }

    #[test]
    fn the_server_is_off_until_preview_start() {
        // The app manages a default state at launch (lib.rs) and starts nothing.
        let state = PreviewState::default();
        assert_eq!(state.owner(), None);
        assert!(state.with("main", |_| ()).is_none());
        state.stop_owned("main");
        assert_eq!(state.owner(), None);

        // Only the `preview_start` command starts a server: no other code calls `preview::start`.
        let needle = concat!("preview", "::start(");
        let sources = [
            ("lib.rs", include_str!("lib.rs")),
            ("fs.rs", include_str!("fs.rs")),
            ("net.rs", include_str!("net.rs")),
            ("play.rs", include_str!("play.rs")),
            ("scope.rs", include_str!("scope.rs")),
            ("watch.rs", include_str!("watch.rs")),
            ("windows.rs", include_str!("windows.rs")),
            ("about.rs", include_str!("about.rs")),
        ];
        for (name, text) in sources {
            assert!(!text.contains(needle), "{name} starts the preview server");
        }
        let here = include_str!("preview_cmd.rs");
        assert_eq!(here.matches(needle).count(), 1);
        let start = here.find("pub async fn preview_start(").unwrap();
        let end = here.find("pub async fn preview_stop(").unwrap();
        assert!((start..end).contains(&here.find(needle).unwrap()));
    }

    #[test]
    fn the_export_dialog_title_defaults_to_the_web_export() {
        assert_eq!(export_title(None), EXPORT_TITLE);
        assert_eq!(export_title(Some("  ")), EXPORT_TITLE);
        assert_eq!(
            export_title(Some("Export strings to folder")),
            "Export strings to folder"
        );
        assert_eq!(export_title(Some(&"x".repeat(500))).chars().count(), 100);
    }

    #[test]
    fn export_folders_must_be_empty_or_hold_an_earlier_export() {
        let dir = tempfile::tempdir().unwrap();
        assert!(export_folder_ok(dir.path()).unwrap(), "empty");

        std::fs::write(
            dir.path().join("bundle.json"),
            r#"{"format":"hmicraft.bundle","formatVersion":1}"#,
        )
        .unwrap();
        std::fs::write(dir.path().join("index.html"), "<!doctype html>").unwrap();
        assert!(export_folder_ok(dir.path()).unwrap(), "an earlier export");

        std::fs::write(dir.path().join("bundle.json"), r#"{"name":"x"}"#).unwrap();
        assert!(
            !export_folder_ok(dir.path()).unwrap(),
            "another bundle.json"
        );

        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join("notes.txt"), "private").unwrap();
        assert!(!export_folder_ok(other.path()).unwrap(), "other files");
        std::fs::create_dir(other.path().join("bundle.json")).unwrap();
        assert!(
            !export_folder_ok(other.path()).unwrap(),
            "a folder named bundle.json"
        );
    }

    #[test]
    fn qr_code_is_an_svg() {
        let svg = qr_svg("http://192.168.1.23:7420/?t=AAAAAAAAAAAAAAAAAAAAAA");
        assert!(svg.starts_with("<?xml") || svg.starts_with("<svg"));
        assert!(svg.contains("</svg>"));
    }
}
