//! HmiCraft editor shell: the Rust side of `PlatformServices` (spec 09 § 9.3).
//!
//! The webview gets file access only through the commands in [`fs`] and [`watch`], and only
//! inside folders the user picked (plus the app-data folder), as required by spec 09 § 9.7.

mod about;
mod agent;
mod chat;
mod fs;
mod native;
mod net;
mod play;
mod preview;
mod preview_cmd;
mod recents;
mod scope;
mod watch;
mod windows;

use tauri::Manager;

/// Builds and runs the Tauri application.
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(scope::Scope::default())
        .manage(watch::Watchers::default())
        .manage(preview_cmd::PreviewState::default())
        .manage(agent::AgentState::default())
        .manage(chat::ChatState::default())
        .manage(play::PlayFeeds::default())
        .manage(native::NativeState::default())
        .manage(windows::Windows::default())
        // The Play page with its own CSP (09 § 9.7): connect-src lists the enabled data feeds of
        // the window that loads it.
        .register_uri_scheme_protocol(play::SCHEME, |ctx, request| {
            play::handle(ctx.app_handle(), ctx.webview_label(), &request)
        })
        // A closed window (07 § 7.2, P1) gives up its project, its device preview, its Claude
        // link and chat, its feeds and its file watchers.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let label = window.label();
                window.state::<windows::Windows>().release(label);
                window
                    .state::<preview_cmd::PreviewState>()
                    .stop_owned(label);
                window.state::<agent::AgentState>().stop_owned(label);
                window.state::<chat::ChatState>().stop_owned(label);
                window.state::<play::PlayFeeds>().remove(label);
                window.state::<native::NativeState>().release(label);
                window.state::<watch::Watchers>().release_window(label);
            }
        })
        .setup(|app| {
            // The editor keeps the sample project in its app-data folder.
            let app_data = app.path().app_data_dir()?;
            std::fs::create_dir_all(&app_data)?;
            app.state::<scope::Scope>()
                .allow_dir(dunce::canonicalize(&app_data)?);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            fs::pick_project_folder,
            fs::reopen_project_folder,
            fs::sample_project_folder,
            fs::pick_files,
            recents::recent_projects,
            recents::recent_opened,
            recents::recent_forget,
            recents::recent_pin,
            recents::new_projects_folder,
            recents::pick_new_projects_folder,
            recents::create_project_folder,
            fs::fs_read_text,
            fs::fs_read_binary,
            fs::fs_write_text_atomic,
            fs::fs_write_binary_atomic,
            fs::fs_copy_file,
            fs::fs_list,
            fs::fs_rename,
            fs::fs_trash,
            watch::fs_watch,
            watch::fs_unwatch,
            preview_cmd::preview_interfaces,
            preview_cmd::preview_start,
            preview_cmd::preview_stop,
            preview_cmd::preview_send,
            preview_cmd::preview_disconnect,
            preview_cmd::preview_put_file,
            preview_cmd::preview_set_assets,
            preview_cmd::pick_export_folder,
            play::play_set_feeds,
            native::native_available,
            native::native_play,
            native::native_stop,
            native::native_pick_deploy_folder,
            native::native_deploy,
            native::native_deploy_kit,
            windows::window_open,
            windows::project_claim,
            windows::project_release,
            agent::agent_start,
            agent::agent_stop,
            agent::agent_reply,
            chat::chat_key,
            chat::chat_set_key,
            chat::chat_clear_key,
            chat::chat_send,
            chat::chat_cancel,
            about::app_about,
        ])
        .run(tauri::generate_context!())
        .expect("error while running HmiCraft");
}

#[cfg(test)]
mod tests {
    /// The opener plugin opens only web and mail links (09 § 9.7: "opening URLs in the default
    /// browser"). Without a URL scope every `openUrl` call fails; `opener:default` would add
    /// `tel:` and file paths.
    #[test]
    fn urls_open_only_for_http_https_and_mailto() {
        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let permissions = cap["permissions"].as_array().unwrap();
        let opener: Vec<&serde_json::Value> = permissions
            .iter()
            .filter(|p| {
                let id = p
                    .as_str()
                    .or_else(|| p["identifier"].as_str())
                    .unwrap_or("");
                id.starts_with("opener:")
            })
            .collect();
        let ids: Vec<&str> = opener
            .iter()
            .map(|p| p.as_str().or_else(|| p["identifier"].as_str()).unwrap())
            .collect();
        assert_eq!(
            ids,
            ["opener:allow-open-url", "opener:allow-reveal-item-in-dir"]
        );
        let open_url = opener[0];
        let mut urls: Vec<&str> = open_url["allow"]
            .as_array()
            .expect("opener:allow-open-url needs a URL scope")
            .iter()
            .map(|e| e["url"].as_str().unwrap())
            .collect();
        urls.sort_unstable();
        assert_eq!(urls, ["http://*", "https://*", "mailto:*"]);
        assert!(open_url.get("deny").is_none());
    }

    /// The dialog plugin replaces `window.confirm` with a native message box (its `message`
    /// command); without the permission every confirmation rejects. Only that: file dialogs stay
    /// behind the app's own scoped commands (09 § 9.7).
    #[test]
    fn the_webview_shows_message_boxes_but_no_file_dialogs() {
        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        let dialog: Vec<&str> = cap["permissions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|p| p.as_str().or_else(|| p["identifier"].as_str()))
            .filter(|id| id.starts_with("dialog:"))
            .collect();
        assert_eq!(dialog, ["dialog:allow-message"]);
    }
}
