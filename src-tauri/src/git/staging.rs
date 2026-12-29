use super::diff::{language_from_path, read_working_file};
use super::graph::get_commit_details;
use super::repository::{parse_porcelain_v2, resolve_repo_path, validate_repo, ValidatedRepo};
use super::runner::{GitError, GitRunner, RunOptions};
use crate::diffparse::{
    build_added_file_diff, build_partial_patch, build_patch_for_hunks, FileDiff,
};
use std::fs;
use std::path::Path;

fn gerr<T>(msg: impl Into<String>) -> Result<T, GitError> {
    Err(GitError::new(msg))
}

fn str_err<T>(msg: impl Into<String>) -> Result<T, String> {
    Err(msg.into())
}

pub fn assert_paths(paths: &[String]) -> Result<(), GitError> {
    if paths.is_empty() {
        return gerr("No files selected");
    }
    Ok(())
}

/// Windows caps a full command line at 32,767 UTF-16 code units. Keep path batches
/// well below that limit so staging/unstaging thousands of files never fails to spawn
/// Git with `os error 206` (ERROR_FILENAME_EXCED_RANGE).
const PATHSPEC_CHAR_BUDGET: usize = 24_000;

fn path_arg_cost(path: &str) -> usize {
    #[cfg(windows)]
    {
        path.encode_utf16().count() + 4
    }
    #[cfg(not(windows))]
    {
        path.len() + 4
    }
}

fn batch_paths(paths: &[String]) -> Vec<&[String]> {
    let mut batches = Vec::new();
    let mut start = 0usize;
    let mut used = 0usize;
    for (i, path) in paths.iter().enumerate() {
        let cost = path_arg_cost(path);
        if i > start && used + cost > PATHSPEC_CHAR_BUDGET {
            batches.push(&paths[start..i]);
            start = i;
            used = 0;
        }
        used += cost;
    }
    if start < paths.len() {
        batches.push(&paths[start..]);
    }
    batches
}

fn has_head(runner: &GitRunner, v: &ValidatedRepo) -> bool {
    runner
        .text(
            &v.path,
            &["rev-parse", "--verify", "--quiet", "HEAD"],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )
        .is_ok()
}

fn is_tracked_in_head(runner: &GitRunner, v: &ValidatedRepo, path: &str) -> bool {
    let spec = format!("HEAD:{}", path.replace('\\', "/"));
    runner
        .text(
            &v.path,
            &["cat-file", "-e", &spec],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )
        .is_ok()
}

pub fn stage_paths(runner: &GitRunner, repo_path: &str, paths: &[String]) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    assert_paths(paths)?;
    for p in paths {
        if let Err(e) = resolve_repo_path(&v.path, p) {
            return gerr(e);
        }
    }
    for batch in batch_paths(paths) {
        let mut args: Vec<&str> = vec!["add", "--"];
        for p in batch {
            args.push(p.as_str());
        }
        runner.run(&v.path, &args, &RunOptions::default())?;
    }
    Ok(())
}

pub fn unstage_paths(
    runner: &GitRunner,
    repo_path: &str,
    paths: &[String],
    reset_to_head: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let has = has_head(runner, &v);
    if !paths.is_empty() {
        for p in paths {
            if let Err(e) = resolve_repo_path(&v.path, p) {
                return gerr(e);
            }
        }
        let _ = reset_to_head;
        for batch in batch_paths(paths) {
            let mut args: Vec<&str> = if has {
                vec!["reset", "-q", "HEAD", "--"]
            } else {
                vec!["rm", "--cached", "-r", "-q", "--ignore-unmatch", "--"]
            };
            for p in batch {
                args.push(p.as_str());
            }
            runner.run(&v.path, &args, &RunOptions::default())?;
        }
    } else if has {
        runner.run(&v.path, &["reset", "-q", "HEAD"], &RunOptions::default())?;
    } else {
        runner.run(
            &v.path,
            &["rm", "--cached", "-r", "-q", "--ignore-unmatch", "."],
            &RunOptions::default(),
        )?;
    }
    Ok(())
}

