use crate::defaults::{default_preferences, merge_into, new_id, now_ms};
use crate::git::runner::{GitRunner, RunOptions};
use crate::state::AppState;
use crate::store::Store;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::MutexGuard;

fn arg<'a>(args: &'a Value, key: &str) -> &'a str {
    args.get(key).and_then(|v| v.as_str()).unwrap_or("")
}

fn opt_arg(args: &Value, key: &str) -> Option<String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
}

/// Case-insensitive, slash-normalized canonical key used to compare repository paths
/// coming from folder scans, known repository rows and user selections.
fn repo_path_key(p: &str) -> String {
    let normalized = crate::git::repository::normalize_path(&crate::git::repository::real_path(p));
    let trimmed = normalized.replace('\\', "/");
    let trimmed = trimmed.trim_end_matches('/');
    if cfg!(windows) {
        trimmed.to_lowercase()
    } else {
        trimmed.to_string()
    }
}

fn scan_known_keys(known: &[Value]) -> HashSet<String> {
    known
        .iter()
        .filter_map(|r| r.get("path").and_then(|p| p.as_str()))
        .map(repo_path_key)
        .collect()
}

fn active_prefs(state: &AppState) -> Value {
    let st = state.store.lock().unwrap();
    let pid = st.get_active_profile_id().unwrap_or_default();
    st.get_preferences(&pid)
        .unwrap_or_else(|_| default_preferences())
}

fn sanitize_profile(input: &Value, base: Option<&Value>) -> Value {
    let base_name = base.and_then(|b| b["name"].as_str()).unwrap_or("Profile");
    let raw_name = input["name"].as_str().unwrap_or(base_name).trim();
    let name = if raw_name.is_empty() {
        "Profile".to_string()
    } else {
        raw_name.to_string()
    };
    let words: Vec<&str> = name.split_whitespace().filter(|w| !w.is_empty()).collect();
    let computed_initials: String = if words.len() > 1 {
        format!(
            "{}{}",
            words[0].chars().next().unwrap_or('P'),
            words[1].chars().next().unwrap_or('P')
        )
    } else {
        name.chars().take(2).collect()
    };
    let initials = input["initials"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .unwrap_or(computed_initials)
        .to_uppercase()
        .chars()
        .take(2)
        .collect::<String>();
    let pick_str = |key: &str, fallback: &str| -> String {
        input[key]
            .as_str()
            .unwrap_or_else(|| base.and_then(|b| b[key].as_str()).unwrap_or(fallback))
            .to_string()
    };
    let pick_bool = |key: &str, fallback: bool| -> bool {
        input[key]
            .as_bool()
            .unwrap_or_else(|| base.and_then(|b| b[key].as_bool()).unwrap_or(fallback))
    };
    let opt_str = |key: &str| -> Option<String> {
        let v = input.get(key).or_else(|| base.and_then(|b| b.get(key)));
        v.and_then(|x| x.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
    };
    let id = base
        .and_then(|b| b["id"].as_str())
        .map(|s| s.to_string())
        .or_else(|| input["id"].as_str().map(|s| s.to_string()))
        .unwrap_or_else(|| new_id(""));
    let created = base
        .and_then(|b| b["createdAt"].as_i64())
        .or_else(|| input["createdAt"].as_i64())
        .unwrap_or_else(now_ms);
    let mut profile = json!({
        "id": id,
        "name": name,
        "avatarColor": pick_str("avatarColor", "#6f8cff"),
        "initials": initials,
        "authorName": input["authorName"].as_str().unwrap_or_else(|| base.and_then(|b| b["authorName"].as_str()).unwrap_or("")).trim(),
        "authorEmail": input["authorEmail"].as_str().unwrap_or_else(|| base.and_then(|b| b["authorEmail"].as_str()).unwrap_or("")).trim(),
        "signCommitsByDefault": pick_bool("signCommitsByDefault", false),
        "signTagsByDefault": pick_bool("signTagsByDefault", false),
        "useLocalSshAgent": pick_bool("useLocalSshAgent", true),
        "syncGitConfig": pick_bool("syncGitConfig", false),
        "createdAt": created
    });
    if let Some(v) = input["signingKey"]
        .as_str()
        .or_else(|| base.and_then(|b| b["signingKey"].as_str()))
    {
        if !v.is_empty() {
            profile["signingKey"] = json!(v);
        }
    }
    if let Some(v) = input["gpgProgram"]
        .as_str()
        .or_else(|| base.and_then(|b| b["gpgProgram"].as_str()))
    {
        if !v.is_empty() {
            profile["gpgProgram"] = json!(v);
        }
    }
    for key in ["sshKeyPath", "sshPublicKeyPath"] {
        if let Some(v) = opt_str(key) {
            profile[key] = json!(v);
        }
    }
    profile
}

fn sync_workspace_membership(store: &Store) {
    let spaces = store.list_workspaces().unwrap_or_default();
    let mut map: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    for ws in &spaces {
        let id = ws["id"].as_str().unwrap_or("").to_string();
        if let Some(paths) = ws["repoPaths"].as_array() {
            for p in paths {
                if let Some(s) = p.as_str() {
                    map.insert(s.to_string(), id.clone());
                }
            }
        }
    }
    for repo in store.list_known_repos().unwrap_or_default() {
        let path = repo["path"].as_str().unwrap_or("").to_string();
        let ws_id = map.get(&path).cloned();
        let cur = repo
            .get("workspaceId")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        if cur != ws_id {
            let mut updated = repo.clone();
            if let Some(id) = ws_id {
                updated["workspaceId"] = json!(id);
            } else if let Some(obj) = updated.as_object_mut() {
                obj.remove("workspaceId");
            }
            let _ = store.upsert_known_repo(&updated);
        }
    }
    for ws in &spaces {
        let ws_id = ws["id"].as_str().unwrap_or("").to_string();
        let color = ws["color"].as_str().unwrap_or("#6f8cff").to_string();
        if let Some(paths) = ws["repoPaths"].as_array() {
            for p in paths {
                let Some(path) = p.as_str() else { continue };
                if store.get_known_repo(path).ok().flatten().is_none() {
                    let name = Path::new(path)
                        .file_name()
                        .and_then(|s| s.to_str())
                        .unwrap_or(path)
                        .to_string();
                    let _ = store.upsert_known_repo(&json!({
                        "path": path, "name": name, "bookmark": false, "lastOpenedAt": now_ms(),
                        "workspaceId": ws_id, "color": color
                    }));
                }
            }
        }
    }
}

fn expand_home(p: &str) -> String {
    if let Some(rest) = p.strip_prefix('~') {
        let home = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .unwrap_or_default();
        return format!("{home}{rest}");
    }
    p.to_string()
}

fn dialog_base(opts: &Value) -> rfd::FileDialog {
    let mut dlg = rfd::FileDialog::new();
    if let Some(title) = opts
        .get("title")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        dlg = dlg.set_title(title);
    }
    if let Some(dp) = opts
        .get("defaultPath")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
    {
        let p = Path::new(dp);
        if p.is_dir() {
            dlg = dlg.set_directory(dp);
        } else {
            if let Some(parent) = p.parent() {
                if parent.exists() {
                    dlg = dlg.set_directory(parent);
                }
            }
            if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                dlg = dlg.set_file_name(name);
            }
        }
    }
    dlg
}

