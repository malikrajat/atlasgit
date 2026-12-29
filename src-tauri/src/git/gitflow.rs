use super::branching::validate_branch_name;
use super::repository::{get_repo_snapshot, validate_repo, ValidatedRepo};
use super::runner::{GitError, GitRunner, RunOptions};
use serde_json::{json, Value};
use std::fs;
use std::path::Path;

fn read_env() -> RunOptions {
    RunOptions::env("GIT_OPTIONAL_LOCKS", "0")
}
fn editor_env() -> RunOptions {
    RunOptions::env("GIT_EDITOR", "true")
}

pub fn default_gitflow() -> Value {
    json!({
        "main": "main",
        "develop": "develop",
        "featurePrefix": "feature/",
        "releasePrefix": "release/",
        "hotfixPrefix": "hotfix/",
        "versionTagPrefix": "v",
        "tagMessage": "Release {version}",
        "rebaseFeatureOnDevelop": false,
        "keepSubmodulesUpToDate": true
    })
}

fn conf_key(key: &str) -> &'static str {
    match key {
        "main" => "gitflow.branch.master",
        "develop" => "gitflow.branch.develop",
        "featurePrefix" => "gitflow.prefix.feature",
        "releasePrefix" => "gitflow.prefix.release",
        "hotfixPrefix" => "gitflow.prefix.hotfix",
        "versionTagPrefix" => "gitflow.prefix.versiontag",
        "tagMessage" => "gitflow.tag.message",
        "rebaseFeatureOnDevelop" => "atlasgit.gitflow.rebaseFeatureOnDevelop",
        "keepSubmodulesUpToDate" => "atlasgit.gitflow.keepSubmodulesUpToDate",
        _ => "",
    }
}

fn pending_path(git_dir: &str) -> String {
    Path::new(git_dir)
        .join("atlasgit-gitflow.json")
        .to_string_lossy()
        .to_string()
}

fn read_pending(git_dir: &str) -> Option<Value> {
    fs::read_to_string(pending_path(git_dir))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
}

fn save_pending(git_dir: &str, pending: &Value) {
    let _ = fs::write(pending_path(git_dir), pending.to_string());
}

fn clear_pending(git_dir: &str) {
    let _ = fs::remove_file(pending_path(git_dir));
}

fn local_branch_exists(runner: &GitRunner, v: &ValidatedRepo, name: &str) -> bool {
    let refname = format!("refs/heads/{name}");
    runner
        .run(
            &v.path,
            &["show-ref", "--verify", "--quiet", &refname],
            &read_env(),
        )
        .is_ok()
}

fn is_ancestor(runner: &GitRunner, v: &ValidatedRepo, ancestor: &str, descendant: &str) -> bool {
    let mut opts = read_env();
    opts.allow_exit_codes = vec![0, 1];
    runner
        .run(
            &v.path,
            &["merge-base", "--is-ancestor", ancestor, descendant],
            &opts,
        )
        .map(|r| r.exit_code == 0)
        .unwrap_or(false)
}

pub fn get_gitflow_config(runner: &GitRunner, v: &ValidatedRepo) -> (Value, bool) {
    let mut config = default_gitflow();
    let mut has_config = false;
    for key in [
        "main",
        "develop",
        "featurePrefix",
        "releasePrefix",
        "hotfixPrefix",
        "versionTagPrefix",
        "tagMessage",
        "rebaseFeatureOnDevelop",
        "keepSubmodulesUpToDate",
    ] {
        let cfg_key = conf_key(key);
        if let Ok(val) = runner.text(
            &v.path,
            &["config", "--local", "--get", cfg_key],
            &read_env(),
        ) {
            let val = val.trim();
            if !val.is_empty() {
                if key == "rebaseFeatureOnDevelop" || key == "keepSubmodulesUpToDate" {
                    config[key] = json!(val == "true");
                } else {
                    config[key] = json!(val);
                }
                has_config = true;
            }
        }
    }
    (config, has_config)
}

