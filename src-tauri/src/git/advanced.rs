use super::branching::{resolve_commit, validate_branch_name};
use super::repository::{resolve_repo_path, validate_repo};
use super::runner::{GitError, GitRunner, RunOptions};
use crate::diffparse::{build_added_file_diff, build_patch_for_hunks};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

fn read_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}

fn editor_env() -> RunOptions {
    RunOptions::env("GIT_EDITOR", "true")
}

// ---------- Bisect ----------

pub fn parse_bisect_log(log_text: &str) -> Vec<String> {
    log_text
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.starts_with('#'))
        .map(|l| l.trim_end_matches('\r').to_string())
        .collect()
}

pub fn get_bisect_state(runner: &GitRunner, repo_path: &str) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let log_path = Path::new(&v.git_dir).join("BISECT_LOG");
    if !log_path.exists() {
        return Ok(json!({ "active": false, "log": [] }));
    }
    let log = parse_bisect_log(&fs::read_to_string(&log_path).unwrap_or_default());
    let current = runner
        .text(&v.path, &["rev-parse", "HEAD"], &read_env())
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let mut obj = json!({ "active": true, "log": log });
    if let Some(c) = current {
        obj["current"] = json!(c);
    }
    Ok(obj)
}

pub fn bisect_action(
    runner: &GitRunner,
    repo_path: &str,
    action: &str,
    rev: Option<&str>,
) -> Result<(String, Value), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut args: Vec<String> = vec!["bisect".into(), action.to_string()];
    let rev_sha = if let Some(r) = rev.filter(|s| !s.is_empty()) {
        if action != "reset" && action != "skip" {
            Some(resolve_commit(runner, &v, r)?)
        } else {
            None
        }
    } else {
        None
    };
    if let Some(s) = rev_sha {
        args.push(s);
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(120_000);
    let res = runner.run(&v.path, &refs, &ropts)?;
    let output = format!("{}{}", res.stdout, res.stderr).trim().to_string();
    let state = get_bisect_state(runner, &v.path)?;
    Ok((output, state))
}

// ---------- Notes ----------

pub fn add_note(
    runner: &GitRunner,
    repo_path: &str,
    sha: &str,
    message: &str,
    overwrite: bool,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit(runner, &v, sha)?;
    if message.trim().is_empty() {
        return Err(GitError::new("Note message is required"));
    }
    let mut args: Vec<&str> = vec!["notes", "add"];
    if overwrite {
        args.push("-f");
    }
    args.push("-m");
    args.push(message);
    args.push(&resolved);
    runner.run(&v.path, &args, &editor_env())?;
    Ok(resolved)
}

pub fn get_note(runner: &GitRunner, repo_path: &str, sha: &str) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit(runner, &v, sha)?;
    Ok(runner
        .run(&v.path, &["notes", "show", &resolved], &read_env())
        .map(|r| r.stdout.trim_end().to_string())
        .unwrap_or_default())
}

pub fn remove_note(runner: &GitRunner, repo_path: &str, sha: &str) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit(runner, &v, sha)?;
    runner.run(
        &v.path,
        &["notes", "remove", &resolved],
        &RunOptions::default(),
    )?;
    Ok(())
}

// ---------- Worktrees ----------

