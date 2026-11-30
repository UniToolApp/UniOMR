//! Engine sidecar process management and request/response routing.

use serde_json::{json, Value};
use std::collections::HashMap;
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

#[derive(Default)]
pub struct Engine {
    child: Mutex<Option<CommandChild>>,
    pending: Pending,
    next_id: AtomicU64,
}

impl Engine {
    /// Spawn the engine. In release builds this is the bundled
    /// `uniomr-engine` sidecar. For development, setting `UNIOMR_ENGINE_PYTHON`
    /// (e.g. to `python`) runs `python -m uniomr` from the repository's
    /// `engine/` folder instead.
    pub fn start(&self, app: &AppHandle) -> Result<(), String> {
        if let Some(old) = self.child.lock().unwrap().take() {
            let _ = old.kill();
        }
        let data_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
        std::fs::create_dir_all(&data_dir).map_err(|e| e.to_string())?;
        let data_arg = data_dir.to_string_lossy().to_string();

        let command = match std::env::var("UNIOMR_ENGINE_PYTHON") {
            Ok(python) if !python.is_empty() => {
                let engine_dir = std::env::var("UNIOMR_ENGINE_DIR").unwrap_or_else(|_| "../../engine".into());
                app.shell()
                    .command(python)
                    .args(["-m", "uniomr", "--stdio", "--data-dir", &data_arg])
                    .current_dir(engine_dir)
            }
            _ => app
                .shell()
                .sidecar("uniomr-engine")
                .map_err(|e| e.to_string())?
                .args(["--stdio", "--data-dir", &data_arg]),
        };

        let (mut rx, child) = command.spawn().map_err(|e| format!("cannot start engine: {e}"))?;
        *self.child.lock().unwrap() = Some(child);

        let pending = self.pending.clone();
        tauri::async_runtime::spawn(async move {
            let mut buf: Vec<u8> = Vec::new();
            while let Some(event) = rx.recv().await {
                match event {
                    CommandEvent::Stdout(chunk) => {
                        // Output may arrive split or coalesced; frame on '\n'.
                        buf.extend_from_slice(&chunk);
                        while let Some(pos) = buf.iter().position(|b| *b == b'\n') {
                            let line: Vec<u8> = buf.drain(..=pos).collect();
                            route(&pending, &line);
                        }
                    }
                    CommandEvent::Stderr(line) => eprintln!("[engine] {}", String::from_utf8_lossy(&line).trim_end()),
                    CommandEvent::Terminated(status) => {
                        eprintln!("[uniomr] engine exited: {:?}", status.code);
                        fail_all(&pending, "The engine stopped unexpectedly. Restart the application.");
                        break;
                    }
                    CommandEvent::Error(e) => eprintln!("[uniomr] engine error: {e}"),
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
            let child = guard.as_mut().ok_or("Engine is not running")?;
            if let Err(e) = child.write(&line) {
                self.pending.lock().unwrap().remove(&id);
                return Err(format!("Engine write failed: {e}"));
            }
        }
        match tokio::time::timeout(CALL_TIMEOUT, rx).await {
            Ok(Ok(resp)) => Ok(resp),
            Ok(Err(_)) => Err("Engine closed the request".into()),
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                Err("Engine did not respond in time".into())
            }
        }
    }
}

fn route(pending: &Pending, line: &[u8]) {
    let Ok(msg) = serde_json::from_slice::<Value>(line) else {
        eprintln!("[uniomr] non-JSON engine output ignored");
        return;
    };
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