fn run_command_capture(
    program: &str,
    args: &[String],
    timeout_ms: Option<u64>,
    stdin_data: Option<&str>,
) -> Result<(i32, String, String), String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(if stdin_data.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not run {program}: {e}"))?;
    if let Some(input) = stdin_data {
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(input.as_bytes());
            // Dropping stdin closes the pipe so the child observes EOF.
        }
    }
    let out_pipe = child.stdout.take();
    let err_pipe = child.stderr.take();
    let out_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = out_pipe {
            let _ = std::io::Read::read_to_end(&mut r, &mut buf);
        }
        buf
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut r) = err_pipe {
            let _ = std::io::Read::read_to_end(&mut r, &mut buf);
        }
        buf
    });
    let deadline =
        timeout_ms.map(|ms| std::time::Instant::now() + std::time::Duration::from_millis(ms));
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if let Some(deadline) = deadline {
                    if std::time::Instant::now() >= deadline {
                        let _ = child.kill();
                        let _ = child.wait();
                        let _ = out_reader.join();
                        let _ = err_reader.join();
                        return Err(format!("{program} did not finish in time and was stopped."));
                    }
                }
                std::thread::sleep(std::time::Duration::from_millis(15));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = out_reader.join();
                let _ = err_reader.join();
                return Err(format!("Failed waiting for {program}: {e}"));
            }
        }
    };
    let stdout = String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).to_string();
    let stderr = String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).to_string();
    let code = status.code().unwrap_or(-1);
    Ok((code, stdout, stderr))
}

fn generate_ssh_key(args: &Value) -> Result<Value, String> {
    let raw_path = opt_arg(args, "path").unwrap_or_else(|| "~/.ssh/id_ed25519".into());
    let mut key_path = expand_home(raw_path.trim());
    if key_path.is_empty() || key_path.contains('\0') {
        return Err("SSH key path is required.".into());
    }
    if key_path.to_lowercase().ends_with(".pub") {
        key_path.truncate(key_path.len() - 4);
    }
    let public_path = format!("{key_path}.pub");
    if Path::new(&key_path).exists() || Path::new(&public_path).exists() {
        if args["overwrite"].as_bool() != Some(true) {
            return Err(format!(
                "SSH key already exists at {key_path}. Choose a new path or confirm overwrite."
            ));
        }
        let _ = fs::remove_file(&key_path);
        let _ = fs::remove_file(&public_path);
    }
    if let Some(parent) = Path::new(&key_path).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create SSH key folder: {e}"))?;
    }
    let comment = opt_arg(args, "comment")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            format!(
                "atlasgit@{}",
                std::env::var("COMPUTERNAME").unwrap_or_else(|_| "local".into())
            )
        });
    let comment: String = comment.chars().take(120).collect();
    let cmd_args = vec![
        "-t".into(),
        "ed25519".into(),
        "-f".into(),
        key_path.clone(),
        "-N".into(),
        opt_arg(args, "passphrase").unwrap_or_default(),
        "-C".into(),
        comment,
        "-q".into(),
    ];
    let (code, stdout, stderr) = run_command_capture("ssh-keygen", &cmd_args, Some(30_000), None)
        .map_err(|e| {
        format!("{e}. Install OpenSSH client or generate a key in Preferences ▸ SSH.")
    })?;
    if code != 0 {
        return Err(if stderr.trim().is_empty() {
            stdout.trim().to_string()
        } else {
            stderr.trim().to_string()
        });
    }
    let public_key = fs::read_to_string(&public_path)
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    Ok(
        json!({ "privatePath": key_path, "publicPath": public_path, "publicKey": public_key, "output": format!("{stdout}{stderr}").trim() }),
    )
}

