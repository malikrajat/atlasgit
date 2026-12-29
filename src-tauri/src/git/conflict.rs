use super::repository::{get_repo_snapshot, resolve_repo_path, validate_repo, ValidatedRepo};
use super::runner::{GitError, GitRunner, RunOptions};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

fn read_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}

fn marker_open(line: &str) -> bool {
    line.len() >= 7
        && line.starts_with("<<<<<<<")
        && (line.len() == 7 || line.as_bytes()[7].is_ascii_whitespace())
}
fn marker_base(line: &str) -> bool {
    line.len() >= 7
        && line.starts_with("|||||||")
        && (line.len() == 7 || line.as_bytes()[7].is_ascii_whitespace())
}
fn marker_close(line: &str) -> bool {
    line.len() >= 7
        && line.starts_with(">>>>>>>")
        && (line.len() == 7 || line.as_bytes()[7].is_ascii_whitespace())
}

pub fn count_conflict_markers(text: &str) -> usize {
    text.lines().filter(|l| marker_open(l)).count()
}

/// Parse conflict markers into segments matching the ConflictSegment shape.
pub fn parse_conflict_markers(text: &str) -> (Vec<Value>, i64, bool) {
    let lines: Vec<&str> = text.lines().collect();
    let mut segments: Vec<Value> = Vec::new();
    let mut common: Vec<String> = Vec::new();
    let mut i = 0usize;
    let mut conflict_count = 0i64;

    fn flush(common: &mut Vec<String>, segments: &mut Vec<Value>) {
        if !common.is_empty() {
            segments.push(json!({ "type": "common", "lines": std::mem::take(common) }));
        }
    }

    while i < lines.len() {
        let line = lines[i];
        if marker_open(line) {
            flush(&mut common, &mut segments);
            let mut ours: Vec<String> = Vec::new();
            let mut base: Vec<String> = Vec::new();
            let mut theirs: Vec<String> = Vec::new();
            let mut mode = 0u8; // 0 ours, 1 base, 2 theirs
            i += 1;
            let mut closed = false;
            while i < lines.len() {
                let l = lines[i];
                if mode == 0 && marker_base(l) {
                    mode = 1;
                    i += 1;
                    continue;
                }
                if mode != 2 && l == "=======" {
                    mode = 2;
                    i += 1;
                    continue;
                }
                if marker_close(l) {
                    closed = true;
                    i += 1;
                    break;
                }
                match mode {
                    0 => ours.push(l.to_string()),
                    1 => base.push(l.to_string()),
                    _ => theirs.push(l.to_string()),
                }
                i += 1;
            }
            if !closed {
                common.push(line.to_string());
                common.extend(ours);
                common.extend(base);
                common.extend(theirs);
                continue;
            }
            conflict_count += 1;
            segments.push(json!({
                "type": "conflict",
                "lines": ours.clone(),
                "ours": ours,
                "base": base,
                "theirs": theirs
            }));
            continue;
        }
        common.push(line.to_string());
        i += 1;
    }
    flush(&mut common, &mut segments);
    let has_markers =
        conflict_count > 0 || text.contains("\n<<<<<<<") || text.starts_with("<<<<<<<");
    (segments, conflict_count, has_markers)
}

fn str_vec(v: &Value, key: &str) -> Vec<String> {
    v.get(key)
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(|x| x.to_string()))
                .collect()
        })
        .unwrap_or_default()
}

pub fn lines_for_choice(seg: &Value, choice: &str) -> Vec<String> {
    match choice {
        "both-reverse" => {
            let mut v = str_vec(seg, "theirs");
            v.extend(str_vec(seg, "ours"));
            v
        }
        "ours" => str_vec(seg, "ours"),
        "theirs" => str_vec(seg, "theirs"),
        "both" => {
            let mut v = str_vec(seg, "ours");
            v.extend(str_vec(seg, "theirs"));
            v
        }
        "base" => str_vec(seg, "base"),
        _ => {
            if seg.get("resolved").map(|v| v.is_array()).unwrap_or(false) {
                str_vec(seg, "resolved")
            } else {
                str_vec(seg, "ours")
            }
        }
    }
}

