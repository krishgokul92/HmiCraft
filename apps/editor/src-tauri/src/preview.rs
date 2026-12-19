//! On-device preview server (spec 08 § 8.4, 09 § 9.7).
//!
//! Off by default; the editor starts it per session (`preview_cmd`). It binds one chosen
//! address (a LAN interface, loopback, or `0.0.0.0` only when the user picks "All interfaces"),
//! on port 7420 or the next free one, and every route requires the 128-bit token of this run
//! (`?t=…`; otherwise `403`). The server is read-only: it serves what the editor hands it and
//! forwards WebSocket text frames between devices and the editor's webview, which runs the
//! protocol (08 § 8.3) for each device.
//!
//! Routes: `GET /` (player page), `GET /player/*` (player files), `GET /bundle.json`,
//! `GET /assets/<id>` (files of the opened project, with HTTP range support) and `WS /ws`
//! (at most 8 devices). Devices may only send the message types in [`DEVICE_MESSAGE_TYPES`];
//! anything else is dropped here.

use std::collections::{HashMap, VecDeque};
use std::io::{self, SeekFrom};
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, RwLock};

use axum::body::{Body, Bytes};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Path, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncSeekExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

/// Ports tried after the chosen one when it is taken.
pub const PORT_TRIES: u16 = 20;
/// Most devices connected at once (08 § 8.4).
pub const MAX_DEVICES: usize = 8;
/// Largest WebSocket message accepted from a device.
pub const MAX_MESSAGE_BYTES: usize = 8 << 20;
/// Versioned bundles kept for devices that are still loading (`/bundle.json?v=…`).
const BUNDLE_VERSIONS: usize = 16;

/// What a device may send (08 § 8.4, "Capability: read-only").
pub const DEVICE_MESSAGE_TYPES: [&str; 10] = [
    "hello", "ready", "log", "trace", "perf", "picked", "snapshot", "resync", "error", "pong",
];

/// Events for the editor's webview.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PreviewEvent {
    /// A device opened `/ws`.
    Connect {
        id: u32,
        address: String,
        #[serde(rename = "userAgent")]
        user_agent: String,
    },
    /// A protocol message from a device (JSON text, an allowed type).
    Message { id: u32, text: String },
    /// A device's connection closed.
    Disconnect { id: u32 },
}

/// Receives [`PreviewEvent`]s (the webview's channel in the app, a recorder in tests).
pub type EventSink = Arc<dyn Fn(PreviewEvent) + Send + Sync>;

#[derive(Clone)]
struct StaticFile {
    bytes: Bytes,
    mime: String,
}

/// A project file served at `/assets/<id>`.
#[derive(Clone, Debug)]
pub struct AssetFile {
    pub path: PathBuf,
    pub mime: String,
}

enum Outgoing {
    Text(String),
    Close,
}

