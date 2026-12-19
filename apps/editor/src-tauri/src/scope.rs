//! The set of paths the webview may touch (spec 09 § 9.7).

use std::ffi::OsString;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

/// Errors returned to the webview. Serialized as a plain message string.
#[derive(Debug, thiserror::Error)]
pub enum FsError {
    #[error("path is outside the opened project folders: {0}")]
    OutOfScope(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("folder has more than {0} entries")]
    TooManyEntries(usize),
    #[error("{0}")]
    Other(String),
}

impl serde::Serialize for FsError {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(&self.to_string())
    }
}

pub type FsResult<T> = Result<T, FsError>;

/// What a command does with a path ([`Scope::resolve_for`]).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    /// Read, watch, rename or trash: needs a full grant.
    Full,
    /// List a folder's entries (names, sizes, times).
    List,
    /// Create or replace a file (atomic write, copy destination).
    Write,
}

/// Folders (recursive) and single files the user granted access to in this session.
#[derive(Default)]
pub struct Scope {
    dirs: Mutex<Vec<PathBuf>>,
    files: Mutex<Vec<PathBuf>>,
    /// Folders granted for list and write only ([`Scope::allow_write_dir`]).
    write_dirs: Mutex<Vec<PathBuf>>,
}

impl Scope {
    /// Allows listing `dir` and creating or replacing files in it, but not reading, renaming or
    /// trashing what is there: an export of single files into a folder that may hold anything
    /// (the string table CSV). `dir` must already be canonical.
    pub fn allow_write_dir(&self, dir: PathBuf) {
        let mut dirs = self.write_dirs.lock().unwrap_or_else(|e| e.into_inner());
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }

    /// Allows everything inside `dir`. `dir` must already be canonical.
    pub fn allow_dir(&self, dir: PathBuf) {
        let mut dirs = self.dirs.lock().unwrap_or_else(|e| e.into_inner());
        if !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }

    /// Allows a single file. `file` must already be canonical.
    pub fn allow_file(&self, file: PathBuf) {
        let mut files = self.files.lock().unwrap_or_else(|e| e.into_inner());
        if !files.contains(&file) {
            files.push(file);
        }
    }

    /// Resolves `path` to a canonical absolute path and checks that it is in scope for any use
    /// ([`Access::Full`]).
    ///
    /// Relative paths and `..` components are rejected outright. Paths that do not exist yet
    /// (e.g. a file about to be written) are resolved through their nearest existing ancestor,
    /// so symlinks in the existing part cannot escape the scope.
    pub fn resolve(&self, path: &str) -> FsResult<PathBuf> {
        self.resolve_for(path, Access::Full)
    }

    /// [`Scope::resolve`] for one kind of access: listing and writing are also allowed inside
    /// folders granted by [`Scope::allow_write_dir`].
    pub fn resolve_for(&self, path: &str, access: Access) -> FsResult<PathBuf> {
        let raw = Path::new(path);
        if !raw.is_absolute() || raw.components().any(|c| matches!(c, Component::ParentDir)) {
            return Err(FsError::OutOfScope(path.to_owned()));
        }
        let resolved = canonicalize_lenient(raw)?;
        let in_dir = self
            .dirs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|d| resolved.starts_with(d));
        let is_file = self
            .files
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&resolved);
        let in_write_dir = access != Access::Full
            && self
                .write_dirs
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .iter()
                .any(|d| resolved.starts_with(d));
        if in_dir || is_file || in_write_dir {
            Ok(resolved)
        } else {
            Err(FsError::OutOfScope(path.to_owned()))
        }
    }
}

/// Canonicalizes the longest existing prefix of `path` and re-appends the rest.
fn canonicalize_lenient(path: &Path) -> FsResult<PathBuf> {
    let mut existing = path.to_path_buf();
    let mut rest: Vec<OsString> = Vec::new();
    while !existing.exists() {
        match (existing.file_name(), existing.parent()) {
            (Some(name), Some(parent)) => {
                rest.push(name.to_os_string());
                existing = parent.to_path_buf();
            }
            _ => return Err(FsError::OutOfScope(path.display().to_string())),
        }
    }
    let mut out = dunce::canonicalize(&existing)?;
    for name in rest.iter().rev() {
        out.push(name);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_paths_inside_granted_folders_only() {
        let root = tempfile::tempdir().unwrap();
        let other = tempfile::tempdir().unwrap();
        let scope = Scope::default();
        scope.allow_dir(dunce::canonicalize(root.path()).unwrap());

        let inside = root.path().join("screens").join("home.screen.json");
        assert!(
            scope.resolve(inside.to_str().unwrap()).is_ok(),
            "new file inside root"
        );
        assert!(
            scope.resolve(root.path().to_str().unwrap()).is_ok(),
            "the root itself"
        );
        assert!(
            scope.resolve(other.path().to_str().unwrap()).is_err(),
            "another folder"
        );
        assert!(
            scope.resolve("relative/path.json").is_err(),
            "relative path"
        );

        let escape = format!("{}/../x.json", root.path().display());
        assert!(scope.resolve(&escape).is_err(), "parent-dir component");
    }

    #[test]
    fn write_only_folders_allow_listing_and_writing_only() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        std::fs::write(root.join("notes.txt"), "private").unwrap();
        let scope = Scope::default();
        scope.allow_write_dir(root.clone());

        let notes = root.join("notes.txt");
        let notes = notes.to_str().unwrap();
        let csv = root.join("demo-strings.csv");
        assert!(scope
            .resolve_for(root.to_str().unwrap(), Access::List)
            .is_ok());
        assert!(scope
            .resolve_for(csv.to_str().unwrap(), Access::Write)
            .is_ok());
        assert!(scope.resolve_for(notes, Access::Write).is_ok(), "replace");
        assert!(
            scope.resolve(notes).is_err(),
            "no reading, renaming or trashing"
        );
        assert!(scope.resolve_for(notes, Access::Full).is_err());

        // A full grant of the same folder allows everything.
        scope.allow_dir(root);
        assert!(scope.resolve(notes).is_ok());
    }

    #[test]
    fn allows_single_granted_files() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("logo.png");
        std::fs::write(&file, b"x").unwrap();
        let scope = Scope::default();
        scope.allow_file(dunce::canonicalize(&file).unwrap());

        assert!(scope.resolve(file.to_str().unwrap()).is_ok());
        let sibling = dir.path().join("other.png");
        assert!(scope.resolve(sibling.to_str().unwrap()).is_err());
    }
}
