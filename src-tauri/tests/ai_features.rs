mod common;

use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use atlasgit_lib::services::ai::AiService;
use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::team::TeamService;
use atlasgit_lib::store::Store;
use common::*;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

/// cargo test builds `tests/rebase_helper.rs` (harness = false) into the same deps directory as this
/// test binary; point the rebase editor at it so interactive rebases can rewrite commit messages.
fn find_rebase_helper() -> PathBuf {
    let exe = std::env::current_exe().expect("current test exe");
    let dir = exe.parent().expect("deps dir");
    let mut found: Vec<PathBuf> = std::fs::read_dir(dir)
        .expect("read deps dir")
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            p.is_file()
                && name.starts_with("rebase_helper")
                && (name.ends_with(".exe") || !name.contains('.'))
        })
        .collect();
    found.sort();
    found.pop().expect(
        "tests/rebase_helper binary should be built by cargo test; check [[test]] in Cargo.toml",
    )
}

#[test]
fn ai_presets_custom_presets_routing_and_recompose_end_to_end() {
    std::env::set_var("ATLASGIT_REBASE_HELPER_EXE", find_rebase_helper());
    let dir = temp_repo("ai");
    let p = dir.to_str().unwrap().to_string();
    let runner = GitRunner::new("git");
    commit_file(&runner, &dir, "app.txt", "base\n", "chore: base");
    runner
        .run(
            &p,
            &["checkout", "-b", "feature/ai"],
            &RunOptions::default(),
        )
        .unwrap();
    let sha_a = commit_file(&runner, &dir, "a.txt", "alpha\n", "feat: add a");
    // Second commit authored by a different person so recompose must preserve them as co-author.
    fs::write(dir.join("b.txt"), "beta\n").unwrap();
    runner
        .run(&p, &["add", "-A"], &RunOptions::default())
        .unwrap();
    runner
        .run(
            &p,
            &[
                "commit",
                "--author",
                "Bob Builder <bob@example.test>",
                "-m",
                "feat: add b",
            ],
            &RunOptions::default(),
        )
        .unwrap();
    let sha_b = git_text(&runner, &dir, &["rev-parse", "HEAD"]);
    let sha_c = commit_file(&runner, &dir, "c.txt", "gamma\n", "feat: add c");

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    // ---- Mock provider A: active provider, serves commit/stash + recompose plan (omits sha_c on purpose).
    let recompose_content = json!({
        "groups": [{ "title": "Add A and B", "message": "feat: add a and b", "description": "combined for review", "shas": [sha_a, sha_b] }]
    }).to_string();
    let recompose_content_for_mock = recompose_content.clone();
    let server_a = MockServer::start(move |req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            let text = req.body_text();
            let content = if text.contains("Selected commits to reorganize") {
                recompose_content_for_mock.clone()
            } else if text.contains("work-in-progress stash message") {
                "\"stash: mock message\"".to_string()
            } else {
                "FROM_SERVER_A".to_string()
            };
            (200, ai_chat_response(&content))
        } else {
            (404, "{}".to_string())
        }
    });
    let server_b = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            (200, ai_chat_response("FROM_SERVER_B"))
        } else {
            (404, "{}".to_string())
        }
    });

    // ---- Preset catalog ----
    let presets = ai.invoke("listPresets", &json!({})).unwrap();
    let list = presets.as_array().unwrap();
    assert!(
        list.len() >= 36,
        "expected the full preset catalog, got {}",
        list.len()
    );
    let ids: Vec<String> = list
        .iter()
        .filter_map(|p| p["id"].as_str().map(|s| s.to_string()))
        .collect();
    for id in [
        "openai",
        "anthropic",
        "google-gemini",
        "deepseek",
        "xai",
        "mistral",
        "cohere",
        "openrouter",
        "together",
        "fireworks",
        "groq",
        "cerebras",
        "perplexity",
        "huggingface",
        "nvidia-nim",
        "github-models",
        "github-copilot",
        "opencode-go",
        "opencode-console",
        "opencode-zen",
        "qwen-dashscope",
        "moonshot",
        "zai",
        "minimax",
        "siliconflow",
        "azure-openai",
        "azure-ai-foundry",
        "litellm-gateway",
        "ollama",
        "lmstudio",
        "vllm",
        "llamacpp",
        "custom-openai",
        "custom-anthropic",
        "custom-azure",
        "custom-ollama",
    ] {
        assert!(ids.iter().any(|x| x == id), "missing preset {id}");
    }
    let categories: BTreeSet<String> = list
        .iter()
        .filter_map(|p| p["category"].as_str().map(|s| s.to_string()))
        .collect();
    assert_eq!(categories.len(), 7, "categories: {categories:?}");
    assert!(
        list.iter().all(|p| p["custom"] == false),
        "built-in presets must not be marked custom"
    );
    for kind in ["openai-compatible", "anthropic", "azure-openai", "ollama"] {
        assert!(
            list.iter()
                .any(|p| p["kind"] == kind && p["models"].is_array()),
            "no presets for kind {kind}"
        );
    }
    assert!(
        list.iter()
            .any(|p| p["requiresKey"] == false && p["kind"] == "ollama"),
        "local Ollama preset must not require a key"
    );

    // OpenCode Console / Go presets point at the current Console inference endpoints with valid models.
    let go = list
        .iter()
        .find(|p| p["id"] == "opencode-go")
        .expect("OpenCode Go preset");
    assert_eq!(go["baseUrl"], "https://opencode.ai/inference/go/openai/v1");
    assert_eq!(go["kind"], "openai-compatible");
    assert_eq!(go["requiresKey"], true);
    assert_eq!(go["defaultModel"], "glm-5.3");
    for model in ["glm-5.3", "kimi-k3", "deepseek-v4.1-flash", "kimi-k3.1-pro"] {
        assert!(
            go["models"].as_array().unwrap().iter().any(|m| m == model),
            "OpenCode Go preset missing model {model}"
        );
    }
    assert!(go["notes"]
        .as_str()
        .unwrap_or("")
        .contains("x-opencode-session"));
    let console = list
        .iter()
        .find(|p| p["id"] == "opencode-console")
        .expect("OpenCode Console preset");
    assert_eq!(
        console["baseUrl"],
        "https://opencode.ai/inference/openai/v1"
    );
    assert_eq!(console["kind"], "openai-compatible");
    let zen = list
        .iter()
        .find(|p| p["id"] == "opencode-zen")
        .expect("legacy OpenCode Zen alias");
    assert_ne!(
        zen["defaultModel"], "grok-code",
        "legacy Zen preset must not default to the retired grok-code model"
    );
    assert_ne!(
        zen["baseUrl"], "https://opencode.ai/zen/v1/",
        "unexpected trailing slash in Zen URL"
    );

    // ---- User-defined / future provider preset ----
    let custom = ai.invoke("savePreset", &json!({ "preset": {
        "name": "Acme Future AI", "category": "Custom & future providers", "kind": "openai-compatible",
        "baseUrl": "https://ai.acme.test/v1", "defaultModel": "acme-coder-1",
        "models": ["acme-coder-1", "acme-reasoner-1"], "keyLabel": "Acme key", "notes": "Future endpoint"
    }})).unwrap();
    let saved = custom
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["name"] == "Acme Future AI")
        .cloned()
        .expect("custom preset saved");
    assert_eq!(saved["custom"], true);
    assert_eq!(saved["baseUrl"], "https://ai.acme.test/v1");
    assert_eq!(saved["models"].as_array().unwrap().len(), 2);
    let custom_id = saved["id"].as_str().unwrap().to_string();
    assert!(
        custom_id.starts_with("custom-"),
        "unexpected custom preset id: {custom_id}"
    );
    let bad_preset = ai.invoke("savePreset", &json!({ "preset": { "name": "Bad", "kind": "openai-compatible", "baseUrl": "ftp://nope", "defaultModel": "m" } }));
    assert!(bad_preset.is_err(), "invalid preset URL must be rejected");

    // A provider saved with a preset id inherits preset defaults (base URL, model, kind, category).
    let ds = ai.invoke("saveProvider", &json!({ "presetId": "deepseek", "label": "DeepSeek Work", "apiKey": "sk-deepseek-test-1234567890" })).unwrap();
    assert_eq!(ds["baseUrl"], "https://api.deepseek.com/v1");
    assert_eq!(ds["model"], "deepseek-chat");
    assert_eq!(ds["kind"], "openai-compatible");
    assert_eq!(ds["category"], "Cloud AI labs");
    assert_eq!(ds["configured"], true);
    assert_eq!(ds["hasKey"], true);
    ai.invoke("removeProvider", &json!({ "id": ds["id"] }))
        .unwrap();

    let after_remove = ai
        .invoke("removePreset", &json!({ "id": custom_id }))
        .unwrap();
    assert!(
        !after_remove
            .as_array()
            .unwrap()
            .iter()
            .any(|p| p["id"] == custom_id.as_str()),
        "custom preset must be removed"
    );

    // ---- Configure two mock providers ----
    let prov_a = ai.invoke("saveProvider", &json!({
        "label": "Mock A", "kind": "openai-compatible", "baseUrl": server_a.url("/v1"), "model": "mock-a", "apiKey": "sk-mock-a-1234567890abcd"
    })).unwrap();
    assert_eq!(prov_a["configured"], true);
    let a_id = prov_a["id"].as_str().unwrap().to_string();
    let test = ai.invoke("testProvider", &json!({ "id": a_id })).unwrap();
    assert_eq!(test["ok"], true, "provider test failed: {test}");
    assert!(test["message"]
        .as_str()
        .unwrap_or("")
        .contains("FROM_SERVER_A"));
    let prov_b = ai.invoke("saveProvider", &json!({
        "label": "Mock B", "kind": "openai-compatible", "baseUrl": server_b.url("/v1"), "model": "mock-b", "apiKey": "sk-mock-b-1234567890abcd"
    })).unwrap();
    let b_id = prov_b["id"].as_str().unwrap().to_string();
    assert_ne!(a_id, b_id);

    // ---- Preferences: AI enabled, A active, explain group routed to B ----
    {
        let st = store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap();
        let mut prefs = st.get_preferences(&pid).unwrap();
        prefs["ai"]["enabled"] = json!(true);
        prefs["ai"]["activeProviderId"] = json!(a_id);
        prefs["ai"]["featureProviders"] = json!({ "explain": b_id });
        st.save_preferences(&pid, &prefs).unwrap();
    }

    // ---- Multi-commit explain is routed to B and sends real commit messages + diffs ----
    let explain = ai.invoke("generate", &json!({ "feature": "explain-commits", "repoPath": p, "payload": { "shas": [sha_a, sha_b] } })).unwrap();
    assert_eq!(explain["text"], "FROM_SERVER_B");
    assert_eq!(explain["providerId"], b_id.as_str());
    let b_reqs = server_b.requests_matching("POST", "/chat/completions");
    assert!(
        b_reqs.iter().any(|r| {
            let t = r.body_text();
            t.contains("feat: add a")
                && t.contains("feat: add b")
                && t.contains("alpha")
                && t.contains("beta")
        }),
        "explain-commits prompt should contain selected commits and diffs"
    );
    assert!(b_reqs
        .iter()
        .all(|r| r.header("authorization") == "Bearer sk-mock-b-1234567890abcd"));
    assert_eq!(
        server_a
            .requests_matching("POST", "/chat/completions")
            .iter()
            .filter(|r| r.body_text().contains("feat: add a"))
            .count(),
        0,
        "explain request must not hit provider A"
    );

    // ---- Summarize branch (base auto-detected as main) also routed to B ----
    let branch = ai.invoke("generate", &json!({ "feature": "explain-branch", "repoPath": p, "payload": { "branch": "feature/ai", "base": "" } })).unwrap();
    assert_eq!(branch["text"], "FROM_SERVER_B");
    assert_eq!(branch["providerId"], b_id.as_str());
    let last_b = server_b
        .requests_matching("POST", "/chat/completions")
        .pop()
        .unwrap();
    let branch_prompt = last_b.body_text();
    assert!(
        branch_prompt.contains("Branch: feature/ai"),
        "branch prompt: {branch_prompt}"
    );
    assert!(
        branch_prompt.contains("Base: main"),
        "branch prompt: {branch_prompt}"
    );

    // ---- Stash message stays on active provider A (group "stash" not overridden) ----
    fs::write(dir.join("app.txt"), "wip-stash\n").unwrap();
    let stash = ai
        .invoke(
            "generate",
            &json!({ "feature": "stash-message", "repoPath": p, "payload": {} }),
        )
        .unwrap();
    assert_eq!(stash["text"], "stash: mock message");
    assert_eq!(stash["providerId"], a_id.as_str());
    assert!(server_a
        .requests_matching("POST", "/chat/completions")
        .iter()
        .any(|r| r.body_text().contains("wip-stash")));

    // Dirty working tree blocks recompose validation.
    let dirty_err = ai
        .invoke(
            "recomposePreview",
            &json!({ "repoPath": p, "shas": [sha_a, sha_b, sha_c] }),
        )
        .unwrap_err();
    assert!(
        dirty_err.contains("working-directory"),
        "unexpected dirty-tree error: {dirty_err}"
    );
    runner
        .run(&p, &["checkout", "--", "app.txt"], &RunOptions::default())
        .unwrap();

    // ---- Commit message generation routes to active A and includes the staged diff ----
    fs::write(dir.join("new-file.txt"), "new\n").unwrap();
    runner
        .run(&p, &["add", "new-file.txt"], &RunOptions::default())
        .unwrap();
    let commit_msg = ai
        .invoke(
            "generate",
            &json!({ "feature": "commit-message", "repoPath": p, "payload": {} }),
        )
        .unwrap();
    assert_eq!(commit_msg["text"], "FROM_SERVER_A");
    assert_eq!(commit_msg["providerId"], a_id.as_str());
    assert!(server_a
        .requests_matching("POST", "/chat/completions")
        .iter()
        .any(|r| r.body_text().contains("new-file.txt")));
    runner
        .run(&p, &["reset", "--hard", "HEAD"], &RunOptions::default())
        .unwrap();
    assert_eq!(
        git_text(&runner, &dir, &["status", "--porcelain"]),
        "",
        "working tree must be clean before recompose"
    );

    // ---- Restructure preview: AI combines A+B and omits C; backend preserves C as its own group ----
    let preview = ai
        .invoke(
            "recomposePreview",
            &json!({ "repoPath": p, "shas": [sha_a, sha_b, sha_c] }),
        )
        .unwrap();
    let groups = preview["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 2, "preview: {preview}");
    assert_eq!(groups[0]["message"], "feat: add a and b");
    assert_eq!(groups[0]["description"], "combined for review");
    assert_eq!(groups[0]["shas"].as_array().unwrap().len(), 2);
    assert_eq!(groups[1]["message"], "feat: add c");
    assert_eq!(groups[1]["shas"][0], sha_c.as_str());
    assert_eq!(preview["shas"], json!([sha_a, sha_b, sha_c]));
    let recompose_req = server_a
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .find(|r| r.body_text().contains("Selected commits to reorganize"))
        .expect("recompose request was sent");
    let prompt = recompose_req.body_text();
    for needle in [
        "feat: add a",
        "feat: add b",
        "feat: add c",
        "alpha",
        "beta",
        "gamma",
    ] {
        assert!(prompt.contains(needle), "recompose prompt missing {needle}");
    }

    // Incomplete plans are rejected before touching history.
    let incomplete = ai.invoke("recomposeApply", &json!({ "repoPath": p, "shas": [sha_a, sha_b, sha_c], "groups": [{ "message": "feat: add a and b", "shas": [sha_a, sha_b] }] })).unwrap_err();
    assert!(
        incomplete.contains("covers 2/3"),
        "unexpected incomplete-plan error: {incomplete}"
    );
    let unknown = ai.invoke("recomposeApply", &json!({ "repoPath": p, "shas": [sha_a, sha_b, sha_c], "groups": [{ "message": "x", "shas": [sha_a, sha_b, "deadbeef"] }] })).unwrap_err();
    assert!(
        unknown.contains("deadbeef"),
        "unexpected unknown-sha error: {unknown}"
    );
    assert_eq!(
        git_text(&runner, &dir, &["rev-parse", "HEAD"]),
        sha_c,
        "failed apply attempts must not rewrite history"
    );

    // ---- Apply approved plan: real interactive rebase + reword + fixup ----
    let apply_groups: Vec<Value> = groups.iter().map(|g| json!({ "title": g["title"], "message": g["message"], "description": g["description"], "shas": g["shas"] })).collect();
    let applied = ai
        .invoke(
            "recomposeApply",
            &json!({ "repoPath": p, "shas": [sha_a, sha_b, sha_c], "groups": apply_groups }),
        )
        .unwrap();
    assert_eq!(applied["paused"], false, "apply: {applied}");
    assert_eq!(applied["snapshot"]["operation"]["kind"], Value::Null);
    let subjects = git_text(&runner, &dir, &["log", "--format=%s"]);
    let subj: Vec<&str> = subjects.lines().collect();
    assert_eq!(
        subj,
        vec!["feat: add c", "feat: add a and b", "chore: base"],
        "unexpected history: {subj:?}"
    );
    let combined_body = git_text(&runner, &dir, &["log", "-1", "--format=%B", "HEAD~1"]);
    assert!(
        combined_body.contains("feat: add a and b"),
        "body: {combined_body}"
    );
    assert!(
        combined_body.contains("combined for review"),
        "body should contain description: {combined_body}"
    );
    assert!(
        combined_body.contains("Co-authored-by: Bob Builder <bob@example.test>"),
        "body should preserve second author as co-author: {combined_body}"
    );
    assert_eq!(
        git_text(&runner, &dir, &["status", "--porcelain"]),
        "",
        "tree must stay clean after recompose"
    );
    assert!(
        dir.join("a.txt").exists() && dir.join("b.txt").exists() && dir.join("c.txt").exists(),
        "combined commit must keep all files"
    );
    let new_head = git_text(&runner, &dir, &["rev-parse", "HEAD"]);
    let new_parent = git_text(&runner, &dir, &["rev-parse", "HEAD~1"]);
    assert_ne!(new_head, sha_c);
    assert_ne!(
        new_parent, sha_a,
        "recompose must create a new combined commit"
    );
    assert_eq!(
        git_text(&runner, &dir, &["log", "-1", "--format=%s", &new_head]),
        "feat: add c"
    );
    assert_eq!(
        git_text(&runner, &dir, &["log", "-1", "--format=%s", &new_parent]),
        "feat: add a and b"
    );

    // Usage was recorded for every completion (success + failures) with the right provider ids.
    let usage = ai.invoke("usage", &json!({ "limit": 50 })).unwrap();
    let entries = usage["entries"].as_array().unwrap();
    assert!(entries.len() >= 5, "expected usage entries: {usage}");
    assert!(
        entries.iter().any(|e| e["providerId"] == b_id.as_str()),
        "routed explain calls recorded under provider B"
    );
    assert!(
        entries.iter().any(|e| e["providerId"] == a_id.as_str()),
        "active provider calls recorded under provider A"
    );
    assert!(
        entries.iter().any(|e| e["feature"] == "recompose-commits"),
        "recompose usage recorded"
    );
    assert!(usage["today"]["requests"].as_i64().unwrap_or(0) >= 5);
}