pub fn add_worktree(runner: &GitRunner, repo_path: &str, opts: &Value) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let path_in = opts["path"].as_str().unwrap_or("").trim().to_string();
    if path_in.is_empty() {
        return Err(GitError::new("Worktree path is required"));
    }
    let parent = Path::new(&v.path)
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| Path::new(&v.path).to_path_buf());
    let target_path = if Path::new(&path_in).is_absolute() {
        super::repository::normalize_path(&path_in)
    } else {
        super::repository::normalize_path(&parent.join(&path_in).to_string_lossy())
    };
    let mut args: Vec<String> = vec!["worktree".into(), "add".into()];
    let new_branch = opts["newBranch"].as_str().filter(|s| !s.is_empty());
    if let Some(nb) = new_branch {
        validate_branch_name(runner, nb)?;
        args.push("-b".into());
        args.push(nb.trim().to_string());
    } else if opts["detach"].as_bool() == Some(true) {
        args.push("--detach".into());
    }
    args.push(target_path.clone());
    if let Some(nb) = new_branch {
        let _ = nb;
        if let Some(sp) = opts["startPoint"].as_str().filter(|s| !s.is_empty()) {
            args.push(resolve_commit(runner, &v, sp)?);
        }
    } else if opts["detach"].as_bool() == Some(true) {
        let sp = opts["startPoint"]
            .as_str()
            .filter(|s| !s.is_empty())
            .unwrap_or("HEAD");
        args.push(resolve_commit(runner, &v, sp)?);
    } else if let Some(branch) = opts["branch"].as_str().filter(|s| !s.is_empty()) {
        let refname = format!("refs/heads/{branch}");
        if runner
            .run(
                &v.path,
                &["show-ref", "--verify", "--quiet", &refname],
                &read_env(),
            )
            .is_err()
        {
            return Err(GitError::new(format!("Local branch not found: {branch}")));
        }
        args.push(branch.to_string());
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(180_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &refs, &ropts)?;
    let out = format!("{}{}", res.stdout, res.stderr).trim().to_string();
    Ok(if out.is_empty() { target_path } else { out })
}

pub fn remove_worktree(
    runner: &GitRunner,
    repo_path: &str,
    worktree_path: &str,
    force: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    // Relative worktree paths are resolved against the repository root (never the process cwd).
    let abs = super::repository::normalize_path(&super::repository::resolve_against(
        &v.path,
        worktree_path,
    ));
    if abs.to_lowercase() == v.path.to_lowercase() {
        return Err(GitError::new("Cannot remove the main worktree"));
    }
    let mut args: Vec<&str> = vec!["worktree", "remove"];
    if force {
        args.push("--force");
    }
    args.push(&abs);
    let ropts = RunOptions {
        timeout_ms: Some(120_000),
        ..Default::default()
    };
    runner.run(&v.path, &args, &ropts)?;
    let _ = runner.run(&v.path, &["worktree", "prune"], &RunOptions::default());
    Ok(())
}

pub fn prune_worktrees(runner: &GitRunner, repo_path: &str) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let res = runner.run(
        &v.path,
        &["worktree", "prune", "-v"],
        &RunOptions::default(),
    )?;
    Ok(format!("{}{}", res.stdout, res.stderr).trim().to_string())
}

pub fn lock_worktree(
    runner: &GitRunner,
    repo_path: &str,
    worktree_path: &str,
    lock: bool,
    reason: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let abs = super::repository::normalize_path(&super::repository::resolve_against(
        &v.path,
        worktree_path,
    ));
    if lock {
        let mut args: Vec<&str> = vec!["worktree", "lock"];
        if let Some(r) = reason.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            args.push("--reason");
            args.push(r);
        }
        args.push(&abs);
        runner.run(&v.path, &args, &RunOptions::default())?;
    } else {
        runner.run(
            &v.path,
            &["worktree", "unlock", &abs],
            &RunOptions::default(),
        )?;
    }
    Ok(())
}

// ---------- Submodules ----------

