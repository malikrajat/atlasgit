//! Automatic garbage collection and maintenance.
//!
//! Run periodically in the background (and on demand from the UI) in addition to
//! Git's own opportunistic `git gc --auto`:
//!   - prunes aged SQLite rows + orphaned profile/provider data and vacuums/WAL-checkpoints
//!     the app database,
//!   - drops old stopped agent/terminal session records and clears idle replay buffers (RAM),
//!   - removes orphaned worktree directories and stale temp/update/installer files,
//!   - bounds the diagnostic log file,
//!   - runs `git gc --auto` (and `git worktree prune`) on known repositories that are
//!     idle (no merge/rebase/cherry-pick/revert/bisect or lock files in progress).

use crate::defaults::now_ms;
use crate::git::engine::GitEngine;
use crate::git::repository::{validate_repo, ValidatedRepo};
use crate::git::runner::{GitRunner, RunOptions};
use crate::services::agents::AgentService;
use crate::services::logger::Logger;
use crate::store::Store;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, UNIX_EPOCH};

const DAY_MS: i64 = 86_400_000;
const HOUR_MS: i64 = 3_600_000;

fn mtime_ms(meta: &fs::Metadata) -> Option<i64> {
    meta.modified().ok().and_then(|t| {
        t.duration_since(UNIX_EPOCH)
            .ok()
            .map(|d| d.as_millis() as i64)
    })
}

fn norm_key(p: &str) -> String {
    let s = p.replace('\\', "/").trim_end_matches('/').to_string();
    if cfg!(windows) {
        s.to_lowercase()
    } else {
        s
    }
}

/// Removes stale update artifacts from `<dataDir>/updates`:
/// - interrupted `.part` downloads and leftover restart scripts older than `part_cutoff_ms`,
/// - downloaded installers older than `stale_cutoff_ms`.
///
/// Returns (files removed, bytes freed). Never follows symlinks.
pub fn cleanup_stale_updates(
    data_dir: &str,
    part_cutoff_ms: i64,
    stale_cutoff_ms: i64,
) -> (u64, u64) {
    let dir = Path::new(data_dir).join("updates");
    let Ok(entries) = fs::read_dir(&dir) else {
        return (0, 0);
    };
    let mut files = 0u64;
    let mut bytes = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() {
            continue;
        }
        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase();
        let modified = mtime_ms(&meta).unwrap_or(i64::MAX);
        let is_part = name.ends_with(".part") || name.ends_with(".cmd") || name.ends_with(".tmp");
        let is_installer = [
            ".exe",
            ".msi",
            ".dmg",
            ".pkg",
            ".appimage",
            ".deb",
            ".rpm",
            ".tar.gz",
            ".gz",
        ]
        .iter()
        .any(|e| name.ends_with(e));
        let stale = if is_part {
            modified < part_cutoff_ms
        } else if is_installer {
            modified < stale_cutoff_ms
        } else {
            false
        };
        if stale && fs::remove_file(&path).is_ok() {
            files += 1;
            bytes += meta.len();
        }
    }
    (files, bytes)
}

/// Removes stale `atlasgit-diff-*` scratch files from the OS temp directory that are
/// older than `cutoff_ms`. Only regular files with the exact prefix are touched.
pub fn cleanup_stale_temp_files(temp_dir: &Path, cutoff_ms: i64) -> (u64, u64) {
    let Ok(entries) = fs::read_dir(temp_dir) else {
        return (0, 0);
    };
    let mut files = 0u64;
    let mut bytes = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !name.starts_with("atlasgit-diff-") {
            continue;
        }
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_file() {
            continue;
        }
        if mtime_ms(&meta).unwrap_or(i64::MAX) < cutoff_ms && fs::remove_file(&path).is_ok() {
            files += 1;
            bytes += meta.len();
        }
    }
    (files, bytes)
}