pub fn resolve_segment(seg: &Value, choice: &str) -> Value {
    if seg["type"].as_str() != Some("conflict") {
        return seg.clone();
    }
    let resolved = lines_for_choice(seg, choice);
    let mut out = seg.clone();
    out["resolved"] = json!(resolved);
    out["resolution"] = json!(if choice == "both-reverse" {
        "both"
    } else {
        choice
    });
    out
}

pub fn serialize_segments(segments: &[Value], eol: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    for seg in segments {
        if seg["type"].as_str() == Some("common") {
            out.extend(str_vec(seg, "lines"));
        } else if seg["resolution"].as_str() == Some("custom") {
            out.extend(
                if seg.get("resolved").map(|v| v.is_array()).unwrap_or(false) {
                    str_vec(seg, "resolved")
                } else {
                    lines_for_choice(seg, "custom")
                },
            );
        } else if let Some(res) = seg["resolution"].as_str() {
            if seg.get("resolved").map(|v| v.is_array()).unwrap_or(false) {
                out.extend(str_vec(seg, "resolved"));
            } else {
                out.extend(lines_for_choice(seg, res));
            }
        } else {
            out.push("<<<<<<< OURS".into());
            out.extend(str_vec(seg, "ours"));
            out.push("||||||| BASE".into());
            out.extend(str_vec(seg, "base"));
            out.push("=======".into());
            out.extend(str_vec(seg, "theirs"));
            out.push(">>>>>>> THEIRS".into());
        }
    }
    if out.is_empty() {
        String::new()
    } else {
        format!("{}{eol}", out.join(eol))
    }
}

pub fn apply_choice_to_working_text(
    working_text: &str,
    choice: &str,
    conflict_ordinal: usize,
) -> String {
    let eol = if working_text.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let (segments, _, _) = parse_conflict_markers(working_text);
    let mut seen = 0usize;
    let mapped: Vec<Value> = segments
        .into_iter()
        .map(|seg| {
            if seg["type"].as_str() != Some("conflict") {
                return seg;
            }
            let idx = seen;
            seen += 1;
            if idx != conflict_ordinal {
                return seg;
            }
            resolve_segment(&seg, choice)
        })
        .collect();
    serialize_segments(&mapped, eol)
}

fn show_stage(runner: &GitRunner, repo: &str, stage: u8, rel_path: &str) -> String {
    let spec = format!(":{stage}:{}", rel_path.replace('\\', "/"));
    runner
        .run(repo, &["show", &spec], &read_env())
        .map(|r| r.stdout)
        .unwrap_or_default()
}

