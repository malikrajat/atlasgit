use super::graph::{get_commit_details, parse_commit_log};
use super::repository::{resolve_commit_sha, resolve_repo_path, validate_repo, ValidatedRepo};
use super::runner::{GitError, GitRunner, RunOptions};
use crate::diffparse::{build_added_file_diff, parse_unified_diff, FileDiff};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

pub const DIFF_FLAGS: &[&str] = &[
    "--no-color",
    "--no-ext-diff",
    "--find-renames",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "-U3",
];

fn opt_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}

fn safe_stdout(runner: &GitRunner, cwd: &str, args: &[&str], opts: &RunOptions) -> String {
    runner
        .run(cwd, args, opts)
        .map(|r| r.stdout)
        .unwrap_or_default()
}

pub fn is_safe_repo_path(repo_root: &str, rel_path: &str, allow_git_dir: bool) -> bool {
    if rel_path.is_empty()
        || Path::new(rel_path).is_absolute()
        || rel_path.chars().nth(1) == Some(':')
    {
        return false;
    }
    let normalized = rel_path.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').collect();
    if parts.contains(&"..") {
        return false;
    }
    if !allow_git_dir && parts.first() == Some(&".git") {
        return false;
    }
    let abs = Path::new(repo_root).join(rel_path);
    let root =
        std::fs::canonicalize(repo_root).unwrap_or_else(|_| Path::new(repo_root).to_path_buf());
    let abs = std::fs::canonicalize(&abs).unwrap_or(abs);
    abs != root && abs.starts_with(&root)
}

pub fn language_from_path(path: &str) -> String {
    let ext = path.rsplit('.').next().unwrap_or("").to_lowercase();
    let lang = match ext.as_str() {
        "ts" | "tsx" => "typescript",
        "js" | "jsx" | "mjs" | "cjs" => "javascript",
        "json" => "json",
        "md" | "markdown" => "markdown",
        "css" | "scss" => "css",
        "html" | "htm" => "html",
        "py" => "python",
        "java" | "kt" => "java",
        "rs" => "rust",
        "go" => "go",
        "cs" => "csharp",
        "cpp" | "c" | "h" => "cpp",
        "yml" | "yaml" => "yaml",
        "xml" => "xml",
        "sh" => "bash",
        "ps1" => "powershell",
        "sql" => "sql",
        "toml" | "ini" => "ini",
        _ => "text",
    };
    lang.to_string()
}

pub fn decode_text_bytes(buf: &[u8]) -> (String, bool) {
    let n = buf.len().min(8000);
    if buf[..n].contains(&0) {
        return (String::new(), true);
    }
    let mut content = String::from_utf8_lossy(buf).to_string();
    if content.starts_with('\u{feff}') {
        content = content[1..].to_string();
    }
    (content, false)
}

pub fn read_working_file(v: &ValidatedRepo, rel_path: &str) -> Result<Value, String> {
    let abs = resolve_repo_path(&v.path, rel_path)?;
    if !Path::new(&abs).exists() {
        return Err(format!("File not found: {rel_path}"));
    }
    if Path::new(&abs).is_dir() {
        return Err(format!("Path is a directory: {rel_path}"));
    }
    let buf = fs::read(&abs).map_err(|e| format!("Could not read {rel_path}: {e}"))?;
    let (content, is_binary) = decode_text_bytes(&buf);
    Ok(
        json!({ "path": rel_path, "content": content, "language": language_from_path(rel_path), "isBinary": is_binary }),
    )
}

fn commit_parents(runner: &GitRunner, repo: &str, sha: &str) -> Vec<String> {
    let env = opt_env();
    let out = safe_stdout(
        runner,
        repo,
        &["rev-list", "--parents", "-n", "1", sha],
        &env,
    );
    let parts: Vec<&str> = out.split_whitespace().collect();
    parts.iter().skip(1).map(|s| s.to_string()).collect()
}

fn stash_has_untracked(runner: &GitRunner, repo: &str, sha: &str) -> bool {
    let env = opt_env();
    let r = runner.text(repo, &["rev-parse", "--verify", &format!("{sha}^3")], &env);
    matches!(r, Ok(s) if !s.trim().is_empty())
}

