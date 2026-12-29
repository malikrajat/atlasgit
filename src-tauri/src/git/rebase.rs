use super::branching::resolve_commit;
use super::repository::validate_repo;
use super::runner::{GitError, GitRunner, RunOptions};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

pub fn plan_state_path(git_dir: &str) -> String {
    Path::new(git_dir)
        .join("atlasgit-rebase-plan.json")
        .to_string_lossy()
        .to_string()
}

/// Plain-language preview of a rebase: what Git will replay, where, and which files may conflict.
/// Every optional probe falls back gracefully so the UI can still guide the user when a check is unavailable.
pub fn get_rebase_preview(
    runner: &GitRunner,
    repo_path: &str,
    target: Option<&str>,
) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let read = || RunOptions::env("GIT_OPTIONAL_LOCKS", "0");
    let target_raw = target
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("HEAD");
    if target_raw.starts_with('-') {
        return Err(GitError::new(format!(
            "Invalid target branch or revision: {target_raw}"
        )));
    }
    let head_sha = resolve_commit(runner, &v, "HEAD").map_err(|_| {
        GitError::new(
            "This repository has no commits yet. Create an initial commit before rebasing.",
        )
    })?;
    let target_sha = resolve_commit(runner, &v, target_raw)
        .map_err(|_| GitError::new(format!("Target branch or revision not found: {target_raw}")))?;
    let current_branch = runner
        .text(&v.path, &["symbolic-ref", "--short", "-q", "HEAD"], &read())
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let target_subject = runner
        .text(
            &v.path,
            &["show", "-s", "--format=%s", &target_sha],
            &read(),
        )
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let target_is_branch = runner
        .run(
            &v.path,
            &[
                "show-ref",
                "--verify",
                "--quiet",
                &format!("refs/heads/{target_raw}"),
            ],
            &read(),
        )
        .is_ok();
    let target_is_remote = !target_is_branch
        && runner
            .run(
                &v.path,
                &[
                    "show-ref",
                    "--verify",
                    "--quiet",
                    &format!("refs/remotes/{target_raw}"),
                ],
                &read(),
            )
            .is_ok();
    let target_kind = if target_is_branch {
        "branch"
    } else if target_is_remote {
        "remote"
    } else {
        "revision"
    };

    let mut warnings: Vec<String> = Vec::new();
    let merge_base = runner
        .run(
            &v.path,
            &["merge-base", &head_sha, &target_sha],
            &RunOptions::default().allow(&[0, 1]),
        )
        .ok()
        .and_then(|r| r.stdout.lines().next().map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty());

    let target_is_ancestor = merge_base.as_deref() == Some(target_sha.as_str());
    let current_is_ancestor = merge_base.as_deref() == Some(head_sha.as_str());
    let already_up_to_date = head_sha == target_sha || target_is_ancestor;
    let fast_forward = current_is_ancestor && head_sha != target_sha;

    // Commits that the rebase will replay, oldest first.
    let mut steps: Vec<Value> = Vec::new();
    let mut truncated = false;
    if !already_up_to_date && !fast_forward {
        let range = match &merge_base {
            Some(mb) => format!("{mb}..HEAD"),
            None => format!("{target_sha}..HEAD"),
        };
        let out = runner
            .run(
                &v.path,
                &[
                    "log",
                    "--reverse",
                    "--format=%H%x1f%s%x1f%an%x1f%aI",
                    &range,
                ],
                &read(),
            )
            .map(|r| r.stdout)
            .unwrap_or_default();
        for line in out.lines() {
            let line = line.trim_end_matches('\r');
            if line.trim().is_empty() {
                continue;
            }
            let f: Vec<&str> = line.split('\x1f').collect();
            steps.push(json!({
                "sha": f.first().copied().unwrap_or(""),
                "subject": f.get(1).copied().unwrap_or(""),
                "author": f.get(2).copied().unwrap_or(""),
                "date": f.get(3).copied().unwrap_or(""),
            }));
            if steps.len() > 200 {
                truncated = true;
                break;
            }
        }
        if truncated {
            steps.truncate(200);
            warnings.push("This branch has more than 200 commits to replay. The preview shows the oldest 200.".into());
        }
    }

    let mut predicted_conflicts: Vec<String> = Vec::new();
    let mut conflict_check = "skipped";
    if merge_base.is_some() && head_sha != target_sha && !already_up_to_date {
        // `merge-tree` (Git 2.38+) predicts overlapping edits without touching the working tree.
        let mt = runner.run(
            &v.path,
            &[
                "merge-tree",
                "--write-tree",
                "--name-only",
                &target_sha,
                &head_sha,
            ],
            &RunOptions::default().allow(&[0, 1, 128]),
        );
        match mt {
            Ok(r) if r.exit_code == 0 || r.exit_code == 1 => {
                conflict_check = "checked";
                if r.exit_code == 1 {
                    let mut lines = r.stdout.lines();
                    let _tree_line = lines.next();
                    for line in lines {
                        let t = line.trim_end_matches('\r').trim();
                        if t.is_empty() {
                            break;
                        }
                        if t.starts_with("CONFLICT")
                            || t.starts_with("Auto-merging")
                            || t.starts_with("CONFLICTING")
                        {
                            break;
                        }
                        if !predicted_conflicts.iter().any(|p| p == t) {
                            predicted_conflicts.push(t.to_string());
                        }
                    }
                }
            }
            _ => {
                conflict_check = "unavailable";
                warnings.push("Conflict prediction is not available with this Git version. If conflicts happen, you will still be guided through resolving them.".into());
            }
        }
    } else if already_up_to_date {
        conflict_check = "skipped";
    }

    if merge_base.is_none() && head_sha != target_sha {
        warnings.push("These branches have no common history. All commits on the current branch will be replayed on top of the target.".into());
    }
    if current_branch.is_none() {
        warnings.push(
            "HEAD is detached. Check out a local branch to rebase it on top of another branch."
                .into(),
        );
    }
    if predicted_conflicts.len() > 20 {
        predicted_conflicts.truncate(20);
    }

    Ok(json!({
        "currentBranch": current_branch,
        "currentSha": head_sha,
        "targetRef": target_raw,
        "targetSha": target_sha,
        "targetSubject": target_subject,
        "targetKind": target_kind,
        "mergeBase": merge_base,
        "planUpstream": merge_base.clone().unwrap_or_else(|| target_sha.clone()),
        "steps": steps,
        "totalSteps": steps.len(),
        "truncated": truncated,
        "alreadyUpToDate": already_up_to_date,
        "fastForward": fast_forward,
        "unrelatedHistories": merge_base.is_none() && head_sha != target_sha,
        "conflictCheck": conflict_check,
        "predictedConflicts": predicted_conflicts,
        "warnings": warnings
    }))
}

