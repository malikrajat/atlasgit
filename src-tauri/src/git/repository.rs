use super::runner::{GitError, GitRunner, RunOptions};
use crate::defaults::now_ms;
use serde_json::{json, Value};
use std::fs;
use std::path::{Component, Path, PathBuf};

#[derive(Clone, Debug)]
pub struct ValidatedRepo {
    pub path: String,
    pub git_dir: String,
    pub common_dir: String,
    pub bare: bool,
}

fn is_hex_object_id(s: &str) -> bool {
    (s.len() == 40 || s.len() == 64) && s.chars().all(|c| c.is_ascii_hexdigit())
}

/// Validates a user-supplied revision before resolving it. Rejects option-like values and
/// control/whitespace characters so revision inputs can never be interpreted as Git options.
pub fn resolve_commit_sha(
    runner: &GitRunner,
    v: &ValidatedRepo,
    rev: &str,
) -> Result<String, GitError> {
    let r = rev.trim();
    if r.is_empty()
        || r.starts_with('-')
        || r.len() > 256
        || r.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err(GitError::new(format!("Invalid revision: {rev}")));
    }
    let spec = format!("{r}^{{commit}}");
    let out = runner
        .text(
            &v.path,
            &[
                "rev-parse",
                "--verify",
                "--quiet",
                "--end-of-options",
                &spec,
            ],
            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
        )
        .map_err(|_| GitError::new(format!("Unknown revision: {rev}")))?;
    let sha = out.trim().to_string();
    if !is_hex_object_id(&sha) {
        return Err(GitError::new(format!("Unknown revision: {rev}")));
    }
    Ok(sha)
}

pub fn strip_extended_prefix(s: &str) -> String {
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s.to_string()
    }
}

pub fn normalize_path(p: &str) -> String {
    let replaced = if cfg!(windows) {
        p.replace('/', "\\")
    } else {
        p.to_string()
    };
    let path = Path::new(&replaced);
    let mut out: Vec<Component> = Vec::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if matches!(out.last(), Some(Component::Normal(_))) {
                    out.pop();
                } else if !matches!(out.last(), Some(Component::RootDir | Component::Prefix(_))) {
                    out.push(comp);
                }
            }
            other => out.push(other),
        }
    }
    let joined: PathBuf = out.iter().collect();
    let s = joined.to_string_lossy().to_string();
    if s.is_empty() {
        replaced
    } else {
        s
    }
}

pub fn real_path(p: &str) -> String {
    fs::canonicalize(p)
        .map(|c| strip_extended_prefix(&c.to_string_lossy()))
        .unwrap_or_else(|_| normalize_path(p))
}

pub fn resolve_against(base: &str, p: &str) -> String {
    let pb = Path::new(p);
    if pb.is_absolute() {
        normalize_path(p)
    } else {
        normalize_path(&Path::new(base).join(pb).to_string_lossy())
    }
}

pub fn resolve_repo_path(repo_root: &str, rel: &str) -> Result<String, String> {
    let target = Path::new(repo_root).join(rel);
    let root = Path::new(repo_root);
    let normalized = normalize_path(&target.to_string_lossy());
    // Validate lexically that the result stays inside the repository.
    let root_norm = normalize_path(&root.to_string_lossy());
    let root_cmp = if cfg!(windows) {
        root_norm.to_lowercase()
    } else {
        root_norm.clone()
    };
    let target_cmp = if cfg!(windows) {
        normalized.to_lowercase()
    } else {
        normalized.clone()
    };
    if target_cmp != root_cmp
        && !target_cmp.starts_with(&(root_cmp.clone() + if cfg!(windows) { "\\" } else { "/" }))
    {
        return Err("Path escapes the repository".to_string());
    }
    // Symlink hardening: resolve the target (or its nearest existing ancestor) and
    // require the canonical destination to stay inside the canonical repository root.
    // This blocks a symlinked directory inside the repo from escaping writes/deletes.
    let root_canon = fs::canonicalize(root)
        .map(|c| strip_extended_prefix(&c.to_string_lossy()))
        .unwrap_or(root_cmp.clone());
    let root_canon_cmp = if cfg!(windows) {
        root_canon.to_lowercase()
    } else {
        root_canon.clone()
    };
    let mut probe = PathBuf::from(&normalized);
    loop {
        match fs::canonicalize(&probe) {
            Ok(resolved) => {
                let resolved = strip_extended_prefix(&resolved.to_string_lossy());
                let resolved_cmp = if cfg!(windows) {
                    resolved.to_lowercase()
                } else {
                    resolved.clone()
                };
                if resolved_cmp != root_canon_cmp
                    && !resolved_cmp.starts_with(
                        &(root_canon_cmp.clone() + if cfg!(windows) { "\\" } else { "/" }),
                    )
                {
                    return Err(
                        "Path resolves outside the repository (symbolic link escape blocked)"
                            .to_string(),
                    );
                }
                break;
            }
            Err(_) => {
                if fs::symlink_metadata(&probe)
                    .map(|m| m.file_type().is_symlink())
                    .unwrap_or(false)
                {
                    return Err("Path contains an unresolved symbolic link".to_string());
                }
                match probe.parent() {
                    Some(parent) if parent != probe.as_path() => probe = parent.to_path_buf(),
                    _ => return Err("Path could not be resolved inside the repository".to_string()),
                }
            }
        }
    }
    Ok(normalized)
}

fn unquote_git_path(p: &str) -> String {
    let trimmed = p.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        let inner = &trimmed[1..trimmed.len() - 1];
        let mut out = String::new();
        let mut chars = inner.chars();
        while let Some(c) = chars.next() {
            if c == '\\' {
                match chars.next() {
                    Some('n') => out.push('\n'),
                    Some('t') => out.push('\t'),
                    Some('r') => out.push('\r'),
                    Some('"') => out.push('"'),
                    Some('\\') => out.push('\\'),
                    Some(other) => {
                        out.push('\\');
                        out.push(other);
                    }
                    None => out.push('\\'),
                }
            } else {
                out.push(c);
            }
        }
        out
    } else {
        trimmed.to_string()
    }
}