#[test]
fn opencode_go_preset_inheritance_and_required_headers() {
    let dir = temp_repo("ai-opencode-go");
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    // Preset inheritance: base URL, default model and session ID are filled in from the preset.
    let go = ai.invoke("saveProvider", &json!({
        "presetId": "opencode-go", "label": "OpenCode Go", "apiKey": "oc_sk_go_test_1234567890abcdef"
    })).unwrap();
    assert_eq!(go["baseUrl"], "https://opencode.ai/inference/go/openai/v1");
    assert_eq!(go["model"], "glm-5.3");
    assert_eq!(go["kind"], "openai-compatible");
    assert_eq!(go["category"], "Developer & coding platforms");
    assert_eq!(go["configured"], true);
    assert!(
        go["sessionId"].as_str().unwrap_or("").starts_with("ses_"),
        "Go provider should get a stable session id: {go}"
    );
    let go_id = go["id"].as_str().unwrap().to_string();
    let go_session = go["sessionId"].as_str().unwrap().to_string();
    // Editing keeps the same session ID.
    let go_edited = ai
        .invoke(
            "saveProvider",
            &json!({ "id": go_id, "label": "OpenCode Go edited", "kind": "openai-compatible" }),
        )
        .unwrap();
    assert_eq!(go_edited["sessionId"], go_session.as_str());
    ai.invoke("removeProvider", &json!({ "id": go_id }))
        .unwrap();

    let console = ai.invoke("saveProvider", &json!({
        "presetId": "opencode-console", "label": "OpenCode Console", "apiKey": "oc_sk_console_test_1234567890"
    })).unwrap();
    assert_eq!(
        console["baseUrl"],
        "https://opencode.ai/inference/openai/v1"
    );
    assert_eq!(console["model"], "glm-5.3");
    assert!(console["sessionId"]
        .as_str()
        .unwrap_or("")
        .starts_with("ses_"));
    let console_id = console["id"].as_str().unwrap().to_string();
    ai.invoke("removeProvider", &json!({ "id": console_id }))
        .unwrap();

    // Request headers required by OpenCode Go/Console: identifying User-Agent + stable
    // x-opencode-session header. Point the preset at a local mock server to inspect the wire format.
    let server = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            (200, ai_chat_response("OK"))
        } else {
            (404, "{}".to_string())
        }
    });
    let mock_go = ai.invoke("saveProvider", &json!({
        "presetId": "opencode-go", "label": "OpenCode Go (mock)", "baseUrl": server.url("/go/openai/v1"),
        "apiKey": "oc_sk_mock_go_1234567890abcdef"
    })).unwrap();
    let mock_id = mock_go["id"].as_str().unwrap().to_string();
    assert_eq!(mock_go["model"], "glm-5.3");
    let first = ai
        .invoke("testProvider", &json!({ "id": mock_id }))
        .unwrap();
    assert_eq!(first["ok"], true, "mock Go test failed: {first}");
    let second = ai
        .invoke("testProvider", &json!({ "id": mock_id }))
        .unwrap();
    assert_eq!(second["ok"], true, "second mock Go test failed: {second}");
    let reqs = server.requests_matching("POST", "/chat/completions");
    assert_eq!(
        reqs.len(),
        2,
        "expected two Go completion requests: {reqs:?}"
    );
    let expected_ua = format!("atlasgit/{}", env!("CARGO_PKG_VERSION"));
    for req in &reqs {
        assert_eq!(
            req.header("authorization"),
            "Bearer oc_sk_mock_go_1234567890abcdef"
        );
        assert_eq!(
            req.header("user-agent"),
            expected_ua,
            "Go requires an identifying client User-Agent"
        );
        let session = req.header("x-opencode-session");
        assert!(
            session.starts_with("ses_"),
            "missing/invalid x-opencode-session header: {session}"
        );
        assert!(
            !session.to_lowercase().contains("ureq"),
            "session header must not be a library default"
        );
        assert_eq!(req.json()["model"], "glm-5.3");
    }
    assert_eq!(
        reqs[0].header("x-opencode-session"),
        reqs[1].header("x-opencode-session"),
        "session ID must stay stable across requests"
    );
    assert_eq!(
        reqs[0].header("x-opencode-session"),
        mock_go["sessionId"].as_str().unwrap()
    );
    ai.invoke("removeProvider", &json!({ "id": mock_id }))
        .unwrap();
}