/// Removes unreferenced, non-symlink directories under `worktrees_root` whose mtime is
/// older than `cutoff_ms`. Any directory referenced by an active agent run is kept,
/// as is anything that is not a direct child of the worktrees root.
pub fn cleanup_orphan_worktree_dirs(
    worktrees_root: &str,
    active_paths: &[String],
    cutoff_ms: i64,
) -> (u64, u64) {
    let root = Path::new(worktrees_root);
    let Ok(root_canon) = fs::canonicalize(root) else {
        return (0, 0);
    };
    let active: HashSet<String> = active_paths
        .iter()
        .filter(|p| !p.trim().is_empty())
        .map(|p| {
            norm_key(
                &fs::canonicalize(p)
                    .unwrap_or_else(|_| std::path::PathBuf::from(p))
                    .to_string_lossy(),
            )
        })
        .collect();
    let Ok(entries) = fs::read_dir(root) else {
        return (0, 0);
    };
    let mut dirs = 0u64;
    let mut bytes = 0u64;
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.file_type().is_dir() || meta.file_type().is_symlink() {
            continue;
        }
        let Ok(canon) = fs::canonicalize(&path) else {
            continue;
        };
        if canon.parent() != Some(root_canon.as_path()) {
            continue;
        }
        let key = norm_key(&canon.to_string_lossy());
        if active.contains(&key) {
            continue;
        }
        let modified = mtime_ms(&meta).unwrap_or(i64::MAX);
        if modified >= cutoff_ms {
            continue;
        }
        let size = dir_size(&path);
        if fs::remove_dir_all(&path).is_ok() {
            dirs += 1;
            bytes += size;
        }
    }
    (dirs, bytes)
}

fn dir_size(path: &Path) -> u64 {
    let mut total = 0u64;
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    for entry in entries.flatten() {
        let p = entry.path();
        let Ok(meta) = fs::symlink_metadata(&p) else {
            continue;
        };
        if meta.file_type().is_dir() {
            total += dir_size(&p);
        } else if meta.file_type().is_file() {
            total += meta.len();
        }
    }
    total
}

fn repo_operation_in_progress(v: &ValidatedRepo) -> bool {
    let dirs = [Path::new(&v.git_dir), Path::new(&v.common_dir)];
    let markers = [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_LOG",
        "rebase-merge",
        "rebase-apply",
        "sequencer",
    ];
    for d in dirs {
        for m in markers {
            if d.join(m).exists() {
                return true;
            }
        }
        if d.join("index.lock").exists() || d.join("gc.pid").exists() {
            return true;
        }
    }
    false
}

pub struct GcService {
    pub store: Arc<Mutex<Store>>,
    pub logger: Arc<Logger>,
    pub git: Arc<GitEngine>,
    pub agents: Arc<AgentService>,
    pub data_dir: String,
    pub worktrees_root: String,
    running: AtomicBool,
}

impl GcService {
    pub fn new(
        store: Arc<Mutex<Store>>,
        logger: Arc<Logger>,
        git: Arc<GitEngine>,
        agents: Arc<AgentService>,
        data_dir: String,
    ) -> Self {
        let worktrees_root = Path::new(&data_dir)
            .join("worktrees")
            .to_string_lossy()
            .to_string();
        GcService {
            store,
            logger,
            git,
            agents,
            data_dir,
            worktrees_root,
            running: AtomicBool::new(false),
        }
    }

    fn active_prefs(&self) -> Value {
        let st = self.store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap_or_default();
        st.get_preferences(&pid).unwrap_or_else(|_| json!({}))
    }

