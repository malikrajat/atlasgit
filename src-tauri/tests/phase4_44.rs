#![recursion_limit = "512"]
mod common;

use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::runner::GitRunner;
use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use common::*;
use serde_json::json;
use std::sync::atomic::{AtomicUsize, Ordering};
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

#[test]
fn phase4_44_retry_backoff_rate_limit_status_and_merge_preview() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let attempts_c = attempts.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        if req.method == "GET" && path == "/api/user/repos" {
            let n = attempts_c.fetch_add(1, Ordering::SeqCst) + 1;
            if n == 1 {
                return (503, json!({ "message": "Service unavailable" }).to_string());
            }
            return (200, json!([{
                "id": 1, "full_name": "acme/app", "name": "app", "owner": { "login": "acme", "avatar_url": "https://a/org" },
                "clone_url": "https://example.test/acme/app.git", "ssh_url": "git@example.test:acme/app.git",
                "html_url": "https://example.test/acme/app", "default_branch": "main", "private": true
            }]).to_string());
        }
        (404, json!({ "message": "no route" }).to_string())
    });
    let (providers, store) = make_providers("phase4-44-retry");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_retry"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
    assert_eq!(
        attempts.load(Ordering::SeqCst),
        2,
        "503 should be retried once"
    );
    assert_eq!(repos.as_array().unwrap().len(), 1, "repos: {repos}");
    assert_eq!(repos[0]["fullName"], "acme/app");
    let status = providers
        .invoke("getRateLimitStatus", &json!({ "id": id }))
        .unwrap();
    assert_eq!(status["available"], true);
    assert_eq!(status["label"], "GitHub");
    assert_eq!(status["status"], 200);

    // Local merge preflight detects conflicts before a PR create/merge is submitted.
    let dir = temp_repo("preview-merge");
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    let opts = atlasgit_lib::git::runner::RunOptions::default();
    commit_file(&runner, &dir, "file.txt", "base line\n", "base");
    runner
        .run(p, &["checkout", "-b", "feature"], &opts)
        .unwrap();
    commit_file(
        &runner,
        &dir,
        "file.txt",
        "feature change\n",
        "feature change",
    );
    runner.run(p, &["checkout", "main"], &opts).unwrap();
    commit_file(&runner, &dir, "file.txt", "main change\n", "main change");
    runner
        .run(p, &["checkout", "-b", "clean-branch"], &opts)
        .unwrap();
    commit_file(&runner, &dir, "other.txt", "no conflict\n", "clean change");
    let engine = GitEngine::new_headless(store);
    let conflicted = engine
        .invoke(
            p,
            "previewMerge",
            &json!({ "base": "main", "head": "feature" }),
        )
        .unwrap();
    assert_eq!(conflicted["clean"], false, "preview: {conflicted}");
    let conflicts: Vec<String> = conflicted["conflicts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap_or("").to_string())
        .collect();
    assert!(
        conflicts.contains(&"file.txt".to_string()),
        "conflicts: {conflicts:?}"
    );
    let clean = engine
        .invoke(
            p,
            "previewMerge",
            &json!({ "base": "main", "head": "clean-branch" }),
        )
        .unwrap();
    assert_eq!(clean["clean"], true, "preview: {clean}");
}