#[test]
fn opencode_go_reasoning_only_response_is_accepted() {
    let dir = temp_repo("ai-opencode-reasoning");
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    // OpenCode Go's DeepSeek V4.1 Flash route can intermittently return the answer only in
    // reasoning_content with content null/empty. Connectivity tests and features must accept it.
    let server = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            let body = req.json();
            let system = body["messages"][0]["content"].as_str().unwrap_or("");
            let (content, reasoning) = if system.contains("connectivity test") {
                (Value::Null, "The user asks for OK. OK")
            } else {
                (json!(""), "FALLBACK_REPLY")
            };
            (200, json!({
                "id": "mock-chat",
                "choices": [{
                    "index": 0,
                    "message": { "role": "assistant", "content": content, "reasoning_content": reasoning },
                    "finish_reason": "stop"
                }],
                "usage": { "prompt_tokens": 8, "completion_tokens": 0, "total_tokens": 8 }
            }).to_string())
        } else {
            (404, "{}".to_string())
        }
    });

    let tested = ai
        .invoke(
            "testProviderConfig",
            &json!({
                "presetId": "opencode-go",
                "label": "OpenCode Go (Console subscription)",
                "kind": "openai-compatible",
                "baseUrl": server.url("/go/openai/v1"),
                "model": "deepseek-v4.1-flash",
                "apiKey": "oc_sk_reasoning_test_1234567890abcdef"
            }),
        )
        .unwrap();
    assert_eq!(
        tested["ok"], true,
        "reasoning-only connectivity response must pass: {tested}"
    );
    assert!(
        tested["message"].as_str().unwrap_or("").contains("OK"),
        "test response should surface the reasoning reply: {tested}"
    );
    let reqs = server.requests_matching("POST", "/chat/completions");
    assert_eq!(
        reqs.len(),
        1,
        "connection test should succeed in one request: {reqs:?}"
    );
    let body = reqs[0].json();
    assert_eq!(body["model"], "deepseek-v4.1-flash");
    assert!(
        body["max_tokens"].as_i64().unwrap_or(0) >= 4096,
        "reasoning models need a generous max_tokens budget so they do not spend it all on hidden reasoning: {body}"
    );

    let prov = ai
        .invoke(
            "saveProvider",
            &json!({
                "presetId": "opencode-go",
                "label": "OpenCode Go",
                "baseUrl": server.url("/go/openai/v1"),
                "model": "deepseek-v4.1-flash",
                "apiKey": "oc_sk_reasoning_test_1234567890abcdef"
            }),
        )
        .unwrap();
    let pid = prov["id"].as_str().unwrap().to_string();
    {
        let st = store.lock().unwrap();
        let profile = st.get_active_profile_id().unwrap();
        let mut prefs = st.get_preferences(&profile).unwrap();
        prefs["ai"]["enabled"] = json!(true);
        prefs["ai"]["activeProviderId"] = json!(pid);
        st.save_preferences(&profile, &prefs).unwrap();
    }
    let generated = ai
        .invoke(
            "generate",
            &json!({
                "feature": "custom",
                "repoPath": dir.to_str().unwrap(),
                "customPrompt": "Say hi",
                "payload": {}
            }),
        )
        .unwrap();
    assert_eq!(generated["text"], "FALLBACK_REPLY");
}