pub fn get_diff(
    runner: &GitRunner,
    repo_path: &str,
    source: &Value,
    pre_validated: Option<&ValidatedRepo>,
) -> Result<Value, GitError> {
    let v = match pre_validated {
        Some(v) => v.clone(),
        None => validate_repo(runner, repo_path)?,
    };
    let env = opt_env();
    let source_type = source["type"].as_str().unwrap_or("");
    let path_filter = source["path"].as_str().filter(|s| !s.is_empty());
    if let Some(pf) = path_filter {
        if resolve_repo_path(&v.path, pf).is_err() {
            return Err(GitError::new(format!(
                "Unsafe or invalid repository path: {pf}"
            )));
        }
    }
    let mut args_owned: Vec<String> = Vec::new();
    let mut patch = String::new();
    let mut source_label = String::new();

    if source_type == "worktree" || source_type == "staged" {
        args_owned.push("diff".into());
        if source_type == "staged" {
            args_owned.push("--cached".into());
        }
        args_owned.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
        if let Some(pf) = path_filter {
            args_owned.push("--".into());
            args_owned.push(pf.to_string());
        }
        let args: Vec<&str> = args_owned.iter().map(|s| s.as_str()).collect();
        patch = safe_stdout(runner, &v.path, &args, &env);
        source_label = if let Some(pf) = path_filter {
            if source_type == "staged" {
                format!("Staged · {pf}")
            } else {
                format!("Working tree · {pf}")
            }
        } else if source_type == "staged" {
            "Staged changes".to_string()
        } else {
            "Working tree changes".to_string()
        };
    } else if source_type == "untracked" {
        let p = source["path"].as_str().unwrap_or("");
        let abs = match resolve_repo_path(&v.path, p) {
            Ok(a) => a,
            Err(e) => return Err(GitError::new(e)),
        };
        if !Path::new(&abs).exists() || Path::new(&abs).is_dir() {
            return Err(GitError::new(format!("File not found: {p}")));
        }
        let buf = fs::read(&abs).map_err(|e| GitError::new(format!("Could not read {p}: {e}")))?;
        let (content, is_binary) = decode_text_bytes(&buf);
        source_label = format!("Untracked · {p}");
        if is_binary {
            let mut f = FileDiff {
                old_path: String::new(),
                new_path: p.to_string(),
                path: p.to_string(),
                status: "binary".into(),
                old_mode: None,
                new_mode: None,
                similarity: None,
                is_binary: true,
                raw_headers: vec![
                    format!("diff --git a/{p} b/{p}"),
                    "new file mode 100644".into(),
                    "Binary file".into(),
                ],
                hunks: Vec::new(),
                additions: 0,
                deletions: 0,
                old_content: None,
                new_content: None,
            };
            f.path = p.to_string();
            return Ok(
                json!({ "files": [serde_json::to_value(f).unwrap()], "sourceLabel": source_label, "binaryFiles": [p] }),
            );
        }
        let f = build_added_file_diff(p, &content);
        return Ok(
            json!({ "files": [serde_json::to_value(f).unwrap()], "sourceLabel": source_label, "binaryFiles": [] }),
        );
    } else if source_type == "commit" {
        let sha = resolve_commit_sha(runner, &v, source["sha"].as_str().unwrap_or(""))?;
        let parents = commit_parents(runner, &v.path, &sha);
        args_owned = if !parents.is_empty() {
            let mut a = vec!["diff".to_string()];
            a.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
            a.push(parents[0].clone());
            a.push(sha.clone());
            a
        } else {
            let mut a = vec!["show".to_string(), "--format=".to_string()];
            a.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
            a.push(sha.clone());
            a
        };
        if let Some(pf) = path_filter {
            args_owned.push("--".into());
            args_owned.push(pf.to_string());
        }
        let args: Vec<&str> = args_owned.iter().map(|s| s.as_str()).collect();
        patch = safe_stdout(runner, &v.path, &args, &env);
        source_label = format!(
            "Commit {}{}",
            &sha[..sha.len().min(7)],
            path_filter.map(|p| format!(" · {p}")).unwrap_or_default()
        );
    } else if source_type == "commit-to-worktree" {
        let sha = resolve_commit_sha(runner, &v, source["sha"].as_str().unwrap_or(""))?;
        args_owned = vec!["diff".into()];
        args_owned.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
        args_owned.push(sha.clone());
        if let Some(pf) = path_filter {
            args_owned.push("--".into());
            args_owned.push(pf.to_string());
        }
        let args: Vec<&str> = args_owned.iter().map(|s| s.as_str()).collect();
        patch = safe_stdout(runner, &v.path, &args, &env);
        source_label = format!(
            "{} → working directory{}",
            &sha[..sha.len().min(7)],
            path_filter.map(|p| format!(" · {p}")).unwrap_or_default()
        );
    } else if source_type == "range" {
        let from_label = source["from"].as_str().unwrap_or("").to_string();
        let to_label = source["to"].as_str().unwrap_or("").to_string();
        let from = resolve_commit_sha(runner, &v, &from_label)?;
        let to = resolve_commit_sha(runner, &v, &to_label)?;
        args_owned = vec!["diff".into()];
        args_owned.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
        args_owned.push(format!("{from}...{to}"));
        if let Some(pf) = path_filter {
            args_owned.push("--".into());
            args_owned.push(pf.to_string());
        }
        let args: Vec<&str> = args_owned.iter().map(|s| s.as_str()).collect();
        patch = safe_stdout(runner, &v.path, &args, &env);
        source_label = format!(
            "{from_label} → {to_label}{}",
            path_filter.map(|p| format!(" · {p}")).unwrap_or_default()
        );
        if patch.trim().is_empty() {
            // For pathless range diffs, when from...to has no merge-base diff, fall back to two-dot.
            args_owned = vec!["diff".into()];
            args_owned.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
            args_owned.push(from);
            args_owned.push(to);
            if let Some(pf) = path_filter {
                args_owned.push("--".into());
                args_owned.push(pf.to_string());
            }
            let args: Vec<&str> = args_owned.iter().map(|s| s.as_str()).collect();
            patch = safe_stdout(runner, &v.path, &args, &env);
        }
    } else if source_type == "stash" {
        let sha = resolve_commit_sha(runner, &v, source["sha"].as_str().unwrap_or(""))?;
        let mut tracked_args: Vec<String> = vec!["diff".into()];
        tracked_args.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
        tracked_args.push(format!("{sha}^1"));
        tracked_args.push(sha.clone());
        if let Some(pf) = path_filter {
            tracked_args.push("--".into());
            tracked_args.push(pf.to_string());
        }
        let tracked_refs: Vec<&str> = tracked_args.iter().map(|s| s.as_str()).collect();
        let mut tracked = safe_stdout(runner, &v.path, &tracked_refs, &env);
        let has_untracked = stash_has_untracked(runner, &v.path, &sha);
        if has_untracked {
            let mut uargs: Vec<String> = vec!["show".into(), "--format=".into()];
            uargs.extend(DIFF_FLAGS.iter().map(|s| s.to_string()));
            uargs.push(format!("{sha}^3"));
            if let Some(pf) = path_filter {
                uargs.push("--".into());
                uargs.push(pf.to_string());
            }
            let urefs: Vec<&str> = uargs.iter().map(|s| s.as_str()).collect();
            let untracked = safe_stdout(runner, &v.path, &urefs, &env);
            tracked.push_str(&untracked);
        }
        patch = tracked;
        source_label = format!(
            "Stash {}{}",
            &sha[..sha.len().min(7)],
            path_filter.map(|p| format!(" · {p}")).unwrap_or_default()
        );
    }

    let files = parse_unified_diff(&patch);
    let binary_files: Vec<String> = files
        .iter()
        .filter(|f| f.is_binary)
        .map(|f| f.path.clone())
        .collect();
    let files_json: Vec<Value> = files
        .iter()
        .map(|f| serde_json::to_value(f).unwrap())
        .collect();
    Ok(json!({ "files": files_json, "sourceLabel": source_label, "binaryFiles": binary_files }))
}

