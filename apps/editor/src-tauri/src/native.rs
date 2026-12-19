//! HmiCraft Player from the editor (Docs/plans/native-engine.md, stage 6).
//!
//! - *Play native* starts the Windows program (`native/HmiCraftPlayer.exe` among the app's
//!   resources, made by `native/tools/player-exe.mjs`) on a package of the open project. The
//!   package goes to the app's cache folder; each editor window has at most one such program
//!   running, which ends with the window.
//! - *Deploy › Windows…* writes the program, the package, its settings (`player.cfg`) and the
//!   licenses of what the program contains into a folder the user picks: an empty one, or one
//!   holding an earlier deploy.
//! - *Deploy* of an integration kit (QNX, Android, another platform; Docs/plans/
//!   deployment-and-can.md § 3) writes the project's files the editor made, copies the engine in
//!   source and the template app from the resources (`native/kit`, made by
//!   `native/tools/kit-source.mjs`), and lets the program draw the reference frames of the check.
//!
//! Packages come as the raw request body, as in `fs_write_binary_atomic`; small texts come in
//! percent-encoded headers.

use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager, Runtime, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::fs::percent_decode;

const PLAYER: &str = "HmiCraftPlayer.exe";
const PACKAGE: &str = "project.hcpkg";
const CONFIG: &str = "player.cfg";
const NOTICES: &str = "NOTICES.txt";
const LICENSES: &str = "licenses";
/// Larger packages are refused (a package holds pictures and models already prepared).
const MOST_BYTES: usize = 1 << 30;
const MISSING: &str = "HmiCraft Player is not part of this build of the editor. Build it with \
                       `node native/tools/player-exe.mjs`, then build the editor again.";
const NOT_EMPTY: &str =
    "That folder is not empty. Choose an empty folder, or one that holds an earlier deploy.";
const KIT: &str = "kit";
/// Marks a folder as a kit of ours, so a later deploy may write there again.
const KIT_MARK: &str = ".hmicraft-kit";
const KIT_MISSING: &str = "The kit's engine source is not part of this build of the editor. \
                           Make it with `node native/tools/player-exe.mjs`, then build the editor \
                           again.";
/// How long the program may take to draw the reference frames.
const RECORD_LIMIT: Duration = Duration::from_secs(180);
const KIT_NOT_EMPTY: &str =
    "That folder is not empty. Choose an empty folder, or one that holds an earlier kit.";
/// What a kit's request may write at its top: the editor makes these from the project.
const KIT_OWNED_FILES: [&str; 4] = ["CMakeLists.txt", "README.md", "AGENTS.md", "CLAUDE.md"];
const KIT_OWNED_FOLDERS: [&str; 3] = ["data", "include", "engine"];

/// The running programs and the picked deploy folders, by window label.
#[derive(Default)]
pub struct NativeState {
    players: Mutex<HashMap<String, Child>>,
    folders: Mutex<HashMap<String, PathBuf>>,
}

impl NativeState {
    /// A window closed: its program ends, and its folder is forgotten.
    pub fn release(&self, label: &str) {
        if let Some(mut child) = self
            .players
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label)
        {
            let _ = child.kill();
            let _ = child.wait();
        }
        self.folders
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }
}

/// The folder with the program and its licenses among the app's resources.
fn player_folder<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    let dir = app.path().resource_dir().ok()?.join("native");
    dir.join(PLAYER).is_file().then_some(dir)
}

fn header(request: &Request<'_>, name: &str) -> Result<String, String> {
    match request.headers().get(name) {
        None => Ok(String::new()),
        Some(v) => v
            .to_str()
            .ok()
            .and_then(percent_decode)
            .ok_or_else(|| format!("malformed header {name}")),
    }
}

fn package(request: &Request<'_>) -> Result<Vec<u8>, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the package as raw bytes".into());
    };
    if bytes.is_empty() || bytes.len() > MOST_BYTES {
        return Err("the package is empty or too large".into());
    }
    Ok(bytes.clone())
}

/// Whether *Play native* and *Deploy* can work: the program is there, and for Play the computer
/// runs Windows; for a kit also its engine source and template.
#[tauri::command]
pub fn native_available(app: AppHandle) -> (bool, bool, bool) {
    let folder = player_folder(&app);
    let present = folder.is_some();
    let kit = folder.is_some_and(|f| kit_source_ok(&f.join(KIT)));
    (present && cfg!(windows), present, kit)
}

