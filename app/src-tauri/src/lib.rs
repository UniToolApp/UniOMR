//! UniOMR desktop shell.
//!
//! The shell owns the window and one long-lived engine process (the Python
//! `uniomr` package, bundled as a sidecar executable). The UI calls the
//! `engine_call` command; requests are written to the engine's stdin as
//! newline-delimited JSON and responses are matched back by id. Nothing
//! leaves the machine: there is no network transport.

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
        .invoke_handler(tauri::generate_handler![engine_call, engine_restart])
        .run(tauri::generate_context!())
        .expect("error while running UniOMR");
}