fn editor_command_for(plan_path: &str, mode: &str) -> String {
    // ATLASGIT_REBASE_HELPER_EXE lets the integration-test suite point at its standalone helper binary.
    let exe_raw = std::env::var("ATLASGIT_REBASE_HELPER_EXE")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            std::env::current_exe()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|_| "atlasgit".to_string())
        });
    let exe = exe_raw.replace('\\', "/");
    let plan = plan_path.replace('\\', "/");
    format!("\"{exe}\" --atlas-rebase-helper {mode} \"{plan}\"")
}

pub fn get_interactive_rebase_plan(
    runner: &GitRunner,
    repo_path: &str,
    upstream: &str,
    onto: Option<&str>,
) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let up = resolve_commit(runner, &v, upstream)?;
    let head = runner
        .text(
            &v.path,
            &["rev-parse", "--verify", "HEAD"],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )?
        .trim()
        .to_string();
    let range = format!("{up}..HEAD");
    let out = runner
        .run(
            &v.path,
            &[
                "log",
                "--reverse",
                "--format=%H%x1f%s%x1f%an%x1f%aI",
                &range,
            ],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )?
        .stdout;
    let mut steps: Vec<Value> = Vec::new();
    for line in out.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\x1f').collect();
        let sha = f.first().copied().unwrap_or("");
        let subject = f.get(1).copied().unwrap_or("");
        let author = f.get(2).copied().unwrap_or("");
        let date = f.get(3).copied().unwrap_or("");
        steps.push(json!({ "sha": sha, "subject": subject, "author": author, "date": date }));
    }
    if steps.is_empty() {
        return Err(GitError::new(
            "No commits are available after the selected base commit.",
        ));
    }
    let onto_sha = match onto.filter(|s| !s.is_empty()) {
        Some(o) => Some(resolve_commit(runner, &v, o)?),
        None => None,
    };
    Ok(json!({ "head": head, "upstream": up, "onto": onto_sha, "steps": steps }))
}

