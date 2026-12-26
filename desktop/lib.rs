use std::{sync::Once, time::Duration};
use tauri::{webview::PageLoadEvent, AppHandle, Manager};
use tauri_plugin_updater::UpdaterExt;

const SITE: &str = "https://tripmate-ylt6.onrender.com";

// Runs at launch, while the window still shows the opening page: a newer signed
// version installs itself and the app starts again. Nobody has begun anything yet,
// so there is nothing to ask. Offline, slow or broken: carry on with this version.
async fn update_then_open(app: AppHandle) {
    let check = async { app.updater().ok()?.check().await.ok()? };
    if let Ok(Some(update)) = tokio::time::timeout(Duration::from_secs(5), check).await {
        show(&app, "tm('Updating TripMate')");
        let get = update.download(|_, _| {}, || {});
        if let Ok(Ok(bytes)) = tokio::time::timeout(Duration::from_secs(60), get).await {
            // On Windows this closes the app; the installer opens the new one.
            if update.install(bytes).is_ok() {
                app.restart();
            }
        }
    }
    show(&app, &format!("location.replace('{SITE}')"));
}

fn show(app: &AppHandle, js: &str) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.eval(js);
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Without this, WebView2's Notification.requestPermission() has no
        // OS-level app registration to grant against -- it resolves to
        // "denied" regardless of the OS/browser's own notification settings,
        // since those are scoped to Chrome, not this app. Live-reported:
        // "Couldn't enable push" toast in the desktop app despite the
        // user's Chrome site settings showing Notifications: Allow.
        .plugin(tauri_plugin_notification::init())
        // Once the opening page is there, or its script calls would be lost.
        .on_page_load(|webview, page| {
            static STARTED: Once = Once::new();
            if page.event() == PageLoadEvent::Finished {
                let app = webview.app_handle().clone();
                STARTED.call_once(|| {
                    tauri::async_runtime::spawn(update_then_open(app));
                });
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
