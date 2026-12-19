//! Recent projects and where new ones go (spec 07 § 7.2).
//!
//! The list is `~/.hmicraft/projects.json`, outside the app-data folder: Windows gives a program
//! started from a packaged app its own copy of that folder, so a list there would differ with the
//! way HmiCraft was started. The webview cannot write the file, which matters because it is also
//! the list of folders that may be opened again without the folder dialog (09 § 9.7). It only
//! gets in through [`remember`]: folders picked in the dialog, created by [`create_project_folder`],
//! or the copy of the bundled sample.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

use crate::fs::{grant_project, is_sample, to_string, write_text_atomic};
use crate::scope::{FsError, FsResult, Scope};

const FILE: &str = "projects.json";
/// The list in the app-data folder of earlier builds. Its folders are taken over, each once.
const OLD_FILE: &str = "picked-folders.json";
const LIMIT: usize = 50;
/// Larger project files are not read for the start page.
const PROJECT_FILE_LIMIT: u64 = 1024 * 1024;
const PROJECT_FILE: &str = "project.hmc.json";
/// Written by the editor when it opens and saves a project (src/project/thumbnail.ts).
const THUMBNAIL: [&str; 2] = [".hmicraft", "thumbnail.png"];

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    path: String,
    /// ms since the Unix epoch.
    opened_at: f64,
    #[serde(default)]
    pinned: bool,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Store {
    version: u32,
    /// The folder the last new project was created in.
    new_projects_folder: Option<String>,
    projects: Vec<Entry>,
    /// Folders already taken over from [`OLD_FILE`]. Windows may show a different app-data
    /// folder depending on how HmiCraft was started, so there can be two old lists; both count.
    taken_over: Vec<String>,
}

/// Serializes changes of the file by this process's windows.
static LOCK: Mutex<()> = Mutex::new(());

fn now_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_millis() as f64)
}

fn mtime_ms(path: &Path) -> Option<f64> {
    let t = fs::metadata(path).ok()?.modified().ok()?;
    Some(t.duration_since(UNIX_EPOCH).ok()?.as_millis() as f64)
}

/// The folder in `HMICRAFT_HOME`: automated checks keep all the app stores in it, so they never
/// touch what belongs to the user.
fn other_home() -> Option<PathBuf> {
    std::env::var_os("HMICRAFT_HOME")
        .filter(|dir| !dir.is_empty())
        .map(PathBuf::from)
}

/// `~/.hmicraft`
fn home(app: &AppHandle) -> Option<PathBuf> {
    other_home().or_else(|| app.path().home_dir().ok().map(|h| h.join(".hmicraft")))
}

/// The app-data folder: the sample's copy and the Claude link's token.
pub fn app_data(app: &AppHandle) -> Option<PathBuf> {
    other_home().or_else(|| app.path().app_data_dir().ok())
}

impl Store {
    /// The list in `home`, with what the old list in `app_data` has to add.
    fn load(home: &Path, app_data: Option<&Path>) -> Self {
        let mut store: Store = fs::read_to_string(home.join(FILE))
            .ok()
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        let old: Vec<String> = app_data
            .and_then(|d| fs::read_to_string(d.join(OLD_FILE)).ok())
            .and_then(|t| serde_json::from_str(&t).ok())
            .unwrap_or_default();
        for path in old {
            if store.taken_over.contains(&path) {
                continue;
            }
            store.taken_over.push(path.clone());
            let root = Path::new(&path);
            // That list also held folders that never became projects.
            if store.has(&path) || !root.join(PROJECT_FILE).is_file() {
                continue;
            }
            // Opening a project writes its workspace file.
            let opened_at = mtime_ms(&root.join(".hmicraft").join("workspace.json"))
                .or_else(|| mtime_ms(&root.join(PROJECT_FILE)))
                .unwrap_or(0.0);
            store.projects.push(Entry {
                path,
                opened_at,
                pinned: false,
            });
        }
        store
    }