pub fn submodule_action(
    runner: &GitRunner,
    repo_path: &str,
    opts: &Value,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let action = opts["action"].as_str().unwrap_or("");
    let recursive = opts["recursive"].as_bool() == Some(true);
    let path = opts["path"].as_str().filter(|s| !s.is_empty());
    let mut args: Vec<String>;
    if action == "add" {
        let url = opts["url"].as_str().unwrap_or("").trim().to_string();
        if url.is_empty() || url.starts_with('-') {
            return Err(GitError::new("Submodule URL is required"));
        }
        let subpath = opts["path"].as_str().unwrap_or("").trim().to_string();
        if subpath.is_empty()
            || Path::new(&subpath).is_absolute()
            || subpath.replace('\\', "/").split('/').any(|p| p == "..")
        {
            return Err(GitError::new("Submodule path must be repository-relative"));
        }
        args = vec!["submodule".into(), "add".into()];
        if let Some(b) = opts["branch"].as_str().filter(|s| !s.is_empty()) {
            validate_branch_name(runner, b)?;
            args.push("-b".into());
            args.push(b.trim().to_string());
        }
        args.push("--".into());
        args.push(url.clone());
        args.push(subpath);
        if Path::new(&url).exists() {
            args.insert(0, "-c".into());
            args.insert(1, "protocol.file.allow=always".into());
        }
    } else if action == "init" || action == "update" {
        args = vec!["submodule".into(), "update".into(), "--init".into()];
        if recursive {
            args.push("--recursive".into());
        }
        if let Some(p) = path {
            args.push("--".into());
            args.push(p.to_string());
        }
    } else if action == "sync" {
        args = vec!["submodule".into(), "sync".into()];
        if recursive {
            args.push("--recursive".into());
        }
        if let Some(p) = path {
            args.push("--".into());
            args.push(p.to_string());
        }
    } else {
        let Some(p) = path else {
            return Err(GitError::new("Select a submodule to deinitialize"));
        };
        args = vec![
            "submodule".into(),
            "deinit".into(),
            "-f".into(),
            "--".into(),
            p.to_string(),
        ];
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = RunOptions {
        timeout_ms: Some(600_000),
        ..Default::default()
    };
    ropts.env.push(("GIT_TERMINAL_PROMPT".into(), "0".into()));
    let res = runner.run(&v.path, &refs, &ropts)?;
    Ok(format!("{}{}", res.stdout, res.stderr).trim().to_string())
}

// ---------- LFS ----------

pub fn lfs_action(
    runner: &GitRunner,
    repo_path: &str,
    opts: &Value,
) -> Result<(String, Option<Vec<Value>>), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let action = opts["action"].as_str().unwrap_or("");
    if action == "list" {
        let ropts = RunOptions {
            timeout_ms: Some(60_000),
            ..Default::default()
        };
        let res = runner
            .run(&v.path, &["lfs", "ls-files", "--long"], &ropts)
            .map_err(|e| GitError::new(format!("Git LFS is not available: {}", e.message)))?;
        let mut files: Vec<Value> = Vec::new();
        for raw in res.stdout.lines() {
            let line = raw.trim_end_matches('\r');
            if line.is_empty() {
                continue;
            }
            // <oid> <*|-> <path>
            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 3
                && parts[0].len() == 64
                && parts[0].chars().all(|c| c.is_ascii_hexdigit())
            {
                let status = if parts[1] == "*" {
                    "downloaded"
                } else {
                    "pointer"
                };
                let idx = line
                    .find(parts[1])
                    .map(|i| i + parts[1].len())
                    .unwrap_or(line.len());
                let mut p = line[idx..].trim_start().to_string();
                if let Some(rest) = p.strip_prefix("* ") {
                    p = rest.to_string();
                }
                files.push(json!({ "oid": parts[0], "path": p, "status": status }));
            } else {
                files.push(json!({ "path": line.trim(), "oid": "", "status": "unknown" }));
            }
        }
        return Ok((res.stdout, Some(files)));
    }
    let patterns: Vec<String> = opts["patterns"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                .filter(|s| !s.is_empty())
                .collect()
        })
        .unwrap_or_default();
    if (action == "track" || action == "untrack") && patterns.is_empty() {
        return Err(GitError::new("Enter at least one pattern, e.g. *.psd"));
    }
    let mut args: Vec<String> = vec!["lfs".into()];
    match action {
        "install" => {
            args.push("install".into());
            args.push("--local".into());
        }
        "track" => {
            args.push("track".into());
            args.push("--".into());
            args.extend(patterns.clone());
        }
        "untrack" => {
            args.push("untrack".into());
            args.push("--".into());
            args.extend(patterns.clone());
        }
        "pull" => {
            args.push("pull".into());
        }
        "fetch" => {
            args.push("fetch".into());
        }
        _ => {}
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = RunOptions {
        timeout_ms: Some(600_000),
        ..Default::default()
    };
    ropts.env.push(("GIT_TERMINAL_PROMPT".into(), "0".into()));
    let res = runner.run(&v.path, &refs, &ropts)?;
    Ok((
        format!("{}{}", res.stdout, res.stderr).trim().to_string(),
        None,
    ))
}

