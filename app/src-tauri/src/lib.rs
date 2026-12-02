//! UniOMR desktop shell.
//!
//! The shell owns the window and one long-lived engine process (the Python
//! `uniomr` package, bundled as a sidecar executable). The UI calls the
//! `engine_call` command; requests are written to the engine's stdin as
//! newline-delimited JSON and responses are matched back by id. Nothing
//! leaves the machine through this channel. The only network access is the
//! optional update check (engine `updates.*`, GitHub Releases); installing a
//! downloaded, checksum-verified update is `install_update` below.

mod engine;

use engine::Engine;
use serde_json::Value;
use tauri::{Manager, State};

#[tauri::command]
async fn engine_call(engine: State<'_, Engine>, method: String, params: Value) -> Result<Value, String> {
    engine.call(&method, params).await
}

#[tauri::command]
async fn engine_restart(app: tauri::AppHandle, engine: State<'_, Engine>) -> Result<(), String> {
    engine.start(&app)
}

/// Run a downloaded installer from `<app data>/updates/` and quit, so the
/// installer can replace the program files. Only plain `*.exe` file names
/// inside that folder are accepted.
#[tauri::command]
fn install_update(app: tauri::AppHandle, engine: State<'_, Engine>, file_name: String) -> Result<(), String> {
    let ok_name = file_name.ends_with(".exe")
        && file_name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    if !ok_name {
        return Err("invalid installer name".into());
    }
    let path = app.path().app_data_dir().map_err(|e| e.to_string())?.join("updates").join(&file_name);
    if !path.is_file() {
        return Err(format!("installer not found: {}", path.display()));
    }
    std::process::Command::new(&path).spawn().map_err(|e| format!("cannot start the installer: {e}"))?;
    engine.stop();
    app.exit(0);
    Ok(())
}

/// Open one of UniOMR's own GitHub pages (release page, download page) in the
/// system browser. Any other address is refused.
#[tauri::command]
fn open_project_page(app: tauri::AppHandle, url: String) -> Result<(), String> {
    // The repository was renamed from ROO-ENG; GitHub redirects the old name.
    const PREFIXES: [&str; 2] = ["https://github.com/iraqi-man1/UniOMR/", "https://github.com/iraqi-man1/ROO-ENG/"];
    if !PREFIXES.iter().any(|p| url.starts_with(p)) || url.chars().any(|c| c.is_whitespace() || c == '"' || c == '\\') {
        return Err("only UniOMR's GitHub pages can be opened".into());
    }
    #[allow(deprecated)]
    tauri_plugin_shell::ShellExt::shell(&app).open(url, None).map_err(|e| e.to_string())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(Engine::default())
        .setup(|app| {
            let handle = app.handle().clone();
            let engine = app.state::<Engine>();
            if let Err(e) = engine.start(&handle) {
                eprintln!("[uniomr] failed to start engine: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![engine_call, engine_restart, install_update, open_project_page])
        .run(tauri::generate_context!())
        .expect("error while running UniOMR");
}
