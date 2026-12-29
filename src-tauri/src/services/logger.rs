use crate::defaults::now_ms;
use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub struct Logger {
    entries: Mutex<Vec<Value>>,
    file_path: PathBuf,
    app: Option<AppHandle>,
    extended: AtomicBool,
}

/// Cap the on-disk log at 5 MB (rotated to `atlasgit.log.1`). Combined with the
/// bounded in-memory ring this keeps disk/RAM usage predictable for long-running
/// sessions and large repositories.
pub const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;
const MAX_DETAIL_CHARS: usize = 4000;
const MAX_TEXT_CHARS: usize = 600;

fn clamp_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect()
    }
}

impl Logger {
    pub fn new(logs_dir: &str, app: AppHandle) -> Self {
        let mut logger = Self::new_headless(logs_dir);
        logger.app = Some(app);
        logger
    }

    /// Test/headless constructor: events are written to the log file only.
    pub fn new_headless(logs_dir: &str) -> Self {
        let dir = std::path::Path::new(logs_dir);
        let _ = fs::create_dir_all(dir);
        crate::fsperm::harden_private_dir(dir);
        let file_path = PathBuf::from(logs_dir).join("atlasgit.log");
        crate::fsperm::harden_private_file(&file_path);
        Logger {
            entries: Mutex::new(Vec::new()),
            file_path,
            app: None,
            extended: AtomicBool::new(false),
        }
    }

    fn open_log_append(path: &PathBuf) -> std::io::Result<std::fs::File> {
        let mut opts = OpenOptions::new();
        opts.create(true).append(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        opts.open(path)
    }

    pub fn set_extended(&self, extended: bool) {
        self.extended.store(extended, Ordering::Relaxed);
    }

    pub fn file_path(&self) -> String {
        self.file_path.to_string_lossy().to_string()
    }

    fn rotate_if_needed(&self) {
        let too_big = fs::metadata(&self.file_path)
            .map(|m| m.len() >= MAX_LOG_BYTES)
            .unwrap_or(false);
        if !too_big {
            return;
        }
        let rotated = self.file_path.with_extension("log.1");
        let _ = fs::remove_file(&rotated);
        let _ = fs::rename(&self.file_path, &rotated);
    }

    pub fn log(&self, level: &str, scope: &str, message: &str, detail: Option<&str>) {
        if level == "info" && !self.extended.load(Ordering::Relaxed) {
            return;
        }
        let scope = clamp_chars(scope, 60);
        let message = clamp_chars(message, MAX_TEXT_CHARS);
        let detail = detail.map(|d| clamp_chars(d, MAX_DETAIL_CHARS));
        let mut entry = json!({ "ts": now_ms(), "level": level, "scope": scope.as_str(), "message": message.as_str() });
        if let Some(d) = detail.as_deref().filter(|s| !s.is_empty()) {
            entry["detail"] = json!(d);
        }
        let line = format!(
            "{} [{}] [{}] {}{}\n",
            now_ms(),
            level.to_uppercase(),
            scope,
            message,
            detail
                .as_deref()
                .map(|d| format!(" — {}", d.replace('\n', " | ")))
                .unwrap_or_default()
        );
        self.rotate_if_needed();
        if let Ok(mut f) = Self::open_log_append(&self.file_path) {
            let _ = f.write_all(line.as_bytes());
        }
        crate::fsperm::harden_private_file(&self.file_path);
        {
            let mut entries = self.entries.lock().unwrap();
            entries.push(entry.clone());
            let len = entries.len();
            if len > 1500 {
                entries.drain(0..len - 1500);
            }
        }
        if let Some(app) = &self.app {
            let _ = app.emit("atlas-event", json!({ "kind": "log", "payload": entry }));
        }
    }

    /// Garbage collection: remove the rotated backup and trim an oversized active
    /// log file to its most recent half. Returns (files removed, bytes freed).
    pub fn gc_logs(&self) -> (u64, u64) {
        let mut files = 0u64;
        let mut bytes = 0u64;
        let rotated = self.file_path.with_extension("log.1");
        if let Ok(meta) = fs::metadata(&rotated) {
            if fs::remove_file(&rotated).is_ok() {
                files += 1;
                bytes += meta.len();
            }
        }
        if let Ok(meta) = fs::metadata(&self.file_path) {
            let size = meta.len();
            if size > MAX_LOG_BYTES {
                let keep = (MAX_LOG_BYTES / 2) as usize;
                if let Ok(data) = fs::read(&self.file_path) {
                    let start = data.len().saturating_sub(keep);
                    // Start at a line boundary.
                    let start = data[start..]
                        .iter()
                        .position(|b| *b == b'\n')
                        .map(|p| start + p + 1)
                        .unwrap_or(data.len());
                    if fs::write(&self.file_path, &data[start..]).is_ok() {
                        bytes += start as u64;
                    }
                    crate::fsperm::harden_private_file(&self.file_path);
                }
            }
        }
        (files, bytes)
    }

    pub fn info(&self, scope: &str, message: &str) {
        self.log("info", scope, message, None);
    }
    pub fn warn(&self, scope: &str, message: &str, detail: Option<&str>) {
        self.log("warn", scope, message, detail);
    }
    pub fn error(&self, scope: &str, message: &str, detail: Option<&str>) {
        self.log("error", scope, message, detail);
    }

    pub fn get_entries(&self, limit: usize) -> Vec<Value> {
        let entries = self.entries.lock().unwrap();
        let start = entries.len().saturating_sub(limit.max(1));
        entries[start..].to_vec()
    }

    pub fn clear(&self) {
        self.entries.lock().unwrap().clear();
        let _ = fs::write(&self.file_path, "");
        crate::fsperm::harden_private_file(&self.file_path);
    }

    pub fn export_diagnostics(&self, path: &str, extra: Value) -> Result<(), String> {
        let logs = self.get_entries(300);
        let data = json!({
            "format": "atlasgit-diagnostics-v1",
            "exportedAt": now_ms(),
            "info": extra,
            "logs": logs
        });
        fs::write(
            path,
            serde_json::to_string_pretty(&data).unwrap_or_else(|_| data.to_string()),
        )
        .map_err(|e| format!("Could not write diagnostics file: {e}"))
    }
}