/// The engine source and template a kit copies: `engine/`, `include/` and `app/`.
fn kit_source_ok(source: &Path) -> bool {
    ["engine", "include", "app"]
        .iter()
        .all(|part| source.join(part).is_dir())
}

/// Starts the program on the package in the request body. Headers `x-hmicraft-screen`, `-device`,
/// `-locale` and `-theme` choose what it shows. A program this window started before ends first.
#[tauri::command]
pub fn native_play(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, NativeState>,
    request: Request<'_>,
) -> Result<(), String> {
    let folder = player_folder(&app).ok_or(MISSING)?;
    if !cfg!(windows) {
        return Err("HmiCraft Player runs on Windows only.".into());
    }
    let bytes = package(&request)?;
    let cache = app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("native-play");
    std::fs::create_dir_all(&cache).map_err(|e| e.to_string())?;
    let label = window.label().to_owned();
    let mut players = state.players.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut old) = players.remove(&label) {
        let _ = old.kill();
        let _ = old.wait();
    }
    let file = cache.join(format!("{}.hcpkg", safe_name(&label, "play")));
    std::fs::write(&file, &bytes).map_err(|e| format!("cannot write the package: {e}"))?;
    let mut command = Command::new(folder.join(PLAYER));
    // Data feeds connect, as they do in Play in the editor (08 § 8.5).
    command.arg(&file).arg("--feeds");
    for (name, option) in [
        ("x-hmicraft-screen", "--screen"),
        ("x-hmicraft-device", "--device"),
        ("x-hmicraft-locale", "--locale"),
        ("x-hmicraft-theme", "--theme"),
    ] {
        let value = header(&request, name)?;
        if !value.is_empty() {
            command.arg(option).arg(value);
        }
    }
    let child = command
        .spawn()
        .map_err(|e| format!("HmiCraft Player cannot start: {e}"))?;
    players.insert(label, child);
    Ok(())
}