pub fn get_gitflow_status(runner: &GitRunner, repo_path: &str) -> Result<Value, GitError> {
    let v = validate_repo(runner, repo_path)?;
    let (config, has_config) = get_gitflow_config(runner, &v);
    let main = config["main"].as_str().unwrap_or("main").to_string();
    let develop = config["develop"].as_str().unwrap_or("develop").to_string();
    let main_exists = local_branch_exists(runner, &v, &main);
    let develop_exists = local_branch_exists(runner, &v, &develop);
    let out = runner
        .text(
            &v.path,
            &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
            &read_env(),
        )
        .unwrap_or_default();
    let names: Vec<&str> = out
        .lines()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .collect();
    let feature_prefix = config["featurePrefix"].as_str().unwrap_or("");
    let release_prefix = config["releasePrefix"].as_str().unwrap_or("");
    let hotfix_prefix = config["hotfixPrefix"].as_str().unwrap_or("");
    let strip_prefix = |n: &str, p: &str| -> String { n[p.len()..].to_string() };
    let features: Vec<String> = names
        .iter()
        .filter(|n| {
            !feature_prefix.is_empty()
                && n.starts_with(feature_prefix)
                && **n != develop
                && **n != main
        })
        .map(|n| strip_prefix(n, feature_prefix))
        .collect();
    let releases: Vec<String> = names
        .iter()
        .filter(|n| {
            !release_prefix.is_empty()
                && n.starts_with(release_prefix)
                && **n != develop
                && **n != main
        })
        .map(|n| strip_prefix(n, release_prefix))
        .collect();
    let hotfixes: Vec<String> = names
        .iter()
        .filter(|n| {
            !hotfix_prefix.is_empty()
                && n.starts_with(hotfix_prefix)
                && **n != develop
                && **n != main
        })
        .map(|n| strip_prefix(n, hotfix_prefix))
        .collect();
    let mut status = json!({
        "initialized": has_config && main_exists && develop_exists,
        "config": config,
        "branches": { "features": features, "releases": releases, "hotfixes": hotfixes }
    });
    if let Some(p) = read_pending(&v.git_dir) {
        status["pending"] = p;
    }
    Ok(status)
}

pub fn validate_gitflow_config(runner: &GitRunner, config: &Value) -> Result<(), GitError> {
    let main = config["main"].as_str().unwrap_or("");
    let develop = config["develop"].as_str().unwrap_or("");
    validate_branch_name(runner, main)?;
    validate_branch_name(runner, develop)?;
    if main == develop {
        return Err(GitError::new(
            "Main and develop branches must be different.",
        ));
    }
    for prefix_key in ["featurePrefix", "releasePrefix", "hotfixPrefix"] {
        let prefix = config[prefix_key].as_str().unwrap_or("");
        if prefix.is_empty()
            || prefix.chars().any(|c| c.is_whitespace())
            || prefix.starts_with('-')
            || prefix.starts_with('/')
            || prefix.contains("..")
        {
            return Err(GitError::new(format!(
                "Invalid Gitflow prefix: \"{prefix}\""
            )));
        }
        validate_branch_name(runner, &format!("{prefix}probe"))?;
    }
    let vprefix = config["versionTagPrefix"].as_str().unwrap_or("");
    if vprefix
        .chars()
        .any(|c| matches!(c, '~' | '^' | ':' | '?' | '*' | '[' | '\\') || c.is_whitespace())
    {
        return Err(GitError::new("Invalid version tag prefix"));
    }
    Ok(())
}