static EMPTY_RUN: RunOptions = RunOptions {
    input: None,
    env: Vec::new(),
    allow_exit_codes: Vec::new(),
    timeout_ms: None,
    max_buffer: None,
};

fn safe(runner: &GitRunner, cwd: &str, args: &[&str], allow: &[i32]) -> String {
    let mut opts = RunOptions::default();
    opts.env.push(("GIT_OPTIONAL_LOCKS".into(), "0".into()));
    opts.allow_exit_codes = allow.to_vec();
    match runner.run(cwd, args, &opts) {
        Ok(r) => r.stdout,
        Err(_) => String::new(),
    }
}

pub fn validate_repo(runner: &GitRunner, input_path: &str) -> Result<ValidatedRepo, GitError> {
    if input_path.trim().is_empty() {
        return Err(GitError::new("Repository path is empty"));
    }
    let abs = std::path::absolute(input_path)
        .map(|p| strip_extended_prefix(&p.to_string_lossy()))
        .unwrap_or_else(|_| normalize_path(input_path));
    if !Path::new(&abs).exists() {
        return Err(GitError::new(format!("Path does not exist: {abs}")));
    }
    if !Path::new(&abs).is_dir() {
        return Err(GitError::new(format!("Path is not a directory: {abs}")));
    }
    let mut probe = abs.clone();
    if Path::new(&probe).file_name().and_then(|s| s.to_str()) == Some(".git") {
        if let Some(parent) = Path::new(&probe).parent() {
            probe = parent.to_string_lossy().to_string();
        }
    }
    let default_opts = RunOptions::default();
    let is_bare = runner
        .text(
            &probe,
            &["rev-parse", "--is-bare-repository"],
            &default_opts,
        )?
        .trim()
        == "true";
    let mut root = probe.clone();
    if !is_bare {
        if let Ok(top) = runner.text(&probe, &["rev-parse", "--show-toplevel"], &default_opts) {
            let top = top.trim().to_string();
            if !top.is_empty() {
                root = normalize_path(&top);
            }
        }
    }
    root = real_path(&root);
    let git_dir_raw = runner
        .text(&root, &["rev-parse", "--git-dir"], &default_opts)?
        .trim()
        .to_string();
    let common_raw = runner
        .text(&root, &["rev-parse", "--git-common-dir"], &default_opts)?
        .trim()
        .to_string();
    let git_dir = real_path(&resolve_against(&root, &git_dir_raw));
    let common_dir = real_path(&resolve_against(&root, &common_raw));
    Ok(ValidatedRepo {
        path: root,
        git_dir,
        common_dir,
        bare: is_bare,
    })
}

fn kind_from_xy(x: &str, y: &str) -> &'static str {
    let xy = format!("{x}{y}");
    if xy == "??" {
        return "untracked";
    }
    if x == "U" || y == "U" || xy == "AA" || xy == "DD" {
        return "conflicted";
    }
    if x == "R" || y == "R" {
        return "renamed";
    }
    if x == "C" || y == "C" {
        return "copied";
    }
    if x == "A" || y == "A" {
        return "added";
    }
    if x == "D" || y == "D" {
        return "deleted";
    }
    if x == "T" || y == "T" {
        return "typechange";
    }
    "modified"
}

#[allow(clippy::too_many_arguments)] // Mirrors the structured `git status` entry fields.
fn file_change(
    path: &str,
    orig_path: Option<&str>,
    kind: &str,
    index_status: &str,
    worktree_status: &str,
    conflicted: bool,
    staged_override: Option<bool>,
    unstaged_override: Option<bool>,
) -> Value {
    let staged =
        staged_override.unwrap_or(!conflicted && index_status != "." && index_status != "?");
    let unstaged = unstaged_override.unwrap_or(!conflicted && worktree_status != ".");
    let mut obj = json!({
        "path": path,
        "kind": kind,
        "indexStatus": index_status,
        "worktreeStatus": worktree_status,
        "staged": staged,
        "unstaged": unstaged,
        "conflicted": conflicted
    });
    if let Some(op) = orig_path {
        if !op.is_empty() {
            obj["origPath"] = Value::String(op.to_string());
        }
    }
    obj
}