// ---------- Hooks ----------

const STANDARD_HOOKS: &[&str] = &[
    "applypatch-msg",
    "pre-applypatch",
    "post-applypatch",
    "pre-commit",
    "pre-merge-commit",
    "prepare-commit-msg",
    "commit-msg",
    "post-commit",
    "pre-rebase",
    "post-checkout",
    "post-merge",
    "pre-push",
    "pre-receive",
    "update",
    "proc-receive",
    "post-receive",
    "post-update",
    "reference-transaction",
    "push-to-checkout",
    "pre-auto-gc",
    "post-rewrite",
    "sendemail-validate",
    "fsmonitor-watchman",
    "post-index-change",
];

fn hooks_dir(runner: &GitRunner, v: &super::repository::ValidatedRepo) -> String {
    if let Ok(custom) = runner.text(&v.path, &["config", "--get", "core.hooksPath"], &read_env()) {
        let c = custom.trim();
        if !c.is_empty() {
            return if Path::new(c).is_absolute() {
                c.to_string()
            } else {
                super::repository::resolve_against(&v.path, c)
            };
        }
    }
    Path::new(&v.common_dir)
        .join("hooks")
        .to_string_lossy()
        .to_string()
}

fn list_hooks_in(dir: &str) -> Vec<Value> {
    let mut out = Vec::new();
    for name in STANDARD_HOOKS {
        let active = PathBuf::from(dir).join(name);
        let sample = PathBuf::from(dir).join(format!("{name}.sample"));
        if active.exists() {
            out.push(json!({ "name": name, "path": active.to_string_lossy(), "enabled": true, "custom": true, "source": "active" }));
        } else if sample.exists() {
            out.push(json!({ "name": name, "path": sample.to_string_lossy(), "enabled": false, "custom": false, "source": "sample" }));
        }
    }
    out
}

pub fn get_hooks(runner: &GitRunner, repo_path: &str) -> Result<Vec<Value>, GitError> {
    let v = validate_repo(runner, repo_path)?;
    Ok(list_hooks_in(&hooks_dir(runner, &v)))
}

pub fn create_hook(
    runner: &GitRunner,
    repo_path: &str,
    opts: &Value,
) -> Result<Vec<Value>, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let name = opts["name"].as_str().unwrap_or("").trim();
    if !STANDARD_HOOKS.contains(&name) {
        return Err(GitError::new(format!("Unknown Git hook name: {name}")));
    }
    let dir = hooks_dir(runner, &v);
    let hook_path = Path::new(&dir).join(name);
    let overwrite = opts["overwrite"].as_bool().unwrap_or(false);
    if hook_path.exists() && !overwrite {
        return Err(GitError::new(format!(
            "Hook already exists: {}",
            hook_path.to_string_lossy()
        )));
    }
    let raw = opts["content"].as_str().unwrap_or("");
    let content = if raw.starts_with("#!") {
        raw.to_string()
    } else {
        format!("#!/bin/sh\n{raw}")
    };
    let content = if content.ends_with('\n') {
        content
    } else {
        format!("{content}\n")
    };
    if let Some(parent) = hook_path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(&hook_path, content.as_bytes())
        .map_err(|e| GitError::new(format!("Could not write hook: {e}")))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&hook_path, fs::Permissions::from_mode(0o755));
    }
    Ok(list_hooks_in(&dir))
}

// ---------- Config ----------

