//! The local server of the Claude link (spec 11 § 11.2): the Model Context Protocol's "Streamable
//! HTTP" transport, reduced to what a tools-only server needs.
//!
//! Off until the user starts it. It binds `127.0.0.1` only, has one route (`POST /mcp`) and hands
//! each JSON-RPC message to the editor's webview, which runs the protocol and the tools
//! (`src/agent/mcp.ts`) and answers with `agent_reply`. Nothing is interpreted here.
//!
//! Every request must carry the access token as `Authorization: Bearer …`. Web pages cannot use
//! the server even with a leaked token: a request with an `Origin` header is refused, and the
//! `Host` must be this server's own address (which stops DNS rebinding).

use std::collections::HashMap;
use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::Path;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::post;
use axum::Router;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State as TauriState, Webview};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::preview::{new_token, same};

/// Largest message accepted (an edit, or an SVG or CSV to import).
pub const MAX_BODY_BYTES: usize = 8 << 20;
/// Messages the webview may be working on at once.
pub const MAX_PENDING: usize = 16;
/// How long the webview may take for one message.
const REPLY_TIMEOUT: Duration = Duration::from_secs(180);

/// A message for the webview to answer.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct AgentMessage {
    pub id: u32,
    /// One JSON-RPC message, as received.
    pub text: String,
}

/// Receives [`AgentMessage`]s (the webview's channel in the app, a recorder in tests).
pub type MessageSink = Arc<dyn Fn(AgentMessage) + Send + Sync>;

/// State of one server run.
pub struct Shared {
    token: String,
    port: u16,
    sink: MessageSink,
    next_id: AtomicU32,
    /// `None` as the answer means there is nothing to send back (a notification).
    pending: Mutex<HashMap<u32, oneshot::Sender<Option<String>>>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl Shared {
    pub fn new(token: String, port: u16, sink: MessageSink) -> Self {
        Self {
            token,
            port,
            sink,
            next_id: AtomicU32::new(0),
            pending: Mutex::default(),
        }
    }

    /// The webview's answer to message `id`. False if nobody waits for it any more.
    pub fn reply(&self, id: u32, text: Option<String>) -> bool {
        lock(&self.pending)
            .remove(&id)
            .is_some_and(|tx| tx.send(text).is_ok())
    }

    /// Ends every waiting request (the server stops).
    fn drop_pending(&self) {
        lock(&self.pending).clear();
    }
}

/// Forgets a waiting request when its client goes away or it is answered.
struct Waiting<'a> {
    shared: &'a Shared,
    id: u32,
}

impl Drop for Waiting<'_> {
    fn drop(&mut self) {
        lock(&self.shared.pending).remove(&self.id);
    }
}

fn status(code: StatusCode, text: &'static str) -> Response {
    let mut r = (code, text).into_response();
    r.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    r
}

fn header_str<'a>(headers: &'a HeaderMap, name: &header::HeaderName) -> Option<&'a str> {
    headers.get(name).and_then(|v| v.to_str().ok())
}

/// True if the request is addressed to this server by its own address.
fn host_ok(headers: &HeaderMap, port: u16) -> bool {
    header_str(headers, &header::HOST).is_some_and(|h| {
        h.rsplit_once(':').is_some_and(|(name, p)| {
            (name == "127.0.0.1" || name.eq_ignore_ascii_case("localhost")) && p == port.to_string()
        })
    })
}

/// True if the request carries the token as `Authorization: Bearer <token>`.
fn bearer_ok(headers: &HeaderMap, token: &str) -> bool {
    !token.is_empty()
        && header_str(headers, &header::AUTHORIZATION)
            .and_then(|v| v.split_once(' '))
            .is_some_and(|(scheme, t)| {
                scheme.eq_ignore_ascii_case("bearer") && same(t.trim().as_bytes(), token.as_bytes())
            })
}

async fn guard(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    let headers = request.headers();
    if !host_ok(headers, shared.port) || headers.contains_key(header::ORIGIN) {
        return status(StatusCode::FORBIDDEN, "Only local programs may connect");
    }
    if !bearer_ok(headers, &shared.token) {
        return status(StatusCode::UNAUTHORIZED, "Missing or wrong access token");
    }
    next.run(request).await
}