/// Parse `git status --porcelain=v2 --branch -z --untracked-files=all`.
pub fn parse_porcelain_v2(stdout: &str) -> (Value, Vec<Value>) {
    let tokens: Vec<&str> = stdout.split('\0').collect();
    let mut oid = String::new();
    let mut head_name = String::new();
    let mut upstream: Option<String> = None;
    let mut ahead: i64 = 0;
    let mut behind: i64 = 0;
    let mut files: Vec<Value> = Vec::new();
    let mut i = 0usize;
    while i < tokens.len() {
        let tok = tokens[i];
        i += 1;
        if tok.is_empty() {
            continue;
        }
        if let Some(rest) = tok.strip_prefix("# ") {
            if let Some(v) = rest.strip_prefix("branch.oid ") {
                oid = v.trim().to_string();
            } else if let Some(v) = rest.strip_prefix("branch.head ") {
                head_name = v.trim().to_string();
            } else if let Some(v) = rest.strip_prefix("branch.upstream ") {
                upstream = Some(v.trim().to_string());
            } else if let Some(v) = rest.strip_prefix("branch.ab ") {
                let parts = v.split_whitespace();
                for p in parts {
                    if let Some(n) = p.strip_prefix('+') {
                        ahead = n.parse().unwrap_or(0);
                    } else if let Some(n) = p.strip_prefix('-') {
                        behind = n.parse().unwrap_or(0);
                    }
                }
            }
            continue;
        }
        let mut chars = tok.chars();
        let kind_char = chars.next().unwrap_or(' ');
        let rest: String = chars.collect();
        match kind_char {
            '1' => {
                let parts: Vec<&str> = rest.split(' ').collect();
                // parts[0] is empty (space after '1'); XY at parts[1]; path at parts[8..]
                let xy = parts.get(1).copied().unwrap_or("..");
                let x = xy
                    .chars()
                    .next()
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| ".".into());
                let y = xy
                    .chars()
                    .nth(1)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| ".".into());
                let path = parts.iter().skip(8).copied().collect::<Vec<_>>().join(" ");
                let kind = kind_from_xy(&x, &y);
                let conflicted = kind == "conflicted";
                files.push(file_change(
                    &path, None, kind, &x, &y, conflicted, None, None,
                ));
            }
            '2' => {
                let parts: Vec<&str> = rest.split(' ').collect();
                let xy = parts.get(1).copied().unwrap_or("..");
                let x = xy
                    .chars()
                    .next()
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| ".".into());
                let y = xy
                    .chars()
                    .nth(1)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| ".".into());
                let path = parts.iter().skip(9).copied().collect::<Vec<_>>().join(" ");
                let orig = tokens.get(i).copied().unwrap_or("");
                if i < tokens.len() {
                    i += 1;
                }
                let kind = kind_from_xy(&x, &y);
                let conflicted = kind == "conflicted";
                files.push(file_change(
                    &path,
                    Some(orig),
                    kind,
                    &x,
                    &y,
                    conflicted,
                    None,
                    None,
                ));
            }
            'u' => {
                let parts: Vec<&str> = rest.split(' ').collect();
                let xy = parts.get(1).copied().unwrap_or("UU");
                let path = parts.iter().skip(10).copied().collect::<Vec<_>>().join(" ");
                let x = xy
                    .chars()
                    .next()
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "U".into());
                let y = xy
                    .chars()
                    .nth(1)
                    .map(|c| c.to_string())
                    .unwrap_or_else(|| "U".into());
                files.push(file_change(
                    &path,
                    None,
                    "conflicted",
                    &x,
                    &y,
                    true,
                    Some(false),
                    Some(false),
                ));
            }
            '?' => {
                let path = rest.strip_prefix(' ').unwrap_or(&rest).to_string();
                files.push(file_change(
                    &path,
                    None,
                    "untracked",
                    "?",
                    "?",
                    false,
                    Some(false),
                    Some(true),
                ));
            }
            _ => {}
        }
    }
    let head = if oid.is_empty() || oid == "(initial)" {
        let mut h = json!({ "type": "unborn", "ahead": 0, "behind": 0 });
        if !head_name.is_empty() && head_name != "(detached)" {
            h["branch"] = Value::String(head_name.clone());
        }
        h
    } else if head_name == "(detached)" {
        json!({ "type": "detached", "sha": oid, "ahead": ahead, "behind": behind, "upstream": upstream })
    } else {
        json!({ "type": "branch", "branch": head_name, "sha": oid, "ahead": ahead, "behind": behind, "upstream": upstream })
    };
    files.sort_by(|a, b| {
        let ca = a["conflicted"].as_bool().unwrap_or(false);
        let cb = b["conflicted"].as_bool().unwrap_or(false);
        cb.cmp(&ca).then_with(|| {
            a["path"]
                .as_str()
                .unwrap_or("")
                .cmp(b["path"].as_str().unwrap_or(""))
        })
    });
    (head, files)
}

pub fn parse_remote_list(stdout: &str) -> Vec<Value> {
    let mut order: Vec<String> = Vec::new();
    let mut map: std::collections::HashMap<String, (String, String)> =
        std::collections::HashMap::new();
    for raw in stdout.lines() {
        let line = raw.trim_end();
        if line.is_empty() {
            continue;
        }
        let Some((left, kind_part)) = line.rsplit_once(" (") else {
            continue;
        };
        let kind = kind_part.trim_end_matches(')');
        if kind != "fetch" && kind != "push" {
            continue;
        }
        let Some((name, url)) = left.split_once('\t') else {
            continue;
        };
        let entry = map.entry(name.to_string()).or_insert_with(|| {
            order.push(name.to_string());
            (String::new(), String::new())
        });
        if kind == "fetch" {
            entry.0 = url.to_string();
        } else {
            entry.1 = url.to_string();
        }
    }
    let mut out: Vec<Value> = order
        .into_iter()
        .map(|name| {
            let (fetch, push) = map.get(&name).cloned().unwrap_or_default();
            json!({ "name": name, "fetchUrl": fetch, "pushUrl": if push.is_empty() { map.get(&name).map(|x| x.0.clone()).unwrap_or_default() } else { push } })
        })
        .collect();
    out.sort_by(|a, b| {
        a["name"]
            .as_str()
            .unwrap_or("")
            .cmp(b["name"].as_str().unwrap_or(""))
    });
    out
}

pub fn parse_track(track: &str) -> (i64, i64, bool) {
    if track.is_empty() {
        return (0, 0, false);
    }
    if track.contains("gone") {
        return (0, 0, true);
    }
    let parse_num = |key: &str| -> i64 {
        track
            .find(key)
            .and_then(|idx| {
                track[idx + key.len()..]
                    .split(|c: char| !c.is_ascii_digit())
                    .next()
            })
            .and_then(|s| s.parse().ok())
            .unwrap_or(0)
    };
    (parse_num("ahead "), parse_num("behind "), false)
}

const REF_FORMAT: &str = "%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)%00%(contents:subject)%00%(taggerdate:iso-strict)%00%(creatordate:iso-strict)";