fn generate_gpg_key(state: &AppState, args: &Value) -> Result<Value, String> {
    let name = arg(args, "name").trim().to_string();
    let email = arg(args, "email").trim().to_string();
    if name.is_empty() || email.is_empty() || !email.contains('@') {
        return Err("Name and a valid email are required for a GPG key.".into());
    }
    let prefs = active_prefs(state);
    let program = opt_arg(args, "program")
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| prefs["gpgProgram"].as_str().unwrap_or("gpg").to_string());
    let program = program.trim().to_string();
    let pass = opt_arg(args, "passphrase").unwrap_or_default();
    // Pass the passphrase through stdin (--passphrase-fd 0) so it never appears in the
    // process command line or task manager.
    let mut cmd_args: Vec<String> = vec![
        "--batch".into(),
        "--yes".into(),
        "--pinentry-mode".into(),
        "loopback".into(),
        "--passphrase-fd".into(),
        "0".into(),
    ];
    cmd_args.extend([
        "--quick-generate-key".into(),
        format!("{name} <{email}>"),
        "default".into(),
        "default".into(),
        "never".into(),
    ]);
    let pass_input = format!("{}\n", pass);
    let (code, stdout, stderr) = run_command_capture(&program, &cmd_args, Some(120_000), Some(&pass_input))
        .map_err(|_| format!("GPG executable \"{program}\" was not found. Install Gpg4win (gpg) or set the GPG program path in Preferences ▸ Signing."))?;
    if code != 0 {
        let msg = if stderr.trim().is_empty() {
            stdout.trim()
        } else {
            stderr.trim()
        };
        return Err(msg.chars().take(1200).collect());
    }
    let listing_args = vec![
        "--batch".into(),
        "--with-colons".into(),
        "--list-keys".into(),
        email.clone(),
    ];
    let (_c, lout, _lerr) = run_command_capture(&program, &listing_args, Some(15_000), None)
        .unwrap_or((1, String::new(), String::new()));
    let mut fpr = String::new();
    let mut key_id = String::new();
    for line in lout.lines() {
        let parts: Vec<&str> = line.split(':').collect();
        if line.starts_with("fpr:") && fpr.is_empty() {
            fpr = parts.get(9).copied().unwrap_or("").to_string();
        }
        if line.starts_with("pub:") && key_id.is_empty() {
            key_id = parts.get(4).copied().unwrap_or("").to_string();
        }
    }
    if key_id.is_empty() {
        let n = fpr.len();
        key_id = fpr[n.saturating_sub(16)..].to_string();
    }
    state
        .logger
        .info("gpg", &format!("Generated GPG key {key_id} for {email}"));
    Ok(json!({ "keyId": key_id, "fingerprint": fpr, "output": format!("{stderr}{stdout}").trim() }))
}

fn reset_local_data(state: &AppState) -> Result<(), String> {
    let st = state.store.lock().unwrap();
    st.clear_local_data()?;
    Ok(())
}

fn deep_merge_prefs(current: &Value, patch: &Value) -> Value {
    let mut out = current.clone();
    merge_into(&mut out, patch);
    out
}