async fn mcp(State(shared): State<Arc<Shared>>, headers: HeaderMap, body: Bytes) -> Response {
    let json = header_str(&headers, &header::CONTENT_TYPE)
        .is_some_and(|t| t.split(';').next().unwrap_or("").trim() == "application/json");
    if !json {
        return status(StatusCode::UNSUPPORTED_MEDIA_TYPE, "Send application/json");
    }
    let Ok(text) = String::from_utf8(body.to_vec()) else {
        return status(StatusCode::BAD_REQUEST, "The message is not UTF-8");
    };
    let (tx, rx) = oneshot::channel();
    let id = shared.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    {
        let mut pending = lock(&shared.pending);
        if pending.len() >= MAX_PENDING {
            return status(StatusCode::SERVICE_UNAVAILABLE, "Too many requests at once");
        }
        pending.insert(id, tx);
    }
    let _waiting = Waiting {
        shared: &shared,
        id,
    };
    (shared.sink)(AgentMessage { id, text });
    match tokio::time::timeout(REPLY_TIMEOUT, rx).await {
        Ok(Ok(Some(answer))) => {
            let mut r = answer.into_response();
            let h = r.headers_mut();
            h.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/json"),
            );
            h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            r
        }
        Ok(Ok(None)) => StatusCode::ACCEPTED.into_response(),
        Ok(Err(_)) => status(StatusCode::SERVICE_UNAVAILABLE, "HmiCraft disconnected"),
        Err(_) => status(StatusCode::GATEWAY_TIMEOUT, "HmiCraft did not answer"),
    }
}

async fn not_found() -> Response {
    status(StatusCode::NOT_FOUND, "Not found")
}

/// `POST /mcp` behind the guard; other methods get `405` (no event stream, no sessions).
pub fn router(shared: Arc<Shared>) -> Router {
    Router::new()
        .route("/mcp", post(mcp))
        .fallback(not_found)
        .layer(DefaultBodyLimit::max(MAX_BODY_BYTES))
        .layer(middleware::from_fn_with_state(shared.clone(), guard))
        .with_state(shared)
}

/// A running server.
pub struct Server {
    pub shared: Arc<Shared>,
    shutdown: Option<oneshot::Sender<()>>,
}

impl Server {
    pub fn stop(mut self) {
        self.shared.drop_pending();
        if let Some(tx) = self.shutdown.take() {
            let _ = tx.send(());
        }
    }
}

/// Starts the server on exactly `port` (clients keep the address in their settings, so it never
/// moves to another one). Port 0 picks a free one, for tests.
pub async fn start(port: u16, token: String, sink: MessageSink) -> io::Result<Server> {
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await?;
    let port = listener.local_addr()?.port();
    let shared = Arc::new(Shared::new(token, port, sink));
    let app = router(shared.clone());
    let (tx, rx) = oneshot::channel::<()>();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app)
            .with_graceful_shutdown(async {
                let _ = rx.await;
            })
            .await;
    });
    Ok(Server {
        shared,
        shutdown: Some(tx),
    })
}

// ---------------------------------------------------------------------------------- token

const TOKEN_FILE: &str = "agent-link.json";

#[derive(Deserialize, Serialize)]
struct TokenFile {
    token: String,
}

/// The access token kept in the app-data folder, so a connection set up once keeps working.
/// Created on first use; `renew` replaces it, which locks out everything that has the old one.
fn stored_token(dir: &Path, renew: bool) -> io::Result<String> {
    let path = dir.join(TOKEN_FILE);
    if !renew {
        let known = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<TokenFile>(&t).ok())
            .filter(|f| f.token.len() >= 22);
        if let Some(f) = known {
            return Ok(f.token);
        }
    }
    let token = new_token()?;
    let text = serde_json::to_string(&TokenFile {
        token: token.clone(),
    })?;
    std::fs::write(&path, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
    }
    Ok(token)
}

