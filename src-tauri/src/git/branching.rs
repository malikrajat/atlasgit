use super::repository::{get_repo_snapshot, validate_repo, ValidatedRepo};
use super::runner::{GitError, GitRunner, RunOptions};
use serde_json::Value;

fn read_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}

fn editor_env() -> RunOptions {
    RunOptions::env("GIT_EDITOR", "true")
}

fn cwd() -> String {
    std::env::current_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| ".".into())
}

pub fn validate_branch_name(runner: &GitRunner, name: &str) -> Result<(), GitError> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(GitError::new("Branch name is required"));
    }
    if trimmed.starts_with('-') {
        return Err(GitError::new("Branch name cannot start with \"-\""));
    }
    runner
        .run(
            &cwd(),
            &["check-ref-format", "--branch", trimmed],
            &RunOptions::default(),
        )
        .map_err(|e| GitError::new(format!("Invalid branch name: {}", e.message)))?;
    Ok(())
}

pub fn validate_tag_name(runner: &GitRunner, name: &str) -> Result<(), GitError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') {
        return Err(GitError::new("Invalid tag name"));
    }
    runner
        .run(
            &cwd(),
            &["check-ref-format", &format!("refs/tags/{trimmed}")],
            &RunOptions::default(),
        )
        .map_err(|_| GitError::new(format!("Invalid tag name: {trimmed}")))?;
    Ok(())
}

pub fn resolve_commit(
    runner: &GitRunner,
    v: &ValidatedRepo,
    rev: &str,
) -> Result<String, GitError> {
    super::repository::resolve_commit_sha(runner, v, rev)
}

pub fn local_branch_exists(runner: &GitRunner, v: &ValidatedRepo, name: &str) -> bool {
    if name.is_empty() || name.starts_with('-') {
        return false;
    }
    let refname = format!("refs/heads/{name}");
    runner
        .run(
            &v.path,
            &["show-ref", "--verify", "--quiet", &refname],
            &read_env(),
        )
        .is_ok()
}

pub(crate) fn remote_exists(runner: &GitRunner, v: &ValidatedRepo, name: &str) -> bool {
    runner
        .text(&v.path, &["remote"], &read_env())
        .map(|out| out.lines().any(|l| l.trim() == name))
        .unwrap_or(false)
}

fn validate_remote_name(name: &str) -> Result<(), GitError> {
    if name.trim().is_empty() || name.chars().any(|c| c.is_whitespace()) || name.starts_with('-') {
        return Err(GitError::new(format!("Invalid remote name: {name}")));
    }
    Ok(())
}

pub fn create_branch(
    runner: &GitRunner,
    repo_path: &str,
    name: &str,
    start_point: Option<&str>,
    checkout: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let name = name.trim();
    validate_branch_name(runner, name)?;
    let start = match start_point.filter(|s| !s.is_empty()) {
        Some(sp) => Some(resolve_commit(runner, &v, sp)?),
        None => None,
    };
    if checkout {
        let mut args: Vec<&str> = vec!["switch", "-c", name];
        if let Some(s) = &start {
            args.push(s);
        }
        runner.run(&v.path, &args, &RunOptions::default())?;
    } else {
        let mut args: Vec<&str> = vec!["branch", "--", name];
        if let Some(s) = &start {
            args.push(s);
        }
        runner.run(&v.path, &args, &RunOptions::default())?;
    }
    Ok(())
}

