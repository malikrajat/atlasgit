use atlasgit_lib::defaults::new_id;
use atlasgit_lib::diffparse::{build_added_file_diff, build_partial_patch, parse_unified_diff};
use atlasgit_lib::git::advanced::{
    get_cherry, get_config, get_release_notes, get_shortlog, get_show, get_status, restore_paths,
    run_maintenance, set_config, unset_config,
};
use atlasgit_lib::git::branching::{create_branch, merge_branch};
use atlasgit_lib::git::conflict::{
    apply_choice_to_working_text, count_conflict_markers, parse_conflict_markers,
};
use atlasgit_lib::git::diff::get_diff;
use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::graph::{get_commit_details, get_graph};
use atlasgit_lib::git::repository::{get_repo_snapshot, get_repo_summary, validate_repo};
use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use atlasgit_lib::git::staging::{create_commit, stage_paths, unstage_paths};
use atlasgit_lib::services::ai::redact_secrets;
use atlasgit_lib::store::Store;
use serde_json::json;
use std::fs;
use std::path::{Path, PathBuf};

fn temp_repo(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "atlasgit-rust-test-{}-{}",
        label,
        new_id("").replace(':', "-")
    ));
    fs::create_dir_all(&dir).unwrap();
    let runner = GitRunner::new("git");
    let opts = RunOptions::default();
    runner
        .run(dir.to_str().unwrap(), &["init", "-b", "main"], &opts)
        .unwrap();
    runner
        .run(
            dir.to_str().unwrap(),
            &["config", "user.name", "Atlas Tester"],
            &opts,
        )
        .unwrap();
    runner
        .run(
            dir.to_str().unwrap(),
            &["config", "user.email", "tester@example.test"],
            &opts,
        )
        .unwrap();
    runner
        .run(
            dir.to_str().unwrap(),
            &["config", "core.autocrlf", "false"],
            &opts,
        )
        .unwrap();
    dir
}

fn commit_all(runner: &GitRunner, dir: &Path, message: &str) -> String {
    let p = dir.to_str().unwrap();
    runner
        .run(p, &["add", "-A"], &RunOptions::default())
        .unwrap();
    let opts = json!({ "message": message });
    let (sha, _) = create_commit(runner, p, &opts).unwrap();
    sha
}

#[test]
fn diff_parser_and_partial_patch_roundtrip() {
    let diff = "diff --git a/src/a.txt b/src/a.txt\nindex 1111111..2222222 100644\n--- a/src/a.txt\n+++ b/src/a.txt\n@@ -1,3 +1,3 @@\n line1\n-old line\n+new line\n line3\n";
    let files = parse_unified_diff(diff);
    assert_eq!(files.len(), 1);
    let f = &files[0];
    assert_eq!(f.path, "src/a.txt");
    assert_eq!(f.status, "modified");
    assert_eq!(f.hunks.len(), 1);
    assert_eq!(f.additions, 1);
    assert_eq!(f.deletions, 1);

    // Forward partial patch with only the added line selected keeps the deletion as context.
    let line_indices: Vec<usize> = f.hunks[0]
        .lines
        .iter()
        .filter(|l| l.kind == "add" || l.kind == "context")
        .map(|l| l.line_index)
        .collect();
    let forward = build_partial_patch(f, 0, Some(line_indices.clone()), false);
    assert!(forward.contains("+new line"));
    assert!(
        forward.contains(" old line"),
        "unselected deletion must become context: {forward}"
    );

    // Reverse partial patch with only the addition deselected keeps it as context.
    let reverse_indices: Vec<usize> = f.hunks[0]
        .lines
        .iter()
        .filter(|l| l.kind != "add")
        .map(|l| l.line_index)
        .collect();
    let reverse = build_partial_patch(f, 0, Some(reverse_indices), true);
    assert!(reverse.contains(" new line"), "reverse context: {reverse}");
    assert!(reverse.contains("-old line"));

    let added = build_added_file_diff("new.txt", "alpha\nbeta\n");
    assert_eq!(added.status, "added");
    assert_eq!(added.additions, 2);
    assert_eq!(added.hunks[0].lines.len(), 2);
}

