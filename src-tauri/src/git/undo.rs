use super::repository::{get_repo_snapshot, validate_repo};
use super::runner::{GitError, GitRunner, RunOptions};
use crate::store::Store;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

fn read_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}
fn editor_env() -> RunOptions {
    RunOptions::env("GIT_EDITOR", "true")
}

pub fn capture_refs(runner: &GitRunner, repo_path: &str) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let refs_out = runner
        .run(
            &v.path,
            &[
                "for-each-ref",
                "--format=%(refname)%00%(objectname)",
                "refs/heads",
                "refs/tags",
            ],
            &read_env(),
        )?
        .stdout;
    let mut branches = serde_json::Map::new();
    let mut tags = serde_json::Map::new();
    for line in refs_out.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let mut it = line.split('\0');
        let r = it.next().unwrap_or("");
        let sha = it.next().unwrap_or("");
        if r.is_empty() || sha.is_empty() {
            continue;
        }
        if r.starts_with("refs/heads/") {
            branches.insert(r.to_string(), json!(sha));
        } else if r.starts_with("refs/tags/") {
            tags.insert(r.to_string(), json!(sha));
        }
    }
    let head_sha = runner
        .text(
            &v.path,
            &["rev-parse", "--verify", "--quiet", "HEAD"],
            &read_env(),
        )
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let sym = runner
        .run(&v.path, &["symbolic-ref", "--quiet", "HEAD"], &read_env())
        .ok();
    let head = match sym {
        Some(s) if s.exit_code == 0 && !s.stdout.trim().is_empty() => {
            let branch = s
                .stdout
                .trim()
                .trim_start_matches("refs/heads/")
                .to_string();
            if head_sha.is_some() {
                json!({ "type": "branch", "branch": branch })
            } else {
                json!({ "type": "unborn", "branch": branch })
            }
        }
        _ => {
            if let Some(sha) = &head_sha {
                json!({ "type": "detached", "sha": sha })
            } else {
                json!({ "type": "unborn" })
            }
        }
    };
    let mut out = json!({ "head": head, "branches": branches, "tags": tags });
    if let Some(hs) = head_sha {
        out["headSha"] = json!(hs);
    }
    Ok(out)
}

fn restore_ref_if_different(
    runner: &GitRunner,
    v: &super::repository::ValidatedRepo,
    refname: &str,
    sha: &str,
) -> Result<(), GitError> {
    let cur = runner
        .text(
            &v.path,
            &["rev-parse", "--verify", "--quiet", refname],
            &read_env(),
        )
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    if cur == sha {
        return Ok(());
    }
    runner.run(
        &v.path,
        &["update-ref", refname, sha],
        &RunOptions::default(),
    )?;
    Ok(())
}

fn now_iso() -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    format!("{ms}")
}

pub fn apply_ref_snapshot(
    runner: &GitRunner,
    repo_path: &str,
    snap: &Value,
    hard: bool,
) -> Result<Option<String>, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let before = get_repo_snapshot(runner, &v.path, Some(&v))?;
    let mut backup_msg: Option<String> = None;
    if hard
        && before["files"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false)
    {
        let msg = format!("atlasgit: safety backup before undo ({})", now_iso());
        let mut ropts = editor_env();
        ropts.timeout_ms = Some(120_000);
        runner.run(
            &v.path,
            &["stash", "push", "--include-untracked", "-m", &msg],
            &ropts,
        )?;
        backup_msg = Some(msg);
    }
    let mut cur_opts = read_env();
    cur_opts.allow_exit_codes = vec![0, 1, 128];
    let cur_sym = runner.run(&v.path, &["symbolic-ref", "--quiet", "HEAD"], &cur_opts)?;
    let cur_branch = if cur_sym.exit_code == 0 && !cur_sym.stdout.trim().is_empty() {
        Some(
            cur_sym
                .stdout
                .trim()
                .trim_start_matches("refs/heads/")
                .to_string(),
        )
    } else {
        None
    };
    let head_type = snap["head"]["type"].as_str().unwrap_or("unborn");
    let target_sha = snap["headSha"].as_str().map(|s| s.to_string());
    let target_branch = snap["head"]["branch"].as_str().map(|s| s.to_string());
    if head_type == "branch" || head_type == "unborn" {
        if let Some(tb) = &target_branch {
            if cur_branch.as_deref() != Some(tb.as_str()) {
                if let Some(cb) = &cur_branch {
                    let _ = cb;
                }
                runner.run(
                    &v.path,
                    &["symbolic-ref", "HEAD", &format!("refs/heads/{tb}")],
                    &RunOptions::default(),
                )?;
            }
            if head_type == "branch" {
                if let Some(ts) = &target_sha {
                    let refname = format!("refs/heads/{tb}");
                    if hard {
                        runner.run(&v.path, &["reset", "--hard", ts], &RunOptions::default())?;
                    } else {
                        runner.run(&v.path, &["reset", "--soft", ts], &RunOptions::default())?;
                    }
                    runner.run(
                        &v.path,
                        &["update-ref", &refname, ts],
                        &RunOptions::default(),
                    )?;
                }
            } else {
                let refname = format!("refs/heads/{tb}");
                let mut opts = read_env();
                opts.allow_exit_codes = vec![0, 1, 128];
                runner.run(&v.path, &["update-ref", "-d", &refname], &opts)?;
            }
        }
    } else if head_type == "detached" {
        if let Some(sha) = snap["head"]["sha"].as_str() {
            runner.run(
                &v.path,
                &["update-ref", "--no-deref", "HEAD", sha],
                &RunOptions::default(),
            )?;
            let mut opts = read_env();
            opts.allow_exit_codes = vec![0, 1, 128];
            if hard {
                runner.run(&v.path, &["reset", "--hard", sha], &opts)?;
            } else {
                runner.run(&v.path, &["reset", "--soft", sha], &opts)?;
            }
        }
    }

    // Restore / delete local branches.
    let now_refs = runner
        .run(
            &v.path,
            &["for-each-ref", "--format=%(refname)", "refs/heads"],
            &read_env(),
        )?
        .stdout;
    let now_branches: HashSet<String> = now_refs
        .lines()
        .map(|r| r.trim())
        .filter(|r| r.starts_with("refs/heads/"))
        .map(|s| s.to_string())
        .collect();
    let snap_branches = snap["branches"].as_object().cloned().unwrap_or_default();
    for r in &now_branches {
        if !snap_branches.contains_key(r) {
            runner.run(&v.path, &["update-ref", "-d", r], &RunOptions::default())?;
        }
    }
    for (r, sha_v) in &snap_branches {
        if let Some(sha) = sha_v.as_str() {
            restore_ref_if_different(runner, &v, r, sha)?;
        }
    }

    // Restore / delete tags.
    let now_tags_out = runner
        .run(
            &v.path,
            &["for-each-ref", "--format=%(refname)", "refs/tags"],
            &read_env(),
        )?
        .stdout;
    let now_tags: HashSet<String> = now_tags_out
        .lines()
        .map(|r| r.trim())
        .filter(|r| r.starts_with("refs/tags/"))
        .map(|s| s.to_string())
        .collect();
    let snap_tags = snap["tags"].as_object().cloned().unwrap_or_default();
    for r in &now_tags {
        if !snap_tags.contains_key(r) {
            runner.run(&v.path, &["update-ref", "-d", r], &RunOptions::default())?;
        }
    }
    for (r, sha_v) in &snap_tags {
        if let Some(sha) = sha_v.as_str() {
            restore_ref_if_different(runner, &v, r, sha)?;
        }
    }
    Ok(backup_msg)
}

