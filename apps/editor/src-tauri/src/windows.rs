//! Several editor windows (P1, spec 07 § 7.2: "One project per window. Several windows are P1").
//!
//! The first window is `main` (tauri.conf.json); [`window_open`] opens more, labelled
//! `editor-<n>` (the capability file lists `editor-*`). Every window runs its own editor, so its
//! own project session, Play run and data feeds. A project folder is open in at most one window:
//! a window claims the folder before opening it ([`project_claim`]); when another window has it,
//! that window comes to the front instead. Closing a project or its window releases the claim.
//!
//! What stays shared by the app: the file-access scope (the union of the folders opened in any
//! window, 09 § 9.7), the recent-projects list and settings (the webviews share one origin), and
//! the device-preview server, which one window owns at a time ([`crate::preview_cmd`]).

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State, Webview, WebviewUrl, WebviewWindowBuilder};

/// Label prefix of the windows opened after `main`.
pub const WINDOW_PREFIX: &str = "editor-";

/// The editor windows' project claims.
#[derive(Default)]
pub struct Windows {
    next: AtomicU32,
    /// The project folder each window has open, by window label.
    projects: Mutex<HashMap<String, PathBuf>>,
}

impl Windows {
    /// The label of the next window.
    fn next_label(&self) -> String {
        // `main` is the first window, so new ones count from 2.
        let n = self.next.fetch_add(1, Ordering::Relaxed) + 2;
        format!("{WINDOW_PREFIX}{n}")
    }

    /// Records that window `label` opens `root`. Returns the label of another window that has it
    /// open already (and records nothing then).
    pub fn claim(&self, label: &str, root: PathBuf) -> Option<String> {
        let mut projects = self.projects.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((other, _)) = projects
            .iter()
            .find(|(l, p)| l.as_str() != label && **p == root)
        {
            return Some(other.clone());
        }
        projects.insert(label.to_owned(), root);
        None
    }

    /// Window `label` closed its project (or itself).
    pub fn release(&self, label: &str) {
        self.projects
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(label);
    }
}

/// Opens a new editor window at the start page.
///
/// Async: creating a window from a synchronous command deadlocks on Windows.
#[tauri::command]
pub async fn window_open(app: AppHandle, windows: State<'_, Windows>) -> Result<(), String> {
    let label = windows.next_label();
    let window = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
        .title("HmiCraft")
        .inner_size(1440.0, 900.0)
        .min_inner_size(960.0, 600.0)
        // HTML5 drag and drop (OS files onto the Assets panel or a canvas, 07 § 7.11; panels
        // onto the canvas) needs the webview's own handling on Windows, like the main window
        // (`dragDropEnabled: false` in tauri.conf.json).
        .disable_drag_drop_handler();
    // The page draws the title bar with the menus in it (07 § 7.1); macOS keeps its own buttons
    // on top of it. Same as tauri.conf.json and tauri.macos.conf.json for the main window.
    #[cfg(target_os = "macos")]
    let window = window
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    #[cfg(not(target_os = "macos"))]
    let window = window.decorations(false);
    window
        .build()
        .map(|_| ())
        .map_err(|e| format!("Could not open a new window: {e}"))
}

/// Claims a project folder for the calling window before it opens it. False when another window
/// has it open: that window is brought to the front.
#[tauri::command]
pub async fn project_claim(
    app: AppHandle,
    webview: Webview,
    windows: State<'_, Windows>,
    path: String,
) -> Result<bool, String> {
    // The folder exists by now (picked, or just written for a new project); compare canonical
    // paths so different spellings of one folder match.
    let root = dunce::canonicalize(&path).unwrap_or_else(|_| PathBuf::from(&path));
    match windows.claim(webview.label(), root) {
        None => Ok(true),
        Some(other) => {
            if let Some(w) = app.get_webview_window(&other) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
            Ok(false)
        }
    }
}

/// The calling window closed its project.
#[tauri::command]
pub fn project_release(webview: Webview, windows: State<'_, Windows>) {
    windows.release(webview.label());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_is_open_in_one_window_at_a_time() {
        let w = Windows::default();
        let a = PathBuf::from("C:/projects/a");
        let b = PathBuf::from("C:/projects/b");
        assert_eq!(w.claim("main", a.clone()), None);
        // The same window may claim its folder again (a reload), another window may not.
        assert_eq!(w.claim("main", a.clone()), None);
        assert_eq!(w.claim("editor-2", a.clone()), Some("main".to_owned()));
        assert_eq!(w.claim("editor-2", b.clone()), None);
        // Opening another project moves the window's claim.
        assert_eq!(w.claim("main", b.clone()), Some("editor-2".to_owned()));
        w.release("main");
        assert_eq!(w.claim("editor-3", a), None);
        w.release("editor-2");
        assert_eq!(w.claim("main", b), None);
    }

    #[test]
    fn window_labels_follow_main() {
        let w = Windows::default();
        assert_eq!(w.next_label(), "editor-2");
        assert_eq!(w.next_label(), "editor-3");
    }
}