    fn git_gc(&self, enabled: bool) -> Value {
        if !enabled {
            return json!({ "enabled": false, "reposChecked": 0, "reposCleaned": 0, "reposSkipped": 0, "reposFailed": 0, "failures": [] });
        }
        let runner: GitRunner = self.git.runner();
        let known = {
            let st = self.store.lock().unwrap();
            st.list_known_repos().unwrap_or_default()
        };
        let mut seen: HashSet<String> = HashSet::new();
        let (mut checked, mut cleaned, mut skipped, mut failed) = (0u64, 0u64, 0u64, 0u64);
        let mut failures: Vec<Value> = Vec::new();
        for repo in known {
            let raw = repo["path"].as_str().unwrap_or("").trim().to_string();
            if raw.is_empty() || !seen.insert(norm_key(&raw)) {
                continue;
            }
            if !Path::new(&raw).exists() {
                skipped += 1;
                continue;
            }
            checked += 1;
            let v = match validate_repo(&runner, &raw) {
                Ok(v) => v,
                Err(_) => {
                    skipped += 1;
                    continue;
                }
            };
            if repo_operation_in_progress(&v) {
                skipped += 1;
                continue;
            }
            let opts = RunOptions {
                timeout_ms: Some(120_000),
                ..Default::default()
            };
            match runner.run(&v.path, &["gc", "--auto", "--quiet"], &opts) {
                Ok(_) => cleaned += 1,
                Err(e) => {
                    failed += 1;
                    let brief: String = e.message.chars().take(200).collect();
                    if failures.len() < 10 {
                        failures.push(json!({ "path": v.path, "error": brief }));
                    }
                    self.logger.warn(
                        "gc",
                        "Git automatic gc failed for a repository",
                        Some(&format!("{}: {brief}", v.path)),
                    );
                }
            }
            if Path::new(&v.common_dir).join("worktrees").exists() {
                let prune_opts = RunOptions {
                    timeout_ms: Some(30_000),
                    ..Default::default()
                };
                let _ = runner.run(&v.path, &["worktree", "prune"], &prune_opts);
            }
        }
        json!({
            "enabled": true,
            "reposChecked": checked,
            "reposCleaned": cleaned,
            "reposSkipped": skipped,
            "reposFailed": failed,
            "failures": failures
        })
    }

    /// Run garbage collection using the active profile's saved preferences.
    pub fn run(&self, trigger: &str) -> Result<Value, String> {
        let prefs = self.active_prefs();
        let include_git = prefs["autoGcGitRepositories"].as_bool().unwrap_or(true);
        let retention = prefs["autoGcRetentionDays"].as_i64().unwrap_or(30);
        self.run_with_options(trigger, include_git, retention)
    }

    /// Manual trigger: uses saved retention but lets the caller override the Git pass.
    pub fn run_manual(&self, include_git_override: Option<bool>) -> Result<Value, String> {
        let prefs = self.active_prefs();
        let include_git = include_git_override
            .unwrap_or_else(|| prefs["autoGcGitRepositories"].as_bool().unwrap_or(true));
        let retention = prefs["autoGcRetentionDays"].as_i64().unwrap_or(30);
        self.run_with_options("manual", include_git, retention)
    }