pub fn parse_refs(stdout: &str, remotes: &[Value]) -> (Vec<Value>, Vec<Value>) {
    let mut branches: Vec<Value> = Vec::new();
    let mut tags: Vec<Value> = Vec::new();
    let mut remote_names: Vec<String> = remotes
        .iter()
        .filter_map(|r| r["name"].as_str().map(|s| s.to_string()))
        .collect();
    remote_names.sort_by_key(|s| std::cmp::Reverse(s.len()));
    for line in stdout.split('\n') {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\0').collect();
        let get = |i: usize| f.get(i).copied().unwrap_or("");
        let refname = get(0);
        if refname.is_empty() {
            continue;
        }
        let sha = get(1);
        let object_type = get(2);
        let peeled = get(3);
        let upstream = get(4);
        let track = get(5);
        let head_mark = get(6);
        let subject = get(7);
        let tagger_date = get(8);
        let creator_date = get(9);
        if let Some(name) = refname.strip_prefix("refs/heads/") {
            let is_current = head_mark == "*";
            let (ahead, behind, gone) = parse_track(track);
            let mut obj = json!({
                "name": name,
                "ref": refname,
                "sha": sha,
                "isCurrent": is_current,
                "isRemote": false,
                "ahead": ahead,
                "behind": behind
            });
            if !upstream.is_empty() {
                obj["upstream"] = json!(upstream);
            }
            if !track.is_empty() {
                obj["trackStatus"] = json!(track);
            }
            if gone {
                obj["isGone"] = json!(true);
            }
            if !subject.is_empty() {
                obj["subject"] = json!(subject);
            }
            if !creator_date.is_empty() {
                obj["date"] = json!(creator_date);
            }
            branches.push(obj);
        } else if let Some(rest) = refname.strip_prefix("refs/remotes/") {
            if rest.ends_with("/HEAD") {
                continue;
            }
            let remote = remote_names
                .iter()
                .find(|r| rest == r.as_str() || rest.starts_with(&format!("{r}/")))
                .cloned();
            let remote_branch = remote
                .as_ref()
                .map(|r| rest[r.len() + 1..].to_string())
                .unwrap_or_else(|| rest.to_string());
            let mut obj = json!({
                "name": rest,
                "ref": refname,
                "sha": sha,
                "isCurrent": false,
                "isRemote": true,
                "remoteBranch": if remote_branch.is_empty() { rest.to_string() } else { remote_branch },
                "ahead": 0,
                "behind": 0
            });
            if let Some(r) = remote {
                obj["remote"] = json!(r);
            }
            if !subject.is_empty() {
                obj["subject"] = json!(subject);
            }
            if !creator_date.is_empty() {
                obj["date"] = json!(creator_date);
            }
            branches.push(obj);
        } else if let Some(name) = refname.strip_prefix("refs/tags/") {
            let annotated = object_type == "tag";
            let target_sha = if annotated && !peeled.is_empty() {
                peeled
            } else {
                sha
            };
            let mut obj = json!({
                "name": name,
                "ref": refname,
                "sha": sha,
                "targetSha": target_sha,
                "annotated": annotated,
            });
            if annotated && !subject.is_empty() {
                obj["message"] = json!(subject);
            }
            let date = if !tagger_date.is_empty() {
                tagger_date
            } else {
                creator_date
            };
            if !date.is_empty() {
                obj["date"] = json!(date);
            }
            tags.push(obj);
        }
    }
    branches.sort_by(|a, b| {
        let ar = a["isRemote"].as_bool().unwrap_or(false);
        let br = b["isRemote"].as_bool().unwrap_or(false);
        if ar != br {
            return if ar {
                std::cmp::Ordering::Greater
            } else {
                std::cmp::Ordering::Less
            };
        }
        let ac = a["isCurrent"].as_bool().unwrap_or(false);
        let bc = b["isCurrent"].as_bool().unwrap_or(false);
        if ac != bc {
            return if ac {
                std::cmp::Ordering::Less
            } else {
                std::cmp::Ordering::Greater
            };
        }
        a["name"]
            .as_str()
            .unwrap_or("")
            .cmp(b["name"].as_str().unwrap_or(""))
    });
    tags.sort_by(|a, b| {
        a["name"]
            .as_str()
            .unwrap_or("")
            .cmp(b["name"].as_str().unwrap_or(""))
    });
    (branches, tags)
}

pub fn parse_stash_list(stdout: &str) -> Vec<Value> {
    let mut stashes: Vec<Value> = Vec::new();
    for line in stdout.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let f: Vec<&str> = line.split('\0').collect();
        let selector = f.first().copied().unwrap_or("");
        let sha = f.get(1).copied().unwrap_or("");
        let ct = f.get(2).copied().unwrap_or("");
        let gs = f.get(3).copied().unwrap_or("");
        let Some(inner) = selector
            .strip_prefix("stash@{")
            .and_then(|s| s.strip_suffix('}'))
        else {
            continue;
        };
        let Ok(index) = inner.parse::<i64>() else {
            continue;
        };
        if sha.is_empty() {
            continue;
        }
        let raw = gs.to_string();
        let mut branch: Option<String> = None;
        let mut description = raw.clone();
        for prefix in ["WIP on ", "On "] {
            if let Some(rest) = raw.strip_prefix(prefix) {
                if let Some((br, desc)) = rest.split_once(": ") {
                    branch = Some(br.to_string());
                    description = desc.to_string();
                    break;
                }
            }
        }
        let mut obj = json!({
            "index": index,
            "sha": sha,
            "message": description,
            "description": description
        });
        if let Some(b) = branch {
            obj["branch"] = json!(b);
        }
        if let Ok(ct_num) = ct.trim().parse::<i64>() {
            if ct_num > 0 {
                obj["timestamp"] = json!(ct_num * 1000);
            }
        }
        stashes.push(obj);
    }
    stashes.sort_by_key(|s| s["index"].as_i64().unwrap_or(0));
    stashes
}