#[test]
fn conflict_marker_parsing_and_resolution() {
    let text = "start\n<<<<<<< HEAD\nours line\n||||||| base\nbase line\n=======\ntheirs line\n>>>>>>> feature\nend\n";
    let (segments, count, has) = parse_conflict_markers(text);
    assert_eq!(count, 1);
    assert!(has);
    assert_eq!(segments.len(), 3);
    let ours = apply_choice_to_working_text(text, "ours", 0);
    assert_eq!(ours, "start\nours line\nend\n");
    let theirs = apply_choice_to_working_text(text, "theirs", 0);
    assert_eq!(theirs, "start\ntheirs line\nend\n");
    let both = apply_choice_to_working_text(text, "both", 0);
    assert_eq!(both, "start\nours line\ntheirs line\nend\n");
    let base = apply_choice_to_working_text(text, "base", 0);
    assert_eq!(base, "start\nbase line\nend\n");
    assert_eq!(count_conflict_markers(&both), 0);
    assert_eq!(count_conflict_markers(text), 1);
}

#[test]
fn ai_secret_redaction() {
    let text = "token ghp_abcdefghijklmnopqrstuvwxyz012345 and key sk-abcdefghijklmnopqrstuvwx password=hunter2";
    let redacted = redact_secrets(text);
    assert!(!redacted.contains("ghp_abcdefghijklmnopqrstuvwxyz012345"));
    assert!(!redacted.contains("sk-abcdefghijklmnopqrstuvwx"));
    assert!(!redacted.contains("hunter2"));
    assert!(redacted.contains("[REDACTED TOKEN]"));
    assert!(redacted.contains("[REDACTED KEY]"));
    let pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----";
    assert_eq!(redact_secrets(pem), "[REDACTED PRIVATE KEY]");
}

#[test]
fn vault_dpapi_roundtrip_and_store_preferences() {
    let store = std::sync::Arc::new(std::sync::Mutex::new(Store::open(":memory:").unwrap()));
    let vault = atlasgit_lib::services::vault::Vault::new(store.clone());
    vault
        .set("test:secret", "super-secret-value", "hint")
        .unwrap();
    assert!(vault.has("test:secret"));
    assert_eq!(
        vault.get("test:secret").unwrap().as_deref(),
        Some("super-secret-value")
    );
    vault.delete("test:secret");
    assert!(!vault.has("test:secret"));

    let st = store.lock().unwrap();
    let pid = st.get_active_profile_id().unwrap();
    let prefs = st.get_preferences(&pid).unwrap();
    assert_eq!(prefs["theme"], "dark");
    assert_eq!(prefs["graph"]["columnWidths"]["message"], 460);
    let mut patched = prefs.clone();
    patched["theme"] = json!("light");
    patched["graph"]["compact"] = json!(true);
    st.save_preferences(&pid, &patched).unwrap();
    let reloaded = st.get_preferences(&pid).unwrap();
    assert_eq!(reloaded["theme"], "light");
    assert_eq!(reloaded["graph"]["compact"], true);
    assert_eq!(reloaded["graph"]["columnWidths"]["refs"], 190);
}