/// State shared by the routes of one server run.
pub struct Shared {
    token: String,
    files: RwLock<HashMap<String, StaticFile>>,
    bundle_versions: Mutex<VecDeque<String>>,
    assets: RwLock<HashMap<String, AssetFile>>,
    devices: Mutex<HashMap<u32, mpsc::UnboundedSender<Outgoing>>>,
    next_id: AtomicU32,
    events: EventSink,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Shared {
    pub fn new(token: String, events: EventSink) -> Self {
        Self {
            token,
            files: RwLock::default(),
            bundle_versions: Mutex::default(),
            assets: RwLock::default(),
            devices: Mutex::default(),
            next_id: AtomicU32::new(0),
            events,
        }
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    /// Serves `bytes` at `/<path>` (`index.html` is `/`). `bundle.json?v=<n>` also becomes the
    /// latest `bundle.json`; the last few versions stay available for devices still loading.
    pub fn put_file(&self, path: &str, bytes: Vec<u8>, mime: &str) {
        let file = StaticFile {
            bytes: Bytes::from(bytes),
            mime: mime.to_owned(),
        };
        let mut files = self.files.write().unwrap_or_else(|e| e.into_inner());
        if let Some(version) = path.strip_prefix("bundle.json?v=") {
            files.insert("bundle.json".to_owned(), file.clone());
            let mut versions = lock(&self.bundle_versions);
            versions.retain(|v| v != version);
            versions.push_back(version.to_owned());
            while versions.len() > BUNDLE_VERSIONS {
                if let Some(old) = versions.pop_front() {
                    files.remove(&format!("bundle.json?v={old}"));
                }
            }
        }
        files.insert(path.to_owned(), file);
    }

    /// Replaces the asset table (`/assets/<id>`). Paths must already be checked (in scope).
    pub fn set_assets(&self, assets: HashMap<String, AssetFile>) {
        *self.assets.write().unwrap_or_else(|e| e.into_inner()) = assets;
    }

    fn file(&self, path: &str) -> Option<StaticFile> {
        self.files
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(path)
            .cloned()
    }

    /// Sends a text frame to a device. False if it is not connected.
    pub fn send(&self, id: u32, text: String) -> bool {
        lock(&self.devices)
            .get(&id)
            .is_some_and(|tx| tx.send(Outgoing::Text(text)).is_ok())
    }

    /// Closes a device's connection. False if it is not connected.
    pub fn disconnect(&self, id: u32) -> bool {
        match lock(&self.devices).remove(&id) {
            Some(tx) => {
                let _ = tx.send(Outgoing::Close);
                true
            }
            None => false,
        }
    }

    /// Number of connected devices.
    #[cfg(test)]
    pub fn device_count(&self) -> usize {
        lock(&self.devices).len()
    }

    /// Closes every device connection.
    pub fn close_all(&self) {
        for (_, tx) in lock(&self.devices).drain() {
            let _ = tx.send(Outgoing::Close);
        }
    }
}

// ---------------------------------------------------------------------------------- tokens

/// A new access token: 128 random bits, base64url without padding (22 characters).
pub fn new_token() -> io::Result<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
    Ok(base64url(&bytes))
}

fn base64url(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        let chars = chunk.len() + 1;
        for i in 0..chars {
            out.push(ALPHABET[((n >> (18 - 6 * i)) & 63) as usize] as char);
        }
    }
    out
}

/// The value of `key` in a query string (no percent-decoding: tokens and ids are URL-safe).
pub fn query_param<'a>(query: Option<&'a str>, key: &str) -> Option<&'a str> {
    query?.split('&').find_map(|pair| {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        (k == key).then_some(v)
    })
}

/// Compares in time independent of where the values differ.
pub fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// True if the request's `t` query parameter is the token.
pub fn token_ok(query: Option<&str>, token: &str) -> bool {
    !token.is_empty()
        && query_param(query, "t").is_some_and(|t| same(t.as_bytes(), token.as_bytes()))
}

// ---------------------------------------------------------------------------------- messages

#[derive(Deserialize)]
struct Head {
    #[serde(rename = "type")]
    kind: String,
}

/// True if a device's text frame is a protocol message of a type devices may send.
pub fn allowed_device_message(text: &str) -> bool {
    // An envelope is a JSON object (serde would also read a struct from an array).
    text.trim_start().starts_with('{')
        && serde_json::from_str::<Head>(text)
            .is_ok_and(|h| DEVICE_MESSAGE_TYPES.contains(&h.kind.as_str()))
}

// ---------------------------------------------------------------------------------- ranges

#[derive(Debug, PartialEq, Eq)]
pub enum RangeError {
    /// Not a single `bytes=` range we understand: serve the whole file.
    Ignored,
    /// Outside the file: `416`.
    Unsatisfiable,
}

/// Parses a `Range` header for a file of `len` bytes into an inclusive byte range.
pub fn parse_range(value: &str, len: u64) -> Result<(u64, u64), RangeError> {
    let spec = value
        .trim()
        .strip_prefix("bytes=")
        .ok_or(RangeError::Ignored)?;
    if spec.contains(',') {
        return Err(RangeError::Ignored);
    }
    let (start, end) = spec.split_once('-').ok_or(RangeError::Ignored)?;
    let (start, end) = (start.trim(), end.trim());
    let num = |s: &str| s.parse::<u64>().map_err(|_| RangeError::Ignored);
    if start.is_empty() {
        let suffix = num(end)?;
        if suffix == 0 || len == 0 {
            return Err(RangeError::Unsatisfiable);
        }
        return Ok((len.saturating_sub(suffix), len - 1));
    }
    let first = num(start)?;
    let last = if end.is_empty() { u64::MAX } else { num(end)? };
    if last < first {
        return Err(RangeError::Ignored);
    }
    if first >= len {
        return Err(RangeError::Unsatisfiable);
    }
    Ok((first, last.min(len - 1)))
}