pub fn handle_call(state: &AppState, payload: Value) -> Result<Value, String> {
    let domain = payload.get("domain").and_then(|v| v.as_str()).unwrap_or("");
    let method = payload.get("method").and_then(|v| v.as_str()).unwrap_or("");
    let args = payload.get("args").cloned().unwrap_or(Value::Null);
    match domain {
        "app" => match method {
            "bootstrap" => {
                let prefs = active_prefs(state);
                let (profiles, active_profile_id, repos, workspaces, layout) = {
                    let st = state.store.lock().unwrap();
                    let pid = st.get_active_profile_id().unwrap_or_default();
                    (
                        st.list_profiles()?,
                        pid.clone(),
                        st.list_known_repos()?,
                        st.list_workspaces()?,
                        st.get_layout(&pid)?,
                    )
                };
                let runner = state.git.runner();
                let mut git_version = String::new();
                let mut git_path = runner.executable.clone();
                let ropts = RunOptions {
                    timeout_ms: Some(4000),
                    ..Default::default()
                };
                if let Ok(res) = runner.run(".", &["--version"], &ropts) {
                    git_version = res.stdout.trim().to_string();
                    git_path = runner.executable.clone();
                }
                state
                    .logger
                    .set_extended(prefs["extendedLogging"].as_bool().unwrap_or(false));
                let ai_providers = state.ai.list_providers().unwrap_or_else(|_| json!([]));
                let active_ai = prefs["ai"]["activeProviderId"].as_str().unwrap_or("");
                let ai_configured = prefs["ai"]["enabled"].as_bool().unwrap_or(false)
                    && ai_providers
                        .as_array()
                        .map(|a| {
                            a.iter().any(|p| {
                                p["id"].as_str() == Some(active_ai)
                                    && p["configured"].as_bool() == Some(true)
                            })
                        })
                        .unwrap_or(false);
                Ok(json!({
                    "preferences": prefs,
                    "profiles": profiles,
                    "activeProfileId": active_profile_id,
                    "repos": repos,
                    "workspaces": workspaces,
                    "layout": layout,
                    "gitVersion": git_version,
                    "gitPath": git_path,
                    "appVersion": env!("CARGO_PKG_VERSION"),
                    "platform": if cfg!(windows) { "win32" } else if cfg!(target_os = "macos") { "darwin" } else { "linux" },
                    "dataDir": state.data_dir,
                    "logsDir": state.logs_dir,
                    "providersConfigured": state.providers.configured_summary(),
                    "aiConfigured": ai_configured,
                    "teamConnected": state.team.has_session(),
                    "sshHostAliases": crate::services::ssh_alias::read_ssh_config_aliases()
                }))
            }
            "sshHostAliases" => {
                Ok(json!(crate::services::ssh_alias::read_ssh_config_aliases()))
            }
            "selectFolder" => {
                let picked = dialog_base(&args).pick_folder();
                Ok(picked
                    .map(|p| json!(p.to_string_lossy()))
                    .unwrap_or(Value::Null))
            }
            "selectFile" => {
                let picked = dialog_base(&args).pick_file();
                Ok(picked
                    .map(|p| json!(p.to_string_lossy()))
                    .unwrap_or(Value::Null))
            }
            "saveFileDialog" => {
                let picked = dialog_base(&args).save_file();
                Ok(picked
                    .map(|p| json!(p.to_string_lossy()))
                    .unwrap_or(Value::Null))
            }
            "openPath" => {
                let path = arg(&args, "path");
                crate::sysopen::open_path(path)?;
                Ok(json!(if cfg!(windows) {
                    "Opened in File Explorer"
                } else {
                    "Opened"
                }))
            }
            "openExternalUrl" => {
                use crate::sysopen::validate_external_url;
                let mut url = arg(&args, "url").to_string();
                validate_external_url(&url)?;
                if url.starts_with("mailto:") {
                    let rest = &url["mailto:".len()..];
                    let addr = rest.split('?').next().unwrap_or("");
                    let valid_addr = !addr.is_empty()
                        && addr.contains('@')
                        && addr.len() <= 320
                        && !addr.chars().any(|c| {
                            c.is_whitespace()
                                || c.is_control()
                                || c == '"'
                                || c == '\''
                                || c == '\\'
                                || c == '<'
                                || c == '>'
                        });
                    if !valid_addr
                        || rest.len() > 6000
                        || rest
                            .chars()
                            .any(|c| c == '"' || c == '\r' || c == '\n' || c == '\0')
                    {
                        return Err("Invalid mailto link.".into());
                    }
                    url = format!("mailto:{}", rest.replace('"', "%22"));
                }
                crate::sysopen::open_url(&url)?;
                Ok(Value::Null)
            }
            "showItemInFolder" => {
                let p = arg(&args, "path");
                #[cfg(windows)]
                {
                    let mut cmd = Command::new("explorer.exe");
                    cmd.arg(format!("/select,{p}"));
                    use std::os::windows::process::CommandExt;
                    cmd.creation_flags(0x08000000);
                    cmd.stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null());
                    let _ = cmd.spawn();
                }
                #[cfg(not(windows))]
                if let Some(parent) = Path::new(p).parent() {
                    let _ = crate::sysopen::open_path(&parent.to_string_lossy());
                }
                Ok(Value::Null)
            }
            "clipboardWrite" => {
                let mut cb =
                    arboard::Clipboard::new().map_err(|e| format!("Clipboard unavailable: {e}"))?;
                cb.set_text(arg(&args, "text").to_string())
                    .map_err(|e| format!("Could not write clipboard: {e}"))?;
                Ok(Value::Null)
            }
            "clipboardRead" => {
                let mut cb =
                    arboard::Clipboard::new().map_err(|e| format!("Clipboard unavailable: {e}"))?;
                Ok(json!(cb.get_text().unwrap_or_default()))
            }
            "generateSshKey" => generate_ssh_key(&args),
            "readPublicKey" => {
                let input = arg(&args, "path").trim().to_string();
                if input.is_empty() {
                    return Err("No SSH public key path is configured.".into());
                }
                let full = expand_home(&input);
                if !full.to_lowercase().ends_with(".pub") {
                    return Err("Only .pub public key files can be read here.".into());
                }
                let path = Path::new(&full);
                if !path.exists() {
                    return Err(format!("Public key file not found: {full}"));
                }
                let meta = fs::metadata(path).map_err(|e| e.to_string())?;
                if meta.len() > 65536 {
                    return Err("Public key file is unexpectedly large.".into());
                }
                Ok(json!(fs::read_to_string(path)
                    .map_err(|e| e.to_string())?
                    .trim()))
            }
            "generateGpgKey" => generate_gpg_key(state, &args),
            "getLogs" => {
                let limit = args["limit"].as_u64().unwrap_or(300) as usize;
                Ok(Value::Array(state.logger.get_entries(limit)))
            }
            "clearLogs" => {
                state.logger.clear();
                Ok(Value::Null)
            }
            "exportDiagnostics" => {
                let default_name = "atlasgit-diagnostics.json";
                let picked = rfd::FileDialog::new()
                    .set_title("Export atlasgit diagnostics")
                    .set_file_name(default_name)
                    .save_file();
                let Some(path) = picked else {
                    return Ok(Value::Null);
                };
                let runner = state.git.runner();
                let ropts = RunOptions {
                    timeout_ms: Some(4000),
                    ..Default::default()
                };
                let git_version = runner
                    .run(".", &["--version"], &ropts)
                    .map(|r| r.stdout.trim().to_string())
                    .unwrap_or_else(|_| "unavailable".into());
                let (repo_count, active_profile) = {
                    let st = state.store.lock().unwrap();
                    (
                        st.list_known_repos()?.len(),
                        st.get_active_profile_id().unwrap_or_default(),
                    )
                };
                state.logger.export_diagnostics(&path.to_string_lossy(), json!({
                    "appVersion": env!("CARGO_PKG_VERSION"), "runtime": "tauri-rust", "platform": std::env::consts::OS, "arch": std::env::consts::ARCH,
                    "gitVersion": git_version, "dataDir": state.data_dir, "activeProfileId": active_profile, "repoCount": repo_count
                }))?;
                state
                    .logger
                    .info("diagnostics", "Diagnostics bundle exported");
                Ok(json!(path.to_string_lossy()))
            }
            "exportSettings" => {
                let picked = rfd::FileDialog::new()
                    .set_title("Export atlasgit settings (no secrets)")
                    .set_file_name("atlasgit-settings.json")
                    .save_file();
                let Some(path) = picked else {
                    return Ok(Value::Null);
                };
                let (profiles, prefs, workspaces) = {
                    let st = state.store.lock().unwrap();
                    let pid = st.get_active_profile_id().unwrap_or_default();
                    let profiles: Vec<Value> = st
                        .list_profiles()?
                        .into_iter()
                        .map(|mut p| {
                            if let Some(o) = p.as_object_mut() {
                                o.remove("id");
                            }
                            p
                        })
                        .collect();
                    (profiles, st.get_preferences(&pid)?, st.list_workspaces()?)
                };
                let export = json!({
                    "format": "atlasgit-settings-v1", "exportedAt": now_ms(),
                    "profiles": profiles, "preferences": prefs, "workspaces": workspaces
                });
                fs::write(
                    &path,
                    serde_json::to_string_pretty(&export).unwrap_or_default(),
                )
                .map_err(|e| format!("Could not write settings: {e}"))?;
                Ok(json!(path.to_string_lossy()))
            }
            "importSettings" => {
                let picked = rfd::FileDialog::new()
                    .set_title("Import atlasgit settings")
                    .pick_file();
                let Some(path) = picked else {
                    return Ok(Value::Null);
                };
                let raw = fs::read_to_string(&path)
                    .map_err(|e| format!("Could not read settings file: {e}"))?;
                let parsed: Value =
                    serde_json::from_str(&raw).map_err(|e| format!("Invalid JSON: {e}"))?;
                if parsed["format"].as_str() != Some("atlasgit-settings-v1")
                    || !parsed["preferences"].is_object()
                {
                    return Err("This file is not an atlasgit settings export.".into());
                }
                let merged = deep_merge_prefs(&default_preferences(), &parsed["preferences"]);
                {
                    let st = state.store.lock().unwrap();
                    let pid = st.get_active_profile_id().unwrap_or_default();
                    st.save_preferences(&pid, &merged)?;
                }
                state.logger.info(
                    "settings",
                    "Settings imported (secrets excluded from export/import)",
                );
                Ok(merged)
            }
            "getLaunchPath" => {
                let mut lp = state.launch_path.lock().unwrap();
                Ok(lp.take().map(|s| json!(s)).unwrap_or(Value::Null))
            }
            "checkForUpdates" => {
                let repo = opt_arg(&args, "repo").filter(|s| !s.trim().is_empty());
                state.updater.check_for_updates(repo.as_deref())
            }
            "downloadUpdate" => state.updater.download_update(),
            "cancelUpdate" => Ok(state.updater.cancel_download()),
            "installUpdate" => state
                .updater
                .install_update(args.get("path").and_then(|v| v.as_str())),
            "updateVersion" => Ok(
                json!({ "version": state.updater.current_version(), "repo": state.updater.invoke("version", &Value::Null)?["repo"] }),
            ),
            "notifySystem" => {
                let title = arg(&args, "title");
                let body = arg(&args, "body");
                let sound = args.get("sound").and_then(|v| v.as_bool()).unwrap_or(true);
                crate::services::notify::send_system_notification(title, body, sound)
                    .map(|_| json!({ "ok": true }))
            }
            "resetLocalData" => {
                reset_local_data(state)?;
                state.logger.info(
                    "settings",
                    "Local recents, repo groups, layout and caches were reset",
                );
                Ok(Value::Null)
            }
            "runGarbageCollection" => {
                let include_git = args.get("includeGit").and_then(|v| v.as_bool());
                state.gc.run_manual(include_git)
            }
            "getGarbageCollectionStatus" => Ok(state.gc.status()),
            "ping" => Ok(json!({ "ok": true, "runtime": "rust-tauri" })),
            other => Err(format!("Unknown app method: {other}")),
        },
        "settings" => match method {
            "get" => {
                let st = state.store.lock().unwrap();
                let pid = st.get_active_profile_id().unwrap_or_default();
                Ok(
                    json!({ "preferences": st.get_preferences(&pid)?, "profiles": st.list_profiles()?, "activeProfileId": pid }),
                )
            }
            "update" => {
                let patch = args.get("patch").cloned().unwrap_or_else(|| args.clone());
                let st = state.store.lock().unwrap();
                let pid = st.get_active_profile_id().unwrap_or_default();
                let current = st.get_preferences(&pid)?;
                let next = deep_merge_prefs(&current, &patch);
                st.save_preferences(&pid, &next)?;
                if let Some(ext) = next["extendedLogging"].as_bool() {
                    state.logger.set_extended(ext);
                }
                let _guard: MutexGuard<Store> = st;
                Ok(next)
            }
            "updateProfile" => {
                let input = args.get("profile").cloned().unwrap_or_else(|| args.clone());
                let id = input["id"].as_str().unwrap_or("").to_string();
                let existing = {
                    let st = state.store.lock().unwrap();
                    st.get_profile(&id)?
                        .ok_or_else(|| "Profile not found".to_string())?
                };
                let profile = sanitize_profile(&input, Some(&existing));
                {
                    let st = state.store.lock().unwrap();
                    st.update_profile(&profile)?;
                }
                if profile["syncGitConfig"].as_bool() == Some(true) {
                    let runner = state.git.runner();
                    let run_cfg = |k: &str, v: &str| -> Result<(), String> {
                        runner
                            .run(".", &["config", "--global", k, v], &RunOptions::default())
                            .map(|_| ())
                            .map_err(|e| e.message)
                    };
                    let sync = || -> Result<(), String> {
                        if let Some(n) = profile["authorName"].as_str().filter(|s| !s.is_empty()) {
                            run_cfg("user.name", n)?;
                        }
                        if let Some(e) = profile["authorEmail"].as_str().filter(|s| !s.is_empty()) {
                            run_cfg("user.email", e)?;
                        }
                        run_cfg(
                            "commit.gpgsign",
                            if profile["signCommitsByDefault"].as_bool().unwrap_or(false) {
                                "true"
                            } else {
                                "false"
                            },
                        )?;
                        if let Some(k) = profile["signingKey"].as_str().filter(|s| !s.is_empty()) {
                            run_cfg("user.signingkey", k)?;
                        }
                        if let Some(g) = profile["gpgProgram"].as_str().filter(|s| !s.is_empty()) {
                            run_cfg("gpg.program", g)?;
                        }
                        Ok(())
                    };
                    if let Err(e) = sync() {
                        state
                            .logger
                            .warn("settings", "Could not sync global .gitconfig", Some(&e));
                    } else {
                        state.logger.info(
                            "settings",
                            &format!(
                                "Synced profile \"{}\" identity to global .gitconfig",
                                profile["name"].as_str().unwrap_or("")
                            ),
                        );
                    }
                }
                Ok(profile)
            }
            "createProfile" => {
                let profile = sanitize_profile(&args, None);
                let st = state.store.lock().unwrap();
                st.create_profile(&profile)?;
                let pid = st.get_active_profile_id().unwrap_or_default();
                Ok(
                    json!({ "profiles": st.list_profiles()?, "activeProfileId": pid, "preferences": st.get_preferences(&pid)? }),
                )
            }
            "deleteProfile" => {
                let id = arg(&args, "id").to_string();
                let st = state.store.lock().unwrap();
                let ok = st.delete_profile(&id)?;
                if ok {
                    state.logger.info("settings", "Profile deleted");
                }
                Ok(json!(ok))
            }
            "switchProfile" => {
                let id = arg(&args, "id").to_string();
                let st = state.store.lock().unwrap();
                st.set_active_profile_id(&id)?;
                let active = st.get_active_profile_id()?;
                let profile = st
                    .get_profile(&active)?
                    .ok_or_else(|| "Profile not found".to_string())?;
                let prefs = st.get_preferences(&active)?;
                state.logger.info(
                    "settings",
                    &format!(
                        "Switched to profile \"{}\"",
                        profile["name"].as_str().unwrap_or("")
                    ),
                );
                Ok(
                    json!({ "profile": profile, "preferences": prefs, "profiles": st.list_profiles()?, "activeProfileId": active }),
                )
            }
            "detectGit" => {
                let path = opt_arg(&args, "path").unwrap_or_else(|| "git".into());
                let path = if path.trim().is_empty() {
                    "git".to_string()
                } else {
                    path.trim().to_string()
                };
                let runner = GitRunner::new(path.clone());
                let ropts = RunOptions {
                    timeout_ms: Some(5000),
                    ..Default::default()
                };
                match runner.run(".", &["--version"], &ropts) {
                    Ok(res) => {
                        let version = res.stdout.trim().to_string();
                        if !version.to_lowercase().starts_with("git version") {
                            Ok(
                                json!({ "ok": false, "error": format!("Unexpected output from \"{path}\": {}", version.chars().take(80).collect::<String>()) }),
                            )
                        } else {
                            Ok(json!({ "ok": true, "version": version }))
                        }
                    }
                    Err(e) => Ok(json!({ "ok": false, "error": e.message })),
                }
            }
            other => Err(format!("Unknown settings method: {other}")),
        },
        "repos" => match method {
            "list" => {
                let st = state.store.lock().unwrap();
                Ok(Value::Array(st.list_known_repos()?))
            }
            "refresh" => {
                let paths: Vec<String> = args["paths"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                Ok(Value::Array(state.git.refresh_known_repos(&paths)?))
            }
            "remove" => {
                let p = arg(&args, "path").to_string();
                let st = state.store.lock().unwrap();
                st.remove_known_repo(&p)?;
                for ws in st.list_workspaces()? {
                    let paths: Vec<String> = ws["repoPaths"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                .collect()
                        })
                        .unwrap_or_default();
                    if paths.iter().any(|x| x == &p) {
                        let mut updated = ws.clone();
                        updated["repoPaths"] =
                            json!(paths.into_iter().filter(|x| x != &p).collect::<Vec<_>>());
                        updated["updatedAt"] = json!(now_ms());
                        st.save_workspace(&updated)?;
                    }
                }
                Ok(Value::Array(st.list_known_repos()?))
            }
            "update" => {
                let st = state.store.lock().unwrap();
                let path = arg(&args, "path").to_string();
                let existing = st
                    .get_known_repo(&path)?
                    .ok_or_else(|| "Repository not found in recent list".to_string())?;
                let mut updated = existing.clone();
                if args.get("alias").is_some() {
                    let alias = arg(&args, "alias").trim().to_string();
                    if alias.is_empty() {
                        updated.as_object_mut().unwrap().remove("alias");
                    } else {
                        updated["alias"] = json!(alias);
                    }
                }
                if let Some(b) = args.get("bookmark").and_then(|v| v.as_bool()) {
                    updated["bookmark"] = json!(b);
                }
                if args.get("workspaceId").is_some() {
                    match args
                        .get("workspaceId")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                    {
                        Some(id) => updated["workspaceId"] = json!(id),
                        None => {
                            updated.as_object_mut().unwrap().remove("workspaceId");
                        }
                    }
                }
                if args.get("gitAccountId").is_some() {
                    match args
                        .get("gitAccountId")
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                    {
                        Some(id) => {
                            if st.get_provider_config(id)?.is_none() {
                                return Err("The selected Git account no longer exists. Refresh Preferences ? Integrations.".into());
                            }
                            updated["gitAccountId"] = json!(id);
                        }
                        None => {
                            updated.as_object_mut().unwrap().remove("gitAccountId");
                        }
                    }
                }
                st.upsert_known_repo(&updated)?;
                if args.get("workspaceId").is_some() {
                    let target_ws = args
                        .get("workspaceId")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_string());
                    for ws in st.list_workspaces()? {
                        let ws_id = ws["id"].as_str().unwrap_or("").to_string();
                        let mut paths: Vec<String> = ws["repoPaths"]
                            .as_array()
                            .map(|a| {
                                a.iter()
                                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                    .collect()
                            })
                            .unwrap_or_default();
                        let has = paths.iter().any(|x| x == &path);
                        let should_have = target_ws.as_deref() == Some(ws_id.as_str());
                        if should_have && !has {
                            paths.push(path.clone());
                            let mut updated_ws = ws.clone();
                            updated_ws["repoPaths"] = json!(paths);
                            updated_ws["updatedAt"] = json!(now_ms());
                            st.save_workspace(&updated_ws)?;
                        } else if !should_have && has {
                            paths.retain(|x| x != &path);
                            let mut updated_ws = ws.clone();
                            updated_ws["repoPaths"] = json!(paths);
                            updated_ws["updatedAt"] = json!(now_ms());
                            st.save_workspace(&updated_ws)?;
                        }
                    }
                }
                Ok(Value::Array(st.list_known_repos()?))
            }
            "listWorkspaces" => {
                let st = state.store.lock().unwrap();
                Ok(Value::Array(st.list_workspaces()?))
            }
            "saveWorkspace" => {
                let input = args.get("ws").cloned().unwrap_or_else(|| args.clone());
                let st = state.store.lock().unwrap();
                let now = now_ms();
                let mut seen: HashSet<String> = HashSet::new();
                let mut repos: Vec<String> = Vec::new();
                if let Some(arr) = input["repoPaths"].as_array() {
                    for p in arr {
                        let s = p.as_str().unwrap_or("").trim().to_string();
                        if !s.is_empty() && seen.insert(s.clone()) {
                            repos.push(s);
                        }
                    }
                }
                let input_id = input["id"].as_str().unwrap_or("").to_string();
                let existing = if !input_id.is_empty() {
                    st.list_workspaces()?
                        .into_iter()
                        .find(|w| w["id"].as_str() == Some(input_id.as_str()))
                } else {
                    None
                };
                let id = existing
                    .as_ref()
                    .and_then(|e| e["id"].as_str())
                    .map(|s| s.to_string())
                    .or_else(|| {
                        if input_id.is_empty() {
                            None
                        } else {
                            Some(input_id.clone())
                        }
                    })
                    .unwrap_or_else(|| new_id(""));
                let name = input["name"].as_str().unwrap_or("").trim();
                let name = if name.is_empty() {
                    "Repo Group".to_string()
                } else {
                    name.to_string()
                };
                let mut ws = json!({
                    "id": id,
                    "name": name,
                    "color": input["color"].as_str().filter(|s| !s.is_empty()).unwrap_or("#6f8cff"),
                    "repoPaths": repos,
                    "createdAt": existing.as_ref().and_then(|e| e["createdAt"].as_i64()).unwrap_or(now),
                    "updatedAt": now
                });
                if let Some(d) = input["description"]
                    .as_str()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    ws["description"] = json!(d);
                }
                if let Some(e) = &existing {
                    if let Some(v) = e.get("serverId") {
                        ws["serverId"] = v.clone();
                    }
                    if let Some(v) = e.get("shared") {
                        ws["shared"] = v.clone();
                    }
                }
                st.save_workspace(&ws)?;
                sync_workspace_membership(&st);
                Ok(Value::Array(st.list_workspaces()?))
            }
            "deleteWorkspace" => {
                let id = arg(&args, "id").to_string();
                let st = state.store.lock().unwrap();
                st.delete_workspace(&id)?;
                sync_workspace_membership(&st);
                Ok(Value::Array(st.list_workspaces()?))
            }
            "scanFolder" => {
                let root = arg(&args, "root").trim().to_string();
                if root.is_empty() {
                    return Err("Choose a folder to scan for Git repositories.".into());
                }
                let max_depth = args
                    .get("maxDepth")
                    .and_then(|v| v.as_u64())
                    .map(|v| v as usize)
                    .unwrap_or(crate::reposcan::DEFAULT_MAX_DEPTH);
                let known = {
                    let st = state.store.lock().unwrap();
                    st.list_known_repos()?
                };
                let known_keys = scan_known_keys(&known);
                crate::reposcan::scan_folder(&root, max_depth, &known_keys)
            }
            "importRepos" => {
                let paths: Vec<String> = args
                    .get("paths")
                    .and_then(|v| v.as_array())
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                            .filter(|s| !s.is_empty())
                            .collect()
                    })
                    .unwrap_or_default();
                if paths.is_empty() {
                    return Err("Select at least one repository to import.".into());
                }
                let before_keys: HashSet<String> = {
                    let st = state.store.lock().unwrap();
                    scan_known_keys(&st.list_known_repos()?)
                };
                let refreshed = state.git.refresh_known_repos(&paths)?;
                let mut imported: Vec<String> = Vec::new();
                let mut imported_keys: HashSet<String> = HashSet::new();
                let mut skipped: Vec<Value> = Vec::new();
                for raw in &paths {
                    let key = repo_path_key(raw);
                    let entry = refreshed.iter().find(|r| {
                        r["path"].as_str().map(repo_path_key).as_deref() == Some(key.as_str())
                    });
                    match entry {
                        Some(r) if r["missing"].as_bool() != Some(true) => {
                            let canonical = r["path"].as_str().unwrap_or(raw).to_string();
                            if imported_keys.insert(key) { imported.push(canonical); }
                        }
                        _ => skipped.push(json!({ "path": raw, "reason": "Folder is not a readable Git repository" })),
                    }
                }
                // Do not leave failed candidates behind as "missing" known repositories.
                if !skipped.is_empty() {
                    let st = state.store.lock().unwrap();
                    for raw in &paths {
                        let key = repo_path_key(raw);
                        if imported_keys.contains(&key) || before_keys.contains(&key) {
                            continue;
                        }
                        let _ = st.remove_known_repo(raw);
                        for r in &refreshed {
                            if r["path"].as_str().map(repo_path_key).as_deref()
                                == Some(key.as_str())
                                && r["missing"].as_bool() == Some(true)
                            {
                                let _ = st.remove_known_repo(r["path"].as_str().unwrap_or(""));
                            }
                        }
                    }
                }
                let ws_id_in = arg(&args, "workspaceId").trim().to_string();
                let new_name = arg(&args, "newWorkspaceName").trim().to_string();
                let mut assigned_ws: Option<Value> = None;
                if !imported.is_empty() && (!ws_id_in.is_empty() || !new_name.is_empty()) {
                    let st = state.store.lock().unwrap();
                    let now = now_ms();
                    let existing = if !ws_id_in.is_empty() {
                        st.list_workspaces()?
                            .into_iter()
                            .find(|w| w["id"].as_str() == Some(ws_id_in.as_str()))
                    } else {
                        None
                    };
                    let ws = if let Some(w) = existing {
                        Some(w)
                    } else if !new_name.is_empty() {
                        let color_arg = arg(&args, "newWorkspaceColor");
                        let color = if color_arg.trim().is_empty() {
                            "#6f8cff"
                        } else {
                            color_arg.trim()
                        };
                        Some(json!({
                            "id": new_id(""),
                            "name": new_name,
                            "color": color,
                            "repoPaths": [],
                            "createdAt": now,
                            "updatedAt": now
                        }))
                    } else {
                        None
                    };
                    if let Some(mut w) = ws {
                        let ws_id = w["id"].as_str().unwrap_or("").to_string();
                        let mut repo_paths: Vec<String> = w["repoPaths"]
                            .as_array()
                            .map(|a| {
                                a.iter()
                                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                    .collect()
                            })
                            .unwrap_or_default();
                        for p in &imported {
                            let key = repo_path_key(p);
                            if !repo_paths.iter().any(|x| repo_path_key(x) == key) {
                                repo_paths.push(p.clone());
                            }
                        }
                        // A repository belongs to at most one repo group: remove these paths from other groups.
                        for other in st.list_workspaces()? {
                            let oid = other["id"].as_str().unwrap_or("");
                            if oid == ws_id {
                                continue;
                            }
                            let other_paths: Vec<String> = other["repoPaths"]
                                .as_array()
                                .map(|a| {
                                    a.iter()
                                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                        .collect()
                                })
                                .unwrap_or_default();
                            let filtered: Vec<String> = other_paths
                                .iter()
                                .filter(|x| !imported_keys.contains(&repo_path_key(x)))
                                .cloned()
                                .collect();
                            if filtered.len() != other_paths.len() {
                                let mut updated = other.clone();
                                updated["repoPaths"] = json!(filtered);
                                updated["updatedAt"] = json!(now);
                                st.save_workspace(&updated)?;
                            }
                        }
                        w["repoPaths"] = json!(repo_paths);
                        w["updatedAt"] = json!(now);
                        st.save_workspace(&w)?;
                        for p in &imported {
                            if let Some(mut repo) = st.get_known_repo(p)? {
                                repo["workspaceId"] = json!(ws_id);
                                st.upsert_known_repo(&repo)?;
                            }
                        }
                        sync_workspace_membership(&st);
                        assigned_ws = st
                            .list_workspaces()?
                            .into_iter()
                            .find(|w| w["id"].as_str() == Some(ws_id.as_str()));
                    }
                }
                let (known_repos, workspaces) = {
                    let st = state.store.lock().unwrap();
                    (st.list_known_repos()?, st.list_workspaces()?)
                };
                state.logger.info(
                    "repos",
                    &format!(
                        "Imported {} repositories from folder scan ({} skipped)",
                        imported.len(),
                        skipped.len()
                    ),
                );
                Ok(json!({
                    "knownRepos": known_repos,
                    "workspaces": workspaces,
                    "imported": imported,
                    "skipped": skipped,
                    "workspace": assigned_ws
                }))
            }
            other => Err(format!("Unknown repos method: {other}")),
        },
        "layout" => match method {
            "get" => {
                let st = state.store.lock().unwrap();
                let pid = st.get_active_profile_id().unwrap_or_default();
                st.get_layout(&pid)
            }
            "set" => {
                let mut layout = args.get("layout").cloned().unwrap_or_else(|| args.clone());
                if !layout["tabs"].is_array() {
                    layout["tabs"] = json!([]);
                }
                if layout["activeTabId"].as_str().unwrap_or("").is_empty() {
                    layout["activeTabId"] = json!("start");
                }
                let st = state.store.lock().unwrap();
                st.set_layout(&layout, None)?;
                Ok(Value::Null)
            }
            other => Err(format!("Unknown layout method: {other}")),
        },
        "radar" => match method {
            "getPrefs" => {
                let st = state.store.lock().unwrap();
                st.get_radar_prefs()
            }
            "setPref" => {
                let item_id = arg(&args, "itemId").to_string();
                let p = args.get("prefs").cloned().unwrap_or(Value::Null);
                let pinned = p.get("pinned").and_then(|v| v.as_bool());
                let snoozed = p.get("snoozed").and_then(|v| v.as_bool());
                let st = state.store.lock().unwrap();
                st.set_radar_pref(&item_id, pinned, snoozed)?;
                Ok(Value::Null)
            }
            other => Err(format!("Unknown radar method: {other}")),
        },
        "git" => {
            if method != "invoke" {
                return Err(format!("Unknown git method: {method}"));
            }
            let repo_path = arg(&args, "repoPath");
            let command = arg(&args, "command");
            let command_args = args.get("args").cloned().unwrap_or(Value::Null);
            state.git.invoke(repo_path, command, &command_args)
        }
        "providers" | "ai" | "agents" | "team" | "updater" => {
            handle_service_domain(state, domain, method, &args)
        }
        "i18n" => {
            if method != "invoke" {
                return Err(format!("Unknown i18n method: {method}"));
            }
            let action = arg(&args, "action");
            let action_args = args.get("args").cloned().unwrap_or(Value::Null);
            match action {
                "list" => Ok(Value::Array(crate::services::locales::list_locales(
                    &state.data_dir,
                ))),
                "save" => Ok(Value::Array(crate::services::locales::save_locale(
                    &state.data_dir,
                    &action_args,
                )?)),
                "remove" => Ok(Value::Array(crate::services::locales::remove_locale(
                    &state.data_dir,
                    arg(&action_args, "code"),
                )?)),
                "import" => crate::services::locales::import_locale(&state.data_dir),
                "export" => crate::services::locales::export_locale(&action_args),
                other => Err(format!("Unknown i18n action: {other}")),
            }
        }
        other => Err(format!("Unknown API domain: {other}")),
    }
}

/// Placeholder dispatch for services that are ported in dedicated modules.
fn handle_service_domain(
    state: &AppState,
    domain: &str,
    method: &str,
    args: &Value,
) -> Result<Value, String> {
    let action = arg(args, "action");
    let action_args = args.get("args").cloned().unwrap_or(Value::Null);
    if method != "invoke" {
        return Err(format!("Unknown {domain} method: {method}"));
    }
    match (domain, action) {
        ("providers", _) => state.providers.invoke(action, &action_args),
        ("ai", _) => state.ai.invoke(action, &action_args),
        ("agents", _) => state.agents.invoke(action, &action_args),
        ("team", _) => state.team.invoke(action, &action_args),
        ("updater", _) => state.updater.invoke(action, &action_args),
        _ => {
            let _ = (state, action, action_args);
            Err(format!("Service not available yet: {domain}.{action}"))
        }
    }
}
