use super::advanced::*;
use super::branching::*;
use super::conflict::*;
use super::diff::*;
use super::gitflow::*;
use super::graph::*;
use super::rebase::*;
use super::repository::*;
use super::runner::{GitError, GitRunner, RunOptions};
use super::staging::*;
use super::stash_tags::*;
use super::undo::*;
use crate::defaults::{gitignore_templates, license_templates, now_ms};
use crate::store::Store;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

pub struct GitEngine {
    pub store: Arc<Mutex<Store>>,
    pub app: Option<AppHandle>,
    pub providers: Option<Arc<crate::services::providers::ProviderService>>,
}

fn arg_str(args: &Value, key: &str) -> String {
    args.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn arg_opt(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

fn arg_strs(args: &Value, key: &str) -> Vec<String> {
    args.get(key)
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

fn basename_of(p: &str) -> String {
    Path::new(p)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(p)
        .to_string()
}

fn parse_command_line(cmd: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let chars: Vec<char> = cmd.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let ch = chars[i];
        if let Some(q) = quote {
            if ch == q {
                quote = None;
            } else if ch == '\\' && q == '"' && i + 1 < chars.len() && chars[i + 1] == '"' {
                cur.push('"');
                i += 1;
            } else {
                cur.push(ch);
            }
        } else if ch == '"' || ch == '\'' {
            quote = Some(ch);
        } else if ch.is_whitespace() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(ch);
        }
        i += 1;
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn quote_arg(arg: &str) -> String {
    let safe = !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_./:=+-".contains(c));
    if safe {
        arg.to_string()
    } else {
        format!("\"{}\"", arg.replace('"', "\\\""))
    }
}

fn spawn_detached(command: &str, args: &[String], cwd: &str) -> Result<(), String> {
    let lower = command.to_lowercase();
    let mut cmd;
    if cfg!(windows) && (lower.ends_with(".cmd") || lower.ends_with(".bat")) {
        let line = std::iter::once(command.to_string())
            .chain(args.iter().cloned())
            .map(|a| quote_arg(&a))
            .collect::<Vec<_>>()
            .join(" ");
        cmd = std::process::Command::new(
            std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into()),
        );
        cmd.args(["/d", "/s", "/c", &format!("\"{line}\"")]);
    } else {
        cmd = std::process::Command::new(command);
        cmd.args(args);
    }
    cmd.current_dir(cwd)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x00000008 | 0x00000200); // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
    }
    cmd.spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not start {command}: {e}"))
}

fn open_folder_or_url(target: &str) -> Result<String, String> {
    if cfg!(windows) {
        let mut cmd = std::process::Command::new("explorer.exe");
        cmd.arg(target);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        cmd.spawn()
            .map(|_| "Opened in File Explorer".to_string())
            .map_err(|e| format!("Could not open path: {e}"))
    } else if cfg!(target_os = "macos") {
        std::process::Command::new("open")
            .arg(target)
            .spawn()
            .map(|_| "Opened".to_string())
            .map_err(|e| e.to_string())
    } else {
        std::process::Command::new("xdg-open")
            .arg(target)
            .spawn()
            .map(|_| "Opened".to_string())
            .map_err(|e| e.to_string())
    }
}

impl GitEngine {
    pub fn new(store: Arc<Mutex<Store>>, app: AppHandle) -> Self {
        GitEngine {
            store,
            app: Some(app),
            providers: None,
        }
    }

    pub fn with_providers(
        mut self,
        providers: Arc<crate::services::providers::ProviderService>,
    ) -> Self {
        self.providers = Some(providers);
        self
    }

    /// Test/headless constructor: event emission is disabled.
    pub fn new_headless(store: Arc<Mutex<Store>>) -> Self {
        GitEngine {
            store,
            app: None,
            providers: None,
        }
    }

    fn askpass_env_for_urls(
        &self,
        urls: &[String],
        repo_path: Option<&str>,
    ) -> Vec<(String, String)> {
        let Some(providers) = &self.providers else {
            return Vec::new();
        };
        let mut map = serde_json::Map::new();
        for url in urls {
            if let Some((username, token)) = providers.credentials_for_url_in_repo(url, repo_path) {
                if let Some(host) = crate::services::providers::host_from_url(url) {
                    map.insert(host, json!({ "username": username, "token": token }));
                }
            }
        }
        if map.is_empty() {
            return Vec::new();
        }
        let exe = std::env::current_exe()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_default();
        vec![
            ("GIT_ASKPASS".to_string(), exe),
            ("GIT_ASKPASS_REQUIRE".to_string(), "force".to_string()),
            ("ATLAS_GIT_AUTH".to_string(), Value::Object(map).to_string()),
            ("GIT_CONFIG_COUNT".to_string(), "1".to_string()),
            (
                "GIT_CONFIG_KEY_0".to_string(),
                "credential.helper".to_string(),
            ),
            ("GIT_CONFIG_VALUE_0".to_string(), String::new()),
        ]
    }

    fn remote_urls(&self, repo_path: &str, remote: Option<&str>, all: bool) -> Vec<String> {
        let runner = self.runner();
        let opts = RunOptions::default();
        let mut urls: Vec<String> = Vec::new();
        if let Some(name) = remote.filter(|s| !s.trim().is_empty()) {
            for args in [
                vec!["remote", "get-url", name],
                vec!["remote", "get-url", "--push", name],
            ] {
                if let Ok(u) = runner.text(repo_path, &args, &opts) {
                    let u = u.trim().to_string();
                    if !u.is_empty() && !urls.contains(&u) {
                        urls.push(u);
                    }
                }
            }
        } else if all || remote.is_none() {
            if let Ok(out) = runner.text(
                repo_path,
                &["config", "--get-regexp", r"^remote\..*\.(url|pushurl)$"],
                &opts,
            ) {
                for line in out.lines() {
                    if let Some((_, url)) = line.split_once(' ') {
                        let url = url.trim().to_string();
                        if !url.is_empty() && !urls.contains(&url) {
                            urls.push(url);
                        }
                    }
                }
            }
        }
        urls
    }

    fn network_runner(&self, repo_path: &str, remote: Option<&str>, all: bool) -> GitRunner {
        let urls = self.remote_urls(repo_path, remote, all);
        let envs = self.askpass_env_for_urls(&urls, Some(repo_path));
        if envs.is_empty() {
            self.runner()
        } else {
            self.runner().with_envs(envs)
        }
    }

    fn retry_after_auth_refresh<T>(
        &self,
        urls: &[String],
        repo_path: Option<&str>,
        result: Result<T, GitError>,
        retry: impl FnOnce(&GitRunner) -> Result<T, GitError>,
    ) -> Result<T, GitError> {
        match result {
            Err(err) if crate::services::providers::is_auth_error(&err.message) => {
                let Some(providers) = &self.providers else {
                    return Err(err);
                };
                if providers.refresh_credentials_for_urls(urls, repo_path) {
                    let envs = self.askpass_env_for_urls(urls, repo_path);
                    let runner = self.runner().with_envs(envs);
                    retry(&runner)
                } else {
                    Err(err)
                }
            }
            other => other,
        }
    }

    pub fn runner(&self) -> GitRunner {
        let exe = {
            let st = self.store.lock().unwrap();
            let pid = st.get_active_profile_id().unwrap_or_default();
            let prefs = st.get_preferences(&pid).unwrap_or_else(|_| json!({}));
            prefs["gitExecutable"]
                .as_str()
                .unwrap_or("git")
                .trim()
                .to_string()
        };
        GitRunner::new(if exe.is_empty() {
            "git".to_string()
        } else {
            exe
        })
    }

    pub fn emit_event(&self, kind: &str, payload: Value) {
        if let Some(app) = &self.app {
            let _ = app.emit("atlas-event", json!({ "kind": kind, "payload": payload }));
        }
    }

    fn kv_get(&self, key: &str) -> Option<String> {
        let st = self.store.lock().unwrap();
        st.get_kv(key).ok().flatten()
    }
    fn kv_set(&self, key: &str, value: &str) {
        let st = self.store.lock().unwrap();
        let _ = st.set_kv(key, value);
    }
    fn kv_delete(&self, key: &str) {
        let st = self.store.lock().unwrap();
        let _ = st.delete_kv(key);
    }