// ---------------------------------------------------------------------------------- routes

fn with_headers(mut response: Response, mime: &str) -> Response {
    let h = response.headers_mut();
    if let Ok(v) = HeaderValue::from_str(mime) {
        h.insert(header::CONTENT_TYPE, v);
    }
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    h.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

fn status(code: StatusCode) -> Response {
    with_headers(code.into_response(), "text/plain; charset=utf-8")
}

fn serve(file: Option<StaticFile>) -> Response {
    match file {
        Some(f) => with_headers(f.bytes.into_response(), &f.mime),
        None => status(StatusCode::NOT_FOUND),
    }
}

async fn require_token(
    State(shared): State<Arc<Shared>>,
    request: Request,
    next: Next,
) -> Response {
    if token_ok(request.uri().query(), shared.token()) {
        next.run(request).await
    } else {
        status(StatusCode::FORBIDDEN)
    }
}

async fn index(State(shared): State<Arc<Shared>>) -> Response {
    serve(shared.file("index.html"))
}

async fn player_file(State(shared): State<Arc<Shared>>, Path(path): Path<String>) -> Response {
    serve(shared.file(&format!("player/{path}")))
}

async fn bundle(State(shared): State<Arc<Shared>>, uri: Uri) -> Response {
    let key = match query_param(uri.query(), "v") {
        Some(v) => format!("bundle.json?v={v}"),
        None => "bundle.json".to_owned(),
    };
    serve(shared.file(&key))
}

async fn asset(
    State(shared): State<Arc<Shared>>,
    Path(id): Path<String>,
    headers: HeaderMap,
) -> Response {
    let file = shared
        .assets
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .get(&id)
        .cloned();
    match file {
        Some(f) => serve_file(&f, headers.get(header::RANGE))
            .await
            .unwrap_or_else(|_| status(StatusCode::NOT_FOUND)),
        None => status(StatusCode::NOT_FOUND),
    }
}

/// Streams a file, or the byte range a `Range` header asks for (`206`).
async fn serve_file(file: &AssetFile, range: Option<&HeaderValue>) -> io::Result<Response> {
    let mut f = tokio::fs::File::open(&file.path).await?;
    let len = f.metadata().await?.len();
    let range = match range
        .and_then(|v| v.to_str().ok())
        .map(|v| parse_range(v, len))
    {
        Some(Ok(r)) => Some(r),
        Some(Err(RangeError::Unsatisfiable)) => {
            let mut r = status(StatusCode::RANGE_NOT_SATISFIABLE);
            if let Ok(v) = HeaderValue::from_str(&format!("bytes */{len}")) {
                r.headers_mut().insert(header::CONTENT_RANGE, v);
            }
            return Ok(r);
        }
        Some(Err(RangeError::Ignored)) | None => None,
    };
    let (code, start, count) = match range {
        Some((first, last)) => (StatusCode::PARTIAL_CONTENT, first, last - first + 1),
        None => (StatusCode::OK, 0, len),
    };
    if start > 0 {
        f.seek(SeekFrom::Start(start)).await?;
    }
    let body = Body::from_stream(tokio_util::io::ReaderStream::new(f.take(count)));
    let mut response = with_headers((code, body).into_response(), &file.mime);
    let h = response.headers_mut();
    h.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(count));
    if let Some((first, last)) = range {
        if let Ok(v) = HeaderValue::from_str(&format!("bytes {first}-{last}/{len}")) {
            h.insert(header::CONTENT_RANGE, v);
        }
    }
    Ok(response)
}

