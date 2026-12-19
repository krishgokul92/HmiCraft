//! Folder watching for external-change reload (spec 07, "Project lifecycle").
//!
//! Each watcher belongs to the editor window that started it (07 § 7.2, P1 several windows), so
//! closing a window stops its watchers along with its project claim, preview server and feeds.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Mutex;

use notify::event::ModifyKind;
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{State, Webview};

use crate::scope::{FsError, FsResult, Scope};

/// Active watchers by id, with the label of the window that started each. Dropping a watcher
/// stops it.
#[derive(Default)]
pub struct Watchers {
    next_id: AtomicU32,
    active: Mutex<HashMap<u32, (String, RecommendedWatcher)>>,
}

impl Watchers {
    /// Keeps `watcher` running for window `window`. Returns its id.
    fn insert(&self, window: &str, watcher: RecommendedWatcher) -> u32 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        self.lock().insert(id, (window.to_owned(), watcher));
        id
    }

    /// Stops watcher `id` if window `window` started it. False if there is no such watcher.
    fn remove(&self, window: &str, id: u32) -> bool {
        let mut active = self.lock();
        if active.get(&id).is_some_and(|(w, _)| w == window) {
            active.remove(&id);
            true
        } else {
            false
        }
    }

    /// Stops every watcher of window `window` (the window closed).
    pub fn release_window(&self, window: &str) {
        // Drop the watchers outside the lock: stopping one waits for its event thread.
        let stopped: Vec<RecommendedWatcher> = {
            let mut active = self.lock();
            let ids: Vec<u32> = active
                .iter()
                .filter(|(_, (w, _))| w == window)
                .map(|(id, _)| *id)
                .collect();
            ids.iter()
                .filter_map(|id| active.remove(id).map(|(_, watcher)| watcher))
                .collect()
        };
        drop(stopped);
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<u32, (String, RecommendedWatcher)>> {
        self.active.lock().unwrap_or_else(|e| e.into_inner())
    }

    #[cfg(test)]
    fn count(&self, window: &str) -> usize {
        self.lock().values().filter(|(w, _)| w == window).count()
    }
}

#[derive(Clone, Serialize)]
pub struct FsEvent {
    kind: &'static str,
    paths: Vec<String>,
}

fn kind_name(kind: &EventKind) -> &'static str {
    match kind {
        EventKind::Create(_) => "create",
        EventKind::Modify(ModifyKind::Name(_)) => "rename",
        EventKind::Modify(_) => "modify",
        EventKind::Remove(_) => "remove",
        _ => "other",
    }
}

/// Watches `dir` recursively and streams events to the webview. Returns a watcher id.
#[tauri::command]
pub async fn fs_watch(
    webview: Webview,
    scope: State<'_, Scope>,
    watchers: State<'_, Watchers>,
    dir: String,
    on_event: Channel<FsEvent>,
) -> FsResult<u32> {
    let root = scope.resolve(&dir)?;
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(event) = res {
            let paths = event
                .paths
                .iter()
                .map(|p| p.to_string_lossy().into_owned())
                .collect();
            // The webview may be gone (reloaded); nothing useful to do then.
            let _ = on_event.send(FsEvent {
                kind: kind_name(&event.kind),
                paths,
            });
        }
    })
    .map_err(|e| FsError::Other(e.to_string()))?;
    watcher
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| FsError::Other(e.to_string()))?;
    Ok(watchers.insert(webview.label(), watcher))
}

/// Stops a watcher of the calling window.
#[tauri::command]
pub async fn fs_unwatch(webview: Webview, watchers: State<'_, Watchers>, id: u32) -> FsResult<()> {
    watchers.remove(webview.label(), id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn watcher() -> RecommendedWatcher {
        notify::recommended_watcher(|_: notify::Result<notify::Event>| {}).unwrap()
    }

    #[test]
    fn closing_a_window_stops_its_watchers_only() {
        let w = Watchers::default();
        let a = w.insert("main", watcher());
        w.insert("main", watcher());
        let c = w.insert("editor-2", watcher());
        assert_eq!((w.count("main"), w.count("editor-2")), (2, 1));

        // A window cannot stop another window's watcher.
        assert!(!w.remove("editor-2", a));
        assert!(w.remove("main", a));
        assert!(!w.remove("main", a));

        w.release_window("editor-2");
        assert_eq!((w.count("main"), w.count("editor-2")), (1, 0));
        assert!(!w.remove("editor-2", c));
        w.release_window("main");
        assert_eq!(w.count("main"), 0);
    }
}
