mod common;

use atlasgit_lib::defaults::new_id;
use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use atlasgit_lib::store::Store;
use common::*;
use serde_json::json;
use std::fs;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

fn bare_remote(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "atlasgit-push-remote-{}-{}",
        label,
        new_id("").replace(':', "-")
    ));
    fs::create_dir_all(&dir).unwrap();
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    runner
        .run(p, &["init", "--bare"], &RunOptions::default())
        .unwrap();
    runner
        .run(
            p,
            &["symbolic-ref", "HEAD", "refs/heads/main"],
            &RunOptions::default(),
        )
        .unwrap();
    dir
}

fn make_engine() -> (Arc<GitEngine>, Arc<Mutex<Store>>) {
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    (Arc::new(GitEngine::new_headless(store.clone())), store)
}

#[test]
fn git_askpass_serves_username_and_token_to_git_credential_prompts() {
    let helper = find_test_helper("askpass_helper");
    let auth_map = json!({
        "github.com": { "username": "x-access-token", "token": "gho_test_token" }
    });
    let mut cmd = Command::new("git");
    cmd.args(["credential", "fill"]);
    cmd.env("GIT_TERMINAL_PROMPT", "0");
    cmd.env("GIT_ASKPASS", helper.to_string_lossy().to_string());
    cmd.env("GIT_ASKPASS_REQUIRE", "force");
    cmd.env("ATLAS_GIT_AUTH", auth_map.to_string());
    // Disable system credential helpers so Git must ask the askpass helper.
    cmd.env("GIT_CONFIG_COUNT", "1");
    cmd.env("GIT_CONFIG_KEY_0", "credential.helper");
    cmd.env("GIT_CONFIG_VALUE_0", "");
    cmd.stdin(Stdio::piped());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    let mut child = cmd.spawn().expect("spawn git credential fill");
    {
        use std::io::Write;
        child
            .stdin
            .as_mut()
            .unwrap()
            .write_all(b"protocol=https\nhost=github.com\n\n")
            .unwrap();
    }
    let out = child.wait_with_output().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(
        out.status.success(),
        "git credential fill failed: {stdout}\n{stderr}"
    );
    assert!(
        stdout.contains("username=x-access-token"),
        "stdout: {stdout}"
    );
    assert!(
        stdout.contains("password=gho_test_token"),
        "stdout: {stdout}"
    );
}

#[test]
fn existing_clone_edit_stage_commit_and_push_updates_remote() {
    // Create a bare "GitHub-like" remote with one initial commit, then clone it locally the way a
    // user already has a repository on disk before opening atlasgit.
    let source = temp_repo("push-src");
    let runner = GitRunner::new("git");
    commit_file(&runner, &source, "README.md", "hello\n", "initial");
    let remote = bare_remote("clone");
    let src_path = source.to_str().unwrap();
    runner
        .run(
            src_path,
            &["remote", "add", "origin", remote.to_str().unwrap()],
            &RunOptions::default(),
        )
        .unwrap();
    runner
        .run(
            src_path,
            &["push", "-u", "origin", "main"],
            &RunOptions::default(),
        )
        .unwrap();

    let local = std::env::temp_dir().join(format!(
        "atlasgit-push-clone-{}",
        new_id("").replace(':', "-")
    ));
    runner
        .run(
            ".",
            &["clone", remote.to_str().unwrap(), local.to_str().unwrap()],
            &RunOptions::default(),
        )
        .unwrap();
    let lp = local.to_str().unwrap();

    let (engine, _store) = make_engine();
    // Open the local repository (what the folder picker does).
    let snap = engine.invoke(lp, "getState", &json!({})).unwrap();
    assert_eq!(snap["head"]["branch"], "main");
    assert_eq!(snap["ahead"], 0);

    // Edit a tracked file (unstaged), then stage all via the same command the UI uses.
    fs::write(local.join("README.md"), "hello\nfrom atlasgit\n").unwrap();
    let snap = engine.invoke(lp, "stageAll", &json!({})).unwrap();
    assert_eq!(snap["files"].as_array().unwrap().len(), 1);
    assert_eq!(snap["files"][0]["staged"], true);

    let committed = engine
        .invoke(
            lp,
            "commit",
            &json!({ "message": "feat: edit from atlasgit" }),
        )
        .unwrap();
    let sha = committed["sha"].as_str().unwrap().to_string();
    assert_eq!(committed["snapshot"]["ahead"], 1);
    assert_eq!(committed["snapshot"]["behind"], 0);

    // Push exactly like the composer's Commit & Push / banner Push now does.
    let pushed = engine
        .invoke(
            lp,
            "push",
            &json!({ "remote": "origin", "branch": "main", "setUpstream": false }),
        )
        .unwrap();
    assert_eq!(pushed["ahead"], 0);
    assert_eq!(pushed["behind"], 0);
    let remote_head = git_text(&runner, &remote, &["rev-parse", "refs/heads/main"]);
    assert_eq!(
        remote_head, sha,
        "remote main should point at the pushed commit"
    );
    assert_eq!(pushed["head"]["sha"], sha);

    let _ = fs::remove_dir_all(&local);
    let _ = fs::remove_dir_all(&source);
    let _ = fs::remove_dir_all(&remote);
}

