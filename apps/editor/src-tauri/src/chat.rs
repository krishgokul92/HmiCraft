//! The chat panel's way to the Claude API (spec 11 § 11.7.1).
//!
//! The API key lives in the operating system's credential store and is only read here. The
//! webview sends a request body and two headers and gets the response back as events; it can
//! reach one address, `POST /v1/messages`, and never sees the key.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, CONTENT_TYPE};
use reqwest::{redirect, Client, StatusCode};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{State as TauriState, Webview};
use tokio::sync::oneshot;

const API: &str = "https://api.anthropic.com";
/// The newest version the key check needs; messages carry the SDK's own version.
const API_VERSION: &str = "2023-06-01";
/// Any model every key can see; its details cost nothing.
const CHECK_PATH: &str = "/v1/models/claude-opus-5-5";
const SERVICE: &str = "dev.hmicraft.editor";
const ACCOUNT: &str = "claude-api-key";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// Longest silence inside a reply; the API sends pings while Claude thinks.
const READ_TIMEOUT: Duration = Duration::from_secs(300);
/// The API takes 128 MB.
const MAX_BODY_BYTES: usize = 120 * 1024 * 1024;

const NO_KEY: &str = "No API key is stored";

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

// ---------------------------------------------------------------------------------- key

fn entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(SERVICE, ACCOUNT).map_err(store_error)
}

fn store_error(e: keyring::Error) -> String {
    // The error's text never holds the secret, but `BadEncoding` carries it as a value.
    match e {
        keyring::Error::BadEncoding(_) => "The stored API key is damaged; enter it again".into(),
        other => format!("The system's credential store did not answer: {other}"),
    }
}

/// Credential stores block (D-Bus on Linux, a prompt on macOS), so they run off the async threads.
async fn with_store<T: Send + 'static>(
    f: impl FnOnce(keyring::Entry) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || f(entry()?))
        .await
        .map_err(|e| e.to_string())?
}

async fn stored_key() -> Result<Option<String>, String> {
    with_store(|e| match e.get_password() {
        Ok(key) => Ok(Some(key)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(store_error(e)),
    })
    .await
}

/// The last four characters, to recognize a key by.
fn hint(key: &str) -> String {
    let n = key.chars().count();
    key.chars().skip(n.saturating_sub(4)).collect()
}

/// A key as it was typed or pasted: spaces around it go, everything else must fit.
fn clean_key(text: &str) -> Result<String, String> {
    let key = text.trim();
    let fits = key.starts_with("sk-ant-")
        && (20..=300).contains(&key.len())
        && key.bytes().all(|b| b.is_ascii_graphic());
    if fits {
        Ok(key.to_owned())
    } else {
        Err("This is not a Claude API key. A key starts with sk-ant-".to_owned())
    }
}

// ---------------------------------------------------------------------------------- requests

/// The address to send to. Debug builds may be pointed at a fake API on this computer, so the
/// panel can be tried without a key or costs; release builds always use Anthropic's.
fn base() -> String {
    #[cfg(debug_assertions)]
    if let Ok(url) = std::env::var("HMICRAFT_TEST_API") {
        if url.starts_with("http://127.0.0.1:") {
            return url;
        }
    }
    API.to_owned()
}

fn client(base: &str) -> Result<Client, String> {
    Client::builder()
        .user_agent(concat!("HmiCraft/", env!("CARGO_PKG_VERSION")))
        .redirect(redirect::Policy::none())
        .https_only(base.starts_with("https://"))
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .build()
        .map_err(|e| explain(&e))
}

/// A connection error in words: the innermost cause says what happened.
fn explain(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        return "Anthropic did not answer in time".to_owned();
    }
    let mut cause: &dyn std::error::Error = e;
    while let Some(next) = cause.source() {
        cause = next;
    }
    format!("Could not reach Anthropic: {cause}")
}

fn key_header(key: &str) -> Result<HeaderValue, String> {
    let mut v = HeaderValue::from_str(key).map_err(|_| "The API key is damaged".to_owned())?;
    v.set_sensitive(true);
    Ok(v)
}

/// What the webview may say about a request. Everything else is fixed here.
#[derive(Clone, Debug, Deserialize)]
pub struct ChatRequest {
    /// Chosen by the webview, to cancel the request by.
    id: u32,
    /// `anthropic-version`.
    version: String,
    /// `anthropic-beta`: names separated by commas; may be empty.
    beta: String,
    /// The JSON body.
    body: String,
}