#[test]
fn opencode_custom_provider_gets_required_headers() {
    let dir = temp_repo("ai-opencode-custom");
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    let server = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            (200, ai_chat_response("OK"))
        } else {
            (404, "{}".to_string())
        }
    });
    // A hand-entered provider (no OpenCode preset) pointing at an OpenCode gateway URL must still
    // get a stable session ID and the Go/Console-required headers, even if the URL is a proxy.
    let custom = ai
        .invoke(
            "saveProvider",
            &json!({
                "label": "Open Code",
                "kind": "openai-compatible",
                "baseUrl": server.url("/opencode.ai/go/openai/v1"),
                "model": "deepseek-v4.1-flash",
                "apiKey": "oc_sk_custom_1234567890abcdef"
            }),
        )
        .unwrap();
    assert_eq!(custom["baseUrl"], server.url("/opencode.ai/go/openai/v1"));
    assert!(
        custom["sessionId"]
            .as_str()
            .unwrap_or("")
            .starts_with("ses_"),
        "custom OpenCode provider should get a stable session id: {custom}"
    );
    let id = custom["id"].as_str().unwrap().to_string();
    let test = ai.invoke("testProvider", &json!({ "id": id })).unwrap();
    assert_eq!(
        test["ok"], true,
        "custom OpenCode provider test failed: {test}"
    );
    let reqs = server.requests_matching("POST", "/chat/completions");
    assert_eq!(reqs.len(), 1, "expected one completion request: {reqs:?}");
    assert_eq!(
        reqs[0].header("x-opencode-session"),
        custom["sessionId"].as_str().unwrap()
    );
    assert_eq!(
        reqs[0].header("user-agent"),
        format!("atlasgit/{}", env!("CARGO_PKG_VERSION"))
    );
    assert_eq!(
        reqs[0].header("authorization"),
        "Bearer oc_sk_custom_1234567890abcdef"
    );
    ai.invoke("removeProvider", &json!({ "id": id })).unwrap();
}