    fn save(&mut self, home: &Path) -> FsResult<()> {
        self.version = 1;
        let text = serde_json::to_string_pretty(self).map_err(|e| FsError::Other(e.to_string()))?;
        write_text_atomic(&home.join(FILE), &text)
    }

    fn has(&self, path: &str) -> bool {
        self.projects.iter().any(|e| e.path == path)
    }

    /// Puts `path` at the top. Pinned projects are never dropped.
    fn add(&mut self, path: String, opened_at: f64) {
        let pinned = self.projects.iter().any(|e| e.path == path && e.pinned);
        self.projects.retain(|e| e.path != path);
        self.projects.insert(
            0,
            Entry {
                path,
                opened_at,
                pinned,
            },
        );
        while self.projects.len() > LIMIT {
            let Some(i) = self.projects.iter().rposition(|e| !e.pinned) else {
                break;
            };
            self.projects.remove(i);
        }
    }
}

fn load(app: &AppHandle) -> Store {
    home(app).map_or_else(Store::default, |h| {
        Store::load(&h, app_data(app).as_deref())
    })
}

/// Changes the list. Failing to write it only means a folder must be picked again.
fn change(app: &AppHandle, f: impl FnOnce(&mut Store)) {
    let _guard = LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(h) = home(app) {
        let mut store = Store::load(&h, app_data(app).as_deref());
        f(&mut store);
        let _ = store.save(&h);
    }
}

/// Records a folder the user picked, so it can be opened again from the start page.
pub fn remember(app: &AppHandle, root: &Path) {
    let path = to_string(root);
    change(app, |s| s.add(path, now_ms()));
}

/// Whether the user picked this folder before.
pub fn is_remembered(app: &AppHandle, root: &Path) -> bool {
    load(app).has(&to_string(root))
}

/// Where the folder dialog starts: next to the project opened last.
pub fn last_parent(app: &AppHandle) -> Option<PathBuf> {
    let store = load(app);
    let last = store
        .projects
        .iter()
        .max_by(|a, b| a.opened_at.total_cmp(&b.opened_at))?;
    let parent = Path::new(&last.path).parent()?;
    parent.is_dir().then(|| parent.to_path_buf())
}

/// One card of the start page.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    path: String,
    opened_at: f64,
    pinned: bool,
    /// False: the folder is gone, or it is no project any more.
    exists: bool,
    /// The text of `project.hmc.json`.
    project: Option<String>,
    thumbnail: Option<Thumbnail>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thumbnail {
    path: String,
    mtime_ms: f64,
}

/// The thumbnail of a project, if it is a plain file inside the project folder.
fn thumbnail_of(root: &Path) -> Option<(PathBuf, f64)> {
    let file = THUMBNAIL
        .iter()
        .fold(root.to_path_buf(), |p, part| p.join(part));
    let real = dunce::canonicalize(&file).ok()?;
    let inside = real.starts_with(dunce::canonicalize(root).ok()?);
    (inside && real.is_file()).then(|| (real.clone(), mtime_ms(&real).unwrap_or(0.0)))
}

fn project_text(root: &Path) -> Option<String> {
    let file = root.join(PROJECT_FILE);
    let size = fs::metadata(&file).ok()?.len();
    (size <= PROJECT_FILE_LIMIT)
        .then(|| fs::read_to_string(&file).ok())
        .flatten()
}

/// The recent projects, pinned ones first, then the last opened ones.
#[tauri::command]
pub async fn recent_projects(app: AppHandle) -> Vec<RecentProject> {
    let mut entries = load(&app).projects;
    entries.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then(b.opened_at.total_cmp(&a.opened_at))
    });
    entries
        .into_iter()
        .map(|e| {
            let root = Path::new(&e.path);
            let project = project_text(root);
            // The page may show this one file; the project itself stays closed until it is opened.
            let thumbnail = thumbnail_of(root).and_then(|(path, mtime_ms)| {
                app.asset_protocol_scope().allow_file(&path).ok()?;
                Some(Thumbnail {
                    path: to_string(&path),
                    mtime_ms,
                })
            });
            RecentProject {
                exists: project.is_some(),
                project,
                thumbnail,
                path: e.path,
                opened_at: e.opened_at,
                pinned: e.pinned,
            }
        })
        .collect()
}