pub fn parse_worktrees(stdout: &str) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut cur: Option<serde_json::Map<String, Value>> = None;
    let mut index = 0usize;
    let push = |cur: &mut Option<serde_json::Map<String, Value>>,
                out: &mut Vec<Value>,
                idx: &mut usize| {
        if let Some(map) = cur.take() {
            let Some(path_val) = map
                .get("path")
                .and_then(|v| v.as_str())
                .map(|s| s.to_string())
            else {
                return;
            };
            let mut obj = map;
            obj.insert(
                "bare".into(),
                json!(obj.get("bare").and_then(|v| v.as_bool()).unwrap_or(false)),
            );
            obj.insert(
                "detached".into(),
                json!(obj
                    .get("detached")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)),
            );
            obj.insert("isMain".into(), json!(*idx == 0));
            obj.insert("missing".into(), json!(!Path::new(&path_val).exists()));
            out.push(Value::Object(obj));
            *idx += 1;
        }
    };
    for raw in stdout.lines() {
        let line = raw.trim_end_matches('\r');
        if line.trim().is_empty() {
            push(&mut cur, &mut out, &mut index);
            continue;
        }
        if let Some(rest) = line.strip_prefix("worktree ") {
            push(&mut cur, &mut out, &mut index);
            let mut map = serde_json::Map::new();
            map.insert("path".into(), json!(normalize_path(rest)));
            cur = Some(map);
        } else if let Some(map) = cur.as_mut() {
            if let Some(v) = line.strip_prefix("HEAD ") {
                map.insert("head".into(), json!(v.trim()));
            } else if let Some(v) = line.strip_prefix("branch ") {
                let branch = v.trim().trim_start_matches("refs/heads/");
                map.insert("branch".into(), json!(branch));
            } else if line == "bare" {
                map.insert("bare".into(), json!(true));
            } else if line == "detached" {
                map.insert("detached".into(), json!(true));
            } else if let Some(v) = line.strip_prefix("locked") {
                let reason = v.trim();
                map.insert(
                    "locked".into(),
                    json!(if reason.is_empty() { "locked" } else { reason }),
                );
            } else if let Some(v) = line.strip_prefix("prunable") {
                let reason = v.trim();
                map.insert(
                    "prunable".into(),
                    json!(if reason.is_empty() {
                        "prunable"
                    } else {
                        reason
                    }),
                );
            }
        }
    }
    push(&mut cur, &mut out, &mut index);
    out
}

pub fn parse_submodule_config(stdout: &str, status_stdout: &str) -> Vec<Value> {
    let mut map: std::collections::HashMap<String, Value> = std::collections::HashMap::new();
    for raw in stdout.lines() {
        let line = raw.trim_end_matches('\r');
        if !line.starts_with("submodule.") {
            continue;
        }
        for key in ["path", "url", "branch"] {
            let marker = format!(".{key} ");
            if let Some(idx) = line.rfind(&marker) {
                let name = &line["submodule.".len()..idx];
                let value = line[idx + marker.len()..].trim().to_string();
                if name.is_empty() {
                    continue;
                }
                let entry = map
                    .entry(name.to_string())
                    .or_insert_with(|| json!({ "name": name, "path": "", "url": "" }));
                entry[key] = json!(value);
            }
        }
    }
    let mut list: Vec<Value> = map
        .into_values()
        .filter(|s| !s["path"].as_str().unwrap_or("").is_empty())
        .collect();
    for raw in status_stdout.lines() {
        let line = raw.trim_end_matches('\r');
        if line.len() < 8 {
            continue;
        }
        let flag = line.chars().next().unwrap_or(' ');
        let rest = &line[1..];
        let rest = rest.strip_prefix(' ').unwrap_or(rest);
        if let Some((sha, path_raw)) = rest.split_once(' ') {
            if sha.len() < 4 || !sha.chars().all(|c| c.is_ascii_hexdigit()) {
                continue;
            }
            let path = match path_raw.find(" (") {
                Some(idx) => &path_raw[..idx],
                None => path_raw,
            };
            if let Some(item) = list.iter_mut().find(|s| s["path"].as_str() == Some(path)) {
                item["sha"] = json!(sha);
                item["status"] = json!(match flag {
                    ' ' => "up-to-date",
                    '+' => "different-commit",
                    '-' => "not-initialized",
                    _ => "conflict",
                });
            }
        }
    }
    list.sort_by(|a, b| {
        a["path"]
            .as_str()
            .unwrap_or("")
            .cmp(b["path"].as_str().unwrap_or(""))
    });
    list
}

fn read_if_exists(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok()
}

fn first_line(s: Option<String>) -> Option<String> {
    s.and_then(|v| {
        v.lines()
            .next()
            .map(|l| l.trim_end_matches('\r').to_string())
    })
    .filter(|s| !s.is_empty())
}