#[test]
fn ai_model_discovery_and_test_before_save_flow() {
    let dir = temp_repo("ai-models");
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    let server = MockServer::start(|req| {
        if req.method == "GET" && req.path.ends_with("/models") {
            (
                200,
                json!({
                    "object": "list",
                    "data": [{ "id": "model-b" }, { "id": "model-a" }, { "id": "model-b" }]
                })
                .to_string(),
            )
        } else if req.method == "POST" && req.path.ends_with("/chat/completions") {
            (200, ai_chat_response("OK"))
        } else if req.method == "GET" && req.path.ends_with("/api/tags") {
            (
                200,
                json!({ "models": [{ "name": "qwen2.5-coder:7b" }, { "name": "llama3.2:3b" }] })
                    .to_string(),
            )
        } else {
            (404, "{}".to_string())
        }
    });

    // Model discovery works from unsaved dialog settings and sends the API key + User-Agent.
    let discovered = ai.invoke("listModels", &json!({
        "label": "Mock OpenAI", "kind": "openai-compatible", "baseUrl": server.url("/openai/v1"),
        "apiKey": "sk-list-1234567890abcdef"
    })).unwrap();
    assert_eq!(discovered["models"], json!(["model-a", "model-b"]));
    let get_reqs = server.requests_matching("GET", "/openai/v1/models");
    assert_eq!(get_reqs.len(), 1);
    assert_eq!(
        get_reqs[0].header("authorization"),
        "Bearer sk-list-1234567890abcdef"
    );
    assert_eq!(
        get_reqs[0].header("user-agent"),
        format!("atlasgit/{}", env!("CARGO_PKG_VERSION"))
    );

    // Ollama's native /api/tags endpoint is supported too.
    let ollama = ai
        .invoke(
            "listModels",
            &json!({
                "label": "Ollama", "kind": "ollama", "baseUrl": server.url("")
            }),
        )
        .unwrap();
    assert_eq!(ollama["models"], json!(["llama3.2:3b", "qwen2.5-coder:7b"]));

    // Testing unsaved settings succeeds without creating a provider.
    let tested = ai.invoke("testProviderConfig", &json!({
        "label": "Mock OpenAI", "kind": "openai-compatible", "baseUrl": server.url("/openai/v1"),
        "model": "model-a", "apiKey": "sk-list-1234567890abcdef"
    })).unwrap();
    assert_eq!(tested["ok"], true, "testProviderConfig failed: {tested}");
    assert_eq!(
        ai.invoke("listProviders", &json!(null))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        0,
        "testing must not save a provider"
    );

    // Saving twice (for example a double click) updates one provider instead of creating duplicates.
    let first = ai.invoke("saveProvider", &json!({
        "label": "Mock OpenAI", "kind": "openai-compatible", "baseUrl": server.url("/openai/v1"),
        "model": "model-a", "apiKey": "sk-list-1234567890abcdef"
    })).unwrap();
    let second = ai.invoke("saveProvider", &json!({
        "label": "Mock OpenAI", "kind": "openai-compatible", "baseUrl": server.url("/openai/v1"),
        "model": "model-a", "apiKey": "sk-list-1234567890abcdef"
    })).unwrap();
    assert_eq!(
        first["id"], second["id"],
        "saving the same provider twice must reuse the existing provider"
    );
    let list = ai.invoke("listProviders", &json!(null)).unwrap();
    assert_eq!(
        list.as_array().unwrap().len(),
        1,
        "duplicate provider cards were created: {list}"
    );
    assert_eq!(list[0]["id"], first["id"]);

    // Editing an existing provider re-tests with the stored key when apiKey is omitted.
    let retest = ai
        .invoke(
            "testProviderConfig",
            &json!({
                "id": first["id"], "label": "Mock OpenAI", "kind": "openai-compatible",
                "baseUrl": server.url("/openai/v1"), "model": "model-a"
            }),
        )
        .unwrap();
    assert_eq!(retest["ok"], true, "stored-key retest failed: {retest}");
    let posts = server.requests_matching("POST", "/chat/completions");
    assert_eq!(posts.len(), 2);
    assert!(posts
        .iter()
        .all(|r| r.header("authorization") == "Bearer sk-list-1234567890abcdef"));

    // listModels also works for a saved provider using its stored key.
    let saved_models = ai.invoke("listModels", &json!({
        "id": first["id"], "label": "Mock OpenAI", "kind": "openai-compatible", "baseUrl": server.url("/openai/v1")
    })).unwrap();
    assert_eq!(saved_models["models"], json!(["model-a", "model-b"]));
    let model_gets = server.requests_matching("GET", "/openai/v1/models");
    assert_eq!(
        model_gets.len(),
        2,
        "one unsaved discovery call plus the saved-provider refresh"
    );
    assert_eq!(
        model_gets[1].header("authorization"),
        "Bearer sk-list-1234567890abcdef"
    );
}