pub fn delete_branch(
    runner: &GitRunner,
    repo_path: &str,
    name: &str,
    force: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let status = get_repo_snapshot(runner, &v.path, Some(&v))?;
    if status["head"]["type"].as_str() == Some("branch")
        && status["head"]["branch"].as_str() == Some(name)
    {
        return Err(GitError::new(
            "Cannot delete the currently checked-out branch. Check out another branch first.",
        ));
    }
    if !local_branch_exists(runner, &v, name) {
        return Err(GitError::new(format!("Local branch not found: {name}")));
    }
    runner.run(
        &v.path,
        &["branch", if force { "-D" } else { "-d" }, "--", name],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn rename_branch(
    runner: &GitRunner,
    repo_path: &str,
    old_name: &str,
    new_name: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_branch_name(runner, new_name)?;
    if !local_branch_exists(runner, &v, old_name) {
        return Err(GitError::new(format!("Local branch not found: {old_name}")));
    }
    runner.run(
        &v.path,
        &["branch", "-m", "--", old_name, new_name.trim()],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn checkout(
    runner: &GitRunner,
    repo_path: &str,
    target: &str,
    create_from_remote: bool,
    force: bool,
) -> Result<(), GitError> {
    let _ = create_from_remote;
    let v = validate_repo(runner, repo_path)?;
    let t = target.trim();
    if t.is_empty() || t.starts_with('-') {
        return Err(GitError::new("Invalid checkout target"));
    }
    if local_branch_exists(runner, &v, t) {
        let mut args = vec!["switch"];
        if force {
            args.push("-f");
        }
        args.push(t);
        runner.run(&v.path, &args, &RunOptions::default())?;
        return Ok(());
    }
    let remote_ref = format!("refs/remotes/{t}");
    let is_remote_ref = runner
        .run(
            &v.path,
            &["show-ref", "--verify", "--quiet", &remote_ref],
            &read_env(),
        )
        .is_ok();
    if is_remote_ref {
        let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
        let mut remotes: Vec<String> = snap["remotes"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|r| r["name"].as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        remotes.sort_by_key(|s| std::cmp::Reverse(s.len()));
        let remote = remotes
            .into_iter()
            .find(|r| t.starts_with(&format!("{r}/")));
        let local_name = match &remote {
            Some(r) => t[r.len() + 1..].to_string(),
            None => t.split('/').skip(1).collect::<Vec<_>>().join("/"),
        };
        if local_name.is_empty() {
            return Err(GitError::new(format!(
                "Cannot derive local branch name from {t}"
            )));
        }
        if local_branch_exists(runner, &v, &local_name) {
            runner.run(&v.path, &["switch", &local_name], &RunOptions::default())?;
            return Ok(());
        }
        runner.run(
            &v.path,
            &["switch", "-c", &local_name, "--track", t],
            &RunOptions::default(),
        )?;
        return Ok(());
    }
    let sha = resolve_commit(runner, &v, t)?;
    let mut args: Vec<&str> = vec!["switch", "--detach"];
    if force {
        args.push("-f");
    }
    args.push(&sha);
    runner.run(&v.path, &args, &RunOptions::default())?;
    Ok(())
}

pub fn set_upstream(
    runner: &GitRunner,
    repo_path: &str,
    branch: &str,
    upstream: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if !local_branch_exists(runner, &v, branch) {
        return Err(GitError::new(format!("Local branch not found: {branch}")));
    }
    let Some(up) = upstream else {
        runner.run(
            &v.path,
            &["branch", "--unset-upstream", "--", branch],
            &RunOptions::default(),
        )?;
        return Ok(());
    };
    let up = up.trim();
    if up.is_empty() || up.starts_with('-') {
        return Err(GitError::new("Invalid upstream"));
    }
    runner.run(
        &v.path,
        &[
            "rev-parse",
            "--verify",
            "--quiet",
            &format!("{up}^{{commit}}"),
        ],
        &read_env(),
    )?;
    runner.run(
        &v.path,
        &["branch", &format!("--set-upstream-to={up}"), "--", branch],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn merge_branch(
    runner: &GitRunner,
    repo_path: &str,
    branch: &str,
    options: &Value,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let sha = resolve_commit(runner, &v, branch)?;
    let mut args: Vec<String> = vec!["merge".into(), "--no-edit".into()];
    if options["noFf"].as_bool() == Some(true) {
        args.push("--no-ff".into());
    }
    if options["ffOnly"].as_bool() == Some(true) {
        args.push("--ff-only".into());
    }
    if options["squash"].as_bool() == Some(true) {
        args.push("--squash".into());
    }
    if let Some(m) = options["message"].as_str().filter(|s| !s.is_empty()) {
        args.push("-m".into());
        args.push(m.to_string());
    }
    args.push(sha);
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(180_000),
        ..Default::default()
    };
    runner.run(&v.path, &refs, &ropts)?;
    Ok(())
}

pub fn rebase_branch(
    runner: &GitRunner,
    repo_path: &str,
    onto: &str,
    upstream: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let onto_sha = resolve_commit(runner, &v, onto)?;
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(300_000);
    if let Some(up) = upstream.filter(|s| !s.is_empty()) {
        let upstream_sha = resolve_commit(runner, &v, up)?;
        runner.run(
            &v.path,
            &["rebase", "--onto", &onto_sha, &upstream_sha],
            &ropts,
        )?;
    } else {
        runner.run(&v.path, &["rebase", &onto_sha], &ropts)?;
    }
    Ok(())
}

pub fn cherry_pick(
    runner: &GitRunner,
    repo_path: &str,
    shas: &[String],
    no_commit: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if shas.is_empty() {
        return Err(GitError::new("Select at least one commit to cherry-pick"));
    }
    let mut resolved: Vec<String> = Vec::new();
    for s in shas {
        resolved.push(resolve_commit(runner, &v, s)?);
    }
    let mut args: Vec<&str> = vec!["cherry-pick"];
    if no_commit {
        args.push("--no-commit");
    }
    for s in &resolved {
        args.push(s);
    }
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(180_000);
    runner.run(&v.path, &args, &ropts)?;
    Ok(())
}

pub fn revert_commit(
    runner: &GitRunner,
    repo_path: &str,
    sha: &str,
    mainline: Option<i64>,
    no_commit: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit(runner, &v, sha)?;
    let mut args: Vec<String> = vec!["revert".into(), "--no-edit".into()];
    if let Some(m) = mainline {
        args.push("-m".into());
        args.push(m.to_string());
    }
    if no_commit {
        args.push("--no-commit".into());
    }
    args.push(resolved);
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(180_000);
    runner.run(&v.path, &refs, &ropts)?;
    Ok(())
}

pub fn reset_to(
    runner: &GitRunner,
    repo_path: &str,
    target: &str,
    mode: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if !["soft", "mixed", "hard", "merge", "keep"].contains(&mode) {
        return Err(GitError::new(format!("Invalid reset mode: {mode}")));
    }
    let resolved = resolve_commit(runner, &v, target)?;
    let flag = format!("--{mode}");
    runner.run(
        &v.path,
        &["reset", &flag, &resolved],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn abort_operation(
    runner: &GitRunner,
    repo_path: &str,
    kind: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
    let k = match kind {
        Some(x) if !x.is_empty() => x.to_string(),
        _ => snap["operation"]["kind"].as_str().unwrap_or("").to_string(),
    };
    if k.is_empty() {
        return Err(GitError::new("No operation is in progress"));
    }
    let ropts = editor_env();
    match k.as_str() {
        "merge" => {
            runner.run(&v.path, &["merge", "--abort"], &ropts)?;
        }
        "rebase" => {
            runner.run(&v.path, &["rebase", "--abort"], &ropts)?;
        }
        "cherry-pick" => {
            runner.run(&v.path, &["cherry-pick", "--abort"], &ropts)?;
        }
        "revert" => {
            runner.run(&v.path, &["revert", "--abort"], &ropts)?;
        }
        "bisect" => {
            runner.run(&v.path, &["bisect", "reset"], &ropts)?;
        }
        _ => return Err(GitError::new(format!("Cannot abort operation: {k}"))),
    }
    Ok(())
}

pub fn continue_operation(
    runner: &GitRunner,
    repo_path: &str,
    kind: Option<&str>,
    message: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
    let k = match kind {
        Some(x) if !x.is_empty() => x.to_string(),
        _ => snap["operation"]["kind"].as_str().unwrap_or("").to_string(),
    };
    if k.is_empty() {
        return Err(GitError::new("No operation is in progress"));
    }
    if snap["operation"]["conflicts"]
        .as_array()
        .map(|a| !a.is_empty())
        .unwrap_or(false)
    {
        return Err(GitError::new(
            "Resolve and stage all conflicted files before continuing.",
        ));
    }
    let ropts = editor_env();
    match k.as_str() {
        "merge" => {
            if let Some(msg) = message.filter(|m| !m.is_empty()) {
                let mut opts = ropts.clone();
                opts.input = Some(if msg.ends_with('\n') {
                    msg.to_string()
                } else {
                    format!("{msg}\n")
                });
                runner.run(&v.path, &["commit", "-F", "-"], &opts)?;
            } else {
                runner.run(&v.path, &["commit", "--no-edit"], &ropts)?;
            }
        }
        "rebase" => {
            let mut opts = ropts.clone();
            opts.timeout_ms = Some(300_000);
            if let Some(cmd) = crate::git::rebase::plan_editor_command(&v.git_dir, "msg") {
                let seq = crate::git::rebase::plan_editor_command(&v.git_dir, "seq")
                    .unwrap_or_else(|| cmd.clone());
                opts.env.push(("GIT_EDITOR".into(), cmd));
                opts.env.push(("GIT_SEQUENCE_EDITOR".into(), seq));
            }
            runner.run(&v.path, &["rebase", "--continue"], &opts)?;
        }
        "cherry-pick" => {
            runner.run(&v.path, &["cherry-pick", "--continue"], &ropts)?;
        }
        "revert" => {
            runner.run(&v.path, &["revert", "--continue"], &ropts)?;
        }
        _ => return Err(GitError::new(format!("Cannot continue operation: {k}"))),
    }
    Ok(())
}

pub fn skip_operation(
    runner: &GitRunner,
    repo_path: &str,
    kind: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
    let k = match kind {
        Some(x) if !x.is_empty() => x.to_string(),
        _ => snap["operation"]["kind"].as_str().unwrap_or("").to_string(),
    };
    if k.is_empty() {
        return Err(GitError::new("No operation is in progress"));
    }
    let mut ropts = editor_env();
    match k.as_str() {
        "rebase" => {
            ropts.timeout_ms = Some(300_000);
            runner.run(&v.path, &["rebase", "--skip"], &ropts)?;
        }
        "cherry-pick" => {
            runner.run(&v.path, &["cherry-pick", "--skip"], &ropts)?;
        }
        "revert" => {
            runner.run(&v.path, &["revert", "--skip"], &ropts)?;
        }
        "bisect" => {
            runner.run(&v.path, &["bisect", "skip"], &ropts)?;
        }
        _ => return Err(GitError::new(format!("Cannot skip {k}"))),
    }
    Ok(())
}

pub fn add_remote(
    runner: &GitRunner,
    repo_path: &str,
    name: &str,
    url: &str,
    push_url: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_remote_name(name)?;
    if url.trim().is_empty() || url.starts_with('-') {
        return Err(GitError::new("Remote URL is required"));
    }
    runner.run(
        &v.path,
        &["remote", "add", name, url.trim()],
        &RunOptions::default(),
    )?;
    if let Some(pu) = push_url.filter(|s| !s.trim().is_empty()) {
        runner.run(
            &v.path,
            &["remote", "set-url", "--push", name, pu.trim()],
            &RunOptions::default(),
        )?;
    }
    Ok(())
}

pub fn remove_remote(runner: &GitRunner, repo_path: &str, name: &str) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if !remote_exists(runner, &v, name) {
        return Err(GitError::new(format!("Remote not found: {name}")));
    }
    runner.run(&v.path, &["remote", "remove", name], &RunOptions::default())?;
    Ok(())
}

pub fn rename_remote(
    runner: &GitRunner,
    repo_path: &str,
    old_name: &str,
    new_name: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_remote_name(new_name)?;
    if !remote_exists(runner, &v, old_name) {
        return Err(GitError::new(format!("Remote not found: {old_name}")));
    }
    runner.run(
        &v.path,
        &["remote", "rename", old_name, new_name],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn set_remote_url(
    runner: &GitRunner,
    repo_path: &str,
    name: &str,
    url: &str,
    push: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if !remote_exists(runner, &v, name) {
        return Err(GitError::new(format!("Remote not found: {name}")));
    }
    if url.trim().is_empty() || url.starts_with('-') {
        return Err(GitError::new("Remote URL is required"));
    }
    let mut args: Vec<&str> = vec!["remote", "set-url"];
    if push {
        args.push("--push");
    }
    args.push(name);
    args.push(url.trim());
    runner.run(&v.path, &args, &RunOptions::default())?;
    Ok(())
}

pub fn fetch_remote(
    runner: &GitRunner,
    repo_path: &str,
    remote: Option<&str>,
    all: bool,
    prune: bool,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut args: Vec<&str> = vec!["fetch"];
    if all {
        args.push("--all");
    }
    if prune {
        args.push("--prune");
    }
    if !all {
        if let Some(r) = remote.filter(|s| !s.is_empty()) {
            if !remote_exists(runner, &v, r) {
                return Err(GitError::new(format!("Remote not found: {r}")));
            }
            args.push(r);
        }
    }
    let ropts = RunOptions {
        timeout_ms: Some(600_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &args, &ropts)?;
    Ok(format!("{}{}", res.stderr, res.stdout).trim().to_string())
}

pub fn pull_branch(
    runner: &GitRunner,
    repo_path: &str,
    mode: &str,
    remote: Option<&str>,
    branch: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let flag = match mode {
        "ff" => "--ff",
        "ff-only" => "--ff-only",
        "rebase" => "--rebase",
        _ => "--no-rebase",
    };
    let mut args: Vec<&str> = vec!["pull", flag, "--no-edit"];
    if let Some(r) = remote.filter(|s| !s.is_empty()) {
        if !remote_exists(runner, &v, r) {
            return Err(GitError::new(format!("Remote not found: {r}")));
        }
        args.push(r);
        if let Some(b) = branch.filter(|s| !s.is_empty()) {
            validate_branch_name(runner, b)?;
            args.push(b);
        }
    }
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(600_000);
    runner.run(&v.path, &args, &ropts)?;
    Ok(())
}

#[allow(clippy::too_many_arguments)] // Optional target/remote/tracking flags mirror the push CLI surface.
pub fn push_branch(
    runner: &GitRunner,
    repo_path: &str,
    remote: Option<&str>,
    branch: Option<&str>,
    remote_branch: Option<&str>,
    force: &str,
    set_upstream: bool,
    tags: bool,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut args: Vec<String> = vec!["push".into()];
    if force == "lease" {
        args.push("--force-with-lease".into());
    } else if force == "force" {
        args.push("--force".into());
    }
    if set_upstream {
        args.push("--set-upstream".into());
    }
    if tags {
        args.push("--tags".into());
    }
    let remote_name = remote.filter(|s| !s.is_empty()).map(|s| s.to_string());
    if let Some(r) = &remote_name {
        if !remote_exists(runner, &v, r) {
            return Err(GitError::new(format!("Remote not found: {r}")));
        }
        args.push(r.clone());
    }
    if let Some(b) = branch.filter(|s| !s.is_empty()) {
        let dest = remote_branch
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(b);
        validate_branch_name(runner, b)?;
        validate_branch_name(runner, dest)?;
        args.push(format!("{b}:{dest}"));
    } else if !tags && set_upstream {
        let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
        if snap["head"]["type"].as_str() != Some("branch") {
            return Err(GitError::new("Cannot set upstream on a detached HEAD"));
        }
        let head_branch = snap["head"]["branch"].as_str().unwrap_or("").to_string();
        if head_branch.is_empty() {
            return Err(GitError::new("Cannot set upstream on a detached HEAD"));
        }
        if remote_name.is_none() {
            let first_remote = snap["remotes"]
                .as_array()
                .and_then(|a| a.first())
                .and_then(|r| r["name"].as_str())
                .map(|s| s.to_string());
            match first_remote {
                Some(r) => {
                    args.push(r);
                }
                None => {
                    return Err(GitError::new(
                        "No remote configured. Add a remote before pushing.",
                    ))
                }
            }
        }
        args.push(head_branch);
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(600_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &refs, &ropts)?;
    Ok(format!("{}{}", res.stderr, res.stdout).trim().to_string())
}

pub fn delete_remote_branch(
    runner: &GitRunner,
    repo_path: &str,
    remote: &str,
    branch: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if !remote_exists(runner, &v, remote) {
        return Err(GitError::new(format!("Remote not found: {remote}")));
    }
    if branch.trim().is_empty() || branch.starts_with('-') {
        return Err(GitError::new("Invalid branch name"));
    }
    let ropts = RunOptions {
        timeout_ms: Some(300_000),
        ..Default::default()
    };
    runner.run(&v.path, &["push", remote, "--delete", branch], &ropts)?;
    Ok(())
}

pub fn prune_remotes(
    runner: &GitRunner,
    repo_path: &str,
    remote: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut ropts = RunOptions::default();
    if let Some(r) = remote.filter(|s| !s.is_empty()) {
        if !remote_exists(runner, &v, r) {
            return Err(GitError::new(format!("Remote not found: {r}")));
        }
        ropts.timeout_ms = Some(300_000);
        runner.run(&v.path, &["remote", "prune", r], &ropts)?;
    } else {
        ropts.timeout_ms = Some(600_000);
        runner.run(&v.path, &["fetch", "--all", "--prune"], &ropts)?;
    }
    Ok(())
}

pub fn current_branch_name(runner: &GitRunner, v: &ValidatedRepo) -> Option<String> {
    runner
        .text(
            &v.path,
            &["symbolic-ref", "--quiet", "--short", "HEAD"],
            &read_env(),
        )
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}
