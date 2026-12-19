//! File-system commands behind `TauriPlatform` (apps/editor/src/platform/tauri.ts).
//!
//! Every path goes through [`Scope::resolve`] first. Commands are `async` so file I/O runs on
//! the async runtime instead of blocking the UI thread.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::recents;
use crate::scope::{Access, FsError, FsResult, Scope};

/// Hard cap for a recursive listing, so a mistakenly picked huge folder fails fast.
const LIST_LIMIT: usize = 100_000;

/// Header with the target path of [`fs_write_binary_atomic`], percent-encoded
/// (`encodeURIComponent`) because header values are ASCII.
const PATH_HEADER: &str = "x-hmicraft-path";

/// Where "Open sample" copies the bundled sample project (the golden demo, spec 10 § 10.2),
/// inside the app-data folder. The editor may use the app-data folder anyway (09 § 9.7), so the
/// sample needs no folder dialog, and it never lands in the user's own folders unasked.
const SAMPLE_DIR: [&str; 2] = ["samples", "DriveDemo"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileEntry {
    path: String,
    name: String,
    is_dir: bool,
    size: u64,
    mtime_ms: f64,
}

#[derive(Deserialize)]
pub struct FileFilter {
    name: String,
    extensions: Vec<String>,
}

pub(crate) fn to_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// Shows the native folder dialog and grants access to the picked folder.
///
/// The dialog runs on the Rust side so the webview cannot grant itself access to arbitrary
/// paths.
#[tauri::command]
pub async fn pick_project_folder(
    app: AppHandle,
    scope: State<'_, Scope>,
) -> FsResult<Option<String>> {
    let mut dialog = app.dialog().file().set_title("Open project folder");
    if let Some(dir) = recents::last_parent(&app) {
        dialog = dialog.set_directory(dir);
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked
        .into_path()
        .map_err(|e| FsError::Other(e.to_string()))?;
    let root = dunce::canonicalize(path)?;
    grant_project(&app, &scope, &root)?;
    recents::remember(&app, &root);
    Ok(Some(to_string(&root)))
}

/// Grants file and asset-protocol access to a project folder.
pub(crate) fn grant_project(app: &AppHandle, scope: &Scope, root: &Path) -> FsResult<()> {
    scope.allow_dir(root.to_path_buf());
    app.asset_protocol_scope()
        .allow_directory(root, true)
        .map_err(|e| FsError::Other(e.to_string()))
}

/// Re-opens a recent project. Only folders the user picked in the dialog before are allowed,
/// so the webview cannot grant itself access to arbitrary folders (spec 09 § 9.7).
#[tauri::command]
pub async fn reopen_project_folder(
    app: AppHandle,
    scope: State<'_, Scope>,
    path: String,
) -> FsResult<Option<String>> {
    let Ok(root) = dunce::canonicalize(&path) else {
        return Ok(None);
    };
    if !root.is_dir() || !(is_sample(&app, &root) || recents::is_remembered(&app, &root)) {
        return Ok(None);
    }
    grant_project(&app, &scope, &root)?;
    Ok(Some(to_string(&root)))
}

/// Whether `root` is the copy of the bundled sample.
pub(crate) fn is_sample(app: &AppHandle, root: &Path) -> bool {
    sample_dir(app)
        .and_then(|d| dunce::canonicalize(d).ok())
        .is_some_and(|d| d == root)
}

fn sample_dir(app: &AppHandle) -> Option<PathBuf> {
    let data = recents::app_data(app)?;
    Some(SAMPLE_DIR.iter().fold(data, |p, part| p.join(part)))
}

/// The folder of the bundled sample project ([`SAMPLE_DIR`] in the app-data folder), created if
/// needed and granted like a picked project folder. The webview copies the sample's files there
/// through the usual scoped commands, then opens it.
#[tauri::command]
pub async fn sample_project_folder(app: AppHandle, scope: State<'_, Scope>) -> FsResult<String> {
    let dir = sample_dir(&app).ok_or_else(|| FsError::Other("no app-data folder".into()))?;
    fs::create_dir_all(&dir)?;
    let root = dunce::canonicalize(&dir)?;
    grant_project(&app, &scope, &root)?;
    Ok(to_string(&root))
}

/// Shows the native file dialog and grants access to the picked files only.
#[tauri::command]
pub async fn pick_files(
    app: AppHandle,
    scope: State<'_, Scope>,
    filters: Vec<FileFilter>,
) -> FsResult<Vec<String>> {
    let mut dialog = app.dialog().file();
    for f in &filters {
        let exts: Vec<&str> = f.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&f.name, &exts);
    }
    let Some(picked) = dialog.blocking_pick_files() else {
        return Ok(Vec::new());
    };
    let mut out = Vec::with_capacity(picked.len());
    for p in picked {
        let path = p.into_path().map_err(|e| FsError::Other(e.to_string()))?;
        let file = dunce::canonicalize(path)?;
        scope.allow_file(file.clone());
        out.push(to_string(&file));
    }
    Ok(out)
}

#[tauri::command]
pub async fn fs_read_text(scope: State<'_, Scope>, path: String) -> FsResult<String> {
    Ok(fs::read_to_string(scope.resolve(&path)?)?)
}

/// Returns raw bytes (an `ArrayBuffer` in the webview), not a JSON number array.
#[tauri::command]
pub async fn fs_read_binary(
    scope: State<'_, Scope>,
    path: String,
) -> FsResult<tauri::ipc::Response> {
    let bytes = fs::read(scope.resolve(&path)?)?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Writes a temp file in the same folder, flushes it, then renames it over the target (04 § 4.4).
#[tauri::command]
pub async fn fs_write_text_atomic(
    scope: State<'_, Scope>,
    path: String,
    text: String,
) -> FsResult<()> {
    write_text_atomic(&scope.resolve_for(&path, Access::Write)?, &text)
}

/// Binary counterpart of `fs_write_text_atomic` (fonts, images and models copied into projects,
/// web exports). The bytes are the raw request body, not a JSON array of numbers; the path is the
/// percent-encoded [`PATH_HEADER`].
#[tauri::command]
pub async fn fs_write_binary_atomic(scope: State<'_, Scope>, request: Request<'_>) -> FsResult<()> {
    let path = request
        .headers()
        .get(PATH_HEADER)
        .and_then(|v| v.to_str().ok());
    write_binary_request(&scope, path, request.body())
}

/// [`fs_write_binary_atomic`] on its parts: the path header's value and the request body.
fn write_binary_request(scope: &Scope, path: Option<&str>, body: &InvokeBody) -> FsResult<()> {
    let path = path
        .and_then(percent_decode)
        .ok_or_else(|| FsError::Other(format!("missing or malformed header {PATH_HEADER}")))?;
    let InvokeBody::Raw(bytes) = body else {
        return Err(FsError::Other("expected the file as raw bytes".into()));
    };
    write_bytes_atomic(&scope.resolve_for(&path, Access::Write)?, bytes)
}

/// Decodes `%XX` escapes as UTF-8 (the inverse of `encodeURIComponent`). None for a malformed
/// escape or bytes that are not UTF-8.
pub(crate) fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while let Some(&b) = bytes.get(i) {
        if b == b'%' {
            let hex = bytes.get(i + 1..i + 3)?;
            if !hex.iter().all(u8::is_ascii_hexdigit) {
                return None;
            }
            out.push(u8::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?);
            i += 3;
        } else {
            out.push(b);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

pub(crate) fn write_text_atomic(target: &Path, text: &str) -> FsResult<()> {
    write_bytes_atomic(target, text.as_bytes())
}

pub(crate) fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> FsResult<()> {
    let parent = target
        .parent()
        .ok_or_else(|| FsError::Other("the target has no parent folder".into()))?;
    let file_name = target
        .file_name()
        .ok_or_else(|| FsError::Other("the target has no file name".into()))?;
    fs::create_dir_all(parent)?;
    let tmp = parent.join(format!(
        ".{}.{}.tmp",
        file_name.to_string_lossy(),
        std::process::id()
    ));
    let written = (|| -> std::io::Result<()> {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        // `rename` replaces an existing target on Windows as well (MoveFileExW + REPLACE_EXISTING).
        fs::rename(&tmp, target)
    })();
    if let Err(e) = written {
        let _ = fs::remove_file(&tmp);
        return Err(e.into());
    }
    Ok(())
}

#[tauri::command]
pub async fn fs_copy_file(scope: State<'_, Scope>, from: String, to: String) -> FsResult<()> {
    let src = scope.resolve(&from)?;
    let dst = scope.resolve_for(&to, Access::Write)?;
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::copy(src, dst)?;
    Ok(())
}

#[tauri::command]
pub async fn fs_list(
    scope: State<'_, Scope>,
    dir: String,
    recursive: bool,
) -> FsResult<Vec<FileEntry>> {
    list_sorted(&scope.resolve_for(&dir, Access::List)?, recursive)
}

/// Lists `root` in the order `PlatformServices.fs.list` promises (types.ts, as `MemoryPlatform`
/// sorts): by path with forward slashes, compared like JavaScript strings (UTF-16 code units).
/// Native Windows paths would sort `a\b` after `a0` and `aB`, unlike `a/b`.
fn list_sorted(root: &Path, recursive: bool) -> FsResult<Vec<FileEntry>> {
    let mut out = Vec::new();
    list_into(root, recursive, &mut out)?;
    let root = to_string(root);
    out.sort_by_cached_key(|e| {
        let rel = e.path.strip_prefix(root.as_str()).unwrap_or(&e.path);
        rel.replace('\\', "/").encode_utf16().collect::<Vec<u16>>()
    });
    Ok(out)
}

fn list_into(dir: &Path, recursive: bool, out: &mut Vec<FileEntry>) -> FsResult<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        // Never follow links: they could point outside the granted folder.
        if file_type.is_symlink() {
            continue;
        }
        let meta = entry.metadata()?;
        let path = entry.path();
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map_or(0.0, |d| d.as_secs_f64() * 1000.0);
        out.push(FileEntry {
            path: to_string(&path),
            name: entry.file_name().to_string_lossy().into_owned(),
            is_dir: file_type.is_dir(),
            size: if file_type.is_dir() { 0 } else { meta.len() },
            mtime_ms,
        });
        if out.len() > LIST_LIMIT {
            return Err(FsError::TooManyEntries(LIST_LIMIT));
        }
        if recursive && file_type.is_dir() {
            list_into(&path, true, out)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn fs_rename(scope: State<'_, Scope>, from: String, to: String) -> FsResult<()> {
    let src = scope.resolve(&from)?;
    let dst = scope.resolve(&to)?;
    if let Some(parent) = dst.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(src, dst)?;
    Ok(())
}

/// Moves a file or folder to the OS trash. The editor never deletes permanently.
#[tauri::command]
pub async fn fs_trash(scope: State<'_, Scope>, path: String) -> FsResult<()> {
    let target = scope.resolve(&path)?;
    trash::delete(target).map_err(|e| FsError::Other(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn write_text_atomic_creates_folders_and_replaces_existing_files() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("screens").join("home.screen.json");

        write_text_atomic(&target, "{\"a\":1}\n").unwrap();
        write_text_atomic(&target, "{\"a\":2}\n").unwrap();

        assert_eq!(fs::read_to_string(&target).unwrap(), "{\"a\":2}\n");
        let leftovers: Vec<_> = fs::read_dir(target.parent().unwrap())
            .unwrap()
            .filter_map(Result::ok)
            .filter(|e| e.file_name().to_string_lossy().ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "temp files must not be left behind");
    }

    #[test]
    fn list_is_recursive_and_skips_nothing_but_links() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("a/b")).unwrap();
        fs::write(dir.path().join("a/b/c.json"), "{}").unwrap();
        fs::write(dir.path().join("x.json"), "{}").unwrap();

        let mut out = Vec::new();
        list_into(dir.path(), true, &mut out).unwrap();
        let mut names: Vec<_> = out.iter().map(|e| (e.name.clone(), e.is_dir)).collect();
        names.sort();
        assert_eq!(
            names,
            vec![
                ("a".to_string(), true),
                ("b".to_string(), true),
                ("c.json".to_string(), false),
                ("x.json".to_string(), false),
            ]
        );
    }

    #[test]
    fn list_sorts_by_forward_slash_paths_like_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join("screens")).unwrap();
        for f in [
            "screens/home.json",
            "screens.json",
            "screens0.json",
            "screensA.json",
        ] {
            fs::write(root.join(f), "{}").unwrap();
        }
        let rel: Vec<String> = list_sorted(&root, true)
            .unwrap()
            .iter()
            .map(|e| e.path[to_string(&root).len() + 1..].replace('\\', "/"))
            .collect();
        // '/' (0x2F) sorts before '0' and 'A'; a native '\' (0x5C) would sort after them.
        assert_eq!(
            rel,
            [
                "screens",
                "screens.json",
                "screens/home.json",
                "screens0.json",
                "screensA.json"
            ]
        );
    }

    #[test]
    fn percent_decoding_reverses_encode_uri_component() {
        assert_eq!(
            percent_decode("C%3A%2FUsers%2FJ%C3%BCrgen%2Fa%20b.png").as_deref(),
            Some("C:/Users/Jürgen/a b.png")
        );
        assert_eq!(
            percent_decode("/plain/path").as_deref(),
            Some("/plain/path")
        );
        for bad in ["%", "%4", "%zz", "%+1x", "%C3"] {
            assert_eq!(percent_decode(bad), None, "{bad}");
        }
    }

    #[test]
    fn binary_writes_take_a_raw_body_inside_the_scope_only() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        let scope = Scope::default();
        scope.allow_dir(root.join("project"));
        let target = root.join("project").join("assets").join("ü b.bin");
        let header = encode(&to_string(&target));
        let bytes: Vec<u8> = (0..=255).collect();

        write_binary_request(&scope, Some(&header), &InvokeBody::Raw(bytes.clone())).unwrap();
        assert_eq!(fs::read(&target).unwrap(), bytes);

        // A JSON body (the old `Array.from(bytes)` call) is refused.
        let json = InvokeBody::Json(serde_json::json!({ "bytes": [1, 2, 3] }));
        assert!(write_binary_request(&scope, Some(&header), &json).is_err());
        assert!(write_binary_request(&scope, None, &InvokeBody::Raw(vec![1])).is_err());
        // The scope still applies.
        let outside = encode(&to_string(&root.join("other.bin")));
        assert!(matches!(
            write_binary_request(&scope, Some(&outside), &InvokeBody::Raw(vec![1])),
            Err(FsError::OutOfScope(_))
        ));
        assert!(!root.join("other.bin").exists());
    }

    /// `encodeURIComponent` for the tests.
    fn encode(s: &str) -> String {
        s.bytes()
            .map(|b| {
                if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
                    (b as char).to_string()
                } else {
                    format!("%{b:02X}")
                }
            })
            .collect()
    }
}
