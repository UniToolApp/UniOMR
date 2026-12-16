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
mod license;
mod license_core;

use engine::Engine;
use license::{Licence, Status};
use serde_json::Value;
use std::sync::Mutex;
use tauri::{Manager, State};

/// The activation state, checked at start and after each activation. The
/// engine (everything the app does) only runs while it is "active".
struct Gate {
    licence: Licence,
    status: Mutex<Status>,
}

impl Gate {
    fn active(&self) -> bool {
        self.status.lock().map(|s| s.active()).unwrap_or(false)
    }
}

#[tauri::command]
async fn engine_call(engine: State<'_, Engine>, gate: State<'_, Gate>, method: String, params: Value) -> Result<Value, String> {
    if !gate.active() {
        return Err("license_required".into());
    }
    engine.call(&method, params).await
}

#[tauri::command]
async fn engine_restart(app: tauri::AppHandle, engine: State<'_, Engine>, gate: State<'_, Gate>) -> Result<(), String> {
    if !gate.active() {
        return Err("license_required".into());
    }
    engine.start(&app)
}

#[tauri::command]
fn license_status(gate: State<'_, Gate>) -> Status {
    let st = gate.licence.check(license::unix_now());
    if let Ok(mut s) = gate.status.lock() {
        *s = st.clone();
    }
    st
}

#[tauri::command]
fn license_activate(app: tauri::AppHandle, engine: State<'_, Engine>, gate: State<'_, Gate>, code: String) -> Status {
    let was = gate.active();
    let st = gate.licence.activate(&code, license::unix_now());
    if let Ok(mut s) = gate.status.lock() {
        *s = st.clone();
    }
    if st.active() && !was {
        if let Err(e) = engine.start(&app) {
            eprintln!("[uniomr] failed to start engine: {e}");
        }
    }
    st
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
            // The code and the clock record live in two separate folders.
            let data = handle.path().app_data_dir().map_err(|e| e.to_string())?;
            let local = handle.path().app_local_data_dir().unwrap_or_else(|_| data.join("local"));
            let config = handle.path().app_config_dir().unwrap_or_else(|_| data.join("config"));
            let mut stores = vec![local.join("activation")];
            if config != local {
                stores.push(config.join("activation"));
            } else {
                stores.push(data.join(".activation"));
            }
            let licence = Licence::new(license::machine_id(), stores, data, license::public_key());
            let status = licence.check(license::unix_now());
            let active = status.active();
            app.manage(Gate { licence, status: Mutex::new(status) });
            if active {
                let engine = app.state::<Engine>();
                if let Err(e) = engine.start(&handle) {
                    eprintln!("[uniomr] failed to start engine: {e}");
                }
            }
            // Keep the latest-time-seen record up to date while the app runs.
            let h2 = handle.clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(std::time::Duration::from_secs(300));
                let gate = h2.state::<Gate>();
                if gate.active() {
                    gate.licence.touch(license::unix_now());
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![engine_call, engine_restart, install_update, open_project_page, license_status, license_activate])
        .run(tauri::generate_context!())
        .expect("error while running UniOMR");
}
