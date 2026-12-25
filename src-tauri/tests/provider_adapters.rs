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
    let logdir = std::env::temp_dir().join(format!("atlasgit-provider-{}-{}", label, std::process::id()));
    let logger = Arc::new(Logger::new_headless(logdir.to_str().unwrap()));
    (Arc::new(ProviderService::new(store.clone(), logger)), store)
}

fn basic(user_pass: &str) -> String {
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(user_pass.as_bytes()))
}

// =====================================================================================
// Bitbucket Cloud
// =====================================================================================
#[test]
fn bitbucket_cloud_adapter_flow_with_mock_server() {
    let pr_json = json!({
        "id": 7, "title": "Add feature", "description": "PR description", "state": "OPEN", "draft": false,
        "author": { "display_name": "Alice", "nickname": "alice", "links": { "avatar": { "href": "https://avatar/alice" } } },
        "source": { "branch": { "name": "feature/ui" }, "commit": { "hash": "srcsha" } },
        "destination": { "branch": { "name": "main" }, "commit": { "hash": "dsts" } },
        "links": { "html": { "href": "https://bitbucket.org/acme/app/pull-requests/7" } },
        "created_on": "2026-01-01T00:00:00Z", "updated_on": "2026-01-02T00:00:00Z",
        "reviewers": [{ "display_name": "Bob" }],
        "participants": [
            { "user": { "display_name": "Bob", "uuid": "{bob}" }, "role": "REVIEWER", "approved": true, "state": "approved", "participated_on": "2026-01-02T00:00:00Z" },
            { "user": { "display_name": "Cara", "uuid": "{cara}" }, "role": "PARTICIPANT", "approved": false, "state": null }
        ]
    });
    let pr_for_list = pr_json.clone();
    let pr_for_detail = pr_json.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        match (m, p) {
            ("GET", "/2.0/user") => (200, json!({ "display_name": "Cloud User", "username": "cloudy", "uuid": "{u1}", "account_id": "acc1", "links": { "avatar": { "href": "https://avatar/u" } } }).to_string()),
            ("GET", "/2.0/repositories") => (200, json!({ "values": [{
                "uuid": "{repo-1}", "full_name": "acme/app", "name": "app", "slug": "app", "workspace": { "slug": "acme" },
                "links": {
                    "clone": [{ "name": "https", "href": "https://bitbucket.org/acme/app.git" }, { "name": "ssh", "href": "git@bitbucket.org:acme/app.git" }],
                    "html": { "href": "https://bitbucket.org/acme/app" }
                },
                "mainbranch": { "name": "main" }, "is_private": true, "description": "Demo app"
            }], "next": "https://api.bitbucket.org/2.0/repositories?page=2" }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests") => (200, json!({ "values": [pr_for_list] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests") => (200, json!({
                "id": 8, "title": "New PR", "description": "New desc", "state": "OPEN", "draft": false,
                "author": { "display_name": "Cloud User" },
                "source": { "branch": { "name": "feature/x" }, "commit": { "hash": "s8" } },
                "destination": { "branch": { "name": "main" }, "commit": { "hash": "d8" } },
                "links": { "html": { "href": "https://bitbucket.org/acme/app/pull-requests/8" } },
                "created_on": "2026-01-05T00:00:00Z", "updated_on": "2026-01-05T00:00:00Z"
            }).to_string()),
            ("GET", "/2.0/pullrequests/cloudy") => (200, json!({ "values": [pr_for_list] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7") => (200, pr_for_detail.to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/comments") => (200, json!({ "values": [{ "id": 101, "user": { "display_name": "Bob" }, "content": { "raw": "Looks good" }, "created_on": "2026-01-03T00:00:00Z" }] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/commits") => (200, json!({ "values": [{ "hash": "abc123", "message": "feat: add widget\n\nDetails", "author": { "raw": "Alice <alice@example.test>" } }] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/diffstat") => (200, json!({ "values": [
                { "status": "modified", "old": { "path": "src/app.ts" }, "new": { "path": "src/app.ts" }, "lines_added": 5, "lines_removed": 2 },
                { "status": "added", "old": {}, "new": { "path": "src/new.ts" }, "lines_added": 3, "lines_removed": 0 }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/comments") => (200, json!({ "id": 102, "user": { "display_name": "Cloud User" }, "content": { "raw": "Nice work" }, "created_on": "2026-01-04T00:00:00Z" }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/approve") => (200, "{}".to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/request-changes") => (200, "{}".to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/merge") => (200, json!({ "state": "MERGED", "merge_commit": { "hash": "merge7" } }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/8/merge") => (200, "{}".to_string()),
            _ => (404, json!({ "error": { "message": format!("no mock route for {m} {}", req.path) } }).to_string()),
        }
    });

    let (providers, _store) = make_providers("bbcloud");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket", "label": "Bitbucket Cloud", "baseUrl": server.url("/2.0"), "username": "cloudy", "token": "app-pass-123"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(saved["connected"], false);

    // Connection test stores the connected state + user extras.
    let test = providers.invoke("testConnection", &json!({ "id": id })).unwrap();
    assert_eq!(test["ok"], true, "bitbucket cloud test failed: {test}");
    assert_eq!(test["user"], "Cloud User");
    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    assert_eq!(listed[0]["connected"], true);
    assert_eq!(listed[0]["extra"]["uuid"], "{u1}");
    let user_req = server.requests_matching("GET", "/2.0/user").pop().unwrap();
    assert_eq!(user_req.header("authorization"), basic("cloudy:app-pass-123"));

    // Repositories
    let repos = providers.invoke("listRepositories", &json!({ "id": id })).unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 1, "repos: {repos}");
    let repo = &repos[0];
    assert_eq!(repo["fullName"], "acme/app");
    assert_eq!(repo["owner"], "acme");
    assert_eq!(repo["cloneUrl"], "https://bitbucket.org/acme/app.git");
    assert_eq!(repo["sshUrl"], "git@bitbucket.org:acme/app.git");
    assert_eq!(repo["webUrl"], "https://bitbucket.org/acme/app");
    assert_eq!(repo["defaultBranch"], "main");
    assert_eq!(repo["private"], true);
    assert_eq!(repo["description"], "Demo app");

    // Pull request list (repo filter + search)
    let prs = providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "acme/app", "state": "open", "search": "feature" })).unwrap();
    assert_eq!(prs.as_array().unwrap().len(), 1, "prs: {prs}");
    let pr = &prs[0];
    assert_eq!(pr["number"], 7);
    assert_eq!(pr["title"], "Add feature");
    assert_eq!(pr["author"], "Alice");
    assert_eq!(pr["state"], "open");
    assert_eq!(pr["sourceBranch"], "feature/ui");
    assert_eq!(pr["targetBranch"], "main");
    assert_eq!(pr["repoFullName"], "acme/app");
    assert_eq!(pr["url"], "https://bitbucket.org/acme/app/pull-requests/7");
    assert_eq!(pr["reviewers"], json!(["Bob"]));
    assert_eq!(providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "acme/app", "state": "open", "search": "zzz" })).unwrap().as_array().unwrap().len(), 0);
    // Without a repo filter it uses the workspace/username endpoint.
    let mine = providers.invoke("listPullRequests", &json!({ "id": id, "search": "" })).unwrap();
    assert_eq!(mine.as_array().unwrap().len(), 1);
    assert_eq!(mine[0]["repoFullName"], "acme/app");
    let ws_req = server.requests_matching("GET", "/2.0/pullrequests/cloudy").pop().unwrap();
    assert!(ws_req.path.contains("pagelen=50"));

    // Pull request detail
    let detail = providers.invoke("getPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7 })).unwrap();
    assert_eq!(detail["comments"].as_array().unwrap().len(), 1, "detail: {detail}");
    assert_eq!(detail["comments"][0]["author"], "Bob");
    assert_eq!(detail["comments"][0]["body"], "Looks good");
    let reviews = detail["reviews"].as_array().unwrap();
    assert_eq!(reviews.len(), 1, "only reviewed participants become reviews: {reviews:?}");
    assert_eq!(reviews[0]["author"], "Bob");
    assert_eq!(reviews[0]["state"], "APPROVED");
    assert_eq!(detail["commits"].as_array().unwrap().len(), 1);
    assert_eq!(detail["commits"][0]["sha"], "abc123");
    assert_eq!(detail["commits"][0]["author"], "Alice");
    assert!(detail["commits"][0]["message"].as_str().unwrap().contains("feat: add widget"));
    let files = detail["files"].as_array().unwrap();
    assert_eq!(files.len(), 2);
    assert_eq!(files[0]["path"], "src/app.ts");
    assert_eq!(files[0]["kind"], "modified");
    assert_eq!(files[0]["additions"], 5);
    assert_eq!(files[0]["deletions"], 2);
    assert_eq!(files[1]["path"], "src/new.ts");
    assert_eq!(files[1]["kind"], "added");
    assert_eq!(detail["headSha"], "srcsha");
    assert_eq!(detail["baseSha"], "dsts");

    // Create PR
    let created = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "acme/app", "title": "New PR", "description": "New desc", "sourceBranch": "feature/x", "targetBranch": "main"
    }})).unwrap();
    assert_eq!(created["number"], 8);
    assert_eq!(created["state"], "open");
    assert_eq!(created["repoFullName"], "acme/app");
    assert_eq!(created["author"], "Cloud User");
    let create_req = server.requests_matching("POST", "/2.0/repositories/acme/app/pullrequests").pop().unwrap();
    let body = create_req.json();
    assert_eq!(body["source"]["branch"]["name"], "feature/x");
    assert_eq!(body["destination"]["branch"]["name"], "main");
    assert_eq!(body["draft"], false);

    // Comment
    let comment = providers.invoke("commentPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "body": "Nice work" })).unwrap();
    assert_eq!(comment["id"], "102");
    assert_eq!(comment["author"], "Cloud User");
    assert_eq!(comment["body"], "Nice work");
    let comment_req = server.requests_matching("POST", "/pullrequests/7/comments").pop().unwrap();
    assert_eq!(comment_req.json()["content"]["raw"], "Nice work");

    // Reviews
    let approve = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "event": "approve" })).unwrap();
    assert_eq!(approve["state"], "APPROVED");
    let changes = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "event": "request-changes", "body": "Please add tests" })).unwrap();
    assert_eq!(changes["state"], "CHANGES_REQUESTED");
    let rc_req = server.requests_matching("POST", "/pullrequests/7/request-changes").pop().unwrap();
    assert!(rc_req.json()["content"]["raw"].as_str().unwrap().contains("Please add tests"));
    let comment_review = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "event": "comment", "body": "One question" })).unwrap();
    assert_eq!(comment_review["state"], "COMMENTED");
    assert_eq!(comment_review["body"], "One question");

    // Merge (squash) + empty-body merge response accepted
    let merged = providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "method": "squash" })).unwrap();
    assert_eq!(merged["merged"], true, "merged: {merged}");
    let merge_req = server.requests_matching("POST", "/pullrequests/7/merge").pop().unwrap();
    assert_eq!(merge_req.json()["merge_strategy"], "squash");
    assert_eq!(merge_req.json()["close_source_branch"], true);
    let merged8 = providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "method": "merge" })).unwrap();
    assert_eq!(merged8["merged"], true);
    let merge8_req = server.requests_matching("POST", "/pullrequests/8/merge").pop().unwrap();
    assert_eq!(merge8_req.json()["merge_strategy"], "merge_commit");
    let rebase_merge = providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "method": "rebase" })).unwrap();
    assert_eq!(rebase_merge["merged"], true);
    let rebase_req = server.requests_matching("POST", "/pullrequests/7/merge").pop().unwrap();
    assert_eq!(rebase_req.json()["merge_strategy"], "fast_forward");

    // Bitbucket Cloud has no issue tracker API.
    let issues = providers.invoke("listIssues", &json!({ "id": id }));
    assert!(issues.is_err());
    assert!(issues.unwrap_err().contains("does not list issues"));

    // Workspace access token (no username) uses Bearer auth.
    let saved_bearer = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket", "label": "Cloud Token", "baseUrl": server.url("/2.0"), "token": "workspace-token-xyz"
    })).unwrap();
    let bearer_test = providers.invoke("testConnection", &json!({ "id": saved_bearer["id"] })).unwrap();
    assert_eq!(bearer_test["ok"], true, "bearer test failed: {bearer_test}");
    let last_user_req = server.requests_matching("GET", "/2.0/user").pop().unwrap();
    assert_eq!(last_user_req.header("authorization"), "Bearer workspace-token-xyz");
}

