//! Engine sidecar process management and request/response routing.
//!
//! Diagnostics: everything the engine writes to stderr, plus spawn failures
//! and exit codes, is appended to `<app data>/logs/shell.log`, and the last
//! lines are included in the error returned to the UI so a failure on a
//! user's machine can be diagnosed from a screenshot.

use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;
use tokio::sync::oneshot;

type Pending = Arc<Mutex<HashMap<u64, oneshot::Sender<Value>>>>;

/// Long-running engine calls (batch recognition, large PDF exports) may take
/// minutes; anything longer is treated as a hung engine.
const CALL_TIMEOUT: Duration = Duration::from_secs(600);
const TAIL_LINES: usize = 25;

#[derive(Default)]
struct Diag {
    log_file: Option<PathBuf>,
    tail: VecDeque<String>,
    last_error: Option<String>,
}

impl Diag {
    fn record(&mut self, line: &str) {
        if let Some(path) = &self.log_file {
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
                let _ = writeln!(f, "{line}");
            }
        }
        eprintln!("{line}");
        self.tail.push_back(line.to_string());
        while self.tail.len() > TAIL_LINES {
            self.tail.pop_front();
        }
    }

    fn summary(&self) -> String {
        let mut s = self.last_error.clone().unwrap_or_else(|| "The engine is not running.".into());
        if !self.tail.is_empty() {
            s.push_str("\n--- engine output ---\n");
            s.push_str(&self.tail.iter().cloned().collect::<Vec<_>>().join("\n"));
        }
        if let Some(p) = &self.log_file {
            s.push_str(&format!("\n(log: {})", p.display()));
        }
        s
    }
}

#[derive(Default)]
pub struct Engine {
    child: Mutex<Option<CommandChild>>,
    pending: Pending,
    next_id: AtomicU64,
    diag: Arc<Mutex<Diag>>,
}

impl Engine {
    /// Spawn the engine. In release builds this is the bundled one-folder
    /// engine in the app's resources. For development, setting `UNIOMR_ENGINE_PYTHON`
    /// (e.g. to `python`) runs `python -m uniomr` from the repository's
    /// `engine/` folder instead.
    pub fn start(&self, app: &AppHandle) -> Result<(), String> {
        let result = self.spawn(app);
        if let Err(e) = &result {
            let mut d = self.diag.lock().unwrap();
            d.last_error = Some(format!("Cannot start the engine: {e}"));
            d.record(&format!("[uniomr] cannot start engine: {e}"));
        }
        result
    }

    /// Stop the engine process (before the app exits for an update).
    pub fn stop(&self) {
        if let Some(child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
        }
    }