#[test]
fn first_push_of_new_branch_sets_upstream_and_different_upstream_name_is_respected() {
    let (engine, _store) = make_engine();
    let runner = GitRunner::new("git");
    let remote = bare_remote("newbranch");
    let local = temp_repo("push-new");
    let lp = local.to_str().unwrap();
    // New repo with no commits yet: create the initial commit and push to the bare remote.
    runner
        .run(
            lp,
            &["remote", "add", "origin", remote.to_str().unwrap()],
            &RunOptions::default(),
        )
        .unwrap();
    fs::write(local.join("app.txt"), "v1\n").unwrap();
    engine.invoke(lp, "stageAll", &json!({})).unwrap();
    let c1 = engine
        .invoke(lp, "commit", &json!({ "message": "initial commit" }))
        .unwrap();
    let sha1 = c1["sha"].as_str().unwrap().to_string();

    // No upstream yet: pushActiveRepo passes the chosen remote + setUpstream=true.
    let p1 = engine
        .invoke(
            lp,
            "push",
            &json!({ "remote": "origin", "branch": "main", "setUpstream": true }),
        )
        .unwrap();
    assert_eq!(p1["ahead"], 0);
    assert_eq!(p1["head"]["upstream"], "origin/main");
    assert_eq!(
        git_text(&runner, &remote, &["rev-parse", "refs/heads/main"]),
        sha1
    );

    // Local branch tracks a differently named remote branch; pushing should update the tracked
    // branch instead of creating a new same-named remote branch.
    runner
        .run(
            lp,
            &["checkout", "-b", "local-work"],
            &RunOptions::default(),
        )
        .unwrap();
    runner
        .run(
            lp,
            &["branch", "--set-upstream-to=origin/main", "local-work"],
            &RunOptions::default(),
        )
        .unwrap();
    fs::write(local.join("app.txt"), "v2\n").unwrap();
    engine.invoke(lp, "stageAll", &json!({})).unwrap();
    let c2 = engine
        .invoke(lp, "commit", &json!({ "message": "second commit" }))
        .unwrap();
    let sha2 = c2["sha"].as_str().unwrap().to_string();
    let p2 = engine.invoke(lp, "push", &json!({ "remote": "origin", "branch": "local-work", "remoteBranch": "main", "setUpstream": false })).unwrap();
    assert_eq!(p2["ahead"], 0);
    assert_eq!(
        git_text(&runner, &remote, &["rev-parse", "refs/heads/main"]),
        sha2
    );
    let branches = git_text(&runner, &remote, &["branch", "--list"]);
    assert!(
        !branches.contains("local-work"),
        "should not create a differently named remote branch: {branches}"
    );

    let _ = fs::remove_dir_all(&local);
    let _ = fs::remove_dir_all(&remote);
}