#[test]
fn store_upgrade_backs_up_and_preserves_ai_providers_tokens_and_preferences() {
    use std::sync::{Arc, Mutex};

    let dir = std::env::temp_dir().join(format!(
        "atlasgit-upgrade-test-{}",
        new_id("").replace(':', "-")
    ));
    fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("atlasgit.db");
    let db_str = db_path.to_str().unwrap().to_string();

    let provider = json!({
        "id": "ai:provider:upgrade-check",
        "name": "Upgrade Provider",
        "kind": "openai-compatible",
        "baseUrl": "https://api.example.test/v1",
        "model": "model-x",
        "category": "custom",
        "hasKey": true,
        "keyHint": "sk-u…2345"
    });
    let profile_id;
    let store = Arc::new(Mutex::new(Store::open(&db_str).unwrap()));
    {
        let st = store.lock().unwrap();
        profile_id = st.get_active_profile_id().unwrap();
        let mut prefs = st.get_preferences(&profile_id).unwrap();
        prefs["ai"]["enabled"] = json!(true);
        prefs["ai"]["activeProviderId"] = json!("ai:provider:upgrade-check");
        prefs["ai"]["featureProviders"] = json!({ "explain": "ai:provider:upgrade-check" });
        st.save_preferences(&profile_id, &prefs).unwrap();
        st.save_ai_provider(&provider).unwrap();
        st.save_provider_config(&json!({ "id": "github", "connected": true, "login": "tester" }))
            .unwrap();
        // Simulate a database last written by the previous release (1.6.0).
        st.set_meta("appVersion", "1.6.0").unwrap();
    }
    let vault = atlasgit_lib::services::vault::Vault::new(store.clone());
    vault
        .set(
            "ai:provider:upgrade-check:key",
            "sk-upgrade-secret-token-12345",
            "sk-u…2345",
        )
        .unwrap();
    drop(vault);
    drop(store);

    // First launch of the upgraded build: snapshot the old DB, migrate, record version.
    let reopened = Store::open(&db_str).unwrap();
    let backup = dir.join(atlasgit_lib::store::PRE_UPGRADE_BACKUP_FILE);
    assert!(backup.exists(), "pre-upgrade backup should exist");
    assert!(
        fs::metadata(&backup).unwrap().len() > 0,
        "pre-upgrade backup should not be empty"
    );
    {
        let conn = rusqlite::Connection::open(&backup).unwrap();
        let backup_providers: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM ai_providers WHERE id = ?1",
                [provider["id"].as_str().unwrap()],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(
            backup_providers, 1,
            "backup must contain the configured AI provider"
        );
    }

    assert_eq!(
        reopened.get_meta("appVersion").unwrap().as_deref(),
        Some(env!("CARGO_PKG_VERSION"))
    );
    let reloaded_providers = reopened.list_ai_providers().unwrap();
    assert!(reloaded_providers
        .iter()
        .any(|p| p["id"] == provider["id"] && p["model"] == "model-x"));
    let cfg = reopened.get_provider_config("github").unwrap().unwrap();
    assert_eq!(cfg["connected"], true);
    let prefs = reopened.get_preferences(&profile_id).unwrap();
    assert_eq!(prefs["ai"]["enabled"], true);
    assert_eq!(prefs["ai"]["activeProviderId"], "ai:provider:upgrade-check");
    assert_eq!(
        prefs["ai"]["featureProviders"]["explain"],
        "ai:provider:upgrade-check"
    );

    let reopened_arc = Arc::new(Mutex::new(reopened));
    let vault2 = atlasgit_lib::services::vault::Vault::new(reopened_arc.clone());
    assert_eq!(
        vault2
            .get("ai:provider:upgrade-check:key")
            .unwrap()
            .as_deref(),
        Some("sk-upgrade-secret-token-12345")
    );
    drop(vault2);
    drop(reopened_arc);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn git_daily_commands_status_restore_inspection_and_config() {
    let dir = temp_repo("daily-commands");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("README.md"), "# Demo\n").unwrap();
    let base = commit_all(&runner, &dir, "chore: base");
    runner
        .run(
            p,
            &["tag", "-a", "v1.0.0", "-m", "Initial", &base],
            &RunOptions::default(),
        )
        .unwrap();

    // Status sees a detached working edit and restore discards it.
    fs::write(dir.join("README.md"), "# Local edit\n").unwrap();
    let dirty = get_status(&runner, p).unwrap();
    assert_eq!(dirty["clean"], false);
    assert!(dirty["output"].as_str().unwrap().contains("README.md"));
    restore_paths(
        &runner,
        p,
        &json!({ "paths": ["README.md"], "source": "HEAD", "mode": "worktree" }),
    )
    .unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("README.md")).unwrap(),
        "# Demo\n"
    );
    assert_eq!(get_status(&runner, p).unwrap()["clean"], true);

    // Add a commit after the tag and inspect it with show/shortlog/release notes.
    fs::write(dir.join("feature.txt"), "feature\n").unwrap();
    let feature_sha = commit_all(&runner, &dir, "feat: after release");
    let shown = get_show(&runner, p, &feature_sha).unwrap();
    assert_eq!(shown["sha"], feature_sha);
    assert!(shown["output"]
        .as_str()
        .unwrap()
        .contains("feat: after release"));
    let short = get_shortlog(&runner, p, &json!({ "target": "HEAD" })).unwrap();
    let authors = short["entries"].as_array().unwrap();
    assert!(authors
        .iter()
        .any(|entry| entry["author"] == "Atlas Tester" && entry["count"].as_u64().unwrap() >= 1));
    let notes = get_release_notes(&runner, p, "HEAD").unwrap();
    assert_eq!(notes["previousTag"], "v1.0.0");
    assert!(notes["notes"]
        .as_str()
        .unwrap()
        .contains("feat: after release"));

    // A commit on a side branch is reported by git cherry as not patch-equivalent upstream.
    runner
        .run(
            p,
            &["switch", "-c", "feature/cherry", &base],
            &RunOptions::default(),
        )
        .unwrap();
    fs::write(dir.join("cherry.txt"), "cherry\n").unwrap();
    commit_all(&runner, &dir, "feat: cherry candidate");
    let cherry = get_cherry(
        &runner,
        p,
        &json!({ "upstream": "main", "head": "feature/cherry" }),
    )
    .unwrap();
    assert!(cherry["entries"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| { entry["sign"] == "+" && entry["subject"] == "feat: cherry candidate" }));

    // Local config and aliases can include underscores and be removed safely.
    set_config(&runner, Some(p), "local", "alias.co", "checkout").unwrap();
    set_config(&runner, Some(p), "local", "alias.my-co", "!git status").unwrap();
    let aliases = get_config(&runner, Some(p), "local", Some("alias.")).unwrap();
    assert_eq!(aliases.len(), 2);
    unset_config(&runner, Some(p), "local", "alias.co").unwrap();
    let after = get_config(&runner, Some(p), "local", Some("alias.")).unwrap();
    assert_eq!(after.len(), 1);
    assert_eq!(after[0]["key"], "alias.my-co");
    let gc = run_maintenance(&runner, p, "gc").unwrap();
    assert!(!gc.trim().is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn git_snapshot_stage_commit_graph_and_diff() {
    let dir = temp_repo("graph");
    fs::write(dir.join("README.md"), "# Test\n").unwrap();
    let runner = GitRunner::new("git");
    commit_all(&runner, &dir, "chore: initial commit");
    let p = dir.to_str().unwrap();

    let snap = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap["head"]["type"], "branch");
    assert_eq!(snap["head"]["branch"], "main");
    assert!(snap["files"].as_array().unwrap().is_empty());

    fs::write(dir.join("notes.txt"), "hello\n").unwrap();
    let snap2 = get_repo_snapshot(&runner, p, None).unwrap();
    let files = snap2["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["kind"], "untracked");

    stage_paths(&runner, p, &["notes.txt".to_string()]).unwrap();
    let snap3 = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap3["files"][0]["kind"], "added");
    assert_eq!(snap3["files"][0]["staged"], true);

    let opts = json!({ "message": "feat: add notes" });
    create_commit(&runner, p, &opts).unwrap();
    unstage_paths(&runner, p, &[], false).unwrap();

    let graph = get_graph(&runner, p, &json!({ "limit": 50 }), None).unwrap();
    let commits = graph["commits"].as_array().unwrap();
    assert_eq!(commits.len(), 2);
    assert_eq!(commits[0]["subject"], "feat: add notes");
    assert!(commits[0]["decorations"]
        .as_array()
        .unwrap()
        .iter()
        .any(|d| d["type"] == "head" && d["name"] == "main"));
    assert!(commits[0]["isHead"].as_bool() == Some(true));
    let head_sha = commits[0]["sha"].as_str().unwrap().to_string();
    let details = get_commit_details(&runner, p, &head_sha).unwrap();
    assert_eq!(details["files"].as_array().unwrap().len(), 1);
    assert_eq!(details["files"][0]["path"], "notes.txt");

    fs::write(dir.join("notes.txt"), "hello\nworld\n").unwrap();
    let diff = get_diff(&runner, p, &json!({ "type": "worktree" }), None).unwrap();
    let files = diff["files"].as_array().unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0]["additions"], 1);
}