    fn spawn(&self, app: &AppHandle) -> Result<(), String> {
        if let Some(old) = self.child.lock().unwrap().take() {
            let _ = old.kill();
        }
        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        let logs = data_dir.join("logs");
        std::fs::create_dir_all(&logs).map_err(|e| format!("cannot create {}: {e}", logs.display()))?;
        {
            let mut d = self.diag.lock().unwrap();
            d.log_file = Some(logs.join("shell.log"));
            d.last_error = None;
            d.tail.clear();
            d.record(&format!("[uniomr] starting engine, data dir {}", data_dir.display()));
        }
        let data_arg = data_dir.to_string_lossy().to_string();

        let command = match std::env::var("UNIOMR_ENGINE_PYTHON") {
            Ok(python) if !python.is_empty() => {
                let engine_dir = std::env::var("UNIOMR_ENGINE_DIR").unwrap_or_else(|_| "../../engine".into());
                app.shell()
                    .command(python)
                    .args(["-m", "uniomr", "--stdio", "--data-dir", &data_arg])
                    .current_dir(engine_dir)
            }
            _ => {
                // The engine is a one-folder build bundled as a resource
                // (<resources>/engine/uniomr-engine[.exe]): it starts in well
                // under a second because nothing has to be unpacked.
                let exe = if cfg!(windows) { "uniomr-engine.exe" } else { "uniomr-engine" };
                let dir = app.path().resource_dir().map_err(|e| e.to_string())?.join("engine");
                let path = dir.join(exe);
                if !path.exists() {
                    return Err(format!("engine executable not found at {}", path.display()));
                }
                app.shell()
                    .command(path.to_string_lossy().to_string())
                    .args(["--stdio", "--data-dir", &data_arg])
                    .current_dir(dir)
            }
        }
        // Force UTF-8 for any text the Python runtime prints.
        .env("PYTHONIOENCODING", "utf-8")
        .env("PYTHONUTF8", "1");

        let (mut rx, child) = command.spawn().map_err(|e| format!("{e}"))?;
        *self.child.lock().unwrap() = Some(child);

        let pending = self.pending.clone();
        let diag = self.diag.clone();
        tauri::async_runtime::spawn(async move {
            let mut buf: Vec<u8> = Vec::new();
            let mut err_buf: Vec<u8> = Vec::new();
            while let Some(event) = rx.recv().await {
                match event {
                    CommandEvent::Stdout(chunk) => {
                        // Output may arrive split or coalesced; frame on '\n'.
                        buf.extend_from_slice(&chunk);
                        while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
                            let line: Vec<u8> = buf.drain(..=pos).collect();
                            route(&pending, &line, &diag);
                        }
                    }
                    CommandEvent::Stderr(chunk) => {
                        err_buf.extend_from_slice(&chunk);
                        while let Some(pos) = err_buf.iter().position(|b| *b == b'\n') {
                            let line: Vec<u8> = err_buf.drain(..=pos).collect();
                            let text = String::from_utf8_lossy(&line).trim_end().to_string();
                            if !text.is_empty() {
                                diag.lock().unwrap().record(&format!("[engine] {text}"));
                            }
                        }
                    }
                    CommandEvent::Terminated(status) => {
                        let msg = format!("The engine stopped unexpectedly (exit code {:?}).", status.code);
                        let summary = {
                            let mut d = diag.lock().unwrap();
                            if !err_buf.is_empty() {
                                let rest = String::from_utf8_lossy(&err_buf).trim_end().to_string();
                                d.record(&format!("[engine] {rest}"));
                            }
                            d.record(&format!("[uniomr] {msg}"));
                            d.last_error = Some(msg);
                            d.summary()
                        };
                        fail_all(&pending, &summary);
                        break;
                    }
                    CommandEvent::Error(e) => diag.lock().unwrap().record(&format!("[uniomr] engine error: {e}")),
                    _ => {}
                }
            }
        });
        Ok(())
    }

    pub async fn call(&self, method: &str, params: Value) -> Result<Value, String> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().unwrap().insert(id, tx);
        let mut line = serde_json::to_vec(&json!({ "id": id, "method": method, "params": params })).map_err(|e| e.to_string())?;
        line.push(b'\n');
        {
            let mut guard = self.child.lock().unwrap();
            let Some(child) = guard.as_mut() else {
                self.pending.lock().unwrap().remove(&id);
                return Err(self.diag.lock().unwrap().summary());
            };
            if let Err(e) = child.write(&line) {
                self.pending.lock().unwrap().remove(&id);
                let mut d = self.diag.lock().unwrap();
                d.last_error = Some(format!("Engine write failed: {e}"));
                return Err(d.summary());
            }
        }
        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(resp)) => Ok(resp),
            Ok(Err(_)) => Err(self.diag.lock().unwrap().summary()),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err("Engine did not respond in time".into())
            }
        }
    }
}

fn route(pending: &Pending, line: &[u8], diag: &Arc<Mutex<Diag>>) {
    let Ok(msg) = serde_json::from_slice::<Value>(line) else {
        diag.lock().unwrap().record(&format!("[engine stdout] {}", String::from_utf8_lossy(line).trim_end()));
        return;
    };
    if msg.get("event").and_then(Value::as_str) == Some("ready") {
        diag.lock().unwrap().record("[uniomr] engine ready");
        return;
    }
    if let Some(id) = msg.get("id").and_then(Value::as_u64) {
        if let Some(tx) = pending.lock().unwrap().remove(&id) {
            let _ = tx.send(msg);
        }
    }
}

fn fail_all(pending: &Pending, message: &str) {
    for (_, tx) in pending.lock().unwrap().drain() {
        let _ = tx.send(json!({ "error": { "code": "engine_unreachable", "message": message } }));
    }
}