#[test]
fn ai_feature_prompts_and_commit_composer_with_mock_provider() {
    let dir = temp_repo("ai2");
    let p = dir.to_str().unwrap().to_string();
    let runner = GitRunner::new("git");
    let base_sha = commit_file(&runner, &dir, "README.md", "# Base\n", "chore: base");
    runner
        .run(
            &p,
            &["checkout", "-b", "feature/work"],
            &RunOptions::default(),
        )
        .unwrap();
    let feat_sha = commit_file(
        &runner,
        &dir,
        "feature.txt",
        "feature content\n",
        "feat: work",
    );

    let server = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            let body = req.json();
            let system = body["messages"][0]["content"].as_str().unwrap_or("");
            let content = if system
                .contains("You organize uncommitted changes into logical commits")
            {
                json!({ "groups": [{ "title": "Docs", "message": "docs: add notes", "description": "Adds notes", "files": ["notes.txt"] }] }).to_string()
            } else {
                "MOCK_OK".to_string()
            };
            (200, ai_chat_response(&content))
        } else {
            (404, "{}".to_string())
        }
    });

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    let prov = ai.invoke("saveProvider", &json!({ "label": "Mock AI", "kind": "openai-compatible", "baseUrl": server.url("/v1"), "model": "mock-model", "apiKey": "sk-mock-1234567890" })).unwrap();
    let pid = prov["id"].as_str().unwrap().to_string();
    assert_eq!(prov["configured"], true);
    {
        let st = store.lock().unwrap();
        let profile = st.get_active_profile_id().unwrap();
        let mut prefs = st.get_preferences(&profile).unwrap();
        prefs["ai"]["enabled"] = json!(true);
        prefs["ai"]["activeProviderId"] = json!(pid);
        st.save_preferences(&profile, &prefs).unwrap();
    }

    // Working changes: two untracked files for composer + working-diff prompts.
    fs::write(dir.join("notes.txt"), "notes body\n").unwrap();
    fs::write(dir.join("src.txt"), "source body\n").unwrap();

    let gen = |feature: &str, payload: Value| -> Value {
        ai.invoke(
            "generate",
            &json!({ "feature": feature, "repoPath": p, "payload": payload }),
        )
        .unwrap()
    };
    let single = gen("explain-commit", json!({ "sha": feat_sha }));
    assert_eq!(single["text"], "MOCK_OK");
    assert_eq!(single["providerId"], pid.as_str());
    let working = gen("explain-working", json!({}));
    assert_eq!(working["text"], "MOCK_OK");
    let review = gen("code-review", json!({ "sha": feat_sha }));
    assert_eq!(review["text"], "MOCK_OK");
    let review_branch = gen(
        "code-review",
        json!({ "sourceBranch": "feature/work", "targetBranch": "main" }),
    );
    assert_eq!(review_branch["text"], "MOCK_OK");
    let changelog = gen("changelog", json!({ "from": base_sha, "to": "HEAD" }));
    assert_eq!(changelog["text"], "MOCK_OK");
    let pr_title = gen(
        "pr-title",
        json!({ "sourceBranch": "feature/work", "targetBranch": "main" }),
    );
    assert_eq!(pr_title["text"], "MOCK_OK");
    let pr_desc = gen(
        "pr-description",
        json!({ "sourceBranch": "feature/work", "targetBranch": "main" }),
    );
    assert_eq!(pr_desc["text"], "MOCK_OK");
    let custom = ai.invoke("generate", &json!({ "feature": "custom", "repoPath": p, "customPrompt": "Explain the sky in one line", "payload": {} })).unwrap();
    assert_eq!(custom["text"], "MOCK_OK");

    let reqs = server.requests_matching("POST", "/chat/completions");
    let find_prompt = |needle: &str| -> String {
        reqs.iter()
            .find(|r| r.body_text().contains(needle))
            .unwrap_or_else(|| panic!("no provider request contained {needle}"))
            .body_text()
    };
    let p_single = find_prompt("You explain Git commits to developers");
    assert!(
        p_single.contains("feat: work")
            && p_single.contains("feature.txt")
            && p_single.contains("feature content"),
        "explain-commit prompt: {p_single}"
    );
    let p_working = find_prompt("You summarize uncommitted working changes");
    assert!(
        p_working.contains("notes.txt")
            && p_working.contains("notes body")
            && p_working.contains("src.txt"),
        "explain-working prompt should include untracked content: {p_working}"
    );
    let p_review = find_prompt("You are a careful senior code reviewer");
    assert!(
        p_review.contains("feature.txt") && p_review.contains("feature content"),
        "code-review prompt: {p_review}"
    );
    let review_reqs: Vec<String> = reqs
        .iter()
        .filter(|r| r.body_text().contains("careful senior code reviewer"))
        .map(|r| r.body_text())
        .collect();
    assert_eq!(
        review_reqs.len(),
        2,
        "expected one single-commit review request and one branch-range review request"
    );
    assert!(
        review_reqs
            .iter()
            .all(|t| t.contains("feature.txt") && t.contains("feature content")),
        "both review prompts should contain the real diff: {review_reqs:?}"
    );
    let p_changelog = find_prompt("Generate a Markdown changelog");
    assert!(
        p_changelog.contains("feat: work") && p_changelog.contains(&base_sha),
        "changelog prompt should list commits in range: {p_changelog}"
    );
    let p_pr_title = find_prompt("Write a concise pull request title");
    assert!(
        p_pr_title.contains("feature/work")
            && p_pr_title.contains("main")
            && p_pr_title.contains("feature content"),
        "PR title prompt: {p_pr_title}"
    );
    let p_pr_desc = find_prompt("Write a clear pull request description");
    assert!(
        p_pr_desc.contains("feature/work") && p_pr_desc.contains("feature content"),
        "PR description prompt: {p_pr_desc}"
    );
    let p_custom = find_prompt("Explain the sky in one line");
    assert!(
        p_custom.contains("You are a helpful assistant"),
        "custom prompt: {p_custom}"
    );

    // ---- Commit planning: AI groups one file, backend appends a "Remaining changes" group for the omitted file ----
    let composed = ai
        .invoke("composeCommits", &json!({ "repoPath": p }))
        .unwrap();
    let groups = composed["groups"].as_array().unwrap();
    assert_eq!(groups.len(), 2, "composed groups: {composed}");
    assert_eq!(groups[0]["title"], "Docs");
    assert_eq!(groups[0]["message"], "docs: add notes");
    assert_eq!(groups[0]["description"], "Adds notes");
    assert_eq!(groups[0]["files"], json!(["notes.txt"]));
    assert_eq!(groups[1]["title"], "Remaining changes");
    assert_eq!(groups[1]["files"], json!(["src.txt"]));
    let all_reqs = server.requests_matching("POST", "/chat/completions");
    let compose_prompt = all_reqs
        .iter()
        .find(|r| {
            r.body_text()
                .contains("You organize uncommitted changes into logical commits")
        })
        .map(|r| r.body_text())
        .unwrap_or_else(|| panic!("compose request was not captured"))
        .to_string();
    assert!(
        compose_prompt.contains("notes.txt")
            && compose_prompt.contains("src.txt")
            && compose_prompt.contains("notes body"),
        "compose prompt should include changed files and diff: {compose_prompt}"
    );

    // Invalid bucket paths are rejected without committing.
    let invalid = ai
        .invoke(
            "applyComposerBucket",
            &json!({ "repoPath": p, "files": ["does-not-exist.txt"], "message": "never" }),
        )
        .unwrap_err();
    assert!(
        invalid.contains("None of the selected files"),
        "unexpected invalid-bucket error: {invalid}"
    );
    assert_eq!(
        git_text(&runner, &dir, &["log", "-1", "--format=%s"]),
        "feat: work"
    );

    let first = ai.invoke("applyComposerBucket", &json!({ "repoPath": p, "files": ["notes.txt"], "message": "docs: add notes", "description": "Adds notes" })).unwrap();
    assert!(first["sha"].as_str().unwrap().len() >= 7);
    assert_eq!(
        git_text(&runner, &dir, &["log", "-1", "--format=%s"]),
        "docs: add notes"
    );
    let first_body = git_text(&runner, &dir, &["log", "-1", "--format=%B"]);
    assert!(
        first_body.contains("Adds notes"),
        "commit body: {first_body}"
    );
    let first_files = git_text(&runner, &dir, &["show", "--name-only", "--format=", "HEAD"]);
    assert_eq!(
        first_files, "notes.txt",
        "first composed commit should contain only its group's file"
    );
    let status_mid = git_text(&runner, &dir, &["status", "--porcelain"]);
    assert_eq!(
        status_mid, "?? src.txt",
        "omitted file should still be pending: {status_mid}"
    );

    let second = ai.invoke("applyComposerBucket", &json!({ "repoPath": p, "files": ["src.txt"], "message": "chore: include remaining changes" })).unwrap();
    assert!(second["sha"].as_str().unwrap().len() >= 7);
    assert_eq!(
        git_text(&runner, &dir, &["log", "-1", "--format=%s"]),
        "chore: include remaining changes"
    );
    let second_files = git_text(&runner, &dir, &["show", "--name-only", "--format=", "HEAD"]);
    assert_eq!(second_files, "src.txt");
    assert_eq!(
        git_text(&runner, &dir, &["status", "--porcelain"]),
        "",
        "tree clean after applying both composer groups"
    );
    let subjects = git_text(&runner, &dir, &["log", "--format=%s"]);
    assert_eq!(
        subjects.lines().collect::<Vec<_>>(),
        vec![
            "chore: include remaining changes",
            "docs: add notes",
            "feat: work",
            "chore: base"
        ]
    );

    let usage = ai.invoke("usage", &json!({ "limit": 50 })).unwrap();
    let features: Vec<String> = usage["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["feature"].as_str().map(|s| s.to_string()))
        .collect();
    for key in [
        "explain-commit",
        "explain-working",
        "code-review",
        "changelog",
        "pr-title",
        "pr-description",
        "custom",
        "commit-composer",
    ] {
        assert!(
            features.iter().any(|f| f == key),
            "usage missing feature {key}: {features:?}"
        );
    }
}