pub fn get_file_at_revision(
    runner: &GitRunner,
    repo_path: &str,
    rev: &str,
    rel_path: &str,
) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    if let Err(e) = resolve_repo_path(&v.path, rel_path) {
        return Err(GitError::new(e));
    }
    let resolved = resolve_commit_sha(runner, &v, rev)?;
    let spec = format!("{resolved}:{}", rel_path.replace('\\', "/"));
    let out = runner.run(&v.path, &["show", &spec], &opt_env())?;
    let stdout = out.stdout;
    let is_binary = stdout.contains('\0');
    Ok(
        json!({ "sha": rev, "path": rel_path, "content": if is_binary { String::new() } else { stdout }, "isBinary": is_binary }),
    )
}

pub fn get_file_history(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    limit: i64,
) -> Result<Vec<Value>, GitError> {
    let v = validate_repo(runner, repo_path)?;
    if let Err(e) = resolve_repo_path(&v.path, rel_path) {
        return Err(GitError::new(e));
    }
    let env = opt_env();
    let n = format!("{}", limit.max(1));
    let out = runner
        .run(
            &v.path,
            &[
                "log",
                "--follow",
                "-n",
                &n,
                "--format=%H%x1f%an%x1f%ae%x1f%aI%x1f%s%x1e",
                "--",
                rel_path,
            ],
            &env,
        )?
        .stdout;
    let mut entries = Vec::new();
    for rec in out.split('\x1e') {
        let t = rec.trim_start_matches('\n').trim();
        if t.is_empty() {
            continue;
        }
        let f: Vec<&str> = t.split('\x1f').collect();
        if f.len() < 5 {
            continue;
        }
        entries.push(json!({
            "sha": f[0], "authorName": f[1], "authorEmail": f[2], "date": f[3], "subject": f[4..].join("\x1f")
        }));
    }
    Ok(entries)
}

