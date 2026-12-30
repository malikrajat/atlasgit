use super::branching::{remote_exists, resolve_commit, validate_branch_name, validate_tag_name};
use super::repository::validate_repo;
use super::runner::{GitError, GitRunner, RunOptions};
use serde_json::Value;

fn read_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}

fn editor_env() -> RunOptions {
    RunOptions::env("GIT_EDITOR", "true")
}

fn stash_ref(index: i64) -> Result<String, GitError> {
    if index < 0 {
        return Err(GitError::new("Invalid stash index"));
    }
    Ok(format!("stash@{{{index}}}"))
}

pub fn stash_push(runner: &GitRunner, repo_path: &str, opts: &Value) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut args: Vec<String> = vec!["stash".into(), "push".into()];
    if opts["includeUntracked"].as_bool() == Some(true) {
        args.push("--include-untracked".into());
    }
    if opts["keepIndex"].as_bool() == Some(true) {
        args.push("--keep-index".into());
    }
    if opts["stagedOnly"].as_bool() == Some(true) {
        args.push("--staged".into());
    }
    if let Some(m) = opts["message"]
        .as_str()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        args.push("-m".into());
        args.push(m.to_string());
    }
    if let Some(paths) = opts["paths"].as_array() {
        let ps: Vec<&str> = paths.iter().filter_map(|p| p.as_str()).collect();
        if !ps.is_empty() {
            args.push("--".into());
            for p in ps {
                args.push(p.to_string());
            }
        }
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(120_000);
    runner.run(&v.path, &refs, &ropts)?;
    Ok(())
}

pub fn stash_apply(
    runner: &GitRunner,
    repo_path: &str,
    index: i64,
    pop: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let r = stash_ref(index)?;
    runner.run(
        &v.path,
        &["rev-parse", "--verify", "--quiet", &r],
        &read_env(),
    )?;
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(120_000);
    runner.run(
        &v.path,
        &["stash", if pop { "pop" } else { "apply" }, &r],
        &ropts,
    )?;
    Ok(())
}

pub fn stash_drop(runner: &GitRunner, repo_path: &str, index: i64) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let r = stash_ref(index)?;
    runner.run(
        &v.path,
        &["rev-parse", "--verify", "--quiet", &r],
        &read_env(),
    )?;
    runner.run(&v.path, &["stash", "drop", &r], &RunOptions::default())?;
    Ok(())
}

pub fn stash_branch(
    runner: &GitRunner,
    repo_path: &str,
    index: i64,
    branch: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_branch_name(runner, branch)?;
    let r = stash_ref(index)?;
    runner.run(
        &v.path,
        &["rev-parse", "--verify", "--quiet", &r],
        &read_env(),
    )?;
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(120_000);
    runner.run(&v.path, &["stash", "branch", branch.trim(), &r], &ropts)?;
    Ok(())
}

pub fn create_tag(runner: &GitRunner, repo_path: &str, opts: &Value) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let name = opts["name"].as_str().unwrap_or("").trim().to_string();
    validate_tag_name(runner, &name)?;
    let target = resolve_commit(runner, &v, opts["target"].as_str().unwrap_or("HEAD"))?;
    let force = opts["force"].as_bool().unwrap_or(false);
    let message = opts["message"].as_str().unwrap_or("").trim().to_string();
    let sign = opts["sign"].as_bool().unwrap_or(false);
    let annotated = opts["annotated"].as_bool().unwrap_or(false) || !message.is_empty() || sign;
    let msg = if message.is_empty() {
        name.clone()
    } else {
        message
    };
    let mut args: Vec<String> = vec!["tag".into()];
    if force {
        args.push("-f".into());
    }
    if sign {
        args.push("-s".into());
        args.push(name.clone());
        args.push("-m".into());
        args.push(msg);
        args.push(target);
    } else if annotated {
        args.push("-a".into());
        args.push(name.clone());
        args.push("-m".into());
        args.push(msg);
        args.push(target);
    } else {
        args.push(name);
        args.push(target);
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = editor_env();
    ropts.timeout_ms = Some(180_000);
    runner.run(&v.path, &refs, &ropts)?;
    Ok(())
}

pub fn delete_tag(
    runner: &GitRunner,
    repo_path: &str,
    name: &str,
    remote: Option<&str>,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_tag_name(runner, name)?;
    let ropts = RunOptions {
        timeout_ms: Some(300_000),
        ..Default::default()
    };
    if let Some(rem) = remote.filter(|s| !s.is_empty()) {
        if !remote_exists(runner, &v, rem) {
            return Err(GitError::new(format!("Remote not found: {rem}")));
        }
        runner.run(
            &v.path,
            &[
                "push",
                rem,
                "--delete",
                &format!("refs/tags/{}", name.trim()),
            ],
            &ropts,
        )?;
    } else {
        runner.run(&v.path, &["tag", "-d", name.trim()], &ropts)?;
    }
    Ok(())
}

pub fn push_tags(
    runner: &GitRunner,
    repo_path: &str,
    remote: Option<&str>,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let mut args: Vec<String> = vec!["push".into()];
    if let Some(r) = remote.filter(|s| !s.is_empty()) {
        if !remote_exists(runner, &v, r) {
            return Err(GitError::new(format!("Remote not found: {r}")));
        }
        args.push(r.to_string());
    } else {
        let out = runner
            .text(&v.path, &["remote"], &read_env())
            .unwrap_or_default();
        if let Some(first) = out.lines().map(|s| s.trim()).find(|s| !s.is_empty()) {
            args.push(first.to_string());
        }
    }
    args.push("--tags".into());
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(300_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &refs, &ropts)?;
    Ok(format!("{}{}", res.stderr, res.stdout).trim().to_string())
}

pub fn push_tag(
    runner: &GitRunner,
    repo_path: &str,
    name: &str,
    remote: Option<&str>,
) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_tag_name(runner, name)?;
    let mut args: Vec<String> = vec!["push".into()];
    if let Some(r) = remote.filter(|s| !s.is_empty()) {
        if !remote_exists(runner, &v, r) {
            return Err(GitError::new(format!("Remote not found: {r}")));
        }
        args.push(r.to_string());
    } else {
        let out = runner
            .text(&v.path, &["remote"], &read_env())
            .unwrap_or_default();
        if let Some(first) = out.lines().map(|s| s.trim()).find(|s| !s.is_empty()) {
            args.push(first.to_string());
        }
    }
    args.push(format!("refs/tags/{}", name.trim()));
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let ropts = RunOptions {
        timeout_ms: Some(300_000),
        ..Default::default()
    };
    let res = runner.run(&v.path, &refs, &ropts)?;
    Ok(format!("{}{}", res.stderr, res.stdout).trim().to_string())
}