    pub fn run_with_options(
        &self,
        trigger: &str,
        include_git: bool,
        retention_days: i64,
    ) -> Result<Value, String> {
        if self
            .running
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err("Garbage collection is already running.".into());
        }
        let started = Instant::now();
        let outcome = (|| -> Result<Value, String> {
            let now = now_ms();
            let retention_days = retention_days.clamp(1, 365);
            let stale_cutoff = now - retention_days * DAY_MS;

            let database = {
                let st = self.store.lock().unwrap();
                st.gc_database(now, retention_days)?
            };
            let agents = self.agents.gc(retention_days);
            let active_worktrees: Vec<String> = self
                .agents
                .list_sessions()
                .iter()
                .filter_map(|s| s["worktreePath"].as_str().map(|s| s.to_string()))
                .collect();
            let (worktree_dirs_removed, worktree_bytes_freed) =
                cleanup_orphan_worktree_dirs(&self.worktrees_root, &active_worktrees, stale_cutoff);
            let (update_files_removed, update_bytes_freed) =
                cleanup_stale_updates(&self.data_dir, now - HOUR_MS, stale_cutoff);
            let (temp_files_removed, temp_bytes_freed) =
                cleanup_stale_temp_files(&std::env::temp_dir(), now - DAY_MS);
            let (log_files_removed, log_bytes_freed) = self.logger.gc_logs();
            let git = self.git_gc(include_git);

            let db_freed = database["freedBytes"].as_u64().unwrap_or(0);
            let agent_buffer_bytes = agents["bufferBytesFreed"].as_u64().unwrap_or(0);
            let total_freed = db_freed
                + agent_buffer_bytes
                + worktree_bytes_freed
                + update_bytes_freed
                + temp_bytes_freed
                + log_bytes_freed;
            let summary = json!({
                "trigger": trigger,
                "at": now,
                "durationMs": started.elapsed().as_millis() as u64,
                "retentionDays": retention_days,
                "includeGit": include_git,
                "database": database,
                "agents": agents,
                "worktrees": { "dirsRemoved": worktree_dirs_removed, "bytesFreed": worktree_bytes_freed },
                "files": {
                    "updateFilesRemoved": update_files_removed,
                    "updateBytesFreed": update_bytes_freed,
                    "tempFilesRemoved": temp_files_removed,
                    "tempBytesFreed": temp_bytes_freed,
                    "logFilesRemoved": log_files_removed,
                    "logBytesFreed": log_bytes_freed
                },
                "git": git,
                "totalFreedBytes": total_freed
            });
            {
                let st = self.store.lock().unwrap();
                let _ = st.set_kv("gc:lastRun", &summary.to_string());
            }
            self.logger.info(
                "gc",
                &format!(
                    "Garbage collection ({trigger}) finished in {} ms: freed {} bytes, {} git repos checked, {} skipped, {} failed",
                    summary["durationMs"].as_u64().unwrap_or(0),
                    total_freed,
                    git["reposChecked"].as_u64().unwrap_or(0),
                    git["reposSkipped"].as_u64().unwrap_or(0),
                    git["reposFailed"].as_u64().unwrap_or(0)
                ),
            );
            self.git.emit_event("gcStatus", summary.clone());
            Ok(summary)
        })();
        self.running.store(false, Ordering::SeqCst);
        outcome
    }

    /// Current GC configuration, whether a run is in progress and the last run summary.
    pub fn status(&self) -> Value {
        let prefs = self.active_prefs();
        let last_run = {
            let st = self.store.lock().unwrap();
            st.get_kv("gc:lastRun")
                .ok()
                .flatten()
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
        };
        let interval_hours = prefs["autoGcIntervalHours"]
            .as_i64()
            .unwrap_or(6)
            .clamp(1, 168);
        let enabled = prefs["autoGarbageCollection"].as_bool().unwrap_or(true);
        let last_at = last_run.as_ref().and_then(|v| v["at"].as_i64());
        json!({
            "running": self.running.load(Ordering::SeqCst),
            "enabled": enabled,
            "intervalHours": interval_hours,
            "gitRepositories": prefs["autoGcGitRepositories"].as_bool().unwrap_or(true),
            "retentionDays": prefs["autoGcRetentionDays"].as_i64().unwrap_or(30).clamp(1, 365),
            "lastRun": last_run,
            "nextRunAt": if enabled { last_at.map(|t| t + interval_hours * HOUR_MS) } else { None }
        })
    }

    pub fn should_run_auto(&self, now: i64) -> bool {
        let prefs = self.active_prefs();
        if !prefs["autoGarbageCollection"].as_bool().unwrap_or(true) {
            return false;
        }
        let interval_hours = prefs["autoGcIntervalHours"]
            .as_i64()
            .unwrap_or(6)
            .clamp(1, 168);
        let last_at = {
            let st = self.store.lock().unwrap();
            st.get_kv("gc:lastRun")
                .ok()
                .flatten()
                .and_then(|raw| serde_json::from_str::<Value>(&raw).ok())
                .and_then(|v| v["at"].as_i64())
        };
        match last_at {
            Some(t) => now.saturating_sub(t) >= interval_hours * HOUR_MS,
            None => true,
        }
    }

    /// Starts the lightweight background scheduler: an initial pass after startup,
    /// then a check every 30s that runs only when the configured interval elapsed.
    pub fn spawn_background(self: &Arc<Self>) {
        let svc = self.clone();
        std::thread::spawn(move || {
            // Give the UI, Git engine and network calls time to settle before the first pass.
            std::thread::sleep(Duration::from_secs(20));
            loop {
                if svc.should_run_auto(now_ms()) {
                    if let Err(err) = svc.run("auto") {
                        if !err.contains("already running") {
                            svc.logger.warn(
                                "gc",
                                "Automatic garbage collection failed",
                                Some(&err),
                            );
                        }
                    }
                }
                std::thread::sleep(Duration::from_secs(30));
            }
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::agents::AgentService;

    fn temp_dir(label: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atlasgit-gc-{}-{}",
            label,
            crate::defaults::new_id("")
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn stale_updates_and_temp_files_are_removed_only_when_old() {
        let dir = temp_dir("files");
        let updates = dir.join("updates");
        fs::create_dir_all(&updates).unwrap();
        fs::write(
            updates.join("atlasgit-Setup-1.2.0.exe"),
            b"MZ-old-installer",
        )
        .unwrap();
        fs::write(updates.join("atlasgit-Setup-1.2.0.exe.part"), b"partial").unwrap();
        fs::write(updates.join("install-update.cmd"), b"@echo off").unwrap();
        fs::write(updates.join("keep.txt"), b"unmanaged").unwrap();
        let data = dir.to_string_lossy().to_string();

        // Future cutoffs mean "everything already exists older than cutoff".
        let (files, bytes) = cleanup_stale_updates(&data, i64::MAX, i64::MAX);
        assert_eq!(files, 3);
        assert!(bytes > 0);
        assert!(!updates.join("atlasgit-Setup-1.2.0.exe").exists());
        assert!(!updates.join("atlasgit-Setup-1.2.0.exe.part").exists());
        assert!(!updates.join("install-update.cmd").exists());
        assert!(
            updates.join("keep.txt").exists(),
            "unmanaged files must be preserved"
        );

        // Zero cutoffs keep everything (nothing is older than epoch 0 in practice,
        // so only verify the keep path does not delete fresh files).
        fs::write(updates.join("fresh.exe.part"), b"fresh").unwrap();
        let before = fs::read_dir(&updates).unwrap().count();
        let (kept, _) = cleanup_stale_updates(&data, 0, 0);
        assert_eq!(kept, 0);
        assert_eq!(fs::read_dir(&updates).unwrap().count(), before);

        let tmp = temp_dir("tmp");
        fs::write(tmp.join("atlasgit-diff-123-file"), b"tmp").unwrap();
        fs::write(tmp.join("other-file"), b"keep").unwrap();
        let (removed, _) = cleanup_stale_temp_files(&tmp, i64::MAX);
        assert_eq!(removed, 1);
        assert!(!tmp.join("atlasgit-diff-123-file").exists());
        assert!(tmp.join("other-file").exists());
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn orphan_worktree_dirs_respect_active_sessions_and_keep_root() {
        let root = temp_dir("wt-root");
        let orphan = root.join("repo-old-branch");
        let active = root.join("repo-active-branch");
        fs::create_dir_all(&orphan).unwrap();
        fs::create_dir_all(&active).unwrap();
        fs::write(orphan.join("file.txt"), b"hello").unwrap();
        fs::write(root.join("not-a-directory.txt"), b"x").unwrap();
        let root_str = root.to_string_lossy().to_string();
        let active_paths = vec![active.to_string_lossy().to_string()];

        let (removed, bytes) = cleanup_orphan_worktree_dirs(&root_str, &active_paths, i64::MAX);
        assert_eq!(removed, 1);
        assert!(bytes >= 5);
        assert!(!orphan.exists());
        assert!(
            active.exists(),
            "active session worktrees must be preserved"
        );
        assert!(root.join("not-a-directory.txt").exists());

        // A cutoff in the past must never remove fresh directories.
        let fresh = root.join("repo-fresh-branch");
        fs::create_dir_all(&fresh).unwrap();
        let (removed2, _) = cleanup_orphan_worktree_dirs(&root_str, &active_paths, 0);
        assert_eq!(removed2, 0);
        assert!(fresh.exists());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn service_prunes_database_sessions_and_runs_git_gc() {
        let dir = temp_dir("service");
        let data = dir.to_string_lossy().to_string();
        let db_path = dir.join("atlasgit.db").to_string_lossy().to_string();
        let logs_dir = dir.join("logs").to_string_lossy().to_string();
        let store = Arc::new(Mutex::new(Store::open(&db_path).unwrap()));
        let logger = Arc::new(Logger::new_headless(&logs_dir));
        let git = Arc::new(GitEngine::new_headless(store.clone()));
        let wt_root = dir.join("worktrees").to_string_lossy().to_string();
        let workers = dir.join("worker-repo");
        fs::create_dir_all(&workers).unwrap();

        // Register a real Git repository for the Git GC pass.
        let repo = crate::git::runner::GitRunner::new("git");
        let repo_str = workers.to_string_lossy().to_string();
        let opts = RunOptions::default();
        repo.run(&repo_str, &["init", "-b", "main"], &opts).unwrap();
        repo.run(&repo_str, &["config", "user.name", "GC Test"], &opts)
            .unwrap();
        repo.run(
            &repo_str,
            &["config", "user.email", "gc@example.test"],
            &opts,
        )
        .unwrap();
        repo.run(&repo_str, &["config", "commit.gpgsign", "false"], &opts)
            .unwrap();
        fs::write(workers.join("a.txt"), "hello\n").unwrap();
        repo.run(&repo_str, &["add", "-A"], &opts).unwrap();
        repo.run(&repo_str, &["commit", "-m", "init"], &opts)
            .unwrap();

        let now = now_ms();
        let old = now - 400 * DAY_MS;
        {
            let st = store.lock().unwrap();
            st.upsert_known_repo(&json!({ "path": repo_str, "name": "worker-repo", "bookmark": false, "lastOpenedAt": now })).unwrap();
            st.conn
                .execute(
                    "INSERT INTO ai_usage (ts, provider_id, model, feature, input_tokens, output_tokens, requests, ok) VALUES (?, 'p', 'm', 'f', 1, 1, 1, 1)",
                    rusqlite::params![old],
                )
                .unwrap();
            st.conn
                .execute(
                    "INSERT INTO undo_entries (repo_path, label, kind, before, after, head_mode, created_at, undone) VALUES (?, 'x', 'k', '{}', '{}', 'hard', ?, 0)",
                    rusqlite::params![repo_str, old],
                )
                .unwrap();
            // Persisted non-running session past retention referencing a missing worktree.
            st.set_kv(
                "agentSessions",
                &json!([{
                    "id": "old-session", "repoPath": repo_str, "worktreePath": dir.join("worktrees").join("gone").to_string_lossy(),
                    "branch": "old", "baseBranch": "main", "agentKind": "custom", "agentLabel": "Old",
                    "command": "x", "status": "stopped", "createdAt": old, "setupCommands": []
                }])
                .to_string(),
            )
            .unwrap();
        }
        let agents = Arc::new(AgentService::new(
            store.clone(),
            git.clone(),
            wt_root,
            logger.clone(),
        ));
        let gc = GcService::new(
            store.clone(),
            logger.clone(),
            git.clone(),
            agents.clone(),
            data.clone(),
        );

        let summary = gc.run_with_options("test", true, 30).unwrap();
        assert_eq!(
            summary["database"]["aiUsageDeleted"], 1,
            "summary: {summary}"
        );
        assert_eq!(summary["database"]["undoEntriesDeleted"], 1);
        assert_eq!(summary["agents"]["sessionsRemoved"], 1);
        assert_eq!(summary["git"]["reposChecked"], 1);
        assert_eq!(summary["git"]["reposCleaned"], 1);
        assert_eq!(summary["git"]["reposFailed"], 0);
        assert!(summary["at"].as_i64().unwrap() >= now);
        assert!(summary["totalFreedBytes"].as_u64().is_some());

        // Last run and status are persisted.
        let status = gc.status();
        assert_eq!(status["lastRun"]["trigger"], "test");
        assert_eq!(status["enabled"], true);
        assert!(
            !gc.should_run_auto(now_ms()),
            "just-ran GC must respect the interval"
        );
        assert_eq!(
            agents.list_sessions().len(),
            0,
            "stale session record must be dropped"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