pub fn parse_blame_porcelain(stdout: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut cur: Option<Value> = None;
    for raw in stdout.lines() {
        let raw = raw.trim_end_matches('\r');
        let header_ok = {
            let parts: Vec<&str> = raw.split(' ').collect();
            parts.len() >= 3
                && parts.len() <= 4
                && parts[0].len() == 40
                && parts[0].chars().all(|c| c.is_ascii_hexdigit())
                && parts[1].chars().all(|c| c.is_ascii_digit())
                && parts[2].chars().all(|c| c.is_ascii_digit())
        };
        if header_ok {
            let parts: Vec<&str> = raw.split(' ').collect();
            cur = Some(json!({
                "sha": parts[0],
                "line": parts[2].parse::<i64>().unwrap_or(0),
                "author": "", "authorMail": "", "authorTime": "", "summary": "", "content": ""
            }));
            continue;
        }
        let Some(c) = cur.as_mut() else { continue };
        if let Some(content) = raw.strip_prefix('\t') {
            c["content"] = json!(content);
            out.push(cur.take().unwrap());
        } else if let Some(v) = raw.strip_prefix("author-mail ") {
            c["authorMail"] = json!(v.trim_matches(|ch| ch == '<' || ch == '>'));
        } else if let Some(v) = raw.strip_prefix("author-time ") {
            // Frontend parses these timestamps relative to now; emit ISO string.
            if let Ok(ts) = v.trim().parse::<i64>() {
                c["authorTime"] = json!(format_iso_utc(ts));
            }
        } else if let Some(v) = raw.strip_prefix("author ") {
            c["author"] = json!(v);
        } else if let Some(v) = raw.strip_prefix("summary ") {
            c["summary"] = json!(v);
        } else if let Some(v) = raw.strip_prefix("previous ") {
            let mut it = v.splitn(2, ' ');
            c["previousSha"] = json!(it.next().unwrap_or(""));
            if let Some(pf) = it.next() {
                c["previousFile"] = json!(pf);
            }
        }
    }
    if let Some(c) = cur {
        if c["content"]
            .as_str()
            .map(|s| !s.is_empty())
            .unwrap_or(false)
        {
            out.push(c);
        }
    }
    out
}