#[test]
fn commit_uses_profile_identity_when_repo_has_no_git_user_config() {
    let (engine, store) = make_engine();
    {
        let st = store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap();
        let mut profile = st.get_profile(&pid).unwrap().unwrap();
        profile["authorName"] = json!("Profile Person");
        profile["authorEmail"] = json!("profile@example.test");
        st.update_profile(&profile).unwrap();
    }
    let local = temp_repo("push-identity");
    let lp = local.to_str().unwrap();
    let runner = GitRunner::new("git");
    // Remove repo-local identity so the commit only has atlasgit's profile/account identity to use.
    let _ = runner.run(
        lp,
        &["config", "--unset", "user.name"],
        &RunOptions::default().allow(&[0, 1, 5]),
    );
    let _ = runner.run(
        lp,
        &["config", "--unset", "user.email"],
        &RunOptions::default().allow(&[0, 1, 5]),
    );
    fs::write(local.join("file.txt"), "content\n").unwrap();
    engine.invoke(lp, "stageAll", &json!({})).unwrap();
    let res = engine
        .invoke(lp, "commit", &json!({ "message": "identity check" }))
        .unwrap();
    let sha = res["sha"].as_str().unwrap();
    let details = engine
        .invoke(lp, "getCommitDetails", &json!({ "sha": sha }))
        .unwrap();
    assert_eq!(details["authorName"], "Profile Person");
    assert_eq!(details["authorEmail"], "profile@example.test");
    let _ = fs::remove_dir_all(&local);
}

#[test]
fn push_tags_uses_configured_remote_and_pushes_tags() {
    let (engine, _store) = make_engine();
    let runner = GitRunner::new("git");
    let remote = bare_remote("tags");
    let local = temp_repo("push-tags");
    let lp = local.to_str().unwrap();
    runner
        .run(
            lp,
            &["remote", "add", "origin", remote.to_str().unwrap()],
            &RunOptions::default(),
        )
        .unwrap();
    fs::write(local.join("a.txt"), "a\n").unwrap();
    engine.invoke(lp, "stageAll", &json!({})).unwrap();
    engine
        .invoke(lp, "commit", &json!({ "message": "tag base" }))
        .unwrap();
    engine
        .invoke(
            lp,
            "push",
            &json!({ "remote": "origin", "branch": "main", "setUpstream": true }),
        )
        .unwrap();
    engine
        .invoke(
            lp,
            "createTag",
            &json!({ "name": "v1.0.0", "message": "release" }),
        )
        .unwrap();
    let snap = engine.invoke(lp, "pushTags", &json!({})).unwrap();
    assert_eq!(snap["head"]["branch"], "main");
    let out = runner
        .run(
            remote.to_str().unwrap(),
            &["tag", "--list"],
            &RunOptions::default(),
        )
        .unwrap();
    assert!(
        out.stdout.contains("v1.0.0"),
        "remote tags should contain v1.0.0: {}",
        out.stdout
    );
    let _ = fs::remove_dir_all(&local);
    let _ = fs::remove_dir_all(&remote);
}

#[test]
fn pull_and_push_edge_errors_are_actionable() {
    // Detached HEAD push is rejected by the rendering layer; repository with no remote fails clearly.
    let (engine, _store) = make_engine();
    let local = temp_repo("push-errors");
    let lp = local.to_str().unwrap();
    fs::write(local.join("a.txt"), "a\n").unwrap();
    engine.invoke(lp, "stageAll", &json!({})).unwrap();
    engine
        .invoke(lp, "commit", &json!({ "message": "base" }))
        .unwrap();
    let err = engine
        .invoke(
            lp,
            "push",
            &json!({ "branch": "main", "setUpstream": true }),
        )
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("remote"),
        "unexpected error: {err}"
    );
    let p = engine
        .invoke(
            lp,
            "push",
            &json!({ "remote": "missing", "branch": "main" }),
        )
        .unwrap_err();
    assert!(
        p.to_lowercase().contains("remote not found"),
        "unexpected error: {p}"
    );
    // Checkout detached then attempt push: frontend blocks it, backend must also refuse.
    let sha = git_text(&runner_for(), &local, &["rev-parse", "HEAD"]);
    engine
        .invoke(lp, "checkout", &json!({ "target": sha }))
        .unwrap();
    let d = engine
        .invoke(lp, "push", &json!({ "setUpstream": true }))
        .unwrap_err();
    assert!(d.contains("detached"), "unexpected error: {d}");
    let _ = fs::remove_dir_all(&local);
}

fn runner_for() -> GitRunner {
    GitRunner::new("git")
}