fn request_headers(r: &ChatRequest, key: &str) -> Result<HeaderMap, String> {
    let plain = |s: &str| {
        s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-,. _".contains(&b))
    };
    if r.version.is_empty() || !plain(&r.version) || !plain(&r.beta) {
        return Err("Bad request headers".to_owned());
    }
    let value = |s: &str| HeaderValue::from_str(s).map_err(|e| e.to_string());
    let mut h = HeaderMap::new();
    h.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    h.insert("anthropic-version", value(&r.version)?);
    if !r.beta.is_empty() {
        h.insert("anthropic-beta", value(&r.beta)?);
    }
    h.insert("x-api-key", key_header(key)?);
    Ok(h)
}

/// The response, piece by piece: one `Head`, any number of `Data`, then `End` or `Error`.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ChatEvent {
    Head {
        status: u16,
        headers: Vec<(String, String)>,
    },
    Data {
        text: String,
    },
    End,
    Error {
        message: String,
    },
}

/// The response headers the SDK uses to retry and to report a request.
const PASSED_HEADERS: [&str; 5] = [
    "content-type",
    "request-id",
    "retry-after",
    "retry-after-ms",
    "x-should-retry",
];

/// Takes the complete characters out of `buf`; a character cut in half by the network stays.
fn take_text(buf: &mut Vec<u8>) -> String {
    let end = match std::str::from_utf8(buf) {
        Ok(_) => buf.len(),
        // Cut in half: wait for the rest. Otherwise not UTF-8 at all: pass it on, replaced.
        Err(e) if e.error_len().is_none() => e.valid_up_to(),
        Err(_) => buf.len(),
    };
    let rest = buf.split_off(end);
    let text = String::from_utf8_lossy(buf).into_owned();
    *buf = rest;
    text
}

/// Sends one message request and hands the response to `sink` as it arrives.
async fn stream(base: &str, key: &str, request: ChatRequest, sink: &(dyn Fn(ChatEvent) + Sync)) {
    let fail = |message: String| sink(ChatEvent::Error { message });
    if request.body.len() > MAX_BODY_BYTES {
        return fail("This chat has become too large to send; start a new one".to_owned());
    }
    let headers = match request_headers(&request, key) {
        Ok(h) => h,
        Err(e) => return fail(e),
    };
    let http = match client(base) {
        Ok(c) => c,
        Err(e) => return fail(e),
    };
    let sent = http
        .post(format!("{base}/v1/messages?beta=true"))
        .headers(headers)
        .body(request.body)
        .send()
        .await;
    let mut response = match sent {
        Ok(r) => r,
        Err(e) => return fail(explain(&e)),
    };
    sink(ChatEvent::Head {
        status: response.status().as_u16(),
        headers: PASSED_HEADERS
            .iter()
            .filter_map(|name| {
                let v = response.headers().get(*name)?.to_str().ok()?;
                Some(((*name).to_owned(), v.to_owned()))
            })
            .collect(),
    });
    let mut buf = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(bytes)) => {
                buf.extend_from_slice(&bytes);
                let text = take_text(&mut buf);
                if !text.is_empty() {
                    sink(ChatEvent::Data { text });
                }
            }
            Ok(None) => return sink(ChatEvent::End),
            Err(e) => return fail(explain(&e)),
        }
    }
}

/// Asks for a model's details, which is free, to see if Anthropic accepts the key.
async fn check_key(base: &str, key: &str) -> Result<(), String> {
    let response = client(base)?
        .get(format!("{base}{CHECK_PATH}"))
        .header("anthropic-version", API_VERSION)
        .header("x-api-key", key_header(key)?)
        .send()
        .await
        .map_err(|e| explain(&e))?;
    match response.status() {
        StatusCode::UNAUTHORIZED => {
            Err("Anthropic does not accept this key. Check that it is complete and active".into())
        }
        s if s.is_server_error() || s == StatusCode::TOO_MANY_REQUESTS => Err(format!(
            "Anthropic could not check the key (error {}). Try again",
            s.as_u16()
        )),
        // 403 and 404: a working key with limits of its own; a message says what is wrong.
        _ => Ok(()),
    }
}

// ---------------------------------------------------------------------------------- commands

/// The running requests of every window, by window and request id.
#[derive(Default)]
pub struct ChatState {
    running: Mutex<HashMap<(String, u32), oneshot::Sender<()>>>,
}

impl ChatState {
    /// Ends the requests of a window that closed.
    pub fn stop_owned(&self, owner: &str) {
        lock(&self.running).retain(|(label, _), _| label != owner);
    }
}