pub fn get_config(
    runner: &GitRunner,
    repo_path: Option<&str>,
    scope: &str,
    key_prefix: Option<&str>,
) -> Result<Vec<Value>, GitError> {
    let cwd = if scope == "local" {
        let v = validate_repo(runner, repo_path.unwrap_or(""))?;
        v.path
    } else {
        std::env::current_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| ".".into())
    };
    let mut opts = read_env();
    opts.allow_exit_codes = vec![0, 1];
    let res = runner.run(
        &cwd,
        &[
            "config",
            if scope == "global" {
                "--global"
            } else {
                "--local"
            },
            "--get-regexp",
            ".*",
        ],
        &opts,
    )?;
    let mut out = Vec::new();
    for line in res.stdout.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let idx = line.find(' ');
        let key = idx.map(|i| &line[..i]).unwrap_or(line);
        let value = idx.map(|i| &line[i + 1..]).unwrap_or("");
        if let Some(p) = key_prefix {
            if !key.to_lowercase().starts_with(&p.to_lowercase()) {
                continue;
            }
        }
        out.push(json!({ "key": key, "value": value, "scope": scope }));
    }
    Ok(out)
}

fn valid_config_key(key: &str) -> bool {
    // section(.subsection)+. Git permits only letters, digits and hyphens in
    // the section and variable name (the final component); a subsection may
    // additionally contain underscores.
    let parts: Vec<&str> = key.split('.').collect();
    if parts.len() < 2 || parts.iter().any(|p| p.is_empty()) {
        return false;
    }
    let simple = |part: &str| part.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    let first = parts[0];
    let last = parts[parts.len() - 1];
    first
        .chars()
        .next()
        .map(|c| c.is_ascii_alphabetic())
        .unwrap_or(false)
        && simple(first)
        && simple(last)
        && parts[1..parts.len() - 1].iter().all(|part| {
            part.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        })
}

fn config_cwd(
    runner: &GitRunner,
    repo_path: Option<&str>,
    scope: &str,
) -> Result<String, GitError> {
    if scope == "local" {
        Ok(validate_repo(runner, repo_path.unwrap_or(""))?.path)
    } else {
        Ok(std::env::current_dir()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| ".".into()))
    }
}