async fn ws(
    State(shared): State<Arc<Shared>>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> Response {
    let (tx, rx) = mpsc::unbounded_channel();
    let id = {
        let mut devices = lock(&shared.devices);
        if devices.len() >= MAX_DEVICES {
            return status(StatusCode::SERVICE_UNAVAILABLE);
        }
        let id = shared.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        devices.insert(id, tx);
        id
    };
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .chars()
        .take(512)
        .collect::<String>();
    let failed = shared.clone();
    upgrade
        .max_message_size(MAX_MESSAGE_BYTES)
        .max_frame_size(MAX_MESSAGE_BYTES)
        .on_failed_upgrade(move |_| {
            lock(&failed.devices).remove(&id);
        })
        .on_upgrade(move |socket| run_device(shared, id, rx, socket, peer.ip(), user_agent))
}

/// Relays one device's frames until either side closes.
async fn run_device(
    shared: Arc<Shared>,
    id: u32,
    mut rx: mpsc::UnboundedReceiver<Outgoing>,
    mut socket: WebSocket,
    address: IpAddr,
    user_agent: String,
) {
    (shared.events)(PreviewEvent::Connect {
        id,
        address: address.to_canonical().to_string(),
        user_agent,
    });
    loop {
        tokio::select! {
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(text))) => {
                    // Read-only (08 § 8.4): only the player's own message types pass.
                    if allowed_device_message(text.as_str()) {
                        (shared.events)(PreviewEvent::Message { id, text: text.as_str().to_owned() });
                    }
                }
                Some(Ok(Message::Close(_))) | Some(Err(_)) | None => break,
                // Binary frames are not part of the protocol; pings are answered by the library.
                Some(Ok(_)) => {}
            },
            outgoing = rx.recv() => match outgoing {
                Some(Outgoing::Text(text)) => {
                    if socket.send(Message::Text(text.into())).await.is_err() {
                        break;
                    }
                }
                Some(Outgoing::Close) | None => {
                    let _ = socket.send(Message::Close(None)).await;
                    break;
                }
            },
        }
    }
    lock(&shared.devices).remove(&id);
    (shared.events)(PreviewEvent::Disconnect { id });
}

async fn not_found() -> Response {
    status(StatusCode::NOT_FOUND)
}

/// All routes, every one behind the token check (08 § 8.4).
pub fn router(shared: Arc<Shared>) -> Router {
    Router::new()
        .route("/", get(index))
        .route("/player/{*path}", get(player_file))
        .route("/bundle.json", get(bundle))
        .route("/assets/{id}", get(asset))
        .route("/ws", get(ws))
        .fallback(not_found)
        .layer(middleware::from_fn_with_state(
            shared.clone(),
            require_token,
        ))
        .with_state(shared)
}

// ---------------------------------------------------------------------------------- server

/// A running server. Dropping it without [`Server::stop`] leaves it running.
pub struct Server {
    pub shared: Arc<Shared>,
    pub addr: SocketAddr,
    shutdown: Option<oneshot::Sender<()>>,
}

impl Server {
    /// Closes every device connection and stops listening.
    pub fn stop(mut self) {
        self.shared.close_all();
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
    }
}

/// Binds `ip` on `port`, or on the next free port (up to [`PORT_TRIES`] in all).
pub async fn bind_first_free(ip: IpAddr, port: u16) -> io::Result<TcpListener> {
    let mut last = None;
    for p in (0..PORT_TRIES).filter_map(|i| port.checked_add(i)) {
        match TcpListener::bind(SocketAddr::new(ip, p)).await {
            Ok(listener) => return Ok(listener),
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => last = Some(e),
            Err(e) => return Err(e),
        }
    }
    Err(last.unwrap_or_else(|| io::Error::new(io::ErrorKind::AddrInUse, "no free port")))
}