fn apply_patch_stdin(
    runner: &GitRunner,
    v: &ValidatedRepo,
    args: &[&str],
    patch: &str,
) -> Result<(), GitError> {
    if patch.trim().is_empty() {
        return gerr("Nothing selected to apply");
    }
    let opts = RunOptions {
        input: Some(patch.to_string()),
        timeout_ms: Some(60_000),
        ..Default::default()
    };
    runner.run(&v.path, args, &opts)?;
    Ok(())
}

pub fn stage_hunk(
    runner: &GitRunner,
    repo_path: &str,
    params: &serde_json::Value,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let file: FileDiff = serde_json::from_value(params["file"].clone())
        .map_err(|e| GitError::new(format!("Invalid diff payload: {e}")))?;
    if let Err(e) = resolve_repo_path(&v.path, &file.path) {
        return gerr(e);
    }
    if file.is_binary {
        return gerr("Binary files must be staged or unstaged as a whole.");
    }
    let line_indices: Option<Vec<usize>> = params
        .get("lineIndices")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_u64().map(|n| n as usize))
                .collect()
        });
    if let Some(li) = &line_indices {
        if li.is_empty() {
            return gerr("No lines selected.");
        }
    }
    let hunk_index = params["hunkIndex"].as_u64().unwrap_or(0) as usize;
    let reverse = params["reverse"].as_bool().unwrap_or(false);
    let patch = build_partial_patch(&file, hunk_index, line_indices, reverse);
    let mut args: Vec<&str> = vec!["apply", "--cached", "--recount", "--whitespace=nowarn"];
    if reverse {
        args.push("--reverse");
    }
    args.push("-");
    apply_patch_stdin(runner, &v, &args, &patch)
}

pub fn discard_hunk(
    runner: &GitRunner,
    repo_path: &str,
    params: &serde_json::Value,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let file: FileDiff = serde_json::from_value(params["file"].clone())
        .map_err(|e| GitError::new(format!("Invalid diff payload: {e}")))?;
    if let Err(e) = resolve_repo_path(&v.path, &file.path) {
        return gerr(e);
    }
    if file.is_binary {
        return gerr("Binary files must be discarded as a whole.");
    }
    let line_indices: Option<Vec<usize>> = params
        .get("lineIndices")
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_u64().map(|n| n as usize))
                .collect()
        });
    let hunk_index = params["hunkIndex"].as_u64().unwrap_or(0) as usize;
    let patch = build_partial_patch(&file, hunk_index, line_indices, true);
    apply_patch_stdin(
        runner,
        &v,
        &[
            "apply",
            "--reverse",
            "--recount",
            "--whitespace=nowarn",
            "-",
        ],
        &patch,
    )
}

pub fn discard_files(
    runner: &GitRunner,
    repo_path: &str,
    paths: &[String],
    include_untracked: bool,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    assert_paths(paths)?;
    let status_out = runner
        .run(
            &v.path,
            &["status", "--porcelain=v2", "-z", "--untracked-files=all"],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )?
        .stdout;
    let (_head, files) = parse_porcelain_v2(&status_out);
    for p in paths {
        let abs = match resolve_repo_path(&v.path, p) {
            Ok(a) => a,
            Err(e) => return gerr(e),
        };
        let change = files
            .iter()
            .find(|f| {
                f["path"].as_str() == Some(p.as_str()) || f["origPath"].as_str() == Some(p.as_str())
            })
            .cloned();
        let kind = change
            .as_ref()
            .and_then(|c| c["kind"].as_str())
            .unwrap_or("")
            .to_string();
        if kind == "untracked" {
            if !include_untracked {
                return gerr(format!(
                    "Untracked file requires explicit confirmation: {p}"
                ));
            }
            let target = Path::new(&abs);
            if target.is_dir() {
                let _ = fs::remove_dir_all(target);
            } else {
                let _ = fs::remove_file(target);
            }
        } else if kind == "added" && !is_tracked_in_head(runner, &v, p) {
            runner.run(
                &v.path,
                &["rm", "--cached", "-f", "-q", "--", p],
                &RunOptions::default(),
            )?;
            let target = Path::new(&abs);
            if target.is_dir() {
                let _ = fs::remove_dir_all(target);
            } else {
                let _ = fs::remove_file(target);
            }
        } else if is_tracked_in_head(runner, &v, p) {
            runner.run(
                &v.path,
                &[
                    "restore",
                    "--source=HEAD",
                    "--staged",
                    "--worktree",
                    "--",
                    p,
                ],
                &RunOptions::default(),
            )?;
        } else {
            runner.run(
                &v.path,
                &["rm", "--cached", "-f", "-q", "--", p],
                &RunOptions::default(),
            )?;
            let target = Path::new(&abs);
            if target.is_dir() {
                let _ = fs::remove_dir_all(target);
            } else {
                let _ = fs::remove_file(target);
            }
        }
    }
    Ok(())
}