pub fn derive_operation(git_dir: &str, files: &[Value]) -> Value {
    let conflicts: Vec<Value> = files
        .iter()
        .filter(|f| f["conflicted"].as_bool().unwrap_or(false))
        .filter_map(|f| f["path"].as_str().map(|s| json!(s)))
        .collect();
    let conflict_count = conflicts.len();
    let base = |kind: Value| {
        let mut map = serde_json::Map::new();
        map.insert("kind".into(), kind);
        map.insert("conflicts".into(), Value::Array(conflicts.clone()));
        map.insert("totalConflicts".into(), json!(conflict_count));
        map
    };
    let dir = Path::new(git_dir);
    let rebase_merge = dir.join("rebase-merge").exists();
    let rebase_apply = dir.join("rebase-apply").exists();
    let merge_head = read_if_exists(&dir.join("MERGE_HEAD"))
        .and_then(|s| s.split_whitespace().next().map(|x| x.to_string()));
    let cherry_head = read_if_exists(&dir.join("CHERRY_PICK_HEAD"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let revert_head = read_if_exists(&dir.join("REVERT_HEAD"))
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());
    let bisect_log = dir.join("BISECT_LOG").exists();
    let sequencer_todo = dir.join("sequencer").join("todo").exists();

    if rebase_merge || rebase_apply {
        let rdir = dir.join(if rebase_merge {
            "rebase-merge"
        } else {
            "rebase-apply"
        });
        let head_name = read_if_exists(&rdir.join("head-name"))
            .map(|s| s.trim().trim_start_matches("refs/heads/").to_string());
        let onto = read_if_exists(&rdir.join("onto"))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let step: i64 = read_if_exists(&rdir.join("msgnum"))
            .or_else(|| read_if_exists(&rdir.join("next")))
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0);
        let total: i64 = read_if_exists(&rdir.join("end"))
            .or_else(|| read_if_exists(&rdir.join("last")))
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0);
        let is_apply = rebase_apply && !rdir.join("rebasing").exists();
        let mut map = base(json!("rebase"));
        if let Some(h) = head_name {
            map.insert("rebaseHeadName".into(), json!(h));
        }
        if let Some(o) = onto {
            map.insert("rebaseOnto".into(), json!(o));
        }
        if step > 0 {
            map.insert("rebaseStep".into(), json!(step));
        }
        if total > 0 {
            map.insert("rebaseTotal".into(), json!(total));
        }
        let default_msg = if is_apply {
            "Rebase/am in progress"
        } else {
            "Rebase in progress"
        };
        map.insert(
            "message".into(),
            json!(first_line(read_if_exists(&dir.join("MERGE_MSG")))
                .unwrap_or_else(|| default_msg.to_string())),
        );
        map.insert("canContinue".into(), json!(conflict_count == 0));
        map.insert("canSkip".into(), json!(true));
        map.insert("canAbort".into(), json!(true));
        return Value::Object(map);
    }
    if let Some(mh) = merge_head {
        let mut map = base(json!("merge"));
        map.insert("mergeHead".into(), json!(mh));
        map.insert(
            "message".into(),
            json!(first_line(read_if_exists(&dir.join("MERGE_MSG")))
                .unwrap_or_else(|| "Merge in progress".into())),
        );
        map.insert("canContinue".into(), json!(conflict_count == 0));
        map.insert("canSkip".into(), json!(false));
        map.insert("canAbort".into(), json!(true));
        return Value::Object(map);
    }
    if let Some(ch) = cherry_head {
        let mut map = base(json!("cherry-pick"));
        map.insert("cherryPickHead".into(), json!(ch));
        map.insert(
            "message".into(),
            json!(first_line(read_if_exists(&dir.join("MERGE_MSG")))
                .unwrap_or_else(|| "Cherry-pick in progress".into())),
        );
        map.insert(
            "canContinue".into(),
            json!(conflict_count == 0 || sequencer_todo),
        );
        map.insert("canSkip".into(), json!(true));
        map.insert("canAbort".into(), json!(true));
        return Value::Object(map);
    }
    if let Some(rh) = revert_head {
        let mut map = base(json!("revert"));
        map.insert("revertHead".into(), json!(rh));
        map.insert(
            "message".into(),
            json!(first_line(read_if_exists(&dir.join("MERGE_MSG")))
                .unwrap_or_else(|| "Revert in progress".into())),
        );
        map.insert(
            "canContinue".into(),
            json!(conflict_count == 0 || sequencer_todo),
        );
        map.insert("canSkip".into(), json!(true));
        map.insert("canAbort".into(), json!(true));
        return Value::Object(map);
    }
    if bisect_log {
        let mut map = base(json!("bisect"));
        map.insert("message".into(), json!("Bisect in progress"));
        map.insert("canContinue".into(), json!(false));
        map.insert("canSkip".into(), json!(true));
        map.insert("canAbort".into(), json!(true));
        return Value::Object(map);
    }
    if sequencer_todo {
        let mut map = base(json!("cherry-pick"));
        map.insert("message".into(), json!("Sequencer in progress"));
        map.insert("canContinue".into(), json!(conflict_count == 0));
        map.insert("canSkip".into(), json!(true));
        map.insert("canAbort".into(), json!(true));
        return Value::Object(map);
    }
    let mut map = base(Value::Null);
    map.insert("canContinue".into(), json!(false));
    map.insert("canSkip".into(), json!(false));
    map.insert("canAbort".into(), json!(false));
    Value::Object(map)
}