// ---------------------------------------------------------------------------------- commands

/// The running server and the editor window that owns it: an agent works on one project.
#[derive(Default)]
pub struct AgentState {
    server: Mutex<Option<(String, Server)>>,
}

impl AgentState {
    fn other_owner(&self, label: &str) -> bool {
        lock(&self.server).as_ref().is_some_and(|(o, _)| o != label)
    }

    /// Stops the server if window `owner` owns it (the user stopped it, or the window closed).
    pub fn stop_owned(&self, owner: &str) {
        let mut guard = lock(&self.server);
        if guard.as_ref().is_some_and(|(o, _)| o == owner) {
            if let Some((_, server)) = guard.take() {
                drop(guard);
                server.stop();
            }
        }
    }
}

const OTHER_WINDOW: &str = "Claude is connected to another HmiCraft window; stop it there first";

#[derive(Serialize)]
pub struct AgentInfo {
    /// `http://127.0.0.1:7430/mcp`
    url: String,
    token: String,
}

/// Starts the server for the calling window. A server it already runs is replaced (a reloaded
/// page, or a new token with `renew_token`).
#[tauri::command]
pub async fn agent_start(
    app: AppHandle,
    webview: Webview,
    state: TauriState<'_, AgentState>,
    port: u16,
    renew_token: bool,
    on_message: Channel<AgentMessage>,
) -> Result<AgentInfo, String> {
    let label = webview.label().to_owned();
    if state.other_owner(&label) {
        return Err(OTHER_WINDOW.to_owned());
    }
    if port < 1024 {
        return Err("Choose a port from 1024 to 65535".to_owned());
    }
    let dir = crate::recents::app_data(&app).ok_or("no app-data folder")?;
    let token = stored_token(&dir, renew_token)
        .map_err(|e| format!("Could not store the access token: {e}"))?;
    state.stop_owned(&label);
    let sink: MessageSink = Arc::new(move |m| {
        // The webview may be gone (reloaded); the request then times out.
        let _ = on_message.send(m);
    });
    let server = start_retrying(port, &token, &sink).await.map_err(|e| {
        if e.kind() == io::ErrorKind::AddrInUse {
            format!("Port {port} is used by another program. Choose another port, then connect Claude again with the new address.")
        } else {
            format!("Could not start the server on port {port}: {e}")
        }
    })?;
    let mut guard = lock(&state.server);
    if guard.is_some() {
        drop(guard);
        server.stop();
        return Err(OTHER_WINDOW.to_owned());
    }
    *guard = Some((label, server));
    Ok(AgentInfo {
        url: format!("http://127.0.0.1:{port}/mcp"),
        token,
    })
}