fn format_iso_utc(secs: i64) -> String {
    // Convert Unix seconds to ISO-8601 UTC (YYYY-MM-DDTHH:MM:SSZ).
    let days = secs.div_euclid(86400);
    let rem = secs.rem_euclid(86400);
    let (h, m, s) = (rem / 3600, (rem % 3600) / 60, rem % 60);
    // Civil-from-days algorithm (Howard Hinnant).
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let mth = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if mth <= 2 { y + 1 } else { y };
    format!("{year:04}-{mth:02}-{d:02}T{h:02}:{m:02}:{s:02}Z")
}

pub fn get_blame(
    runner: &GitRunner,
    repo_path: &str,
    rel_path: &str,
    rev: Option<&str>,
) -> Result<Vec<Value>, GitError> {
    let v = validate_repo(runner, repo_path)?;
    if let Err(e) = resolve_repo_path(&v.path, rel_path) {
        return Err(GitError::new(e));
    }
    let resolved_rev = match rev.filter(|s| !s.trim().is_empty()) {
        Some(r) => Some(resolve_commit_sha(runner, &v, r)?),
        None => None,
    };
    let mut args = vec!["blame", "--line-porcelain", "-M"];
    if let Some(r) = resolved_rev.as_deref() {
        args.push(r);
    }
    args.push("--");
    args.push(rel_path);
    let mut opts = opt_env();
    opts.timeout_ms = Some(120_000);
    let out = runner.run(&v.path, &args, &opts)?.stdout;
    Ok(parse_blame_porcelain(&out))
}

pub fn get_reflog(runner: &GitRunner, repo_path: &str, limit: i64) -> Result<Vec<Value>, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let n = format!("{}", limit.max(1));
    let out = runner
        .run(
            &v.path,
            &["reflog", "-n", &n, "--format=%H%x1f%gd%x1f%gs%x1f%aI"],
            &opt_env(),
        )?
        .stdout;
    let mut entries = Vec::new();
    let mut idx = 0i64;
    for line in out.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\x1f').collect();
        let sha = f.first().copied().unwrap_or("");
        let selector = f.get(1).copied().unwrap_or("");
        let gs = f.get(2).copied().unwrap_or("");
        let date = f.get(3).copied().unwrap_or("");
        let (action, message) = match gs.split_once(": ") {
            Some((a, rest)) => (a, rest),
            None => (gs, ""),
        };
        entries.push(json!({
            "index": idx, "sha": sha, "selector": selector, "action": action, "message": message, "date": date
        }));
        idx += 1;
    }
    Ok(entries)
}

pub fn compare_refs(
    runner: &GitRunner,
    repo_path: &str,
    from: &str,
    to: &str,
) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let from = resolve_commit_sha(runner, &v, from)?;
    let to = resolve_commit_sha(runner, &v, to)?;
    let env = opt_env();
    let spec = format!("{from}..{to}");
    let log_out = runner
        .run(
            &v.path,
            &[
                "log",
                "-z",
                "--topo-order",
                "--format=%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b%x1f%G?",
                &spec,
            ],
            &env,
        )?
        .stdout;
    let commits = parse_commit_log(&log_out);
    let three = format!("{from}...{to}");
    let mut args: Vec<&str> = vec!["diff"];
    args.extend_from_slice(DIFF_FLAGS);
    args.push(&three);
    let mut diff_out = safe_stdout(runner, &v.path, &args, &env);
    if diff_out.trim().is_empty() {
        let mut args: Vec<&str> = vec!["diff"];
        args.extend_from_slice(DIFF_FLAGS);
        args.push(&from);
        args.push(&to);
        diff_out = safe_stdout(runner, &v.path, &args, &env);
    }
    let files = parse_unified_diff(&diff_out);
    Ok(
        json!({ "commits": commits, "files": files.iter().map(|f| serde_json::to_value(f).unwrap()).collect::<Vec<_>>() }),
    )
}

pub fn get_commit_details_public(
    runner: &GitRunner,
    repo_path: &str,
    sha: &str,
) -> Result<Value, GitError> {
    get_commit_details(runner, repo_path, sha)
}