#[test]
fn stage_and_unstage_batch_large_path_lists_below_windows_command_line_limit() {
    let dir = temp_repo("bulk-paths");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    let mut paths = Vec::new();
    for i in 0..600 {
        let rel = format!("bulk/dir-00/dir-01/dir-02/file-{i:04}-abcdefghijklmnopqrstuvwxyz.txt");
        let abs = dir.join(&rel);
        fs::create_dir_all(abs.parent().unwrap()).unwrap();
        fs::write(&abs, format!("content {i}\n")).unwrap();
        paths.push(rel);
    }
    let total_chars: usize = paths.iter().map(|s| s.len() + 1).sum();
    assert!(
        total_chars > 40_000,
        "test paths must exceed the Windows command-line limit, got {total_chars}"
    );

    stage_paths(&runner, p, &paths).unwrap();
    let staged = get_repo_snapshot(&runner, p, None).unwrap();
    let files = staged["files"].as_array().unwrap();
    assert_eq!(files.len(), 600);
    assert!(files.iter().all(|f| f["staged"].as_bool() == Some(true)));

    unstage_paths(&runner, p, &paths, false).unwrap();
    let unstaged = get_repo_snapshot(&runner, p, None).unwrap();
    let files = unstaged["files"].as_array().unwrap();
    assert_eq!(files.len(), 600);
    assert!(files.iter().all(|f| f["kind"] == "untracked"));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn repo_summary_and_known_repo_refresh_report_actionable_counts() {
    let dir = temp_repo("summary");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("README.md"), "# Test\n").unwrap();
    commit_all(&runner, &dir, "chore: initial commit");

    // Add a local bare remote and push so upstream/ahead metadata is real.
    let remote_dir = std::env::temp_dir().join(format!(
        "atlasgit-rust-remote-{}",
        new_id("").replace(':', "-")
    ));
    fs::create_dir_all(&remote_dir).unwrap();
    runner
        .run(
            remote_dir.to_str().unwrap(),
            &["init", "--bare"],
            &RunOptions::default(),
        )
        .unwrap();
    runner
        .run(
            p,
            &["remote", "add", "origin", remote_dir.to_str().unwrap()],
            &RunOptions::default(),
        )
        .unwrap();
    runner
        .run(p, &["push", "-u", "origin", "main"], &RunOptions::default())
        .unwrap();

    let (_valid, clean) = get_repo_summary(&runner, p).unwrap();
    assert_eq!(clean["dirty"], false);
    assert_eq!(clean["fileCount"], 0);
    assert_eq!(clean["stagedCount"], 0);
    assert_eq!(clean["unstagedCount"], 0);
    assert_eq!(clean["untrackedCount"], 0);
    assert_eq!(clean["ahead"], 0);
    assert_eq!(clean["behind"], 0);
    assert_eq!(clean["hasRemote"], true);
    assert_eq!(clean["upstream"], "origin/main");
    assert_eq!(clean["upstreamGone"], false);
    assert_eq!(clean["operationKind"], "");

    // One staged new file, one unstaged modification, one untracked file.
    fs::write(dir.join("staged.txt"), "staged\n").unwrap();
    runner
        .run(p, &["add", "staged.txt"], &RunOptions::default())
        .unwrap();
    fs::write(dir.join("README.md"), "# Test\nchanged\n").unwrap();
    fs::write(dir.join("untracked.txt"), "new\n").unwrap();
    let (_valid, dirty) = get_repo_summary(&runner, p).unwrap();
    assert_eq!(dirty["dirty"], true);
    assert_eq!(dirty["fileCount"], 3);
    assert_eq!(dirty["stagedCount"], 1);
    assert_eq!(dirty["unstagedCount"], 1);
    assert_eq!(dirty["untrackedCount"], 1);
    assert_eq!(dirty["conflictedCount"], 0);

    // Commit locally: ahead becomes 1 and the tree is clean.
    commit_all(&runner, &dir, "feat: local work");
    let (_valid, ahead) = get_repo_summary(&runner, p).unwrap();
    assert_eq!(ahead["dirty"], false);
    assert_eq!(ahead["ahead"], 1);
    assert_eq!(ahead["behind"], 0);

    // Engine persistence used by the home dashboard.
    let store = std::sync::Arc::new(std::sync::Mutex::new(Store::open(":memory:").unwrap()));
    {
        let st = store.lock().unwrap();
        st.touch_known_repo(p, &json!({ "name": "summary", "bookmark": true }))
            .unwrap();
    }
    let engine = GitEngine::new_headless(store.clone());
    let list = engine.refresh_known_repos(&[]).unwrap();
    let entry = list
        .iter()
        .find(|r| {
            r["path"]
                .as_str()
                .map(|s| s.ends_with(dir.file_name().unwrap().to_str().unwrap()))
                .unwrap_or(false)
        })
        .unwrap_or_else(|| panic!("known repo entry missing from {list:?}"));
    assert_eq!(entry["dirty"], false);
    assert_eq!(entry["ahead"], 1);
    assert_eq!(entry["hasRemote"], true);
    assert_eq!(entry["operationKind"], "");
    assert_eq!(entry["bookmark"], true);

    let _ = fs::remove_dir_all(&dir);
    let _ = fs::remove_dir_all(&remote_dir);
}