/// A project was opened: it moves to the top. Only for folders already on the list and the sample.
#[tauri::command]
pub async fn recent_opened(app: AppHandle, path: String) {
    if let Ok(root) = dunce::canonicalize(&path) {
        if is_sample(&app, &root) || is_remembered(&app, &root) {
            remember(&app, &root);
        }
    }
}

/// Takes a project off the list. The folder is not touched.
#[tauri::command]
pub async fn recent_forget(app: AppHandle, path: String) {
    change(&app, |s| s.projects.retain(|e| e.path != path));
}

#[tauri::command]
pub async fn recent_pin(app: AppHandle, path: String, pinned: bool) {
    change(&app, |s| {
        for e in s.projects.iter_mut().filter(|e| e.path == path) {
            e.pinned = pinned;
        }
    });
}

/// The folder new projects are created in: the last one used, else `Documents/HmiCraft`.
fn new_projects_folder_of(app: &AppHandle) -> FsResult<PathBuf> {
    if let Some(dir) = load(app).new_projects_folder {
        if Path::new(&dir).is_dir() {
            return Ok(PathBuf::from(dir));
        }
    }
    let documents = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| FsError::Other(e.to_string()))?;
    Ok(documents.join("HmiCraft"))
}

#[tauri::command]
pub async fn new_projects_folder(app: AppHandle) -> FsResult<String> {
    Ok(to_string(&new_projects_folder_of(&app)?))
}

/// Asks for another folder for new projects. This gives no access to what is in it.
#[tauri::command]
pub async fn pick_new_projects_folder(app: AppHandle) -> FsResult<Option<String>> {
    let mut dialog = app.dialog().file().set_title("Folder for new projects");
    if let Ok(dir) = new_projects_folder_of(&app) {
        if dir.is_dir() {
            dialog = dialog.set_directory(dir);
        }
    }
    let Some(picked) = dialog.blocking_pick_folder() else {
        return Ok(None);
    };
    let dir = dunce::canonicalize(
        picked
            .into_path()
            .map_err(|e| FsError::Other(e.to_string()))?,
    )?;
    let text = to_string(&dir);
    change(&app, |s| s.new_projects_folder = Some(text.clone()));
    Ok(Some(text))
}

/// A folder name for a project: no path, no character or name that Windows refuses.
fn folder_name(name: &str) -> Option<String> {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let cleaned = cleaned
        .trim()
        .trim_end_matches(['.', ' '])
        .trim_start_matches('.');
    let stem = cleaned
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.ends_with(|c: char| c.is_ascii_digit()));
    if cleaned.is_empty() || reserved {
        return None;
    }
    Some(cleaned.chars().take(80).collect())
}

/// Creates `<parent>/<name>`; an existing folder is taken only when it is empty.
fn make_folder(parent: &Path, name: &str) -> FsResult<PathBuf> {
    let name =
        folder_name(name).ok_or_else(|| FsError::Other(format!("\"{name}\" is no folder name")))?;
    let dir = parent.join(&name);
    if dir.exists() && (!dir.is_dir() || fs::read_dir(&dir)?.next().is_some()) {
        return Err(FsError::Other(format!(
            "{} already exists. Use another name.",
            to_string(&dir)
        )));
    }
    fs::create_dir_all(&dir)?;
    Ok(dunce::canonicalize(&dir)?)
}