#[test]
fn ai_precommit_review_branch_name_file_explain_and_gitignore() {
    let dir = temp_repo("ai3");
    let p = dir.to_str().unwrap().to_string();
    let runner = GitRunner::new("git");
    commit_file(
        &runner,
        &dir,
        "app.js",
        "console.log('v1');\n",
        "feat: initial app",
    );
    fs::write(dir.join("app.js"), "console.log('v2');\n").unwrap();
    fs::write(dir.join("staged.txt"), "staged body content\n").unwrap();
    fs::write(
        dir.join("package.json"),
        "{\"name\":\"demo\",\"dependencies\":{\"react\":\"19\"}}\n",
    )
    .unwrap();
    runner
        .run(&p, &["add", "staged.txt"], &RunOptions::default())
        .unwrap();

    let server = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            let body = req.json();
            let system = body["messages"][0]["content"].as_str().unwrap_or("");
            let content = if system.contains("pre-commit review") {
                "Verdict: Ready to commit\nFindings: No issues found."
            } else if system.contains("Suggest a short Git branch name") {
                "`feat/add-login-flow`\n"
            } else if system.contains("You explain a single file") {
                "FILE_EXPLANATION_MOCK"
            } else if system.contains("Write a practical .gitignore") {
                "```\nnode_modules/\n.env\n```"
            } else {
                "MOCK_OK"
            };
            (200, ai_chat_response(content))
        } else {
            (404, "{}".to_string())
        }
    });

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());
    let prov = ai.invoke("saveProvider", &json!({ "label": "Mock AI", "kind": "openai-compatible", "baseUrl": server.url("/v1"), "model": "mock-model", "apiKey": "sk-mock-1234567890" })).unwrap();
    let pid = prov["id"].as_str().unwrap().to_string();
    {
        let st = store.lock().unwrap();
        let profile = st.get_active_profile_id().unwrap();
        let mut prefs = st.get_preferences(&profile).unwrap();
        prefs["ai"]["enabled"] = json!(true);
        prefs["ai"]["activeProviderId"] = json!(pid);
        prefs["ai"]["explainInstructions"] = json!("Keep it short and actionable.");
        st.save_preferences(&profile, &prefs).unwrap();
    }

    let gen = |feature: &str, payload: Value| -> Value {
        ai.invoke(
            "generate",
            &json!({ "feature": feature, "repoPath": p, "payload": payload }),
        )
        .unwrap()
    };

    // 1) Pre-commit review: only staged changes are sent, never unstaged ones.
    let review = gen("pre-commit-review", json!({}));
    assert_eq!(
        review["text"],
        "Verdict: Ready to commit\nFindings: No issues found."
    );
    let review_req = server
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .next_back()
        .unwrap();
    let review_prompt = review_req.body_text();
    assert!(
        review_prompt.contains("staged.txt") && review_prompt.contains("staged body content"),
        "review prompt should include staged diff: {review_prompt}"
    );
    assert!(
        !review_prompt.contains("console.log('v2')"),
        "review prompt must not include unstaged worktree changes: {review_prompt}"
    );
    assert!(
        review_prompt.contains("Keep it short and actionable."),
        "explain instructions should apply: {review_prompt}"
    );

    // 2) Branch-name suggestion from description and from working changes.
    let named = gen(
        "branch-name",
        json!({ "description": "Add a login flow for OAuth users" }),
    );
    assert_eq!(named["text"], "feat/add-login-flow");
    let named_prompt = server
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .next_back()
        .unwrap()
        .body_text();
    assert!(named_prompt.contains("Add a login flow for OAuth users"));
    let named_changes = gen("branch-name", json!({}));
    assert_eq!(named_changes["text"], "feat/add-login-flow");
    let changes_prompt = server
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .next_back()
        .unwrap()
        .body_text();
    assert!(
        changes_prompt.contains("app.js") && changes_prompt.contains("console.log('v2')"),
        "branch-name should use working diff when no description: {changes_prompt}"
    );
    let named_empty = ai.invoke(
        "generate",
        &json!({ "feature": "branch-name", "repoPath": p, "payload": { "description": "" } }),
    );
    assert!(
        named_empty.is_ok(),
        "working changes exist so branch-name should work without description"
    );

    // 3) Explain file: includes repository-relative content + follow history; rejects traversal paths.
    let file = gen("explain-file", json!({ "path": "app.js" }));
    assert_eq!(file["text"], "FILE_EXPLANATION_MOCK");
    let file_prompt = server
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .next_back()
        .unwrap()
        .body_text();
    assert!(
        file_prompt.contains("File: app.js")
            && file_prompt.contains("console.log('v2')")
            && file_prompt.contains("feat: initial app"),
        "explain-file prompt: {file_prompt}"
    );
    let traversal = ai.invoke("generate", &json!({ "feature": "explain-file", "repoPath": p, "payload": { "path": "../secret.txt" } }));
    assert!(traversal.is_err(), "path traversal must be rejected");

    // 4) .gitignore generation from detected project files; fences stripped.
    let gi = gen("gitignore", json!({}));
    assert_eq!(gi["text"], "node_modules/\n.env");
    let gi_prompt = server
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .next_back()
        .unwrap()
        .body_text();
    assert!(
        gi_prompt.contains("package.json") && gi_prompt.contains("\"react\""),
        "gitignore prompt should include manifests: {gi_prompt}"
    );

    // Usage records the new feature keys under the active provider.
    let usage = ai.invoke("usage", &json!({ "limit": 50 })).unwrap();
    let features: Vec<String> = usage["entries"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["feature"].as_str().map(|s| s.to_string()))
        .collect();
    for key in [
        "pre-commit-review",
        "branch-name",
        "explain-file",
        "gitignore",
    ] {
        assert!(
            features.iter().any(|f| f == key),
            "usage missing feature {key}: {features:?}"
        );
    }
}

