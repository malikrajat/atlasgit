use super::repository::{
    get_repo_snapshot, parse_refs, parse_remote_list, resolve_commit_sha, validate_repo,
    ValidatedRepo,
};
use super::runner::{GitError, GitRunner, RunOptions};
use crate::defaults::now_ms;
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};

pub const LOG_FIELDS: &str =
    "%H%x1f%P%x1f%an%x1f%ae%x1f%aI%x1f%cn%x1f%ce%x1f%cI%x1f%s%x1f%b%x1f%G?";
pub const REF_FORMAT: &str = "%(refname)%00%(objectname)%00%(objecttype)%00%(*objectname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(HEAD)%00%(contents:subject)%00%(taggerdate:iso-strict)%00%(creatordate:iso-strict)";

fn is_hex_sha(s: &str) -> bool {
    s.len() >= 7 && s.len() <= 64 && s.chars().all(|c| c.is_ascii_hexdigit())
}

pub fn parse_commit_log(stdout: &str) -> Vec<Value> {
    let mut commits = Vec::new();
    for rec in stdout.split('\0') {
        let trimmed = rec.trim_start_matches('\n');
        if trimmed.is_empty() {
            continue;
        }
        let f: Vec<&str> = trimmed.split('\x1f').collect();
        if f.len() < 10 {
            continue;
        }
        let sha = f[0].trim();
        if !is_hex_sha(sha) {
            continue;
        }
        let parent_raw = f[1].trim();
        let parents: Vec<&str> = if parent_raw.is_empty() {
            Vec::new()
        } else {
            parent_raw.split_whitespace().collect()
        };
        let body = f[9].trim_end().to_string();
        let sig = f.get(10).copied().unwrap_or("").trim();
        let mut obj = json!({
            "sha": sha,
            "parents": parents,
            "authorName": f[2],
            "authorEmail": f[3],
            "authorDate": f[4],
            "committerName": f[5],
            "committerEmail": f[6],
            "committerDate": f[7],
            "subject": f[8],
            "body": body,
            "decorations": []
        });
        if !sig.is_empty() {
            obj["signature"] = json!(sig);
        }
        commits.push(obj);
    }
    commits
}

pub struct Decorations {
    pub by_sha: HashMap<String, Vec<Value>>,
    pub stash_shas: HashSet<String>,
    pub head_sha: Option<String>,
}

fn safe_text(runner: &GitRunner, cwd: &str, args: &[&str]) -> String {
    runner
        .text(cwd, args, &RunOptions::default())
        .unwrap_or_default()
}