/// Ends the program this window started, if it still runs.
#[tauri::command]
pub fn native_stop(window: WebviewWindow, state: State<'_, NativeState>) {
    if let Some(mut child) = state
        .players
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(window.label())
    {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// True if `dir` may take a deploy: it is empty, or holds an earlier one (a package and settings
/// of ours, and nothing else but programs, notices and licenses).
fn deploy_folder_ok(dir: &Path) -> std::io::Result<bool> {
    let mut earlier = false;
    for entry in std::fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let kind = entry.file_type()?;
        if name == PACKAGE && kind.is_file() {
            earlier = true;
        } else if name == LICENSES && kind.is_dir() {
        } else if !(kind.is_file()
            && (name == CONFIG || name == NOTICES || name.to_ascii_lowercase().ends_with(".exe")))
        {
            return Ok(false);
        }
    }
    let empty = std::fs::read_dir(dir)?.next().is_none();
    Ok(empty || earlier)
}

/// The folder of the desktop smoke test, in debug builds only: a test cannot use the dialog.
/// A kit goes to a folder of its own beside it (`<folder>-kit`).
fn test_folder(kit: bool) -> Option<PathBuf> {
    #[cfg(debug_assertions)]
    if let Ok(dir) = std::env::var("HMICRAFT_TEST_DEPLOY_FOLDER") {
        let dir = if kit { format!("{dir}-kit") } else { dir };
        if std::fs::create_dir_all(&dir).is_ok() {
            return Some(PathBuf::from(dir));
        }
    }
    #[cfg(not(debug_assertions))]
    let _ = kit;
    None
}

/// Shows the folder dialog for a deploy. The folder is remembered for this window's next
/// [`native_deploy`]; nothing else may be done there.
/// `kit`: for an integration kit, whose folder rules differ ([`kit_folder_ok`]); `title`: the
/// dialog's title.
#[tauri::command]
pub async fn native_pick_deploy_folder(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, NativeState>,
    kit: Option<bool>,
    title: Option<String>,
) -> Result<Option<String>, String> {
    let kit = kit.unwrap_or(false);
    let path = match test_folder(kit) {
        Some(dir) => dir,
        None => {
            let title = title.unwrap_or_else(|| "Deploy for Windows to folder".into());
            let Some(picked) = app.dialog().file().set_title(title).blocking_pick_folder() else {
                return Ok(None);
            };
            picked.into_path().map_err(|e| e.to_string())?
        }
    };
    let root = dunce::canonicalize(path).map_err(|e| e.to_string())?;
    let ok = if kit {
        kit_folder_ok(&root).map_err(|e| e.to_string())?
    } else {
        deploy_folder_ok(&root).map_err(|e| e.to_string())?
    };
    if !ok {
        return Err(if kit { KIT_NOT_EMPTY } else { NOT_EMPTY }.into());
    }
    state
        .folders
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(window.label().to_owned(), root.clone());
    Ok(Some(root.to_string_lossy().into_owned()))
}

/// A file name of letters, digits, spaces, `-`, `_` and `.`, or `fallback`.
fn safe_name(name: &str, fallback: &str) -> String {
    let clean: String = name
        .chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.'))
        .take(80)
        .collect();
    let clean = clean.trim().trim_matches('.').to_owned();
    if clean.is_empty() {
        fallback.to_owned()
    } else {
        clean
    }
}

/// Writes the deploy into the folder this window picked last: `<name>.exe`, `project.hcpkg`,
/// `player.cfg` (header `x-hmicraft-config`), `NOTICES.txt` and `licenses/`. Programs of an
/// earlier deploy go. Returns the files written.
#[tauri::command]
pub fn native_deploy(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, NativeState>,
    request: Request<'_>,
) -> Result<Vec<String>, String> {
    let folder = player_folder(&app).ok_or(MISSING)?;
    let dir = state
        .folders
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(window.label())
        .cloned()
        .ok_or("Pick a folder first")?;
    if !deploy_folder_ok(&dir).map_err(|e| e.to_string())? {
        return Err(NOT_EMPTY.into());
    }
    let bytes = package(&request)?;
    let name = safe_name(&header(&request, "x-hmicraft-name")?, "HmiCraftPlayer");
    let config = header(&request, "x-hmicraft-config")?;
    write_deploy(&folder, &dir, &name, &bytes, &config).map_err(|e| e.to_string())
}

fn write_deploy(
    from: &Path,
    dir: &Path,
    name: &str,
    package: &[u8],
    config: &str,
) -> std::io::Result<Vec<String>> {
    for entry in std::fs::read_dir(dir)? {
        let path = entry?.path();
        let exe = path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"));
        if exe && path.is_file() {
            std::fs::remove_file(&path)?;
        }
    }
    let mut written = Vec::new();
    let mut put = |path: PathBuf, bytes: &[u8]| -> std::io::Result<()> {
        let part = path.with_extension("part");
        std::fs::write(&part, bytes)?;
        std::fs::rename(&part, &path)?;
        written.push(path.to_string_lossy().into_owned());
        Ok(())
    };
    put(
        dir.join(format!("{name}.exe")),
        &std::fs::read(from.join(PLAYER))?,
    )?;
    put(dir.join(PACKAGE), package)?;
    put(dir.join(CONFIG), config.as_bytes())?;
    if from.join(NOTICES).is_file() {
        put(dir.join(NOTICES), &std::fs::read(from.join(NOTICES))?)?;
    }
    let licenses = from.join(LICENSES);
    if licenses.is_dir() {
        std::fs::create_dir_all(dir.join(LICENSES))?;
        for entry in std::fs::read_dir(&licenses)? {
            let path = entry?.path();
            if let (true, Some(file)) = (path.is_file(), path.file_name()) {
                put(dir.join(LICENSES).join(file), &std::fs::read(&path)?)?;
            }
        }
    }
    Ok(written)
}

/// True if `dir` may take a kit: it is empty, or holds an earlier kit (its mark).
fn kit_folder_ok(dir: &Path) -> std::io::Result<bool> {
    if dir.join(KIT_MARK).is_file() {
        return Ok(true);
    }
    Ok(std::fs::read_dir(dir)?.next().is_none())
}

/// A path the editor may write in a kit: plain names below `data/` or `include/`, or one of the
/// files at the top.
fn kit_path_ok(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    let plain = parts.iter().all(|p| {
        !p.is_empty()
            && *p != "."
            && *p != ".."
            && p.len() <= 120
            && p.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    });
    plain
        && match parts.as_slice() {
            [file] => KIT_OWNED_FILES.contains(file),
            [first, ..] => *first == "data" || *first == "include",
            [] => false,
        }
}

/// The files of a kit's request body, one after the other: the path's length (u32, little
/// endian), the path (UTF-8, `/` between folders), the size (u64) and the bytes.
fn kit_entries(body: &[u8]) -> Result<Vec<(String, Vec<u8>)>, String> {
    fn take<'a>(body: &'a [u8], at: &mut usize, n: usize) -> Result<&'a [u8], String> {
        let end = at.checked_add(n).filter(|&e| e <= body.len());
        let end = end.ok_or("the kit's files are cut short")?;
        let part = &body[*at..end];
        *at = end;
        Ok(part)
    }
    let mut out = Vec::new();
    let mut at = 0usize;
    while at < body.len() {
        let len = take(body, &mut at, 4)?;
        let len = u32::from_le_bytes(len.try_into().map_err(|_| "bad length")?) as usize;
        let path = take(body, &mut at, len)?.to_vec();
        let path = String::from_utf8(path).map_err(|_| "a path is not UTF-8")?;
        if !kit_path_ok(&path) {
            return Err(format!("not a path of a kit: {path}"));
        }
        let size = take(body, &mut at, 8)?;
        let size = u64::from_le_bytes(size.try_into().map_err(|_| "bad size")?);
        let size = usize::try_from(size).map_err(|_| "a file is too large")?;
        out.push((path, take(body, &mut at, size)?.to_vec()));
    }
    Ok(out)
}