    pub fn snapshot(
        &self,
        repo_path: &str,
        pre_validated: Option<&ValidatedRepo>,
    ) -> Result<Value, String> {
        let runner = self.runner();
        let mut snap =
            get_repo_snapshot(&runner, repo_path, pre_validated).map_err(|e| e.message)?;
        if let Some(path) = snap["path"].as_str() {
            let raw = self.kv_get(&format!("pinned:{path}"));
            let pinned: Vec<String> = raw
                .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
                .unwrap_or_default();
            if let Some(branches) = snap["branches"].as_array_mut() {
                for b in branches.iter_mut() {
                    if b["isRemote"].as_bool() == Some(false) {
                        let name = b["name"].as_str().unwrap_or("");
                        b["isPinned"] = json!(pinned.iter().any(|p| p == name));
                    }
                }
            }
        }
        Ok(snap)
    }

    fn touch_known(&self, snap: &Value) {
        let Some(path) = snap["path"].as_str() else {
            return;
        };
        let mut fields = serde_json::Map::new();
        if let Some(name) = snap["name"].as_str() {
            fields.insert("name".into(), json!(name));
        }
        let head = &snap["head"];
        let cur_branch = if head["type"].as_str() == Some("branch") {
            head["branch"].as_str().map(|s| s.to_string())
        } else if head["type"].as_str() == Some("detached") {
            Some("detached HEAD".to_string())
        } else {
            None
        };
        if let Some(b) = cur_branch {
            fields.insert("currentBranch".into(), json!(b));
        }
        fields.insert(
            "dirty".into(),
            json!(snap["files"]
                .as_array()
                .map(|a| !a.is_empty())
                .unwrap_or(false)),
        );
        if let Some(a) = snap["ahead"].as_i64() {
            fields.insert("ahead".into(), json!(a));
        }
        if let Some(b) = snap["behind"].as_i64() {
            fields.insert("behind".into(), json!(b));
        }
        if let Some(url) = snap["remotes"]
            .as_array()
            .and_then(|a| a.first())
            .and_then(|r| r["fetchUrl"].as_str())
        {
            fields.insert("remoteUrl".into(), json!(url));
        }
        if let Some(ms) = snap["lastModifiedAt"].as_i64() {
            // Store 0 explicitly for clean repositories so stale modification times do not
            // keep influencing repository-list ordering after the working tree is cleaned.
            fields.insert("lastModifiedAt".into(), json!(ms));
        }
        fields.insert("missing".into(), json!(false));
        let st = self.store.lock().unwrap();
        let _ = st.touch_known_repo(path, &Value::Object(fields));
    }

    fn emit(&self, snap: &Value, operation: &str) -> Result<Value, String> {
        self.touch_known(snap);
        let repo_path = snap["path"].as_str().unwrap_or("").to_string();
        self.emit_event(
            "repoChanged",
            json!({ "repoPath": repo_path, "operation": operation, "snapshot": snap }),
        );
        Ok(snap.clone())
    }

    pub fn refresh(&self, repo_path: &str, operation: &str) -> Result<Value, String> {
        let snap = self.snapshot(repo_path, None)?;
        self.emit(&snap, operation)
    }

    fn pending_key(repo_path: &str) -> String {
        format!("undoPending:{repo_path}")
    }

    fn mutate<F>(
        &self,
        repo_path: &str,
        label: &str,
        kind: &str,
        head_mode: &str,
        allow: &[&str],
        f: F,
    ) -> Result<Value, GitError>
    where
        F: FnOnce() -> Result<(), GitError>,
    {
        let runner = self.runner();
        let key = Self::pending_key(repo_path);
        let existing_pending = self.kv_get(&key);
        let before = capture_refs(&runner, repo_path).ok();
        if let Err(err) = f() {
            let snap = self.snapshot(repo_path, None).ok();
            if let Some(snap) = snap {
                let conflict_now = snap["files"]
                    .as_array()
                    .map(|a| a.iter().any(|f| f["conflicted"].as_bool().unwrap_or(false)))
                    .unwrap_or(false);
                let op_now = snap["operation"]["kind"].as_str().map(|s| s.to_string());
                let allowed = op_now
                    .as_ref()
                    .map(|k| allow.contains(&k.as_str()))
                    .unwrap_or(false)
                    || (conflict_now && allow.contains(&"conflict"));
                if allowed {
                    if let (Some(op), Some(before), None) = (&op_now, &before, &existing_pending) {
                        let _ = op;
                        let pending = json!({ "before": before, "label": label, "kind": kind, "headMode": head_mode });
                        self.kv_set(&key, &pending.to_string());
                    }
                    let _ = self.emit(&snap, label);
                    return Ok(snap);
                }
                let _ = self.emit(&snap, &format!("{label} failed"));
            }
            return Err(err);
        }
        let snap = self.snapshot(repo_path, None).map_err(GitError::new)?;
        let op_now = snap["operation"]["kind"].as_str().map(|s| s.to_string());
        if let Some(op) = &op_now {
            if allow.contains(&op.as_str()) {
                if let (Some(before), None) = (&before, &existing_pending) {
                    let pending = json!({ "before": before, "label": label, "kind": kind, "headMode": head_mode });
                    self.kv_set(&key, &pending.to_string());
                }
                let _ = self.emit(&snap, label);
                return Ok(snap);
            }
        }
        let mut record_before = before;
        if let Some(raw) = &existing_pending {
            if let Ok(parsed) = serde_json::from_str::<Value>(raw) {
                if parsed.get("before").is_some() {
                    record_before = Some(parsed["before"].clone());
                }
            }
        }
        if let Some(rb) = &record_before {
            if let Some(path) = snap["path"].as_str() {
                let st = self.store.lock().unwrap();
                if let Err(e) = record_undo(&st, &runner, path, label, kind, rb, head_mode) {
                    self.emit_event("log", json!({ "ts": now_ms(), "level": "warn", "scope": "git", "message": "Could not record undo entry", "detail": e }));
                }
            }
        }
        self.kv_delete(&key);
        if let Some(gd) = snap["gitDir"].as_str() {
            cleanup_rebase_plan(gd);
        }
        self.emit(&snap, label).map_err(GitError::new)
    }

    /// Optional cleanup of untracked `*.orig` backup files after a successful merge (Preferences ▸ General).
    fn cleanup_orig_files(&self, runner: &GitRunner, snap: &Value) {
        let enabled = {
            let st = self.store.lock().unwrap();
            let pid = st.get_active_profile_id().unwrap_or_default();
            st.get_preferences(&pid)
                .map(|p| p["deleteOrigFiles"].as_bool() == Some(true))
                .unwrap_or(false)
        };
        if !enabled {
            return;
        }
        let Some(repo) = snap["path"].as_str() else {
            return;
        };
        let Ok(out) = runner.run(
            repo,
            &["ls-files", "--others", "--exclude-standard", "-z"],
            &RunOptions::default(),
        ) else {
            return;
        };
        for rel in out.stdout.split('\0') {
            if rel.is_empty() || !rel.ends_with(".orig") {
                continue;
            }
            if rel.contains("..") || rel.starts_with('/') || rel.starts_with('\\') {
                continue;
            }
            let abs = Path::new(repo).join(rel);
            if abs.is_file() {
                let _ = fs::remove_file(abs);
            }
        }
    }

