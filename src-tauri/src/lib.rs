pub mod commands;
pub mod config;
pub mod ffmpeg;
pub mod jobs;
pub mod recaudio;

use std::sync::Arc;
use config::AppConfig;
use tauri::Manager;

/// Run a console process without flashing a terminal window (Windows only).
pub fn no_window(cmd: &mut std::process::Command) -> &mut std::process::Command {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW)
    }
    #[cfg(not(windows))]
    {
        cmd
    }
}

pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        // System-wide hotkeys; the shortcuts themselves are registered from
        // the frontend (stores/settings.ts) so they follow the settings live.
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .manage(Arc::new(jobs::JobRegistry::default()))
        .manage(recaudio::MicMeterState::default())
        .setup(|app| {
            // Load persisted settings once and share them via managed state.
            let cfg = AppConfig::load(app.handle())?;
            app.manage(config::AppState {
                config: std::sync::Mutex::new(cfg),
            });

            // Hide the WebView2 default (browser) context menu globally.
            // Disabling it at the engine level also suppresses native menus
            // such as spellcheck suggestions.
            #[cfg(target_os = "windows")]
            {
                let main = app
                    .get_webview_window("main")
                    .expect("main window must exist");
                main.with_webview(|webview| unsafe {
                    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings6;
                    use windows::core::Interface;

                    let Ok(core) = webview.controller().CoreWebView2() else {
                        return;
                    };
                    let Ok(settings) = core.Settings() else {
                        return;
                    };
                    let Ok(settings6) = settings.cast::<ICoreWebView2Settings6>() else {
                        return;
                    };
                    let _ = settings6.SetAreDefaultContextMenusEnabled(false);
                })
                .expect("failed to disable WebView2 default context menu");
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_config,
            commands::save_config,
            commands::app_version,
            commands::ffmpeg_status,
            commands::probe_media,
            commands::list_displays,
            commands::list_mics,
            commands::start_mic_meter,
            commands::stop_mic_meter,
            commands::get_mic_level,
            commands::classify_paths,
            commands::list_dir,
            commands::open_path,
            commands::write_text_file,
            commands::default_output_dir,
            commands::set_taskbar_icon,
            jobs::start_task,
            jobs::stop_task,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application");

    app.run(|app_handle, event| {
        // FFmpeg outlives the window unless it is killed explicitly.
        if let tauri::RunEvent::Exit = event {
            app_handle.state::<Arc<jobs::JobRegistry>>().kill_all();
        }
    });
}