fn copy_tree(from: &Path, to: &Path, written: &mut usize) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let path = entry.path();
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_tree(&path, &target, written)?;
        } else {
            std::fs::copy(&path, &target)?;
            *written += 1;
        }
    }
    Ok(())
}

/// Writes a kit into `dir`. What HmiCraft owns of an earlier kit goes first (`data/`,
/// `include/`, `engine/` and the files at the top); `app/` stays if it is there, since it may
/// hold a port. Returns how many files were written, and whether `app/` was kept.
fn write_kit(
    source: &Path,
    dir: &Path,
    files: &[(String, Vec<u8>)],
) -> std::io::Result<(usize, bool)> {
    // The mark first: a deploy that fails half way may be done again into the same folder.
    std::fs::write(
        dir.join(KIT_MARK),
        "Made by HmiCraft. A later deploy may write here again: it replaces data/, include/, \
         engine/, app/common/ and the files at the top, and keeps the rest of app/.\n",
    )?;
    for folder in KIT_OWNED_FOLDERS {
        let path = dir.join(folder);
        if path.is_dir() {
            std::fs::remove_dir_all(&path)?;
        }
    }
    for file in KIT_OWNED_FILES {
        let path = dir.join(file);
        if path.is_file() {
            std::fs::remove_file(&path)?;
        }
    }
    let mut written = 0;
    copy_tree(&source.join("engine"), &dir.join("engine"), &mut written)?;
    copy_tree(&source.join("include"), &dir.join("include"), &mut written)?;
    let kept = dir.join("app").exists();
    if kept {
        // app/ is the team's after the first deploy, but its common/ (settings, the check, PNG)
        // must match this engine and frames.txt.
        let common = dir.join("app").join("common");
        if common.is_dir() {
            std::fs::remove_dir_all(&common)?;
        }
        copy_tree(&source.join("app").join("common"), &common, &mut written)?;
    } else {
        copy_tree(&source.join("app"), &dir.join("app"), &mut written)?;
    }
    for (path, bytes) in files {
        let target = path
            .split('/')
            .fold(dir.to_path_buf(), |p, part| p.join(part));
        if let Some(parent) = target.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(&target, bytes)?;
        written += 1;
    }
    Ok((written, kept))
}

/// Lets the program draw the reference frames listed in `<package folder>/check/frames.txt`.
/// Returns its report, a line per frame.
fn record_frames(player: &Path, package: &Path) -> Result<Vec<String>, String> {
    let mut child = Command::new(player)
        .arg(package)
        .arg("--record-check")
        .arg("--quiet")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("HmiCraft Player cannot start: {e}"))?;
    let read = |mut pipe: Box<dyn Read + Send>| {
        std::thread::spawn(move || {
            let mut text = String::new();
            let _ = pipe.read_to_string(&mut text);
            text
        })
    };
    let out = child.stdout.take().map(|p| read(Box::new(p)));
    let err = child.stderr.take().map(|p| read(Box::new(p)));
    let started = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            break status;
        }
        if started.elapsed() > RECORD_LIMIT {
            let _ = child.kill();
            let _ = child.wait();
            return Err("HmiCraft Player took too long to draw the reference frames.".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let out = out.and_then(|t| t.join().ok()).unwrap_or_default();
    let err = err.and_then(|t| t.join().ok()).unwrap_or_default();
    if !status.success() {
        let why = if err.trim().is_empty() {
            out.trim()
        } else {
            err.trim()
        };
        return Err(format!("The reference frames could not be drawn: {why}"));
    }
    Ok(out.lines().map(str::to_owned).collect())
}

/// What a kit's deploy did.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KitWritten {
    files: usize,
    app_kept: bool,
    frames: usize,
}