// =====================================================================================
// Bitbucket Data Center
// =====================================================================================
#[test]
fn bitbucket_datacenter_adapter_flow_with_mock_server() {
    let pr = json!({
        "id": 12, "version": 3, "title": "DC PR", "description": "desc", "state": "OPEN", "open": true,
        "createdDate": 1767225600000i64, "updatedDate": 1767312000000i64,
        "fromRef": { "id": "refs/heads/feat/dc", "displayId": "feat/dc", "latestCommit": "src1", "repository": { "slug": "core", "project": { "key": "PROJ" } } },
        "toRef": { "id": "refs/heads/main", "displayId": "main", "latestCommit": "dst1", "repository": { "slug": "core", "project": { "key": "PROJ" } } },
        "author": { "user": { "name": "jdoe", "displayName": "Jane Doe" }, "role": "AUTHOR" },
        "reviewers": [
            { "user": { "name": "bob", "displayName": "Bob Reviewer" }, "approved": true, "status": "APPROVED" },
            { "user": { "name": "eve", "displayName": "Eve" }, "approved": false, "status": "UNAPPROVED" }
        ],
        "links": { "self": [{ "href": "http://bitbucket.test/projects/PROJ/repos/core/pull-requests/12" }] }
    });
    let pr_for_list = pr.clone();
    let pr_for_get = pr.clone();
    let pr_for_merge = pr.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        match (m, p) {
            ("GET", "/bb/rest/api/1.0/users") => (200, json!({ "values": [{ "name": "jdoe", "displayName": "Jane Doe", "id": 5 }] }).to_string()),
            ("GET", "/bb/rest/api/1.0/repos") => (200, json!({ "isLastPage": true, "values": [{
                "id": 1, "slug": "core", "name": "Core", "project": { "key": "PROJ", "name": "Project" }, "public": false,
                "links": {
                    "clone": [{ "name": "http", "href": "http://bitbucket.test/scm/PROJ/core.git" }, { "name": "ssh", "href": "ssh://git@bitbucket.test:7999/PROJ/core.git" }],
                    "self": [{ "href": "http://bitbucket.test/projects/PROJ/repos/core/browse" }]
                },
                "defaultBranch": { "displayId": "main", "id": "refs/heads/main" }, "description": "Core repo"
            }] }).to_string()),
            ("GET", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests") => (200, json!({ "values": [pr_for_list], "isLastPage": true }).to_string()),
            ("POST", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests") => (200, json!({
                "id": 13, "version": 0, "title": "Created DC", "description": "d", "state": "OPEN", "open": true, "createdDate": 1767400000000i64,
                "fromRef": { "id": "refs/heads/feat/new", "displayId": "feat/new" },
                "toRef": { "id": "refs/heads/main", "displayId": "main" },
                "author": { "user": { "displayName": "Jane Doe" } }, "reviewers": [], "links": {}
            }).to_string()),
            ("GET", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12") => (200, pr_for_get.to_string()),
            ("GET", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/activities") => (200, json!({ "values": [
                { "id": 1, "action": "COMMENTED", "comment": { "id": 501, "text": "First comment", "author": { "displayName": "Bob Reviewer" }, "createdDate": 1767312000000i64 },
                  "commentComments": [{ "id": 502, "text": "Reply", "author": { "displayName": "Jane Doe" }, "createdDate": 1767315600000i64 }] },
                { "id": 2, "action": "APPROVED", "user": { "displayName": "Bob Reviewer" }, "createdDate": 1767318000000i64 }
            ] }).to_string()),
            ("GET", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/changes") => (200, json!({ "values": [
                { "type": "MODIFY", "path": { "toString": "src/core.ts" }, "srcPath": { "toString": "src/core.ts" } },
                { "type": "ADD", "path": { "toString": "src/added.ts" }, "srcPath": { "toString": "" } },
                { "type": "MOVE", "path": { "toString": "src/new.ts" }, "srcPath": { "toString": "src/old.ts" } }
            ] }).to_string()),
            ("GET", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/commits") => (200, json!({ "values": [
                { "id": "abc999", "message": "feat: dc commit", "author": { "displayName": "Jane Doe", "name": "jdoe", "emailAddress": "jane@example.test" } }
            ] }).to_string()),
            ("POST", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/comments") => (200, json!({ "id": 601, "text": "Hello DC", "author": { "displayName": "Jane Doe" }, "createdDate": 1767400000000i64 }).to_string()),
            ("POST", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/approve") => (200, "{}".to_string()),
            ("POST", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/needs-work") => (200, "{}".to_string()),
            ("POST", "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests/12/merge") => (200, "{}".to_string()),
            _ => (404, json!({ "errors": [{ "message": format!("no mock route for {m} {}", req.path) }] }).to_string()),
        }
    });

    let (providers, _store) = make_providers("bbdc");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket-datacenter", "label": "Bitbucket DC", "baseUrl": server.url("/bb"), "token": "dc-token-123"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let test = providers.invoke("testConnection", &json!({ "id": id })).unwrap();
    assert_eq!(test["ok"], true, "bitbucket dc test failed: {test}");
    assert_eq!(test["user"], "Jane Doe");
    let users_req = server.requests_matching("GET", "/users").pop().unwrap();
    assert_eq!(users_req.header("authorization"), "Bearer dc-token-123");

    let repos = providers.invoke("listRepositories", &json!({ "id": id })).unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 1, "repos: {repos}");
    assert_eq!(repos[0]["fullName"], "PROJ/core");
    assert_eq!(repos[0]["owner"], "PROJ");
    assert_eq!(repos[0]["cloneUrl"], "http://bitbucket.test/scm/PROJ/core.git");
    assert_eq!(repos[0]["defaultBranch"], "main");
    assert_eq!(repos[0]["private"], true);

    let prs = providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "PROJ/core", "state": "open", "search": "dc" })).unwrap();
    assert_eq!(prs.as_array().unwrap().len(), 1, "prs: {prs}");
    let p0 = &prs[0];
    assert_eq!(p0["number"], 12);
    assert_eq!(p0["title"], "DC PR");
    assert_eq!(p0["state"], "open");
    assert_eq!(p0["author"], "Jane Doe");
    assert_eq!(p0["sourceBranch"], "feat/dc");
    assert_eq!(p0["targetBranch"], "main");
    assert_eq!(p0["repoFullName"], "PROJ/core");
    assert_eq!(p0["reviewers"], json!(["Bob Reviewer", "Eve"]));
    assert!(p0["createdAt"].as_str().unwrap().starts_with("2026-01-01"), "createdAt: {}", p0["createdAt"]);
    assert_eq!(prs.as_array().unwrap().len(), 1);
    assert_eq!(providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "PROJ/core", "state": "open", "search": "nomatch" })).unwrap().as_array().unwrap().len(), 0);

    let detail = providers.invoke("getPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12 })).unwrap();
    let comments = detail["comments"].as_array().unwrap();
    assert_eq!(comments.len(), 2, "comments: {comments:?}");
    assert_eq!(comments[0]["id"], "501");
    assert_eq!(comments[0]["author"], "Bob Reviewer");
    assert_eq!(comments[0]["body"], "First comment");
    assert_eq!(comments[1]["body"], "Reply");
    let reviews = detail["reviews"].as_array().unwrap();
    assert!(reviews.len() >= 2, "reviews: {reviews:?}");
    assert!(reviews.iter().all(|r| r["state"] == "APPROVED"), "only approved/needs-work reviewers are shown: {reviews:?}");
    let files = detail["files"].as_array().unwrap();
    assert_eq!(files.len(), 3);
    assert_eq!(files[0]["kind"], "modified");
    assert_eq!(files[1]["kind"], "added");
    assert_eq!(files[2]["kind"], "renamed");
    assert_eq!(files[2]["path"], "src/new.ts");
    assert_eq!(files[2]["origPath"], "src/old.ts");
    assert_eq!(detail["commits"][0]["sha"], "abc999");
    assert_eq!(detail["commits"][0]["author"], "Jane Doe");
    assert_eq!(detail["headSha"], "src1");
    assert_eq!(detail["baseSha"], "dst1");

    let created = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "PROJ/core", "title": "Created DC", "description": "d", "sourceBranch": "feat/new", "targetBranch": "main"
    }})).unwrap();
    assert_eq!(created["number"], 13);
    assert_eq!(created["state"], "open");
    assert_eq!(created["repoFullName"], "PROJ/core");
    let create_req = server.requests_matching("POST", "/repos/core/pull-requests").into_iter().find(|r| r.path == "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests").unwrap();
    let body = create_req.json();
    assert_eq!(body["fromRef"]["id"], "refs/heads/feat/new");
    assert_eq!(body["fromRef"]["repository"]["slug"], "core");
    assert_eq!(body["fromRef"]["repository"]["project"]["key"], "PROJ");
    assert_eq!(body["toRef"]["id"], "refs/heads/main");

    let comment = providers.invoke("commentPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "body": "Hello DC" })).unwrap();
    assert_eq!(comment["id"], "601");
    assert_eq!(comment["body"], "Hello DC");
    assert_eq!(comment["author"], "Jane Doe");

    let approve = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "event": "approve" })).unwrap();
    assert_eq!(approve["state"], "APPROVED");
    let changes = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "event": "request-changes", "body": "Please fix it" })).unwrap();
    assert_eq!(changes["state"], "CHANGES_REQUESTED");
    assert!(server.requests_matching("POST", "/pull-requests/12/needs-work").len() == 1);
    let rc_comment = server.requests_matching("POST", "/pull-requests/12/comments").pop().unwrap();
    assert_eq!(rc_comment.json()["text"], "Please fix it");
    let comment_review = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "event": "comment", "body": "A review comment" })).unwrap();
    assert_eq!(comment_review["state"], "COMMENTED");
    assert_eq!(comment_review["body"], "A review comment");

    let merged = providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "method": "squash" })).unwrap();
    assert_eq!(merged["merged"], true);
    let merge_req = server.requests_matching("POST", "/pull-requests/12/merge").pop().unwrap();
    assert!(merge_req.path.contains("version=3"), "merge must send the PR version: {}", merge_req.path);
    assert_eq!(merge_req.json()["strategyId"], "squash");
    assert_eq!(merge_req.json()["autoSubject"], true);

    let issues = providers.invoke("listIssues", &json!({ "id": id }));
    assert!(issues.is_err());
    assert!(issues.unwrap_err().contains("does not list issues"));
}

