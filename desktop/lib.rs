use std::{sync::Once, time::Duration};
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, WebviewWindowBuilder,
};
use tauri_plugin_opener::OpenerExt;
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
        // Its own link script catches every new-tab link and then asks for a command
        // the website may not call, so the click is lost. on_new_window below does it.
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Without this, WebView2's Notification.requestPermission() has no
        // OS-level app registration to grant against -- it resolves to
        // "denied" regardless of the OS/browser's own notification settings,
        // since those are scoped to Chrome, not this app. Live-reported:
        // "Couldn't enable push" toast in the desktop app despite the
        // user's Chrome site settings showing Notifications: Allow.
        .plugin(tauri_plugin_notification::init())
        .setup(|app| {
            // Built here, not from the config, because only code can say what a
            // new-tab link does. Left alone, the window drops it and nothing happens.
            // Google sign-in moves the whole page, so it never comes this way.
            let config = &app.config().app.windows[0];
            let handle = app.handle().clone();
            WebviewWindowBuilder::from_config(app, config)?
                .on_new_window(move |url, _| {
                    // To the default browser, or the app Windows has for it. Nothing
                    // else: a page mustn't be able to start a program on the computer.
                    if matches!(url.scheme(), "https" | "http" | "mailto" | "tel") {
                        let _ = handle.opener().open_url(url.as_str(), None::<&str>);
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            Ok(())
        })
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
