#![recursion_limit = "512"]
mod common;

use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use base64::Engine;
use common::*;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};

fn make_providers(label: &str) -> (Arc<ProviderService>, Arc<Mutex<Store>>) {
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logdir = std::env::temp_dir().join(format!(
        "atlasgit-provider-{}-{}",
        label,
        std::process::id()
    ));
    let logger = Arc::new(Logger::new_headless(logdir.to_str().unwrap()));
    (Arc::new(ProviderService::new(store.clone(), logger)), store)
}

// =====================================================================================
// GitHub remote repositories, code, releases, protection, access, pages and insights (§1.5)
// =====================================================================================
#[test]
fn github_remote_repository_management_flow_with_mock_server() {
    let repo_json = json!({
        "id": 101, "full_name": "acme/app", "name": "app", "owner": { "login": "acme", "avatar_url": "https://avatars/acme" },
        "description": "Demo app", "homepage": "https://app.example.test", "private": true, "visibility": "private",
        "fork": false, "archived": false, "disabled": false, "default_branch": "main",
        "topics": ["cli", "git"], "language": "Rust", "stargazers_count": 42, "forks_count": 3,
        "open_issues_count": 5, "subscribers_count": 7, "size": 1234,
        "license": { "spdx_id": "MIT", "name": "MIT License" },
        "created_at": "2025-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z", "pushed_at": "2026-01-02T00:00:00Z",
        "html_url": "https://github.com/acme/app", "clone_url": "https://github.com/acme/app.git", "ssh_url": "git@github.com:acme/app.git",
        "permissions": { "admin": true, "maintain": true, "push": true, "triage": true, "pull": true },
        "allow_squash_merge": true, "allow_merge_commit": false, "allow_rebase_merge": true, "delete_branch_on_merge": true,
        "has_issues": true, "has_projects": true, "has_wiki": false, "has_discussions": true
    });
    let commit_json = json!({
        "sha": "abc123def456", "html_url": "https://github.com/acme/app/commit/abc123def456",
        "commit": {
            "message": "feat: add widget\n\nDetailed body",
            "author": { "name": "Alice", "email": "alice@example.test", "date": "2026-01-03T00:00:00Z" },
            "committer": { "name": "Bob", "date": "2026-01-03T01:00:00Z" }
        },
        "parents": [{ "sha": "parent1" }]
    });
    let mut commit_detail = commit_json.clone();
    commit_detail["stats"] = json!({ "additions": 5, "deletions": 2, "total": 7 });
    commit_detail["files"] = json!([{
        "filename": "src/main.rs", "status": "modified", "additions": 5, "deletions": 2, "changes": 7,
        "patch": "@@ -1,2 +1,3 @@\n fn main() {\n-    old();\n+    new();\n }"
    }]);
    let release_json = json!({
        "id": 10, "tag_name": "v1.0.0", "name": "Version 1.0.0", "target_commitish": "main",
        "body": "First release", "draft": false, "prerelease": false, "make_latest": "true",
        "created_at": "2026-01-01T00:00:00Z", "published_at": "2026-01-01T01:00:00Z",
        "html_url": "https://github.com/acme/app/releases/tag/v1.0.0",
        "upload_url": "http://127.0.0.1:1/upload/releases/10{?name,label}",
        "author": { "login": "alice" },
        "assets": [{ "id": 55, "name": "app.zip", "label": "App", "content_type": "application/zip", "size": 2048, "download_count": 4, "browser_download_url": "https://github.com/acme/app/releases/download/v1.0.0/app.zip", "url": "https://api.github.com/repos/acme/app/releases/assets/55", "uploader": { "login": "alice" } }]
    });
    let server = MockServer::start(move |req| {
        let full = req.path.as_str();
        let path = full.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        if p.starts_with("/upload/release/") {
            return (201, json!({ "id": 56, "name": "artifact.bin", "content_type": "application/octet-stream", "size": req.body.len(), "download_count": 0 }).to_string());
        }
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester" }).to_string()),
            ("GET", "/api/repos/acme/app") => (200, repo_json.to_string()),
            ("GET", "/api/repos/acme/app/contents/") => (200, json!([
                { "name": "src", "path": "src", "type": "dir", "sha": "dir1", "url": "https://api.github.com/repos/acme/app/contents/src" },
                { "name": "README.md", "path": "README.md", "type": "file", "size": 8, "sha": "file1", "html_url": "https://github.com/acme/app/blob/main/README.md", "download_url": "https://raw/README.md" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/contents/src/main.rs") => (200, json!({
                "name": "main.rs", "path": "src/main.rs", "type": "file", "size": 12, "sha": "file2",
                "content": base64::engine::general_purpose::STANDARD.encode("fn main() {}"),
                "html_url": "https://github.com/acme/app/blob/main/src/main.rs", "download_url": "https://raw/main.rs"
            }).to_string()),
            ("GET", "/api/repos/acme/app/readme") => (200, json!({
                "name": "README.md", "path": "README.md", "sha": "readme1",
                "content": base64::engine::general_purpose::STANDARD.encode("# Demo\n\nRemote README"), "html_url": "https://github.com/acme/app#readme"
            }).to_string()),
            ("GET", "/api/repos/acme/app/branches") => (200, json!([
                { "name": "main", "protected": true, "commit": { "sha": "main1" } },
                { "name": "feature/x", "protected": false, "commit": { "sha": "feat1" } }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/tags") => (200, json!([
                { "name": "v1.0.0", "commit": { "sha": "tag1" }, "zipball_url": "https://zip", "tarball_url": "https://tar" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/commits") => (200, json!([commit_json]).to_string()),
            ("GET", "/api/repos/acme/app/commits/abc123def456") => (200, commit_detail.to_string()),
            ("GET", "/api/repos/acme/app/compare/main...feature%2Fx") => (200, json!({
                "status": "ahead", "ahead_by": 2, "behind_by": 1, "total_commits": 2,
                "base_commit": commit_json, "merge_base_commit": commit_json, "commits": [commit_json, commit_detail],
                "files": [{ "filename": "src/main.rs", "status": "modified", "additions": 5, "deletions": 2, "changes": 7, "patch": "@@ -1 +1 @@\n-old\n+new" }],
                "html_url": "https://github.com/acme/app/compare/main...feature/x"
            }).to_string()),
            ("GET", "/api/repos/acme/app/releases") => (200, json!([release_json]).to_string()),
            ("POST", "/api/repos/acme/app/releases") => (201, release_json.to_string()),
            ("PATCH", "/api/repos/acme/app/releases/10") => (200, release_json.to_string()),
            ("DELETE", "/api/repos/acme/app/releases/10") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/releases/assets/55") => (200, "{}".to_string()),
            ("POST", "/api/orgs/acme/repos") => (201, repo_json.to_string()),
            ("POST", "/api/user/repos") => (201, repo_json.to_string()),
            ("POST", "/api/repos/acme/app/forks") => (202, repo_json.to_string()),
            ("PATCH", "/api/repos/acme/app") => (200, repo_json.to_string()),
            ("POST", "/api/repos/acme/app/transfer") => (202, json!({ "message": "Transfer queued" }).to_string()),
            ("DELETE", "/api/repos/acme/app") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/branches/main/protection") => (200, json!({
                "required_status_checks": { "strict": true, "contexts": ["ci/test"] },
                "enforce_admins": { "enabled": true },
                "required_pull_request_reviews": { "dismiss_stale_reviews": true, "require_code_owner_reviews": true, "required_approving_review_count": 2 },
                "restrictions": { "users": [], "teams": [], "apps": [] }
            }).to_string()),
            ("PUT", "/api/repos/acme/app/branches/main/protection") => (200, json!({
                "url": "https://api.github.com/repos/acme/app/branches/main/protection",
                "required_status_checks": { "strict": true, "contexts": ["ci/test"] },
                "enforce_admins": { "enabled": true },
                "required_pull_request_reviews": { "dismiss_stale_reviews": true, "require_code_owner_reviews": true, "required_approving_review_count": 2 },
                "required_linear_history": { "enabled": true },
                "allow_force_pushes": { "enabled": false },
                "allow_deletions": { "enabled": false },
                "required_conversation_resolution": { "enabled": true },
                "lock_branch": { "enabled": false }
            }).to_string()),
            ("DELETE", "/api/repos/acme/app/branches/main/protection") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/rulesets") => (200, json!([
                { "id": 7, "node_id": "RRS_7", "name": "main protection", "target": "branch", "source_type": "Repository", "source": "acme/app", "enforcement": "active", "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"] } }, "rules": [{ "type": "deletion" }], "bypass_actors": [], "_links": { "html": { "href": "https://github.com/acme/app/rules/7" } } }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/rulesets/7") => (200, json!({ "id": 7, "name": "main protection", "target": "branch", "enforcement": "active", "rules": [{ "type": "deletion" }] }).to_string()),
            ("POST", "/api/repos/acme/app/rulesets") => (201, json!({ "id": 8, "name": "new ruleset", "target": "branch", "enforcement": "active" }).to_string()),
            ("PUT", "/api/repos/acme/app/rulesets/7") => (200, json!({ "id": 7, "name": "main protection updated", "target": "branch", "enforcement": "evaluate" }).to_string()),
            ("DELETE", "/api/repos/acme/app/rulesets/7") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/collaborators") => (200, json!([
                { "login": "alice", "id": 1, "type": "User", "html_url": "https://github.com/alice", "role_name": "admin", "permissions": { "admin": true, "push": true, "pull": true } }
            ]).to_string()),
            ("PUT", "/api/repos/acme/app/collaborators/bob") => (201, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/collaborators/alice") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/teams") => (200, json!([
                { "id": 2, "slug": "platform", "name": "Platform", "description": "Platform team", "permission": "push", "privacy": "closed", "html_url": "https://github.com/orgs/acme/teams/platform" }
            ]).to_string()),
            ("PUT", "/api/repos/acme/app/teams/platform") => (200, json!({ "id": 2, "slug": "platform", "name": "Platform", "permission": "push" }).to_string()),
            ("DELETE", "/api/repos/acme/app/teams/platform") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/keys") => (200, json!([
                { "id": 11, "title": "CI", "key": "ssh-ed25519 AAAA", "read_only": true, "verified": true, "created_at": "2026-01-01T00:00:00Z" }
            ]).to_string()),
            ("POST", "/api/repos/acme/app/keys") => (201, json!({ "id": 12, "title": "Laptop", "key": "ssh-ed25519 BBBB", "read_only": false, "verified": true }).to_string()),
            ("DELETE", "/api/repos/acme/app/keys/11") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/hooks") => (200, json!([
                { "id": 21, "name": "CI", "active": true, "events": ["push", "pull_request"], "config": { "url": "https://ci.example.test/hook", "content_type": "json" }, "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z", "last_response": { "status": "ok", "code": 200, "elapsed": 12 } }
            ]).to_string()),
            ("POST", "/api/repos/acme/app/hooks") => (201, json!({ "id": 22, "name": "Deploy", "active": true, "events": ["push"], "config": { "url": "https://deploy.example.test/hook", "content_type": "json" } }).to_string()),
            ("PATCH", "/api/repos/acme/app/hooks/21") => (200, json!({ "id": 21, "name": "CI updated", "active": false, "events": ["push"], "config": { "url": "https://ci.example.test/hook2", "content_type": "form" } }).to_string()),
            ("DELETE", "/api/repos/acme/app/hooks/21") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/hooks/21/pings") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/installation") => (200, json!({
                "id": 31, "app_id": 99, "app_slug": "atlas-ci", "target_type": "Repository", "repository_selection": "selected",
                "permissions": { "contents": "read" }, "events": ["push"], "html_url": "https://github.com/apps/atlas-ci",
                "account": { "login": "acme", "type": "Organization" }
            }).to_string()),
            ("GET", "/api/repos/acme/app/environments") => (200, json!({ "total_count": 1, "environments": [
                { "id": 41, "name": "production", "protection_rules": [{ "type": "wait_timer", "wait_timer": 5 }], "deployment_branch_policy": { "protected_branches": true, "custom_branch_policies": false }, "html_url": "https://github.com/acme/app/deployments/activity_log?environments_filter=production", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }
            ] }).to_string()),
            ("PUT", "/api/repos/acme/app/environments/production") => (200, json!({ "id": 41, "name": "production", "protection_rules": [], "html_url": "https://github.com/acme/app/deployments/activity_log?environments_filter=production" }).to_string()),
            ("DELETE", "/api/repos/acme/app/environments/production") => (200, "{}".to_string()),
            ("GET", "/api/search/repositories") => (200, json!({
                "total_count": 1, "items": [{ "id": 101, "full_name": "acme/app", "name": "app", "owner": { "login": "acme" }, "description": "Demo app", "html_url": "https://github.com/acme/app", "private": true, "fork": false, "topics": ["git"], "language": "Rust", "default_branch": "main", "stargazers_count": 42, "updated_at": "2026-01-02T00:00:00Z" }]
            }).to_string()),
            ("GET", "/api/search/code") => (200, json!({
                "total_count": 1, "items": [{ "name": "main.rs", "path": "src/main.rs", "sha": "file2", "html_url": "https://github.com/acme/app/blob/main/src/main.rs", "repository": { "full_name": "acme/app", "html_url": "https://github.com/acme/app" }, "text_matches": [{ "fragment": "fn main() {}" }] }]
            }).to_string()),
            ("GET", "/api/search/commits") => (200, json!({
                "total_count": 1, "items": [{ "sha": "abc123", "html_url": "https://github.com/acme/app/commit/abc123", "repository": { "full_name": "acme/app", "html_url": "https://github.com/acme/app" }, "commit": { "message": "feat: add widget", "author": { "name": "Alice", "date": "2026-01-03T00:00:00Z" } } }]
            }).to_string()),
            ("GET", "/api/repos/acme/app/pages") => (200, json!({
                "url": "https://acme.github.io/app/", "status": "built", "html_url": "https://github.com/acme/app/deployments/github-pages",
                "source": { "branch": "main", "path": "/" }, "public": true, "build_type": "legacy", "https_enforced": true, "cname": "app.example.test", "custom_404": false
            }).to_string()),
            ("PUT", "/api/repos/acme/app/pages") => (200, json!({
                "url": "https://acme.github.io/app/", "status": "built", "source": { "branch": "main", "path": "/docs" }, "public": true, "build_type": "legacy", "https_enforced": true
            }).to_string()),
            ("POST", "/api/repos/acme/app/pages") => (201, json!({ "url": "https://acme.github.io/app/", "status": "built", "build_type": "legacy" }).to_string()),
            ("GET", "/api/repos/acme/app/pages/builds") => (200, json!([
                { "id": 51, "status": "built", "commit": "abc123", "created_at": "2026-01-02T00:00:00Z", "updated_at": "2026-01-02T00:01:00Z", "url": "https://api.github.com/repos/acme/app/pages/builds/51", "pusher": { "login": "alice", "id": 1 }, "duration": 1200 }
            ]).to_string()),
            ("POST", "/api/repos/acme/app/pages/builds") => (201, json!({ "id": 52, "status": "queued", "commit": "abc123" }).to_string()),
            ("GET", "/api/repos/acme/app/traffic/views") => (200, json!({ "count": 100, "uniques": 60, "views": [{ "timestamp": "2026-01-01T00:00:00Z", "count": 10, "uniques": 8 }] }).to_string()),
            ("GET", "/api/repos/acme/app/traffic/clones") => (200, json!({ "count": 20, "uniques": 12, "clones": [{ "timestamp": "2026-01-01T00:00:00Z", "count": 2, "uniques": 1 }] }).to_string()),
            ("GET", "/api/repos/acme/app/traffic/popular/referrers") => (200, json!([{ "referrer": "github.com", "count": 30, "uniques": 20 }]).to_string()),
            ("GET", "/api/repos/acme/app/traffic/popular/paths") => (200, json!([{ "path": "/acme/app", "title": "App", "count": 25, "uniques": 15 }]).to_string()),
            ("GET", "/api/repos/acme/app/contributors") => (200, json!([{ "login": "alice", "contributions": 30 }, { "login": "bob", "contributions": 12 }]).to_string()),
            ("GET", "/api/repos/acme/app/stats/commit_activity") => (200, json!([{ "week": 1767225600, "total": 4, "days": [0, 1, 0, 2, 0, 1, 0] }]).to_string()),
            ("GET", "/api/repos/acme/app/stats/participation") => (200, json!({ "all": [1, 2, 3], "owner": [1, 1, 1] }).to_string()),
            ("GET", "/api/repos/acme/app/community/profile") => (200, json!({
                "health_percentage": 85, "description": "Community profile", "documentation": "https://docs.example.test",
                "files": { "readme": { "url": "u", "html_url": "h" }, "license": null, "contributing": null },
                "updated_at": "2026-01-02T00:00:00Z"
            }).to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-remote");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_remote_test"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let tested = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(tested["ok"], true, "test: {tested}");

    // Remote repository metadata.
    let repo = providers
        .invoke(
            "getRemoteRepository",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(repo["fullName"], "acme/app");
    assert_eq!(repo["owner"], "acme");
    assert_eq!(repo["description"], "Demo app");
    assert_eq!(repo["private"], true);
    assert_eq!(repo["visibility"], "private");
    assert_eq!(repo["defaultBranch"], "main");
    assert_eq!(repo["topics"], json!(["cli", "git"]));
    assert_eq!(repo["stargazersCount"], 42);
    assert_eq!(repo["license"], "MIT");
    assert_eq!(repo["hasDiscussions"], true);
    assert_eq!(repo["allowMergeCommit"], false);
    assert_eq!(repo["permissions"]["admin"], true);

    // Remote files, folders and README without cloning.
    let dir = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(dir["entries"].as_array().unwrap().len(), 2);
    assert_eq!(dir["entries"][0]["type"], "dir");
    assert_eq!(dir["entries"][1]["downloadUrl"], "https://raw/README.md");
    let file = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "acme/app", "path": "src/main.rs", "ref": "main" }),
        )
        .unwrap();
    assert_eq!(file["file"]["content"], "fn main() {}");
    let readme = providers
        .invoke(
            "getRemoteReadme",
            &json!({ "id": id, "repoFullName": "acme/app", "ref": "main" }),
        )
        .unwrap();
    assert!(readme["content"]
        .as_str()
        .unwrap()
        .contains("Remote README"));

    // Branches, tags, commits and compare.
    let branches = providers
        .invoke(
            "listRemoteBranches",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(branches["items"][0]["name"], "main");
    assert_eq!(branches["items"][0]["protected"], true);
    let tags = providers
        .invoke(
            "listRemoteTags",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(tags["items"][0]["name"], "v1.0.0");
    let commits = providers
        .invoke(
            "listRemoteCommits",
            &json!({ "id": id, "repoFullName": "acme/app", "ref": "main", "path": "src/main.rs" }),
        )
        .unwrap();
    assert_eq!(commits["items"][0]["sha"], "abc123def456");
    assert_eq!(commits["items"][0]["authorName"], "Alice");
    let detail = providers
        .invoke(
            "getRemoteCommit",
            &json!({ "id": id, "repoFullName": "acme/app", "sha": "abc123def456" }),
        )
        .unwrap();
    assert_eq!(
        detail["commit"]["message"],
        "feat: add widget\n\nDetailed body"
    );
    assert_eq!(detail["stats"]["additions"], 5);
    assert_eq!(
        detail["files"][0]["patch"].as_str().unwrap(),
        "@@ -1,2 +1,3 @@\n fn main() {\n-    old();\n+    new();\n }"
    );
    let compare = providers
        .invoke(
            "compareRemoteRefs",
            &json!({ "id": id, "repoFullName": "acme/app", "base": "main", "head": "feature/x" }),
        )
        .unwrap();
    assert_eq!(compare["status"], "ahead");
    assert_eq!(compare["aheadBy"], 2);
    assert_eq!(
        compare["files"][0]["patch"].as_str().unwrap(),
        "@@ -1 +1 @@\n-old\n+new"
    );

    // Releases create/edit/delete and assets upload/delete.
    let releases = providers
        .invoke(
            "listReleases",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(releases["items"][0]["tagName"], "v1.0.0");
    assert_eq!(releases["items"][0]["assets"][0]["name"], "app.zip");
    let created_release = providers.invoke("saveRelease", &json!({ "id": id, "repoFullName": "acme/app", "tagName": "v1.1.0", "name": "Version 1.1", "body": "Notes", "draft": true, "prerelease": true, "makeLatest": "false" })).unwrap();
    assert_eq!(created_release["id"], "10");
    let create_rel_req = server
        .requests_matching("POST", "/repos/acme/app/releases")
        .pop()
        .unwrap();
    assert_eq!(create_rel_req.json()["make_latest"], "false");
    assert_eq!(create_rel_req.json()["draft"], true);
    providers.invoke("saveRelease", &json!({ "id": id, "repoFullName": "acme/app", "releaseId": 10, "tagName": "v1.0.0", "name": "Updated" })).unwrap();
    assert_eq!(
        server
            .requests_matching("PATCH", "/repos/acme/app/releases/10")
            .pop()
            .unwrap()
            .json()["name"],
        "Updated"
    );
    let asset = providers.invoke("uploadReleaseAsset", &json!({ "id": id, "repoFullName": "acme/app", "releaseId": 10, "uploadUrl": server.url("/upload/release/10"), "name": "artifact.bin", "contentType": "application/octet-stream", "dataBase64": base64::engine::general_purpose::STANDARD.encode("hello") })).unwrap();
    assert_eq!(asset["id"], "56");
    assert_eq!(asset["name"], "artifact.bin");
    let upload_req = server
        .requests_matching("POST", "/upload/release/10")
        .pop()
        .unwrap();
    assert_eq!(upload_req.body, "hello");
    providers
        .invoke(
            "deleteReleaseAsset",
            &json!({ "id": id, "repoFullName": "acme/app", "assetId": 55 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/releases/assets/55")
            .len(),
        1
    );
    providers
        .invoke(
            "deleteRelease",
            &json!({ "id": id, "repoFullName": "acme/app", "releaseId": 10 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/repos/acme/app/releases/10")
            .len(),
        1
    );

    // Create/fork/update/transfer/delete repositories.
    let created_repo = providers.invoke("createRepository", &json!({ "id": id, "organization": "acme", "name": "new-app", "description": "New", "private": true, "autoInit": true, "defaultBranch": "main", "topics": ["git", "rust"] })).unwrap();
    assert_eq!(created_repo["fullName"], "acme/app");
    let create_repo_req = server
        .requests_matching("POST", "/orgs/acme/repos")
        .pop()
        .unwrap();
    assert_eq!(create_repo_req.json()["name"], "new-app");
    assert_eq!(create_repo_req.json()["auto_init"], true);
    assert_eq!(create_repo_req.json()["topics"], json!(["git", "rust"]));
    let forked = providers.invoke("forkRepository", &json!({ "id": id, "repoFullName": "acme/app", "organization": "fork-org", "name": "app-fork", "defaultBranchOnly": true })).unwrap();
    assert_eq!(forked["fullName"], "acme/app");
    let fork_req = server
        .requests_matching("POST", "/repos/acme/app/forks")
        .pop()
        .unwrap();
    assert_eq!(fork_req.json()["organization"], "fork-org");
    assert_eq!(fork_req.json()["default_branch_only"], true);
    let updated_repo = providers.invoke("updateRemoteRepository", &json!({
        "id": id, "repoFullName": "acme/app", "name": "app2", "description": "Updated desc", "visibility": "public",
        "private": false, "archived": true, "topics": ["new-topic"], "hasIssues": false, "allowSquashMerge": false
    })).unwrap();
    assert_eq!(updated_repo["fullName"], "acme/app");
    let update_repo_req = server
        .requests_matching("PATCH", "/api/repos/acme/app")
        .into_iter()
        .find(|r| r.json()["name"] == "app2")
        .unwrap();
    assert_eq!(update_repo_req.json()["visibility"], "public");
    assert_eq!(update_repo_req.json()["archived"], true);
    assert_eq!(update_repo_req.json()["topics"], json!(["new-topic"]));
    let transfer = providers.invoke("transferRepository", &json!({ "id": id, "repoFullName": "acme/app", "newOwner": "other-org", "newName": "moved", "teamIds": [1, 2] })).unwrap();
    assert_eq!(transfer["transferred"], true);
    let transfer_req = server
        .requests_matching("POST", "/repos/acme/app/transfer")
        .pop()
        .unwrap();
    assert_eq!(transfer_req.json()["new_owner"], "other-org");
    assert_eq!(transfer_req.json()["team_ids"], json!([1, 2]));
    providers
        .invoke(
            "deleteRepository",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app")
            .iter()
            .filter(|r| r.path == "/api/repos/acme/app")
            .count(),
        1
    );

    // Branch protection and rulesets.
    let prot = providers
        .invoke(
            "getBranchProtection",
            &json!({ "id": id, "repoFullName": "acme/app", "branch": "main" }),
        )
        .unwrap();
    assert_eq!(prot["protected"], true);
    assert_eq!(prot["requiredStatusChecks"]["contexts"], json!(["ci/test"]));
    assert_eq!(
        prot["requiredPullRequestReviews"]["requiredApprovingReviewCount"],
        2
    );
    assert_eq!(prot["enforceAdmins"], true);
    let saved_prot = providers.invoke("updateBranchProtection", &json!({
        "id": id, "repoFullName": "acme/app", "branch": "main", "requiredStatusChecks": ["ci/test", "lint"], "strictStatusChecks": true,
        "pullRequestReviews": true, "requiredApprovingReviewCount": 2, "dismissStaleReviews": true, "requireCodeOwnerReviews": true,
        "enforceAdmins": true, "allowForcePushes": false, "allowDeletions": false, "requiredLinearHistory": true,
        "requiredConversationResolution": true, "lockBranch": false
    })).unwrap();
    assert_eq!(saved_prot["protected"], true);
    assert_eq!(saved_prot["requiredLinearHistory"], true);
    let prot_req = server
        .requests_matching("PUT", "/branches/main/protection")
        .pop()
        .unwrap();
    assert_eq!(
        prot_req.json()["required_status_checks"]["contexts"],
        json!(["ci/test", "lint"])
    );
    assert_eq!(
        prot_req.json()["required_pull_request_reviews"]["required_approving_review_count"],
        2
    );
    assert_eq!(prot_req.json()["required_linear_history"]["enabled"], true);
    providers
        .invoke(
            "deleteBranchProtection",
            &json!({ "id": id, "repoFullName": "acme/app", "branch": "main" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/branches/main/protection")
            .len(),
        1
    );

    let rulesets = providers
        .invoke(
            "listRepositoryRulesets",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(rulesets["items"][0]["name"], "main protection");
    assert_eq!(rulesets["items"][0]["enforcement"], "active");
    let ruleset = providers
        .invoke(
            "getRepositoryRuleset",
            &json!({ "id": id, "repoFullName": "acme/app", "rulesetId": 7 }),
        )
        .unwrap();
    assert_eq!(ruleset["id"], "7");
    let created_ruleset = providers.invoke("saveRepositoryRuleset", &json!({
        "id": id, "repoFullName": "acme/app", "name": "new ruleset", "target": "branch", "enforcement": "active",
        "conditions": { "ref_name": { "include": ["~DEFAULT_BRANCH"] } }, "rules": [{ "type": "deletion" }], "bypassActors": []
    })).unwrap();
    assert_eq!(created_ruleset["id"], "8");
    assert_eq!(
        server
            .requests_matching("POST", "/repos/acme/app/rulesets")
            .pop()
            .unwrap()
            .json()["name"],
        "new ruleset"
    );
    let updated_ruleset = providers.invoke("saveRepositoryRuleset", &json!({ "id": id, "repoFullName": "acme/app", "rulesetId": 7, "name": "main protection updated", "enforcement": "evaluate" })).unwrap();
    assert_eq!(updated_ruleset["enforcement"], "evaluate");
    providers
        .invoke(
            "deleteRepositoryRuleset",
            &json!({ "id": id, "repoFullName": "acme/app", "rulesetId": 7 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/repos/acme/app/rulesets/7")
            .len(),
        1
    );

    // Collaborators, teams, deploy keys, webhooks, apps and environments.
    let collabs = providers
        .invoke(
            "listCollaborators",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(collabs["items"][0]["login"], "alice");
    assert_eq!(collabs["items"][0]["roleName"], "admin");
    let invited = providers.invoke("addCollaborator", &json!({ "id": id, "repoFullName": "acme/app", "username": "bob", "permission": "maintain" })).unwrap();
    assert_eq!(invited["invited"], true);
    assert_eq!(
        server
            .requests_matching("PUT", "/collaborators/bob")
            .pop()
            .unwrap()
            .json()["permission"],
        "maintain"
    );
    providers
        .invoke(
            "removeCollaborator",
            &json!({ "id": id, "repoFullName": "acme/app", "username": "alice" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/collaborators/alice")
            .len(),
        1
    );

    let teams = providers
        .invoke(
            "listRepositoryTeams",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(teams["items"][0]["slug"], "platform");
    let added_team = providers.invoke("addRepositoryTeam", &json!({ "id": id, "repoFullName": "acme/app", "teamSlug": "platform", "permission": "push" })).unwrap();
    assert_eq!(added_team["slug"], "platform");
    providers
        .invoke(
            "removeRepositoryTeam",
            &json!({ "id": id, "repoFullName": "acme/app", "teamSlug": "platform" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/repos/acme/app/teams/platform")
            .len(),
        1
    );

    let keys = providers
        .invoke(
            "listDeployKeys",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(keys["items"][0]["title"], "CI");
    assert_eq!(keys["items"][0]["readOnly"], true);
    let key = providers.invoke("addDeployKey", &json!({ "id": id, "repoFullName": "acme/app", "title": "Laptop", "key": "ssh-ed25519 BBBB", "readOnly": false })).unwrap();
    assert_eq!(key["id"], "12");
    assert_eq!(
        server
            .requests_matching("POST", "/repos/acme/app/keys")
            .pop()
            .unwrap()
            .json()["title"],
        "Laptop"
    );
    providers
        .invoke(
            "removeDeployKey",
            &json!({ "id": id, "repoFullName": "acme/app", "keyId": 11 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/repos/acme/app/keys/11")
            .len(),
        1
    );

    let hooks = providers
        .invoke(
            "listWebhooks",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(
        hooks["items"][0]["config"]["url"],
        "https://ci.example.test/hook"
    );
    assert_eq!(hooks["items"][0]["lastResponse"]["code"], 200);
    let hook = providers.invoke("saveWebhook", &json!({ "id": id, "repoFullName": "acme/app", "name": "Deploy", "config": { "url": "https://deploy.example.test/hook", "contentType": "json", "secret": "s3cret" }, "events": ["push", "release"], "active": true })).unwrap();
    assert_eq!(hook["id"], "22");
    let hook_req = server
        .requests_matching("POST", "/repos/acme/app/hooks")
        .pop()
        .unwrap();
    assert_eq!(hook_req.json()["events"], json!(["push", "release"]));
    assert_eq!(hook_req.json()["config"]["secret"], "s3cret");
    let edited_hook = providers.invoke("saveWebhook", &json!({ "id": id, "repoFullName": "acme/app", "hookId": 21, "name": "CI updated", "config": { "url": "https://ci.example.test/hook2", "contentType": "form" }, "events": ["push"], "active": false })).unwrap();
    assert_eq!(edited_hook["active"], false);
    assert_eq!(
        server
            .requests_matching("PATCH", "/repos/acme/app/hooks/21")
            .pop()
            .unwrap()
            .json()["active"],
        false
    );
    let ping = providers
        .invoke(
            "pingWebhook",
            &json!({ "id": id, "repoFullName": "acme/app", "hookId": 21 }),
        )
        .unwrap();
    assert_eq!(ping["ok"], true);
    providers
        .invoke(
            "deleteWebhook",
            &json!({ "id": id, "repoFullName": "acme/app", "hookId": 21 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/repos/acme/app/hooks/21")
            .len(),
        1
    );

    let apps: Value = providers
        .invoke(
            "listGithubApps",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(apps.as_array().unwrap().len(), 1);
    assert_eq!(apps[0]["appSlug"], "atlas-ci");
    assert_eq!(apps[0]["accountLogin"], "acme");

    let envs = providers
        .invoke(
            "listEnvironments",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(envs["items"][0]["name"], "production");
    assert_eq!(
        envs["items"][0]["protectionRules"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let saved_env = providers.invoke("saveEnvironment", &json!({ "id": id, "repoFullName": "acme/app", "name": "production", "waitTimer": 5, "preventSelfReview": true })).unwrap();
    assert_eq!(saved_env["name"], "production");
    let env_req = server
        .requests_matching("PUT", "/environments/production")
        .pop()
        .unwrap();
    assert_eq!(env_req.json()["wait_timer"], 5);
    assert_eq!(env_req.json()["prevent_self_review"], true);
    providers
        .invoke(
            "deleteEnvironment",
            &json!({ "id": id, "repoFullName": "acme/app", "name": "production" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/environments/production")
            .len(),
        1
    );

    // Repository, code and commit search.
    let repo_search = providers
        .invoke(
            "searchRepositories",
            &json!({ "id": id, "query": "acme app language:rust" }),
        )
        .unwrap();
    assert_eq!(repo_search["total"], 1);
    assert_eq!(repo_search["items"][0]["fullName"], "acme/app");
    assert_eq!(repo_search["items"][0]["stargazersCount"], 42);
    let code_search = providers
        .invoke(
            "searchCode",
            &json!({ "id": id, "query": "repo:acme/app fn main" }),
        )
        .unwrap();
    assert_eq!(code_search["items"][0]["path"], "src/main.rs");
    assert_eq!(
        code_search["items"][0]["textMatches"][0]["fragment"],
        "fn main() {}"
    );
    let commit_search = providers
        .invoke(
            "searchCommits",
            &json!({ "id": id, "query": "repo:acme/app feat" }),
        )
        .unwrap();
    assert_eq!(commit_search["items"][0]["sha"], "abc123");
    assert_eq!(commit_search["items"][0]["authorName"], "Alice");

    // GitHub Pages configuration and builds.
    let pages = providers
        .invoke(
            "getPagesConfig",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(pages["status"], "built");
    assert_eq!(pages["source"]["branch"], "main");
    assert_eq!(pages["httpsEnforced"], true);
    let configured = providers.invoke("configurePages", &json!({
        "id": id, "repoFullName": "acme/app", "buildType": "legacy", "sourceBranch": "main", "sourcePath": "/docs",
        "cname": "docs.example.test", "httpsEnforced": true, "public": true
    })).unwrap();
    assert_eq!(configured["source"]["path"], "/docs");
    let pages_req = server
        .requests_matching("PUT", "/repos/acme/app/pages")
        .pop()
        .unwrap();
    assert_eq!(pages_req.json()["source"]["path"], "/docs");
    let builds = providers
        .invoke(
            "listPagesBuilds",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(builds["items"][0]["status"], "built");
    assert_eq!(builds["items"][0]["pusher"]["login"], "alice");
    let requested_build = providers
        .invoke(
            "requestPagesBuild",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(requested_build["ok"], true);
    assert_eq!(requested_build["build"]["id"], "52");

    // Repository insights.
    let insights = providers
        .invoke(
            "getRepositoryInsights",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(insights["traffic"]["views"]["count"], 100);
    assert_eq!(insights["traffic"]["clones"]["uniques"], 12);
    assert_eq!(
        insights["traffic"]["referrers"][0]["referrer"],
        "github.com"
    );
    assert_eq!(insights["traffic"]["paths"][0]["path"], "/acme/app");
    assert_eq!(insights["contributors"][0]["login"], "alice");
    assert_eq!(insights["commitActivity"][0]["total"], 4);
    assert_eq!(insights["participation"]["all"], json!([1, 2, 3]));
    assert_eq!(insights["community"]["healthPercentage"], 85);
    assert_eq!(insights["community"]["files"]["readme"]["html_url"], "h");
}
