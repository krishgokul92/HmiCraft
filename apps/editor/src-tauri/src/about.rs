//! About HmiCraft: the app version and the license texts shipped with it: HmiCraft's own license
//! and (spec 09 § 9.8) `THIRD_PARTY_NOTICES.md` and the licenses of bundled fonts and sample assets.
//!
//! The texts are bundle resources (tauri.conf.json `bundle.resources`), installed under
//! `licenses/` in the app's resource folder; `tauri-build` also copies them next to development
//! builds. The webview reads them only through [`app_about`], which reads these files and no
//! others.

use std::path::Path;

use serde::Serialize;
use tauri::{AppHandle, Manager};

/// The shipped license files, relative to the resource folder.
pub const LICENSE_FILES: [&str; 3] = [
    "licenses/LICENSE.txt",
    "licenses/THIRD_PARTY_NOTICES.md",
    "licenses/Inter-OFL.txt",
];

#[derive(Serialize)]
pub struct LicenseText {
    /// File name, e.g. `THIRD_PARTY_NOTICES.md`.
    file: String,
    text: String,
}

#[derive(Serialize)]
pub struct About {
    version: String,
    licenses: Vec<LicenseText>,
}

fn read_about(version: String, resources: &Path) -> Result<About, String> {
    let licenses = LICENSE_FILES
        .iter()
        .map(|rel| {
            let path = resources.join(rel);
            let text = std::fs::read_to_string(&path)
                .map_err(|e| format!("Could not read {}: {e}", path.display()))?;
            let file = rel.rsplit('/').next().unwrap_or(rel).to_owned();
            Ok(LicenseText { file, text })
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(About { version, licenses })
}

/// The app version and the shipped license texts, for the About dialog.
#[tauri::command]
pub async fn app_about(app: AppHandle) -> Result<About, String> {
    let resources = app.path().resource_dir().map_err(|e| e.to_string())?;
    read_about(app.package_info().version.to_string(), &resources)
}

#[cfg(test)]
mod tests {
    use super::*;

    const MANIFEST_DIR: &str = env!("CARGO_MANIFEST_DIR");

    fn tauri_conf() -> serde_json::Value {
        serde_json::from_str(include_str!("../tauri.conf.json")).unwrap()
    }

    #[test]
    fn the_license_files_are_bundle_resources_that_exist() {
        let conf = tauri_conf();
        let resources = conf["bundle"]["resources"].as_object().unwrap();
        for rel in LICENSE_FILES {
            let (source, _) = resources
                .iter()
                .find(|(_, target)| target.as_str() == Some(rel))
                .unwrap_or_else(|| panic!("{rel} is not a bundle resource"));
            let path = Path::new(MANIFEST_DIR).join(source);
            assert!(path.is_file(), "{} does not exist", path.display());
        }
    }

    #[test]
    fn the_version_is_the_same_everywhere() {
        let package: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json")).unwrap();
        let version = env!("CARGO_PKG_VERSION");
        assert_ne!(version, "0.0.0");
        assert_eq!(tauri_conf()["version"], version, "tauri.conf.json");
        assert_eq!(package["version"], version, "apps/editor/package.json");
    }

    #[test]
    fn reads_every_license_file_or_names_the_missing_one() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("licenses")).unwrap();
        std::fs::write(
            dir.path().join(LICENSE_FILES[0]),
            "Business Source License 1.1",
        )
        .unwrap();
        std::fs::write(dir.path().join(LICENSE_FILES[1]), "# Third-party notices").unwrap();
        let err = read_about("1.0.0".into(), dir.path()).err().unwrap();
        assert!(err.contains("Inter-OFL.txt"), "{err}");

        std::fs::write(dir.path().join(LICENSE_FILES[2]), "SIL OPEN FONT LICENSE").unwrap();
        let about = read_about("1.0.0".into(), dir.path()).unwrap();
        assert_eq!(about.version, "1.0.0");
        let files: Vec<&str> = about.licenses.iter().map(|l| l.file.as_str()).collect();
        assert_eq!(
            files,
            ["LICENSE.txt", "THIRD_PARTY_NOTICES.md", "Inter-OFL.txt"]
        );
        assert_eq!(about.licenses[0].text, "Business Source License 1.1");
        assert_eq!(about.licenses[2].text, "SIL OPEN FONT LICENSE");
    }
}