/// Writes an integration kit into the folder this window picked last: the project's files in
/// the request body ([`kit_entries`]), the engine in source and the template app, then the
/// reference frames, drawn by HmiCraft Player.
#[tauri::command]
pub async fn native_deploy_kit(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, NativeState>,
    request: Request<'_>,
) -> Result<KitWritten, String> {
    let folder = player_folder(&app).ok_or(MISSING)?;
    let source = folder.join(KIT);
    if !kit_source_ok(&source) {
        return Err(KIT_MISSING.into());
    }
    let dir = state
        .folders
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(window.label())
        .cloned()
        .ok_or("Pick a folder first")?;
    if !kit_folder_ok(&dir).map_err(|e| e.to_string())? {
        return Err(KIT_NOT_EMPTY.into());
    }
    let InvokeBody::Raw(body) = request.body() else {
        return Err("expected the kit's files as raw bytes".into());
    };
    if body.len() > MOST_BYTES {
        return Err("the kit's files are too large".into());
    }
    let files = kit_entries(body)?;
    let package = files
        .iter()
        .map(|(p, _)| p.clone())
        .find(|p| p.starts_with("data/") && p.ends_with(".hcpkg") && p.matches('/').count() == 1)
        .ok_or("the kit has no package")?;
    tauri::async_runtime::spawn_blocking(move || {
        let (written, app_kept) = write_kit(&source, &dir, &files).map_err(|e| e.to_string())?;
        let package = package.split('/').fold(dir.clone(), |p, part| p.join(part));
        let lines = record_frames(&folder.join(PLAYER), &package)?;
        let frames = lines.iter().filter(|l| l.starts_with("recorded ")).count();
        Ok(KitWritten {
            files: written + frames,
            app_kept,
            frames,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(path: &str, bytes: &[u8]) -> Vec<u8> {
        let mut out = (path.len() as u32).to_le_bytes().to_vec();
        out.extend_from_slice(path.as_bytes());
        out.extend_from_slice(&(bytes.len() as u64).to_le_bytes());
        out.extend_from_slice(bytes);
        out
    }

    #[test]
    fn reads_a_kits_files_and_refuses_paths_outside_it() {
        let mut body = entry("README.md", b"# Kit");
        body.extend(entry("data/check/frames.txt", b"frame a s 1 1 1 0"));
        let files = kit_entries(&body).unwrap();
        assert_eq!(files.len(), 2);
        assert_eq!(files[1].0, "data/check/frames.txt");
        assert_eq!(files[1].1, b"frame a s 1 1 1 0");
        for bad in [
            "../x",
            "data/../x",
            "/data/x",
            "engine/x.cpp",
            "app/app.cpp",
            "data//x",
            "data\\x",
            "notes.txt",
        ] {
            assert!(kit_entries(&entry(bad, b"x")).is_err(), "{bad}");
        }
        // Cut short.
        let cut = &body[..body.len() - 3];
        assert!(kit_entries(cut).is_err());
    }

    #[test]
    fn writes_a_kit_and_keeps_the_app_of_an_earlier_one() {
        let source = tempfile::tempdir().unwrap();
        for (path, text) in [
            ("engine/CMakeLists.txt", "engine"),
            ("include/artz_engine.h", "h"),
            ("app/app.cpp", "template"),
            ("app/common/check.cpp", "check 2"),
        ] {
            let p = source.path().join(path);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, text).unwrap();
        }
        let dir = tempfile::tempdir().unwrap();
        assert!(kit_folder_ok(dir.path()).unwrap());
        let files = vec![
            ("README.md".to_owned(), b"one".to_vec()),
            ("data/A.hcpkg".to_owned(), b"pkg".to_vec()),
        ];
        assert!(source.path().join("app/common").is_dir());
        let (written, kept) = write_kit(source.path(), dir.path(), &files).unwrap();
        assert_eq!((written, kept), (6, false));
        assert!(kit_folder_ok(dir.path()).unwrap());
        // A port of the app, an old copy of HmiCraft's common part, and a file of the earlier
        // design.
        std::fs::write(dir.path().join("app/app.cpp"), "ported").unwrap();
        std::fs::write(dir.path().join("app/common/check.cpp"), "check 1").unwrap();
        std::fs::write(dir.path().join("data/old.png"), "old").unwrap();
        let files = vec![("README.md".to_owned(), b"two".to_vec())];
        let (_, kept) = write_kit(source.path(), dir.path(), &files).unwrap();
        assert!(kept);
        assert_eq!(
            std::fs::read_to_string(dir.path().join("app/app.cpp")).unwrap(),
            "ported"
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join("app/common/check.cpp")).unwrap(),
            "check 2"
        );
        assert_eq!(
            std::fs::read_to_string(dir.path().join("README.md")).unwrap(),
            "two"
        );
        assert!(!dir.path().join("data/old.png").exists());
        // A first deploy that failed half way leaves its mark: the folder may take the next one.
        let half = tempfile::tempdir().unwrap();
        let broken = tempfile::tempdir().unwrap();
        assert!(write_kit(broken.path(), half.path(), &[]).is_err());
        assert!(kit_folder_ok(half.path()).unwrap());
        // Someone else's folder is no kit.
        let other = tempfile::tempdir().unwrap();
        std::fs::write(other.path().join("notes.txt"), "mine").unwrap();
        assert!(!kit_folder_ok(other.path()).unwrap());
    }

    #[test]
    fn names_are_plain_file_names() {
        assert_eq!(safe_name("Caldera", "x"), "Caldera");
        assert_eq!(safe_name("Drive Demo 2", "x"), "Drive Demo 2");
        assert_eq!(safe_name("../../evil", "x"), "evil");
        assert_eq!(safe_name("a:b\\c/d", "x"), "abcd");
        assert_eq!(safe_name("...", "HmiCraftPlayer"), "HmiCraftPlayer");
        assert_eq!(safe_name("", "HmiCraftPlayer"), "HmiCraftPlayer");
    }

    #[test]
    fn deploys_only_into_empty_folders_or_earlier_deploys() {
        let dir = tempfile::tempdir().unwrap();
        assert!(deploy_folder_ok(dir.path()).unwrap());
        std::fs::write(dir.path().join("notes.txt"), "mine").unwrap();
        assert!(!deploy_folder_ok(dir.path()).unwrap());

        let earlier = tempfile::tempdir().unwrap();
        for file in [PACKAGE, CONFIG, NOTICES, "Caldera.exe"] {
            std::fs::write(earlier.path().join(file), "x").unwrap();
        }
        std::fs::create_dir(earlier.path().join(LICENSES)).unwrap();
        assert!(deploy_folder_ok(earlier.path()).unwrap());
        // Programs alone are no deploy of ours.
        let programs = tempfile::tempdir().unwrap();
        std::fs::write(programs.path().join("tool.exe"), "x").unwrap();
        assert!(!deploy_folder_ok(programs.path()).unwrap());
    }

    #[test]
    fn writes_the_program_package_settings_and_licenses() {
        let from = tempfile::tempdir().unwrap();
        std::fs::write(from.path().join(PLAYER), "program").unwrap();
        std::fs::write(from.path().join(NOTICES), "notices").unwrap();
        std::fs::create_dir(from.path().join(LICENSES)).unwrap();
        std::fs::write(from.path().join(LICENSES).join("freetype.txt"), "FTL").unwrap();
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("Old name.exe"), "old").unwrap();
        let written =
            write_deploy(from.path(), dir.path(), "Caldera", b"pkg", "screen = a\n").unwrap();
        assert_eq!(written.len(), 5);
        assert!(!dir.path().join("Old name.exe").exists());
        assert_eq!(
            std::fs::read(dir.path().join("Caldera.exe")).unwrap(),
            b"program"
        );
        assert_eq!(std::fs::read(dir.path().join(PACKAGE)).unwrap(), b"pkg");
        assert_eq!(
            std::fs::read_to_string(dir.path().join(CONFIG)).unwrap(),
            "screen = a\n"
        );
        assert_eq!(
            std::fs::read(dir.path().join(LICENSES).join("freetype.txt")).unwrap(),
            b"FTL"
        );
        assert!(deploy_folder_ok(dir.path()).unwrap());
    }
}