fn comparable(snap: &Value) -> String {
    json!({ "head": snap["head"], "branches": snap["branches"], "tags": snap["tags"] }).to_string()
}

pub fn record_undo(
    store: &Store,
    runner: &GitRunner,
    repo_path: &str,
    label: &str,
    kind: &str,
    before: &Value,
    head_mode: &str,
) -> Result<(), String> {
    let after = capture_refs(runner, repo_path).map_err(|e| e.message)?;
    if comparable(before) == comparable(&after) {
        return Ok(());
    }
    store.add_undo_entry(repo_path, label, kind, before, &after, head_mode)?;
    Ok(())
}

pub fn undo_last(
    store: &Store,
    runner: &GitRunner,
    repo_path: &str,
) -> Result<(String, Option<String>), GitError> {
    let row = store
        .get_undo_top(repo_path)
        .map_err(GitError::new)?
        .ok_or_else(|| GitError::new("Nothing to undo"))?;
    let before_raw = row["before"].as_str().unwrap_or("{}");
    let before: Value = serde_json::from_str(before_raw)
        .map_err(|e| GitError::new(format!("Corrupt undo entry: {e}")))?;
    let row_id = row["id"].as_i64().unwrap_or(0);
    let soft = row["headMode"].as_str().unwrap_or("hard") == "soft";
    let backup = apply_ref_snapshot(runner, repo_path, &before, !soft)?;
    store.mark_undone(row_id, true).map_err(GitError::new)?;
    Ok((row["label"].as_str().unwrap_or("").to_string(), backup))
}

pub fn redo_last(
    store: &Store,
    runner: &GitRunner,
    repo_path: &str,
) -> Result<(String, Option<String>), GitError> {
    let row = store
        .get_redo_top(repo_path)
        .map_err(GitError::new)?
        .ok_or_else(|| GitError::new("Nothing to redo"))?;
    let after_raw = row["after"].as_str().unwrap_or("{}");
    let after: Value = serde_json::from_str(after_raw)
        .map_err(|e| GitError::new(format!("Corrupt redo entry: {e}")))?;
    let row_id = row["id"].as_i64().unwrap_or(0);
    let backup = apply_ref_snapshot(runner, repo_path, &after, true)?;
    store.mark_undone(row_id, false).map_err(GitError::new)?;
    Ok((row["label"].as_str().unwrap_or("").to_string(), backup))
}

pub fn get_undo_state(store: &Store, repo_path: &str) -> Value {
    let undo = store.get_undo_top(repo_path).ok().flatten();
    let redo = store.get_redo_top(repo_path).ok().flatten();
    let mut out = json!({ "canUndo": undo.is_some(), "canRedo": redo.is_some() });
    if let Some(u) = &undo {
        out["undoLabel"] = json!(u["label"]);
    }
    if let Some(r) = &redo {
        out["redoLabel"] = json!(r["label"]);
    }
    out
}