pub fn build_decorations(runner: &GitRunner, v: &ValidatedRepo) -> Decorations {
    let fmt = format!("--format={REF_FORMAT}");
    let (refs_out, stash_out, head_out, remotes_out) = std::thread::scope(|scope| {
        let p = v.path.as_str();
        let fmt_arg = fmt.as_str();
        let h_refs = scope.spawn(move || {
            safe_text(
                runner,
                p,
                &[
                    "for-each-ref",
                    fmt_arg,
                    "refs/heads",
                    "refs/remotes",
                    "refs/tags",
                ],
            )
        });
        let h_stash =
            scope.spawn(move || safe_text(runner, p, &["stash", "list", "--format=%gd%x00%H"]));
        let h_head = scope.spawn(move || safe_text(runner, p, &["rev-parse", "--verify", "HEAD"]));
        let h_remotes = scope.spawn(move || safe_text(runner, p, &["remote", "-v"]));
        (
            h_refs.join().unwrap_or_default(),
            h_stash.join().unwrap_or_default(),
            h_head.join().unwrap_or_default(),
            h_remotes.join().unwrap_or_default(),
        )
    });
    let remotes = parse_remote_list(&remotes_out);
    let (branches, tags) = parse_refs(&refs_out, &remotes);
    let mut by_sha: HashMap<String, Vec<Value>> = HashMap::new();
    fn add_deco(by_sha: &mut HashMap<String, Vec<Value>>, sha: &str, deco: Value) {
        let list = by_sha.entry(sha.to_string()).or_default();
        let dtype = deco["type"].as_str().unwrap_or("");
        let dfull = deco["fullName"].as_str().unwrap_or("");
        if !list
            .iter()
            .any(|d| d["type"].as_str() == Some(dtype) && d["fullName"].as_str() == Some(dfull))
        {
            list.push(deco);
        }
    }
    for b in &branches {
        let sha = b["sha"].as_str().unwrap_or("");
        let name = b["name"].as_str().unwrap_or("");
        let r#ref = b["ref"].as_str().unwrap_or("");
        if b["isRemote"].as_bool().unwrap_or(false) {
            let remote = b["remote"].as_str().unwrap_or("");
            let rb = b["remoteBranch"].as_str().unwrap_or(name);
            let seed = if remote.is_empty() {
                name.to_string()
            } else {
                format!("{remote}/{rb}")
            };
            add_deco(
                &mut by_sha,
                sha,
                json!({ "type": "remote", "name": name, "fullName": r#ref, "colorSeed": seed }),
            );
        } else if b["isCurrent"].as_bool().unwrap_or(false) {
            add_deco(
                &mut by_sha,
                sha,
                json!({ "type": "head", "name": name, "fullName": r#ref, "colorSeed": name, "isCurrent": true }),
            );
        } else {
            add_deco(
                &mut by_sha,
                sha,
                json!({ "type": "local", "name": name, "fullName": r#ref, "colorSeed": name }),
            );
        }
    }
    for t in &tags {
        let target = t["targetSha"].as_str().unwrap_or("");
        let name = t["name"].as_str().unwrap_or("");
        let r#ref = t["ref"].as_str().unwrap_or("");
        add_deco(
            &mut by_sha,
            target,
            json!({ "type": "tag", "name": name, "fullName": r#ref, "colorSeed": format!("tag:{name}") }),
        );
    }
    let mut stash_shas = HashSet::new();
    for line in stash_out.lines() {
        let line = line.trim_end_matches('\r');
        if line.trim().is_empty() {
            continue;
        }
        let mut it = line.split('\0');
        let selector = it.next().unwrap_or("");
        let sha = it.next().unwrap_or("");
        if sha.is_empty() {
            continue;
        }
        stash_shas.insert(sha.to_string());
        add_deco(
            &mut by_sha,
            sha,
            json!({ "type": "stash", "name": selector, "fullName": "refs/stash", "colorSeed": "stash" }),
        );
    }
    let head_sha = {
        let trimmed = head_out.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    };
    if let Some(hs) = &head_sha {
        let any_head = by_sha
            .values()
            .flatten()
            .any(|d| d["type"].as_str() == Some("head") && d["fullName"].as_str() == Some("HEAD"));
        let has_current = branches
            .iter()
            .any(|b| b["isCurrent"].as_bool().unwrap_or(false));
        if !any_head && !has_current {
            add_deco(
                &mut by_sha,
                hs,
                json!({ "type": "head", "name": "HEAD (detached)", "fullName": "HEAD", "colorSeed": "detached", "isCurrent": true }),
            );
        }
    }
    Decorations {
        by_sha,
        stash_shas,
        head_sha,
    }
}

pub fn parse_numstat_z(stdout: &str) -> Vec<Value> {
    let tokens: Vec<&str> = stdout.split('\0').collect();
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < tokens.len() {
        let rec = tokens[i];
        i += 1;
        if rec.is_empty() {
            continue;
        }
        let parts: Vec<&str> = rec.split('\t').collect();
        if parts.len() < 3 {
            continue;
        }
        let add_raw = parts[0];
        let del_raw = parts[1];
        let third = parts[2..].join("\t");
        let additions = if add_raw == "-" {
            0
        } else {
            add_raw.parse::<i64>().unwrap_or(0)
        };
        let deletions = if del_raw == "-" {
            0
        } else {
            del_raw.parse::<i64>().unwrap_or(0)
        };
        let binary = add_raw == "-" || del_raw == "-";
        if third.is_empty() {
            let old_path = tokens.get(i).copied().unwrap_or("").to_string();
            let new_path = tokens.get(i + 1).copied().unwrap_or(&old_path).to_string();
            i += 2;
            out.push(json!({
                "path": new_path,
                "origPath": old_path,
                "additions": additions,
                "deletions": deletions,
                "binary": binary
            }));
        } else {
            out.push(json!({
                "path": third,
                "additions": additions,
                "deletions": deletions,
                "binary": binary
            }));
        }
    }
    out
}

pub fn parse_name_status_z(stdout: &str) -> Vec<Value> {
    let tokens: Vec<&str> = stdout.split('\0').collect();
    let mut out = Vec::new();
    let mut i = 0usize;
    while i < tokens.len() {
        let code = tokens[i];
        i += 1;
        if code.is_empty() {
            continue;
        }
        let kind = match code.chars().next().unwrap_or('M') {
            'A' => "added",
            'D' => "deleted",
            'R' => "renamed",
            'C' => "copied",
            'T' => "typechange",
            'U' => "conflicted",
            _ => "modified",
        };
        if kind == "renamed" || kind == "copied" {
            let orig = tokens.get(i).copied().unwrap_or("").to_string();
            let path = tokens.get(i + 1).copied().unwrap_or(&orig).to_string();
            i += 2;
            out.push(json!({ "status": code, "kind": kind, "path": path, "origPath": orig }));
        } else {
            let path = tokens.get(i).copied().unwrap_or("").to_string();
            i += 1;
            out.push(json!({ "status": code, "kind": kind, "path": path }));
        }
    }
    out
}

fn opt_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}

pub fn get_graph(
    runner: &GitRunner,
    repo_path: &str,
    options: &Value,
    pre_validated: Option<&ValidatedRepo>,
) -> Result<Value, GitError> {
    let v = match pre_validated {
        Some(v) => v.clone(),
        None => validate_repo(runner, repo_path)?,
    };
    let limit = options["limit"].as_i64().unwrap_or(1500).clamp(1, 50000);
    let skip = options["skip"].as_i64().unwrap_or(0).max(0);
    let first_parent = options["firstParent"].as_bool().unwrap_or(false);
    let head_only = options["headOnly"].as_bool().unwrap_or(false);
    let all_refs = options["allRefs"].as_bool();
    let include_stash = options["includeStash"].as_bool();

    let (log_out, snapshot_res, deco, numstat) = std::thread::scope(|scope| {
        let r = runner;
        let vp = v.path.as_str();
        let h_log = scope.spawn(move || {
            let mut args: Vec<String> = vec![
                "log".into(),
                "-z".into(),
                "--topo-order".into(),
                format!("--max-count={}", limit + 1),
                format!("--skip={skip}"),
                format!("--format={LOG_FIELDS}"),
            ];
            if first_parent {
                args.push("--first-parent".into());
            }
            if head_only || all_refs == Some(false) {
                args.push("HEAD".into());
            } else if include_stash == Some(false) {
                args.push("--branches".into());
                args.push("--remotes".into());
                args.push("--tags".into());
                args.push("HEAD".into());
            } else {
                args.push("--all".into());
                args.push("HEAD".into());
            }
            let refs: Vec<&str> = args.iter().map(|s| s.as_str()).collect();
            let mut opts = RunOptions::env("GIT_OPTIONAL_LOCKS", "0");
            opts.timeout_ms = Some(120_000);
            r.run(vp, &refs, &opts)
                .map(|x| x.stdout)
                .unwrap_or_default()
        });
        let h_snap = scope.spawn(|| get_repo_snapshot(runner, &v.path, Some(&v)));
        let h_deco = scope.spawn(|| build_decorations(runner, &v));
        let h_numstat = scope.spawn(move || {
            let env = opt_env();
            let wt = r
                .run(vp, &["diff", "--numstat"], &env)
                .map(|x| x.stdout)
                .unwrap_or_default();
            let cached = r
                .run(vp, &["diff", "--cached", "--numstat"], &env)
                .map(|x| x.stdout)
                .unwrap_or_default();
            (wt, cached)
        });
        (
            h_log.join().unwrap_or_default(),
            h_snap
                .join()
                .unwrap_or_else(|_| Err(GitError::new("Snapshot thread panicked"))),
            h_deco.join().unwrap(),
            h_numstat.join().unwrap_or_default(),
        )
    });
    let snapshot = snapshot_res?;
    let mut commits = parse_commit_log(&log_out);
    let mut has_more = false;
    if commits.len() as i64 > limit {
        commits.truncate(limit as usize);
        has_more = true;
    }
    let order = |t: &str| -> i64 {
        match t {
            "head" => 0,
            "local" => 1,
            "remote" => 2,
            "tag" => 3,
            "stash" => 4,
            _ => 5,
        }
    };
    for c in commits.iter_mut() {
        let sha = c["sha"].as_str().unwrap_or("").to_string();
        let mut decos = deco.by_sha.get(&sha).cloned().unwrap_or_default();
        decos.sort_by(|a, b| {
            let ta = order(a["type"].as_str().unwrap_or(""));
            let tb = order(b["type"].as_str().unwrap_or(""));
            ta.cmp(&tb).then_with(|| {
                a["name"]
                    .as_str()
                    .unwrap_or("")
                    .cmp(b["name"].as_str().unwrap_or(""))
            })
        });
        c["decorations"] = Value::Array(decos);
        c["isStash"] = json!(deco.stash_shas.contains(&sha));
        c["isHead"] = json!(deco.head_sha.as_deref() == Some(sha.as_str()));
    }
    let mut additions = 0i64;
    let mut deletions = 0i64;
    for block in [&numstat.0, &numstat.1] {
        for line in block.lines() {
            let mut cols = line.split('\t');
            let a = cols.next().unwrap_or("");
            let d = cols.next().unwrap_or("");
            if cols.next().is_none() {
                continue;
            }
            if a != "-" {
                additions += a.parse::<i64>().unwrap_or(0);
            }
            if d != "-" {
                deletions += d.parse::<i64>().unwrap_or(0);
            }
        }
    }
    let parents: Vec<Value> = match snapshot["head"]["sha"].as_str() {
        Some(s) => vec![json!(s)],
        None => Vec::new(),
    };
    Ok(json!({
        "commits": commits,
        "totalLoaded": skip + commits.len() as i64,
        "hasMore": has_more,
        "headSha": deco.head_sha,
        "wip": {
            "parents": parents,
            "filesChanged": snapshot["files"].as_array().map(|a| a.len()).unwrap_or(0),
            "additions": additions,
            "deletions": deletions,
            "operationKind": snapshot["operation"]["kind"]
        }
    }))
}

pub fn get_commit_details(
    runner: &GitRunner,
    repo_path: &str,
    sha: &str,
) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit_sha(runner, &v, sha)?;
    let sha = resolved.as_str();
    let env = opt_env();
    let show_fmt = format!("--format={LOG_FIELDS}");
    let meta_out = runner.text(&v.path, &["show", "-s", &show_fmt, sha], &env)?;
    let commits = parse_commit_log(&format!("{meta_out}\0"));
    let c = commits
        .first()
        .cloned()
        .ok_or_else(|| GitError::new(format!("Commit not found: {sha}")))?;
    let parents = c["parents"].as_array().cloned().unwrap_or_default();
    let is_root = parents.is_empty();
    let numstat_cmd;
    let status_cmd;
    if is_root {
        numstat_cmd = vec![
            "show".to_string(),
            "--numstat".into(),
            "--format=".into(),
            "-M".into(),
            "-z".into(),
            sha.to_string(),
        ];
        status_cmd = vec![
            "show".to_string(),
            "--name-status".into(),
            "--format=".into(),
            "-M".into(),
            "-z".into(),
            sha.to_string(),
        ];
    } else {
        let base = format!("{sha}^1");
        numstat_cmd = vec![
            "diff".to_string(),
            "--numstat".into(),
            "-M".into(),
            "-z".into(),
            base.clone(),
            sha.to_string(),
        ];
        status_cmd = vec![
            "diff".to_string(),
            "--name-status".into(),
            "-M".into(),
            "-z".into(),
            base,
            sha.to_string(),
        ];
    }
    let nargs: Vec<&str> = numstat_cmd.iter().map(|s| s.as_str()).collect();
    let sargs: Vec<&str> = status_cmd.iter().map(|s| s.as_str()).collect();
    let numstat_out = runner.run(&v.path, &nargs, &env)?.stdout;
    let name_status_out = runner.run(&v.path, &sargs, &env)?.stdout;
    let stats = parse_numstat_z(&numstat_out);
    let statuses = parse_name_status_z(&name_status_out);
    let mut files: Vec<Value> = Vec::new();
    for s in &stats {
        let path = s["path"].as_str().unwrap_or("");
        let orig = s["origPath"].as_str();
        let st = statuses.iter().find(|x| x["path"].as_str() == Some(path));
        let kind = st
            .and_then(|x| x["kind"].as_str())
            .map(|k| k.to_string())
            .unwrap_or_else(|| {
                let adds = s["additions"].as_i64().unwrap_or(0);
                let dels = s["deletions"].as_i64().unwrap_or(0);
                if orig.is_some() {
                    "renamed".into()
                } else if adds > 0 && dels == 0 && is_root {
                    "added".into()
                } else {
                    "modified".into()
                }
            });
        let index_status = st
            .and_then(|x| x["status"].as_str())
            .filter(|v| !v.is_empty())
            .map(|v| v.chars().next().unwrap().to_string())
            .unwrap_or_else(|| match kind.as_str() {
                "added" => "A".into(),
                "deleted" => "D".into(),
                _ => "M".into(),
            });
        let mut f = json!({
            "path": path,
            "kind": kind,
            "indexStatus": index_status,
            "worktreeStatus": ".",
            "staged": false,
            "unstaged": false,
            "conflicted": false,
            "additions": s["additions"],
            "deletions": s["deletions"]
        });
        let orig_final = orig.or_else(|| st.and_then(|x| x["origPath"].as_str()));
        if let Some(op) = orig_final {
            f["origPath"] = json!(op);
        }
        if s["binary"].as_bool() == Some(true) {
            f["binary"] = json!(true);
        }
        files.push(f);
    }
    let notes = runner
        .text(&v.path, &["notes", "show", sha], &env)
        .map(|s| s.trim().to_string())
        .unwrap_or_default();
    let additions: i64 = files.iter().filter_map(|f| f["additions"].as_i64()).sum();
    let deletions: i64 = files.iter().filter_map(|f| f["deletions"].as_i64()).sum();
    let mut out = json!({
        "sha": c["sha"],
        "parents": parents,
        "authorName": c["authorName"],
        "authorEmail": c["authorEmail"],
        "authorDate": c["authorDate"],
        "committerName": c["committerName"],
        "committerEmail": c["committerEmail"],
        "committerDate": c["committerDate"],
        "subject": c["subject"],
        "body": c["body"],
        "files": files,
        "stats": {
            "filesChanged": files.len(),
            "additions": additions,
            "deletions": deletions
        }
    });
    if let Some(sig) = c.get("signature") {
        out["signature"] = sig.clone();
    }
    if !notes.is_empty() {
        out["notes"] = json!(notes);
    }
    let _ = Map::<String, Value>::new();
    Ok(out)
}

pub fn get_notes(runner: &GitRunner, repo_path: &str, sha: &str) -> Result<String, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let resolved = resolve_commit_sha(runner, &v, sha)?;
    runner.text(
        &v.path,
        &["notes", "show", &resolved],
        &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
    )
}

pub fn now_ms_public() -> i64 {
    now_ms()
}