fn commit_subject(runner: &GitRunner, repo: &str, sha: &str) -> String {
    if sha.is_empty() {
        return String::new();
    }
    runner
        .text(repo, &["show", "-s", "--format=%s", sha], &read_env())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn read_git_file(git_dir: &str, name: &str) -> Option<String> {
    let p = Path::new(git_dir).join(name);
    fs::read_to_string(p)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn stage_exists(runner: &GitRunner, repo: &str, stage: u8, rel_path: &str) -> bool {
    let spec = format!(":{stage}:{}", rel_path.replace('\\', "/"));
    runner
        .run(repo, &["cat-file", "-e", &spec], &read_env())
        .is_ok()
}

fn branch_from_merge_msg(msg: &str) -> Option<String> {
    let start = msg.find('\'')?;
    let rest = &msg[start + 1..];
    let end = rest.find('\'')?;
    let name = rest[..end].trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

fn describe_change(base: &[String], side: &[String]) -> String {
    if base.is_empty() {
        format!("adds {} line(s)", side.len())
    } else if side.is_empty() {
        format!("removes {} line(s)", base.len())
    } else {
        format!("changes {} line(s)", base.len().max(side.len()))
    }
}

fn line_subsequence(hay: &[String], needle: &[String]) -> bool {
    if needle.is_empty() || needle.len() > hay.len() {
        return false;
    }
    let mut j = 0usize;
    for line in hay {
        if j < needle.len() && line == &needle[j] {
            j += 1;
        }
    }
    j == needle.len()
}

fn trimmed_lines(lines: &[String]) -> Vec<String> {
    lines.iter().map(|l| l.trim_end().to_string()).collect()
}

/// Deterministic, explainable suggestion for a single conflict block.
/// Only `high` confidence suggestions are used by the "safe" auto-resolve strategy;
/// every suggestion is advisory and is never applied without an explicit user action.
pub fn suggest_conflict(ours: &[String], base: &[String], theirs: &[String]) -> Value {
    if ours == theirs {
        let reason = if ours.is_empty() {
            "Both sides removed this block, so keeping either side gives the same result."
                .to_string()
        } else {
            "Both sides have exactly the same lines here, so either choice gives the same result."
                .to_string()
        };
        return json!({ "choice": "ours", "label": "Keep either side", "reason": reason, "confidence": "high" });
    }
    if ours == base {
        return json!({
            "choice": "theirs",
            "label": "Take incoming",
            "reason": format!("Current kept the original lines; incoming {}. Taking incoming keeps that change.", describe_change(base, theirs)),
            "confidence": "high"
        });
    }
    if theirs == base {
        return json!({
            "choice": "ours",
            "label": "Keep current",
            "reason": format!("Incoming kept the original lines; current {}. Keeping current preserves your change.", describe_change(base, ours)),
            "confidence": "high"
        });
    }
    if trimmed_lines(ours) == trimmed_lines(theirs) {
        return json!({
            "choice": "ours",
            "label": "Keep current (whitespace only)",
            "reason": "The two sides differ only in whitespace (spacing or line endings). Choose whichever formatting you prefer.",
            "confidence": "high"
        });
    }
    if ours.is_empty() || theirs.is_empty() {
        let side = if theirs.is_empty() {
            "Incoming"
        } else {
            "Current"
        };
        let other = if theirs.is_empty() {
            "current"
        } else {
            "incoming"
        };
        return json!({
            "choice": "",
            "label": "Needs your review",
            "reason": format!("{side} removed these lines while {other} changed them. Decide whether the removal or the change is intended."),
            "confidence": "low"
        });
    }
    if ours.len() > theirs.len() && line_subsequence(ours, theirs) {
        return json!({
            "choice": "ours",
            "label": "Keep current (includes incoming)",
            "reason": format!("Current contains every line from incoming plus {} extra line(s). Keep current to preserve both, unless those extra lines are unwanted.", ours.len() - theirs.len()),
            "confidence": "medium"
        });
    }
    if theirs.len() > ours.len() && line_subsequence(theirs, ours) {
        return json!({
            "choice": "theirs",
            "label": "Take incoming (includes current)",
            "reason": format!("Incoming contains every line from current plus {} extra line(s). Take incoming to preserve both, unless those extra lines are unwanted.", theirs.len() - ours.len()),
            "confidence": "medium"
        });
    }
    if base.is_empty() {
        return json!({
            "choice": "both",
            "label": "Keep both (review)",
            "reason": format!("Both sides added different content here (current: {} line(s), incoming: {} line(s)). Keep both if you need both additions, or edit Output to merge them.", ours.len(), theirs.len()),
            "confidence": "medium"
        });
    }
    json!({
        "choice": "",
        "label": "Needs your review",
        "reason": format!("Both sides changed this block differently (current: {} line(s), incoming: {} line(s)). Choose which version to keep, or combine parts in Output.", ours.len(), theirs.len()),
        "confidence": "low"
    })
}

pub fn get_conflict_file(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
) -> Result<Value, String> {
    let v = validate_repo(runner, repo_path).map_err(|e| e.message)?;
    let abs = resolve_repo_path(&v.path, rel_path)?;
    let snap = get_repo_snapshot(runner, &v.path, Some(&v)).map_err(|e| e.message)?;
    let base_text = show_stage(runner, &v.path, 1, rel_path);
    let ours_text = show_stage(runner, &v.path, 2, rel_path);
    let theirs_text = show_stage(runner, &v.path, 3, rel_path);
    let working_path = Path::new(&abs);
    let working_exists = working_path.exists();
    let working_text = if working_exists {
        fs::read_to_string(&abs).unwrap_or_default()
    } else {
        String::new()
    };
    let exists_base = stage_exists(runner, &v.path, 1, rel_path);
    let exists_ours = stage_exists(runner, &v.path, 2, rel_path);
    let exists_theirs = stage_exists(runner, &v.path, 3, rel_path);
    let operation_kind = snap["operation"]["kind"].as_str().unwrap_or("").to_string();
    let ours_sha = snap["head"]["sha"].as_str().unwrap_or("").to_string();
    let merge_head = read_git_file(&v.git_dir, "MERGE_HEAD")
        .and_then(|s| s.split_whitespace().next().map(|x| x.to_string()));
    let theirs_sha = merge_head
        .clone()
        .or_else(|| read_git_file(&v.git_dir, "CHERRY_PICK_HEAD"))
        .or_else(|| read_git_file(&v.git_dir, "REVERT_HEAD"))
        .or_else(|| read_git_file(&v.git_dir, "REBASE_HEAD"))
        .unwrap_or_default();
    let ours_subject = commit_subject(runner, &v.path, &ours_sha);
    let theirs_subject = commit_subject(runner, &v.path, &theirs_sha);
    let ours_branch = if snap["head"]["type"].as_str() == Some("branch") {
        snap["head"]["branch"].as_str().map(|s| s.to_string())
    } else {
        snap["operation"]["rebaseHeadName"]
            .as_str()
            .map(|s| s.to_string())
    };
    let merge_msg = read_git_file(&v.git_dir, "MERGE_MSG").unwrap_or_default();
    let incoming_branch = merge_head
        .as_ref()
        .and_then(|_| {
            let arr = snap["branches"].as_array()?;
            let local = arr.iter().find(|b| {
                b["sha"].as_str() == Some(theirs_sha.as_str())
                    && b["isRemote"].as_bool() != Some(true)
                    && b["name"].as_str() != ours_branch.as_deref()
            });
            let remote = arr.iter().find(|b| {
                b["sha"].as_str() == Some(theirs_sha.as_str())
                    && b["isRemote"].as_bool() == Some(true)
            });
            local
                .or(remote)
                .and_then(|b| b["name"].as_str().map(|s| s.to_string()))
        })
        .or_else(|| {
            branch_from_merge_msg(&merge_msg).filter(|n| !n.chars().all(|c| c.is_ascii_hexdigit()))
        })
        .or_else(|| {
            merge_head
                .as_ref()
                .map(|_| theirs_sha.chars().take(7).collect::<String>())
        });
    let short = |sha: &str| sha.chars().take(7).collect::<String>();
    let describe_commit = |sha: &str, subject: &str| -> String {
        if sha.is_empty() {
            String::new()
        } else if subject.is_empty() {
            format!(" · {}", short(sha))
        } else {
            format!(" · {} {}", short(sha), subject)
        }
    };
    let ours_side_label = match operation_kind.as_str() {
        "rebase" => match snap["operation"]["rebaseOnto"]
            .as_str()
            .filter(|s| !s.is_empty())
        {
            Some(onto) => format!("Current (target being rebased onto, {})", short(onto)),
            None => "Current (target being rebased onto)".to_string(),
        },
        _ => match &ours_branch {
            Some(b) => format!("Current ({b})"),
            None => "Current".to_string(),
        },
    };
    let theirs_side_label = match operation_kind.as_str() {
        "rebase" => format!(
            "Incoming (your commit on {})",
            ours_branch.as_deref().unwrap_or("the branch being rebased")
        ),
        "merge" => format!(
            "Incoming ({})",
            incoming_branch
                .clone()
                .unwrap_or_else(|| "merged branch".into())
        ),
        "cherry-pick" => "Incoming (cherry-picked commit)".to_string(),
        "revert" => "Incoming (reverted commit)".to_string(),
        _ => match &incoming_branch {
            Some(b) => format!("Incoming ({b})"),
            None => "Incoming".to_string(),
        },
    };
    let ours_label = format!(
        "{}{}",
        ours_side_label,
        describe_commit(&ours_sha, &ours_subject)
    );
    let theirs_label = format!(
        "{}{}",
        theirs_side_label,
        describe_commit(&theirs_sha, &theirs_subject)
    );
    let binary = [&base_text, &ours_text, &theirs_text, &working_text]
        .iter()
        .any(|t| t.contains('\0'));
    if binary {
        let summary = "This is a binary file and cannot be merged line by line. Choose Keep Current or Keep Incoming; nothing is written until you confirm.".to_string();
        return Ok(json!({
            "path": rel_path, "oursLabel": ours_label, "theirsLabel": theirs_label, "baseLabel": "Base (common ancestor)",
            "oursText": "", "baseText": "", "theirsText": "", "workingText": "",
            "oursCommit": ours_sha, "theirsCommit": theirs_sha,
            "operationKind": operation_kind, "currentBranch": ours_branch, "incomingBranch": incoming_branch,
            "existsBase": exists_base, "existsOurs": exists_ours, "existsTheirs": exists_theirs, "workingExists": working_exists,
            "binary": true, "hasMarkers": false, "conflictCount": 0, "segments": [], "summary": summary
        }));
    }
    let (mut segments, _, has_markers) = parse_conflict_markers(&working_text);
    let mut conflict_count = 0usize;
    for seg in segments.iter_mut() {
        if seg["type"].as_str() == Some("conflict") {
            conflict_count += 1;
            let ours = lines_for_choice(seg, "ours");
            let base = lines_for_choice(seg, "base");
            let theirs = lines_for_choice(seg, "theirs");
            seg["suggestion"] = suggest_conflict(&ours, &base, &theirs);
        }
    }
    let marker_count = count_conflict_markers(&working_text);
    let summary = if conflict_count == 0 {
        if !working_exists {
            "The conflicted file is missing from the working directory. Review both sides and save the merged content to restore it.".to_string()
        } else if marker_count > 0 {
            format!("{marker_count} conflict marker block(s) were found in the file but could not be parsed into blocks. Edit Output manually to remove the markers.")
        } else {
            "No conflict markers remain in this file. Review the content and click Save & Mark Resolved.".to_string()
        }
    } else if !exists_ours && exists_theirs {
        format!("This file was deleted on the current side and changed on the incoming side ({conflict_count} conflict block(s)). Keep one side or write the merged file.")
    } else if exists_ours && !exists_theirs {
        format!("This file was changed on the current side and deleted on the incoming side ({conflict_count} conflict block(s)). Keep one side or write the merged file.")
    } else {
        format!("{conflict_count} conflict block(s). Pick a side per block, or edit Output directly. Suggestions are advisory — nothing is written until you save.")
    };
    Ok(json!({
        "path": rel_path,
        "oursLabel": ours_label,
        "theirsLabel": theirs_label,
        "baseLabel": "Base (common ancestor)",
        "oursCommit": ours_sha,
        "theirsCommit": theirs_sha,
        "operationKind": operation_kind,
        "currentBranch": ours_branch,
        "incomingBranch": incoming_branch,
        "existsBase": exists_base,
        "existsOurs": exists_ours,
        "existsTheirs": exists_theirs,
        "workingExists": working_exists,
        "oursText": ours_text,
        "baseText": base_text,
        "theirsText": theirs_text,
        "workingText": working_text,
        "binary": false,
        "hasMarkers": has_markers,
        "conflictCount": conflict_count,
        "segments": segments,
        "summary": summary
    }))
}

/// Resolve conflicts across files without silently guessing ambiguous intent.
/// - `safe`: only applies high-confidence deterministic suggestions (identical sides, one side unchanged
///   from the base, whitespace-only differences) and leaves everything else for the user.
/// - `ours` / `theirs` / `both`: explicitly resolves every block in every conflicted file.
pub fn auto_resolve_conflicts(
    runner: &GitRunner,
    repo_path: &str,
    strategy: &str,
) -> Result<Value, GitError> {
    if !["safe", "ours", "theirs", "both"].contains(&strategy) {
        return Err(GitError::new(format!(
            "Unknown auto-resolve strategy: {strategy}"
        )));
    }
    let v = validate_repo(runner, repo_path)?;
    let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
    let mut conflicts: Vec<String> = snap["operation"]["conflicts"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(|s| s.to_string()))
                .collect()
        })
        .unwrap_or_default();
    if conflicts.is_empty() {
        if let Some(files) = snap["files"].as_array() {
            for f in files {
                if f["conflicted"].as_bool() == Some(true) {
                    if let Some(p) = f["path"].as_str() {
                        if !conflicts.iter().any(|x| x == p) {
                            conflicts.push(p.to_string());
                        }
                    }
                }
            }
        }
    }
    let mut resolved: Vec<Value> = Vec::new();
    let mut skipped: Vec<Value> = Vec::new();
    let mut failed: Vec<Value> = Vec::new();
    for path in conflicts {
        match auto_resolve_one(runner, &v, &path, strategy) {
            Ok(out) => {
                if out["status"].as_str() == Some("skipped") {
                    skipped.push(out);
                } else {
                    resolved.push(out);
                }
            }
            Err(err) => failed.push(json!({ "path": path, "error": err.message })),
        }
    }
    Ok(json!({ "strategy": strategy, "resolved": resolved, "skipped": skipped, "failed": failed }))
}

fn auto_resolve_one(
    runner: &GitRunner,
    v: &ValidatedRepo,
    rel_path: &str,
    strategy: &str,
) -> Result<Value, GitError> {
    let abs = resolve_repo_path(&v.path, rel_path).map_err(GitError::new)?;
    let base_text = show_stage(runner, &v.path, 1, rel_path);
    let ours_text = show_stage(runner, &v.path, 2, rel_path);
    let theirs_text = show_stage(runner, &v.path, 3, rel_path);
    let working_path = Path::new(&abs);
    let working_text = if working_path.exists() {
        fs::read_to_string(&abs).unwrap_or_default()
    } else {
        String::new()
    };
    let binary = [&base_text, &ours_text, &theirs_text, &working_text]
        .iter()
        .any(|t| t.contains('\0'));
    if binary {
        if strategy == "safe" || strategy == "both" {
            return Ok(json!({
                "path": rel_path, "status": "skipped", "blocks": 1, "remaining": 1,
                "reason": "Binary file — open the Merge Tool and choose Keep Current or Keep Incoming."
            }));
        }
        resolve_binary_conflict(runner, &v.path, rel_path, strategy)?;
        return Ok(
            json!({ "path": rel_path, "status": "resolved", "blocks": 1, "resolvedBlocks": 1, "remaining": 0, "binary": true }),
        );
    }
    let eol = if working_text.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    };
    let (segments, _, _) = parse_conflict_markers(&working_text);
    let total_blocks = segments
        .iter()
        .filter(|s| s["type"].as_str() == Some("conflict"))
        .count();
    if total_blocks == 0 {
        if count_conflict_markers(&working_text) > 0 {
            return Ok(json!({
                "path": rel_path, "status": "skipped", "blocks": 0, "remaining": 1,
                "reason": "Conflict markers could not be parsed into blocks. Resolve this file manually."
            }));
        }
        // The working file no longer has markers but the index still records it as unmerged.
        runner.run(&v.path, &["add", "--", rel_path], &RunOptions::default())?;
        return Ok(
            json!({ "path": rel_path, "status": "resolved", "blocks": 0, "resolvedBlocks": 0, "remaining": 0, "stagedExisting": true }),
        );
    }
    let mut resolved_blocks = 0usize;
    let mut remaining = 0usize;
    let mut mapped: Vec<Value> = Vec::with_capacity(segments.len());
    for seg in &segments {
        if seg["type"].as_str() != Some("conflict") {
            mapped.push(seg.clone());
            continue;
        }
        let choice: Option<String> = if strategy == "safe" {
            let ours = lines_for_choice(seg, "ours");
            let base = lines_for_choice(seg, "base");
            let theirs = lines_for_choice(seg, "theirs");
            let sug = suggest_conflict(&ours, &base, &theirs);
            let c = sug["choice"].as_str().unwrap_or("");
            if sug["confidence"].as_str() == Some("high") && !c.is_empty() {
                Some(c.to_string())
            } else {
                None
            }
        } else {
            Some(strategy.to_string())
        };
        match choice {
            Some(c) => {
                mapped.push(resolve_segment(seg, &c));
                resolved_blocks += 1;
            }
            None => {
                remaining += 1;
                mapped.push(seg.clone());
            }
        }
    }
    if resolved_blocks == 0 {
        return Ok(json!({
            "path": rel_path, "status": "skipped", "blocks": total_blocks, "remaining": remaining,
            "reason": format!("None of the {total_blocks} conflict block(s) have an obvious safe choice. Decide them in the Merge Tool.")
        }));
    }
    let content = serialize_segments(&mapped, eol);
    let mark_resolved = remaining == 0;
    resolve_conflict(runner, &v.path, rel_path, &content, mark_resolved)?;
    Ok(json!({
        "path": rel_path,
        "status": if mark_resolved { "resolved" } else { "partial" },
        "blocks": total_blocks,
        "resolvedBlocks": resolved_blocks,
        "remaining": remaining
    }))
}