// =====================================================================================
// Azure DevOps Services
// =====================================================================================
#[test]
fn azure_devops_adapter_flow_with_mock_server() {
    let pr = json!({
        "pullRequestId": 3, "title": "Azure PR", "description": "Azure desc", "status": "active", "isDraft": false,
        "sourceRefName": "refs/heads/feat/azure", "targetRefName": "refs/heads/main",
        "creationDate": "2026-02-01T00:00:00Z", "createdBy": { "displayName": "Dana Dev" },
        "mergeStatus": "succeeded",
        "reviewers": [{ "id": "eve-guid", "displayName": "Eve Reviewer", "vote": 10 }],
        "lastMergeSourceCommit": { "commitId": "azsrc" }, "lastMergeTargetCommit": { "commitId": "azdst" }
    });
    let pr_for_list = pr.clone();
    let pr_for_get = pr.clone();
    let pr_for_merge = pr.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let query = req.path.as_str();
        match (m, p) {
            ("GET", "/org/_apis/connectionData") => (200, json!({ "authenticatedUser": { "id": "user-guid-1", "providerDisplayName": "Azure User" } }).to_string()),
            ("GET", "/org/_apis/git/repositories") => (200, json!({ "value": [{
                "id": "repo-guid", "name": "web", "project": { "id": "p1", "name": "Proj", "visibility": "private" },
                "remoteUrl": "https://dev.azure.com/org/Proj/_git/web", "sshUrl": "git@ssh.dev.azure.com:v3/org/Proj/web",
                "webUrl": "https://dev.azure.com/org/Proj/_git/web", "defaultBranch": "refs/heads/main", "description": "Web app"
            }] }).to_string()),
            ("GET", "/org/_apis/git/pullrequests") => (200, json!({ "value": [{
                "pullRequestId": 3, "title": "Azure PR", "status": "active", "sourceRefName": "refs/heads/feat/azure", "targetRefName": "refs/heads/main",
                "creationDate": "2026-02-01T00:00:00Z", "createdBy": { "displayName": "Dana Dev" }, "mergeStatus": "succeeded",
                "repository": { "name": "web", "project": { "name": "Proj" } }
            }] }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/web/pullrequests") => {
                if query.contains("searchCriteria.status=completed") {
                    let mut done = pr_for_list.clone();
                    done["status"] = json!("completed");
                    (200, json!({ "value": [done] }).to_string())
                } else {
                    (200, json!({ "value": [pr_for_list] }).to_string())
                }
            }
            ("POST", "/org/Proj/_apis/git/repositories/web/pullrequests") => (200, json!({
                "pullRequestId": 9, "title": "New Azure PR", "description": "d", "status": "active", "isDraft": false,
                "sourceRefName": "refs/heads/feat/new", "targetRefName": "refs/heads/main", "creationDate": "2026-02-05T00:00:00Z",
                "createdBy": { "displayName": "Azure User" }, "lastMergeSourceCommit": { "commitId": "s9" }, "lastMergeTargetCommit": { "commitId": "d9" },
                "reviewers": []
            }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/web/pullrequests/3") => (200, pr_for_get.to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/web/pullRequests/3/threads") => (200, json!({ "value": [{ "comments": [
                { "id": 1, "author": { "displayName": "Dana Dev" }, "content": "Thread comment", "commentType": "text", "publishedDate": "2026-02-02T00:00:00Z" },
                { "id": 2, "author": { "displayName": "System" }, "content": "System note", "commentType": "system", "publishedDate": "2026-02-02T00:00:00Z" }
            ] }] }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/web/pullRequests/3/commits") => (200, json!({ "value": [
                { "commitId": "azsrc", "comment": "feat: azure change", "author": { "name": "Dana Dev", "email": "dana@example.test" } }
            ] }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/web/pullRequests/3/iterations") => (200, json!({ "value": [{ "id": 1 }, { "id": 2 }] }).to_string()),
            ("GET", "/org/Proj/_apis/git/repositories/web/pullRequests/3/iterations/2/changes") => (200, json!({ "changeEntries": [
                { "changeType": "edit", "item": { "gitObjectType": "blob", "path": "/src/app.ts" } },
                { "changeType": "add, edit", "item": { "gitObjectType": "blob", "path": "/src/new.ts" } },
                { "changeType": "edit", "item": { "gitObjectType": "tree", "path": "/src" } }
            ] }).to_string()),
            ("POST", "/org/Proj/_apis/git/repositories/web/pullRequests/3/threads") => (200, json!({ "comments": [
                { "id": 77, "author": { "displayName": "Azure User" }, "content": "Azure comment", "publishedDate": "2026-02-03T00:00:00Z" }
            ] }).to_string()),
            ("PUT", "/org/Proj/_apis/git/repositories/web/pullRequests/3/reviewers/user-guid-1") => (200, json!({ "id": "user-guid-1", "displayName": "Azure User", "vote": 10 }).to_string()),
            ("PATCH", "/org/Proj/_apis/git/repositories/web/pullrequests/3") => {
                let req_body = req.json();
                let mut done = pr_for_merge.clone();
                done["status"] = json!(if req_body["status"] == "completed" { "completed" } else { "active" });
                (200, done.to_string())
            }
            ("POST", "/org/Proj/_apis/wit/wiql") => {
                let q = req.json()["query"].as_str().unwrap_or("").to_string();
                if q.contains("zzz") { (200, json!({ "workItems": [] }).to_string()) } else { (200, json!({ "workItems": [{ "id": 42 }] }).to_string()) }
            }
            ("GET", "/org/_apis/wit/workitems") => (200, json!({ "value": [{
                "id": 42, "fields": {
                    "System.Id": 42, "System.TeamProject": "Proj", "System.Title": "Fix login bug",
                    "System.Description": "<div>Steps:<br/>One<br />Two &amp; more</div>", "System.State": "Active",
                    "System.AssignedTo": { "displayName": "Dana Dev" }, "System.CreatedBy": { "displayName": "Azure User" },
                    "System.Tags": "bug; ui", "System.CreatedDate": "2026-02-01T00:00:00Z", "System.ChangedDate": "2026-02-02T00:00:00Z"
                }
            }] }).to_string()),
            ("POST", "/org/Proj/_apis/wit/workitems/$Task") => (200, json!({ "id": 55, "fields": {
                "System.Title": "New work item", "System.Description": "Details", "System.State": "New", "System.TeamProject": "Proj",
                "System.Tags": "feature; p1", "System.CreatedDate": "2026-02-04T00:00:00Z", "System.ChangedDate": "2026-02-04T00:00:00Z"
            } }).to_string()),
            ("PATCH", "/org/_apis/wit/workitems/42") => (200, json!({ "id": 42, "fields": {
                "System.Title": "Fix login bug", "System.State": "Closed", "System.TeamProject": "Proj",
                "System.ChangedDate": "2026-02-06T00:00:00Z"
            } }).to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("azure");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "azure-devops", "label": "Azure DevOps", "baseUrl": server.url("/org"), "token": "az-pat-123"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let test = providers.invoke("testConnection", &json!({ "id": id })).unwrap();
    assert_eq!(test["ok"], true, "azure test failed: {test}");
    assert_eq!(test["user"], "Azure User");
    let conn_req = server.requests_matching("GET", "/_apis/connectionData").pop().unwrap();
    assert_eq!(conn_req.header("authorization"), basic(":az-pat-123"));
    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    assert_eq!(listed[0]["connected"], true);
    assert_eq!(listed[0]["extra"]["userId"], "user-guid-1");

    let repos = providers.invoke("listRepositories", &json!({ "id": id })).unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 1, "repos: {repos}");
    assert_eq!(repos[0]["fullName"], "Proj/web");
    assert_eq!(repos[0]["owner"], "Proj");
    assert_eq!(repos[0]["defaultBranch"], "main");
    assert_eq!(repos[0]["cloneUrl"], "https://dev.azure.com/org/Proj/_git/web");
    assert_eq!(repos[0]["private"], true);

    let prs = providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "Proj/web", "state": "open", "search": "azure" })).unwrap();
    assert_eq!(prs.as_array().unwrap().len(), 1, "prs: {prs}");
    let p0 = &prs[0];
    assert_eq!(p0["number"], 3);
    assert_eq!(p0["title"], "Azure PR");
    assert_eq!(p0["state"], "open");
    assert_eq!(p0["author"], "Dana Dev");
    assert_eq!(p0["sourceBranch"], "feat/azure");
    assert_eq!(p0["targetBranch"], "main");
    assert_eq!(p0["repoFullName"], "Proj/web");
    assert_eq!(p0["conflict"], false);
    assert_eq!(p0["mergeable"], true);
    assert_eq!(p0["reviewers"], json!(["Eve Reviewer"]));
    assert!(p0["url"].as_str().unwrap().ends_with("/org/Proj/_git/web/pullrequest/3"), "url: {}", p0["url"]);
    assert_eq!(providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "Proj/web", "state": "open", "search": "nomatch" })).unwrap().as_array().unwrap().len(), 0);
    let merged_prs = providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "Proj/web", "state": "merged" })).unwrap();
    assert_eq!(merged_prs[0]["state"], "merged");
    let active_req = server.requests_matching("GET", "/pullrequests").into_iter().find(|r| r.path.contains("searchCriteria.status=active") && r.path.contains("/repositories/web/")).unwrap();
    assert!(active_req.path.contains("api-version=7.0"));
    assert!(server.requests_matching("GET", "/pullrequests").iter().any(|r| r.path.contains("searchCriteria.status=completed")));
    // Organization-wide list
    let all = providers.invoke("listPullRequests", &json!({ "id": id, "state": "open" })).unwrap();
    assert_eq!(all.as_array().unwrap().len(), 1, "all: {all}");
    assert_eq!(all[0]["repoFullName"], "Proj/web");

    let detail = providers.invoke("getPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3 })).unwrap();
    let comments = detail["comments"].as_array().unwrap();
    assert_eq!(comments.len(), 1, "system comments must be skipped: {comments:?}");
    assert_eq!(comments[0]["author"], "Dana Dev");
    assert_eq!(comments[0]["body"], "Thread comment");
    let reviews = detail["reviews"].as_array().unwrap();
    assert_eq!(reviews.len(), 1);
    assert_eq!(reviews[0]["author"], "Eve Reviewer");
    assert_eq!(reviews[0]["state"], "APPROVED");
    let files = detail["files"].as_array().unwrap();
    assert_eq!(files.len(), 2, "files: {files:?}");
    assert_eq!(files[0]["path"], "src/app.ts");
    assert_eq!(files[0]["kind"], "modified");
    assert_eq!(files[1]["path"], "src/new.ts");
    assert_eq!(files[1]["kind"], "added");
    assert_eq!(detail["commits"][0]["sha"], "azsrc");
    assert_eq!(detail["commits"][0]["message"], "feat: azure change");
    assert_eq!(detail["commits"][0]["author"], "Dana Dev");
    assert_eq!(detail["headSha"], "azsrc");
    assert_eq!(detail["baseSha"], "azdst");
    assert!(server.requests_matching("GET", "/iterations/2/changes").len() == 1, "latest iteration changes are used");

    let created = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "Proj/web", "title": "New Azure PR", "description": "d", "sourceBranch": "feat/new", "targetBranch": "main", "draft": false
    }})).unwrap();
    assert_eq!(created["number"], 9);
    assert_eq!(created["state"], "open");
    assert_eq!(created["repoFullName"], "Proj/web");
    assert_eq!(created["author"], "Azure User");
    let create_req = server.requests_matching("POST", "/repositories/web/pullrequests").into_iter().find(|r| r.path.contains("/org/Proj/")).unwrap();
    let create_body = create_req.json();
    assert_eq!(create_body["sourceRefName"], "refs/heads/feat/new");
    assert_eq!(create_body["targetRefName"], "refs/heads/main");
    assert_eq!(create_body["title"], "New Azure PR");
    assert_eq!(create_body["isDraft"], false);

    let comment = providers.invoke("commentPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "body": "Azure comment" })).unwrap();
    assert_eq!(comment["id"], "77");
    assert_eq!(comment["author"], "Azure User");
    assert_eq!(comment["body"], "Azure comment");
    let thread_req = server.requests_matching("POST", "/pullRequests/3/threads").pop().unwrap();
    let thread_body = thread_req.json();
    assert_eq!(thread_body["comments"][0]["content"], "Azure comment");
    assert_eq!(thread_body["comments"][0]["commentType"], 1);

    let approve = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "event": "approve" })).unwrap();
    assert_eq!(approve["state"], "APPROVED");
    assert_eq!(approve["author"], "Azure User");
    let vote_req = server.requests_matching("PUT", "/reviewers/user-guid-1").pop().unwrap();
    assert_eq!(vote_req.json()["vote"], 10);
    // The user id came from the stored integration extras (no second connectionData call needed).
    assert_eq!(server.requests_matching("GET", "/_apis/connectionData").len(), 1);
    let changes = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "event": "request-changes", "body": "Needs work" })).unwrap();
    assert_eq!(changes["state"], "CHANGES_REQUESTED");
    let last_vote = server.requests_matching("PUT", "/reviewers/user-guid-1").pop().unwrap();
    assert_eq!(last_vote.json()["vote"], -5);
    let rc_thread = server.requests_matching("POST", "/pullRequests/3/threads").pop().unwrap();
    assert!(rc_thread.json()["comments"][0]["content"].as_str().unwrap().contains("Needs work"));
    let comment_review = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "event": "comment", "body": "Review note" })).unwrap();
    assert_eq!(comment_review["state"], "COMMENTED");
    assert_eq!(comment_review["body"], "Review note");

    let merged = providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "method": "squash" })).unwrap();
    assert_eq!(merged["merged"], true, "merged: {merged}");
    let patch_req = server.requests_matching("PATCH", "/repositories/web/pullrequests/3").pop().unwrap();
    let patch_body = patch_req.json();
    assert_eq!(patch_body["status"], "completed");
    assert_eq!(patch_body["lastMergeSourceCommit"]["commitId"], "azsrc");
    assert_eq!(patch_body["completionOptions"]["mergeStrategy"], "squash");
    assert_eq!(patch_body["completionOptions"]["deleteSourceBranch"], true);
    assert_eq!(patch_body["completionOptions"]["bypassPolicy"], false);

    // Work items (issues)
    let no_project = providers.invoke("listIssues", &json!({ "id": id }));
    assert!(no_project.is_err());
    let issues = providers.invoke("listIssues", &json!({ "id": id, "project": "Proj", "search": "login" })).unwrap();
    assert_eq!(issues.as_array().unwrap().len(), 1, "issues: {issues}");
    let i0 = &issues[0];
    assert_eq!(i0["key"], "#42");
    assert_eq!(i0["number"], 42);
    assert_eq!(i0["title"], "Fix login bug");
    assert_eq!(i0["description"], "Steps:\nOne\nTwo & more");
    assert_eq!(i0["status"], "Active");
    assert_eq!(i0["state"], "open");
    assert_eq!(i0["assignee"], "Dana Dev");
    assert_eq!(i0["author"], "Azure User");
    assert_eq!(i0["labels"], json!(["bug", "ui"]));
    assert_eq!(i0["project"], "Proj");
    assert!(i0["url"].as_str().unwrap().ends_with("/org/Proj/_workitems/edit/42"), "url: {}", i0["url"]);
    let wiql_req = server.requests_matching("POST", "/_apis/wit/wiql").pop().unwrap();
    let wiql = wiql_req.json()["query"].as_str().unwrap().to_string();
    assert!(wiql.contains("[System.TeamProject] = 'Proj'"));
    assert!(wiql.contains("[System.Title] CONTAINS 'login'"));
    assert_eq!(providers.invoke("listIssues", &json!({ "id": id, "project": "Proj", "search": "zzz" })).unwrap().as_array().unwrap().len(), 0);

    let created_issue = providers.invoke("createIssue", &json!({ "id": id, "input": {
        "repoFullName": "Proj", "title": "New work item", "description": "Details", "labels": ["feature", "p1"]
    }})).unwrap();
    assert_eq!(created_issue["key"], "#55");
    assert_eq!(created_issue["title"], "New work item");
    assert_eq!(created_issue["status"], "New");
    assert_eq!(created_issue["state"], "open");
    assert_eq!(created_issue["labels"], json!(["feature", "p1"]));
    assert_eq!(created_issue["project"], "Proj");
    let create_issue_req = server.requests_matching("POST", "/workitems/$Task").pop().unwrap();
    assert!(create_issue_req.header("content-type").contains("json-patch+json"), "content-type: {}", create_issue_req.header("content-type"));
    let ops = create_issue_req.json();
    assert_eq!(ops[0]["path"], "/fields/System.Title");
    assert_eq!(ops[0]["value"], "New work item");
    assert_eq!(ops[1]["path"], "/fields/System.Description");
    assert_eq!(ops[2]["path"], "/fields/System.Tags");
    assert_eq!(ops[2]["value"], "feature; p1");
    assert!(create_issue_req.path.contains("/org/Proj/_apis/wit/workitems/"), "create is project scoped: {}", create_issue_req.path);

    let updated = providers.invoke("updateIssueStatus", &json!({ "id": id, "issueKey": "#42", "status": "Closed", "project": "Proj" })).unwrap();
    assert_eq!(updated["status"], "Closed");
    assert_eq!(updated["state"], "closed");
    let upd_req = server.requests_matching("PATCH", "/_apis/wit/workitems/42").pop().unwrap();
    assert!(upd_req.header("content-type").contains("json-patch+json"));
    assert_eq!(upd_req.json()[0]["path"], "/fields/System.State");
    assert_eq!(upd_req.json()[0]["value"], "Closed");
    let bad_key = providers.invoke("updateIssueStatus", &json!({ "id": id, "issueKey": "not-a-number", "status": "Closed", "project": "Proj" }));
    assert!(bad_key.is_err());
}