#[test]
fn phase4_44_gitlab_remote_browser_ci_notifications_search_and_config() {
    let server = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let query = req.path.split('?').nth(1).unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/api/v4/user") => (200, json!({ "id": 7, "name": "Alice" }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp") => (200, json!({
                "id": 42, "path_with_namespace": "group/app", "name": "app", "description": "Demo app",
                "visibility": "private", "default_branch": "main", "tag_list": ["git"],
                "star_count": 3, "forks_count": 1, "open_issues_count": 2,
                "created_at": "2026-01-01T00:00:00Z", "last_activity_at": "2026-01-02T00:00:00Z",
                "web_url": "https://gitlab.test/group/app", "http_url_to_repo": "https://gitlab.test/group/app.git",
                "ssh_url_to_repo": "git@gitlab.test:group/app.git", "namespace": { "full_path": "group", "avatar_url": null }
            }).to_string()),
            ("PUT", "/api/v4/projects/group%2Fapp") => (200, json!({
                "id": 42, "path_with_namespace": "group/app", "name": "app-renamed", "description": "Updated",
                "visibility": "public", "default_branch": "main", "tag_list": ["git", "cli"],
                "star_count": 3, "forks_count": 1, "open_issues_count": 2,
                "web_url": "https://gitlab.test/group/app", "http_url_to_repo": "https://gitlab.test/group/app.git",
                "ssh_url_to_repo": "git@gitlab.test:group/app.git", "namespace": { "full_path": "group" }
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/repository/tree") => {
                if query.contains("path=README") {
                    (404, json!({ "message": "tree not found" }).to_string())
                } else {
                    (200, json!([
                        { "id": "sha-readme", "name": "README.md", "type": "blob", "path": "README.md" },
                        { "id": "sha-src", "name": "src", "type": "tree", "path": "src" }
                    ]).to_string())
                }
            }
            ("GET", "/api/v4/projects/group%2Fapp/repository/files/README.md") => (200, json!({
                "file_name": "README.md", "file_path": "README.md", "blob_id": "sha-readme", "size": 5,
                "encoding": "base64", "content": "SGVsbG8=", "ref": "main", "web_url": "https://gitlab.test/group/app/-/blob/main/README.md"
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/repository/branches") => (200, json!([
                { "name": "main", "commit": { "id": "branch-sha" }, "protected": true, "default": true }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/repository/tags") => (200, json!([
                { "name": "v1.0", "commit": { "id": "tag-sha" } }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/repository/commits") => {
                if query.contains("search=") {
                    (200, json!([{ "id": "fix-sha", "title": "Fix bug", "message": "Fix bug\nDetails", "author_name": "Alice", "authored_date": "2026-01-02T00:00:00Z", "web_url": "https://gitlab.test/group/app/-/commit/fix-sha" }]).to_string())
                } else {
                    (200, json!([{ "id": "c1", "message": "feat: initial", "author_name": "Alice", "author_email": "alice@example.test", "authored_date": "2026-01-02T00:00:00Z", "committed_date": "2026-01-02T00:00:00Z", "web_url": "https://gitlab.test/group/app/-/commit/c1", "parent_ids": [] }]).to_string())
                }
            }
            ("GET", "/api/v4/projects/group%2Fapp/repository/commits/c1") => (200, json!({
                "id": "c1", "message": "feat: initial", "author_name": "Alice", "author_email": "alice@example.test",
                "authored_date": "2026-01-02T00:00:00Z", "committed_date": "2026-01-02T00:00:00Z",
                "web_url": "https://gitlab.test/group/app/-/commit/c1", "parent_ids": []
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/repository/commits/c1/diff") => (200, json!([
                { "old_path": "a.txt", "new_path": "a.txt", "new_file": false, "deleted_file": false, "renamed_file": false, "diff": "@@ -1 +1 @@\n-old\n+new\n" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/repository/compare") => (200, json!({
                "commit": null,
                "commits": [{ "id": "c2", "message": "fix", "author_name": "Alice", "author_email": "alice@example.test", "authored_date": "2026-01-03T00:00:00Z", "committed_date": "2026-01-03T00:00:00Z", "web_url": "https://gitlab.test/group/app/-/commit/c2", "parent_ids": [] }],
                "diffs": [{ "old_path": "a.txt", "new_path": "a.txt", "new_file": false, "deleted_file": false, "renamed_file": false, "diff": "@@ -1 +1 @@\n-old\n+new\n" }]
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/releases") => (200, json!([
                { "id": "rel1", "tag_name": "v1.0", "name": "v1.0", "description": "First release", "created_at": "2026-01-04T00:00:00Z", "released_at": "2026-01-04T00:00:00Z",
                    "_links": { "self": { "href": "https://gitlab.test/group/app/-/releases/v1.0" } }, "assets": { "links": [{ "id": 1, "name": "bin", "url": "https://gitlab.test/bin", "link_type": "package" }] } }
            ]).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/releases") => (201, json!({
                "id": "rel2", "tag_name": "v2.0", "name": "v2.0", "description": "Second", "created_at": "2026-01-05T00:00:00Z",
                "_links": { "self": { "href": "https://gitlab.test/group/app/-/releases/v2.0" } }, "assets": { "links": [] }
            }).to_string()),
            ("DELETE", "/api/v4/projects/group%2Fapp/releases/v2.0") => (204, "".to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/members/all") => (200, json!([
                { "id": 7, "username": "alice", "name": "Alice", "access_level": 30, "avatar_url": "https://a/alice" },
                { "id": 8, "username": "bob", "name": "Bob", "access_level": 20 }
            ]).to_string()),
            ("GET", "/api/v4/users") => (200, json!([{ "id": 9, "username": "carol", "name": "Carol" }]).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/members") => (201, json!({ "id": 9, "username": "carol" }).to_string()),
            ("DELETE", "/api/v4/projects/group%2Fapp/members/8") => (204, "".to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/protected_branches/main") => (200, json!({ "name": "main", "allow_force_push": true }).to_string()),
            ("PATCH", "/api/v4/projects/group%2Fapp/protected_branches/main") => (200, json!({ "name": "main", "allow_force_push": true }).to_string()),
            ("DELETE", "/api/v4/projects/group%2Fapp/protected_branches/main") => (204, "".to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/hooks") => (200, json!([
                { "id": 1, "url": "https://hook.test/a", "push_events": true, "merge_requests_events": true, "enable_ssl_verification": true, "created_at": "2026-01-01T00:00:00Z" }
            ]).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/hooks") => (201, json!({
                "id": 2, "url": "https://hook.test/b", "push_events": true, "merge_requests_events": true, "enable_ssl_verification": true, "created_at": "2026-01-02T00:00:00Z"
            }).to_string()),
            ("DELETE", "/api/v4/projects/group%2Fapp/hooks/2") => (204, "".to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/pipelines") => (200, json!([
                { "id": 10, "ref": "main", "sha": "c1", "status": "success", "source": "push", "created_at": "2026-01-02T00:00:00Z", "updated_at": "2026-01-02T00:05:00Z", "web_url": "https://gitlab.test/group/app/-/pipelines/10" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/pipelines/10") => (200, json!({
                "id": 10, "ref": "main", "sha": "c1", "status": "success", "source": "push", "created_at": "2026-01-02T00:00:00Z", "updated_at": "2026-01-02T00:05:00Z", "web_url": "https://gitlab.test/group/app/-/pipelines/10"
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/pipelines/10/jobs") => (200, json!([
                { "id": 100, "name": "test", "status": "success", "stage": "test", "web_url": "https://gitlab.test/jobs/100", "started_at": "2026-01-02T00:01:00Z", "finished_at": "2026-01-02T00:03:00Z" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/jobs/100/trace") => (200, "line one\nline two\n".to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/pipeline") => (201, json!({ "id": 11, "status": "created" }).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/pipelines/10/retry") => (201, json!({ "id": 10, "status": "pending" }).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/pipelines/10/cancel") => (200, json!({ "id": 10, "status": "canceled" }).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/jobs/100/retry") => (201, json!({ "id": 101, "status": "pending" }).to_string()),
            ("GET", "/api/v4/todos") => (200, json!([
                { "id": 5, "action_name": "mentioned", "target_type": "Issue", "state": "pending", "created_at": "2026-01-02T00:00:00Z",
                    "updated_at": "2026-01-02T00:00:00Z", "target_url": "https://gitlab.test/todos/5",
                    "target": { "iid": 3, "title": "Mentioned issue", "web_url": "https://gitlab.test/group/app/-/issues/3", "project": { "path_with_namespace": "group/app" } } }
            ]).to_string()),
            ("POST", "/api/v4/todos/mark_as_done") => (201, json!({}).to_string()),
            ("GET", "/api/v4/projects") => {
                if query.contains("search=") {
                    (200, json!([{ "id": 42, "path_with_namespace": "group/app", "name": "app", "description": "Demo", "web_url": "https://gitlab.test/group/app", "visibility": "private", "star_count": 3, "last_activity_at": "2026-01-02T00:00:00Z", "default_branch": "main" }]).to_string())
                } else {
                    (200, json!([{ "id": 42, "path_with_namespace": "group/app", "name": "app", "web_url": "https://gitlab.test/group/app", "visibility": "private" }]).to_string())
                }
            }
            ("GET", "/api/v4/projects/group%2Fapp/search") => (200, json!([
                { "basename": "main.rs", "filename": "main.rs", "id": "blob-sha", "ref": "main", "path": "src/main.rs", "data": "fn main() {}" }
            ]).to_string()),
            _ => (404, json!({ "message": format!("no route {m} {path}?{query}") }).to_string()),
        }
    });
    let (providers, _store) = make_providers("phase4-44-gitlab");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "gitlab", "label": "GitLab", "baseUrl": server.url("/api/v4"), "token": "gl-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    let repo = providers
        .invoke(
            "getRemoteRepository",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(repo["fullName"], "group/app");
    assert_eq!(repo["defaultBranch"], "main");
    assert_eq!(repo["private"], true);
    assert_eq!(repo["stargazersCount"], 3);

    let listing = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "group/app", "path": "" }),
        )
        .unwrap();
    assert_eq!(listing["entries"].as_array().unwrap().len(), 2);
    assert_eq!(listing["entries"][1]["type"], "dir");
    let file = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "group/app", "path": "README.md" }),
        )
        .unwrap();
    assert_eq!(file["file"]["content"], "Hello", "file: {file}");
    let readme = providers
        .invoke(
            "getRemoteReadme",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(readme["content"], "Hello");

    let branches = providers
        .invoke(
            "listRemoteBranches",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(branches["items"][0]["name"], "main");
    assert_eq!(branches["items"][0]["protected"], true);
    let tags = providers
        .invoke(
            "listRemoteTags",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(tags["items"][0]["sha"], "tag-sha");
    let commits = providers
        .invoke(
            "listRemoteCommits",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(commits["items"][0]["sha"], "c1");
    assert_eq!(commits["items"][0]["message"], "feat: initial");
    let commit = providers
        .invoke(
            "getRemoteCommit",
            &json!({ "id": id, "repoFullName": "group/app", "sha": "c1" }),
        )
        .unwrap();
    assert_eq!(commit["files"][0]["filename"], "a.txt");
    assert_eq!(commit["files"][0]["additions"], 1);
    assert_eq!(commit["files"][0]["deletions"], 1);
    let compare = providers
        .invoke(
            "compareRemoteRefs",
            &json!({ "id": id, "repoFullName": "group/app", "base": "main", "head": "feature" }),
        )
        .unwrap();
    assert_eq!(compare["commits"][0]["sha"], "c2");
    assert_eq!(compare["files"][0]["filename"], "a.txt");

    let releases = providers
        .invoke(
            "listReleases",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(releases["items"][0]["tagName"], "v1.0");
    assert_eq!(
        releases["items"][0]["assets"][0]["browserDownloadUrl"],
        "https://gitlab.test/bin"
    );
    let release = providers.invoke("saveRelease", &json!({ "id": id, "repoFullName": "group/app", "tagName": "v2.0", "name": "v2.0", "body": "Second" })).unwrap();
    assert_eq!(release["tagName"], "v2.0");
    providers
        .invoke(
            "deleteRelease",
            &json!({ "id": id, "repoFullName": "group/app", "releaseId": "v2.0" }),
        )
        .unwrap();
    assert_eq!(
        server.requests_matching("DELETE", "/releases/v2.0").len(),
        1
    );

    let updated_repo = providers.invoke("updateRemoteRepository", &json!({
        "id": id, "repoFullName": "group/app", "name": "app-renamed", "description": "Updated", "visibility": "public", "topics": ["git", "cli"]
    })).unwrap();
    assert_eq!(updated_repo["fullName"], "group/app");
    let put = server
        .requests_matching("PUT", "/projects/group%2Fapp")
        .pop()
        .unwrap()
        .json();
    assert_eq!(put["visibility"], "public");
    assert_eq!(put["tag_list"], json!(["git", "cli"]));

    let collaborators = providers
        .invoke(
            "listCollaborators",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(collaborators["items"][0]["login"], "alice");
    assert_eq!(collaborators["items"][0]["roleName"], "Developer");
    providers.invoke("addCollaborator", &json!({ "id": id, "repoFullName": "group/app", "username": "carol", "permission": "push" })).unwrap();
    let add_req = server
        .requests_matching("POST", "/projects/group%2Fapp/members")
        .pop()
        .unwrap()
        .json();
    assert_eq!(add_req["user_id"], 9);
    assert_eq!(add_req["access_level"], 30);
    providers
        .invoke(
            "removeCollaborator",
            &json!({ "id": id, "repoFullName": "group/app", "username": "bob" }),
        )
        .unwrap();
    assert_eq!(server.requests_matching("DELETE", "/members/8").len(), 1);

    let protection = providers
        .invoke(
            "getBranchProtection",
            &json!({ "id": id, "repoFullName": "group/app", "branch": "main" }),
        )
        .unwrap();
    assert_eq!(protection["protected"], true);
    assert_eq!(protection["allowForcePushes"], true);
    let updated_protection = providers.invoke("updateBranchProtection", &json!({ "id": id, "repoFullName": "group/app", "branch": "main", "allowForcePushes": true })).unwrap();
    assert_eq!(updated_protection["protected"], true);
    assert_eq!(
        server
            .requests_matching("PATCH", "/protected_branches/main")
            .len(),
        1
    );
    providers
        .invoke(
            "deleteBranchProtection",
            &json!({ "id": id, "repoFullName": "group/app", "branch": "main" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/protected_branches/main")
            .len(),
        1
    );

    let hooks = providers
        .invoke(
            "listWebhooks",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(hooks["items"][0]["url"], "https://hook.test/a");
    assert!(hooks["items"][0]["events"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e == "merge_request"));
    let hook = providers.invoke("saveWebhook", &json!({
        "id": id, "repoFullName": "group/app", "config": { "url": "https://hook.test/b", "secret": "s3cret" }, "events": ["push", "issues"], "active": true
    })).unwrap();
    assert_eq!(hook["id"], "2");
    let hook_body = server
        .requests_matching("POST", "/hooks")
        .pop()
        .unwrap()
        .json();
    assert_eq!(hook_body["token"], "s3cret");
    assert_eq!(hook_body["issues_events"], true);
    providers
        .invoke(
            "deleteWebhook",
            &json!({ "id": id, "repoFullName": "group/app", "hookId": 2 }),
        )
        .unwrap();
    assert_eq!(server.requests_matching("DELETE", "/hooks/2").len(), 1);

    let workflows = providers
        .invoke(
            "listWorkflows",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(workflows["items"][0]["id"], "gitlab-ci");
    let runs = providers
        .invoke(
            "listWorkflowRuns",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(runs["items"][0]["id"], "10");
    assert_eq!(runs["items"][0]["status"], "success");
    assert_eq!(runs["items"][0]["conclusion"], "success");
    let run = providers
        .invoke(
            "getWorkflowRun",
            &json!({ "id": id, "repoFullName": "group/app", "runId": 10 }),
        )
        .unwrap();
    assert_eq!(run["headBranch"], "main");
    let jobs = providers
        .invoke(
            "listWorkflowRunJobs",
            &json!({ "id": id, "repoFullName": "group/app", "runId": 10 }),
        )
        .unwrap();
    assert_eq!(jobs["items"][0]["name"], "test");
    assert_eq!(jobs["items"][0]["labels"][0], "test");
    let logs = providers
        .invoke(
            "getWorkflowJobLogs",
            &json!({ "id": id, "repoFullName": "group/app", "jobId": 100 }),
        )
        .unwrap();
    assert_eq!(logs["content"], "line one\nline two\n");
    let dispatch = providers.invoke("dispatchWorkflow", &json!({ "id": id, "repoFullName": "group/app", "workflowId": "gitlab-ci", "ref": "main" })).unwrap();
    assert_eq!(dispatch["ok"], true);
    assert_eq!(dispatch["runId"], "11");
    providers
        .invoke(
            "rerunWorkflowRun",
            &json!({ "id": id, "repoFullName": "group/app", "runId": 10 }),
        )
        .unwrap();
    providers
        .invoke(
            "rerunWorkflowJob",
            &json!({ "id": id, "repoFullName": "group/app", "jobId": 100 }),
        )
        .unwrap();
    providers
        .invoke(
            "cancelWorkflowRun",
            &json!({ "id": id, "repoFullName": "group/app", "runId": 10 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/pipelines/10/retry")
            .len(),
        1
    );
    assert_eq!(
        server
            .requests_matching("POST", "/pipelines/10/cancel")
            .len(),
        1
    );
    assert_eq!(server.requests_matching("POST", "/jobs/100/retry").len(), 1);

    let notifications = providers
        .invoke("listNotifications", &json!({ "id": id, "all": true }))
        .unwrap();
    assert_eq!(notifications["items"][0]["title"], "Mentioned issue");
    assert_eq!(notifications["items"][0]["reason"], "mentioned");
    assert_eq!(notifications["items"][0]["unread"], true);
    providers
        .invoke("markNotificationsRead", &json!({ "id": id }))
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/todos/mark_as_done")
            .len(),
        1
    );

    let repos = providers
        .invoke("searchRepositories", &json!({ "id": id, "query": "app" }))
        .unwrap();
    assert_eq!(repos["items"][0]["fullName"], "group/app");
    let code = providers
        .invoke(
            "searchCode",
            &json!({ "id": id, "query": "repo:group/app fn main" }),
        )
        .unwrap();
    assert_eq!(code["items"][0]["path"], "src/main.rs");
    assert_eq!(
        code["items"][0]["textMatches"][0]["fragment"],
        "fn main() {}"
    );
    let commit_search = providers
        .invoke(
            "searchCommits",
            &json!({ "id": id, "query": "repo:group/app Fix bug" }),
        )
        .unwrap();
    assert_eq!(commit_search["items"][0]["sha"], "fix-sha");
}

#[test]
fn phase4_44_cross_account_batch_actions() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        if req.method == "GET" && (path == "/api1/user/repos" || path == "/api2/user/repos") {
            (200, json!([{
                "id": 1, "full_name": "acme/app", "name": "app", "owner": { "login": "acme" },
                "clone_url": "https://example.test/acme/app.git", "html_url": "https://example.test/acme/app", "private": true
            }]).to_string())
        } else {
            (
                404,
                json!({ "message": format!("no route {} {}", req.method, path) }).to_string(),
            )
        }
    });
    let (providers, _store) = make_providers("phase4-44-batch");
    let p1 = providers.invoke("saveConfig", &json!({ "kind": "github", "label": "GitHub A", "baseUrl": server.url("/api1"), "token": "ghp_a" })).unwrap();
    let p2 = providers.invoke("saveConfig", &json!({ "kind": "github", "label": "GitHub B", "baseUrl": server.url("/api2"), "token": "ghp_b" })).unwrap();
    let id1 = p1["id"].as_str().unwrap().to_string();
    let id2 = p2["id"].as_str().unwrap().to_string();
    let res = providers.invoke("batchProviderActions", &json!({
        "calls": [
            { "id": id1, "action": "listRepositories", "args": {} },
            { "id": id2, "action": "listRepositories", "args": {} },
            { "id": id1, "action": "getPullRequest", "args": { "repoFullName": "acme/app", "number": 999 } },
            { "id": id1, "action": "saveConfig", "args": {} }
        ]
    })).unwrap();
    assert_eq!(res["total"], 4);
    assert_eq!(res["succeeded"], 2);
    assert_eq!(res["failed"], 2);
    let results = res["results"].as_array().unwrap();
    assert_eq!(results[0]["ok"], true);
    assert_eq!(results[0]["result"].as_array().unwrap().len(), 1);
    assert_eq!(results[1]["ok"], true);
    assert_eq!(results[2]["ok"], false);
    assert!(results[2]["error"].as_str().unwrap().contains("404"));
    assert_eq!(results[3]["ok"], false);
    assert!(results[3]["error"]
        .as_str()
        .unwrap()
        .contains("not allowed"));
}

#[test]
fn phase4_44_azure_and_bitbucket_remote_browser_basics() {
    let server = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/org/Proj/_apis/git/repositories/app") => (200, json!({
                "id": "az-repo", "name": "app", "description": "Azure repo", "defaultBranch": "refs/heads/main",
                "webUrl": "https://dev.azure.test/Proj/_git/app", "remoteUrl": "https://dev.azure.test/Proj/_git/app",
                "sshUrl": "git@ssh.dev.azure.test:v3/org/Proj/app", "size": 2048, "project": { "name": "Proj" }
            }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/app/items") => {
                if req.path.contains("path=/README.md") {
                    (200, json!({ "value": [
                        { "path": "/README.md", "gitObjectType": "blob", "objectId": "blob-sha", "size": 5, "content": "Hello" }
                    ] }).to_string())
                } else {
                    (200, json!({ "value": [
                        { "path": "/src", "gitObjectType": "tree", "objectId": "tree-sha" },
                        { "path": "/README.md", "gitObjectType": "blob", "objectId": "blob-sha", "size": 5, "content": "Hello" }
                    ] }).to_string())
                }
            }
            ("GET", "/org/Proj/_apis/git/repositories/app/stats/branches") => (200, json!([
                { "name": "main", "commit": { "commitId": "az-main" } }
            ]).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/app/refs") => (200, json!({ "value": [
                { "name": "refs/tags/v1", "objectId": "az-tag" }
            ] }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/app/commits") => (200, json!({ "value": [
                { "commitId": "azsha", "comment": "Azure commit", "author": { "name": "Alice", "email": "alice@example.test", "date": "2026-01-02T00:00:00Z" }, "committer": { "name": "Alice", "date": "2026-01-02T00:00:00Z" }, "remoteUrl": "https://dev.azure.test/commit/azsha" }
            ] }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/app/diffs/commits") => (200, json!({
                "aheadCount": 1, "behindCount": 0,
                "commits": [{ "commitId": "azsha2", "comment": "Fix", "author": { "name": "Alice", "email": "alice@example.test", "date": "2026-01-03T00:00:00Z" }, "committer": { "name": "Alice", "date": "2026-01-03T00:00:00Z" } }],
                "changes": [{ "changeType": "edit, edit", "item": { "path": "/src/a.rs" } }]
            }).to_string()),
            _ => (404, json!({ "message": format!("no route {m} {path}") }).to_string()),
        }
    });
    let (providers, _store) = make_providers("phase4-44-azure");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "azure-devops", "label": "Azure DevOps", "baseUrl": server.url("/org"), "token": "az-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let repo = providers
        .invoke(
            "getRemoteRepository",
            &json!({ "id": id, "repoFullName": "Proj/app" }),
        )
        .unwrap();
    assert_eq!(repo["fullName"], "Proj/app");
    assert_eq!(repo["defaultBranch"], "main");
    let listing = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "Proj/app", "path": "" }),
        )
        .unwrap();
    assert_eq!(listing["entries"].as_array().unwrap().len(), 2);
    assert_eq!(listing["entries"][0]["type"], "dir");
    let file = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "Proj/app", "path": "README.md" }),
        )
        .unwrap();
    assert_eq!(file["file"]["content"], "Hello");
    let branches = providers
        .invoke(
            "listRemoteBranches",
            &json!({ "id": id, "repoFullName": "Proj/app" }),
        )
        .unwrap();
    assert_eq!(branches["items"][0]["sha"], "az-main");
    let tags = providers
        .invoke(
            "listRemoteTags",
            &json!({ "id": id, "repoFullName": "Proj/app" }),
        )
        .unwrap();
    assert_eq!(tags["items"][0]["name"], "v1");
    let commits = providers
        .invoke(
            "listRemoteCommits",
            &json!({ "id": id, "repoFullName": "Proj/app" }),
        )
        .unwrap();
    assert_eq!(commits["items"][0]["sha"], "azsha");
    let compare = providers
        .invoke(
            "compareRemoteRefs",
            &json!({ "id": id, "repoFullName": "Proj/app", "base": "main", "head": "feature" }),
        )
        .unwrap();
    assert_eq!(compare["commits"][0]["sha"], "azsha2");
    assert_eq!(compare["files"][0]["filename"], "src/a.rs");
}