pub fn save_gitflow_config(
    runner: &GitRunner,
    repo_path: &str,
    config: &Value,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    validate_gitflow_config(runner, config)?;
    let tag_msg = config["tagMessage"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or("Release {version}");
    let pairs: Vec<(&str, String)> = vec![
        (
            conf_key("main"),
            config["main"].as_str().unwrap_or("main").to_string(),
        ),
        (
            conf_key("develop"),
            config["develop"].as_str().unwrap_or("develop").to_string(),
        ),
        (
            conf_key("featurePrefix"),
            config["featurePrefix"]
                .as_str()
                .unwrap_or("feature/")
                .to_string(),
        ),
        (
            conf_key("releasePrefix"),
            config["releasePrefix"]
                .as_str()
                .unwrap_or("release/")
                .to_string(),
        ),
        (
            conf_key("hotfixPrefix"),
            config["hotfixPrefix"]
                .as_str()
                .unwrap_or("hotfix/")
                .to_string(),
        ),
        (
            conf_key("versionTagPrefix"),
            config["versionTagPrefix"]
                .as_str()
                .unwrap_or("v")
                .to_string(),
        ),
        (conf_key("tagMessage"), tag_msg.to_string()),
        (
            conf_key("rebaseFeatureOnDevelop"),
            config["rebaseFeatureOnDevelop"]
                .as_bool()
                .unwrap_or(false)
                .to_string(),
        ),
        (
            conf_key("keepSubmodulesUpToDate"),
            config["keepSubmodulesUpToDate"]
                .as_bool()
                .unwrap_or(true)
                .to_string(),
        ),
    ];
    for (k, val) in pairs {
        runner.run(
            &v.path,
            &["config", "--local", k, &val],
            &RunOptions::default(),
        )?;
    }
    Ok(())
}

pub fn init_gitflow(runner: &GitRunner, repo_path: &str, config: &Value) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    save_gitflow_config(runner, &v.path, config)?;
    let main = config["main"].as_str().unwrap_or("main");
    let develop = config["develop"].as_str().unwrap_or("develop");
    if !local_branch_exists(runner, &v, main) {
        return Err(GitError::new(format!(
            "Main branch \"{main}\" does not exist."
        )));
    }
    if !local_branch_exists(runner, &v, develop) {
        runner.run(&v.path, &["branch", develop, main], &RunOptions::default())?;
    }
    Ok(())
}

pub fn start_gitflow(
    runner: &GitRunner,
    repo_path: &str,
    branch_type: &str,
    name: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let (config, _) = get_gitflow_config(runner, &v);
    let prefix = match branch_type {
        "feature" => config["featurePrefix"].as_str().unwrap_or("feature/"),
        "release" => config["releasePrefix"].as_str().unwrap_or("release/"),
        _ => config["hotfixPrefix"].as_str().unwrap_or("hotfix/"),
    };
    let base = if branch_type == "hotfix" {
        config["main"].as_str().unwrap_or("main")
    } else {
        config["develop"].as_str().unwrap_or("develop")
    };
    let clean_name = name.trim();
    if clean_name.is_empty() {
        return Err(GitError::new("Name is required"));
    }
    if clean_name.chars().any(|c| c.is_whitespace()) || clean_name.starts_with('-') {
        return Err(GitError::new(
            "Name cannot contain spaces or start with \"-\"",
        ));
    }
    let branch = if clean_name.starts_with(prefix) {
        clean_name.to_string()
    } else {
        format!("{prefix}{clean_name}")
    };
    validate_branch_name(runner, &branch)?;
    if local_branch_exists(runner, &v, &branch) {
        return Err(GitError::new(format!("Branch already exists: {branch}")));
    }
    if !local_branch_exists(runner, &v, base) {
        return Err(GitError::new(format!(
            "Base branch \"{base}\" does not exist. Initialize Gitflow first."
        )));
    }
    runner.run(
        &v.path,
        &["switch", "-c", &branch, base],
        &RunOptions::default(),
    )?;
    Ok(())
}