    pub fn refresh_known_repos(&self, paths: &[String]) -> Result<Vec<Value>, String> {
        let runner = self.runner();
        let mut targets: Vec<Value> = Vec::new();
        if !paths.is_empty() {
            let st = self.store.lock().unwrap();
            for raw in paths {
                let p = raw.trim();
                if p.is_empty() {
                    continue;
                }
                match st.get_known_repo(p)? {
                    Some(existing) => targets.push(existing),
                    None => targets.push(json!({ "path": p, "name": basename_of(p), "bookmark": false, "lastOpenedAt": now_ms() })),
                }
            }
        } else {
            let st = self.store.lock().unwrap();
            targets = st.list_known_repos()?;
        }
        if targets.is_empty() {
            let st = self.store.lock().unwrap();
            return st.list_known_repos();
        }
        // Probe repositories in a small worker pool so a large set of known repositories (e.g. 100+)
        // stays responsive. Each worker only reads Git state; store writes happen on this thread.
        enum Outcome {
            Summary(String, Value),
            Missing,
        }
        let next = std::sync::atomic::AtomicUsize::new(0);
        let outcomes: Mutex<Vec<(usize, Outcome)>> = Mutex::new(Vec::new());
        let workers = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(4)
            .clamp(2, 8)
            .min(targets.len());
        std::thread::scope(|scope| {
            for _ in 0..workers {
                scope.spawn(|| loop {
                    let idx = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    if idx >= targets.len() {
                        break;
                    }
                    let base_path = targets[idx]["path"]
                        .as_str()
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    if base_path.is_empty() {
                        continue;
                    }
                    let outcome = if !Path::new(&base_path).exists() {
                        Outcome::Missing
                    } else {
                        match get_repo_summary(&runner, &base_path) {
                            Ok((validated, summary)) => Outcome::Summary(validated.path, summary),
                            Err(_) => Outcome::Missing,
                        }
                    };
                    outcomes.lock().unwrap().push((idx, outcome));
                });
            }
        });
        let mut collected = outcomes.into_inner().unwrap_or_default();
        collected.sort_by_key(|(idx, _)| *idx);
        for (idx, outcome) in collected {
            let base = &targets[idx];
            let base_path = base["path"].as_str().unwrap_or("").to_string();
            match outcome {
                Outcome::Summary(snap_path, summary) => {
                    if snap_path != base_path {
                        let st = self.store.lock().unwrap();
                        let _ = st.remove_known_repo(&base_path);
                    }
                    let mut fields = summary.as_object().cloned().unwrap_or_default();
                    for k in [
                        "alias",
                        "bookmark",
                        "workspaceId",
                        "gitAccountId",
                        "color",
                        "lastOpenedAt",
                    ] {
                        if let Some(v) = base.get(k) {
                            if !v.is_null() {
                                fields.insert(k.to_string(), v.clone());
                            }
                        }
                    }
                    fields.insert("dirty".into(), summary["dirty"].clone());
                    fields.insert("missing".into(), json!(false));
                    let st = self.store.lock().unwrap();
                    let _ = st.touch_known_repo(&snap_path, &Value::Object(fields));
                }
                Outcome::Missing => {
                    let st = self.store.lock().unwrap();
                    let _ = st.touch_known_repo(
                        &base_path,
                        &json!({
                            "missing": true,
                            "dirty": false,
                            "fileCount": 0,
                            "stagedCount": 0,
                            "unstagedCount": 0,
                            "untrackedCount": 0,
                            "conflictedCount": 0,
                            "ahead": 0,
                            "behind": 0,
                            "upstream": "",
                            "upstreamGone": false,
                            "operationKind": "",
                            "hasRemote": false,
                            "headType": "unborn"
                        }),
                    );
                }
            }
        }
        let st = self.store.lock().unwrap();
        st.list_known_repos()
    }

    fn init_repo(&self, opts: &Value) -> Result<Value, String> {
        let path_in = arg_str(opts, "path");
        if path_in.trim().is_empty() {
            return Err("Repository path is required".into());
        }
        let target = normalize_path(&path_in);
        if Path::new(&target).join(".git").exists() {
            return Err(format!("A Git repository already exists at {target}"));
        }
        fs::create_dir_all(&target).map_err(|e| format!("Could not create folder: {e}"))?;
        let branch = arg_opt(opts, "defaultBranch").unwrap_or_else(|| "main".into());
        let runner = self.runner();
        let init_opts = RunOptions {
            timeout_ms: Some(30_000),
            ..Default::default()
        };
        runner
            .run(&target, &["init", "-b", &branch], &init_opts)
            .map_err(|e| e.message)?;
        if opts["lfs"].as_bool() == Some(true) {
            runner
                .run(&target, &["lfs", "install", "--local"], &init_opts)
                .map_err(|e| {
                    format!(
                        "Repository initialized, but Git LFS setup failed: {}",
                        e.message
                    )
                })?;
        }
        let mut created = false;
        if opts["readme"].as_bool() == Some(true) {
            let name = basename_of(&target);
            let _ = fs::write(
                Path::new(&target).join("README.md"),
                format!("# {name}\n\nProject description.\n"),
            );
            created = true;
        }
        if let Some(tpl_name) = arg_opt(opts, "gitignoreTemplate") {
            if let Some(content) = gitignore_templates()
                .get(&tpl_name)
                .and_then(|v| v.as_str())
            {
                let _ = fs::write(Path::new(&target).join(".gitignore"), content);
                created = true;
            }
        }
        if let Some(tpl_name) = arg_opt(opts, "licenseTemplate") {
            if let Some(tpl) = license_templates().get(&tpl_name).and_then(|v| v.as_str()) {
                let author = {
                    let mut name = String::new();
                    {
                        let st = self.store.lock().unwrap();
                        if let Ok(pid) = st.get_active_profile_id() {
                            if let Ok(Some(p)) = st.get_profile(&pid) {
                                name = p["authorName"].as_str().unwrap_or("").trim().to_string();
                            }
                        }
                    }
                    if name.is_empty() {
                        name = runner
                            .text(
                                &target,
                                &["config", "--global", "--get", "user.name"],
                                &RunOptions::default(),
                            )
                            .map(|s| s.trim().to_string())
                            .unwrap_or_default();
                    }
                    name
                };
                let content = tpl.replace(
                    "{{author}}",
                    if author.is_empty() {
                        "Copyright Holder"
                    } else {
                        &author
                    },
                );
                let _ = fs::write(Path::new(&target).join("LICENSE"), content);
                created = true;
            }
        }
        if created {
            let add_res = runner.run(&target, &["add", "-A"], &init_opts);
            if add_res.is_ok() {
                let mut copts = RunOptions::env("GIT_EDITOR", "true");
                copts.timeout_ms = Some(30_000);
                if let Err(e) = runner.run(&target, &["commit", "-m", "Initial commit"], &copts) {
                    self.emit_event("log", json!({ "ts": now_ms(), "level": "warn", "scope": "git", "message": "Initial commit was not created (check Git identity/hooks)", "detail": e.message }));
                }
            }
        }
        let v = validate_repo(&runner, &target).map_err(|e| e.message)?;
        let snap = self.snapshot(&v.path, Some(&v))?;
        if let Some(path) = snap["path"].as_str() {
            let st = self.store.lock().unwrap();
            let _ = st.touch_known_repo(path, &json!({
                "name": snap["name"], "currentBranch": snap["head"]["branch"],
                "dirty": snap["files"].as_array().map(|a| !a.is_empty()).unwrap_or(false), "missing": false
            }));
        }
        self.emit_event(
            "repoChanged",
            json!({ "repoPath": snap["path"], "operation": "init", "snapshot": snap }),
        );
        Ok(snap)
    }

