use atlasgit_lib::defaults::new_id;
use atlasgit_lib::git::branching::{checkout, continue_operation, create_branch, merge_branch};
use atlasgit_lib::git::conflict::{
    auto_resolve_conflicts, get_conflict_file, resolve_binary_conflict, suggest_conflict,
};
use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::rebase::get_rebase_preview;
use atlasgit_lib::git::repository::get_repo_snapshot;
use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use atlasgit_lib::git::staging::create_commit;
use atlasgit_lib::store::Store;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

fn temp_repo(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "atlasgit-flow-test-{}-{}",
        label,
        new_id("").replace(':', "-")
    ));
    fs::create_dir_all(&dir).unwrap();
    let runner = GitRunner::new("git");
    let opts = RunOptions::default();
    let p = dir.to_str().unwrap();
    runner.run(p, &["init", "-b", "main"], &opts).unwrap();
    runner
        .run(p, &["config", "user.name", "Atlas Tester"], &opts)
        .unwrap();
    runner
        .run(p, &["config", "user.email", "tester@example.test"], &opts)
        .unwrap();
    runner
        .run(p, &["config", "core.autocrlf", "false"], &opts)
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

fn lines(items: &[&str]) -> Vec<String> {
    items.iter().map(|s| s.to_string()).collect()
}

#[test]
fn suggest_conflict_is_explainable_and_conservative() {
    // Identical sides: deterministic high-confidence suggestion.
    let s = suggest_conflict(&lines(&["a", "b"]), &lines(&["x"]), &lines(&["a", "b"]));
    assert_eq!(s["choice"], "ours");
    assert_eq!(s["confidence"], "high");

    // Only incoming changed relative to base.
    let s = suggest_conflict(&lines(&["base"]), &lines(&["base"]), &lines(&["incoming"]));
    assert_eq!(s["choice"], "theirs");
    assert_eq!(s["confidence"], "high");
    assert!(s["reason"]
        .as_str()
        .unwrap()
        .contains("Current kept the original lines"));

    // Only current changed relative to base.
    let s = suggest_conflict(&lines(&["current"]), &lines(&["base"]), &lines(&["base"]));
    assert_eq!(s["choice"], "ours");
    assert_eq!(s["confidence"], "high");

    // Whitespace-only difference is safe to resolve.
    let s = suggest_conflict(&lines(&["value  "]), &lines(&["base"]), &lines(&["value "]));
    assert_eq!(s["choice"], "ours");
    assert_eq!(s["confidence"], "high");
    assert!(s["reason"]
        .as_str()
        .unwrap()
        .to_lowercase()
        .contains("whitespace"));

    // Add/add with different content is a review suggestion, never auto-applied.
    let s = suggest_conflict(&lines(&["alpha"]), &Vec::<String>::new(), &lines(&["beta"]));
    assert_eq!(s["choice"], "both");
    assert_eq!(s["confidence"], "medium");

    // Delete vs modify requires a human decision.
    let s = suggest_conflict(
        &Vec::<String>::new(),
        &lines(&["base"]),
        &lines(&["changed"]),
    );
    assert_eq!(s["choice"], "");
    assert_eq!(s["confidence"], "low");

    // Superset includes the other side: medium confidence hint.
    let s = suggest_conflict(
        &lines(&["one", "two", "three"]),
        &lines(&["base"]),
        &lines(&["one", "three"]),
    );
    assert_eq!(s["choice"], "ours");
    assert_eq!(s["confidence"], "medium");

    // Truly divergent edits stay low confidence with a clear explanation.
    let s = suggest_conflict(
        &lines(&["current"]),
        &lines(&["base"]),
        &lines(&["incoming"]),
    );
    assert_eq!(s["choice"], "");
    assert_eq!(s["confidence"], "low");
    assert!(s["reason"].as_str().unwrap().contains("Both sides changed"));
}