pub fn set_config(
    runner: &GitRunner,
    repo_path: Option<&str>,
    scope: &str,
    key: &str,
    value: &str,
) -> Result<(), GitError> {
    if !valid_config_key(key) {
        return Err(GitError::new(format!("Invalid Git config key: {key}")));
    }
    if value.contains('\0') {
        return Err(GitError::new("Config value cannot contain NUL"));
    }
    let cwd = config_cwd(runner, repo_path, scope)?;
    runner.run(
        &cwd,
        &[
            "config",
            if scope == "global" {
                "--global"
            } else {
                "--local"
            },
            key,
            value,
        ],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn unset_config(
    runner: &GitRunner,
    repo_path: Option<&str>,
    scope: &str,
    key: &str,
) -> Result<(), GitError> {
    if !valid_config_key(key) {
        return Err(GitError::new(format!("Invalid Git config key: {key}")));
    }
    let cwd = config_cwd(runner, repo_path, scope)?;
    let mut opts = read_env();
    // Removing an already-absent key is a harmless no-op.
    opts.allow_exit_codes = vec![0, 1, 5];
    runner.run(
        &cwd,
        &[
            "config",
            if scope == "global" {
                "--global"
            } else {
                "--local"
            },
            "--unset-all",
            key,
        ],
        &opts,
    )?;
    Ok(())
}

// ---------- Patches ----------

pub fn create_patch(
    runner: &GitRunner,
    repo_path: &str,
    target: &str,
    output_path: &str,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut patch;
    let resolved = resolve_commit(runner, &v, target).ok();
    if let Some(sha) = resolved {
        patch = runner
            .run(
                &v.path,
                &["format-patch", "-1", "--stdout", &sha],
                &read_env(),
            )?
            .stdout;
    } else {
        patch = runner
            .run(
                &v.path,
                &["diff", "--no-color", "--no-ext-diff", "-M", "--", target],
                &read_env(),
            )?
            .stdout;
        if patch.trim().is_empty() {
            let abs = Path::new(&v.path).join(target);
            if abs.exists() {
                let content = fs::read_to_string(&abs).unwrap_or_default();
                let fd = build_added_file_diff(target, &content);
                let selections: Vec<(usize, Option<Vec<usize>>)> =
                    fd.hunks.iter().map(|h| (h.index, None)).collect();
                patch = build_patch_for_hunks(&fd, &selections, false);
            }
        }
    }
    if patch.trim().is_empty() {
        return Err(GitError::new("Nothing to export as a patch"));
    }
    if let Some(parent) = Path::new(output_path).parent() {
        let _ = fs::create_dir_all(parent);
    }
    fs::write(output_path, patch.as_bytes())
        .map_err(|e| GitError::new(format!("Could not write patch: {e}")))?;
    Ok(output_path.to_string())
}

pub fn get_repo_info(runner: &GitRunner, repo_path: &str) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let read = || RunOptions::env("GIT_OPTIONAL_LOCKS", "0");
    let git_version = runner
        .run(".", &["--version"], &RunOptions::default())
        .map(|r| r.stdout.trim().to_string())
        .unwrap_or_default();
    let head_ref = runner
        .run(&v.path, &["symbolic-ref", "-q", "HEAD"], &read())
        .map(|r| r.stdout.trim().to_string())
        .unwrap_or_default();
    let head_sha = runner
        .run(&v.path, &["rev-parse", "--verify", "HEAD"], &read())
        .map(|r| r.stdout.trim().to_string())
        .unwrap_or_default();
    let object_format = runner
        .run(&v.path, &["rev-parse", "--show-object-format"], &read())
        .ok()
        .map(|r| r.stdout.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "sha1".into());
    let shallow = runner
        .run(&v.path, &["rev-parse", "--is-shallow-repository"], &read())
        .map(|r| r.stdout.trim() == "true")
        .unwrap_or(false);
    let remotes: Vec<Value> = runner
        .text(&v.path, &["remote", "-v"], &read())
        .unwrap_or_default()
        .lines()
        .filter_map(|l| {
            let mut parts = l.split_whitespace();
            let name = parts.next()?;
            let url = parts.next()?;
            let dir = parts.next().unwrap_or("");
            Some(json!({ "name": name, "url": url, "direction": dir }))
        })
        .collect();
    let worktrees = runner
        .run(&v.path, &["worktree", "list", "--porcelain"], &read())
        .map(|r| {
            r.stdout
                .lines()
                .filter(|l| l.starts_with("worktree "))
                .count()
        })
        .unwrap_or(1);
    Ok(json!({
        "path": v.path,
        "gitDir": v.git_dir,
        "commonDir": v.common_dir,
        "bare": v.bare,
        "shallow": shallow,
        "isWorktree": v.git_dir != v.common_dir,
        "gitVersion": git_version,
        "objectFormat": object_format,
        "headRef": head_ref,
        "headSha": head_sha,
        "remotes": remotes,
        "worktreeCount": worktrees,
        "config": {
            "userName": config_value(runner, &v.path, "user.name"),
            "userEmail": config_value(runner, &v.path, "user.email"),
            "hooksPath": config_value(runner, &v.path, "core.hookspath"),
        }
    }))
}

fn config_value(runner: &GitRunner, repo: &str, key: &str) -> Value {
    let opts = RunOptions::env("GIT_OPTIONAL_LOCKS", "0");
    runner
        .run(repo, &["config", "--get", key], &opts)
        .ok()
        .map(|r| r.stdout.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(|s| json!(s))
        .unwrap_or(Value::Null)
}

pub fn run_maintenance(
    runner: &GitRunner,
    repo_path: &str,
    action: &str,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let ropts = RunOptions {
        timeout_ms: Some(300_000),
        ..Default::default()
    };
    let res = match action {
        // The manual "Run git gc" command performs a real full garbage
        // collection. Background maintenance still uses `git gc --auto`.
        "gc" => runner.run(&v.path, &["gc", "--quiet"], &ropts)?,
        "fsck" => runner.run(&v.path, &["fsck", "--no-progress", "--no-dangling"], &ropts)?,
        other => {
            return Err(GitError::new(format!(
                "Unknown maintenance action: {other}"
            )))
        }
    };
    let out = format!("{}{}", res.stdout, res.stderr).trim().to_string();
    Ok(if out.is_empty() {
        "Completed without warnings.".to_string()
    } else {
        out
    })
}

// ---------- Interactive Git commands ----------

pub fn get_status(runner: &GitRunner, repo_path: &str) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let res = runner.run(&v.path, &["status", "--short", "--branch"], &read_env())?;
    let porcelain = runner.run(&v.path, &["status", "--porcelain"], &read_env())?;
    let output = format!("{}{}", res.stdout, res.stderr)
        .trim_end()
        .to_string();
    Ok(json!({
        "output": output,
        "clean": porcelain.stdout.trim().is_empty()
    }))
}

pub fn restore_paths(runner: &GitRunner, repo_path: &str, opts: &Value) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let paths: Vec<String> = opts["paths"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|p| p.as_str())
                .map(|p| p.trim().to_string())
                .filter(|p| !p.is_empty())
                .collect()
        })
        .unwrap_or_default();
    if paths.is_empty() {
        return Err(GitError::new("Select at least one tracked file to restore"));
    }
    for p in &paths {
        if Path::new(p).is_absolute() || p.starts_with('-') {
            return Err(GitError::new(format!(
                "Invalid repository-relative path: {p}"
            )));
        }
        resolve_repo_path(&v.path, p).map_err(GitError::new)?;
    }
    let mode = opts["mode"].as_str().unwrap_or("worktree");
    let mut args: Vec<String> = vec!["restore".into()];
    match mode {
        "worktree" => args.push("--worktree".into()),
        "staged" => args.push("--staged".into()),
        "both" => {
            args.push("--staged".into());
            args.push("--worktree".into());
        }
        other => {
            return Err(GitError::new(format!(
                "Unknown restore mode: {other}. Use worktree, staged or both."
            )))
        }
    }
    if let Some(source) = opts["source"]
        .as_str()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        let resolved = resolve_commit(runner, &v, source)?;
        args.push("--source".into());
        args.push(resolved);
    }
    args.push("--".into());
    args.extend(paths);
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(180_000),
        ..Default::default()
    };
    runner.run(&v.path, &refs, &ropts)?;
    Ok(())
}