pub fn run_interactive_rebase(
    runner: &GitRunner,
    repo_path: &str,
    plan: &Value,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let upstream_input = plan["upstream"].as_str().unwrap_or("");
    let upstream = resolve_commit(runner, &v, upstream_input)?;
    let onto = match plan["onto"].as_str().filter(|s| !s.is_empty()) {
        Some(o) => Some(resolve_commit(runner, &v, o)?),
        None => None,
    };
    let step_values = plan["steps"].as_array().cloned().unwrap_or_default();
    if step_values.is_empty() {
        return Err(GitError::new("Interactive rebase plan has no commits."));
    }
    let allowed = ["pick", "reword", "edit", "squash", "fixup", "drop"];
    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
    for step in &step_values {
        let action = step["action"].as_str().unwrap_or("");
        if !allowed.contains(&action) {
            return Err(GitError::new(format!(
                "Unsupported rebase action: {action}"
            )));
        }
        let sha = step["sha"].as_str().unwrap_or("").to_string();
        if !seen.insert(sha) {
            return Err(GitError::new("A commit appears twice in the rebase plan."));
        }
    }
    let mut full_messages: HashMap<String, String> = HashMap::new();
    for step in &step_values {
        let sha = step["sha"].as_str().unwrap_or("");
        let resolved = resolve_commit(runner, &v, sha)?;
        let body = runner
            .run(
                &v.path,
                &["show", "-s", "--format=%B", &resolved],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .map(|r| r.stdout.trim().to_string())
            .unwrap_or_default();
        let msg = if !body.is_empty() {
            body
        } else {
            step["message"].as_str().unwrap_or("").to_string()
        };
        full_messages.insert(sha.to_string(), msg);
    }
    let mut todo_lines: Vec<String> = Vec::new();
    let mut messages: Vec<Value> = Vec::new();
    let mut group_base: Option<(String, String)> = None;
    let mut group_squash_bodies: Vec<String> = Vec::new();
    let mut group_has_squash = false;

    fn flush_group(
        group_base: &mut Option<(String, String)>,
        group_squash_bodies: &mut Vec<String>,
        group_has_squash: &mut bool,
        messages: &mut Vec<Value>,
    ) {
        if let Some((_sha, base_msg)) = group_base.take() {
            if *group_has_squash {
                let combined = [base_msg]
                    .into_iter()
                    .chain(group_squash_bodies.drain(..))
                    .filter(|s| !s.is_empty())
                    .collect::<Vec<_>>()
                    .join("\n\n");
                messages.push(json!({ "kind": "squash", "message": combined }));
            }
        } else {
            group_squash_bodies.clear();
        }
        *group_has_squash = false;
    }

    for step in &step_values {
        let sha = step["sha"].as_str().unwrap_or("").to_string();
        let action = step["action"].as_str().unwrap_or("");
        todo_lines.push(format!("{action} {sha}"));
        let custom_msg = step["message"]
            .as_str()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        match action {
            "pick" | "reword" | "edit" => {
                flush_group(
                    &mut group_base,
                    &mut group_squash_bodies,
                    &mut group_has_squash,
                    &mut messages,
                );
                let full = full_messages.get(&sha).cloned().unwrap_or_default();
                let msg = if action == "reword" {
                    custom_msg.clone().unwrap_or_else(|| full.clone())
                } else {
                    full.clone()
                };
                if action == "reword" {
                    messages.push(json!({ "kind": "reword", "message": if custom_msg.is_some() { json!(msg) } else { Value::Null } }));
                }
                let base_msg = if action == "reword" {
                    custom_msg.unwrap_or(full)
                } else {
                    full
                };
                group_base = Some((sha, base_msg));
            }
            "squash" => {
                group_has_squash = true;
                group_squash_bodies.push(full_messages.get(&sha).cloned().unwrap_or_default());
            }
            "fixup" => {}
            "drop" => {
                flush_group(
                    &mut group_base,
                    &mut group_squash_bodies,
                    &mut group_has_squash,
                    &mut messages,
                );
            }
            _ => {}
        }
    }
    flush_group(
        &mut group_base,
        &mut group_squash_bodies,
        &mut group_has_squash,
        &mut messages,
    );

    let plan_path = plan_state_path(&v.git_dir);
    let plan_file = json!({ "todo": format!("{}\n", todo_lines.join("\n")), "messages": messages });
    fs::write(&plan_path, plan_file.to_string())
        .map_err(|e| GitError::new(format!("Could not write rebase plan: {e}")))?;
    let mut args: Vec<String> = vec!["rebase".into(), "-i".into()];
    if let Some(o) = &onto {
        args.push("--onto".into());
        args.push(o.clone());
        args.push(upstream.clone());
    } else {
        args.push(upstream.clone());
    }
    let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
    let mut ropts = RunOptions {
        timeout_ms: Some(600_000),
        ..Default::default()
    };
    ropts.env.push((
        "GIT_SEQUENCE_EDITOR".into(),
        editor_command_for(&plan_path, "seq"),
    ));
    let msg_editor = editor_command_for(&plan_path, "msg");
    ropts.env.push(("GIT_EDITOR".into(), msg_editor.clone()));
    ropts.env.push(("GIT_REBASE_EDITOR".into(), msg_editor));
    match runner.run(&v.path, &refs, &ropts) {
        Ok(_) => {
            let _ = fs::remove_file(&plan_path);
            Ok(())
        }
        Err(e) => {
            let still_rebasing = Path::new(&v.git_dir).join("rebase-merge").exists()
                || Path::new(&v.git_dir).join("rebase-apply").exists();
            if !still_rebasing {
                let _ = fs::remove_file(&plan_path);
            }
            Err(e)
        }
    }
}

pub fn cleanup_rebase_plan(git_dir: &str) {
    let _ = fs::remove_file(plan_state_path(git_dir));
}

/// Entry point used when the app executable is launched as Git's editor helper.
pub fn rebase_helper(args: &[String]) -> i32 {
    let mode = args.first().map(|s| s.as_str()).unwrap_or("");
    let plan_path = args.get(1).map(|s| s.as_str()).unwrap_or("");
    let file_path = args.get(2).map(|s| s.as_str()).unwrap_or("");
    if plan_path.is_empty() || file_path.is_empty() {
        return 0;
    }
    let Ok(raw) = fs::read_to_string(plan_path) else {
        return 0;
    };
    let Ok(mut plan) = serde_json::from_str::<Value>(&raw) else {
        return 0;
    };
    if mode == "seq" {
        if let Some(todo) = plan["todo"].as_str() {
            let _ = fs::write(file_path, todo.as_bytes());
        }
        return 0;
    }
    if mode == "msg" {
        if let Some(arr) = plan["messages"].as_array_mut() {
            if !arr.is_empty() {
                let next = arr.remove(0);
                let _ = fs::write(plan_path, plan.to_string());
                if let Some(msg) = next["message"].as_str() {
                    let content = if msg.ends_with('\n') {
                        msg.to_string()
                    } else {
                        format!("{msg}\n")
                    };
                    let _ = fs::write(file_path, content.as_bytes());
                }
            }
        }
    }
    0
}

/// Returns the helper command for an in-progress interactive rebase plan so
/// `git rebase --continue` can still apply queued reword messages after conflicts.
pub fn plan_editor_command(git_dir: &str, mode: &str) -> Option<String> {
    let p = plan_state_path(git_dir);
    if Path::new(&p).exists() {
        Some(editor_command_for(&p, mode))
    } else {
        None
    }
}