/// The end of the stored key, or null when there is none.
#[tauri::command]
pub async fn chat_key() -> Result<Option<String>, String> {
    Ok(stored_key().await?.map(|k| hint(&k)))
}

/// Checks a key with Anthropic and stores it. Returns its end.
#[tauri::command]
pub async fn chat_set_key(key: String) -> Result<String, String> {
    let key = clean_key(&key)?;
    check_key(&base(), &key).await?;
    let end = hint(&key);
    with_store(move |e| e.set_password(&key).map_err(store_error)).await?;
    Ok(end)
}

/// Removes the stored key.
#[tauri::command]
pub async fn chat_clear_key() -> Result<(), String> {
    with_store(|e| match e.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(store_error(e)),
    })
    .await
}

/// Sends a message request; resolves when the response has ended. `chat_cancel` ends it early.
#[tauri::command]
pub async fn chat_send(
    webview: Webview,
    state: TauriState<'_, ChatState>,
    request: ChatRequest,
    on_event: Channel<ChatEvent>,
) -> Result<(), String> {
    let slot = (webview.label().to_owned(), request.id);
    let (tx, rx) = oneshot::channel::<()>();
    lock(&state.running).insert(slot.clone(), tx);
    let sink = move |e: ChatEvent| {
        // The webview may be gone (reloaded).
        let _ = on_event.send(e);
    };
    let work = async {
        match stored_key().await {
            Ok(Some(key)) => stream(&base(), &key, request, &sink).await,
            Ok(None) => sink(ChatEvent::Error {
                message: NO_KEY.to_owned(),
            }),
            Err(message) => sink(ChatEvent::Error { message }),
        }
    };
    // Dropping the request closes its connection, so Anthropic stops writing.
    tokio::select! {
        () = work => {}
        _ = rx => {}
    }
    lock(&state.running).remove(&slot);
    Ok(())
}