pub fn discard_all(runner: &GitRunner, repo_path: &str) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let status_out = runner
        .run(
            &v.path,
            &["status", "--porcelain=v2", "-z", "--untracked-files=all"],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )?
        .stdout;
    let (_head, files) = parse_porcelain_v2(&status_out);
    let has = has_head(runner, &v);
    if has {
        runner.run(
            &v.path,
            &["reset", "--hard", "-q", "HEAD"],
            &RunOptions::default(),
        )?;
    } else {
        runner.run(
            &v.path,
            &["rm", "--cached", "-r", "-q", "--ignore-unmatch", "."],
            &RunOptions::default(),
        )?;
    }
    for f in &files {
        if f["kind"].as_str() != Some("untracked") {
            continue;
        }
        if let Some(p) = f["path"].as_str() {
            if let Ok(abs) = resolve_repo_path(&v.path, p) {
                let target = Path::new(&abs);
                if target.is_dir() {
                    let _ = fs::remove_dir_all(target);
                } else {
                    let _ = fs::remove_file(target);
                }
                // Clean up empty parent directories inside the repo.
                let mut dir = target.parent().map(|d| d.to_path_buf());
                while let Some(d) = dir {
                    let ds = d.to_string_lossy().to_string();
                    if !ds.starts_with(&v.path) || ds == v.path {
                        break;
                    }
                    if let Ok(mut rd) = fs::read_dir(&d) {
                        if rd.next().is_none() {
                            if fs::remove_dir(&d).is_err() {
                                break;
                            }
                        } else {
                            break;
                        }
                    } else {
                        break;
                    }
                    dir = d.parent().map(|p| p.to_path_buf());
                }
            }
        }
    }
    Ok(())
}

pub fn build_commit_message(opts: &serde_json::Value) -> Result<String, String> {
    let message = opts["message"].as_str().unwrap_or("");
    let normalized = message.replace("\r\n", "\n");
    let summary = normalized
        .split('\n')
        .next()
        .unwrap_or("")
        .trim()
        .to_string();
    if summary.is_empty() {
        return Err("Commit summary is required".into());
    }
    let extra_body = normalized
        .split('\n')
        .skip(1)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();
    let description = [
        extra_body.as_str(),
        opts["description"].as_str().unwrap_or("").trim(),
    ]
    .into_iter()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join("\n\n");
    let mut trailers: Vec<String> = Vec::new();
    if let Some(arr) = opts["coAuthors"].as_array() {
        for ca in arr {
            let name: String = ca["name"]
                .as_str()
                .unwrap_or("")
                .trim()
                .chars()
                .filter(|c| !matches!(c, '\r' | '\n' | '<' | '>'))
                .collect();
            let email: String = ca["email"]
                .as_str()
                .unwrap_or("")
                .trim()
                .chars()
                .filter(|c| !matches!(c, '\r' | '\n' | '<' | '>'))
                .collect();
            if name.is_empty() || !email.contains('@') {
                return Err("Co-authors need a name and a valid email address".into());
            }
            trailers.push(format!("Co-authored-by: {name} <{email}>"));
        }
    }
    let mut parts: Vec<String> = vec![summary];
    if !description.is_empty() {
        parts.push(description);
    }
    if !trailers.is_empty() {
        parts.push(trailers.join("\n"));
    }
    Ok(format!("{}\n", parts.join("\n\n")))
}