const SHOW_OUTPUT_LIMIT: usize = 400_000;

pub fn get_show(runner: &GitRunner, repo_path: &str, target: &str) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit(runner, &v, target)?;
    let ropts = RunOptions {
        timeout_ms: Some(120_000),
        ..Default::default()
    };
    let res = runner.run(
        &v.path,
        &[
            "show",
            "--no-color",
            "--no-ext-diff",
            "--stat",
            "--summary",
            "--patch",
            "--format=fuller",
            &resolved,
        ],
        &ropts,
    )?;
    let full = format!("{}{}", res.stdout, res.stderr)
        .trim_end()
        .to_string();
    let truncated = full.chars().count() > SHOW_OUTPUT_LIMIT;
    let output: String = if truncated {
        full.chars().take(SHOW_OUTPUT_LIMIT).collect()
    } else {
        full
    };
    Ok(json!({
        "ref": target,
        "sha": resolved,
        "output": output,
        "truncated": truncated
    }))
}

pub fn get_shortlog(runner: &GitRunner, repo_path: &str, opts: &Value) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut args: Vec<String> = vec!["shortlog".into(), "-s".into(), "-n".into(), "-e".into()];
    if opts["all"].as_bool() == Some(true) {
        args.push("--all".into());
    } else {
        let target = opts["target"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("HEAD");
        args.push(resolve_commit(runner, &v, target)?);
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(120_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &refs, &ropts)?;
    let output = format!("{}{}", res.stdout, res.stderr)
        .trim_end()
        .to_string();
    let mut entries = Vec::new();
    for line in res.stdout.lines() {
        let mut parts = line.trim().splitn(2, |c: char| c.is_whitespace());
        let count = parts
            .next()
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or(0);
        if count == 0 {
            continue;
        }
        let who = parts.next().unwrap_or("").trim();
        if who.is_empty() {
            continue;
        }
        let (author, email) = match (who.rfind('<'), who.ends_with('>')) {
            (Some(idx), true) if idx > 0 => (
                who[..idx].trim().to_string(),
                who[idx + 1..who.len() - 1].to_string(),
            ),
            _ => (who.to_string(), String::new()),
        };
        entries.push(json!({ "author": author, "email": email, "count": count }));
    }
    Ok(json!({ "entries": entries, "output": output }))
}

pub fn get_cherry(runner: &GitRunner, repo_path: &str, opts: &Value) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let upstream_in = opts["upstream"]
        .as_str()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| GitError::new("Choose an upstream branch for git cherry"))?;
    let head_in = opts["head"]
        .as_str()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("HEAD");
    let upstream = resolve_commit(runner, &v, upstream_in)?;
    let head = resolve_commit(runner, &v, head_in)?;
    let ropts = RunOptions {
        timeout_ms: Some(120_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &["cherry", "-v", &upstream, &head], &ropts)?;
    let output = format!("{}{}", res.stdout, res.stderr)
        .trim_end()
        .to_string();
    let mut entries = Vec::new();
    for line in res.stdout.lines() {
        let trimmed = line.trim();
        let mut chars = trimmed.chars();
        let sign = chars.next().unwrap_or(' ');
        if sign != '+' && sign != '-' {
            continue;
        }
        let rest = chars.as_str().trim_start();
        let Some((sha, subject)) = rest.split_once(char::is_whitespace) else {
            continue;
        };
        entries.push(json!({
            "sha": sha,
            "subject": subject.trim(),
            "sign": sign.to_string()
        }));
    }
    Ok(json!({
        "upstream": upstream_in,
        "head": head_in,
        "entries": entries,
        "output": output
    }))
}