#[test]
fn copilot_brief_standup_chat_and_sanitized_command_plan() {
    let dir = temp_repo("ai-copilot");
    let p = dir.to_str().unwrap().to_string();
    let runner = GitRunner::new("git");
    commit_file(&runner, &dir, "app.txt", "base\n", "chore: base commit");
    runner
        .run(
            &p,
            &["checkout", "-b", "feature/copilot"],
            &RunOptions::default(),
        )
        .unwrap();
    commit_file(
        &runner,
        &dir,
        "feature.txt",
        "feature body\n",
        "feat: recent copilot work",
    );
    // Local bare remote so remote-dependent plan steps (push/fetch/pull) are allowed.
    let remote_dir = dir.parent().unwrap().join(format!(
        "{}-remote.git",
        dir.file_name().unwrap().to_string_lossy()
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
            &p,
            &["remote", "add", "origin", remote_dir.to_str().unwrap()],
            &RunOptions::default(),
        )
        .unwrap();
    // Working changes: modified tracked file, untracked file, and one staged file.
    fs::write(dir.join("app.txt"), "base\nwork in progress\n").unwrap();
    fs::write(dir.join("notes.txt"), "notes body\n").unwrap();
    fs::write(dir.join("staged.txt"), "staged body\n").unwrap();
    runner
        .run(&p, &["add", "staged.txt"], &RunOptions::default())
        .unwrap();

    let plan_json = json!({
        "summary": "Create a branch, stage real files, discard notes, commit and tag",
        "steps": [
            { "action": "create-branch", "name": "feat/copilot-demo", "checkout": true, "explain": "Create a feature branch" },
            { "action": "create-branch", "name": "bad branch name", "explain": "invalid branch name" },
            { "action": "stage-files", "paths": ["app.txt", "ghost.txt", "notes.txt", "app.txt"], "explain": "Stage real files only" },
            { "action": "checkout-branch", "name": "main", "explain": "Switch to existing branch" },
            { "action": "checkout-branch", "name": "does-not-exist", "explain": "invalid checkout" },
            { "action": "discard-files", "paths": ["ghost.txt"], "explain": "invalid discard" },
            { "action": "discard-files", "paths": ["notes.txt"], "explain": "Discard notes permanently" },
            { "action": "commit", "message": "feat: add copilot work\n\nLonger body from message", "explain": "Commit staged work" },
            { "action": "push", "explain": "Push branch" },
            { "action": "create-tag", "name": "v9.9.9", "message": "AI tag", "annotated": true, "explain": "Tag release" },
            { "action": "delete-everything", "explain": "unknown action" },
            { "action": "stage-files", "paths": ["../secret.txt"], "explain": "traversal attempt" }
        ]
    }).to_string();
    let plan_for_mock = plan_json.clone();

    let server_a = MockServer::start(|req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            (200, ai_chat_response("FROM_SERVER_A"))
        } else {
            (404, "{}".to_string())
        }
    });
    let server_b = MockServer::start(move |req| {
        if req.method == "POST" && req.path.ends_with("/chat/completions") {
            let body = req.json();
            let system = body["messages"][0]["content"].as_str().unwrap_or("");
            let text = req.body_text();
            let content = if system.contains("convert a developer's plain-English Git request") {
                if text.contains("GARBAGE") {
                    "this is not JSON at all".to_string()
                } else if text.contains("NOTHING") {
                    json!({ "summary": "Nothing to do", "steps": [] }).to_string()
                } else {
                    plan_for_mock.clone()
                }
            } else {
                "COPILOT_B_REPLY".to_string()
            };
            (200, ai_chat_response(&content))
        } else {
            (404, "{}".to_string())
        }
    });

    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logger = Arc::new(Logger::new_headless(dir.join("logs").to_str().unwrap()));
    let git = Arc::new(GitEngine::new_headless(store.clone()));
    let team = Arc::new(TeamService::new(store.clone(), logger.clone()));
    let ai = AiService::new(store.clone(), git.clone(), logger.clone(), team.clone());

    let prov_a = ai.invoke("saveProvider", &json!({
        "label": "Mock A", "kind": "openai-compatible", "baseUrl": server_a.url("/v1"), "model": "mock-a", "apiKey": "sk-mock-a-1234567890abcd"
    })).unwrap();
    let a_id = prov_a["id"].as_str().unwrap().to_string();
    let prov_b = ai.invoke("saveProvider", &json!({
        "label": "Mock B", "kind": "openai-compatible", "baseUrl": server_b.url("/v1"), "model": "mock-b", "apiKey": "sk-mock-b-1234567890abcd"
    })).unwrap();
    let b_id = prov_b["id"].as_str().unwrap().to_string();
    {
        let st = store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap();
        let mut prefs = st.get_preferences(&pid).unwrap();
        prefs["ai"]["enabled"] = json!(true);
        prefs["ai"]["activeProviderId"] = json!(a_id);
        prefs["ai"]["featureProviders"] = json!({ "copilot": b_id });
        st.save_preferences(&pid, &prefs).unwrap();
    }

    // ---- Project brief: grounded in real state, routed to the Copilot provider B ----
    let brief = ai
        .invoke(
            "generate",
            &json!({ "feature": "repo-brief", "repoPath": p, "payload": {} }),
        )
        .unwrap();
    assert_eq!(brief["text"], "COPILOT_B_REPLY");
    assert_eq!(brief["providerId"], b_id.as_str());
    let brief_req = server_b
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .find(|r| r.body_text().contains("concise Git workflow assistant"))
        .expect("brief request sent");
    let brief_prompt = brief_req.body_text();
    for needle in [
        "Current branch: feature/copilot",
        "Staged: staged.txt",
        "Untracked: notes.txt",
        "feat: recent copilot work",
        "work in progress",
    ] {
        assert!(
            brief_prompt.contains(needle),
            "repo-brief prompt missing {needle}: {brief_prompt}"
        );
    }

    // ---- Standup summary: recent commits from the configured developer, clamped window ----
    let standup = ai
        .invoke(
            "generate",
            &json!({ "feature": "standup-summary", "repoPath": p, "payload": { "days": 7 } }),
        )
        .unwrap();
    assert_eq!(standup["text"], "COPILOT_B_REPLY");
    let standup_req = server_b
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .find(|r| r.body_text().contains("standup / progress updates"))
        .expect("standup request sent");
    let standup_prompt = standup_req.body_text();
    for needle in [
        "Time window: last 7 day(s)",
        "Developer: Atlas Tester <tester@example.test>",
        "feat: recent copilot work",
        "in progress",
    ] {
        assert!(
            standup_prompt.contains(needle),
            "standup prompt missing {needle}: {standup_prompt}"
        );
    }
    let standup_clamped = ai
        .invoke(
            "generate",
            &json!({ "feature": "standup-summary", "repoPath": p, "payload": { "days": 0 } }),
        )
        .unwrap();
    assert_eq!(standup_clamped["text"], "COPILOT_B_REPLY");
    let clamped_req = server_b
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .next_back()
        .unwrap();
    assert!(
        clamped_req
            .body_text()
            .contains("Time window: last 1 day(s)"),
        "days should clamp to 1"
    );

    // ---- Copilot chat: repository context + prior conversation turns + current question ----
    let chat = ai.invoke("generate", &json!({ "feature": "copilot-chat", "repoPath": p, "payload": {
        "question": "What should I do next?",
        "messages": [ { "role": "user", "content": "Earlier question" }, { "role": "assistant", "content": "Earlier answer" } ]
    }})).unwrap();
    assert_eq!(chat["text"], "COPILOT_B_REPLY");
    assert_eq!(chat["providerId"], b_id.as_str());
    let chat_req = server_b
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .find(|r| {
            r.body_text()
                .contains("expert Git and software-engineering assistant")
        })
        .expect("chat request sent");
    let chat_prompt = chat_req.body_text();
    for needle in [
        "Current branch: feature/copilot",
        "app.txt",
        "work in progress",
        "Earlier question",
        "Earlier answer",
        "Developer: What should I do next?",
    ] {
        assert!(
            chat_prompt.contains(needle),
            "copilot-chat prompt missing {needle}: {chat_prompt}"
        );
    }
    let empty_chat = ai.invoke(
        "generate",
        &json!({ "feature": "copilot-chat", "repoPath": p, "payload": {} }),
    );
    assert!(empty_chat.is_err(), "empty question must be rejected");

    // ---- Command plan: AI output is whitelisted and validated against the real repo ----
    let plan = ai.invoke("planCommand", &json!({ "repoPath": p, "request": "create a branch for copilot, stage my files, discard notes, commit and tag" })).unwrap();
    assert_eq!(plan["providerId"], b_id.as_str());
    assert_eq!(plan["model"], "mock-b");
    assert_eq!(
        plan["summary"],
        "Create a branch, stage real files, discard notes, commit and tag"
    );
    let steps = plan["steps"].as_array().unwrap();
    let actions: Vec<&str> = steps.iter().filter_map(|s| s["action"].as_str()).collect();
    assert_eq!(
        actions,
        vec![
            "create-branch",
            "stage-files",
            "checkout-branch",
            "discard-files",
            "commit",
            "push",
            "create-tag"
        ],
        "sanitized actions: {plan}"
    );
    assert_eq!(steps[0]["name"], "feat/copilot-demo");
    assert_eq!(steps[0]["checkout"], true);
    assert_eq!(
        steps[1]["paths"],
        json!(["app.txt", "notes.txt"]),
        "unknown/duplicate paths must be filtered"
    );
    assert_eq!(steps[2]["name"], "main");
    assert_eq!(steps[2]["fromRemote"], false);
    assert_eq!(steps[3]["paths"], json!(["notes.txt"]));
    assert_eq!(steps[3]["danger"], true);
    assert_eq!(steps[3]["includeUntracked"], true);
    assert_eq!(steps[4]["message"], "feat: add copilot work");
    assert_eq!(steps[4]["description"], "Longer body from message");
    assert_eq!(steps[5]["action"], "push");
    assert_eq!(steps[6]["name"], "v9.9.9");
    assert_eq!(steps[6]["annotated"], true);
    let serialized = plan.to_string();
    for bad in [
        "bad branch name",
        "does-not-exist",
        "ghost.txt",
        "delete-everything",
        "../secret.txt",
    ] {
        assert!(
            !serialized.contains(bad),
            "unsafe AI output {bad} leaked into the plan: {serialized}"
        );
    }
    let plan_req = server_b
        .requests_matching("POST", "/chat/completions")
        .into_iter()
        .find(|r| r.body_text().contains("Developer request:"))
        .expect("plan request sent");
    let plan_prompt = plan_req.body_text();
    for needle in [
        "Current branch: feature/copilot",
        "Staged: staged.txt",
        "notes.txt",
        "Allowed operations",
    ] {
        assert!(
            plan_prompt.contains(needle),
            "command-plan prompt missing {needle}: {plan_prompt}"
        );
    }
    let empty_request = ai.invoke("planCommand", &json!({ "repoPath": p, "request": "   " }));
    assert!(empty_request.unwrap_err().contains("plain English"));
    let garbage = ai.invoke(
        "planCommand",
        &json!({ "repoPath": p, "request": "GARBAGE plan" }),
    );
    assert!(garbage.is_err(), "non-JSON AI output must be rejected");
    let nothing = ai.invoke(
        "planCommand",
        &json!({ "repoPath": p, "request": "NOTHING to do" }),
    );
    assert!(
        nothing.unwrap_err().contains("could not turn that request"),
        "empty plan must be rejected"
    );

    // Every new Copilot feature was routed to provider B and recorded in usage.
    let usage = ai.invoke("usage", &json!({ "limit": 100 })).unwrap();
    let entries = usage["entries"].as_array().unwrap();
    for key in [
        "repo-brief",
        "standup-summary",
        "copilot-chat",
        "command-plan",
    ] {
        assert!(
            entries.iter().any(|e| e["feature"] == key
                && e["ok"] == true
                && e["providerId"] == b_id.as_str()),
            "usage missing successful {key} on routed provider B"
        );
    }
    assert_eq!(
        server_a.count("POST", "/chat/completions"),
        0,
        "Copilot-group requests must not hit active provider A"
    );
    assert!(server_b
        .requests_matching("POST", "/chat/completions")
        .iter()
        .all(|r| r.header("authorization") == "Bearer sk-mock-b-1234567890abcd"));
}