#[tauri::command]
pub fn chat_cancel(webview: Webview, state: TauriState<'_, ChatState>, id: u32) {
    lock(&state.running).remove(&(webview.label().to_owned(), id));
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::{Body, Bytes};
    use axum::http::HeaderMap as AxumHeaders;
    use axum::response::{IntoResponse, Response};
    use axum::routing::{get, post};
    use axum::Router;
    use std::net::Ipv4Addr;
    use std::sync::Arc;
    use tokio::net::TcpListener;

    const KEY: &str = "sk-ant-test-0000000000000000wxyz";

    async fn serve(app: Router) -> String {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move { axum::serve(listener, app).await });
        format!("http://127.0.0.1:{port}")
    }

    fn request(body: &str) -> ChatRequest {
        ChatRequest {
            id: 1,
            version: "2026-10-21".into(),
            beta: "one-2026-01-01,two-2026-02-02".into(),
            body: body.into(),
        }
    }

    async fn collect(base: &str, request: ChatRequest) -> Vec<ChatEvent> {
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = {
            let events = events.clone();
            move |e| lock(&events).push(e)
        };
        stream(base, KEY, request, &sink).await;
        let got = lock(&events).clone();
        got
    }

    #[test]
    fn keys_are_cleaned_and_shown_by_their_end() {
        assert_eq!(clean_key(&format!("  {KEY}\r\n")).unwrap(), KEY);
        assert_eq!(hint(KEY), "wxyz");
        for bad in [
            "",
            "sk-ant-",
            "sk-proj-000000000000000000000",
            "sk-ant-00000000 0000000000",
        ] {
            assert!(clean_key(bad).is_err(), "{bad}");
        }
        assert!(clean_key(&format!("sk-ant-{}", "0".repeat(400))).is_err());
    }

    #[test]
    fn characters_cut_by_the_network_are_put_together() {
        let mut buf = "é".as_bytes()[..1].to_vec();
        assert_eq!(take_text(&mut buf), "");
        buf.extend_from_slice(&"é".as_bytes()[1..]);
        buf.extend_from_slice(b"!");
        assert_eq!(take_text(&mut buf), "é!");
        assert!(buf.is_empty());
        buf.extend_from_slice(&[b'a', 0xff, b'b']);
        assert_eq!(take_text(&mut buf), "a\u{fffd}b");
        assert!(buf.is_empty());
    }

    #[tokio::test]
    async fn the_shell_adds_the_key_and_passes_the_response_on() {
        let app = Router::new().route(
            "/v1/messages",
            post(|headers: AxumHeaders, body: Bytes| async move {
                let h = |n: &str| headers.get(n).map(|v| v.to_str().unwrap().to_owned());
                assert_eq!(h("x-api-key").as_deref(), Some(KEY));
                assert_eq!(h("anthropic-version").as_deref(), Some("2026-10-21"));
                assert_eq!(
                    h("anthropic-beta").as_deref(),
                    Some("one-2026-01-01,two-2026-02-02")
                );
                assert_eq!(h("content-type").as_deref(), Some("application/json"));
                assert!(h("origin").is_none());
                let parts = [
                    body,
                    Bytes::from_static(b" \xc3"),
                    Bytes::from_static(b"\xa9"),
                ];
                let chunks = futures_util::stream::iter(parts.map(Ok::<_, std::io::Error>));
                Response::builder()
                    .header("content-type", "text/event-stream")
                    .header("request-id", "req_1")
                    .header("set-cookie", "a=b")
                    .body(Body::from_stream(chunks))
                    .unwrap()
            }),
        );
        let events = collect(&serve(app).await, request("{}")).await;
        assert_eq!(
            events[0],
            ChatEvent::Head {
                status: 200,
                headers: vec![
                    ("content-type".into(), "text/event-stream".into()),
                    ("request-id".into(), "req_1".into()),
                ],
            }
        );
        assert_eq!(events.last(), Some(&ChatEvent::End));
        let text: String = events
            .iter()
            .filter_map(|e| match e {
                ChatEvent::Data { text } => Some(text.as_str()),
                _ => None,
            })
            .collect();
        assert_eq!(text, "{} é");
    }

    #[tokio::test]
    async fn errors_come_back_with_their_status_and_redirects_are_not_followed() {
        let app = Router::new().route(
            "/v1/messages",
            post(|body: String| async move {
                if body == "move" {
                    return (StatusCode::FOUND, [("location", "/elsewhere")], "").into_response();
                }
                (
                    StatusCode::TOO_MANY_REQUESTS,
                    [("retry-after", "7")],
                    "{\"type\":\"error\"}",
                )
                    .into_response()
            }),
        );
        let base = serve(app).await;
        let events = collect(&base, request("x")).await;
        let ChatEvent::Head { status, headers } = &events[0] else {
            panic!("no head: {events:?}");
        };
        assert_eq!(*status, 429);
        assert!(headers.contains(&("retry-after".into(), "7".into())));
        let events = collect(&base, request("move")).await;
        assert!(matches!(events[0], ChatEvent::Head { status: 302, .. }));
    }

    #[tokio::test]
    async fn a_dead_address_and_bad_headers_are_errors_in_words() {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        drop(listener);
        let events = collect(&base, request("{}")).await;
        let [ChatEvent::Error { message }] = events.as_slice() else {
            panic!("{events:?}");
        };
        assert!(
            message.starts_with("Could not reach Anthropic"),
            "{message}"
        );
        assert!(!message.contains(KEY));

        let mut bad = request("{}");
        bad.beta = "a\r\nx-evil: 1".into();
        let events = collect(&base, bad).await;
        assert!(matches!(events.as_slice(), [ChatEvent::Error { .. }]));
    }

    #[tokio::test]
    async fn only_a_key_anthropic_refuses_is_turned_away() {
        let app = Router::new().route(
            CHECK_PATH,
            get(|headers: AxumHeaders| async move {
                match headers.get("x-api-key").unwrap().to_str().unwrap() {
                    "good" => StatusCode::OK,
                    "limited" => StatusCode::FORBIDDEN,
                    "busy" => StatusCode::SERVICE_UNAVAILABLE,
                    _ => StatusCode::UNAUTHORIZED,
                }
            }),
        );
        let base = serve(app).await;
        assert!(check_key(&base, "good").await.is_ok());
        assert!(check_key(&base, "limited").await.is_ok());
        assert!(check_key(&base, "busy").await.unwrap_err().contains("503"));
        assert!(check_key(&base, "wrong")
            .await
            .unwrap_err()
            .contains("does not accept"));
    }

    #[test]
    fn a_closed_window_ends_only_its_own_requests() {
        let state = ChatState::default();
        let (a, mut a_end) = oneshot::channel();
        let (b, mut b_end) = oneshot::channel();
        lock(&state.running).insert(("main".into(), 1), a);
        lock(&state.running).insert(("editor-2".into(), 1), b);
        state.stop_owned("main");
        // Dropping the sender ends the request that waits on it.
        assert_eq!(a_end.try_recv(), Err(oneshot::error::TryRecvError::Closed));
        assert_eq!(b_end.try_recv(), Err(oneshot::error::TryRecvError::Empty));
    }
}
