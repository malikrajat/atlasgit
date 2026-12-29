mod common;

use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::runner::GitRunner;
use atlasgit_lib::services::agents::AgentService;
use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::store::Store;
use common::*;
use serde_json::{json, Value};
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn session_of(agents: &AgentService, sid: &str) -> Value {
    agents
        .invoke("listSessions", &json!({}))
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == sid)
        .cloned()
        .unwrap_or(Value::Null)
}

fn buffer_of(agents: &AgentService, sid: &str) -> String {
    agents
        .invoke("getBuffer", &json!({ "sessionId": sid }))
        .unwrap()
        .as_str()
        .unwrap_or("")
        .to_string()
}

fn norm(s: &str) -> String {
    s.replace('\\', "/")
}

#[test]
fn agent_session_pty_lifecycle_with_custom_command() {
    let helper = find_test_helper("fake_agent");
    let custom_cmd = format!("\"{}\"", norm(&helper.to_string_lossy()));
    let dir = temp_repo("agent");
    let runner = GitRunner::new("git");
    commit_file(&runner, &dir, "README.md", "hello\n", "chore: init");
    let p = dir.to_str().unwrap().to_string();

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    // Short worktrees root keeps the PTY line with the worktree path below the 120-column wrap width.
    let wt_root =
        std::env::temp_dir().join(format!("agwt-{}", &atlasgit_lib::defaults::new_id("")[..8]));
    fs::create_dir_all(&wt_root).unwrap();
    let agents = AgentService::new(
        store.clone(),
        git.clone(),
        wt_root.to_string_lossy().to_string(),
        logger.clone(),
    );

    // Custom command detection reports the executable as installed.
    let detections = agents.invoke("detect", &json!({})).unwrap();
    assert!(
        detections
            .as_array()
            .unwrap()
            .iter()
            .any(|d| d["kind"] == "claude"),
        "default detections present"
    );

    // ---- Create session: creates worktree + branch and starts the custom agent in a real PTY ----
    let session = agents
        .invoke(
            "createSession",
            &json!({
                "repoPath": p, "branch": "agent/fake", "baseBranch": "main", "agentKind": "custom",
                "customCommand": custom_cmd, "setupCommands": ["echo SETUP_OK"]
            }),
        )
        .unwrap();
    let sid = session["id"].as_str().unwrap().to_string();
    assert_eq!(session["branch"], "agent/fake");
    assert_eq!(session["agentKind"], "custom");
    assert_eq!(session["baseBranch"], "main");
    let wt = session["worktreePath"].as_str().unwrap().to_string();
    assert!(
        Path::new(&wt).exists(),
        "worktree directory should exist at {wt}"
    );
    assert_eq!(
        git_text(
            &runner,
            Path::new(&wt),
            &["rev-parse", "--abbrev-ref", "HEAD"]
        ),
        "agent/fake"
    );
    assert_eq!(
        git_text(&runner, &dir, &["rev-parse", "--abbrev-ref", "HEAD"]),
        "main",
        "main repo must remain on main"
    );
    assert_eq!(
        git_text(&runner, Path::new(&wt), &["rev-parse", "HEAD"]),
        git_text(&runner, &dir, &["rev-parse", "HEAD"])
    );

    let ready = wait_until(20_000, || buffer_of(&agents, &sid).contains("READY"));
    let buf = buffer_of(&agents, &sid);
    assert!(ready, "agent did not print READY. buffer so far: {buf:?}");
    assert!(
        buf.contains("SETUP_OK"),
        "setup commands should run before the agent starts: {buf:?}"
    );
    assert!(
        buf.contains("BRANCH agent/fake"),
        "ATLASGIT_BRANCH env missing: {buf:?}"
    );
    assert!(
        buf.contains(&format!("CWD {}", norm(&wt)))
            || norm(&buf).contains(&format!("CWD {}", norm(&wt))),
        "agent cwd should be the worktree {wt}: {buf:?}"
    );
    assert!(
        wait_until(5_000, || session_of(&agents, &sid)["status"] == "running"),
        "session should be running: {}",
        session_of(&agents, &sid)
    );

    // ---- Interactive stdio through the PTY ----
    agents
        .invoke("write", &json!({ "sessionId": sid, "data": "ping\r" }))
        .unwrap();
    assert!(
        wait_until(10_000, || buffer_of(&agents, &sid).contains("ECHO:ping")),
        "PTY input should reach the agent; buffer: {:?}",
        buffer_of(&agents, &sid)
    );

    agents
        .invoke(
            "write",
            &json!({ "sessionId": sid, "data": "write note.txt\r" }),
        )
        .unwrap();
    assert!(
        wait_until(10_000, || buffer_of(&agents, &sid)
            .contains("WROTE note.txt")),
        "agent write command should run; buffer: {:?}",
        buffer_of(&agents, &sid)
    );
    assert_eq!(
        fs::read_to_string(Path::new(&wt).join("note.txt")).unwrap(),
        "written by fake agent\n"
    );

    agents
        .invoke(
            "resize",
            &json!({ "sessionId": sid, "cols": 140, "rows": 40 }),
        )
        .unwrap();
    agents
        .invoke(
            "resize",
            &json!({ "sessionId": sid, "cols": 10000, "rows": 10000 }),
        )
        .unwrap(); // clamped

    // ---- Review affordances: refreshStatus + snapshot of the session worktree see real changes ----
    let refreshed = agents
        .invoke("refreshStatus", &json!({ "sessionId": sid }))
        .unwrap();
    assert_eq!(refreshed["changedFiles"], 1, "changed files: {refreshed}");
    assert_eq!(refreshed["hasChanges"], true);
    let snap = git.snapshot(&wt, None).unwrap();
    let files = snap["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["path"], "note.txt");
    assert_eq!(files[0]["kind"], "untracked");

    // ---- Restart: old waiter thread must not clobber the new process state (race regression) ----
    let restarted = agents
        .invoke("restart", &json!({ "sessionId": sid }))
        .unwrap();
    assert_eq!(
        restarted["status"], "running",
        "restart response: {restarted}"
    );
    assert!(
        wait_until(20_000, || buffer_of(&agents, &sid).contains("READY")),
        "restarted agent should print READY again; buffer: {:?}",
        buffer_of(&agents, &sid)
    );
    let rebuf = buffer_of(&agents, &sid);
    assert!(
        !rebuf.contains("WROTE note.txt"),
        "buffer must be cleared on restart: {rebuf:?}"
    );
    // Give any stale waiter threads time to observe the old child exit, then check the session is still healthy.
    std::thread::sleep(Duration::from_millis(900));
    let after_wait = session_of(&agents, &sid);
    assert_eq!(
        after_wait["status"], "running",
        "stale waiter must not mark the restarted session stopped: {after_wait}"
    );
    assert!(
        after_wait["error"].is_null(),
        "no error expected after restart: {after_wait}"
    );
    agents
        .invoke("write", &json!({ "sessionId": sid, "data": "ping2\r" }))
        .unwrap();
    assert!(
        wait_until(10_000, || buffer_of(&agents, &sid).contains("ECHO:ping2")),
        "writer must still work after restart; buffer: {:?}",
        buffer_of(&agents, &sid)
    );

    // ---- Non-zero exit surfaces as error status with exit code ----
    agents
        .invoke("write", &json!({ "sessionId": sid, "data": "fail\r" }))
        .unwrap();
    assert!(
        wait_until(10_000, || session_of(&agents, &sid)["status"] == "error"),
        "non-zero exit should set error status: {}",
        session_of(&agents, &sid)
    );
    let failed = session_of(&agents, &sid);
    assert_eq!(failed["exitCode"], 3, "exit code: {failed}");
    assert!(
        failed["error"].as_str().unwrap_or("").contains("code 3"),
        "error: {failed}"
    );

    // ---- Restart from error state, then stop ----
    agents
        .invoke("restart", &json!({ "sessionId": sid }))
        .unwrap();
    assert!(
        wait_until(20_000, || buffer_of(&agents, &sid).contains("READY")),
        "restart after error should work; buffer: {:?}",
        buffer_of(&agents, &sid)
    );
    agents
        .invoke("write", &json!({ "sessionId": sid, "data": "ping3\r" }))
        .unwrap();
    assert!(
        wait_until(10_000, || buffer_of(&agents, &sid).contains("ECHO:ping3")),
        "buffer: {:?}",
        buffer_of(&agents, &sid)
    );
    let stopped = agents.invoke("stop", &json!({ "sessionId": sid })).unwrap();
    assert_eq!(stopped["status"], "stopped");
    assert!(
        wait_until(10_000, || session_of(&agents, &sid)["status"] == "stopped"),
        "status: {}",
        session_of(&agents, &sid)
    );
    std::thread::sleep(Duration::from_millis(350));
    assert_eq!(
        session_of(&agents, &sid)["status"],
        "stopped",
        "status must remain stopped after child is reaped"
    );

    // ---- Remove flow: dirty worktree requires force; force removal deletes worktree but keeps the branch ----
    let err = agents
        .invoke(
            "remove",
            &json!({ "sessionId": sid, "force": false, "deleteWorktree": true }),
        )
        .unwrap_err();
    let lower = err.to_lowercase();
    assert!(
        lower.contains("modified") || lower.contains("untracked") || lower.contains("force"),
        "expected git dirty-worktree error, got: {err}"
    );
    assert!(
        Path::new(&wt).exists(),
        "worktree must still exist after refused non-force removal"
    );
    assert_eq!(
        agents
            .invoke("listSessions", &json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1,
        "session stays listed when removal fails"
    );

    agents
        .invoke(
            "remove",
            &json!({ "sessionId": sid, "force": true, "deleteWorktree": true }),
        )
        .unwrap();
    assert!(
        !Path::new(&wt).exists(),
        "worktree directory should be deleted"
    );
    assert_eq!(
        agents
            .invoke("listSessions", &json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        0
    );
    assert!(
        git_text(&runner, &dir, &["branch", "--list", "agent/fake"]).contains("agent/fake"),
        "branch is kept after removing the session worktree"
    );
    let wt_list = git_text(&runner, &dir, &["worktree", "list", "--porcelain"]);
    assert!(
        !norm(&wt_list).contains(&norm(&wt)),
        "git worktree metadata should be pruned: {wt_list}"
    );
    assert_eq!(
        git_text(&runner, &dir, &["status", "--porcelain"]),
        "",
        "main repository stays clean"
    );

    let _ = fs::remove_dir_all(&wt_root);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn plain_terminal_session_runs_in_repo_and_removal_keeps_files() {
    let dir = temp_repo("terminal");
    let runner = GitRunner::new("git");
    commit_file(&runner, &dir, "README.md", "hello\n", "chore: init");
    let p = dir.to_str().unwrap().to_string();

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let wt_root = std::env::temp_dir().join(format!(
        "agterm-{}",
        &atlasgit_lib::defaults::new_id("")[..8]
    ));
    fs::create_dir_all(&wt_root).unwrap();
    let agents = AgentService::new(
        store.clone(),
        git.clone(),
        wt_root.to_string_lossy().to_string(),
        logger.clone(),
    );

    let term = agents
        .invoke("createTerminal", &json!({ "repoPath": p }))
        .unwrap();
    let sid = term["id"].as_str().unwrap().to_string();
    assert_eq!(term["isTerminal"], true);
    assert_eq!(term["agentKind"], "terminal");
    let repo_snap_path =
        norm(git.snapshot(&p, None).unwrap()["path"].as_str().unwrap()).to_lowercase();
    assert_eq!(
        norm(term["worktreePath"].as_str().unwrap()).to_lowercase(),
        repo_snap_path
    );
    assert!(
        wait_until(15_000, || session_of(&agents, &sid)["status"] == "running"),
        "terminal shell should start: {}",
        session_of(&agents, &sid)
    );

    // The interactive shell runs inside the repository folder (not a new worktree) and accepts input.
    agents
        .invoke(
            "write",
            &json!({ "sessionId": sid, "data": "git rev-parse --is-inside-work-tree\r" }),
        )
        .unwrap();
    assert!(
        wait_until(10_000, || buffer_of(&agents, &sid).contains("true")),
        "shell should run git in the repo; buffer: {:?}",
        buffer_of(&agents, &sid)
    );

    // Restart re-launches the shell in the same folder.
    let restarted = agents
        .invoke("restart", &json!({ "sessionId": sid }))
        .unwrap();
    assert_eq!(
        restarted["status"], "running",
        "restart response: {restarted}"
    );
    agents
        .invoke(
            "write",
            &json!({ "sessionId": sid, "data": "git rev-parse --is-inside-work-tree\r" }),
        )
        .unwrap();
    assert!(
        wait_until(15_000, || buffer_of(&agents, &sid).contains("true")),
        "restarted shell should work; buffer: {:?}",
        buffer_of(&agents, &sid)
    );

    // Removing a terminal tab must never delete the repository directory or treat it as a linked worktree.
    agents
        .invoke(
            "remove",
            &json!({ "sessionId": sid, "force": false, "deleteWorktree": true }),
        )
        .unwrap();
    assert!(
        dir.join(".git").exists(),
        "repository .git must still exist after closing a terminal tab"
    );
    assert!(
        dir.join("README.md").exists(),
        "working files must still exist after closing a terminal tab"
    );
    assert_eq!(
        agents
            .invoke("listSessions", &json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        0
    );
    assert!(
        git_text(&runner, &dir, &["status", "--porcelain"]).is_empty(),
        "repository stays clean"
    );
    let _ = fs::remove_dir_all(&wt_root);
    let _ = fs::remove_dir_all(&dir);
}