// =====================================================================================
// GitHub pull request metadata (reviewers, assignees, labels, milestones, projects, development issue)
// =====================================================================================
#[test]
fn github_pr_metadata_flow_with_mock_server() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let host = req.headers.iter().find(|(k, _)| k == "host").map(|(_, v)| v.clone()).unwrap_or_default();
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester", "id": 1 }).to_string()),
            ("GET", "/api/repos/acme/app/assignees") => (200, json!([
                { "login": "alice", "avatar_url": "https://avatar/alice" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/collaborators") => (200, json!([
                { "login": "alice", "avatar_url": "https://avatar/alice" },
                { "login": "bob", "avatar_url": "https://avatar/bob" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/labels") => (200, json!([
                { "name": "bug", "color": "ff0000", "description": "Something broken" },
                { "name": "enhancement", "color": "00ff00", "description": "" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/milestones") => (200, json!([
                { "number": 2, "title": "v1.0", "state": "open" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues") => (200, json!([
                { "number": 5, "title": "Fix login bug" },
                { "number": 6, "title": "Open PR", "pull_request": { "url": "x" } }
            ]).to_string()),
            ("POST", "/api/graphql") => {
                let body = req.json();
                let query = body["query"].as_str().unwrap_or("");
                if query.contains("addProjectV2ItemById") {
                    (200, json!({ "data": { "addProjectV2ItemById": { "item": { "id": "PVTI_1" } } } }).to_string())
                } else {
                    (200, json!({ "data": { "repository": { "projectsV2": { "nodes": [
                        { "id": "PVT_1", "title": "Roadmap", "number": 3, "closed": false },
                        { "id": "PVT_2", "title": "Old", "number": 1, "closed": true }
                    ] } } } }).to_string())
                }
            }
            ("GET", "/api/repos/acme/app/projects") => (200, json!([
                { "id": 123, "name": "Classic Board", "number": 4, "columns_url": format!("http://{host}/api/projects/123/columns") }
            ]).to_string()),
            ("GET", "/api/projects/123/columns") => (200, json!([
                { "id": 12, "name": "In progress" },
                { "id": 11, "name": "Todo" }
            ]).to_string()),
            ("POST", "/api/repos/acme/app/pulls") => {
                if req.json()["title"] == "Invalid PR" {
                    (422, json!({
                        "message": "Validation Failed",
                        "errors": [{ "resource": "PullRequest", "code": "custom", "field": "head", "message": "head branch was not found in the repository" }]
                    }).to_string())
                } else {
                    (200, json!({
                        "id": 9001, "node_id": "PR_kwDO", "number": 8, "title": "New feature", "body": "Body text\n\nCloses #5",
                        "state": "open", "draft": false, "user": { "login": "tester" },
                        "head": { "ref": "feature/x", "sha": "srcsha" }, "base": { "ref": "main", "sha": "dstsha" },
                        "html_url": "https://github.com/acme/app/pull/8",
                        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
                        "mergeable": true, "labels": [], "assignees": [], "requested_reviewers": []
                    }).to_string())
                }
            }
            ("POST", "/api/repos/acme/app/pulls/8/requested_reviewers") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/8/assignees") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/8/labels") => (200, "[]".to_string()),
            ("PATCH", "/api/repos/acme/app/issues/8") => (200, "{}".to_string()),
            ("POST", "/api/projects/columns/11/cards") => (201, "{}".to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-pr-meta");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let tested = providers.invoke("testConnection", &json!({ "id": id })).unwrap();
    assert_eq!(tested["ok"], true, "test: {tested}");

    let opts = providers.invoke("getPullRequestOptions", &json!({ "id": id, "repoFullName": "acme/app" })).unwrap();
    let logins: Vec<&str> = opts["users"].as_array().unwrap().iter().filter_map(|u| u["login"].as_str()).collect();
    assert_eq!(logins, vec!["alice", "bob"], "users: {}", opts["users"]);
    assert_eq!(opts["labels"].as_array().unwrap().len(), 2);
    assert_eq!(opts["labels"][0]["name"], "bug");
    assert_eq!(opts["milestones"][0]["number"], 2);
    assert_eq!(opts["milestones"][0]["title"], "v1.0");
    assert_eq!(opts["issues"].as_array().unwrap().len(), 1, "issues: {}", opts["issues"]);
    assert_eq!(opts["issues"][0]["number"], 5);
    let projects = opts["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 2, "projects: {}", opts["projects"]);
    assert_eq!(projects[0]["id"], "PVT_1");
    assert_eq!(projects[0]["kind"], "v2");
    assert_eq!(projects[1]["id"], "123");
    assert_eq!(projects[1]["kind"], "classic");
    assert_eq!(projects[1]["columnId"], "11");

    let created = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "acme/app", "title": "New feature", "description": "Body text",
        "sourceBranch": "feature/x", "targetBranch": "main", "draft": false,
        "reviewers": ["bob"], "assignees": ["alice"], "labels": ["bug"], "milestone": 2,
        "projects": [
            { "id": "PVT_1", "kind": "v2" },
            { "id": "123", "kind": "classic", "columnId": "11" }
        ],
        "linkedIssue": 5
    }})).unwrap();
    assert_eq!(created["number"], 8);
    assert_eq!(created["repoFullName"], "acme/app");

    let create_req = server.requests_matching("POST", "/api/repos/acme/app/pulls").into_iter().find(|r| r.path.ends_with("/pulls")).unwrap();
    let create_body = create_req.json();
    assert_eq!(create_body["title"], "New feature");
    assert_eq!(create_body["body"], "Body text\n\nCloses #5");
    let review_req = server.requests_matching("POST", "/pulls/8/requested_reviewers").pop().unwrap();
    assert_eq!(review_req.json()["reviewers"], json!(["bob"]));
    let assignee_req = server.requests_matching("POST", "/issues/8/assignees").pop().unwrap();
    assert_eq!(assignee_req.json()["assignees"], json!(["alice"]));
    let label_req = server.requests_matching("POST", "/issues/8/labels").pop().unwrap();
    assert_eq!(label_req.json()["labels"], json!(["bug"]));
    let milestone_req = server.requests_matching("PATCH", "/issues/8").pop().unwrap();
    assert_eq!(milestone_req.json()["milestone"], 2);
    let graphql_reqs = server.requests_matching("POST", "/api/graphql");
    let mutation = graphql_reqs.iter().find(|r| r.json()["query"].as_str().unwrap_or("").contains("addProjectV2ItemById")).unwrap();
    assert_eq!(mutation.json()["variables"], json!({ "project": "PVT_1", "content": "PR_kwDO" }));
    let card_req = server.requests_matching("POST", "/projects/columns/11/cards").pop().unwrap();
    assert_eq!(card_req.json()["content_id"], 9001);
    assert_eq!(card_req.json()["content_type"], "PullRequest");

    let err = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "acme/app", "title": "Invalid PR", "description": "",
        "sourceBranch": "not-pushed", "targetBranch": "main"
    }})).unwrap_err();
    assert!(err.contains("head branch was not found in the repository"), "err: {err}");
    assert!(err.contains("source branch \"not-pushed\" is pushed"), "err: {err}");
}