pub fn get_release_notes(
    runner: &GitRunner,
    repo_path: &str,
    target_ref: &str,
) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let requested = target_ref.trim();
    let target_in = if requested.is_empty() {
        "HEAD"
    } else {
        requested
    };
    let target = resolve_commit(runner, &v, target_in)?;
    let parent = format!("{target}^");
    let previous_tag = runner
        .run(
            &v.path,
            &["describe", "--tags", "--abbrev=0", &parent],
            &read_env(),
        )
        .ok()
        .map(|r| r.stdout.trim().to_string())
        .filter(|s| !s.is_empty());
    let range = match &previous_tag {
        Some(tag) => format!("{tag}..{target}"),
        None => target.clone(),
    };
    let ropts = RunOptions {
        timeout_ms: Some(120_000),
        ..Default::default()
    };
    let res = runner.run(
        &v.path,
        &[
            "log",
            "--no-merges",
            "--reverse",
            "--pretty=format:- %s (%h, %an)",
            &range,
        ],
        &ropts,
    )?;
    let notes = res.stdout.trim_end().to_string();
    let mut out = json!({
        "target": target,
        "targetRef": target_in,
        "notes": notes
    });
    if let Some(tag) = previous_tag {
        out["previousTag"] = json!(tag);
    }
    Ok(out)
}

pub fn apply_patch(
    runner: &GitRunner,
    repo_path: &str,
    file_path: &str,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    if !Path::new(file_path).exists() {
        return Err(GitError::new(format!("Patch file not found: {file_path}")));
    }
    let mut patch = fs::read_to_string(file_path)
        .map_err(|e| GitError::new(format!("Could not read patch: {e}")))?
        .replace("\r\n", "\n");
    if let Some(sig_idx) = patch.rfind("\n-- \n") {
        patch = format!("{}\n", &patch[..sig_idx]);
    }
    if !patch.starts_with("diff --git ") {
        if let Some(diff_idx) = patch.find("\ndiff --git ") {
            patch = patch[diff_idx + 1..].to_string();
        }
    }
    if patch.trim().is_empty() {
        return Err(GitError::new("Patch file is empty or has no diff."));
    }
    let ropts = RunOptions {
        input: Some(patch),
        timeout_ms: Some(60_000),
        ..Default::default()
    };
    let res = runner.run(
        &v.path,
        &["apply", "--whitespace=nowarn", "--recount", "-"],
        &ropts,
    )?;
    Ok(format!("{}{}", res.stdout, res.stderr).trim().to_string())
}