/// The server this window just stopped frees its port a moment later.
async fn start_retrying(port: u16, token: &str, sink: &MessageSink) -> io::Result<Server> {
    for _ in 0..20 {
        match start(port, token.to_owned(), sink.clone()).await {
            Err(e) if e.kind() == io::ErrorKind::AddrInUse => {
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            other => return other,
        }
    }
    start(port, token.to_owned(), sink.clone()).await
}

/// Stops the calling window's server.
#[tauri::command]
pub async fn agent_stop(webview: Webview, state: TauriState<'_, AgentState>) -> Result<(), String> {
    state.stop_owned(webview.label());
    Ok(())
}

/// Answers a message; `text` null when none is due. False if the client has gone.
#[tauri::command]
pub async fn agent_reply(
    webview: Webview,
    state: TauriState<'_, AgentState>,
    id: u32,
    text: Option<String>,
) -> Result<bool, String> {
    Ok(lock(&state.server)
        .as_ref()
        .filter(|(o, _)| o == webview.label())
        .is_some_and(|(_, s)| s.shared.reply(id, text)))
}

#[cfg(test)]
mod tests {
    use super::*;

    use axum::body::{to_bytes, Body};
    use tower::ServiceExt;

    const TOKEN: &str = "tok-abcdefghijklmnopqr";
    const PORT: u16 = 7430;

    /// A server whose webview answers `echo:<text>`, nothing for "quiet", never for "stuck".
    fn echo() -> (Router, Arc<Shared>, Arc<Mutex<Vec<String>>>) {
        let seen: Arc<Mutex<Vec<String>>> = Arc::default();
        let slot: Arc<Mutex<Option<Arc<Shared>>>> = Arc::default();
        let (log, me) = (seen.clone(), slot.clone());
        let sink: MessageSink = Arc::new(move |m| {
            log.lock().unwrap().push(m.text.clone());
            let shared = me.lock().unwrap().clone().unwrap();
            match m.text.as_str() {
                "stuck" => {}
                "quiet" => assert!(shared.reply(m.id, None)),
                t => assert!(shared.reply(m.id, Some(format!("echo:{t}")))),
            }
        });
        let shared = Arc::new(Shared::new(TOKEN.into(), PORT, sink));
        *slot.lock().unwrap() = Some(shared.clone());
        (router(shared.clone()), shared, seen)
    }

    fn request(method: &str, path: &str) -> axum::http::request::Builder {
        Request::builder()
            .method(method)
            .uri(path)
            .header(header::HOST, format!("127.0.0.1:{PORT}"))
            .header(header::CONTENT_TYPE, "application/json")
            .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"))
    }

    async fn send(app: &Router, r: axum::http::request::Builder, body: &str) -> (u16, String) {
        let res = app
            .clone()
            .oneshot(r.body(Body::from(body.to_owned())).unwrap())
            .await
            .unwrap();
        let code = res.status().as_u16();
        let bytes = to_bytes(res.into_body(), usize::MAX).await.unwrap();
        (code, String::from_utf8(bytes.to_vec()).unwrap())
    }

    #[tokio::test]
    async fn relays_messages_and_answers() {
        let (app, shared, seen) = echo();
        let (code, text) = send(&app, request("POST", "/mcp"), "{\"id\":1}").await;
        assert_eq!((code, text.as_str()), (200, "echo:{\"id\":1}"));
        let (code, text) = send(&app, request("POST", "/mcp"), "quiet").await;
        assert_eq!((code, text.as_str()), (202, ""));
        assert_eq!(seen.lock().unwrap().len(), 2);
        assert!(lock(&shared.pending).is_empty());
        assert!(!shared.reply(1, None), "an old id is unknown");
    }

    #[tokio::test]
    async fn refuses_other_methods_and_paths() {
        let (app, _, seen) = echo();
        for method in ["GET", "DELETE", "PUT", "OPTIONS"] {
            assert_eq!(send(&app, request(method, "/mcp"), "").await.0, 405);
        }
        for path in ["/", "/mcp/x", "/.well-known/oauth-protected-resource"] {
            assert_eq!(send(&app, request("POST", path), "x").await.0, 404);
        }
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn needs_the_token() {
        let (app, _, seen) = echo();
        for auth in [
            "",
            "Bearer",
            "Bearer ",
            "Bearer wrong",
            "Bearer tok-abcdefghijklmnopqrs",
            "Basic tok-abcdefghijklmnopqr",
            "tok-abcdefghijklmnopqr",
        ] {
            let r = Request::builder()
                .method("POST")
                .uri("/mcp")
                .header(header::HOST, format!("127.0.0.1:{PORT}"))
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, auth);
            assert_eq!(send(&app, r, "x").await.0, 401, "{auth}");
        }
        let query = Request::builder()
            .method("POST")
            .uri(format!("/mcp?t={TOKEN}"))
            .header(header::HOST, format!("127.0.0.1:{PORT}"))
            .header(header::CONTENT_TYPE, "application/json");
        assert_eq!(send(&app, query, "x").await.0, 401);
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn refuses_web_pages_and_foreign_hosts() {
        let (app, _, seen) = echo();
        for origin in [
            "https://example.com",
            "null",
            "http://127.0.0.1:7430",
            "http://localhost:1420",
        ] {
            let r = request("POST", "/mcp").header(header::ORIGIN, origin);
            assert_eq!(send(&app, r, "x").await.0, 403, "{origin}");
        }
        for host in [
            "evil.example:7430",
            "127.0.0.1",
            "127.0.0.1:80",
            "192.168.1.5:7430",
            "127.0.0.1.evil.example:7430",
            "",
        ] {
            let r = Request::builder()
                .method("POST")
                .uri("/mcp")
                .header(header::HOST, host)
                .header(header::CONTENT_TYPE, "application/json")
                .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"));
            assert_eq!(send(&app, r, "x").await.0, 403, "{host}");
        }
        assert!(seen.lock().unwrap().is_empty());
        let local = Request::builder()
            .method("POST")
            .uri("/mcp")
            .header(header::HOST, format!("localhost:{PORT}"))
            .header(header::CONTENT_TYPE, "application/json; charset=utf-8")
            .header(header::AUTHORIZATION, format!("bearer {TOKEN}"));
        assert_eq!(send(&app, local, "x").await.0, 200);
    }

    #[tokio::test]
    async fn checks_type_encoding_and_size() {
        let (app, _, seen) = echo();
        let plain = Request::builder()
            .method("POST")
            .uri("/mcp")
            .header(header::HOST, format!("127.0.0.1:{PORT}"))
            .header(header::CONTENT_TYPE, "text/plain")
            .header(header::AUTHORIZATION, format!("Bearer {TOKEN}"));
        assert_eq!(send(&app, plain, "x").await.0, 415);
        let binary = request("POST", "/mcp")
            .body(Body::from(vec![0xff, 0xfe]))
            .unwrap();
        assert_eq!(app.clone().oneshot(binary).await.unwrap().status(), 400);
        let large = "x".repeat(MAX_BODY_BYTES + 1);
        assert_eq!(send(&app, request("POST", "/mcp"), &large).await.0, 413);
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn limits_waiting_requests_and_forgets_lost_clients() {
        let (app, shared, _) = echo();
        let mut waiting = Vec::new();
        for _ in 0..MAX_PENDING {
            let app = app.clone();
            waiting.push(tokio::spawn(async move {
                send(&app, request("POST", "/mcp"), "stuck").await
            }));
        }
        while lock(&shared.pending).len() < MAX_PENDING {
            tokio::task::yield_now().await;
        }
        assert_eq!(send(&app, request("POST", "/mcp"), "x").await.0, 503);
        // The client goes away.
        waiting.pop().unwrap().abort();
        while lock(&shared.pending).len() == MAX_PENDING {
            tokio::task::yield_now().await;
        }
        assert_eq!(send(&app, request("POST", "/mcp"), "x").await.0, 200);
        // The server stops: the others end.
        shared.drop_pending();
        for w in waiting {
            assert_eq!(w.await.unwrap().0, 503);
        }
    }

    #[tokio::test]
    async fn listens_on_loopback_and_frees_the_port() {
        let sink: MessageSink = Arc::new(|_| {});
        let server = start(0, TOKEN.into(), sink.clone()).await.unwrap();
        let port = server.shared.port;
        let busy = start(port, TOKEN.into(), sink.clone()).await;
        assert_eq!(busy.err().unwrap().kind(), io::ErrorKind::AddrInUse);
        server.stop();
        let again = start_retrying(port, TOKEN, &sink).await.unwrap();
        assert_eq!(again.shared.port, port);
        again.stop();
    }

    #[test]
    fn the_token_is_kept_until_renewed() {
        let dir = tempfile::tempdir().unwrap();
        let a = stored_token(dir.path(), false).unwrap();
        assert_eq!(a.len(), 22);
        assert_eq!(stored_token(dir.path(), false).unwrap(), a);
        let b = stored_token(dir.path(), true).unwrap();
        assert_ne!(a, b);
        assert_eq!(stored_token(dir.path(), false).unwrap(), b);
        std::fs::write(dir.path().join(TOKEN_FILE), "{\"token\":\"short\"}").unwrap();
        assert_eq!(stored_token(dir.path(), false).unwrap().len(), 22);
    }
}