pub fn resolve_conflict(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    content: &str,
    mark_resolved: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let abs = resolve_repo_path(&v.path, rel_path).map_err(GitError::new)?;
    if mark_resolved && count_conflict_markers(content) > 0 {
        return Err(GitError::new(
            "Cannot mark the file resolved while conflict markers remain.",
        ));
    }
    fs::write(&abs, content.as_bytes())
        .map_err(|e| GitError::new(format!("Could not write {rel_path}: {e}")))?;
    if mark_resolved {
        runner.run(&v.path, &["add", "--", rel_path], &RunOptions::default())?;
    }
    Ok(())
}

pub fn resolve_binary_conflict(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    choice: &str,
) -> Result<(), GitError> {
    if !["ours", "theirs", "base"].contains(&choice) {
        return Err(GitError::new(format!(
            "Unsupported binary conflict choice: {choice}"
        )));
    }
    let v = validate_repo(runner, repo_path)?;
    let abs = resolve_repo_path(&v.path, rel_path).map_err(GitError::new)?;
    if choice == "ours" {
        runner.run(
            &v.path,
            &["checkout", "--ours", "--", rel_path],
            &RunOptions::default(),
        )?;
    } else if choice == "theirs" {
        runner.run(
            &v.path,
            &["checkout", "--theirs", "--", rel_path],
            &RunOptions::default(),
        )?;
    } else {
        let spec = format!(":1:{}", rel_path.replace('\\', "/"));
        let res = runner.run(&v.path, &["show", &spec], &RunOptions::default())?;
        if let Some(parent) = Path::new(&abs).parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(&abs, res.stdout.as_bytes())
            .map_err(|e| GitError::new(format!("Could not write {rel_path}: {e}")))?;
    }
    runner.run(&v.path, &["add", "--", rel_path], &RunOptions::default())?;
    Ok(())
}