#[test]
fn git_merge_conflict_resolution_flow() {
    let dir = temp_repo("conflict");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("value.txt"), "base\n").unwrap();
    commit_all(&runner, &dir, "chore: base");

    create_branch(&runner, p, "feature", None, true).unwrap();
    fs::write(dir.join("value.txt"), "incoming\n").unwrap();
    commit_all(&runner, &dir, "feat: incoming");
    atlasgit_lib::git::branching::checkout(&runner, p, "main", false, false).unwrap();
    fs::write(dir.join("value.txt"), "current\n").unwrap();
    commit_all(&runner, &dir, "feat: current");

    let err = merge_branch(&runner, p, "feature", &json!({})).unwrap_err();
    assert!(!err.message.is_empty());
    let snap = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap["operation"]["kind"], "merge");
    assert_eq!(snap["operation"]["conflicts"].as_array().unwrap().len(), 1);
    let conflict_path = snap["operation"]["conflicts"][0]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(conflict_path, "value.txt");

    // Resolve with incoming content and mark resolved.
    atlasgit_lib::git::conflict::resolve_conflict(&runner, p, "value.txt", "incoming\n", true)
        .unwrap();
    let snap2 = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap2["operation"]["conflicts"].as_array().unwrap().len(), 0);
    atlasgit_lib::git::branching::continue_operation(&runner, p, Some("merge"), None).unwrap();
    let snap3 = get_repo_snapshot(&runner, p, None).unwrap();
    assert!(snap3["operation"]["kind"].is_null());
    assert_eq!(
        fs::read_to_string(dir.join("value.txt")).unwrap(),
        "incoming\n"
    );
    let valid = validate_repo(&runner, p).unwrap();
    assert!(valid
        .path
        .ends_with(dir.file_name().unwrap().to_str().unwrap()));
    let _ = fs::remove_dir_all(&dir);
}