/// Creates the folder of a new project in [`new_projects_folder`] and grants access to it.
#[tauri::command]
pub async fn create_project_folder(
    app: AppHandle,
    scope: State<'_, Scope>,
    name: String,
) -> FsResult<String> {
    let root = make_folder(&new_projects_folder_of(&app)?, &name)?;
    grant_project(&app, &scope, &root)?;
    remember(&app, &root);
    Ok(to_string(&root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_opened_project_comes_first_and_pinned_ones_stay() {
        let mut s = Store::default();
        s.add("/p/pinned".into(), 1.0);
        s.projects[0].pinned = true;
        for i in 0..LIMIT + 5 {
            s.add(format!("/p/{i}"), 2.0 + i as f64);
        }
        assert_eq!(s.projects.len(), LIMIT);
        assert_eq!(s.projects[0].path, format!("/p/{}", LIMIT + 4));
        assert!(s.projects.iter().any(|e| e.path == "/p/pinned"));
        // Opening it again keeps the pin and adds no second entry.
        s.add("/p/pinned".into(), 99.0);
        assert!(s.projects[0].pinned);
        assert_eq!(
            s.projects.iter().filter(|e| e.path == "/p/pinned").count(),
            1
        );
    }

    #[test]
    fn old_lists_are_taken_over_once_each() {
        let home = tempfile::tempdir().unwrap();
        let (data, redirected) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let project = |name: &str| {
            let root = data.path().join(name);
            fs::create_dir(&root).unwrap();
            fs::write(root.join(PROJECT_FILE), "{}").unwrap();
            to_string(&root)
        };
        let (a, b) = (project("a"), project("b"));
        let write = |dir: &Path, list: &[&str]| {
            fs::write(dir.join(OLD_FILE), serde_json::to_string(list).unwrap()).unwrap();
        };
        write(data.path(), &[&a, "/gone"]);
        write(redirected.path(), &[&b]);

        // First started the one way, then the other: both lists arrive.
        let mut s = Store::load(home.path(), Some(redirected.path()));
        assert!(s.has(&b) && !s.has(&a));
        s.save(home.path()).unwrap();
        let mut s = Store::load(home.path(), Some(data.path()));
        assert!(s.has(&a) && s.has(&b) && !s.has("/gone"));

        // A project taken off the list does not come back.
        s.projects.retain(|e| e.path != a);
        s.save(home.path()).unwrap();
        let s = Store::load(home.path(), Some(data.path()));
        assert!(!s.has(&a) && s.has(&b));
    }

    #[test]
    fn a_broken_list_is_an_empty_list() {
        let home = tempfile::tempdir().unwrap();
        fs::write(home.path().join(FILE), "{ nonsense").unwrap();
        assert!(Store::load(home.path(), None).projects.is_empty());
    }

    #[test]
    fn folder_names_are_safe() {
        assert_eq!(folder_name("My HMI").as_deref(), Some("My HMI"));
        assert_eq!(folder_name("a/b\\c:d").as_deref(), Some("a-b-c-d"));
        assert_eq!(folder_name("..").as_deref(), None);
        assert_eq!(folder_name("../up").as_deref(), Some("-up"));
        assert_eq!(folder_name("  ").as_deref(), None);
        assert_eq!(folder_name("con").as_deref(), None);
        assert_eq!(folder_name("LPT1.txt").as_deref(), None);
        assert_eq!(folder_name("Cluster 2.").as_deref(), Some("Cluster 2"));
    }

    #[test]
    fn a_new_project_never_lands_in_a_used_folder() {
        let parent = tempfile::tempdir().unwrap();
        let root = make_folder(parent.path(), "Cluster").unwrap();
        assert!(root.is_dir());
        // Still empty: taken again (an earlier attempt that failed).
        assert_eq!(make_folder(parent.path(), "Cluster").unwrap(), root);
        fs::write(root.join("notes.txt"), "x").unwrap();
        assert!(make_folder(parent.path(), "Cluster").is_err());
    }

    #[test]
    fn a_thumbnail_is_a_file_inside_the_project() {
        let root = tempfile::tempdir().unwrap();
        assert!(thumbnail_of(root.path()).is_none());
        fs::create_dir(root.path().join(".hmicraft")).unwrap();
        fs::write(root.path().join(".hmicraft").join("thumbnail.png"), b"x").unwrap();
        assert!(thumbnail_of(root.path()).is_some());
    }
}