/// Starts a server on `ip` (port `port` or the next free one) with a new token.
pub async fn start(ip: IpAddr, port: u16, events: EventSink) -> io::Result<Server> {
    let listener = bind_first_free(ip, port).await?;
    let addr = listener.local_addr()?;
    let shared = Arc::new(Shared::new(new_token()?, events));
    let app = router(shared.clone());
    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async {
            let _ = rx.await;
        })
        .await;
    });
    Ok(Server {
        shared,
        addr,
        shutdown: Some(tx),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::Ipv4Addr;
    use std::time::Duration;

    use axum::body::to_bytes;
    use tokio::io::AsyncWriteExt;
    use tokio_tungstenite::tungstenite;
    use tower::ServiceExt;

    const LOOPBACK: IpAddr = IpAddr::V4(Ipv4Addr::LOCALHOST);

    fn recorder() -> (EventSink, Arc<Mutex<Vec<PreviewEvent>>>) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let sink = seen.clone();
        (Arc::new(move |e| sink.lock().unwrap().push(e)), seen)
    }

    fn shared() -> Arc<Shared> {
        let (sink, _) = recorder();
        let s = Arc::new(Shared::new("tok123".into(), sink));
        s.put_file("index.html", b"<!doctype html>".to_vec(), "text/html");
        s.put_file(
            "player/player-x.js",
            b"export{}".to_vec(),
            "text/javascript",
        );
        s
    }

    async fn get(app: Router, uri: &str, range: Option<&str>) -> Response {
        let mut req = Request::builder().uri(uri);
        if let Some(r) = range {
            req = req.header(header::RANGE, r);
        }
        app.oneshot(req.body(Body::empty()).unwrap()).await.unwrap()
    }

    async fn text(r: Response) -> String {
        String::from_utf8(to_bytes(r.into_body(), usize::MAX).await.unwrap().to_vec()).unwrap()
    }

    #[test]
    fn tokens_are_128_bit_url_safe_and_fresh() {
        let a = new_token().unwrap();
        let b = new_token().unwrap();
        assert_eq!(a.len(), 22);
        assert_ne!(a, b);
        assert!(a
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'));
        assert_eq!(base64url(b"Ma"), "TWE");
        assert_eq!(base64url(b"Man"), "TWFu");
        assert_eq!(base64url(&[0xfb, 0xff]), "-_8");
    }

    #[test]
    fn checks_the_token_parameter() {
        assert!(token_ok(Some("t=tok123"), "tok123"));
        assert!(token_ok(Some("v=2&t=tok123"), "tok123"));
        assert!(!token_ok(Some("t=tok12"), "tok123"));
        assert!(!token_ok(Some("t=tok1234"), "tok123"));
        assert!(!token_ok(Some("x=tok123"), "tok123"));
        assert!(!token_ok(None, "tok123"));
        assert!(!token_ok(Some("t="), ""));
        assert_eq!(query_param(Some("a=1&t=x&v"), "v"), Some(""));
    }

    #[test]
    fn filters_device_messages_to_the_read_only_set() {
        for t in DEVICE_MESSAGE_TYPES {
            assert!(allowed_device_message(&format!(
                r#"{{"v":1,"type":"{t}","seq":1,"re":null,"payload":{{}}}}"#
            )));
        }
        for t in [
            "init",
            "docPatch",
            "docSet",
            "control",
            "navigate",
            "dataOverride",
            "setOptions",
        ] {
            assert!(
                !allowed_device_message(&format!(r#"{{"v":1,"type":"{t}"}}"#)),
                "{t}"
            );
        }
        assert!(!allowed_device_message("not json"));
        assert!(!allowed_device_message(r#"{"payload":{}}"#));
        assert!(!allowed_device_message(r#"["hello"]"#));
    }

    #[test]
    fn parses_byte_ranges() {
        assert_eq!(parse_range("bytes=0-99", 1000), Ok((0, 99)));
        assert_eq!(parse_range("bytes=900-", 1000), Ok((900, 999)));
        assert_eq!(parse_range("bytes=-100", 1000), Ok((900, 999)));
        assert_eq!(parse_range("bytes=-5000", 1000), Ok((0, 999)));
        assert_eq!(parse_range("bytes=0-5000", 1000), Ok((0, 999)));
        assert_eq!(
            parse_range("bytes=1000-", 1000),
            Err(RangeError::Unsatisfiable)
        );
        assert_eq!(
            parse_range("bytes=-0", 1000),
            Err(RangeError::Unsatisfiable)
        );
        assert_eq!(parse_range("bytes=5-1", 1000), Err(RangeError::Ignored));
        assert_eq!(parse_range("bytes=0-1,5-6", 1000), Err(RangeError::Ignored));
        assert_eq!(parse_range("items=0-1", 1000), Err(RangeError::Ignored));
    }

    #[tokio::test]
    async fn every_route_requires_the_token() {
        let app = router(shared());
        for uri in [
            "/",
            "/player/player-x.js",
            "/bundle.json",
            "/assets/ast_x",
            "/ws",
            "/nope",
            "/?t=wrong",
            "/?token=tok123",
        ] {
            let r = get(app.clone(), uri, None).await;
            assert_eq!(r.status(), StatusCode::FORBIDDEN, "{uri}");
        }
        let r = get(app.clone(), "/?t=tok123", None).await;
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(text(r).await, "<!doctype html>");
        let r = get(app.clone(), "/player/player-x.js?t=tok123", None).await;
        assert_eq!(r.headers()[header::CONTENT_TYPE], "text/javascript");
        assert_eq!(
            get(app.clone(), "/player/none.js?t=tok123", None)
                .await
                .status(),
            404
        );
        assert_eq!(get(app, "/nope?t=tok123", None).await.status(), 404);
    }

    #[tokio::test]
    async fn serves_versioned_bundles() {
        let s = shared();
        let app = router(s.clone());
        assert_eq!(
            get(app.clone(), "/bundle.json?t=tok123", None)
                .await
                .status(),
            404
        );
        s.put_file("bundle.json?v=1", b"{\"v\":1}".to_vec(), "application/json");
        s.put_file("bundle.json?v=2", b"{\"v\":2}".to_vec(), "application/json");
        assert_eq!(
            text(get(app.clone(), "/bundle.json?t=tok123", None).await).await,
            "{\"v\":2}"
        );
        assert_eq!(
            text(get(app.clone(), "/bundle.json?t=tok123&v=1", None).await).await,
            "{\"v\":1}"
        );
        for v in 3..=20 {
            s.put_file(
                &format!("bundle.json?v={v}"),
                b"{}".to_vec(),
                "application/json",
            );
        }
        assert_eq!(
            get(app, "/bundle.json?v=1&t=tok123", None).await.status(),
            404
        );
    }

    #[tokio::test]
    async fn serves_assets_with_ranges() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("car.glb");
        let data: Vec<u8> = (0..=255u8).cycle().take(1000).collect();
        std::fs::write(&path, &data).unwrap();
        let s = shared();
        s.set_assets(HashMap::from([(
            "ast_car".to_owned(),
            AssetFile {
                path,
                mime: "model/gltf-binary".into(),
            },
        )]));
        let app = router(s);
        let r = get(app.clone(), "/assets/ast_car?t=tok123&v=3", None).await;
        assert_eq!(r.status(), StatusCode::OK);
        assert_eq!(r.headers()[header::ACCEPT_RANGES], "bytes");
        assert_eq!(r.headers()[header::CONTENT_TYPE], "model/gltf-binary");
        assert_eq!(
            to_bytes(r.into_body(), usize::MAX).await.unwrap().to_vec(),
            data
        );

        let r = get(app.clone(), "/assets/ast_car?t=tok123", Some("bytes=10-19")).await;
        assert_eq!(r.status(), StatusCode::PARTIAL_CONTENT);
        assert_eq!(r.headers()[header::CONTENT_RANGE], "bytes 10-19/1000");
        assert_eq!(r.headers()[header::CONTENT_LENGTH], "10");
        assert_eq!(
            to_bytes(r.into_body(), usize::MAX).await.unwrap().to_vec(),
            data[10..20]
        );

        let r = get(app.clone(), "/assets/ast_car?t=tok123", Some("bytes=-4")).await;
        assert_eq!(
            to_bytes(r.into_body(), usize::MAX).await.unwrap().to_vec(),
            data[996..]
        );

        let r = get(app.clone(), "/assets/ast_car?t=tok123", Some("bytes=2000-")).await;
        assert_eq!(r.status(), StatusCode::RANGE_NOT_SATISFIABLE);
        assert_eq!(r.headers()[header::CONTENT_RANGE], "bytes */1000");

        assert_eq!(
            get(app, "/assets/ast_other?t=tok123", None).await.status(),
            404
        );
    }

    /// A raw HTTP GET against a running server; returns the status line.
    async fn raw_get(addr: SocketAddr, path: &str) -> String {
        let mut stream = tokio::net::TcpStream::connect(addr).await.unwrap();
        stream
            .write_all(
                format!("GET {path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n").as_bytes(),
            )
            .await
            .unwrap();
        let mut out = String::new();
        stream.read_to_string(&mut out).await.unwrap();
        out.lines().next().unwrap_or("").to_owned()
    }

    async fn next_event(seen: &Arc<Mutex<Vec<PreviewEvent>>>, count: usize) -> Vec<PreviewEvent> {
        for _ in 0..200 {
            if seen.lock().unwrap().len() >= count {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        seen.lock().unwrap().clone()
    }

    #[tokio::test]
    async fn binds_the_next_free_port_and_rotates_the_token() {
        let (sink, _) = recorder();
        let blocker = TcpListener::bind((LOOPBACK, 0)).await.unwrap();
        let taken = blocker.local_addr().unwrap().port();
        let server = start(LOOPBACK, taken, sink.clone()).await.unwrap();
        assert_eq!(server.addr.ip(), LOOPBACK);
        assert_ne!(server.addr.port(), taken);
        assert!(server.addr.port() > taken && server.addr.port() < taken + PORT_TRIES);
        let token = server.shared.token().to_owned();
        let addr = server.addr;
        assert!(raw_get(addr, "/").await.contains("403"));
        assert!(raw_get(addr, &format!("/?t={token}")).await.contains("404"));
        server.stop();
        let again = start(LOOPBACK, addr.port(), sink).await.unwrap();
        assert_ne!(again.shared.token(), token, "re-enabling rotates the token");
        again.stop();
    }

    #[tokio::test]
    async fn relays_device_messages_filters_them_and_limits_devices() {
        let (sink, seen) = recorder();
        let server = start(LOOPBACK, 0, sink).await.unwrap();
        let url = format!("ws://{}/ws?t={}", server.addr, server.shared.token());

        // Without the token the upgrade is refused.
        let bad = tokio_tungstenite::connect_async(format!("ws://{}/ws", server.addr)).await;
        match bad {
            Err(tungstenite::Error::Http(r)) => assert_eq!(r.status(), 403),
            other => panic!("expected 403, got {other:?}"),
        }

        let (mut device, _) = tokio_tungstenite::connect_async(url.as_str())
            .await
            .unwrap();
        let events = next_event(&seen, 1).await;
        let PreviewEvent::Connect { id, address, .. } = events[0].clone() else {
            panic!("expected connect, got {events:?}");
        };
        assert_eq!(address, "127.0.0.1");

        use futures_util::{SinkExt, StreamExt};
        let hello = r#"{"v":1,"type":"hello","seq":1,"re":null,"payload":{}}"#;
        let init = r#"{"v":1,"type":"init","seq":2,"re":null,"payload":{}}"#;
        let perf = r#"{"v":1,"type":"perf","seq":3,"re":null,"payload":{"fps":60}}"#;
        device
            .send(tungstenite::Message::text(hello))
            .await
            .unwrap();
        device.send(tungstenite::Message::text(init)).await.unwrap();
        device
            .send(tungstenite::Message::binary(vec![1u8, 2, 3]))
            .await
            .unwrap();
        device.send(tungstenite::Message::text(perf)).await.unwrap();
        let events = next_event(&seen, 3).await;
        assert_eq!(
            events[1..],
            [
                PreviewEvent::Message {
                    id,
                    text: hello.into()
                },
                PreviewEvent::Message {
                    id,
                    text: perf.into()
                },
            ]
        );

        // Editor → device.
        assert!(server.shared.send(id, "{\"type\":\"ping\"}".into()));
        let got = device.next().await.unwrap().unwrap();
        assert_eq!(got.to_text().unwrap(), "{\"type\":\"ping\"}");

        // Eight devices at most.
        let mut others = Vec::new();
        for _ in 1..MAX_DEVICES {
            others.push(
                tokio_tungstenite::connect_async(url.as_str())
                    .await
                    .unwrap()
                    .0,
            );
        }
        assert_eq!(server.shared.device_count(), MAX_DEVICES);
        match tokio_tungstenite::connect_async(url.as_str()).await {
            Err(tungstenite::Error::Http(r)) => assert_eq!(r.status(), 503),
            other => panic!("expected 503, got {other:?}"),
        }

        // Per-device disconnect.
        assert!(server.shared.disconnect(id));
        let closed = tokio::time::timeout(Duration::from_secs(2), async {
            loop {
                match device.next().await {
                    Some(Ok(tungstenite::Message::Close(_))) | None | Some(Err(_)) => break,
                    Some(Ok(_)) => {}
                }
            }
        })
        .await;
        assert!(closed.is_ok());
        let events = next_event(&seen, MAX_DEVICES + 4).await;
        assert!(events.contains(&PreviewEvent::Disconnect { id }));

        // Stop sharing closes the rest.
        server.stop();
        for mut other in others {
            let done = tokio::time::timeout(Duration::from_secs(2), async {
                while let Some(Ok(m)) = other.next().await {
                    if m.is_close() {
                        break;
                    }
                }
            })
            .await;
            assert!(done.is_ok());
        }
    }
}
