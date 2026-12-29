use crate::defaults::{agent_labels, new_id, now_ms};
use crate::git::branching::validate_branch_name;
use crate::git::engine::GitEngine;
use crate::services::logger::Logger;
use crate::store::Store;
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

fn parse_args(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    for ch in line.chars() {
        if let Some(q) = quote {
            if ch == q {
                quote = None;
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
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn quote_for_shell(arg: &str) -> String {
    let safe = !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_./:=+\\-".contains(c));
    if safe {
        arg.to_string()
    } else {
        format!("\"{}\"", arg.replace('"', "\\\""))
    }
}

fn lookup_executable(name: &str) -> Option<String> {
    if name.is_empty() {
        return None;
    }
    if Path::new(name).is_file() {
        return Some(name.to_string());
    }
    let path_var = std::env::var_os("PATH")?;
    let exts: Vec<String> = if cfg!(windows) {
        std::env::var("PATHEXT")
            .unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
            .split(';')
            .map(|s| s.to_lowercase())
            .collect()
    } else {
        vec![String::new()]
    };
    for dir in std::env::split_paths(&path_var) {
        for ext in &exts {
            let candidate = if ext.is_empty() || name.to_lowercase().ends_with(ext) {
                dir.join(name)
            } else {
                dir.join(format!("{name}{ext}"))
            };
            if candidate.is_file() {
                return Some(candidate.to_string_lossy().to_string());
            }
        }
    }
    None
}

fn probe_version(exe: &str) -> Option<String> {
    let mut cmd;
    if cfg!(windows)
        && (exe.to_lowercase().ends_with(".cmd") || exe.to_lowercase().ends_with(".bat"))
    {
        cmd = Command::new(std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into()));
        cmd.args(["/d", "/s", "/c", &format!("\"{exe}\" --version")]);
    } else {
        cmd = Command::new(exe);
        cmd.arg("--version");
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    let out = cmd.output().ok()?;
    let text = format!(
        "{}\n{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    text.lines()
        .map(|l| l.trim())
        .find(|l| !l.is_empty())
        .map(|l| l.chars().take(120).collect())
}

struct Runtime {
    info: Value,
    buffer: String,
    writer: Option<Box<dyn Write + Send>>,
    master: Option<Box<dyn MasterPty + Send>>,
    child: Arc<Mutex<Option<Box<dyn Child + Send + Sync>>>>,
    stop_flag: Arc<AtomicBool>,
    manual_stop: Arc<AtomicBool>,
    cols: u16,
    rows: u16,
}

pub struct AgentService {
    pub store: Arc<Mutex<Store>>,
    pub git: Arc<GitEngine>,
    pub worktrees_root: String,
    pub logger: Arc<Logger>,
    runtimes: Arc<Mutex<HashMap<String, Runtime>>>,
    detections: Mutex<Option<(Instant, Vec<Value>)>>,
}

impl AgentService {
    pub fn new(
        store: Arc<Mutex<Store>>,
        git: Arc<GitEngine>,
        worktrees_root: String,
        logger: Arc<Logger>,
    ) -> Self {
        let _ = std::fs::create_dir_all(&worktrees_root);
        crate::fsperm::harden_private_dir(Path::new(&worktrees_root));
        let svc = AgentService {
            store,
            git,
            worktrees_root,
            logger,
            runtimes: Arc::new(Mutex::new(HashMap::new())),
            detections: Mutex::new(None),
        };
        svc.load_persisted();
        svc
    }

    fn emit(&self, event: Value) {
        self.git.emit_event("agentEvent", event);
    }

    fn prefs(&self) -> Value {
        let st = self.store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap_or_default();
        st.get_preferences(&pid).unwrap_or_else(|_| json!({}))
    }

    fn load_persisted(&self) {
        let raw = {
            let st = self.store.lock().unwrap();
            st.get_kv("agentSessions").ok().flatten()
        };
        let Some(raw) = raw else { return };
        let Ok(list) = serde_json::from_str::<Vec<Value>>(&raw) else {
            return;
        };
        let mut runtimes = self.runtimes.lock().unwrap();
        for mut s in list {
            let Some(id) = s["id"].as_str().map(|x| x.to_string()) else {
                continue;
            };
            if runtimes.contains_key(&id) {
                continue;
            }
            let wt = s["worktreePath"].as_str().unwrap_or("").to_string();
            s["status"] = json!("stopped");
            if !Path::new(&wt).exists() {
                s["error"] = json!("Worktree no longer exists on disk.");
            }
            runtimes.insert(
                id,
                Runtime {
                    info: s,
                    buffer: String::new(),
                    writer: None,
                    master: None,
                    child: Arc::new(Mutex::new(None)),
                    stop_flag: Arc::new(AtomicBool::new(false)),
                    manual_stop: Arc::new(AtomicBool::new(false)),
                    cols: 120,
                    rows: 30,
                },
            );
        }
    }

    fn persist_locked(runtimes: &HashMap<String, Runtime>, store: &Arc<Mutex<Store>>) {
        let list: Vec<Value> = runtimes.values().map(|r| r.info.clone()).collect();
        let st = store.lock().unwrap();
        let _ = st.set_kv("agentSessions", &Value::Array(list).to_string());
    }

    fn notify(&self, session: &Value) {
        let runtimes = self.runtimes.lock().unwrap();
        Self::persist_locked(&runtimes, &self.store);
        drop(runtimes);
        self.emit(json!({ "sessionId": session["id"], "type": "status", "session": session }));
    }

    fn notify_current(&self, session_id: &str) {
        let info = {
            let runtimes = self.runtimes.lock().unwrap();
            runtimes.get(session_id).map(|r| r.info.clone())
        };
        if let Some(info) = info {
            self.notify(&info);
        }
    }

    pub fn detect(&self, force: bool) -> Vec<Value> {
        if !force {
            let cache = self.detections.lock().unwrap();
            if let Some((at, list)) = cache.as_ref() {
                if at.elapsed() < Duration::from_secs(15) {
                    return list.clone();
                }
            }
        }
        let labels = agent_labels();
        let mut list: Vec<Value> = Vec::new();
        for kind in ["claude", "codex", "copilot", "gemini", "opencode"] {
            let meta = &labels[kind];
            let exe_name = meta["executable"].as_str().unwrap_or("");
            let found = lookup_executable(exe_name);
            let mut item = json!({
                "kind": kind, "label": meta["label"], "executable": found.clone().unwrap_or_else(|| exe_name.to_string()),
                "installed": found.is_some(), "installHint": meta["installHint"]
            });
            if let Some(exe) = &found {
                if let Some(v) = probe_version(exe) {
                    item["version"] = json!(v);
                }
            }
            list.push(item);
        }
        let prefs = self.prefs();
        let custom_cmd = prefs["customCodingAgentCommand"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        let first = parse_args(&custom_cmd)
            .into_iter()
            .next()
            .unwrap_or_default();
        let custom_exe = if first.is_empty() {
            None
        } else if Path::new(&first).exists() {
            Some(first.clone())
        } else {
            lookup_executable(&first)
        };
        let mut custom = json!({
            "kind": "custom", "label": labels["custom"]["label"], "executable": first,
            "installed": custom_exe.is_some(), "installHint": labels["custom"]["installHint"]
        });
        if let Some(exe) = &custom_exe {
            if let Some(v) = probe_version(exe) {
                custom["version"] = json!(v);
            }
        }
        list.push(custom);
        *self.detections.lock().unwrap() = Some((Instant::now(), list.clone()));
        list
    }

    fn resolve_command(
        &self,
        kind: &str,
        custom_command: Option<&str>,
    ) -> Result<(String, Vec<String>, String), String> {
        let prefs = self.prefs();
        if kind == "custom" {
            let raw = custom_command.map(|s| s.to_string()).unwrap_or_else(|| {
                prefs["customCodingAgentCommand"]
                    .as_str()
                    .unwrap_or("")
                    .to_string()
            });
            let raw = raw.trim().to_string();
            let parts = parse_args(&raw);
            if parts.is_empty() {
                return Err("No custom coding agent command configured. Set it in Preferences ▸ Tools & Agents.".into());
            }
            let exe = if Path::new(&parts[0]).exists() {
                parts[0].clone()
            } else {
                lookup_executable(&parts[0])
                    .ok_or_else(|| format!("Custom coding agent command not found: {}", parts[0]))?
            };
            let label = parts[0].clone();
            return Ok((exe, parts[1..].to_vec(), label));
        }
        let labels = agent_labels();
        let meta = labels
            .get(kind)
            .cloned()
            .ok_or_else(|| format!("Unknown agent: {kind}"))?;
        let label = meta["label"].as_str().unwrap_or(kind).to_string();
        let exe_name = meta["executable"].as_str().unwrap_or("");
        let exe = lookup_executable(exe_name).ok_or_else(|| {
            format!(
                "{label} is not installed or not on PATH. {}",
                meta["installHint"].as_str().unwrap_or("")
            )
        })?;
        let args = parse_args(prefs["codingAgentArgs"].as_str().unwrap_or(""));
        Ok((exe, args, label))
    }

    fn spawn_pty(&self, session_id: &str) {
        let prefs = self.prefs();
        let (info_snapshot, cols, rows) = {
            let runtimes = self.runtimes.lock().unwrap();
            let Some(rt) = runtimes.get(session_id) else {
                return;
            };
            (rt.info.clone(), rt.cols, rt.rows)
        };
        let kind = info_snapshot["agentKind"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let is_terminal = info_snapshot["isTerminal"].as_bool() == Some(true);
        let worktree_path = info_snapshot["worktreePath"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let mut info = info_snapshot.clone();
        let resolved = if is_terminal {
            (|| -> Result<(String, Vec<String>, String), String> {
                let parts = parse_args(info_snapshot["command"].as_str().unwrap_or(""));
                if parts.is_empty() {
                    return Err("Terminal shell command is empty. Set it in Preferences ▸ Editor & In-App Terminal.".into());
                }
                let exe = if Path::new(&parts[0]).exists() {
                    parts[0].clone()
                } else {
                    lookup_executable(&parts[0])
                        .ok_or_else(|| format!("Terminal shell not found: {}", parts[0]))?
                };
                Ok((exe, parts[1..].to_vec(), "Terminal".to_string()))
            })()
        } else if kind == "custom" {
            (|| -> Result<(String, Vec<String>, String), String> {
                let cmd = info_snapshot["command"].as_str().unwrap_or("");
                let parts = parse_args(cmd);
                if parts.is_empty() {
                    return Err("No custom coding agent command configured.".into());
                }
                let exe = if Path::new(&parts[0]).exists() {
                    parts[0].clone()
                } else {
                    lookup_executable(&parts[0]).ok_or_else(|| {
                        format!("Custom coding agent command not found: {}", parts[0])
                    })?
                };
                Ok((exe, parts[1..].to_vec(), parts[0].clone()))
            })()
        } else {
            self.resolve_command(&kind, None)
        };
        let (exe, args, _label) = match resolved {
            Ok(v) => v,
            Err(err) => {
                if let Some(rt) = self.runtimes.lock().unwrap().get_mut(session_id) {
                    rt.info["status"] = json!("error");
                    rt.info["error"] = json!(err);
                    rt.info["exitCode"] = Value::Null;
                }
                self.notify_current(session_id);
                return;
            }
        };
        let agent_line = std::iter::once(exe.clone())
            .chain(args.iter().cloned())
            .map(|a| quote_for_shell(&a))
            .collect::<Vec<_>>()
            .join(" ");
        let setup: Vec<String> = info_snapshot["setupCommands"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_default();
        info["status"] = json!("starting");
        if let Some(o) = info.as_object_mut() {
            o.remove("error");
            o.remove("exitCode");
        }
        if let Some(rt) = self.runtimes.lock().unwrap().get_mut(session_id) {
            rt.info = info.clone();
        }
        self.notify(&info);

        let pty_system = native_pty_system();
        let pair = match pty_system.openpty(PtySize {
            rows,
            cols,
            pixel_width: 0,
            pixel_height: 0,
        }) {
            Ok(p) => p,
            Err(e) => {
                if let Some(rt) = self.runtimes.lock().unwrap().get_mut(session_id) {
                    rt.info["status"] = json!("error");
                    rt.info["error"] = json!(format!("Could not start terminal: {e}"));
                }
                self.notify_current(session_id);
                return;
            }
        };
        let line = if is_terminal || setup.is_empty() {
            agent_line.clone()
        } else {
            format!("{} && {agent_line}", setup.join(" && "))
        };
        let mut cmd = if is_terminal {
            let mut c = CommandBuilder::new(&exe);
            for a in &args {
                c.arg(a);
            }
            c
        } else if cfg!(windows) {
            let mut c =
                CommandBuilder::new(std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into()));
            c.args(["/d", "/s", "/c", &line]);
            c
        } else {
            let shell = prefs["terminalShell"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.to_string())
                .or_else(|| std::env::var("SHELL").ok())
                .unwrap_or_else(|| "/bin/sh".into());
            let mut c = CommandBuilder::new(shell);
            c.args(["-lc", &line]);
            c
        };
        cmd.cwd(&worktree_path);
        for (k, v) in std::env::vars() {
            if k == "ELECTRON_RUN_AS_NODE" {
                continue;
            }
            cmd.env(k, v);
        }
        cmd.env("ATLASGIT_SESSION_ID", session_id);
        cmd.env(
            "ATLASGIT_REPO_PATH",
            info_snapshot["repoPath"].as_str().unwrap_or(""),
        );
        cmd.env(
            "ATLASGIT_BRANCH",
            info_snapshot["branch"].as_str().unwrap_or(""),
        );
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");
        let child = match pair.slave.spawn_command(cmd) {
            Ok(c) => c,
            Err(e) => {
                if let Some(rt) = self.runtimes.lock().unwrap().get_mut(session_id) {
                    rt.info["status"] = json!("error");
                    rt.info["error"] = json!(format!("Could not start terminal: {e}"));
                }
                self.notify_current(session_id);
                return;
            }
        };
        drop(pair.slave);
        let reader = match pair.master.try_clone_reader() {
            Ok(r) => r,
            Err(e) => {
                if let Some(rt) = self.runtimes.lock().unwrap().get_mut(session_id) {
                    rt.info["status"] = json!("error");
                    rt.info["error"] = json!(format!("Could not read terminal: {e}"));
                }
                return;
            }
        };
        let writer = pair.master.take_writer().ok();
        let child_arc: Arc<Mutex<Option<Box<dyn Child + Send + Sync>>>> =
            Arc::new(Mutex::new(Some(child)));
        let stop_flag = Arc::new(AtomicBool::new(false));
        let manual_stop = Arc::new(AtomicBool::new(false));
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            if let Some(rt) = runtimes.get_mut(session_id) {
                rt.master = Some(pair.master);
                rt.writer = writer;
                rt.child = child_arc.clone();
                rt.stop_flag = stop_flag.clone();
                rt.manual_stop = manual_stop.clone();
                rt.info["status"] = json!("running");
                rt.info["createdAt"] = json!(now_ms());
                rt.info["lastOutputAt"] = json!(now_ms());
            }
        }
        self.notify_current(session_id);

        // Reader thread streams PTY output to the renderer and keeps a replay buffer.
        {
            let runtimes = self.runtimes.clone();
            let git = self.git.clone();
            let sid = session_id.to_string();
            let mut reader = reader;
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let data = String::from_utf8_lossy(&buf[..n]).to_string();
                            {
                                let mut map = runtimes.lock().unwrap();
                                if let Some(rt) = map.get_mut(&sid) {
                                    rt.buffer.push_str(&data);
                                    // Keep at most 300k bytes of scrollback; trim to a UTF-8 boundary in O(1)
                                    // instead of counting every character on each output chunk.
                                    if rt.buffer.len() > 300_000 {
                                        let mut cut = rt.buffer.len() - 200_000;
                                        while cut < rt.buffer.len()
                                            && !rt.buffer.is_char_boundary(cut)
                                        {
                                            cut += 1;
                                        }
                                        rt.buffer.drain(..cut);
                                    }
                                    rt.info["lastOutputAt"] = json!(now_ms());
                                }
                            }
                            git.emit_event(
                                "agentEvent",
                                json!({ "sessionId": sid, "type": "data", "data": data }),
                            );
                        }
                        Err(_) => break,
                    }
                }
            });
        }

        // Waiter thread handles process exit and stop requests.
        {
            let runtimes = self.runtimes.clone();
            let store = self.store.clone();
            let git = self.git.clone();
            let sid = session_id.to_string();
            let child_arc2 = child_arc.clone();
            let stop2 = stop_flag.clone();
            let manual2 = manual_stop.clone();
            std::thread::spawn(move || {
                let mut exit_code: Option<u32> = None;
                // Idle sessions should not wake the CPU 8 times per second: back off the
                // wait poll from 120ms toward 700ms. Explicit stop() still kills immediately.
                let mut poll_ms: u64 = 120;
                loop {
                    if stop2.load(Ordering::Relaxed) {
                        if let Some(child) = child_arc2.lock().unwrap().as_mut() {
                            let _ = child.kill();
                        }
                        stop2.store(false, Ordering::Relaxed);
                    }
                    let status = {
                        let mut guard = child_arc2.lock().unwrap();
                        if let Some(child) = guard.as_mut() {
                            child.try_wait().ok().flatten()
                        } else {
                            None
                        }
                    };
                    if let Some(st) = status {
                        exit_code = Some(st.exit_code());
                        *child_arc2.lock().unwrap() = None;
                        break;
                    }
                    // If the child handle is gone (killed / already reaped), stop waiting.
                    if child_arc2.lock().unwrap().is_none() {
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(poll_ms));
                    poll_ms = (poll_ms * 2).min(700);
                }
                let manual = manual2.load(Ordering::Relaxed);
                manual2.store(false, Ordering::Relaxed);
                let updated = {
                    let mut map = runtimes.lock().unwrap();
                    if let Some(rt) = map.get_mut(&sid) {
                        if !Arc::ptr_eq(&rt.child, &child_arc2) {
                            // This waiter belongs to a process that was already replaced by a restart/stop.
                            None
                        } else {
                            rt.writer = None;
                            rt.master = None;
                            let code = exit_code.unwrap_or(0) as i64;
                            rt.info["exitCode"] = json!(code);
                            let status = if manual {
                                "stopped"
                            } else if code == 0 {
                                "exited"
                            } else {
                                "error"
                            };
                            rt.info["status"] = json!(status);
                            if !manual && code != 0 {
                                let what = if rt.info["isTerminal"].as_bool() == Some(true) {
                                    "Terminal"
                                } else {
                                    "Agent process"
                                };
                                rt.info["error"] = json!(format!("{what} exited with code {code}"));
                            }
                            Some(rt.info.clone())
                        }
                    } else {
                        None
                    }
                };
                {
                    let map = runtimes.lock().unwrap();
                    Self::persist_locked(&map, &store);
                }
                if let Some(session) = updated {
                    let _ = git;
                    git_emit(
                        &git,
                        json!({ "sessionId": session["id"], "type": "status", "session": session }),
                    );
                }
            });
        }
    }

    pub fn list_sessions(&self) -> Vec<Value> {
        let runtimes = self.runtimes.lock().unwrap();
        let mut list: Vec<Value> = runtimes.values().map(|r| r.info.clone()).collect();
        list.sort_by_key(|a| std::cmp::Reverse(a["createdAt"].as_i64().unwrap_or(0)));
        list
    }

    pub fn create_session(&self, args: &Value) -> Result<Value, String> {
        let repo_path = args["repoPath"].as_str().unwrap_or("");
        let repo_snap = self.git.snapshot(repo_path, None)?;
        let runner = self.git.runner();
        let branch = args["branch"].as_str().unwrap_or("").to_string();
        validate_branch_name(&runner, &branch).map_err(|e| e.message)?;
        let base = args["baseBranch"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| repo_snap["head"]["branch"].as_str().map(|s| s.to_string()))
            .unwrap_or_else(|| "main".into());
        let agent_kind = args["agentKind"].as_str().unwrap_or("claude").to_string();
        if agent_kind != "custom" {
            let detections = self.detect(false);
            if let Some(d) = detections
                .iter()
                .find(|d| d["kind"].as_str() == Some(agent_kind.as_str()))
            {
                if d["installed"].as_bool() != Some(true) {
                    return Err(format!(
                        "{} is not installed or not on PATH. {}",
                        d["label"].as_str().unwrap_or(""),
                        d["installHint"].as_str().unwrap_or("")
                    ));
                }
            }
        }
        let custom_cmd = args
            .get("customCommand")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let (exe, cmd_args, resolved_label) =
            self.resolve_command(&agent_kind, custom_cmd.as_deref())?;
        let agent_label = if agent_kind == "custom" {
            resolved_label.clone()
        } else {
            agent_labels()[&agent_kind]["label"]
                .as_str()
                .unwrap_or("")
                .to_string()
        };
        let local_exists = repo_snap["branches"]
            .as_array()
            .map(|a| {
                a.iter().any(|b| {
                    b["isRemote"].as_bool() != Some(true)
                        && b["name"].as_str() == Some(branch.as_str())
                })
            })
            .unwrap_or(false);
        if local_exists {
            return Err(format!("Branch already exists: {branch}"));
        }
        let sanitize = |s: &str| -> String {
            let mut out = String::new();
            let mut last_dash = false;
            for ch in s.chars() {
                if ch.is_ascii_alphanumeric() || "._-".contains(ch) {
                    out.push(ch);
                    last_dash = false;
                } else if !last_dash {
                    out.push('-');
                    last_dash = true;
                }
            }
            out
        };
        let snap_path = repo_snap["path"].as_str().unwrap_or(repo_path).to_string();
        let repo_slug = sanitize(
            Path::new(&snap_path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("repo"),
        );
        let branch_slug = sanitize(&branch);
        let mut worktree_path = Path::new(&self.worktrees_root)
            .join(format!("{repo_slug}-{branch_slug}"))
            .to_string_lossy()
            .to_string();
        if Path::new(&worktree_path).exists() {
            worktree_path = format!("{worktree_path}-{}", now_ms());
        }
        self.git.invoke(
            &snap_path,
            "addWorktree",
            &json!({ "path": worktree_path, "newBranch": branch, "startPoint": base }),
        )?;
        let prefs = self.prefs();
        let setup: Vec<Value> = match args.get("setupCommands").and_then(|v| v.as_array()) {
            Some(a) => a.clone(),
            None => prefs["setupCommands"]
                .as_array()
                .cloned()
                .unwrap_or_default(),
        };
        let id = new_id("");
        let command_line = if agent_kind == "custom" {
            custom_cmd
                .unwrap_or_else(|| {
                    prefs["customCodingAgentCommand"]
                        .as_str()
                        .unwrap_or("")
                        .to_string()
                })
                .trim()
                .to_string()
        } else {
            std::iter::once(exe)
                .chain(cmd_args)
                .map(|a| quote_for_shell(&a))
                .collect::<Vec<_>>()
                .join(" ")
        };
        let info = json!({
            "id": id, "repoPath": snap_path, "worktreePath": worktree_path, "branch": branch, "baseBranch": base,
            "agentKind": agent_kind, "agentLabel": agent_label, "command": command_line, "status": "starting",
            "createdAt": now_ms(), "setupCommands": setup, "changedFiles": 0, "ahead": 0, "behind": 0
        });
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            runtimes.insert(
                id.clone(),
                Runtime {
                    info: info.clone(),
                    buffer: String::new(),
                    writer: None,
                    master: None,
                    child: Arc::new(Mutex::new(None)),
                    stop_flag: Arc::new(AtomicBool::new(false)),
                    manual_stop: Arc::new(AtomicBool::new(false)),
                    cols: 120,
                    rows: 30,
                },
            );
            Self::persist_locked(&runtimes, &self.store);
        }
        self.logger.info(
            "agents",
            &format!(
                "Agent run {}: created worktree {worktree_path}",
                &id[..id.len().min(8)]
            ),
        );
        self.spawn_pty(&id);
        Ok(info)
    }

    /// Opens a plain interactive shell in the repository itself (not a worktree or agent run).
    /// Terminal sessions share the PTY/buffer plumbing with agent runs, but removal never deletes a directory.
    pub fn create_terminal(&self, args: &Value) -> Result<Value, String> {
        let repo_path = args["repoPath"].as_str().unwrap_or("");
        let repo_snap = self.git.snapshot(repo_path, None)?;
        let snap_path = repo_snap["path"].as_str().unwrap_or(repo_path).to_string();
        if snap_path.is_empty() {
            return Err("Open a repository before opening a terminal.".into());
        }
        let branch = repo_snap["head"]["branch"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                repo_snap["head"]["sha"]
                    .as_str()
                    .map(|s| format!("detached@{}", &s[..s.len().min(7)]))
            })
            .unwrap_or_else(|| "unborn".into());
        let prefs = self.prefs();
        let configured = prefs["terminalShell"]
            .as_str()
            .unwrap_or("")
            .trim()
            .to_string();
        let shell_cmd = if !configured.is_empty() {
            configured
        } else if cfg!(windows) {
            if lookup_executable("pwsh.exe").is_some() {
                "pwsh.exe -NoLogo".to_string()
            } else if lookup_executable("powershell.exe").is_some() {
                "powershell.exe -NoLogo".to_string()
            } else {
                std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into())
            }
        } else {
            std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into())
        };
        let parts = parse_args(&shell_cmd);
        if parts.is_empty() {
            return Err("Terminal shell command is empty.".into());
        }
        let resolved = if Path::new(&parts[0]).exists() {
            parts[0].clone()
        } else {
            lookup_executable(&parts[0]).ok_or_else(|| {
                format!(
                    "Terminal shell not found: {}. Update Preferences ▸ Editor & In-App Terminal.",
                    parts[0]
                )
            })?
        };
        let command_line = std::iter::once(quote_for_shell(&resolved))
            .chain(parts.iter().skip(1).map(|a| quote_for_shell(a)))
            .collect::<Vec<_>>()
            .join(" ");
        let id = new_id("");
        let info = json!({
            "id": id, "repoPath": snap_path, "worktreePath": snap_path, "branch": branch, "baseBranch": branch,
            "agentKind": "terminal", "agentLabel": "Terminal", "command": command_line, "status": "starting",
            "createdAt": now_ms(), "setupCommands": [], "changedFiles": 0, "ahead": 0, "behind": 0, "isTerminal": true
        });
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            runtimes.insert(
                id.clone(),
                Runtime {
                    info: info.clone(),
                    buffer: String::new(),
                    writer: None,
                    master: None,
                    child: Arc::new(Mutex::new(None)),
                    stop_flag: Arc::new(AtomicBool::new(false)),
                    manual_stop: Arc::new(AtomicBool::new(false)),
                    cols: 120,
                    rows: 30,
                },
            );
            Self::persist_locked(&runtimes, &self.store);
        }
        self.logger.info(
            "terminal",
            &format!("Terminal {} opened in {snap_path}", &id[..id.len().min(8)]),
        );
        self.spawn_pty(&id);
        Ok(info)
    }

    pub fn write(&self, session_id: &str, data: &str) -> Result<(), String> {
        let mut runtimes = self.runtimes.lock().unwrap();
        let Some(rt) = runtimes.get_mut(session_id) else {
            return Err("Agent run not found.".into());
        };
        if let Some(w) = rt.writer.as_mut() {
            w.write_all(data.as_bytes())
                .map_err(|e| format!("Could not write to terminal: {e}"))?;
            let _ = w.flush();
        }
        Ok(())
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let mut runtimes = self.runtimes.lock().unwrap();
        let Some(rt) = runtimes.get_mut(session_id) else {
            return Err("Agent run not found.".into());
        };
        rt.cols = cols.clamp(20, 400);
        rt.rows = rows.clamp(5, 200);
        if let Some(m) = &rt.master {
            let _ = m.resize(PtySize {
                rows: rt.rows,
                cols: rt.cols,
                pixel_width: 0,
                pixel_height: 0,
            });
        }
        Ok(())
    }

    pub fn get_buffer(&self, session_id: &str) -> Result<String, String> {
        let runtimes = self.runtimes.lock().unwrap();
        runtimes
            .get(session_id)
            .map(|r| r.buffer.clone())
            .ok_or_else(|| "Agent run not found.".into())
    }

    pub fn stop(&self, session_id: &str) -> Result<Value, String> {
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            let Some(rt) = runtimes.get_mut(session_id) else {
                return Err("Agent run not found.".into());
            };
            rt.manual_stop.store(true, Ordering::Relaxed);
            rt.stop_flag.store(true, Ordering::Relaxed);
            if let Some(child) = rt.child.lock().unwrap().as_mut() {
                let _ = child.kill();
            }
            rt.info["status"] = json!("stopped");
            if rt.info.get("exitCode").is_none() || rt.info["exitCode"].is_null() {
                rt.info["exitCode"] = Value::Null;
            }
        }
        let info = {
            let runtimes = self.runtimes.lock().unwrap();
            runtimes
                .get(session_id)
                .map(|r| r.info.clone())
                .unwrap_or(Value::Null)
        };
        {
            let runtimes = self.runtimes.lock().unwrap();
            Self::persist_locked(&runtimes, &self.store);
        }
        self.emit(json!({ "sessionId": info["id"], "type": "status", "session": info }));
        Ok(info)
    }

    pub fn restart(&self, session_id: &str) -> Result<Value, String> {
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            let Some(rt) = runtimes.get_mut(session_id) else {
                return Err("Agent run not found.".into());
            };
            rt.manual_stop.store(true, Ordering::Relaxed);
            rt.stop_flag.store(true, Ordering::Relaxed);
            if let Some(child) = rt.child.lock().unwrap().as_mut() {
                let _ = child.kill();
            }
            rt.writer = None;
            rt.master = None;
            rt.buffer.clear();
            rt.manual_stop = Arc::new(AtomicBool::new(false));
            rt.stop_flag = Arc::new(AtomicBool::new(false));
            rt.child = Arc::new(Mutex::new(None));
        }
        // Brief pause lets any old waiter release the previous child before respawn.
        std::thread::sleep(Duration::from_millis(60));
        {
            let runtimes = self.runtimes.lock().unwrap();
            if !runtimes.contains_key(session_id) {
                return Err("Agent run not found.".into());
            }
        }
        self.spawn_pty(session_id);
        let info = {
            let runtimes = self.runtimes.lock().unwrap();
            runtimes
                .get(session_id)
                .map(|r| r.info.clone())
                .unwrap_or(Value::Null)
        };
        Ok(info)
    }

    pub fn remove(
        &self,
        session_id: &str,
        force: bool,
        delete_worktree: bool,
    ) -> Result<(), String> {
        let info = {
            let runtimes = self.runtimes.lock().unwrap();
            runtimes
                .get(session_id)
                .map(|r| r.info.clone())
                .ok_or_else(|| "Agent run not found.".to_string())?
        };
        let has_child = {
            let runtimes = self.runtimes.lock().unwrap();
            runtimes
                .get(session_id)
                .map(|r| r.child.lock().unwrap().is_some())
                .unwrap_or(false)
        };
        if has_child {
            let _ = self.stop(session_id);
        }
        if delete_worktree && info["isTerminal"].as_bool() != Some(true) {
            let repo = info["repoPath"].as_str().unwrap_or("");
            let wt = info["worktreePath"].as_str().unwrap_or("");
            if !repo.is_empty() && !wt.is_empty() {
                self.git.invoke(
                    repo,
                    "removeWorktree",
                    &json!({ "path": wt, "force": force }),
                )?;
            }
        }
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            runtimes.remove(session_id);
            Self::persist_locked(&runtimes, &self.store);
        }
        self.emit(json!({ "sessionId": session_id, "type": "removed" }));
        Ok(())
    }

    pub fn refresh_status(&self, session_id: &str) -> Result<Value, String> {
        let worktree = {
            let runtimes = self.runtimes.lock().unwrap();
            let Some(rt) = runtimes.get(session_id) else {
                return Err("Agent run not found.".into());
            };
            rt.info["worktreePath"].as_str().unwrap_or("").to_string()
        };
        if Path::new(&worktree).exists() {
            if let Ok(snap) = self.git.snapshot(&worktree, None) {
                let mut runtimes = self.runtimes.lock().unwrap();
                if let Some(rt) = runtimes.get_mut(session_id) {
                    let changed = snap["files"].as_array().map(|a| a.len()).unwrap_or(0);
                    rt.info["changedFiles"] = json!(changed);
                    rt.info["hasChanges"] = json!(changed > 0);
                    rt.info["ahead"] = snap["ahead"].clone();
                    rt.info["behind"] = snap["behind"].clone();
                }
            }
        }
        let info = {
            let runtimes = self.runtimes.lock().unwrap();
            runtimes
                .get(session_id)
                .map(|r| r.info.clone())
                .ok_or_else(|| "Agent run not found.".to_string())?
        };
        self.notify(&info);
        Ok(info)
    }

    pub fn invoke(&self, action: &str, args: &Value) -> Result<Value, String> {
        match action {
            "detect" => Ok(Value::Array(self.detect(true))),
            "listSessions" => Ok(Value::Array(self.list_sessions())),
            "createSession" => self.create_session(args),
            "createTerminal" => self.create_terminal(args),
            "write" => {
                self.write(
                    args["sessionId"].as_str().unwrap_or(""),
                    args["data"].as_str().unwrap_or(""),
                )?;
                Ok(Value::Null)
            }
            "resize" => {
                self.resize(
                    args["sessionId"].as_str().unwrap_or(""),
                    args["cols"].as_u64().unwrap_or(120) as u16,
                    args["rows"].as_u64().unwrap_or(30) as u16,
                )?;
                Ok(Value::Null)
            }
            "getBuffer" => Ok(json!(
                self.get_buffer(args["sessionId"].as_str().unwrap_or(""))?
            )),
            "stop" => self.stop(args["sessionId"].as_str().unwrap_or("")),
            "restart" => self.restart(args["sessionId"].as_str().unwrap_or("")),
            "remove" => {
                self.remove(
                    args["sessionId"].as_str().unwrap_or(""),
                    args["force"].as_bool().unwrap_or(false),
                    args.get("deleteWorktree")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true),
                )?;
                Ok(Value::Null)
            }
            "refreshStatus" => self.refresh_status(args["sessionId"].as_str().unwrap_or("")),
            other => Err(format!("Unknown agent action: {other}")),
        }
    }

    /// Garbage collection for agent/terminal sessions:
    /// - drops non-running sessions older than `retention_days` (persisted registry too),
    /// - clears replay buffers for sessions that have been idle for 24h+ to free RAM.
    ///
    /// Running/starting sessions and their buffers are never touched.
    pub fn gc(&self, retention_days: i64) -> Value {
        let retention_days = retention_days.clamp(1, 365);
        let now = now_ms();
        let session_cutoff = now - retention_days * 86_400_000;
        let buffer_cutoff = now - 24 * 60 * 60 * 1000;
        let mut sessions_removed = 0u64;
        let mut buffers_cleared = 0u64;
        let mut buffer_bytes_freed = 0u64;
        {
            let mut runtimes = self.runtimes.lock().unwrap();
            let stale: Vec<String> = runtimes
                .iter()
                .filter(|(_, rt)| {
                    let status = rt.info["status"].as_str().unwrap_or("");
                    let running = matches!(status, "starting" | "running");
                    let has_child = rt.child.lock().map(|c| c.is_some()).unwrap_or(false);
                    let created = rt.info["createdAt"].as_i64().unwrap_or(0);
                    !running && !has_child && created > 0 && created < session_cutoff
                })
                .map(|(id, _)| id.clone())
                .collect();
            for id in stale {
                if runtimes.remove(&id).is_some() {
                    sessions_removed += 1;
                }
            }
            for rt in runtimes.values_mut() {
                let status = rt.info["status"].as_str().unwrap_or("");
                let running = matches!(status, "starting" | "running");
                let has_child = rt.child.lock().map(|c| c.is_some()).unwrap_or(false);
                if running || has_child || rt.buffer.is_empty() {
                    continue;
                }
                let last_activity = rt.info["lastOutputAt"]
                    .as_i64()
                    .or_else(|| rt.info["createdAt"].as_i64())
                    .unwrap_or(now);
                if last_activity <= buffer_cutoff {
                    buffer_bytes_freed += rt.buffer.len() as u64;
                    rt.buffer = String::new();
                    rt.buffer.shrink_to_fit();
                    buffers_cleared += 1;
                }
            }
            Self::persist_locked(&runtimes, &self.store);
        }
        json!({
            "sessionsRemoved": sessions_removed,
            "buffersCleared": buffers_cleared,
            "bufferBytesFreed": buffer_bytes_freed
        })
    }

    pub fn dispose(&self) {
        let runtimes = self.runtimes.lock().unwrap();
        for rt in runtimes.values() {
            rt.manual_stop.store(true, Ordering::Relaxed);
            rt.stop_flag.store(true, Ordering::Relaxed);
            if let Some(child) = rt.child.lock().unwrap().as_mut() {
                let _ = child.kill();
            }
        }
    }
}

fn git_emit(git: &Arc<GitEngine>, payload: Value) {
    git.emit_event("agentEvent", payload);
}