pub fn finish_gitflow(
    runner: &GitRunner,
    repo_path: &str,
    branch_type: &str,
    name: &str,
) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    let (config, _) = get_gitflow_config(runner, &v);
    let prefix = match branch_type {
        "feature" => config["featurePrefix"].as_str().unwrap_or("feature/"),
        "release" => config["releasePrefix"].as_str().unwrap_or("release/"),
        _ => config["hotfixPrefix"].as_str().unwrap_or("hotfix/"),
    };
    let clean_name = name
        .trim()
        .strip_prefix(prefix)
        .unwrap_or(name.trim())
        .to_string();
    let branch = format!("{prefix}{clean_name}");
    let mut pending = read_pending(&v.git_dir);
    if let Some(p) = &pending {
        if p["type"].as_str() != Some(branch_type) || p["branch"].as_str() != Some(branch.as_str())
        {
            return Err(GitError::new(format!(
                "Another Gitflow finish is pending for {}. Continue or abort it first.",
                p["branch"].as_str().unwrap_or("")
            )));
        }
    }
    if pending.is_none() {
        if !local_branch_exists(runner, &v, &branch) {
            return Err(GitError::new(format!("Branch not found: {branch}")));
        }
        let develop = config["develop"].as_str().unwrap_or("develop");
        if !local_branch_exists(runner, &v, develop) {
            return Err(GitError::new(format!(
                "Develop branch \"{develop}\" does not exist."
            )));
        }
        let steps: Vec<&str> = if branch_type == "feature" {
            if config["rebaseFeatureOnDevelop"].as_bool().unwrap_or(false) {
                vec!["rebase-feature", "merge-develop", "cleanup"]
            } else {
                vec!["merge-develop", "cleanup"]
            }
        } else {
            vec!["merge-main", "tag", "merge-develop", "cleanup"]
        };
        let version: Option<String> = if branch_type == "feature" {
            None
        } else {
            Some(clean_name.clone())
        };
        pending = Some(json!({
            "type": branch_type, "action": "finish", "branch": branch, "version": version, "config": config,
            "step": steps[0], "stepIndex": 0, "inProgress": false, "steps": steps
        }));
        save_pending(&v.git_dir, pending.as_ref().unwrap());
    }
    let mut pending = pending.unwrap();
    let steps: Vec<String> = pending["steps"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|s| s.as_str().map(|x| x.to_string()))
                .collect()
        })
        .unwrap_or_else(|| {
            if branch_type == "feature" {
                vec!["merge-develop".into(), "cleanup".into()]
            } else {
                vec![
                    "merge-main".into(),
                    "tag".into(),
                    "merge-develop".into(),
                    "cleanup".into(),
                ]
            }
        });
    let env_editor = editor_env();
    let develop_name = config["develop"].as_str().unwrap_or("develop").to_string();
    let main_name = config["main"].as_str().unwrap_or("main").to_string();
    let version_tag_prefix = config["versionTagPrefix"]
        .as_str()
        .unwrap_or("v")
        .to_string();
    let tag_message = config["tagMessage"]
        .as_str()
        .unwrap_or("Release {version}")
        .to_string();

    let mut guard = 0;
    while (pending["stepIndex"].as_i64().unwrap_or(0) as usize) < steps.len() && guard < 20 {
        guard += 1;
        let index = pending["stepIndex"].as_i64().unwrap_or(0) as usize;
        let step = steps[index].clone();
        pending["step"] = json!(step);
        let mut snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
        let in_progress = pending["inProgress"].as_bool().unwrap_or(false);

        if snap["operation"]["kind"].as_str() == Some("rebase") && in_progress {
            if snap["operation"]["conflicts"]
                .as_array()
                .map(|a| !a.is_empty())
                .unwrap_or(false)
            {
                return Err(GitError::new(
                    "Resolve all rebase conflicts and stage them before continuing.",
                ));
            }
            let mut ropts = env_editor.clone();
            ropts.timeout_ms = Some(300_000);
            runner.run(&v.path, &["rebase", "--continue"], &ropts)?;
            snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
            if snap["operation"]["kind"].as_str() == Some("rebase") {
                return Err(GitError::new(
                    "Rebase stopped again. Resolve remaining conflicts and continue.",
                ));
            }
            pending["stepIndex"] = json!(index + 1);
            pending["inProgress"] = json!(false);
            save_pending(&v.git_dir, &pending);
            continue;
        }
        if snap["operation"]["kind"].as_str() == Some("merge") && in_progress {
            if snap["operation"]["conflicts"]
                .as_array()
                .map(|a| !a.is_empty())
                .unwrap_or(false)
            {
                return Err(GitError::new(
                    "Resolve all merge conflicts and stage them before continuing.",
                ));
            }
            runner.run(&v.path, &["commit", "--no-edit"], &env_editor)?;
            snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
            if snap["operation"]["kind"].as_str() == Some("merge") {
                return Err(GitError::new("Merge could not be completed."));
            }
            pending["stepIndex"] = json!(index + 1);
            pending["inProgress"] = json!(false);
            save_pending(&v.git_dir, &pending);
            continue;
        }
        if !snap["operation"]["kind"].is_null() && !in_progress {
            return Err(GitError::new(format!(
                "A {} operation is already in progress. Finish or abort it first.",
                snap["operation"]["kind"].as_str().unwrap_or("")
            )));
        }

        if step == "rebase-feature" {
            runner.run(&v.path, &["switch", &branch], &RunOptions::default())?;
            pending["inProgress"] = json!(true);
            save_pending(&v.git_dir, &pending);
            let mut ropts = env_editor.clone();
            ropts.timeout_ms = Some(300_000);
            runner.run(&v.path, &["rebase", &develop_name], &ropts)?;
            pending["stepIndex"] = json!(index + 1);
            pending["inProgress"] = json!(false);
            save_pending(&v.git_dir, &pending);
            continue;
        }

        if step == "merge-main" || step == "merge-develop" {
            let target = if step == "merge-main" {
                &main_name
            } else {
                &develop_name
            };
            let source = if step == "merge-develop" && branch_type != "feature" {
                &main_name
            } else {
                &branch
            };
            if !local_branch_exists(runner, &v, target) {
                return Err(GitError::new(format!(
                    "Target branch \"{target}\" does not exist."
                )));
            }
            if is_ancestor(runner, &v, source, target) {
                pending["stepIndex"] = json!(index + 1);
                pending["inProgress"] = json!(false);
                save_pending(&v.git_dir, &pending);
                continue;
            }
            runner.run(&v.path, &["switch", target], &RunOptions::default())?;
            pending["inProgress"] = json!(true);
            save_pending(&v.git_dir, &pending);
            let mut ropts = env_editor.clone();
            ropts.timeout_ms = Some(300_000);
            runner.run(
                &v.path,
                &[
                    "merge",
                    "--no-ff",
                    "-m",
                    &format!("Merge branch '{source}' into {target}"),
                    source,
                ],
                &ropts,
            )?;
            pending["stepIndex"] = json!(index + 1);
            pending["inProgress"] = json!(false);
            save_pending(&v.git_dir, &pending);
            continue;
        }

        if step == "tag" {
            let version = pending["version"]
                .as_str()
                .unwrap_or(&clean_name)
                .to_string();
            let tag = format!("{version_tag_prefix}{version}");
            let message = tag_message.replace("{version}", &version);
            if runner
                .run(
                    &v.path,
                    &[
                        "rev-parse",
                        "--verify",
                        "--quiet",
                        &format!("refs/tags/{tag}"),
                    ],
                    &read_env(),
                )
                .is_ok()
            {
                return Err(GitError::new(format!("Tag already exists: {tag}")));
            }
            runner.run(
                &v.path,
                &["tag", "-a", &tag, "-m", &message, &main_name],
                &env_editor,
            )?;
            pending["stepIndex"] = json!(index + 1);
            save_pending(&v.git_dir, &pending);
            continue;
        }

        if step == "cleanup" {
            if local_branch_exists(runner, &v, &branch) {
                runner.run(
                    &v.path,
                    &["branch", "-d", "--", &branch],
                    &RunOptions::default(),
                )?;
            }
            clear_pending(&v.git_dir);
            return Ok(());
        }
        return Err(GitError::new(format!("Unknown Gitflow step: {step}")));
    }
    Err(GitError::new(
        "Gitflow finish did not reach a terminal state.",
    ))
}

pub fn abort_gitflow(runner: &GitRunner, repo_path: &str) -> Result<(), GitError> {
    let v = validate_repo(runner, repo_path)?;
    if read_pending(&v.git_dir).is_none() {
        return Err(GitError::new("No pending Gitflow action to abort."));
    }
    let snap = get_repo_snapshot(runner, &v.path, Some(&v))?;
    if snap["operation"]["kind"].as_str() == Some("merge") {
        runner.run(&v.path, &["merge", "--abort"], &editor_env())?;
    } else if snap["operation"]["kind"].as_str() == Some("rebase") {
        runner.run(&v.path, &["rebase", "--abort"], &editor_env())?;
    }
    clear_pending(&v.git_dir);
    Ok(())
}