pub fn get_repo_snapshot(
    runner: &GitRunner,
    repo_path: &str,
    pre_validated: Option<&ValidatedRepo>,
) -> Result<Value, GitError> {
    let validated = match pre_validated {
        Some(v) => v.clone(),
        None => validate_repo(runner, repo_path)?,
    };
    let path = validated.path.clone();
    let bare = validated.bare;
    let has_gitmodules = Path::new(&path).join(".gitmodules").exists();

    // Run the independent read-only probes on scoped threads.
    let (
        status_out,
        refs_out,
        remotes_out,
        stash_out,
        worktree_out,
        submodule_cfg_out,
        submodule_status_out,
        shallow_out,
        lfs_version_out,
        lfs_config_out,
        hooks_path_out,
    ) = std::thread::scope(|scope| {
        let p = validated.path.as_str();
        let h_status = scope.spawn(move || {
            if bare {
                String::new()
            } else {
                safe(
                    runner,
                    p,
                    &[
                        "status",
                        "--porcelain=v2",
                        "--branch",
                        "-z",
                        "--untracked-files=all",
                    ],
                    &[0],
                )
            }
        });
        let h_refs = scope.spawn(move || {
            let fmt = format!("--format={REF_FORMAT}");
            safe(
                runner,
                p,
                &[
                    "for-each-ref",
                    &fmt,
                    "refs/heads",
                    "refs/remotes",
                    "refs/tags",
                ],
                &[0],
            )
        });
        let h_remotes = scope.spawn(move || safe(runner, p, &["remote", "-v"], &[0]));
        let h_stash = scope.spawn(move || {
            if bare {
                String::new()
            } else {
                safe(
                    runner,
                    p,
                    &["stash", "list", "--format=%gd%x00%H%x00%ct%x00%gs"],
                    &[0],
                )
            }
        });
        let h_worktrees =
            scope.spawn(move || safe(runner, p, &["worktree", "list", "--porcelain"], &[0]));
        let h_sub_cfg = scope.spawn(move || {
            if has_gitmodules {
                safe(
                    runner,
                    p,
                    &[
                        "config",
                        "-f",
                        ".gitmodules",
                        "--get-regexp",
                        "^submodule\\..*\\.(path|url|branch)$",
                    ],
                    &[0, 1, 128],
                )
            } else {
                String::new()
            }
        });
        let h_sub_status = scope.spawn(move || {
            if has_gitmodules {
                safe(
                    runner,
                    p,
                    &["submodule", "status", "--recursive"],
                    &[0, 1, 128],
                )
            } else {
                String::new()
            }
        });
        let h_shallow =
            scope.spawn(move || safe(runner, p, &["rev-parse", "--is-shallow-repository"], &[0]));
        let h_lfs_version = scope.spawn(move || {
            let mut opts = RunOptions {
                timeout_ms: Some(5000),
                ..Default::default()
            };
            opts.env.push(("GIT_OPTIONAL_LOCKS".into(), "0".into()));
            runner
                .run(p, &["lfs", "version"], &opts)
                .map(|r| r.stdout.trim().to_string())
                .unwrap_or_default()
        });
        let h_lfs_config =
            scope.spawn(move || safe(runner, p, &["config", "--get", "filter.lfs.clean"], &[0]));
        let h_hooks =
            scope.spawn(move || safe(runner, p, &["config", "--get", "core.hooksPath"], &[0]));
        (
            h_status.join().unwrap_or_default(),
            h_refs.join().unwrap_or_default(),
            h_remotes.join().unwrap_or_default(),
            h_stash.join().unwrap_or_default(),
            h_worktrees.join().unwrap_or_default(),
            h_sub_cfg.join().unwrap_or_default(),
            h_sub_status.join().unwrap_or_default(),
            h_shallow.join().unwrap_or_default(),
            h_lfs_version.join().unwrap_or_default(),
            h_lfs_config.join().unwrap_or_default(),
            h_hooks.join().unwrap_or_default(),
        )
    });

    let (head, files) = if bare {
        let head_ref = safe(
            runner,
            &path,
            &["symbolic-ref", "--quiet", "--short", "HEAD"],
            &[0],
        );
        let head_sha = safe(runner, &path, &["rev-parse", "--verify", "HEAD"], &[0]);
        let hr = head_ref.trim();
        let hs = head_sha.trim();
        let head = if !hr.is_empty() && !hs.is_empty() {
            json!({ "type": "branch", "branch": hr, "sha": hs, "ahead": 0, "behind": 0 })
        } else {
            json!({ "type": "unborn", "ahead": 0, "behind": 0 })
        };
        (head, Vec::<Value>::new())
    } else {
        parse_porcelain_v2(&status_out)
    };

    let remotes = parse_remote_list(&remotes_out);
    let (mut branches, tags) = parse_refs(&refs_out, &remotes);
    if bare && head["type"] == "branch" {
        if let Some(hb) = head["branch"].as_str() {
            for b in branches.iter_mut() {
                if b["isRemote"].as_bool() == Some(false) && b["name"].as_str() == Some(hb) {
                    b["isCurrent"] = json!(true);
                }
            }
        }
    }
    let stashes = parse_stash_list(&stash_out);
    let worktrees = parse_worktrees(&worktree_out);
    let submodules = parse_submodule_config(&submodule_cfg_out, &submodule_status_out);
    let operation = if bare {
        json!({ "kind": Value::Null, "conflicts": [], "totalConflicts": 0, "canContinue": false, "canSkip": false, "canAbort": false })
    } else {
        derive_operation(&validated.git_dir, &files)
    };
    let lfs_available = !lfs_version_out.is_empty();
    let lfs = json!({
        "available": lfs_available,
        "version": if lfs_available { Some(lfs_version_out.as_str()) } else { None },
        "installed": !lfs_config_out.trim().is_empty()
    });
    let current = branches
        .iter()
        .find(|b| b["isCurrent"].as_bool().unwrap_or(false));
    let ahead = current.and_then(|b| b["ahead"].as_i64()).unwrap_or(0);
    let behind = current.and_then(|b| b["behind"].as_i64()).unwrap_or(0);

    let name = Path::new(&path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(&path)
        .to_string();
    let hooks_path = if hooks_path_out.trim().is_empty() {
        Path::new(&validated.common_dir)
            .join("hooks")
            .to_string_lossy()
            .to_string()
    } else {
        hooks_path_out.trim().to_string()
    };
    let is_empty = head["type"] == "unborn" && branches.is_empty() && files.is_empty();
    let last_modified_at = latest_modified_ms(&path, &files).unwrap_or(0);
    let detached_head = if head["type"] == "detached" {
        head["sha"].as_str().map(|s| json!(s))
    } else {
        None
    };
    let mut snap = json!({
        "path": path,
        "name": name,
        "gitDir": validated.git_dir,
        "commonDir": validated.common_dir,
        "bare": bare,
        "shallow": shallow_out.trim() == "true",
        "head": head,
        "files": files,
        "branches": branches,
        "remotes": remotes,
        "tags": tags,
        "stashes": stashes,
        "worktrees": worktrees,
        "submodules": submodules,
        "operation": operation,
        "lfs": lfs,
        "hooksPath": hooks_path,
        "isEmpty": is_empty,
        "ahead": ahead,
        "behind": behind,
        "lastModifiedAt": last_modified_at,
        "updatedAt": now_ms(),
        "_run_opts": null
    });
    if let Some(d) = detached_head {
        snap["detachedHead"] = d;
    }
    snap.as_object_mut().unwrap().remove("_run_opts");
    Ok(snap)
}

fn summary_file_counts(files: &[Value]) -> (i64, i64, i64, i64) {
    let (mut staged, mut unstaged, mut untracked, mut conflicted) = (0i64, 0i64, 0i64, 0i64);
    for f in files {
        if f["conflicted"].as_bool().unwrap_or(false) {
            conflicted += 1;
            continue;
        }
        if f["kind"].as_str() == Some("untracked") {
            untracked += 1;
            continue;
        }
        if f["staged"].as_bool().unwrap_or(false) {
            staged += 1;
        }
        if f["unstaged"].as_bool().unwrap_or(false) {
            unstaged += 1;
        }
    }
    (staged, unstaged, untracked, conflicted)
}

/// Newest modification time among the changed files in the working tree.
/// Used by the repository listing to keep recently modified repositories at the
/// top of their status group without needing an extra Git command.
fn latest_modified_ms(repo_path: &str, files: &[Value]) -> Option<i64> {
    let mut latest: Option<i64> = None;
    for f in files {
        let Some(rel) = f["path"].as_str() else {
            continue;
        };
        if rel.is_empty() {
            continue;
        }
        let abs = Path::new(repo_path).join(rel);
        let Ok(meta) = fs::metadata(&abs) else {
            continue;
        };
        let Ok(modified) = meta.modified() else {
            continue;
        };
        let Ok(dur) = modified.duration_since(std::time::UNIX_EPOCH) else {
            continue;
        };
        let ms = dur.as_millis() as i64;
        latest = Some(latest.map_or(ms, |cur| cur.max(ms)));
    }
    latest
}

fn summary_json(
    path: &str,
    head: &Value,
    files: &[Value],
    remotes: &[Value],
    operation: &Value,
    upstream_gone: bool,
    last_modified_at: Option<i64>,
) -> Value {
    let head_type = head["type"].as_str().unwrap_or("unborn");
    let branch = head["branch"].as_str().unwrap_or("");
    let current_branch = if head_type == "detached" {
        "detached HEAD".to_string()
    } else {
        branch.to_string()
    };
    let (staged, unstaged, untracked, conflicted) = summary_file_counts(files);
    let remote_url = remotes
        .iter()
        .find_map(|r| r["fetchUrl"].as_str())
        .unwrap_or("");
    let op_kind = operation["kind"].as_str().unwrap_or("");
    json!({
        "name": Path::new(path).file_name().and_then(|s| s.to_str()).unwrap_or(path),
        "currentBranch": current_branch,
        "dirty": !files.is_empty(),
        "fileCount": files.len(),
        "stagedCount": staged,
        "unstagedCount": unstaged,
        "untrackedCount": untracked,
        "conflictedCount": conflicted,
        "ahead": head["ahead"].as_i64().unwrap_or(0),
        "behind": head["behind"].as_i64().unwrap_or(0),
        "upstream": head["upstream"].as_str().unwrap_or(""),
        "upstreamGone": upstream_gone,
        "operationKind": op_kind,
        "hasRemote": !remotes.is_empty(),
        "remoteUrl": remote_url,
        "headType": head_type,
        "lastModifiedAt": last_modified_at.unwrap_or(0)
    })
}

fn summary_from_snapshot(snap: &Value) -> Value {
    let files = snap["files"]
        .as_array()
        .map(|v| v.as_slice())
        .unwrap_or(&[]);
    let remotes = snap["remotes"]
        .as_array()
        .map(|v| v.as_slice())
        .unwrap_or(&[]);
    let upstream_gone = snap["branches"]
        .as_array()
        .and_then(|a| {
            a.iter().find(|b| {
                b["isCurrent"].as_bool() == Some(true) && b["isRemote"].as_bool() != Some(true)
            })
        })
        .and_then(|b| b["isGone"].as_bool())
        .unwrap_or(false);
    let last_modified_at = snap["lastModifiedAt"]
        .as_i64()
        .filter(|v| *v > 0)
        .or_else(|| latest_modified_ms(snap["path"].as_str().unwrap_or(""), files));
    summary_json(
        snap["path"].as_str().unwrap_or(""),
        &snap["head"],
        files,
        remotes,
        &snap["operation"],
        upstream_gone,
        last_modified_at,
    )
}

/// Fast repository status probe used by the home dashboard / repository list. It avoids the heavier
/// full snapshot probes (refs, tags, stashes, submodules, worktrees) and only runs `status`, `remote`
/// and an optional upstream-existence check. Returns the canonical validated repository and summary fields.
pub fn get_repo_summary(
    runner: &GitRunner,
    repo_path: &str,
) -> Result<(ValidatedRepo, Value), GitError> {
    let validated = validate_repo(runner, repo_path)?;
    if validated.bare {
        let snap = get_repo_snapshot(runner, &validated.path, Some(&validated))?;
        return Ok((validated, summary_from_snapshot(&snap)));
    }
    let mut opts = RunOptions::default();
    opts.env.push(("GIT_OPTIONAL_LOCKS".into(), "0".into()));
    let status = runner.run(
        &validated.path,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=normal",
        ],
        &opts,
    )?;
    let (head, files) = parse_porcelain_v2(&status.stdout);
    let mut ropts = RunOptions::default();
    ropts.env.push(("GIT_OPTIONAL_LOCKS".into(), "0".into()));
    let remotes_out = runner
        .run(&validated.path, &["remote", "-v"], &ropts)
        .map(|r| r.stdout)
        .unwrap_or_default();
    let remotes = parse_remote_list(&remotes_out);
    let operation = derive_operation(&validated.git_dir, &files);
    let upstream = head["upstream"].as_str().unwrap_or("");
    let upstream_gone = if head["type"].as_str() == Some("branch") && upstream.contains('/') {
        let refname = format!("refs/remotes/{upstream}");
        runner
            .run(
                &validated.path,
                &["show-ref", "--verify", "--quiet", &refname],
                &RunOptions::default(),
            )
            .is_err()
    } else {
        false
    };
    let last_modified_at = latest_modified_ms(&validated.path, &files);
    let summary = summary_json(
        &validated.path,
        &head,
        &files,
        &remotes,
        &operation,
        upstream_gone,
        last_modified_at,
    );
    Ok((validated, summary))
}

pub fn get_conflicted_files(runner: &GitRunner, repo_path: &str) -> Result<Vec<String>, GitError> {
    let out = runner.text(
        repo_path,
        &["diff", "--name-only", "--diff-filter=U", "-z"],
        &EMPTY_RUN,
    )?;
    Ok(out
        .split('\0')
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .collect())
}

pub fn unquote_path_public(p: &str) -> String {
    unquote_git_path(p)
}