    fn clone_repo(&self, opts: &Value) -> Result<Value, String> {
        let url = arg_str(opts, "url").trim().to_string();
        if url.is_empty() {
            return Err("Repository URL is required".into());
        }
        if url.starts_with('-') {
            return Err("Invalid repository URL".into());
        }
        let target_in = arg_str(opts, "targetPath").trim().to_string();
        if target_in.is_empty() {
            return Err("Destination path is required".into());
        }
        let target = normalize_path(&target_in);
        if Path::new(&target).exists() {
            let non_empty = fs::read_dir(&target)
                .map(|mut d| d.next().is_some())
                .unwrap_or(false);
            if non_empty {
                return Err(format!("Destination folder is not empty: {target}"));
            }
        }
        if let Some(parent) = Path::new(&target).parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Could not create destination folder: {e}"))?;
        }
        let runner = self.runner();
        let clone_urls = vec![url.clone()];
        let auth_env = self.askpass_env_for_urls(&clone_urls, None);
        let runner = if auth_env.is_empty() {
            runner
        } else {
            runner.with_envs(auth_env)
        };
        let mut args: Vec<String> = vec!["clone".into()];
        if opts["shallow"].as_bool() == Some(true) {
            args.push("--depth".into());
            args.push(format!("{}", opts["depth"].as_i64().unwrap_or(1).max(1)));
        }
        if let Some(b) = arg_opt(opts, "branch") {
            args.push("--branch".into());
            args.push(b.trim().to_string());
        }
        if opts["sparse"].as_bool() == Some(true) {
            args.push("--sparse".into());
        }
        if let Some(filter) = opts["filter"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            if ["blob:none", "tree:0", "blob:limit=1m"].contains(&filter) {
                args.push("--filter".into());
                args.push(filter.to_string());
            } else {
                return Err(format!("Unsupported clone filter: {filter}"));
            }
        }
        if opts["recurseSubmodules"].as_bool() == Some(true) {
            args.push("--recurse-submodules".into());
        }
        args.push("--".into());
        args.push(url);
        args.push(target.clone());
        let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
        let ropts = RunOptions {
            timeout_ms: Some(1_800_000),
            ..Default::default()
        };
        let cwd = Path::new(&target)
            .parent()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|| ".".into());
        let first = runner.run(&cwd, &refs, &ropts);
        self.retry_after_auth_refresh(&clone_urls, None, first, |retry_runner| {
            retry_runner.run(&cwd, &refs, &ropts)
        })
        .map_err(|e| e.message)?;
        if opts["sparse"].as_bool() == Some(true) {
            let patterns = arg_strs(opts, "sparsePatterns");
            if !patterns.is_empty() {
                let sopt = RunOptions {
                    timeout_ms: Some(60_000),
                    ..Default::default()
                };
                runner
                    .run(&target, &["sparse-checkout", "init", "--cone"], &sopt)
                    .map_err(|e| e.message)?;
                let mut sargs: Vec<&str> = vec!["sparse-checkout", "set"];
                for p in &patterns {
                    sargs.push(p);
                }
                let sopt2 = RunOptions {
                    timeout_ms: Some(120_000),
                    ..Default::default()
                };
                runner.run(&target, &sargs, &sopt2).map_err(|e| e.message)?;
            }
        }
        let v = validate_repo(&runner, &target).map_err(|e| e.message)?;
        let snap = self.snapshot(&v.path, Some(&v))?;
        self.touch_known(&snap);
        self.emit_event(
            "repoChanged",
            json!({ "repoPath": snap["path"], "operation": "clone", "snapshot": snap }),
        );
        Ok(json!({ "path": snap["path"], "snapshot": snap }))
    }

    fn open_in_external(&self, args: &Value) -> Result<String, String> {
        let runner = self.runner();
        let path_arg = arg_str(args, "path");
        let v = validate_repo(&runner, &path_arg).map_err(|e| e.message)?;
        let prefs = {
            let st = self.store.lock().unwrap();
            let pid = st.get_active_profile_id().unwrap_or_default();
            st.get_preferences(&pid)?
        };
        let tool = arg_str(args, "tool");
        let file = arg_str(args, "file");
        let rel = if file.is_empty() || file == "." {
            String::new()
        } else {
            file
        };
        let abs = if rel.is_empty() {
            v.path.clone()
        } else {
            resolve_repo_path(&v.path, &rel)?
        };
        match tool.as_str() {
            "default" => {
                let _ = open_folder_or_url(&abs)?;
                Ok("Opened in default application".into())
            }
            "folder" => {
                let folder = if Path::new(&abs).exists() && Path::new(&abs).is_dir() {
                    abs.clone()
                } else {
                    Path::new(&abs)
                        .parent()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|| v.path.clone())
                };
                open_folder_or_url(&folder)
            }
            "terminal" => {
                let cwd = if rel.is_empty() {
                    v.path.clone()
                } else if Path::new(&abs).is_dir() {
                    abs.clone()
                } else {
                    Path::new(&abs)
                        .parent()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_else(|| v.path.clone())
                };
                let configured = prefs["externalTerminal"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !configured.is_empty() {
                    let parts = parse_command_line(&configured);
                    if parts.is_empty() {
                        return Err("External terminal command is empty.".into());
                    }
                    spawn_detached(&parts[0], &parts[1..], &cwd)?;
                    return Ok(format!("Opened {}", parts[0]));
                }
                if cfg!(windows) {
                    spawn_detached(
                        &std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into()),
                        &[],
                        &cwd,
                    )?;
                } else {
                    spawn_detached("x-terminal-emulator", &[], &cwd)?;
                }
                Ok("Opened system terminal".into())
            }
            "editor" => {
                let configured = prefs["externalEditor"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if configured.is_empty() {
                    return Err(
                        "No external editor configured. Set it in Preferences ▸ Tools & Agents."
                            .into(),
                    );
                }
                let mut parts = parse_command_line(&configured);
                if parts.is_empty() {
                    return Err("External editor command is empty.".into());
                }
                let cmd = parts.remove(0);
                let mut rest = parts;
                rest.push(abs);
                spawn_detached(&cmd, &rest, &v.path)?;
                Ok(format!("Opened in {cmd}"))
            }
            "merge" => {
                let tool_conf = prefs["externalMergeTool"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if tool_conf.is_empty() {
                    return Err("No external merge tool configured. Set it in Preferences ▸ Tools & Agents.".into());
                }
                let mut parts = parse_command_line(&tool_conf);
                if parts.is_empty() {
                    return Err("External merge tool command is empty.".into());
                }
                let cmd = parts.remove(0);
                let mut expanded: Vec<String> = parts
                    .iter()
                    .map(|a| a.replace("%f", &abs).replace("{file}", &abs))
                    .collect();
                if !expanded.iter().any(|a| a.contains(&abs)) {
                    expanded.push(abs);
                }
                spawn_detached(&cmd, &expanded, &v.path)?;
                Ok(format!("Opened in {cmd}"))
            }
            _ => {
                let tool_conf = {
                    let d = prefs["externalDiffTool"].as_str().unwrap_or("").trim();
                    if d.is_empty() {
                        prefs["externalMergeTool"]
                            .as_str()
                            .unwrap_or("")
                            .trim()
                            .to_string()
                    } else {
                        d.to_string()
                    }
                };
                if tool_conf.is_empty() {
                    return Err(
                        "No external diff tool configured. Set it in Preferences ▸ Tools & Agents."
                            .into(),
                    );
                }
                let mut other_file = match arg_opt(args, "otherPath") {
                    Some(op) => {
                        if Path::new(&op).is_absolute() {
                            op
                        } else {
                            normalize_path(&Path::new(&v.path).join(op).to_string_lossy())
                        }
                    }
                    None => abs.clone(),
                };
                if let Some(rev) = arg_opt(args, "rev") {
                    let ver = get_file_at_revision(&runner, &v.path, &rev, &rel)
                        .map_err(|e| e.message)?;
                    let tmp = std::env::temp_dir().join(format!(
                        "atlasgit-diff-{}{}",
                        now_ms(),
                        path_arg.replace(['\\', '/'], "_")
                    ));
                    let _ = fs::write(&tmp, ver["content"].as_str().unwrap_or(""));
                    other_file = tmp.to_string_lossy().to_string();
                }
                let mut parts = parse_command_line(&tool_conf);
                if parts.is_empty() {
                    return Err("External diff tool command is empty.".into());
                }
                let cmd = parts.remove(0);
                let mut expanded: Vec<String> = parts
                    .iter()
                    .map(|a| {
                        a.replace("%f", &other_file)
                            .replace("{file}", &other_file)
                            .replace("%o", &abs)
                            .replace("{other}", &abs)
                    })
                    .collect();
                if !expanded
                    .iter()
                    .any(|a| a.contains(&other_file) || a.contains(&abs))
                {
                    expanded.push(other_file);
                    expanded.push(abs);
                }
                spawn_detached(&cmd, &expanded, &v.path)?;
                Ok(format!("Opened in {cmd}"))
            }
        }
    }

    pub fn invoke(&self, repo_path: &str, command: &str, args: &Value) -> Result<Value, String> {
        let args = if args.is_null() {
            json!({})
        } else {
            args.clone()
        };
        let repo_path = if repo_path.is_empty() {
            String::new()
        } else {
            fs::canonicalize(repo_path)
                .map(|c| strip_extended_prefix(&c.to_string_lossy()))
                .unwrap_or_else(|_| repo_path.to_string())
        };
        let rp = repo_path.as_str();
        let runner = self.runner();
        let res: Result<Value, GitError> = (|| -> Result<Value, GitError> {
            match command {
                "getState" => self.snapshot(rp, None).map_err(GitError::new),
                "getStatus" => get_status(&runner, rp),
                "getGraph" => (|| {
                    let snap = self.snapshot(rp, None).map_err(GitError::new)?;
                    let v = validate_repo(&runner, snap["path"].as_str().unwrap_or(rp))?;
                    let mut data = get_graph(&runner, &v.path, &args, Some(&v))?;
                    data["wip"]["filesChanged"] =
                        json!(snap["files"].as_array().map(|a| a.len()).unwrap_or(0));
                    data["wip"]["operationKind"] = snap["operation"]["kind"].clone();
                    data["wip"]["parents"] = match snap["head"]["sha"].as_str() {
                        Some(s) => json!([s]),
                        None => json!([]),
                    };
                    Ok(data)
                })(),
                "getCommitDetails" => get_commit_details(&runner, rp, &arg_str(&args, "sha")),
                "gitShow" => get_show(&runner, rp, &arg_str(&args, "ref")),
                "shortlog" => get_shortlog(&runner, rp, &args),
                "cherry" => get_cherry(&runner, rp, &args),
                "getReleaseNotes" => get_release_notes(&runner, rp, &arg_str(&args, "target")),
                "getDiff" => get_diff(&runner, rp, &args["source"], None),
                "getFileContent" | "readEditorFile" => read_editor_file(
                    &runner,
                    rp,
                    &arg_str(&args, "path"),
                    arg_opt(&args, "rev").as_deref(),
                )
                .map_err(GitError::new),
                "writeEditorFile" | "saveFileContent" => {
                    save_file_content(
                        &runner,
                        rp,
                        &arg_str(&args, "path"),
                        &arg_str(&args, "content"),
                    )
                    .map_err(GitError::new)?;
                    self.refresh(rp, "save-file").map_err(GitError::new)
                }
                "getBlame" => get_blame(
                    &runner,
                    rp,
                    &arg_str(&args, "path"),
                    arg_opt(&args, "rev").as_deref(),
                )
                .map(Value::Array),
                "getFileHistory" => get_file_history(
                    &runner,
                    rp,
                    &arg_str(&args, "path"),
                    args["limit"].as_i64().unwrap_or(100),
                )
                .map(Value::Array),
                "getReflog" => {
                    get_reflog(&runner, rp, args["limit"].as_i64().unwrap_or(100)).map(Value::Array)
                }
                "getFileAtRevision" => get_file_at_revision(
                    &runner,
                    rp,
                    &arg_str(&args, "rev"),
                    &arg_str(&args, "path"),
                ),
                "stage" => {
                    stage_paths(&runner, rp, &arg_strs(&args, "paths"))?;
                    self.refresh(rp, "stage").map_err(GitError::new)
                }
                "unstage" => {
                    unstage_paths(
                        &runner,
                        rp,
                        &arg_strs(&args, "paths"),
                        args["resetToHead"].as_bool().unwrap_or(false),
                    )?;
                    self.refresh(rp, "unstage").map_err(GitError::new)
                }
                "stageAll" => {
                    let snap = self.snapshot(rp, None).map_err(GitError::new)?;
                    let paths: Vec<String> = snap["files"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .filter(|f| f["conflicted"].as_bool() != Some(true))
                                .filter_map(|f| f["path"].as_str().map(|s| s.to_string()))
                                .collect()
                        })
                        .unwrap_or_default();
                    if !paths.is_empty() {
                        stage_paths(&runner, rp, &paths)?;
                    }
                    self.refresh(rp, "stage-all").map_err(GitError::new)
                }
                "unstageAll" => {
                    unstage_paths(&runner, rp, &[], false)?;
                    self.refresh(rp, "unstage-all").map_err(GitError::new)
                }
                "stageHunk" => {
                    stage_hunk(&runner, rp, &args)?;
                    self.refresh(
                        rp,
                        if args["reverse"].as_bool() == Some(true) {
                            "unstage-hunk"
                        } else {
                            "stage-hunk"
                        },
                    )
                    .map_err(GitError::new)
                }
                "discardHunk" => {
                    discard_hunk(&runner, rp, &args)?;
                    self.refresh(rp, "discard-hunk").map_err(GitError::new)
                }
                "discardFiles" => {
                    discard_files(
                        &runner,
                        rp,
                        &arg_strs(&args, "paths"),
                        args["includeUntracked"].as_bool().unwrap_or(false),
                    )?;
                    self.refresh(rp, "discard-files").map_err(GitError::new)
                }
                "discardAll" => {
                    discard_all(&runner, rp)?;
                    self.refresh(rp, "discard-all").map_err(GitError::new)
                }
                "commit" => {
                    build_commit_message(&args).map_err(GitError::new)?;
                    let mut sha = String::new();
                    let classify = args["amend"].as_bool() == Some(true);
                    // Commit identity: start from the active profile's Git identity, then let a bound/
                    // matching provider account override it. This makes commits work for new users who
                    // configured their name/email in atlasgit but not in global Git config.
                    let mut identity_name = String::new();
                    let mut identity_email = String::new();
                    {
                        let st = self.store.lock().unwrap();
                        if let Ok(pid) = st.get_active_profile_id() {
                            if let Ok(Some(profile)) = st.get_profile(&pid) {
                                identity_name = profile["authorName"]
                                    .as_str()
                                    .unwrap_or("")
                                    .trim()
                                    .to_string();
                                identity_email = profile["authorEmail"]
                                    .as_str()
                                    .unwrap_or("")
                                    .trim()
                                    .to_string();
                            }
                        }
                    }
                    if let Some(providers) = &self.providers {
                        let urls = self.remote_urls(rp, None, true);
                        if let Some((name, email)) = providers.git_identity_for_repo(rp, &urls) {
                            if let Some(n) = name.filter(|s| !s.trim().is_empty()) {
                                identity_name = n;
                            }
                            if let Some(e) = email.filter(|s| !s.trim().is_empty()) {
                                identity_email = e;
                            }
                        }
                    }
                    let mut identity_envs: Vec<(String, String)> = Vec::new();
                    if !identity_name.is_empty() {
                        identity_envs.push(("GIT_AUTHOR_NAME".into(), identity_name.clone()));
                        identity_envs.push(("GIT_COMMITTER_NAME".into(), identity_name));
                    }
                    if !identity_email.is_empty() {
                        identity_envs.push(("GIT_AUTHOR_EMAIL".into(), identity_email.clone()));
                        identity_envs.push(("GIT_COMMITTER_EMAIL".into(), identity_email));
                    }
                    let commit_runner = if identity_envs.is_empty() {
                        runner.clone()
                    } else {
                        runner.clone().with_envs(identity_envs)
                    };
                    let snap = self.mutate(
                        rp,
                        if classify { "Amend commit" } else { "Commit" },
                        "commit",
                        "soft",
                        &[],
                        || {
                            let (s, _d) = create_commit(&commit_runner, rp, &args)?;
                            sha = s;
                            Ok(())
                        },
                    )?;
                    Ok(json!({ "sha": sha, "snapshot": snap }))
                }
                "createBranch" => {
                    let name = arg_str(&args, "name");
                    self.mutate(
                        rp,
                        &format!("Create branch {name}"),
                        "branch",
                        "hard",
                        &[],
                        || {
                            create_branch(
                                &runner,
                                rp,
                                &name,
                                arg_opt(&args, "startPoint").as_deref(),
                                args["checkout"].as_bool().unwrap_or(false),
                            )
                        },
                    )
                }
                "deleteBranch" => {
                    if args["remote"].as_bool() == Some(true) {
                        return Err(GitError::new("Use deleteRemoteBranch for remote branches"));
                    }
                    let name = arg_str(&args, "name");
                    self.mutate(
                        rp,
                        &format!("Delete branch {name}"),
                        "branch",
                        "hard",
                        &[],
                        || {
                            delete_branch(
                                &runner,
                                rp,
                                &name,
                                args["force"].as_bool().unwrap_or(false),
                            )
                        },
                    )
                }
                "renameBranch" => {
                    let old = arg_str(&args, "oldName");
                    let new = arg_str(&args, "newName");
                    self.mutate(
                        rp,
                        &format!("Rename branch {old}"),
                        "branch",
                        "hard",
                        &[],
                        || rename_branch(&runner, rp, &old, &new),
                    )
                }
                "pinBranch" => (|| {
                    let snap = self.snapshot(rp, None).map_err(GitError::new)?;
                    let path = snap["path"].as_str().unwrap_or(rp).to_string();
                    let name = arg_str(&args, "name");
                    let key = format!("pinned:{path}");
                    let mut pinned: Vec<String> = self
                        .kv_get(&key)
                        .and_then(|s| serde_json::from_str::<Vec<String>>(&s).ok())
                        .unwrap_or_default();
                    if args["pinned"].as_bool().unwrap_or(false) {
                        if !pinned.contains(&name) {
                            pinned.push(name);
                        }
                    } else {
                        pinned.retain(|n| n != &name);
                    }
                    self.kv_set(
                        &key,
                        &serde_json::to_string(&pinned).unwrap_or_else(|_| "[]".into()),
                    );
                    self.refresh(rp, "pin-branch").map_err(GitError::new)
                })(),
                "checkout" | "switch" => {
                    let target = arg_str(&args, "target");
                    self.mutate(
                        rp,
                        &format!("Checkout {target}"),
                        "checkout",
                        "hard",
                        &[],
                        || {
                            checkout(
                                &runner,
                                rp,
                                &target,
                                args["createFromRemote"].as_bool().unwrap_or(false),
                                args["force"].as_bool().unwrap_or(false),
                            )
                        },
                    )
                }
                "setUpstream" => {
                    let up = args["upstream"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    let branch = arg_str(&args, "branch");
                    let label = match &up {
                        Some(u) => format!("Set upstream {u}"),
                        None => "Unset upstream".to_string(),
                    };
                    self.mutate(rp, &label, "upstream", "hard", &[], || {
                        set_upstream(&runner, rp, &branch, up.as_deref())
                    })
                }
                "merge" => {
                    let branch = arg_str(&args, "branch");
                    let res = self.mutate(
                        rp,
                        &format!("Merge {branch}"),
                        "merge",
                        "hard",
                        &["merge"],
                        || merge_branch(&runner, rp, &branch, &args["options"]),
                    )?;
                    if res["operation"]["kind"].is_null() {
                        self.cleanup_orig_files(&runner, &res);
                    }
                    Ok(res)
                }
                "rebase" => {
                    let onto = arg_str(&args, "onto");
                    let upstream = arg_opt(&args, "upstream");
                    self.mutate(
                        rp,
                        &format!("Rebase onto {onto}"),
                        "rebase",
                        "hard",
                        &["rebase"],
                        || rebase_branch(&runner, rp, &onto, upstream.as_deref()),
                    )
                }
                "cherryPick" => {
                    let shas = arg_strs(&args, "shas");
                    let no_commit = args["noCommit"].as_bool().unwrap_or(false);
                    let label = format!("Cherry-pick {} commit(s)", shas.len());
                    self.mutate(rp, &label, "cherry-pick", "hard", &["cherry-pick"], || {
                        cherry_pick(&runner, rp, &shas, no_commit)
                    })
                }
                "revert" => {
                    let sha = arg_str(&args, "sha");
                    let short: String = sha.chars().take(7).collect();
                    let mainline = args["mainline"].as_i64();
                    let no_commit = args["noCommit"].as_bool().unwrap_or(false);
                    self.mutate(
                        rp,
                        &format!("Revert {short}"),
                        "revert",
                        "hard",
                        &["revert"],
                        || revert_commit(&runner, rp, &sha, mainline, no_commit),
                    )
                }
                "reset" => {
                    let mode = args["mode"].as_str().unwrap_or("mixed").to_string();
                    let target = arg_str(&args, "target");
                    let short: String = target.chars().take(7).collect();
                    self.mutate(
                        rp,
                        &format!("Reset ({mode}) to {short}"),
                        "reset",
                        "hard",
                        &[],
                        || reset_to(&runner, rp, &target, &mode),
                    )
                }
                "restore" => {
                    let paths = arg_strs(&args, "paths");
                    let mode = args["mode"].as_str().unwrap_or("worktree").to_string();
                    let label = if paths.len() == 1 {
                        format!("Restore {} ({})", paths[0], mode)
                    } else {
                        format!("Restore {} files ({})", paths.len(), mode)
                    };
                    self.mutate(rp, &label, "restore", "hard", &[], || {
                        restore_paths(&runner, rp, &args)
                    })
                }
                "abortOperation" => {
                    let kind = arg_opt(&args, "kind");
                    self.kv_delete(&Self::pending_key(rp));
                    let label = format!(
                        "Abort {}",
                        kind.clone().unwrap_or_else(|| "operation".into())
                    );
                    self.mutate(rp, &label, "abort", "hard", &[], || {
                        abort_operation(&runner, rp, kind.as_deref())
                    })
                }
                "skipOperation" => {
                    let kind = arg_opt(&args, "kind");
                    let label = format!(
                        "Skip {}",
                        kind.clone().unwrap_or_else(|| "operation step".into())
                    );
                    self.mutate(
                        rp,
                        &label,
                        "skip",
                        "hard",
                        &["rebase", "cherry-pick", "revert"],
                        || skip_operation(&runner, rp, kind.as_deref()),
                    )
                }
                "continueOperation" => {
                    let kind = arg_opt(&args, "kind");
                    let message = arg_opt(&args, "message");
                    let label = format!(
                        "Continue {}",
                        kind.clone().unwrap_or_else(|| "operation".into())
                    );
                    let res = self.mutate(
                        rp,
                        &label,
                        "continue",
                        "hard",
                        &["merge", "rebase", "cherry-pick", "revert"],
                        || continue_operation(&runner, rp, kind.as_deref(), message.as_deref()),
                    )?;
                    if kind.as_deref() == Some("merge") && res["operation"]["kind"].is_null() {
                        self.cleanup_orig_files(&runner, &res);
                    }
                    Ok(res)
                }
                "previewMerge" => {
                    let base = arg_str(&args, "base");
                    let head = arg_str(&args, "head");
                    if base.trim().is_empty() || head.trim().is_empty() {
                        return Err(GitError::new(
                            "Both base and head refs are required for a merge preview.",
                        ));
                    }
                    let v = validate_repo(&runner, rp)?;
                    let base_sha = resolve_commit_sha(&runner, &v, &base)?;
                    let head_sha = resolve_commit_sha(&runner, &v, &head)?;
                    let opts = RunOptions::default().allow(&[0, 1]);
                    let res = runner.run(
                        &v.path,
                        &[
                            "merge-tree",
                            "--write-tree",
                            "--name-only",
                            &base_sha,
                            &head_sha,
                        ],
                        &opts,
                    )?;
                    let mut lines = res.stdout.lines();
                    let tree = lines.next().unwrap_or("").trim().to_string();
                    let conflicts: Vec<String> = lines
                        .map(|l| l.trim().to_string())
                        .filter(|l| !l.is_empty())
                        .collect();
                    Ok(json!({
                        "clean": res.exit_code == 0 && conflicts.is_empty(),
                        "conflicts": conflicts,
                        "tree": tree,
                        "base": base,
                        "head": head
                    }))
                }
                "getInteractiveRebasePlan" => get_interactive_rebase_plan(
                    &runner,
                    rp,
                    &arg_str(&args, "upstream"),
                    arg_opt(&args, "onto").as_deref(),
                ),
                "getRebasePreview" => {
                    get_rebase_preview(&runner, rp, arg_opt(&args, "target").as_deref())
                }
                "runInteractiveRebase" => self.mutate(
                    rp,
                    "Interactive rebase",
                    "rebase",
                    "hard",
                    &["rebase"],
                    || run_interactive_rebase(&runner, rp, &args),
                ),
                "stashPush" => self.mutate(rp, "Stash changes", "stash", "hard", &[], || {
                    stash_push(&runner, rp, &args)
                }),
                "stashApply" => {
                    let pop = args["pop"].as_bool().unwrap_or(false);
                    let index = args["index"].as_i64().unwrap_or(0);
                    self.mutate(
                        rp,
                        if pop { "Restore stash" } else { "Apply stash" },
                        "stash",
                        "hard",
                        &["conflict"],
                        || stash_apply(&runner, rp, index, pop),
                    )
                }
                "stashDrop" => {
                    let index = args["index"].as_i64().unwrap_or(0);
                    self.mutate(rp, "Drop stash", "stash", "hard", &[], || {
                        stash_drop(&runner, rp, index)
                    })
                }
                "stashBranch" => {
                    let index = args["index"].as_i64().unwrap_or(0);
                    let branch = arg_str(&args, "branch");
                    self.mutate(
                        rp,
                        &format!("Stash to branch {branch}"),
                        "stash",
                        "hard",
                        &[],
                        || stash_branch(&runner, rp, index, &branch),
                    )
                }
                "createTag" => {
                    let name = arg_str(&args, "name");
                    self.mutate(
                        rp,
                        &format!("Create tag {name}"),
                        "tag",
                        "hard",
                        &[],
                        || create_tag(&runner, rp, &args),
                    )
                }
                "deleteTag" => {
                    let name = arg_str(&args, "name");
                    let remote = arg_opt(&args, "remote");
                    if let Some(rem) = remote.as_deref().filter(|s| !s.trim().is_empty()) {
                        let urls = self.remote_urls(rp, Some(rem), false);
                        let nrunner = self.network_runner(rp, Some(rem), false);
                        let first = delete_tag(&nrunner, rp, &name, Some(rem));
                        self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                            delete_tag(r, rp, &name, Some(rem))
                        })?;
                        self.refresh(rp, "delete-tag-remote").map_err(GitError::new)
                    } else {
                        self.mutate(
                            rp,
                            &format!("Delete tag {name}"),
                            "tag",
                            "hard",
                            &[],
                            || delete_tag(&runner, rp, &name, None),
                        )
                    }
                }
                "pushTags" => {
                    let remote = arg_opt(&args, "remote");
                    let urls = self.remote_urls(rp, remote.as_deref(), remote.is_none());
                    let nrunner = self.network_runner(rp, remote.as_deref(), remote.is_none());
                    let first = push_tags(&nrunner, rp, remote.as_deref());
                    self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                        push_tags(r, rp, remote.as_deref())
                    })?;
                    self.refresh(rp, "push-tags").map_err(GitError::new)
                }
                "pushTag" => {
                    let name = arg_str(&args, "name");
                    let remote = arg_opt(&args, "remote");
                    let urls = self.remote_urls(rp, remote.as_deref(), false);
                    let nrunner = self.network_runner(rp, remote.as_deref(), false);
                    let first = push_tag(&nrunner, rp, &name, remote.as_deref());
                    self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                        push_tag(r, rp, &name, remote.as_deref())
                    })?;
                    self.refresh(rp, "push-tag").map_err(GitError::new)
                }
                "addRemote" => {
                    let name = arg_str(&args, "name");
                    let url = arg_str(&args, "url");
                    let push_url = arg_opt(&args, "pushUrl");
                    self.mutate(
                        rp,
                        &format!("Add remote {name}"),
                        "remote",
                        "hard",
                        &[],
                        || add_remote(&runner, rp, &name, &url, push_url.as_deref()),
                    )
                }
                "removeRemote" => {
                    let name = arg_str(&args, "name");
                    self.mutate(
                        rp,
                        &format!("Remove remote {name}"),
                        "remote",
                        "hard",
                        &[],
                        || remove_remote(&runner, rp, &name),
                    )
                }
                "renameRemote" => {
                    let old = arg_str(&args, "oldName");
                    let new = arg_str(&args, "newName");
                    self.mutate(
                        rp,
                        &format!("Rename remote {old}"),
                        "remote",
                        "hard",
                        &[],
                        || rename_remote(&runner, rp, &old, &new),
                    )
                }
                "setRemoteUrl" => {
                    let name = arg_str(&args, "name");
                    let url = arg_str(&args, "url");
                    let push = args["push"].as_bool().unwrap_or(false);
                    self.mutate(
                        rp,
                        &format!("Update remote {name}"),
                        "remote",
                        "hard",
                        &[],
                        || set_remote_url(&runner, rp, &name, &url, push),
                    )
                }
                "fetch" => {
                    let remote_arg = arg_opt(&args, "remote");
                    let all = args["all"].as_bool().unwrap_or(false);
                    let prune = args["prune"].as_bool().unwrap_or(false);
                    let urls = self.remote_urls(rp, remote_arg.as_deref(), all);
                    let runner = self.network_runner(rp, remote_arg.as_deref(), all);
                    let first = fetch_remote(&runner, rp, remote_arg.as_deref(), all, prune);
                    let summary = self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                        fetch_remote(r, rp, remote_arg.as_deref(), all, prune)
                    })?;
                    let snapshot = self.refresh(rp, "fetch").map_err(GitError::new)?;
                    Ok(json!({ "snapshot": snapshot, "summary": summary }))
                }
                "pull" => {
                    let mode = args["mode"].as_str().unwrap_or("merge").to_string();
                    let remote = arg_opt(&args, "remote");
                    let branch = arg_opt(&args, "branch");
                    let urls = self.remote_urls(rp, remote.as_deref(), false);
                    let runner = self.network_runner(rp, remote.as_deref(), false);
                    let first = self.mutate(
                        rp,
                        &format!("Pull ({mode})"),
                        "pull",
                        "hard",
                        &["merge", "rebase"],
                        || pull_branch(&runner, rp, &mode, remote.as_deref(), branch.as_deref()),
                    );
                    match first {
                        Ok(v) => Ok(v),
                        Err(err)
                            if crate::services::providers::is_auth_error(&err.message)
                                && !urls.is_empty() =>
                        {
                            if let Some(providers) = &self.providers {
                                providers.refresh_credentials_for_urls(&urls, Some(rp));
                            }
                            let runner2 = self.network_runner(rp, remote.as_deref(), false);
                            self.mutate(
                                rp,
                                &format!("Pull ({mode})"),
                                "pull",
                                "hard",
                                &["merge", "rebase"],
                                || {
                                    pull_branch(
                                        &runner2,
                                        rp,
                                        &mode,
                                        remote.as_deref(),
                                        branch.as_deref(),
                                    )
                                },
                            )
                        }
                        Err(err) => Err(err),
                    }
                }
                "push" => {
                    let remote = arg_opt(&args, "remote");
                    let branch = arg_opt(&args, "branch");
                    let remote_branch = arg_opt(&args, "remoteBranch");
                    let force = args["force"].as_str().unwrap_or("").to_string();
                    let set_upstream = args["setUpstream"].as_bool().unwrap_or(false);
                    let tags = args["tags"].as_bool().unwrap_or(false);
                    let urls = self.remote_urls(rp, remote.as_deref(), false);
                    let runner = self.network_runner(rp, remote.as_deref(), false);
                    let first = push_branch(
                        &runner,
                        rp,
                        remote.as_deref(),
                        branch.as_deref(),
                        remote_branch.as_deref(),
                        &force,
                        set_upstream,
                        tags,
                    );
                    self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                        push_branch(
                            r,
                            rp,
                            remote.as_deref(),
                            branch.as_deref(),
                            remote_branch.as_deref(),
                            &force,
                            set_upstream,
                            tags,
                        )
                    })?;
                    self.refresh(rp, "push").map_err(GitError::new)
                }
                "deleteRemoteBranch" => {
                    let remote = arg_str(&args, "remote");
                    let branch = arg_str(&args, "branch");
                    let urls = self.remote_urls(rp, Some(&remote), false);
                    let runner = self.network_runner(rp, Some(&remote), false);
                    let first = delete_remote_branch(&runner, rp, &remote, &branch);
                    self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                        delete_remote_branch(r, rp, &remote, &branch)
                    })?;
                    self.refresh(rp, "delete-remote-branch")
                        .map_err(GitError::new)
                }
                "pruneRemotes" => {
                    let remote_arg = arg_opt(&args, "remote");
                    let urls = self.remote_urls(rp, remote_arg.as_deref(), true);
                    let runner = self.network_runner(rp, remote_arg.as_deref(), true);
                    let first = prune_remotes(&runner, rp, remote_arg.as_deref());
                    self.retry_after_auth_refresh(&urls, Some(rp), first, |r| {
                        prune_remotes(r, rp, remote_arg.as_deref())
                    })?;
                    self.refresh(rp, "prune").map_err(GitError::new)
                }
                "compareRefs" => {
                    compare_refs(&runner, rp, &arg_str(&args, "from"), &arg_str(&args, "to"))
                }
                "bisect" => {
                    let action = arg_str(&args, "action");
                    if action == "reset" {
                        let res = bisect_action(&runner, rp, "reset", None)?;
                        let snapshot = self.refresh(rp, "bisect-reset").map_err(GitError::new)?;
                        let state = get_bisect_state(&runner, rp)?;
                        Ok(json!({ "snapshot": snapshot, "output": res.0, "state": state }))
                    } else {
                        let res =
                            bisect_action(&runner, rp, &action, arg_opt(&args, "rev").as_deref())?;
                        let snapshot = self
                            .refresh(rp, &format!("bisect-{action}"))
                            .map_err(GitError::new)?;
                        Ok(json!({ "snapshot": snapshot, "output": res.0, "state": res.1 }))
                    }
                }
                "getBisectState" => get_bisect_state(&runner, rp),
                "addNote" => add_note(
                    &runner,
                    rp,
                    &arg_str(&args, "sha"),
                    &arg_str(&args, "message"),
                    args["overwrite"].as_bool().unwrap_or(false),
                )
                .map(|s| json!(s)),
                "getNote" => get_note(&runner, rp, &arg_str(&args, "sha")).map(|s| json!(s)),
                "removeNote" => {
                    remove_note(&runner, rp, &arg_str(&args, "sha")).map(|_| Value::Null)
                }
                "addWorktree" => {
                    add_worktree(&runner, rp, &args)?;
                    self.refresh(rp, "worktree-add").map_err(GitError::new)
                }
                "removeWorktree" => {
                    remove_worktree(
                        &runner,
                        rp,
                        &arg_str(&args, "path"),
                        args["force"].as_bool().unwrap_or(false),
                    )?;
                    self.refresh(rp, "worktree-remove").map_err(GitError::new)
                }
                "pruneWorktrees" => {
                    prune_worktrees(&runner, rp)?;
                    self.refresh(rp, "worktree-prune").map_err(GitError::new)
                }
                "lockWorktree" => {
                    lock_worktree(
                        &runner,
                        rp,
                        &arg_str(&args, "path"),
                        args["lock"].as_bool().unwrap_or(false),
                        arg_opt(&args, "reason").as_deref(),
                    )?;
                    self.refresh(rp, "worktree-lock").map_err(GitError::new)
                }
                "submoduleAction" => {
                    let output = submodule_action(&runner, rp, &args)?;
                    let snapshot = self.refresh(rp, "submodule").map_err(GitError::new)?;
                    Ok(json!({ "snapshot": snapshot, "output": output }))
                }
                "lfsAction" => {
                    let action = arg_str(&args, "action");
                    let (output, files) = lfs_action(&runner, rp, &args)?;
                    if action == "list" {
                        Ok(json!({ "output": output, "files": files }))
                    } else {
                        let snapshot = self
                            .refresh(rp, &format!("lfs-{action}"))
                            .map_err(GitError::new)?;
                        Ok(json!({ "snapshot": snapshot, "output": output }))
                    }
                }
                "getHooks" => get_hooks(&runner, rp).map(Value::Array),
                "getRepoInfo" => get_repo_info(&runner, rp),
                "runMaintenance" => {
                    let output = run_maintenance(&runner, rp, &arg_str(&args, "action"))?;
                    let snap = self.refresh(rp, "maintenance").map_err(GitError::new)?;
                    Ok(json!({ "output": output, "snapshot": snap }))
                }
                "createHook" => create_hook(&runner, rp, &args).map(Value::Array),
                "getGitflow" => get_gitflow_status(&runner, rp),
                "saveGitflow" => {
                    save_gitflow_config(&runner, rp, &args["config"])?;
                    get_gitflow_status(&runner, rp)
                }
                "initGitflow" => {
                    init_gitflow(&runner, rp, &args["config"])?;
                    self.refresh(rp, "gitflow-init").map_err(GitError::new)
                }
                "startGitflow" => {
                    let ty = arg_str(&args, "type");
                    let name = arg_str(&args, "name");
                    self.mutate(
                        rp,
                        &format!("Start Gitflow {ty} {name}"),
                        "gitflow",
                        "hard",
                        &[],
                        || start_gitflow(&runner, rp, &ty, &name),
                    )
                }
                "finishGitflow" => {
                    let ty = arg_str(&args, "type");
                    let name = arg_str(&args, "name");
                    self.mutate(
                        rp,
                        &format!("Finish Gitflow {ty} {name}"),
                        "gitflow",
                        "hard",
                        &["merge", "rebase"],
                        || finish_gitflow(&runner, rp, &ty, &name),
                    )
                }
                "abortGitflow" => {
                    self.kv_delete(&Self::pending_key(rp));
                    self.mutate(rp, "Abort Gitflow", "gitflow", "hard", &[], || {
                        abort_gitflow(&runner, rp)
                    })
                }
                "getConfig" => get_config(
                    &runner,
                    if arg_str(&args, "scope") == "local" {
                        Some(rp)
                    } else {
                        None
                    },
                    args["scope"].as_str().unwrap_or("local"),
                    arg_opt(&args, "key").as_deref(),
                )
                .map(Value::Array),
                "setConfig" => {
                    let scope = args["scope"].as_str().unwrap_or("local");
                    set_config(
                        &runner,
                        if scope == "local" { Some(rp) } else { None },
                        scope,
                        &arg_str(&args, "key"),
                        &arg_str(&args, "value"),
                    )?;
                    if scope == "global" {
                        Ok(Value::Null)
                    } else {
                        self.refresh(rp, "config").map_err(GitError::new)
                    }
                }
                "unsetConfig" => {
                    let scope = args["scope"].as_str().unwrap_or("local");
                    unset_config(
                        &runner,
                        if scope == "local" { Some(rp) } else { None },
                        scope,
                        &arg_str(&args, "key"),
                    )?;
                    if scope == "global" {
                        Ok(Value::Null)
                    } else {
                        self.refresh(rp, "config").map_err(GitError::new)
                    }
                }
                "undo" => {
                    let (label, backup) = {
                        let st = self.store.lock().unwrap();
                        undo_last(&st, &runner, rp)?
                    };
                    let snap = self.refresh(rp, "undo").map_err(GitError::new)?;
                    let _ = (label, backup);
                    Ok(snap)
                }
                "redo" => {
                    let (label, backup) = {
                        let st = self.store.lock().unwrap();
                        redo_last(&st, &runner, rp)?
                    };
                    let snap = self.refresh(rp, "redo").map_err(GitError::new)?;
                    let _ = (label, backup);
                    Ok(snap)
                }
                "getUndoState" => {
                    let st = self.store.lock().unwrap();
                    Ok(get_undo_state(&st, rp))
                }
                "createFile" => {
                    create_file(
                        &runner,
                        rp,
                        &arg_str(&args, "path"),
                        &arg_str(&args, "content"),
                    )
                    .map_err(GitError::new)?;
                    self.refresh(rp, "create-file").map_err(GitError::new)
                }
                "deleteFile" => {
                    delete_file(&runner, rp, &arg_str(&args, "path")).map_err(GitError::new)?;
                    self.refresh(rp, "delete-file").map_err(GitError::new)
                }
                "openInExternal" => self
                    .open_in_external(&args)
                    .map(|s| json!(s))
                    .map_err(GitError::new),
                "createPatch" => create_patch(
                    &runner,
                    rp,
                    &arg_str(&args, "target"),
                    &arg_str(&args, "outputPath"),
                )
                .map(|s| json!(s)),
                "applyPatch" => {
                    apply_patch(&runner, rp, &arg_str(&args, "filePath"))?;
                    self.refresh(rp, "apply-patch").map_err(GitError::new)
                }
                "resolveConflict" => {
                    resolve_conflict(
                        &runner,
                        rp,
                        &arg_str(&args, "path"),
                        &arg_str(&args, "content"),
                        args["markResolved"].as_bool().unwrap_or(true),
                    )?;
                    self.refresh(rp, "resolve-conflict").map_err(GitError::new)
                }
                "resolveBinaryConflict" => {
                    resolve_binary_conflict(
                        &runner,
                        rp,
                        &arg_str(&args, "path"),
                        args["choice"].as_str().unwrap_or("ours"),
                    )?;
                    self.refresh(rp, "resolve-conflict").map_err(GitError::new)
                }
                "autoResolveConflicts" => {
                    let strategy = args["strategy"].as_str().unwrap_or("safe");
                    let result = auto_resolve_conflicts(&runner, rp, strategy)?;
                    let snap = self
                        .refresh(rp, "auto-resolve-conflicts")
                        .map_err(GitError::new)?;
                    Ok(json!({ "result": result, "snapshot": snap }))
                }
                "getConflictFile" => {
                    get_conflict_file(&runner, rp, &arg_str(&args, "path")).map_err(GitError::new)
                }
                "getConflictFileAtPath" => {
                    let text = apply_choice_to_working_text(
                        &arg_str(&args, "content"),
                        args["choice"].as_str().unwrap_or("ours"),
                        args["segmentIndex"].as_u64().unwrap_or(0) as usize,
                    );
                    Ok(json!(text))
                }
                "refreshKnownRepos" => self
                    .refresh_known_repos(&arg_strs(&args, "paths"))
                    .map(Value::Array)
                    .map_err(GitError::new),
                "init" => self.init_repo(&args).map_err(GitError::new),
                "clone" => self.clone_repo(&args).map_err(GitError::new),
                other => Err(GitError::new(format!("Unknown Git command: {other}"))),
            }
        })();
        res.map_err(|e| {
            if e.stderr.trim().is_empty() || e.stderr.trim() == e.message {
                e.message
            } else {
                format!("{}\n{}", e.message, e.stderr.trim())
            }
        })
    }
}