#[test]
fn rebase_preview_reports_steps_conflicts_and_special_cases() {
    let dir = temp_repo("rebase-preview");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("a.txt"), "line1\nline2\n").unwrap();
    let base_sha = commit_all(&runner, &dir, "chore: base");

    create_branch(&runner, p, "feature", None, true).unwrap();
    fs::write(dir.join("a.txt"), "feature\nline2\n").unwrap();
    let feature_sha = commit_all(&runner, &dir, "feat: feature change");
    create_branch(&runner, p, "clean-feature", Some(&base_sha), true).unwrap();
    fs::write(dir.join("clean.txt"), "only on clean branch\n").unwrap();
    commit_all(&runner, &dir, "feat: clean independent file");

    checkout(&runner, p, "main", false, false).unwrap();
    fs::write(dir.join("a.txt"), "main\nline2\n").unwrap();
    let main_sha = commit_all(&runner, &dir, "main: change same line");

    // Feature branch diverged from main and touches the same line -> predicted conflict.
    checkout(&runner, p, "feature", false, false).unwrap();
    let preview = get_rebase_preview(&runner, p, Some("main")).unwrap();
    assert_eq!(preview["currentBranch"], "feature");
    assert_eq!(preview["targetRef"], "main");
    assert_eq!(preview["targetSha"], main_sha);
    assert_eq!(preview["targetKind"], "branch");
    assert_eq!(preview["alreadyUpToDate"], false);
    assert_eq!(preview["fastForward"], false);
    assert_eq!(preview["steps"].as_array().unwrap().len(), 1);
    assert_eq!(preview["steps"][0]["sha"], feature_sha);
    assert_eq!(preview["steps"][0]["subject"], "feat: feature change");
    assert_eq!(preview["conflictCheck"], "checked");
    assert_eq!(preview["predictedConflicts"], json!(["a.txt"]));
    assert_eq!(
        preview["planUpstream"].as_str().unwrap(),
        preview["mergeBase"].as_str().unwrap()
    );
    // Preview must not modify the working tree.
    let snap = get_repo_snapshot(&runner, p, None).unwrap();
    assert!(snap["files"].as_array().unwrap().is_empty());

    // Clean feature only adds a new file -> no predicted conflict.
    checkout(&runner, p, "clean-feature", false, false).unwrap();
    let clean = get_rebase_preview(&runner, p, Some("main")).unwrap();
    assert_eq!(clean["steps"].as_array().unwrap().len(), 1);
    assert_eq!(clean["conflictCheck"], "checked");
    assert!(clean["predictedConflicts"].as_array().unwrap().is_empty());

    // A branch that is behind its target will simply fast-forward.
    create_branch(&runner, p, "lagging", Some(&base_sha), true).unwrap();
    let lag = get_rebase_preview(&runner, p, Some("main")).unwrap();
    assert_eq!(lag["fastForward"], true);
    assert_eq!(lag["alreadyUpToDate"], false);
    assert!(lag["steps"].as_array().unwrap().is_empty());

    // Rebase onto a commit that is already an ancestor is a no-op.
    checkout(&runner, p, "main", false, false).unwrap();
    let noop = get_rebase_preview(&runner, p, Some(&base_sha)).unwrap();
    assert_eq!(noop["alreadyUpToDate"], true);
    assert!(noop["steps"].as_array().unwrap().is_empty());

    // Unknown targets fail with a friendly error rather than panicking.
    let err = get_rebase_preview(&runner, p, Some("no-such-branch")).unwrap_err();
    assert!(err.message.contains("not found"));
    assert!(get_rebase_preview(&runner, p, Some("--bad")).is_err());

    // Detached HEAD is reported in warnings and currentBranch is null.
    checkout(&runner, p, &main_sha, false, false).unwrap();
    let detached = get_rebase_preview(&runner, p, Some("feature")).unwrap();
    assert!(detached["currentBranch"].is_null());
    assert!(detached["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .any(|w| w.as_str().unwrap().contains("detached")));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn conflict_file_reports_suggestions_and_auto_resolve_flow() {
    let dir = temp_repo("auto-resolve");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("mixed.txt"), "line1\nline2\n").unwrap();
    fs::write(dir.join("other.txt"), "other-base\n").unwrap();
    commit_all(&runner, &dir, "chore: base");

    create_branch(&runner, p, "feature", None, true).unwrap();
    fs::write(dir.join("mixed.txt"), "feature-first\nline2\n").unwrap();
    fs::write(dir.join("other.txt"), "other-feature\n").unwrap();
    commit_all(&runner, &dir, "feat: incoming edits");

    checkout(&runner, p, "main", false, false).unwrap();
    fs::write(dir.join("mixed.txt"), "main-first\nline2\n").unwrap();
    fs::write(dir.join("other.txt"), "other-main\n").unwrap();
    commit_all(&runner, &dir, "main: current edits");

    let err = merge_branch(&runner, p, "feature", &json!({})).unwrap_err();
    assert!(!err.message.is_empty());
    let snap = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap["operation"]["kind"], "merge");
    assert_eq!(snap["operation"]["conflicts"].as_array().unwrap().len(), 2);

    // Enriched conflict file data includes clean labels, counts and per-block suggestions.
    let cf = get_conflict_file(&runner, p, "other.txt").unwrap();
    assert_eq!(cf["conflictCount"], 1);
    assert!(cf["oursLabel"]
        .as_str()
        .unwrap()
        .starts_with("Current (main)"));
    assert!(cf["theirsLabel"]
        .as_str()
        .unwrap()
        .starts_with("Incoming (feature)"));
    assert!(!cf["oursLabel"].as_str().unwrap().contains('\u{FFFD}'));
    assert!(!cf["theirsLabel"].as_str().unwrap().contains('\u{FFFD}'));
    assert_eq!(cf["operationKind"], "merge");
    assert_eq!(cf["existsOurs"], true);
    assert_eq!(cf["existsTheirs"], true);
    let seg = &cf["segments"].as_array().unwrap()[0];
    assert_eq!(seg["type"], "conflict");
    assert!(seg["suggestion"]["reason"].as_str().unwrap().len() > 10);
    assert_eq!(seg["suggestion"]["confidence"], "medium"); // both changed differently -> never auto-resolved by safe mode

    // Craft one obviously safe block and one ambiguous block in mixed.txt.
    let crafted = "same line\n<<<<<<< HEAD\nsame line\n=======\nsame line\n>>>>>>> feature\nkeep\n<<<<<<< HEAD\nmain only\n=======\nfeature only\n>>>>>>> feature\n";
    fs::write(dir.join("mixed.txt"), crafted).unwrap();

    // Invalid strategies are rejected before touching files.
    assert!(auto_resolve_conflicts(&runner, p, "guess").is_err());

    // Safe mode resolves only the high-confidence block, partially updates the file, and leaves the rest staged-less.
    let res = auto_resolve_conflicts(&runner, p, "safe").unwrap();
    assert_eq!(res["strategy"], "safe");
    let resolved = res["resolved"].as_array().unwrap();
    assert_eq!(resolved.len(), 1);
    assert_eq!(resolved[0]["path"], "mixed.txt");
    assert_eq!(resolved[0]["status"], "partial");
    assert_eq!(resolved[0]["resolvedBlocks"], 1);
    assert_eq!(resolved[0]["remaining"], 1);
    let skipped = res["skipped"].as_array().unwrap();
    assert_eq!(skipped.len(), 1);
    assert_eq!(skipped[0]["path"], "other.txt");
    let partial = fs::read_to_string(dir.join("mixed.txt")).unwrap();
    assert!(partial.starts_with("same line\nsame line\nkeep\n"));
    assert!(partial.contains("<<<<<<<"));
    assert!(!partial.contains("<<<<<<< HEAD\nsame line"));
    // The file still has a conflict block so it must remain unmerged until the user decides it.
    let snap2 = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap2["operation"]["conflicts"].as_array().unwrap().len(), 2);

    // After the safe pass, only the ambiguous block is offered for review.
    let cf2 = get_conflict_file(&runner, p, "mixed.txt").unwrap();
    assert_eq!(cf2["conflictCount"], 1);
    assert_eq!(
        cf2["segments"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|s| s["type"] == "conflict")
            .count(),
        1
    );

    // Explicit "ours" resolution resolves every remaining block and stages all files.
    let ours = auto_resolve_conflicts(&runner, p, "ours").unwrap();
    assert_eq!(ours["resolved"].as_array().unwrap().len(), 2);
    assert!(ours["skipped"].as_array().unwrap().is_empty());
    let snap3 = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap3["operation"]["conflicts"].as_array().unwrap().len(), 0);
    let mixed_final = fs::read_to_string(dir.join("mixed.txt")).unwrap();
    assert!(!mixed_final.contains("<<<<<<<"));
    assert!(mixed_final.contains("main only"));
    assert!(!mixed_final.contains("feature only"));

    // Continue the merge to finish the workflow.
    continue_operation(&runner, p, Some("merge"), None).unwrap();
    let snap4 = get_repo_snapshot(&runner, p, None).unwrap();
    assert!(snap4["operation"]["kind"].is_null());

    // Invalid choices are rejected for binary conflicts too.
    assert!(resolve_binary_conflict(&runner, p, "other.txt", "both").is_err());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn rebase_branch_with_conflict_resolves_and_continues() {
    use atlasgit_lib::git::branching::rebase_branch;
    let dir = temp_repo("rebase-conflict");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("a.txt"), "base\n").unwrap();
    commit_all(&runner, &dir, "chore: base");
    create_branch(&runner, p, "feature", None, true).unwrap();
    fs::write(dir.join("a.txt"), "feature-change\n").unwrap();
    commit_all(&runner, &dir, "feat: feature edit");
    checkout(&runner, p, "main", false, false).unwrap();
    fs::write(dir.join("a.txt"), "main-change\n").unwrap();
    commit_all(&runner, &dir, "main: main edit");
    checkout(&runner, p, "feature", false, false).unwrap();

    // Rebasing feature onto main conflicts on a.txt and pauses with a rebase operation state.
    let err = rebase_branch(&runner, p, "main", None).unwrap_err();
    assert!(!err.message.is_empty());
    let snap = get_repo_snapshot(&runner, p, None).unwrap();
    assert_eq!(snap["operation"]["kind"], "rebase");
    assert_eq!(snap["operation"]["conflicts"], json!(["a.txt"]));
    assert_eq!(snap["operation"]["rebaseHeadName"], "feature");

    // During a rebase the incoming side is the commit being replayed; labels explain the direction.
    let cf = get_conflict_file(&runner, p, "a.txt").unwrap();
    assert_eq!(cf["operationKind"], "rebase");
    assert_eq!(cf["conflictCount"], 1);
    assert!(cf["theirsLabel"]
        .as_str()
        .unwrap()
        .starts_with("Incoming (your commit on feature)"));
    assert!(cf["oursLabel"]
        .as_str()
        .unwrap()
        .starts_with("Current (target being rebased onto"));

    // Resolve with the incoming side, then continue the rebase like the UI does.
    let res = auto_resolve_conflicts(&runner, p, "theirs").unwrap();
    assert_eq!(res["resolved"].as_array().unwrap().len(), 1);
    continue_operation(&runner, p, Some("rebase"), None).unwrap();
    let after = get_repo_snapshot(&runner, p, None).unwrap();
    assert!(after["operation"]["kind"].is_null());
    assert_eq!(
        fs::read_to_string(dir.join("a.txt")).unwrap(),
        "feature-change\n"
    );
    let subject = runner
        .text(p, &["log", "-1", "--format=%s"], &RunOptions::default())
        .unwrap();
    assert_eq!(subject.trim(), "feat: feature edit");
    assert_eq!(after["head"]["branch"], "feature");

    // Main stayed on its own history.
    checkout(&runner, p, "main", false, false).unwrap();
    assert_eq!(
        fs::read_to_string(dir.join("a.txt")).unwrap(),
        "main-change\n"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn engine_dispatch_wires_rebase_preview_and_auto_resolve() {
    let dir = temp_repo("engine-wiring");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    fs::write(dir.join("a.txt"), "base\n").unwrap();
    commit_all(&runner, &dir, "chore: base");
    create_branch(&runner, p, "feature", None, true).unwrap();
    fs::write(dir.join("a.txt"), "feature\n").unwrap();
    commit_all(&runner, &dir, "feat: feature");
    checkout(&runner, p, "main", false, false).unwrap();
    fs::write(dir.join("a.txt"), "main\n").unwrap();
    commit_all(&runner, &dir, "main: main");

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let engine = GitEngine::new_headless(store);
    let preview: Value = engine
        .invoke(p, "getRebasePreview", &json!({ "target": "feature" }))
        .unwrap();
    assert_eq!(preview["targetRef"], "feature");
    assert_eq!(preview["predictedConflicts"], json!(["a.txt"]));

    // Merge feature into main -> conflict, then auto-resolve with theirs through the engine dispatcher.
    let merge = engine
        .invoke(p, "merge", &json!({ "branch": "feature", "options": {} }))
        .unwrap();
    assert_eq!(merge["operation"]["kind"], "merge");
    assert_eq!(merge["operation"]["conflicts"].as_array().unwrap().len(), 1);
    let resolved = engine
        .invoke(p, "autoResolveConflicts", &json!({ "strategy": "theirs" }))
        .unwrap();
    assert_eq!(resolved["result"]["resolved"].as_array().unwrap().len(), 1);
    assert_eq!(
        resolved["snapshot"]["operation"]["conflicts"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    let cont = engine
        .invoke(p, "continueOperation", &json!({ "kind": "merge" }))
        .unwrap();
    assert!(cont["operation"]["kind"].is_null());
    assert_eq!(fs::read_to_string(dir.join("a.txt")).unwrap(), "feature\n");

    // Repository info and maintenance commands are wired with friendly fallbacks.
    let info = engine.invoke(p, "getRepoInfo", &json!({})).unwrap();
    assert!(info["gitVersion"].as_str().unwrap().contains("git version"));
    assert_eq!(info["bare"], false);
    assert_eq!(info["objectFormat"].as_str().unwrap_or("sha1"), "sha1");
    assert!(info["path"].as_str().unwrap().len() > 3);
    let fsck = engine
        .invoke(p, "runMaintenance", &json!({ "action": "fsck" }))
        .unwrap();
    assert!(fsck["output"].is_string());
    assert!(engine
        .invoke(p, "runMaintenance", &json!({ "action": "bogus" }))
        .is_err());

    let _ = fs::remove_dir_all(&dir);
}