pub fn create_commit(
    runner: &GitRunner,
    repo_path: &str,
    opts: &serde_json::Value,
) -> Result<(String, serde_json::Value), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let message = build_commit_message(opts).map_err(GitError::new)?;
    let mut args: Vec<&str> = vec!["commit", "-F", "-"];
    if opts["amend"].as_bool() == Some(true) {
        args.push("--amend");
    }
    if opts["allowEmpty"].as_bool() == Some(true) {
        args.push("--allow-empty");
    }
    if opts["sign"].as_bool() == Some(true) {
        args.push("-S");
    }
    if opts["signoff"].as_bool() == Some(true) {
        args.push("--signoff");
    }
    if opts["noVerify"].as_bool() == Some(true) {
        args.push("--no-verify");
    }
    let mut ropts = RunOptions {
        input: Some(message),
        timeout_ms: Some(180_000),
        ..Default::default()
    };
    ropts.env.push(("GIT_EDITOR".into(), "true".into()));
    runner.run(&v.path, &args, &ropts)?;
    let sha = runner
        .text(&v.path, &["rev-parse", "HEAD"], &RunOptions::default())?
        .trim()
        .to_string();
    let details = get_commit_details(runner, &v.path, &sha)?;
    Ok((sha, details))
}

pub fn save_file_content(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    content: &str,
) -> Result<(), String> {
    let v = validate_repo(runner, repo_path).map_err(|e| e.message)?;
    let abs = resolve_repo_path(&v.path, rel_path)?;
    if !Path::new(&abs).exists() {
        return str_err(format!("File does not exist: {rel_path}"));
    }
    fs::write(&abs, content.as_bytes()).map_err(|e| format!("Could not write {rel_path}: {e}"))?;
    Ok(())
}

pub fn create_file(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    content: &str,
) -> Result<(), String> {
    let v = validate_repo(runner, repo_path).map_err(|e| e.message)?;
    let abs = resolve_repo_path(&v.path, rel_path)?;
    if Path::new(&abs).exists() {
        return str_err(format!("File already exists: {rel_path}"));
    }
    if let Some(parent) = Path::new(&abs).parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Could not create folder: {e}"))?;
    }
    fs::write(&abs, content.as_bytes()).map_err(|e| format!("Could not write {rel_path}: {e}"))?;
    Ok(())
}

pub fn delete_file(runner: &GitRunner, repo_path: &str, rel_path: &str) -> Result<(), String> {
    let v = validate_repo(runner, repo_path).map_err(|e| e.message)?;
    let abs = resolve_repo_path(&v.path, rel_path)?;
    if !Path::new(&abs).exists() {
        return str_err(format!("File does not exist: {rel_path}"));
    }
    if Path::new(&abs).is_dir() {
        fs::remove_dir_all(&abs).map_err(|e| format!("Could not delete folder: {e}"))?;
    } else {
        fs::remove_file(&abs).map_err(|e| format!("Could not delete file: {e}"))?;
    }
    Ok(())
}

pub fn read_editor_file(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    rev: Option<&str>,
) -> Result<serde_json::Value, String> {
    let v = validate_repo(runner, repo_path).map_err(|e| e.message)?;
    match rev {
        Some(r) if !r.is_empty() => {
            let res = super::diff::get_file_at_revision(runner, &v.path, r, rel_path)
                .map_err(|e| e.message)?;
            Ok(serde_json::json!({
                "path": rel_path,
                "content": res["content"],
                "language": language_from_path(rel_path),
                "isBinary": res["isBinary"]
            }))
        }
        _ => read_working_file(&v, rel_path),
    }
}

/// Kept for parity with the TypeScript helper; used by patch export for untracked files.
pub fn untracked_file_patch(repo_root: &str, rel_path: &str, abs: &str, content: &str) -> String {
    let _ = repo_root;
    let _ = rel_path;
    let _ = abs;
    let _ = content;
    let fd = build_added_file_diff(rel_path, content);
    build_patch_for_hunks(
        &fd,
        &fd.hunks.iter().map(|h| (h.index, None)).collect::<Vec<_>>(),
        false,
    )
}
