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

fn basic(user_pass: &str) -> String {
    format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(user_pass.as_bytes())
    )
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
    let test = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(test["ok"], true, "bitbucket cloud test failed: {test}");
    assert_eq!(test["user"], "Cloud User");
    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    assert_eq!(listed[0]["connected"], true);
    assert_eq!(listed[0]["extra"]["uuid"], "{u1}");
    let user_req = server.requests_matching("GET", "/2.0/user").pop().unwrap();
    assert_eq!(
        user_req.header("authorization"),
        basic("cloudy:app-pass-123")
    );

    // Repositories
    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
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
    let prs = providers
        .invoke(
            "listPullRequests",
            &json!({ "id": id, "repoFullName": "acme/app", "state": "open", "search": "feature" }),
        )
        .unwrap();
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
    assert_eq!(
        providers
            .invoke(
                "listPullRequests",
                &json!({ "id": id, "repoFullName": "acme/app", "state": "open", "search": "zzz" })
            )
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        0
    );
    // Without a repo filter it uses the workspace/username endpoint.
    let mine = providers
        .invoke("listPullRequests", &json!({ "id": id, "search": "" }))
        .unwrap();
    assert_eq!(mine.as_array().unwrap().len(), 1);
    assert_eq!(mine[0]["repoFullName"], "acme/app");
    let ws_req = server
        .requests_matching("GET", "/2.0/pullrequests/cloudy")
        .pop()
        .unwrap();
    assert!(ws_req.path.contains("pagelen=50"));

    // Pull request detail
    let detail = providers
        .invoke(
            "getPullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7 }),
        )
        .unwrap();
    assert_eq!(
        detail["comments"].as_array().unwrap().len(),
        1,
        "detail: {detail}"
    );
    assert_eq!(detail["comments"][0]["author"], "Bob");
    assert_eq!(detail["comments"][0]["body"], "Looks good");
    let reviews = detail["reviews"].as_array().unwrap();
    assert_eq!(
        reviews.len(),
        1,
        "only reviewed participants become reviews: {reviews:?}"
    );
    assert_eq!(reviews[0]["author"], "Bob");
    assert_eq!(reviews[0]["state"], "APPROVED");
    assert_eq!(detail["commits"].as_array().unwrap().len(), 1);
    assert_eq!(detail["commits"][0]["sha"], "abc123");
    assert_eq!(detail["commits"][0]["author"], "Alice");
    assert!(detail["commits"][0]["message"]
        .as_str()
        .unwrap()
        .contains("feat: add widget"));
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
    let create_req = server
        .requests_matching("POST", "/2.0/repositories/acme/app/pullrequests")
        .pop()
        .unwrap();
    let body = create_req.json();
    assert_eq!(body["source"]["branch"]["name"], "feature/x");
    assert_eq!(body["destination"]["branch"]["name"], "main");
    assert_eq!(body["draft"], false);

    // Comment
    let comment = providers
        .invoke(
            "commentPullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "body": "Nice work" }),
        )
        .unwrap();
    assert_eq!(comment["id"], "102");
    assert_eq!(comment["author"], "Cloud User");
    assert_eq!(comment["body"], "Nice work");
    let comment_req = server
        .requests_matching("POST", "/pullrequests/7/comments")
        .pop()
        .unwrap();
    assert_eq!(comment_req.json()["content"]["raw"], "Nice work");

    // Reviews
    let approve = providers
        .invoke(
            "reviewPullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "event": "approve" }),
        )
        .unwrap();
    assert_eq!(approve["state"], "APPROVED");
    let changes = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "event": "request-changes", "body": "Please add tests" })).unwrap();
    assert_eq!(changes["state"], "CHANGES_REQUESTED");
    let rc_req = server
        .requests_matching("POST", "/pullrequests/7/request-changes")
        .pop()
        .unwrap();
    assert!(rc_req.json()["content"]["raw"]
        .as_str()
        .unwrap()
        .contains("Please add tests"));
    let comment_review = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "event": "comment", "body": "One question" })).unwrap();
    assert_eq!(comment_review["state"], "COMMENTED");
    assert_eq!(comment_review["body"], "One question");

    // Merge (squash) + empty-body merge response accepted
    let merged = providers
        .invoke(
            "mergePullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "method": "squash" }),
        )
        .unwrap();
    assert_eq!(merged["merged"], true, "merged: {merged}");
    let merge_req = server
        .requests_matching("POST", "/pullrequests/7/merge")
        .pop()
        .unwrap();
    assert_eq!(merge_req.json()["merge_strategy"], "squash");
    assert_eq!(merge_req.json()["close_source_branch"], true);
    let merged8 = providers
        .invoke(
            "mergePullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "method": "merge" }),
        )
        .unwrap();
    assert_eq!(merged8["merged"], true);
    let merge8_req = server
        .requests_matching("POST", "/pullrequests/8/merge")
        .pop()
        .unwrap();
    assert_eq!(merge8_req.json()["merge_strategy"], "merge_commit");
    let rebase_merge = providers
        .invoke(
            "mergePullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "method": "rebase" }),
        )
        .unwrap();
    assert_eq!(rebase_merge["merged"], true);
    let rebase_req = server
        .requests_matching("POST", "/pullrequests/7/merge")
        .pop()
        .unwrap();
    assert_eq!(rebase_req.json()["merge_strategy"], "fast_forward");

    // Bitbucket Cloud has no issue tracker API.
    let issues = providers.invoke("listIssues", &json!({ "id": id }));
    assert!(issues.is_err());
    assert!(issues.unwrap_err().contains("does not list issues"));

    // Workspace access token (no username) uses Bearer auth.
    let saved_bearer = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket", "label": "Cloud Token", "baseUrl": server.url("/2.0"), "token": "workspace-token-xyz"
    })).unwrap();
    let bearer_test = providers
        .invoke("testConnection", &json!({ "id": saved_bearer["id"] }))
        .unwrap();
    assert_eq!(bearer_test["ok"], true, "bearer test failed: {bearer_test}");
    let last_user_req = server.requests_matching("GET", "/2.0/user").pop().unwrap();
    assert_eq!(
        last_user_req.header("authorization"),
        "Bearer workspace-token-xyz"
    );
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
    let test = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(test["ok"], true, "bitbucket dc test failed: {test}");
    assert_eq!(test["user"], "Jane Doe");
    let users_req = server.requests_matching("GET", "/users").pop().unwrap();
    assert_eq!(users_req.header("authorization"), "Bearer dc-token-123");

    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 1, "repos: {repos}");
    assert_eq!(repos[0]["fullName"], "PROJ/core");
    assert_eq!(repos[0]["owner"], "PROJ");
    assert_eq!(
        repos[0]["cloneUrl"],
        "http://bitbucket.test/scm/PROJ/core.git"
    );
    assert_eq!(repos[0]["defaultBranch"], "main");
    assert_eq!(repos[0]["private"], true);

    let prs = providers
        .invoke(
            "listPullRequests",
            &json!({ "id": id, "repoFullName": "PROJ/core", "state": "open", "search": "dc" }),
        )
        .unwrap();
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
    assert!(
        p0["createdAt"].as_str().unwrap().starts_with("2026-01-01"),
        "createdAt: {}",
        p0["createdAt"]
    );
    assert_eq!(prs.as_array().unwrap().len(), 1);
    assert_eq!(providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "PROJ/core", "state": "open", "search": "nomatch" })).unwrap().as_array().unwrap().len(), 0);

    let detail = providers
        .invoke(
            "getPullRequest",
            &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12 }),
        )
        .unwrap();
    let comments = detail["comments"].as_array().unwrap();
    assert_eq!(comments.len(), 2, "comments: {comments:?}");
    assert_eq!(comments[0]["id"], "501");
    assert_eq!(comments[0]["author"], "Bob Reviewer");
    assert_eq!(comments[0]["body"], "First comment");
    assert_eq!(comments[1]["body"], "Reply");
    let reviews = detail["reviews"].as_array().unwrap();
    assert!(reviews.len() >= 2, "reviews: {reviews:?}");
    assert!(
        reviews.iter().all(|r| r["state"] == "APPROVED"),
        "only approved/needs-work reviewers are shown: {reviews:?}"
    );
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
    let create_req = server
        .requests_matching("POST", "/repos/core/pull-requests")
        .into_iter()
        .find(|r| r.path == "/bb/rest/api/1.0/projects/PROJ/repos/core/pull-requests")
        .unwrap();
    let body = create_req.json();
    assert_eq!(body["fromRef"]["id"], "refs/heads/feat/new");
    assert_eq!(body["fromRef"]["repository"]["slug"], "core");
    assert_eq!(body["fromRef"]["repository"]["project"]["key"], "PROJ");
    assert_eq!(body["toRef"]["id"], "refs/heads/main");

    let comment = providers
        .invoke(
            "commentPullRequest",
            &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "body": "Hello DC" }),
        )
        .unwrap();
    assert_eq!(comment["id"], "601");
    assert_eq!(comment["body"], "Hello DC");
    assert_eq!(comment["author"], "Jane Doe");

    let approve = providers
        .invoke(
            "reviewPullRequest",
            &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "event": "approve" }),
        )
        .unwrap();
    assert_eq!(approve["state"], "APPROVED");
    let changes = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "event": "request-changes", "body": "Please fix it" })).unwrap();
    assert_eq!(changes["state"], "CHANGES_REQUESTED");
    assert!(
        server
            .requests_matching("POST", "/pull-requests/12/needs-work")
            .len()
            == 1
    );
    let rc_comment = server
        .requests_matching("POST", "/pull-requests/12/comments")
        .pop()
        .unwrap();
    assert_eq!(rc_comment.json()["text"], "Please fix it");
    let comment_review = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "event": "comment", "body": "A review comment" })).unwrap();
    assert_eq!(comment_review["state"], "COMMENTED");
    assert_eq!(comment_review["body"], "A review comment");

    let merged = providers
        .invoke(
            "mergePullRequest",
            &json!({ "id": id, "repoFullName": "PROJ/core", "number": 12, "method": "squash" }),
        )
        .unwrap();
    assert_eq!(merged["merged"], true);
    let merge_req = server
        .requests_matching("POST", "/pull-requests/12/merge")
        .pop()
        .unwrap();
    assert!(
        merge_req.path.contains("version=3"),
        "merge must send the PR version: {}",
        merge_req.path
    );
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
    let test = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(test["ok"], true, "azure test failed: {test}");
    assert_eq!(test["user"], "Azure User");
    let conn_req = server
        .requests_matching("GET", "/_apis/connectionData")
        .pop()
        .unwrap();
    assert_eq!(conn_req.header("authorization"), basic(":az-pat-123"));
    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    assert_eq!(listed[0]["connected"], true);
    assert_eq!(listed[0]["extra"]["userId"], "user-guid-1");

    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 1, "repos: {repos}");
    assert_eq!(repos[0]["fullName"], "Proj/web");
    assert_eq!(repos[0]["owner"], "Proj");
    assert_eq!(repos[0]["defaultBranch"], "main");
    assert_eq!(
        repos[0]["cloneUrl"],
        "https://dev.azure.com/org/Proj/_git/web"
    );
    assert_eq!(repos[0]["private"], true);

    let prs = providers
        .invoke(
            "listPullRequests",
            &json!({ "id": id, "repoFullName": "Proj/web", "state": "open", "search": "azure" }),
        )
        .unwrap();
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
    assert!(
        p0["url"]
            .as_str()
            .unwrap()
            .ends_with("/org/Proj/_git/web/pullrequest/3"),
        "url: {}",
        p0["url"]
    );
    assert_eq!(providers.invoke("listPullRequests", &json!({ "id": id, "repoFullName": "Proj/web", "state": "open", "search": "nomatch" })).unwrap().as_array().unwrap().len(), 0);
    let merged_prs = providers
        .invoke(
            "listPullRequests",
            &json!({ "id": id, "repoFullName": "Proj/web", "state": "merged" }),
        )
        .unwrap();
    assert_eq!(merged_prs[0]["state"], "merged");
    let active_req = server
        .requests_matching("GET", "/pullrequests")
        .into_iter()
        .find(|r| {
            r.path.contains("searchCriteria.status=active") && r.path.contains("/repositories/web/")
        })
        .unwrap();
    assert!(active_req.path.contains("api-version=7.0"));
    assert!(server
        .requests_matching("GET", "/pullrequests")
        .iter()
        .any(|r| r.path.contains("searchCriteria.status=completed")));
    // Organization-wide list
    let all = providers
        .invoke("listPullRequests", &json!({ "id": id, "state": "open" }))
        .unwrap();
    assert_eq!(all.as_array().unwrap().len(), 1, "all: {all}");
    assert_eq!(all[0]["repoFullName"], "Proj/web");

    let detail = providers
        .invoke(
            "getPullRequest",
            &json!({ "id": id, "repoFullName": "Proj/web", "number": 3 }),
        )
        .unwrap();
    let comments = detail["comments"].as_array().unwrap();
    assert_eq!(
        comments.len(),
        1,
        "system comments must be skipped: {comments:?}"
    );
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
    assert!(
        server
            .requests_matching("GET", "/iterations/2/changes")
            .len()
            == 1,
        "latest iteration changes are used"
    );

    let created = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "Proj/web", "title": "New Azure PR", "description": "d", "sourceBranch": "feat/new", "targetBranch": "main", "draft": false
    }})).unwrap();
    assert_eq!(created["number"], 9);
    assert_eq!(created["state"], "open");
    assert_eq!(created["repoFullName"], "Proj/web");
    assert_eq!(created["author"], "Azure User");
    let create_req = server
        .requests_matching("POST", "/repositories/web/pullrequests")
        .into_iter()
        .find(|r| r.path.contains("/org/Proj/"))
        .unwrap();
    let create_body = create_req.json();
    assert_eq!(create_body["sourceRefName"], "refs/heads/feat/new");
    assert_eq!(create_body["targetRefName"], "refs/heads/main");
    assert_eq!(create_body["title"], "New Azure PR");
    assert_eq!(create_body["isDraft"], false);

    let comment = providers
        .invoke(
            "commentPullRequest",
            &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "body": "Azure comment" }),
        )
        .unwrap();
    assert_eq!(comment["id"], "77");
    assert_eq!(comment["author"], "Azure User");
    assert_eq!(comment["body"], "Azure comment");
    let thread_req = server
        .requests_matching("POST", "/pullRequests/3/threads")
        .pop()
        .unwrap();
    let thread_body = thread_req.json();
    assert_eq!(thread_body["comments"][0]["content"], "Azure comment");
    assert_eq!(thread_body["comments"][0]["commentType"], 1);

    let approve = providers
        .invoke(
            "reviewPullRequest",
            &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "event": "approve" }),
        )
        .unwrap();
    assert_eq!(approve["state"], "APPROVED");
    assert_eq!(approve["author"], "Azure User");
    let vote_req = server
        .requests_matching("PUT", "/reviewers/user-guid-1")
        .pop()
        .unwrap();
    assert_eq!(vote_req.json()["vote"], 10);
    // The user id came from the stored integration extras (no second connectionData call needed).
    assert_eq!(
        server
            .requests_matching("GET", "/_apis/connectionData")
            .len(),
        1
    );
    let changes = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "event": "request-changes", "body": "Needs work" })).unwrap();
    assert_eq!(changes["state"], "CHANGES_REQUESTED");
    let last_vote = server
        .requests_matching("PUT", "/reviewers/user-guid-1")
        .pop()
        .unwrap();
    assert_eq!(last_vote.json()["vote"], -5);
    let rc_thread = server
        .requests_matching("POST", "/pullRequests/3/threads")
        .pop()
        .unwrap();
    assert!(rc_thread.json()["comments"][0]["content"]
        .as_str()
        .unwrap()
        .contains("Needs work"));
    let comment_review = providers.invoke("reviewPullRequest", &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "event": "comment", "body": "Review note" })).unwrap();
    assert_eq!(comment_review["state"], "COMMENTED");
    assert_eq!(comment_review["body"], "Review note");

    let merged = providers
        .invoke(
            "mergePullRequest",
            &json!({ "id": id, "repoFullName": "Proj/web", "number": 3, "method": "squash" }),
        )
        .unwrap();
    assert_eq!(merged["merged"], true, "merged: {merged}");
    let patch_req = server
        .requests_matching("PATCH", "/repositories/web/pullrequests/3")
        .pop()
        .unwrap();
    let patch_body = patch_req.json();
    assert_eq!(patch_body["status"], "completed");
    assert_eq!(patch_body["lastMergeSourceCommit"]["commitId"], "azsrc");
    assert_eq!(patch_body["completionOptions"]["mergeStrategy"], "squash");
    assert_eq!(patch_body["completionOptions"]["deleteSourceBranch"], true);
    assert_eq!(patch_body["completionOptions"]["bypassPolicy"], false);

    // Work items (issues)
    let no_project = providers.invoke("listIssues", &json!({ "id": id }));
    assert!(no_project.is_err());
    let issues = providers
        .invoke(
            "listIssues",
            &json!({ "id": id, "project": "Proj", "search": "login" }),
        )
        .unwrap();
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
    assert!(
        i0["url"]
            .as_str()
            .unwrap()
            .ends_with("/org/Proj/_workitems/edit/42"),
        "url: {}",
        i0["url"]
    );
    let wiql_req = server
        .requests_matching("POST", "/_apis/wit/wiql")
        .pop()
        .unwrap();
    let wiql = wiql_req.json()["query"].as_str().unwrap().to_string();
    assert!(wiql.contains("[System.TeamProject] = 'Proj'"));
    assert!(wiql.contains("[System.Title] CONTAINS 'login'"));
    assert_eq!(
        providers
            .invoke(
                "listIssues",
                &json!({ "id": id, "project": "Proj", "search": "zzz" })
            )
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        0
    );

    let created_issue = providers.invoke("createIssue", &json!({ "id": id, "input": {
        "repoFullName": "Proj", "title": "New work item", "description": "Details", "labels": ["feature", "p1"]
    }})).unwrap();
    assert_eq!(created_issue["key"], "#55");
    assert_eq!(created_issue["title"], "New work item");
    assert_eq!(created_issue["status"], "New");
    assert_eq!(created_issue["state"], "open");
    assert_eq!(created_issue["labels"], json!(["feature", "p1"]));
    assert_eq!(created_issue["project"], "Proj");
    let create_issue_req = server
        .requests_matching("POST", "/workitems/$Task")
        .pop()
        .unwrap();
    assert!(
        create_issue_req
            .header("content-type")
            .contains("json-patch+json"),
        "content-type: {}",
        create_issue_req.header("content-type")
    );
    let ops = create_issue_req.json();
    assert_eq!(ops[0]["path"], "/fields/System.Title");
    assert_eq!(ops[0]["value"], "New work item");
    assert_eq!(ops[1]["path"], "/fields/System.Description");
    assert_eq!(ops[2]["path"], "/fields/System.Tags");
    assert_eq!(ops[2]["value"], "feature; p1");
    assert!(
        create_issue_req
            .path
            .contains("/org/Proj/_apis/wit/workitems/"),
        "create is project scoped: {}",
        create_issue_req.path
    );

    let updated = providers
        .invoke(
            "updateIssueStatus",
            &json!({ "id": id, "issueKey": "#42", "status": "Closed", "project": "Proj" }),
        )
        .unwrap();
    assert_eq!(updated["status"], "Closed");
    assert_eq!(updated["state"], "closed");
    let upd_req = server
        .requests_matching("PATCH", "/_apis/wit/workitems/42")
        .pop()
        .unwrap();
    assert!(upd_req.header("content-type").contains("json-patch+json"));
    assert_eq!(upd_req.json()[0]["path"], "/fields/System.State");
    assert_eq!(upd_req.json()[0]["value"], "Closed");
    let bad_key = providers.invoke(
        "updateIssueStatus",
        &json!({ "id": id, "issueKey": "not-a-number", "status": "Closed", "project": "Proj" }),
    );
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
        let host = req
            .headers
            .iter()
            .find(|(k, _)| k == "host")
            .map(|(_, v)| v.clone())
            .unwrap_or_default();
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
    let tested = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(tested["ok"], true, "test: {tested}");

    let opts = providers
        .invoke(
            "getPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    let logins: Vec<&str> = opts["users"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|u| u["login"].as_str())
        .collect();
    assert_eq!(logins, vec!["alice", "bob"], "users: {}", opts["users"]);
    assert_eq!(opts["labels"].as_array().unwrap().len(), 2);
    assert_eq!(opts["labels"][0]["name"], "bug");
    assert_eq!(opts["milestones"][0]["number"], 2);
    assert_eq!(opts["milestones"][0]["title"], "v1.0");
    assert_eq!(
        opts["issues"].as_array().unwrap().len(),
        1,
        "issues: {}",
        opts["issues"]
    );
    assert_eq!(opts["issues"][0]["number"], 5);
    let projects = opts["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 2, "projects: {}", opts["projects"]);
    assert_eq!(projects[0]["id"], "PVT_1");
    assert_eq!(projects[0]["kind"], "v2");
    assert_eq!(projects[1]["id"], "123");
    assert_eq!(projects[1]["kind"], "classic");
    assert_eq!(projects[1]["columnId"], "11");

    let created = providers
        .invoke(
            "createPullRequest",
            &json!({ "id": id, "input": {
                "repoFullName": "acme/app", "title": "New feature", "description": "Body text",
                "sourceBranch": "feature/x", "targetBranch": "main", "draft": false,
                "reviewers": ["bob"], "assignees": ["alice"], "labels": ["bug"], "milestone": 2,
                "projects": [
                    { "id": "PVT_1", "kind": "v2" },
                    { "id": "123", "kind": "classic", "columnId": "11" }
                ],
                "linkedIssue": 5
            }}),
        )
        .unwrap();
    assert_eq!(created["number"], 8);
    assert_eq!(created["repoFullName"], "acme/app");

    let create_req = server
        .requests_matching("POST", "/api/repos/acme/app/pulls")
        .into_iter()
        .find(|r| r.path.ends_with("/pulls"))
        .unwrap();
    let create_body = create_req.json();
    assert_eq!(create_body["title"], "New feature");
    assert_eq!(create_body["body"], "Body text\n\nCloses #5");
    let review_req = server
        .requests_matching("POST", "/pulls/8/requested_reviewers")
        .pop()
        .unwrap();
    assert_eq!(review_req.json()["reviewers"], json!(["bob"]));
    let assignee_req = server
        .requests_matching("POST", "/issues/8/assignees")
        .pop()
        .unwrap();
    assert_eq!(assignee_req.json()["assignees"], json!(["alice"]));
    let label_req = server
        .requests_matching("POST", "/issues/8/labels")
        .pop()
        .unwrap();
    assert_eq!(label_req.json()["labels"], json!(["bug"]));
    let milestone_req = server
        .requests_matching("PATCH", "/issues/8")
        .pop()
        .unwrap();
    assert_eq!(milestone_req.json()["milestone"], 2);
    let graphql_reqs = server.requests_matching("POST", "/api/graphql");
    let mutation = graphql_reqs
        .iter()
        .find(|r| {
            r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("addProjectV2ItemById")
        })
        .unwrap();
    assert_eq!(
        mutation.json()["variables"],
        json!({ "project": "PVT_1", "content": "PR_kwDO" })
    );
    let card_req = server
        .requests_matching("POST", "/projects/columns/11/cards")
        .pop()
        .unwrap();
    assert_eq!(card_req.json()["content_id"], 9001);
    assert_eq!(card_req.json()["content_type"], "PullRequest");

    let err = providers
        .invoke(
            "createPullRequest",
            &json!({ "id": id, "input": {
                "repoFullName": "acme/app", "title": "Invalid PR", "description": "",
                "sourceBranch": "not-pushed", "targetBranch": "main"
            }}),
        )
        .unwrap_err();
    assert!(
        err.contains("head branch was not found in the repository"),
        "err: {err}"
    );
    assert!(
        err.contains("source branch \"not-pushed\" is pushed"),
        "err: {err}"
    );
}

// =====================================================================================
// GitHub pull request listing: pagination, sorting, filters, qualifiers and metadata
// =====================================================================================
#[test]
fn github_pr_listing_pagination_filters_metadata_and_global_state() {
    let list_pr = json!({
        "number": 1, "title": "Feature one", "body": "First", "state": "closed", "draft": false,
        "user": { "login": "alice" },
        "head": { "ref": "feat/one", "sha": "src1" }, "base": { "ref": "main", "sha": "dst1" },
        "html_url": "https://github.com/acme/app/pull/1",
        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z",
        "merged_at": "2026-01-02T00:00:00Z", "merged": true,
        "auto_merge": { "merge_method": "squash" },
        "labels": [{ "name": "bug" }], "assignees": [{ "login": "bob" }],
        "requested_reviewers": [{ "login": "carol" }],
        "milestone": { "title": "v1" }
    });
    let search_item = json!({
        "number": 9, "title": "Draft bugfix", "body": "Search body", "state": "closed", "draft": true,
        "html_url": "https://github.com/acme/app/pull/9",
        "created_at": "2026-01-05T00:00:00Z", "updated_at": "2026-01-06T00:00:00Z",
        "closed_at": "2026-01-07T00:00:00Z",
        "user": { "login": "alice" }, "comments": 5, "reactions": { "total_count": 7 },
        "labels": [{ "name": "bug" }], "assignees": [{ "login": "bob" }]
    });
    let detail_pr = json!({
        "number": 9, "title": "Draft bugfix", "body": "Search body", "state": "closed", "draft": true,
        "user": { "login": "alice" },
        "head": { "ref": "feat/fix", "sha": "src9" }, "base": { "ref": "main", "sha": "dst9" },
        "html_url": "https://github.com/acme/app/pull/9",
        "created_at": "2026-01-05T00:00:00Z", "updated_at": "2026-01-06T00:00:00Z",
        "merged_at": "2026-01-07T00:00:00Z", "merged": true,
        "auto_merge": { "merge_method": "merge" }, "in_merge_queue": true,
        "reviewDecision": "APPROVED",
        "labels": [{ "name": "bug" }], "assignees": [{ "login": "bob" }],
        "requested_reviewers": [{ "login": "carol" }], "milestone": { "title": "v1" }
    });
    let list_pr_clone = list_pr.clone();
    let search_item_clone = search_item.clone();
    let detail_pr_clone = detail_pr.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let host = req
            .headers
            .iter()
            .find(|(k, _)| k == "host")
            .map(|(_, v)| v.clone())
            .unwrap_or_default();
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester", "id": 1 }).to_string()),
            ("GET", "/api/repos/acme/app/pulls") => (200, json!([list_pr_clone, list_pr_clone]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/9") => (200, detail_pr_clone.to_string()),
            ("GET", "/api/search/issues") => (200, json!({
                "total_count": 3,
                "items": [{
                    "number": 9, "title": search_item_clone["title"], "body": search_item_clone["body"],
                    "state": search_item_clone["state"], "draft": search_item_clone["draft"],
                    "html_url": search_item_clone["html_url"], "created_at": search_item_clone["created_at"],
                    "updated_at": search_item_clone["updated_at"], "closed_at": search_item_clone["closed_at"],
                    "user": search_item_clone["user"], "comments": search_item_clone["comments"],
                    "reactions": search_item_clone["reactions"], "labels": search_item_clone["labels"],
                    "assignees": search_item_clone["assignees"],
                    "repository_url": format!("http://{host}/api/repos/acme/app")
                }]
            }).to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-pr-list");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let tested = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(tested["ok"], true, "test: {tested}");

    // Repo-scoped REST list: pagination, sorting, direction and state are forwarded, and rows include state metadata.
    let page = providers
        .invoke(
            "listPullRequestsPage",
            &json!({
                "id": id, "repoFullName": "acme/app", "state": "closed", "page": 2, "perPage": 2,
                "sort": "created", "direction": "asc"
            }),
        )
        .unwrap();
    assert_eq!(page["page"], 2);
    assert_eq!(page["perPage"], 2);
    assert_eq!(page["hasMore"], true);
    assert_eq!(page["items"].as_array().unwrap().len(), 2, "page: {page}");
    let rest_req = server
        .requests_matching("GET", "/api/repos/acme/app/pulls")
        .into_iter()
        .find(|r| !r.path.contains("/pulls/"))
        .unwrap();
    assert!(
        rest_req.path.contains("state=closed"),
        "path: {}",
        rest_req.path
    );
    assert!(
        rest_req.path.contains("per_page=2"),
        "path: {}",
        rest_req.path
    );
    assert!(rest_req.path.contains("page=2"), "path: {}", rest_req.path);
    assert!(
        rest_req.path.contains("sort=created"),
        "path: {}",
        rest_req.path
    );
    assert!(
        rest_req.path.contains("direction=asc"),
        "path: {}",
        rest_req.path
    );
    let first = &page["items"][0];
    assert_eq!(first["draft"], false);
    assert_eq!(first["autoMerge"], true);
    assert_eq!(first["inMergeQueue"], false);
    assert_eq!(first["reviewRequested"], true);
    assert_eq!(first["milestone"], "v1");
    assert_eq!(first["baseBranch"], "main");
    assert_eq!(first["headBranch"], "feat/one");
    assert_eq!(first["labels"], json!(["bug"]));
    assert_eq!(first["assignees"], json!(["bob"]));
    assert_eq!(first["requestedReviewers"], json!(["carol"]));

    // Repo-scoped search with filters + full GitHub qualifiers uses /search/issues and enriches from /pulls/{n}.
    let search_args = json!({
        "id": id, "repoFullName": "acme/app", "state": "closed",
        "search": "is:draft label:\"bug\" review:approved status:success project:core",
        "page": 1, "perPage": 2, "sort": "comments",
        "filters": {
            "author": "alice", "assignee": "bob", "reviewer": "carol", "label": "bug",
            "milestone": "v1", "baseBranch": "main", "headBranch": "feat", "draft": true,
            "reviewStatus": "approved", "reviewRequested": true
        }
    });
    let found = providers
        .invoke("listPullRequestsPage", &search_args)
        .unwrap();
    assert_eq!(found["hasMore"], true);
    let found_item = &found["items"][0];
    assert_eq!(found_item["number"], 9);
    assert_eq!(found_item["draft"], true);
    assert_eq!(found_item["autoMerge"], true);
    assert_eq!(found_item["inMergeQueue"], true);
    assert_eq!(found_item["reviewStatus"], "APPROVED");
    assert_eq!(found_item["commentsCount"], 5);
    assert_eq!(found_item["reactionsCount"], 7);
    assert_eq!(found_item["milestone"], "v1");
    let search_req = server
        .requests_matching("GET", "/api/search/issues")
        .pop()
        .unwrap();
    let encoded = &search_req.path;
    for needle in [
        "is%3Aclosed",
        "repo%3Aacme%2Fapp",
        "author%3Aalice",
        "assignee%3Abob",
        "reviewed-by%3Acarol",
        "label%3Abug",
        "milestone%3Av1",
        "base%3Amain",
        "head%3Afeat",
        "is%3Adraft",
        "review%3Aapproved",
        "status%3Asuccess",
        "project%3Acore",
        "sort=comments",
        "order=desc",
        "page=1",
        "per_page=2",
    ] {
        assert!(
            encoded.contains(needle),
            "missing {needle} in {}",
            search_req.path
        );
    }

    // Cross-repository search respects Closed / All state filters instead of being fixed to open.
    let closed = providers
        .invoke("listPullRequests", &json!({ "id": id, "state": "closed" }))
        .unwrap();
    assert_eq!(closed.as_array().unwrap().len(), 1);
    let closed_req = server
        .requests_matching("GET", "/api/search/issues")
        .pop()
        .unwrap();
    assert!(
        closed_req.path.contains("is%3Aclosed"),
        "closed query: {}",
        closed_req.path
    );
    assert!(
        !closed_req.path.contains("is%3Aopen"),
        "closed query must not force open: {}",
        closed_req.path
    );
    assert!(
        closed_req.path.contains("involves%3A%40me"),
        "closed query should keep involves:@me: {}",
        closed_req.path
    );

    let all = providers
        .invoke("listPullRequests", &json!({ "id": id, "state": "all" }))
        .unwrap();
    assert_eq!(all.as_array().unwrap().len(), 1);
    let all_req = server
        .requests_matching("GET", "/api/search/issues")
        .pop()
        .unwrap();
    assert!(
        !all_req.path.contains("is%3Aopen"),
        "all query must not force open: {}",
        all_req.path
    );
    assert!(
        !all_req.path.contains("is%3Aclosed"),
        "all query must not force closed: {}",
        all_req.path
    );

    // A ready-for-review filter maps to -is:draft and a specific review-requested user is preserved.
    let _ = providers
        .invoke(
            "listPullRequests",
            &json!({
                "id": id, "repoFullName": "acme/app", "state": "open",
                "filters": { "draft": false, "reviewRequested": "dave" }
            }),
        )
        .unwrap();
    let ready_req = server
        .requests_matching("GET", "/api/search/issues")
        .pop()
        .unwrap();
    assert!(
        ready_req.path.contains("-is%3Adraft"),
        "ready query: {}",
        ready_req.path
    );
    assert!(
        ready_req.path.contains("review-requested%3Adave"),
        "ready query: {}",
        ready_req.path
    );
}

// =====================================================================================
// GitHub pull request creation: teams, CODEOWNERS, inline labels/milestones, projects, forks, templates, maintainer edits, linked issues
// =====================================================================================
#[test]
fn github_pr_creation_feature_gaps_with_mock_server() {
    let codeowners_b64 =
        base64::engine::general_purpose::STANDARD.encode("* @alice @acme/core\n/docs/ @bob\n");
    let template_b64 =
        base64::engine::general_purpose::STANDARD.encode("## Summary\n\n## Testing\n");
    let dir_template_b64 = base64::engine::general_purpose::STANDARD.encode("Release checklist\n");
    let codeowners_b64_c = codeowners_b64.clone();
    let template_b64_c = template_b64.clone();
    let dir_template_b64_c = dir_template_b64.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let host = req
            .headers
            .iter()
            .find(|(k, _)| k == "host")
            .map(|(_, v)| v.clone())
            .unwrap_or_default();
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester", "id": 1 }).to_string()),
            ("GET", "/api/repos/acme/app/assignees") => (200, json!([{ "login": "alice", "avatar_url": "https://avatar/alice" }]).to_string()),
            ("GET", "/api/repos/acme/app/collaborators") => (200, json!([{ "login": "alice" }, { "login": "bob" }]).to_string()),
            ("GET", "/api/repos/acme/app/teams") => (200, json!([{ "id": 9, "slug": "core", "name": "Core Team", "description": "Core reviewers", "organization": { "login": "acme" } }]).to_string()),
            ("GET", "/api/orgs/acme/teams") => (200, json!([{ "id": 9, "slug": "core", "name": "Core Team", "organization": { "login": "acme" } }]).to_string()),
            ("GET", "/api/repos/acme/app/labels") => (200, json!([{ "name": "bug", "color": "ff0000", "description": "Bug" }]).to_string()),
            ("GET", "/api/repos/acme/app/milestones") => (200, json!([{ "number": 2, "title": "v1.0", "state": "open" }]).to_string()),
            ("GET", "/api/repos/acme/app/issues") => (200, json!([{ "number": 5, "title": "Fix bug", "html_url": "https://github.com/acme/app/issues/5" }]).to_string()),
            ("GET", "/api/repos/acme/app/contents/.github/CODEOWNERS") => (200, json!({ "content": codeowners_b64_c }).to_string()),
            ("GET", "/api/repos/acme/app/contents/.github/pull_request_template.md") => (200, json!({ "content": template_b64_c }).to_string()),
            ("GET", "/api/repos/acme/app/contents/.github/PULL_REQUEST_TEMPLATE") => (200, json!([
                { "type": "file", "name": "release.md", "path": ".github/PULL_REQUEST_TEMPLATE/release.md", "content": dir_template_b64_c }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/projects") => (200, json!([{
                "id": 123, "name": "Classic Board", "number": 4,
                "columns_url": format!("http://{host}/api/projects/123/columns")
            }]).to_string()),
            ("GET", "/api/projects/123/columns") => (200, json!([
                { "id": 11, "name": "Todo" }, { "id": 12, "name": "In progress" }
            ]).to_string()),
            ("POST", "/api/graphql") => {
                let body = req.json();
                let query = body["query"].as_str().unwrap_or("");
                if query.contains("addProjectV2ItemById") {
                    (200, json!({ "data": { "addProjectV2ItemById": { "item": { "id": "PVTI_1" } } } }).to_string())
                } else if query.contains("updateProjectV2ItemFieldValue") {
                    (200, json!({ "data": { "updateProjectV2ItemFieldValue": { "projectV2Item": { "id": "PVTI_1" } } } }).to_string())
                } else {
                    (200, json!({ "data": { "repository": { "projectsV2": { "nodes": [{
                        "id": "PVT_1", "title": "Roadmap", "number": 3, "closed": false,
                        "fields": { "nodes": [
                            { "id": "FIELD_STATUS", "name": "Status", "dataType": "SINGLE_SELECT", "options": [{ "id": "OPT_TODO", "name": "Todo" }, { "id": "OPT_DONE", "name": "Done" }] },
                            { "id": "FIELD_ITER", "name": "Iteration", "dataType": "ITERATION", "configuration": { "iterations": [{ "id": "ITER_1", "title": "Sprint 1", "startDate": "2026-01-01" }] } },
                            { "id": "FIELD_PRIO", "name": "Priority", "dataType": "TEXT" }
                        ] }
                    }] } } } }).to_string())
                }
            },
            ("POST", "/api/repos/acme/app/labels") => {
                let body = req.json();
                (200, json!({ "name": body["name"], "color": body["color"], "description": body.get("description").cloned().unwrap_or(Value::Null) }).to_string())
            }
            ("POST", "/api/repos/acme/app/milestones") => {
                let body = req.json();
                (201, json!({ "number": 7, "title": body["title"], "state": "open", "description": body.get("description").cloned().unwrap_or(Value::Null), "due_on": body.get("due_on").cloned().unwrap_or(Value::Null) }).to_string())
            }
            ("PATCH", "/api/repos/acme/app/milestones/7") => {
                let body = req.json();
                (200, json!({ "number": 7, "title": body["title"], "state": body.get("state").cloned().unwrap_or(json!("open")), "description": body.get("description").cloned().unwrap_or(Value::Null) }).to_string())
            }
            ("GET", "/api/search/issues") => (200, json!({
                "items": [{
                    "number": 12, "title": "Cross repo issue", "state": "open", "html_url": "https://github.com/other/repo/issues/12",
                    "repository_url": format!("http://{host}/api/repos/other/repo")
                }]
            }).to_string()),
            ("POST", "/api/repos/acme/app/pulls") => (200, json!({
                "id": 801, "node_id": "PR_NODE_8", "number": 8, "title": "Fork feature", "body": req.json()["body"],
                "state": "open", "draft": true, "user": { "login": "tester" },
                "head": { "ref": "feature/fork", "sha": "src8" }, "base": { "ref": "main", "sha": "dst8" },
                "html_url": "https://github.com/acme/app/pull/8",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
                "labels": [], "assignees": [], "requested_reviewers": []
            }).to_string()),
            ("POST", "/api/repos/acme/app/pulls/8/requested_reviewers") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/8/assignees") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/8/labels") => (200, "[]".to_string()),
            ("PATCH", "/api/repos/acme/app/issues/8") => (200, "{}".to_string()),
            ("POST", "/api/projects/columns/12/cards") => (201, "{}".to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-pr-create-gaps");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // Options include teams, CODEOWNERS suggestions, PR templates and Projects v2 fields.
    let opts = providers
        .invoke(
            "getPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    let teams = opts["teams"].as_array().unwrap();
    assert!(
        teams
            .iter()
            .any(|t| t["slug"] == "core" && t["name"] == "Core Team"),
        "teams: {teams:?}"
    );
    let suggestions = opts["suggestedReviewers"].as_array().unwrap();
    assert!(
        suggestions.iter().any(|s| s["login"] == "alice"),
        "suggestions: {suggestions:?}"
    );
    assert!(
        suggestions
            .iter()
            .any(|s| s["team"] == "core" && s["teamOwner"] == "acme"),
        "suggestions: {suggestions:?}"
    );
    let templates = opts["templates"].as_array().unwrap();
    assert!(
        templates
            .iter()
            .any(|t| t["path"] == ".github/pull_request_template.md"
                && t["body"].as_str().unwrap().contains("## Summary")),
        "templates: {templates:?}"
    );
    assert!(
        templates
            .iter()
            .any(|t| t["name"] == "release"
                && t["body"].as_str().unwrap().contains("Release checklist")),
        "templates: {templates:?}"
    );
    let v2 = &opts["projects"][0];
    assert_eq!(v2["id"], "PVT_1");
    let fields = v2["fields"].as_array().unwrap();
    assert!(
        fields
            .iter()
            .any(|f| f["id"] == "FIELD_STATUS" && f["options"][1]["name"] == "Done"),
        "fields: {fields:?}"
    );
    assert!(
        fields
            .iter()
            .any(|f| f["id"] == "FIELD_ITER" && f["iterations"][0]["id"] == "ITER_1"),
        "fields: {fields:?}"
    );

    // Inline label creation.
    let label = providers.invoke("createLabel", &json!({
        "id": id, "repoFullName": "acme/app", "name": "new-label", "color": "#123456", "description": "Created inline"
    })).unwrap();
    assert_eq!(label["name"], "new-label");
    assert_eq!(label["color"], "123456");
    let label_req = server
        .requests_matching("POST", "/api/repos/acme/app/labels")
        .into_iter()
        .find(|r| r.path.ends_with("/labels"))
        .unwrap();
    assert_eq!(label_req.json()["name"], "new-label");
    assert_eq!(label_req.json()["color"], "123456");
    assert_eq!(label_req.json()["description"], "Created inline");

    // Inline milestone create + edit.
    let created_ms = providers.invoke("saveMilestone", &json!({
        "id": id, "repoFullName": "acme/app", "title": "v2.0", "description": "Next release", "dueOn": "2026-06-01"
    })).unwrap();
    assert_eq!(created_ms["number"], 7);
    assert_eq!(created_ms["title"], "v2.0");
    let ms_req = server
        .requests_matching("POST", "/api/repos/acme/app/milestones")
        .into_iter()
        .find(|r| r.path.ends_with("/milestones"))
        .unwrap();
    assert_eq!(ms_req.json()["title"], "v2.0");
    assert_eq!(ms_req.json()["due_on"], "2026-06-01");
    let updated_ms = providers.invoke("saveMilestone", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "title": "v2.0 revised", "state": "closed"
    })).unwrap();
    assert_eq!(updated_ms["title"], "v2.0 revised");
    assert_eq!(updated_ms["state"], "closed");
    let patch_ms = server
        .requests_matching("PATCH", "/api/repos/acme/app/milestones/7")
        .pop()
        .unwrap();
    assert_eq!(patch_ms.json()["state"], "closed");

    // Cross-repository issue picker search.
    let found_issues = providers
        .invoke(
            "searchPullRequestIssues",
            &json!({
                "id": id, "repoFullName": "acme/app", "query": "Cross repo"
            }),
        )
        .unwrap();
    assert_eq!(found_issues[0]["number"], 12);
    assert_eq!(found_issues[0]["repoFullName"], "other/repo");

    // Full PR creation with fork head, team review, maintainer edits off, multiple cross-repo linked issues, template description,
    // classic project column choice and Projects v2 field values.
    let created = providers.invoke("createPullRequest", &json!({
        "id": id,
        "input": {
            "repoFullName": "acme/app", "title": "Fork feature", "description": "## Summary\n\nTested",
            "sourceBranch": "feature/fork", "targetBranch": "main", "draft": true,
            "headRepo": "forkowner/app", "maintainerCanModify": false,
            "reviewers": ["bob"], "teamReviewers": ["core"],
            "assignees": ["alice"], "labels": ["bug"], "milestone": 7,
            "linkedIssues": ["#5", { "repoFullName": "other/repo", "number": 12 }],
            "projects": [
                {
                    "id": "PVT_1", "kind": "v2",
                    "fieldValues": [
                        { "fieldId": "FIELD_STATUS", "optionId": "OPT_DONE" },
                        { "fieldId": "FIELD_ITER", "iterationId": "ITER_1" }
                    ]
                },
                { "id": "123", "kind": "classic", "columnId": "12" }
            ]
        }
    })).unwrap();
    assert_eq!(created["number"], 8);
    let create_req = server
        .requests_matching("POST", "/api/repos/acme/app/pulls")
        .into_iter()
        .find(|r| r.path.ends_with("/pulls"))
        .unwrap();
    let create_body = create_req.json();
    assert_eq!(create_body["head"], "forkowner:feature/fork");
    assert_eq!(create_body["head_repo"], "forkowner/app");
    assert_eq!(create_body["maintainer_can_modify"], false);
    assert_eq!(create_body["draft"], true);
    let body_text = create_body["body"].as_str().unwrap();
    assert!(body_text.contains("Closes #5"), "body: {body_text}");
    assert!(
        body_text.contains("Closes other/repo#12"),
        "body: {body_text}"
    );
    assert_eq!(
        body_text.matches("Closes #5").count(),
        1,
        "same issue should only be linked once: {body_text}"
    );

    let review_req = server
        .requests_matching("POST", "/pulls/8/requested_reviewers")
        .pop()
        .unwrap();
    assert_eq!(review_req.json()["reviewers"], json!(["bob"]));
    assert_eq!(review_req.json()["team_reviewers"], json!(["core"]));

    let graphql_reqs = server.requests_matching("POST", "/api/graphql");
    let field_mutations: Vec<Req> = graphql_reqs
        .iter()
        .filter(|r| {
            r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("updateProjectV2ItemFieldValue")
        })
        .cloned()
        .collect();
    assert_eq!(
        field_mutations.len(),
        2,
        "expected one mutation per field value"
    );
    assert!(field_mutations
        .iter()
        .any(|r| r.json()["variables"]["value"] == json!({ "singleSelectOptionId": "OPT_DONE" })));
    assert!(field_mutations
        .iter()
        .any(|r| r.json()["variables"]["value"] == json!({ "iterationId": "ITER_1" })));
    let card_req = server
        .requests_matching("POST", "/api/projects/columns/12/cards")
        .pop()
        .unwrap();
    assert_eq!(card_req.json()["content_id"], 801);
    assert_eq!(card_req.json()["content_type"], "PullRequest");
}

// =====================================================================================
// GitHub PR detail, diff, review threads, timeline, checks, linked issues and mutations
// =====================================================================================
#[test]
fn github_pr_detail_review_and_mutations_with_mock_server() {
    let file_content = "const a = 1;\nconst b = 2;\nconst c = 3;\n";
    let file_content_b64 = base64::engine::general_purpose::STANDARD.encode(file_content);
    let suggestion_body = "Please use a constant:\n\n```suggestion\nconst fixed = 2;\n```";
    let file_content_b64_c = file_content_b64.clone();
    let suggestion_body_c = suggestion_body.to_string();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let host = req
            .headers
            .iter()
            .find(|(k, _)| k == "host")
            .map(|(_, v)| v.clone())
            .unwrap_or_default();
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester", "id": 1 }).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8") => (200, json!({
                "id": 801, "node_id": "PR_NODE_8", "number": 8, "title": "Test PR", "body": "Fixes #5\nCloses other/repo#12",
                "state": "open", "draft": false, "user": { "login": "alice" },
                "head": { "ref": "feature/x", "sha": "headsha", "repo": { "full_name": "acme/app" } },
                "base": { "ref": "main", "sha": "basesha" },
                "html_url": "https://github.com/acme/app/pull/8",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z",
                "mergeable": false, "mergeable_state": "blocked", "maintainer_can_modify": true,
                "requested_reviewers": [{ "login": "bob" }], "requested_teams": [{ "slug": "core" }],
                "labels": [{ "name": "bug" }], "assignees": [{ "login": "alice" }], "milestone": { "title": "v1" }
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues/8/comments") => (200, json!([{
                "id": 300, "node_id": "IC_300", "user": { "login": "carol" }, "body": "Conversation comment",
                "created_at": "2026-01-02T01:00:00Z", "updated_at": "2026-01-02T01:00:00Z",
                "html_url": "https://github.com/acme/app/pull/8#issuecomment-300",
                "reactions": { "+1": 3, "heart": 1 }
            }]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/reviews") => (200, json!([{
                "id": 701, "node_id": "PRR_1", "user": { "login": "bob" }, "state": "APPROVED",
                "body": "Looks good", "submitted_at": "2026-01-02T02:00:00Z", "commit_id": "headsha",
                "html_url": "https://github.com/acme/app/pull/8#pullrequestreview-701",
                "reactions": { "rocket": 2 }
            }]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/commits") => (200, json!([{
                "sha": "headsha", "commit": { "message": "Test PR commit", "author": { "name": "alice" } }
            }]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/files") => (200, json!([{
                "filename": "src/app.ts", "status": "modified", "additions": 2, "deletions": 1,
                "patch": "@@ -1,2 +1,2 @@\n-const a = 0;\n+const a = 1;\n+const b = 2;\n const c = 3;",
                "blob_url": format!("http://{host}/blob/src/app.ts"), "raw_url": "http://raw/app.ts", "contents_url": "http://contents/app.ts"
            }]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/comments") => (200, json!([
                {
                    "id": 501, "node_id": "PRRC_501", "pull_request_review_id": 701, "user": { "login": "bob" },
                    "body": suggestion_body_c, "path": "src/app.ts", "line": 2, "original_line": 2, "start_line": 1,
                    "side": "RIGHT", "diff_hunk": "@@ -1,2 +1,2 @@", "commit_id": "headsha",
                    "created_at": "2026-01-02T03:00:00Z", "updated_at": "2026-01-02T03:00:00Z",
                    "html_url": "https://github.com/acme/app/pull/8#discussion_r501", "in_reply_to_id": null,
                    "reactions": { "eyes": 1 }
                },
                {
                    "id": 502, "node_id": "PRRC_502", "pull_request_review_id": 701, "user": { "login": "alice" },
                    "body": "Reply", "path": "src/app.ts", "line": 2, "original_line": 2, "start_line": null,
                    "side": "RIGHT", "diff_hunk": "@@ -1,2 +1,2 @@", "commit_id": "headsha",
                    "created_at": "2026-01-02T04:00:00Z", "updated_at": "2026-01-02T04:00:00Z",
                    "html_url": "https://github.com/acme/app/pull/8#discussion_r502", "in_reply_to_id": 501,
                    "reactions": {}
                }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/comments/501") => (200, json!({
                "id": 501, "node_id": "PRRC_501", "pull_request_review_id": 701, "user": { "login": "bob" },
                "body": suggestion_body_c, "path": "src/app.ts", "line": 2, "original_line": 2, "start_line": 1,
                "side": "RIGHT", "diff_hunk": "@@ -1,2 +1,2 @@", "commit_id": "headsha",
                "created_at": "2026-01-02T03:00:00Z", "updated_at": "2026-01-02T03:00:00Z"
            }).to_string()),
            ("PATCH", "/api/repos/acme/app/pulls/comments/501") => {
                let body = req.json();
                (200, json!({
                    "id": 501, "node_id": "PRRC_501", "user": { "login": "bob" }, "body": body["body"],
                    "path": "src/app.ts", "line": 2, "side": "RIGHT", "created_at": "2026-01-02T03:00:00Z"
                }).to_string())
            }
            ("DELETE", "/api/repos/acme/app/pulls/comments/501") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/pulls/8/comments") => (200, json!({
                "id": 503, "node_id": "PRRC_503", "pull_request_review_id": 701, "user": { "login": "tester" },
                "body": "New inline comment", "path": "src/app.ts", "line": 2, "start_line": 1,
                "side": "RIGHT", "diff_hunk": "@@ -1,2 +1,2 @@", "commit_id": "headsha",
                "created_at": "2026-01-03T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues/8/timeline") => (200, json!([
                { "id": 1, "event": "committed", "sha": "headsha", "message": "Test PR commit", "author": { "name": "alice" }, "created_at": "2026-01-01T01:00:00Z" },
                { "id": 2, "event": "head_ref_force_pushed", "commit_id": "headsha", "ref": "feature/x", "before": "1111111111", "after": "2222222222", "actor": { "login": "alice" }, "created_at": "2026-01-01T02:00:00Z" },
                { "id": 3, "event": "labeled", "label": { "name": "bug", "color": "ff0000" }, "actor": { "login": "alice" }, "created_at": "2026-01-01T03:00:00Z" },
                { "id": 4, "event": "review_requested", "requested_reviewer": { "login": "bob" }, "actor": { "login": "alice" }, "created_at": "2026-01-01T04:00:00Z" },
                { "id": 5, "event": "cross-referenced", "source": { "issue": { "number": 12, "title": "Cross repo issue", "html_url": "https://github.com/other/repo/issues/12", "repository_url": "http://host/api/repos/other/repo" } }, "actor": { "login": "carol" }, "created_at": "2026-01-02T05:00:00Z" },
                { "id": 6, "event": "review_dismissed", "dismissed_review": { "review": { "state": "CHANGES_REQUESTED", "id": 700 }, "reviewer": { "login": "dave" }, "dismissal_message": "Superseded" }, "actor": { "login": "alice" }, "created_at": "2026-01-02T06:00:00Z" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/commits/headsha/check-runs") => (200, json!({
                "check_runs": [{
                    "id": 1, "name": "build", "status": "completed", "conclusion": "success",
                    "details_url": "https://github.com/acme/app/runs/1", "app": { "name": "Actions" },
                    "output": { "title": "build passed", "summary": "All good" },
                    "started_at": "2026-01-02T00:00:00Z", "completed_at": "2026-01-02T00:01:00Z"
                }]
            }).to_string()),
            ("GET", "/api/repos/acme/app/commits/headsha/status") => (200, json!({
                "state": "success",
                "statuses": [{ "context": "ci/test", "state": "success", "description": "pass", "target_url": "https://ci.test/1", "created_at": "2026-01-02T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }]
            }).to_string()),
            ("GET", "/api/repos/acme/app/contents/src/app.ts") => (200, json!({
                "content": file_content_b64_c, "sha": "filesha"
            }).to_string()),
            ("PUT", "/api/repos/acme/app/contents/src/app.ts") => (200, json!({
                "content": { "sha": "newfilesha" }, "commit": { "sha": "commit123" }
            }).to_string()),
            ("PATCH", "/api/repos/acme/app/pulls/8") => {
                let body = req.json();
                (200, json!({
                    "id": 801, "node_id": "PR_NODE_8", "number": 8, "title": body.get("title").cloned().unwrap_or(json!("Test PR")),
                    "body": body.get("body").cloned().unwrap_or(json!("")), "state": body.get("state").cloned().unwrap_or(json!("open")),
                    "draft": false, "user": { "login": "alice" },
                    "head": { "ref": "feature/x", "sha": "headsha", "repo": { "full_name": "acme/app" } },
                    "base": { "ref": body.get("base").cloned().unwrap_or(json!("main")), "sha": "basesha" },
                    "html_url": "https://github.com/acme/app/pull/8",
                    "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z"
                }).to_string())
            }
            ("PUT", "/api/repos/acme/app/pulls/8/update-branch") => (202, json!({ "message": "Updating pull request branch." }).to_string()),
            ("PUT", "/api/repos/acme/app/pulls/8/merge") => (200, json!({ "merged": true, "message": "Pull request successfully merged" }).to_string()),
            ("DELETE", "/api/repos/acme/app/git/refs/heads/feature/x") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/pulls/8/requested_reviewers") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/pulls/8/requested_reviewers") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/8/assignees") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/issues/8/assignees") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/8/labels") => (200, "[]".to_string()),
            ("DELETE", "/api/repos/acme/app/issues/8/labels/bug") => (200, "{}".to_string()),
            ("PATCH", "/api/repos/acme/app/issues/8") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/pulls/8/reviews") => (200, json!({
                "id": 900, "node_id": "PRR_PENDING", "user": { "login": "tester" }, "state": "PENDING",
                "body": "Draft review", "commit_id": "headsha"
            }).to_string()),
            ("POST", "/api/repos/acme/app/pulls/8/reviews/900/events") => (200, json!({
                "id": 900, "node_id": "PRR_PENDING", "user": { "login": "tester" }, "state": "APPROVED",
                "body": "Draft review", "submitted_at": "2026-01-03T01:00:00Z", "commit_id": "headsha"
            }).to_string()),
            ("DELETE", "/api/repos/acme/app/pulls/8/reviews/900") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/comments/300/reactions") => (200, json!({
                "id": 99, "content": "+1", "user": { "login": "tester" }, "created_at": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("POST", "/api/repos/acme/app/pulls/comments/501/reactions") => (200, json!({
                "id": 100, "content": "heart", "user": { "login": "tester" }, "created_at": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("POST", "/api/graphql") => {
                let query = req.json()["query"].as_str().unwrap_or("").to_string();
                if query.contains("enablePullRequestAutoMerge") {
                    (200, json!({ "data": { "enablePullRequestAutoMerge": { "pullRequest": { "id": "PR_NODE_8" } } } }).to_string())
                } else if query.contains("disablePullRequestAutoMerge") {
                    (200, json!({ "data": { "disablePullRequestAutoMerge": { "pullRequest": { "id": "PR_NODE_8" } } } }).to_string())
                } else if query.contains("enqueuePullRequest") {
                    (200, json!({ "data": { "enqueuePullRequest": { "mergeQueueEntry": { "id": "MQE_1", "position": 1, "state": "QUEUED" } } } }).to_string())
                } else if query.contains("dequeuePullRequest") {
                    (200, json!({ "data": { "dequeuePullRequest": { "mergeQueueEntry": { "id": "MQE_1", "state": "REMOVED" } } } }).to_string())
                } else if query.contains("unresolveReviewThread") {
                    (200, json!({ "data": { "unresolveReviewThread": { "thread": { "id": "PRRT_1", "isResolved": false } } } }).to_string())
                } else if query.contains("resolveReviewThread") {
                    (200, json!({ "data": { "resolveReviewThread": { "thread": { "id": "PRRT_1", "isResolved": true } } } }).to_string())
                } else if query.contains("convertPullRequestToDraft") {
                    (200, json!({ "data": { "convertPullRequestToDraft": { "pullRequest": { "id": "PR_NODE_8", "isDraft": true } } } }).to_string())
                } else if query.contains("markPullRequestReadyForReview") {
                    (200, json!({ "data": { "markPullRequestReadyForReview": { "pullRequest": { "id": "PR_NODE_8", "isDraft": false } } } }).to_string())
                } else if query.contains("dismissPullRequestReview") {
                    (200, json!({ "data": { "dismissPullRequestReview": { "pullRequestReview": { "id": "PRR_1", "state": "DISMISSED", "body": "Looks good", "author": { "login": "bob" }, "submittedAt": "2026-01-02T02:00:00Z" } } } }).to_string())
                } else if query.contains("addReaction") {
                    (200, json!({ "data": { "addReaction": { "reaction": { "id": "REACT_1", "content": "THUMBS_UP", "createdAt": "2026-01-03T00:00:00Z", "user": { "login": "tester" } } } } }).to_string())
                } else if query.contains("deleteProjectV2Item") {
                    (200, json!({ "data": { "deleteProjectV2Item": { "deletedItemId": "PVTI_1" } } }).to_string())
                } else if query.contains("addProjectV2ItemById") {
                    (200, json!({ "data": { "addProjectV2ItemById": { "item": { "id": "PVTI_1" } } } }).to_string())
                } else if query.contains("ProjectV2{items") || query.contains("on ProjectV2") {
                    (200, json!({ "data": { "node": { "items": { "nodes": [{ "id": "PVTI_1", "content": { "number": 8 } }] } } } }).to_string())
                } else {
                    (200, json!({ "data": { "repository": { "pullRequest": {
                        "id": "PR_NODE_8", "isDraft": false, "reviewDecision": "REVIEW_REQUIRED",
                        "mergeStateStatus": "BLOCKED", "mergeable": false, "isInMergeQueue": false,
                        "autoMergeRequest": null, "mergeQueueEntry": null,
                        "closingIssuesReferences": { "nodes": [
                            { "number": 5, "title": "Fix bug", "url": "https://github.com/acme/app/issues/5", "state": "OPEN", "repository": { "nameWithOwner": "acme/app" } },
                            { "number": 12, "title": "Cross repo issue", "url": "https://github.com/other/repo/issues/12", "state": "OPEN", "repository": { "nameWithOwner": "other/repo" } }
                        ] },
                        "reviewThreads": { "nodes": [{
                            "id": "PRRT_1", "isResolved": true, "isOutdated": false, "path": "src/app.ts",
                            "line": 2, "originalLine": 2, "diffSide": "RIGHT", "diffHunk": "@@ -1,2 +1,2 @@",
                            "comments": { "nodes": [
                                {
                                    "id": "PRRC_501", "databaseId": 501, "body": suggestion_body_c,
                                    "author": { "login": "bob", "avatarUrl": "https://avatar/bob" },
                                    "createdAt": "2026-01-02T03:00:00Z", "updatedAt": "2026-01-02T03:00:00Z",
                                    "url": "https://github.com/acme/app/pull/8#discussion_r501", "state": "SUBMITTED",
                                    "replyTo": null, "commit": { "oid": "headsha" }, "originalCommit": { "oid": "headsha" },
                                    "reactionGroups": [{ "content": "THUMBS_UP", "reactors": { "totalCount": 2 }, "viewerHasReacted": false }]
                                },
                                {
                                    "id": "PRRC_502", "databaseId": 502, "body": "Reply",
                                    "author": { "login": "alice", "avatarUrl": "https://avatar/alice" },
                                    "createdAt": "2026-01-02T04:00:00Z", "updatedAt": "2026-01-02T04:00:00Z",
                                    "url": "https://github.com/acme/app/pull/8#discussion_r502", "state": "SUBMITTED",
                                    "replyTo": { "id": "PRRC_501" }, "commit": { "oid": "headsha" }, "originalCommit": { "oid": "headsha" },
                                    "reactionGroups": []
                                }
                            ] }
                        }] }
                    } } } }).to_string())
                }
            },
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-pr-detail-gaps");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // Detail includes diff patches, inline threads/comments, suggestions, timeline, checks, linked issues and mergeability.
    let detail = providers
        .invoke(
            "getPullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8 }),
        )
        .unwrap();
    assert!(
        detail["files"][0]["patch"]
            .as_str()
            .unwrap()
            .contains("@@ -1,2 +1,2 @@"),
        "detail: {detail}"
    );
    assert_eq!(
        detail["files"][0]["blobUrl"],
        format!("http://{}/blob/src/app.ts", server.addr)
    );
    assert_eq!(
        detail["reviewThreads"].as_array().unwrap().len(),
        1,
        "threads: {}",
        detail["reviewThreads"]
    );
    let thread = &detail["reviewThreads"][0];
    assert_eq!(thread["isResolved"], true);
    assert_eq!(thread["comments"].as_array().unwrap().len(), 2);
    assert_eq!(thread["comments"][0]["author"], "bob");
    assert_eq!(thread["comments"][0]["reactions"][0]["count"], 2);
    assert_eq!(
        thread["comments"][0]["suggestion"]["replacement"],
        "const fixed = 2;"
    );
    assert_eq!(thread["comments"][1]["inReplyToId"], "PRRC_501");
    assert_eq!(detail["reviewComments"].as_array().unwrap().len(), 2);
    assert_eq!(detail["comments"][0]["reactions"][0]["content"], "+1");
    assert_eq!(detail["comments"][0]["reactions"][0]["count"], 3);
    assert_eq!(detail["reviews"][0]["nodeId"], "PRR_1");
    assert_eq!(detail["reviews"][0]["reactions"][0]["count"], 2);
    let timeline = detail["timeline"].as_array().unwrap();
    assert!(
        timeline
            .iter()
            .any(|e| e["event"] == "committed" && e["commitId"] == "headsha"),
        "timeline: {timeline:?}"
    );
    assert!(
        timeline
            .iter()
            .any(|e| e["event"] == "head_ref_force_pushed"
                && e["message"].as_str().unwrap().contains("force-pushed")),
        "timeline: {timeline:?}"
    );
    assert!(
        timeline.iter().any(|e| e["event"] == "cross-referenced"
            && e["sourceRepo"] == "other/repo"
            && e["sourceNumber"] == 12),
        "timeline: {timeline:?}"
    );
    assert!(
        timeline
            .iter()
            .any(|e| e["event"] == "review_dismissed" && e["reviewer"] == "dave"),
        "timeline: {timeline:?}"
    );
    let checks = detail["checks"].as_array().unwrap();
    assert_eq!(checks.len(), 2, "checks: {checks:?}");
    assert_eq!(detail["checksStatus"], "success");
    assert_eq!(detail["reviewDecision"], "REVIEW_REQUIRED");
    assert_eq!(detail["mergeStateStatus"], "BLOCKED");
    assert_eq!(detail["approvalsCount"], 1);
    assert_eq!(detail["maintainerCanModify"], true);
    assert_eq!(detail["requestedTeams"], json!(["core"]));
    let linked = detail["linkedIssues"].as_array().unwrap();
    assert_eq!(linked.len(), 2);
    assert!(linked.iter().any(|i| i["repoFullName"] == "other/repo"
        && i["number"] == 12
        && i["title"] == "Cross repo issue"));
    let reasons = detail["mergeabilityReasons"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap_or(""))
        .collect::<Vec<_>>()
        .join(" | ");
    assert!(reasons.contains("Review is required"), "reasons: {reasons}");
    assert!(reasons.contains("Merge is blocked"), "reasons: {reasons}");

    // Edit title/description/base branch.
    let updated = providers.invoke("updatePullRequest", &json!({
        "id": id, "repoFullName": "acme/app", "number": 8, "title": "Renamed PR", "description": "New body", "baseBranch": "develop"
    })).unwrap();
    assert_eq!(updated["title"], "Renamed PR");
    let edit_req = server
        .requests_matching("PATCH", "/api/repos/acme/app/pulls/8")
        .into_iter()
        .find(|r| r.json()["title"] == "Renamed PR")
        .unwrap();
    assert_eq!(edit_req.json()["body"], "New body");
    assert_eq!(edit_req.json()["base"], "develop");

    // Close/reopen and draft/ready.
    let closed = providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "state": "closed" }),
        )
        .unwrap();
    assert_eq!(closed["number"], 8);
    assert!(server
        .requests_matching("PATCH", "/api/repos/acme/app/pulls/8")
        .iter()
        .any(|r| r.json()["state"] == "closed"));
    let _ = providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "state": "draft" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("convertPullRequestToDraft")));
    let _ = providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "state": "ready" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("markPullRequestReadyForReview")));

    // Update branch merge/rebase.
    let ub = providers.invoke("updatePullRequestBranch", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "method": "rebase", "expectedHeadSha": "headsha" })).unwrap();
    assert_eq!(ub["updated"], true);
    let ub_req = server
        .requests_matching("PUT", "/api/repos/acme/app/pulls/8/update-branch")
        .pop()
        .unwrap();
    assert_eq!(ub_req.json()["update_method"], "rebase");
    assert_eq!(ub_req.json()["expected_head_sha"], "headsha");

    // Auto-merge and merge queue.
    let am = providers.invoke("setPullRequestAutoMerge", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "enabled": true, "method": "squash" })).unwrap();
    assert_eq!(am["enabled"], true);
    let am_req = server
        .requests_matching("POST", "/api/graphql")
        .into_iter()
        .find(|r| {
            r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("enablePullRequestAutoMerge")
        })
        .unwrap();
    assert_eq!(am_req.json()["variables"]["method"], "SQUASH");
    let am_off = providers
        .invoke(
            "setPullRequestAutoMerge",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "enabled": false }),
        )
        .unwrap();
    assert_eq!(am_off["enabled"], false);
    let mq = providers
        .invoke(
            "setPullRequestMergeQueue",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "enabled": true }),
        )
        .unwrap();
    assert_eq!(mq["inQueue"], true);
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("enqueuePullRequest")));
    let mq_off = providers
        .invoke(
            "setPullRequestMergeQueue",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "enabled": false }),
        )
        .unwrap();
    assert_eq!(mq_off["inQueue"], false);

    // Inline comment create/reply/edit/delete and resolve thread.
    let created_comment = providers
        .invoke(
            "createReviewComment",
            &json!({
                "id": id, "repoFullName": "acme/app", "number": 8, "body": "New inline comment",
                "path": "src/app.ts", "line": 2, "startLine": 1, "side": "RIGHT", "reviewId": 900
            }),
        )
        .unwrap();
    assert_eq!(created_comment["id"], "503");
    let cc_req = server
        .requests_matching("POST", "/api/repos/acme/app/pulls/8/comments")
        .pop()
        .unwrap();
    assert_eq!(cc_req.json()["line"], 2);
    assert_eq!(cc_req.json()["start_line"], 1);
    assert_eq!(cc_req.json()["side"], "RIGHT");
    assert_eq!(cc_req.json()["commit_id"], "headsha");
    assert_eq!(cc_req.json()["pull_request_review_id"], 900);
    let replied = providers.invoke("createReviewComment", &json!({
        "id": id, "repoFullName": "acme/app", "number": 8, "body": "Reply body", "path": "src/app.ts", "inReplyToId": 501
    })).unwrap();
    assert_eq!(replied["id"], "503");
    let reply_req = server
        .requests_matching("POST", "/api/repos/acme/app/pulls/8/comments")
        .pop()
        .unwrap();
    assert_eq!(reply_req.json()["in_reply_to"], 501);
    assert!(reply_req.json().get("line").is_none());
    let edited_comment = providers.invoke("updateReviewComment", &json!({ "id": id, "repoFullName": "acme/app", "commentId": 501, "body": "Edited comment" })).unwrap();
    assert_eq!(edited_comment["body"], "Edited comment");
    assert_eq!(
        server
            .requests_matching("PATCH", "/api/repos/acme/app/pulls/comments/501")
            .pop()
            .unwrap()
            .json()["body"],
        "Edited comment"
    );
    providers
        .invoke(
            "deleteReviewComment",
            &json!({ "id": id, "repoFullName": "acme/app", "commentId": 501 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/pulls/comments/501")
            .len(),
        1
    );
    let resolved = providers.invoke("resolveReviewThread", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "threadId": "PRRT_1", "resolved": false })).unwrap();
    assert_eq!(resolved["resolved"], false);
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("unresolveReviewThread")));

    // Apply suggestion via contents API.
    let applied = providers
        .invoke(
            "applySuggestion",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "commentId": 501 }),
        )
        .unwrap();
    assert_eq!(applied["applied"], true);
    assert_eq!(applied["commitSha"], "commit123");
    let put_content = server
        .requests_matching("PUT", "/api/repos/acme/app/contents/src/app.ts")
        .pop()
        .unwrap();
    let put_json = put_content.json();
    let decoded = String::from_utf8(
        base64::engine::general_purpose::STANDARD
            .decode(put_json["content"].as_str().unwrap().as_bytes())
            .unwrap(),
    )
    .unwrap();
    assert_eq!(decoded, "const fixed = 2;\nconst c = 3;\n");

    // Pending review start/submit/delete and dismiss review.
    let pending = providers.invoke("createPendingReview", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "body": "Draft review", "commitId": "headsha" })).unwrap();
    assert_eq!(pending["id"], "900");
    assert_eq!(pending["state"], "PENDING");
    let submitted = providers.invoke("submitReview", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "reviewId": 900, "event": "approve", "body": "Ship it" })).unwrap();
    assert_eq!(submitted["state"], "APPROVED");
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/pulls/8/reviews/900/events")
            .pop()
            .unwrap()
            .json()["event"],
        "APPROVE"
    );
    providers
        .invoke(
            "deleteReview",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "reviewId": 900 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/pulls/8/reviews/900")
            .len(),
        1
    );
    let dismissed = providers.invoke("dismissReview", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "reviewId": 701, "nodeId": "PRR_1", "message": "Outdated approval" })).unwrap();
    assert_eq!(dismissed["state"], "DISMISSED");
    let dismiss_req = server
        .requests_matching("POST", "/api/graphql")
        .into_iter()
        .find(|r| {
            r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("dismissPullRequestReview")
        })
        .unwrap();
    assert_eq!(
        dismiss_req.json()["variables"]["message"],
        "Outdated approval"
    );

    // Metadata updates after creation.
    providers.invoke("requestPullRequestReviewers", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "reviewers": ["dave"], "teamReviewers": ["core"] })).unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/pulls/8/requested_reviewers")
            .pop()
            .unwrap()
            .json()["team_reviewers"],
        json!(["core"])
    );
    providers
        .invoke(
            "removePullRequestReviewers",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "reviewers": ["bob"] }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/pulls/8/requested_reviewers")
            .pop()
            .unwrap()
            .json()["reviewers"],
        json!(["bob"])
    );
    providers
        .invoke(
            "addPullRequestAssignees",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "assignees": ["bob"] }),
        )
        .unwrap();
    providers
        .invoke(
            "removePullRequestAssignees",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "assignees": ["alice"] }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/issues/8/assignees")
            .pop()
            .unwrap()
            .json()["assignees"],
        json!(["bob"])
    );
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/issues/8/assignees")
            .pop()
            .unwrap()
            .json()["assignees"],
        json!(["alice"])
    );
    providers
        .invoke(
            "addPullRequestLabels",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "labels": ["feature"] }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/issues/8/labels")
            .pop()
            .unwrap()
            .json()["labels"],
        json!(["feature"])
    );
    providers
        .invoke(
            "removePullRequestLabels",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "labels": ["bug"] }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/issues/8/labels/bug")
            .len(),
        1
    );
    providers
        .invoke(
            "setPullRequestMilestone",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "milestone": null }),
        )
        .unwrap();
    assert!(server
        .requests_matching("PATCH", "/api/repos/acme/app/issues/8")
        .pop()
        .unwrap()
        .json()["milestone"]
        .is_null());
    providers.invoke("addPullRequestProjects", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "projects": [{ "id": "PVT_1", "kind": "v2" }] })).unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("addProjectV2ItemById")));
    providers.invoke("removePullRequestProjects", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "projects": [{ "id": "PVT_1", "kind": "v2" }] })).unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("deleteProjectV2Item")));

    // Reactions (comments + GraphQL review reactions).
    let r1 = providers.invoke("addReaction", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "kind": "issue-comment", "commentId": 300, "content": "+1" })).unwrap();
    assert_eq!(r1["content"], "+1");
    let r2 = providers.invoke("addReaction", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "kind": "review-comment", "commentId": 501, "content": "heart" })).unwrap();
    assert_eq!(r2["content"], "heart");
    let r3 = providers.invoke("addReaction", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "kind": "review", "subjectId": "PRR_1", "content": "+1" })).unwrap();
    assert_eq!(r3["content"], "+1");
    let r3_req = server
        .requests_matching("POST", "/api/graphql")
        .into_iter()
        .find(|r| {
            r.json()["query"]
                .as_str()
                .unwrap_or("")
                .contains("addReaction")
        })
        .unwrap();
    assert_eq!(r3_req.json()["variables"]["content"], "THUMBS_UP");

    // Merge with deleting the source branch.
    let merged = providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "acme/app", "number": 8, "method": "squash", "deleteBranch": true })).unwrap();
    assert_eq!(merged["merged"], true);
    assert!(
        merged["message"]
            .as_str()
            .unwrap()
            .contains("deleted branch feature/x"),
        "merge: {merged}"
    );
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/git/refs/heads/feature/x")
            .len(),
        1
    );
}

// =====================================================================================
// GitHub issues: detail, comments, timeline, filters, templates, types, sub-issues, dependencies, notifications
// =====================================================================================
#[test]
fn github_issue_detail_management_and_discovery_with_mock_server() {
    let md_template =
        "---\nname: Bug report\ntitle: '[Bug] '\nlabels: bug, triage\n---\n### Steps\n";
    let yml_template = "name: Feature request\ndescription: New idea\nlabels: [enhancement]\nbody:\n  - type: textarea\n    id: problem\n    attributes:\n      label: Problem\n      description: What is missing?\n      placeholder: Describe\n  - type: dropdown\n    id: area\n    attributes:\n      label: Area\n      options:\n        - api\n        - ui\n";
    let md_b64 = base64::engine::general_purpose::STANDARD.encode(md_template);
    let yml_b64 = base64::engine::general_purpose::STANDARD.encode(yml_template);
    let md_b64_c = md_b64.clone();
    let yml_b64_c = yml_b64.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let host = req
            .headers
            .iter()
            .find(|(k, _)| k == "host")
            .map(|(_, v)| v.clone())
            .unwrap_or_default();
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester", "id": 1 }).to_string()),
            ("GET", "/api/repos/acme/app/labels") => (200, json!([{ "name": "bug", "color": "ff0000" }]).to_string()),
            ("GET", "/api/repos/acme/app/contents/.github/ISSUE_TEMPLATE") => (200, json!([
                { "type": "file", "name": "bug.md", "path": ".github/ISSUE_TEMPLATE/bug.md", "content": md_b64_c },
                { "type": "file", "name": "feature.yml", "path": ".github/ISSUE_TEMPLATE/feature.yml", "content": yml_b64_c },
                { "type": "file", "name": "config.yml", "path": ".github/ISSUE_TEMPLATE/config.yml", "content": "" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues/42") => (200, json!({
                "id": 4200, "node_id": "ISSUE_NODE_42", "number": 42, "title": "Broken widget", "body": "Task list:\n- [ ] fix widget",
                "state": "closed", "state_reason": "not_planned", "locked": true,
                "user": { "login": "alice" }, "assignees": [{ "login": "bob" }],
                "labels": [{ "name": "bug" }], "milestone": { "title": "v1" },
                "html_url": "https://github.com/acme/app/issues/42",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z", "comments": 2,
                "repository_url": format!("http://{host}/api/repos/acme/app")
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues/43") => (200, json!({
                "id": 4300, "node_id": "ISSUE_NODE_43", "number": 43, "title": "Sub task", "body": "", "state": "open",
                "user": { "login": "alice" }, "html_url": "https://github.com/acme/app/issues/43",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
                "repository_url": format!("http://{host}/api/repos/acme/app")
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues/44") => (200, json!({
                "id": 4400, "node_id": "ISSUE_NODE_44", "number": 44, "title": "Blocker issue", "body": "", "state": "open",
                "user": { "login": "alice" }, "html_url": "https://github.com/acme/app/issues/44",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-01T00:00:00Z",
                "repository_url": format!("http://{host}/api/repos/acme/app")
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues/42/comments") => (200, json!([
                {
                    "id": 590, "node_id": "IC_590", "user": { "login": "carol" }, "body": "First comment",
                    "created_at": "2026-01-02T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z",
                    "html_url": "https://github.com/acme/app/issues/42#issuecomment-590", "reactions": { "+1": 2 }
                },
                {
                    "id": 591, "node_id": "IC_591", "user": { "login": "dave" }, "body": "Second comment",
                    "created_at": "2026-01-02T01:00:00Z", "html_url": "https://github.com/acme/app/issues/42#issuecomment-591",
                    "reactions": { "heart": 1 }
                }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues/42/timeline") => (200, json!([
                { "id": 1, "event": "labeled", "label": { "name": "bug", "color": "ff0000" }, "actor": { "login": "alice" }, "created_at": "2026-01-01T01:00:00Z" },
                { "id": 2, "event": "cross-referenced", "source": { "issue": {
                    "number": 9, "title": "Fix widget", "state": "open", "html_url": "https://github.com/acme/app/pull/9",
                    "repository_url": format!("http://{host}/api/repos/acme/app"), "pull_request": { "url": "http://pr/9" }
                } }, "actor": { "login": "bob" }, "created_at": "2026-01-02T02:00:00Z" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues/42/sub_issues") => (200, json!([
                { "id": 4300, "node_id": "ISSUE_NODE_43", "number": 43, "title": "Sub task", "state": "open", "html_url": "https://github.com/acme/app/issues/43" },
                { "id": 4301, "node_id": "ISSUE_NODE_46", "number": 46, "title": "Second sub task", "state": "closed", "html_url": "https://github.com/acme/app/issues/46" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues/42/dependencies/blocked_by") => (200, json!([
                { "id": 4400, "node_id": "ISSUE_NODE_44", "number": 44, "title": "Blocker issue", "state": "open", "html_url": "https://github.com/acme/app/issues/44" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues/42/dependencies/blocking") => (200, json!([
                { "id": 4500, "node_id": "ISSUE_NODE_45", "number": 45, "title": "Blocked work", "state": "closed", "html_url": "https://github.com/acme/app/issues/45" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/issues/42/subscription") => (200, json!({
                "subscribed": true, "ignored": false, "thread_url": "https://api.github.com/notifications/threads/777"
            }).to_string()),
            ("GET", "/api/notifications/threads/777") => (200, json!({ "id": "777", "unread": true }).to_string()),
            ("GET", "/api/repos/acme/app/pulls/9") => (200, json!({
                "number": 9, "title": "Fix widget", "body": "Existing body", "state": "open",
                "head": { "ref": "fix/widget", "sha": "pr9sha" }, "base": { "ref": "main", "sha": "base9" }
            }).to_string()),
            ("GET", "/api/search/issues") => (200, json!({
                "total_count": 3,
                "items": [
                    { "number": 42, "title": "Broken widget", "body": "", "state": "closed", "html_url": "https://github.com/acme/app/issues/42",
                      "user": { "login": "alice" }, "labels": [{ "name": "bug" }], "repository_url": format!("http://{host}/api/repos/acme/app"),
                      "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z" },
                    { "number": 9, "title": "Fix widget", "state": "open", "html_url": "https://github.com/acme/app/pull/9",
                      "user": { "login": "bob" }, "pull_request": { "url": "x" }, "repository_url": format!("http://{host}/api/repos/acme/app"),
                      "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }
                ]
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues") => (200, json!([
                { "id": 4200, "node_id": "ISSUE_NODE_42", "number": 42, "title": "Broken widget", "state": "open", "body": "",
                  "user": { "login": "alice" }, "html_url": "https://github.com/acme/app/issues/42",
                  "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z" },
                { "id": 5000, "node_id": "ISSUE_NEW", "number": 50, "title": "New issue", "state": "open", "body": "",
                  "user": { "login": "alice" }, "html_url": "https://github.com/acme/app/issues/50",
                  "created_at": "2026-01-04T00:00:00Z", "updated_at": "2026-01-04T00:00:00Z" }
            ]).to_string()),
            ("POST", "/api/repos/acme/app/issues") => (201, json!({
                "id": 5000, "node_id": "ISSUE_NEW", "number": 50, "title": req.json()["title"], "body": req.json()["body"],
                "state": "open", "user": { "login": "tester" }, "labels": [], "assignees": [],
                "html_url": "https://github.com/acme/app/issues/50",
                "created_at": "2026-01-04T00:00:00Z", "updated_at": "2026-01-04T00:00:00Z",
                "repository_url": format!("http://{host}/api/repos/acme/app")
            }).to_string()),
            ("PATCH", "/api/repos/acme/app/issues/42") => {
                let body = req.json();
                (200, json!({
                    "id": 4200, "node_id": "ISSUE_NODE_42", "number": 42,
                    "title": body.get("title").cloned().unwrap_or(json!("Broken widget")),
                    "body": body.get("body").cloned().unwrap_or(json!("")),
                    "state": body.get("state").cloned().unwrap_or(json!("closed")),
                    "state_reason": body.get("state_reason").cloned().unwrap_or(json!("not_planned")),
                    "locked": true, "user": { "login": "alice" }, "labels": [], "assignees": [],
                    "html_url": "https://github.com/acme/app/issues/42",
                    "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-04T00:00:00Z",
                    "repository_url": format!("http://{host}/api/repos/acme/app")
                }).to_string())
            }
            ("POST", "/api/repos/acme/app/issues/42/comments") => (201, json!({
                "id": 592, "node_id": "IC_592", "user": { "login": "tester" }, "body": req.json()["body"],
                "created_at": "2026-01-04T01:00:00Z", "html_url": "https://github.com/acme/app/issues/42#issuecomment-592"
            }).to_string()),
            ("PATCH", "/api/repos/acme/app/issues/comments/590") => (200, json!({
                "id": 590, "node_id": "IC_590", "user": { "login": "carol" }, "body": req.json()["body"],
                "created_at": "2026-01-02T00:00:00Z", "updated_at": "2026-01-04T00:00:00Z"
            }).to_string()),
            ("DELETE", "/api/repos/acme/app/issues/comments/590") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/comments/590/reactions") => (200, json!({
                "id": 88, "content": "+1", "user": { "login": "tester" }, "created_at": "2026-01-04T00:00:00Z"
            }).to_string()),
            ("PUT", "/api/repos/acme/app/issues/42/lock") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/issues/42/lock") => (200, "{}".to_string()),
            ("PUT", "/api/repos/acme/app/issues/42/pin") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/issues/42/pin") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/42/transfer") => (201, json!({
                "id": 9001, "node_id": "ISSUE_MOVED", "number": 7, "title": "Broken widget", "body": "Task list:\n- [ ] fix widget",
                "state": "open", "user": { "login": "alice" }, "html_url": "https://github.com/other/repo/issues/7",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-05T00:00:00Z"
            }).to_string()),
            ("POST", "/api/repos/acme/app/issues/42/sub_issues") => (200, json!({
                "id": 4300, "node_id": "ISSUE_NODE_43", "number": 43, "title": "Sub task", "state": "open",
                "html_url": "https://github.com/acme/app/issues/43", "repository_url": format!("http://{host}/api/repos/acme/app")
            }).to_string()),
            ("DELETE", "/api/repos/acme/app/issues/42/sub_issue") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/issues/42/dependencies/blocked_by") => (200, json!({
                "id": 4400, "node_id": "ISSUE_NODE_44", "number": 44, "title": "Blocker issue", "state": "open",
                "html_url": "https://github.com/acme/app/issues/44", "repository_url": format!("http://{host}/api/repos/acme/app")
            }).to_string()),
            ("DELETE", "/api/repos/acme/app/issues/42/dependencies/blocked_by/4400") => (200, "{}".to_string()),
            ("PATCH", "/api/repos/acme/app/pulls/9") => (200, json!({ "number": 9, "body": req.json()["body"] }).to_string()),
            ("PUT", "/api/repos/acme/app/issues/42/subscription") => (200, json!({
                "subscribed": req.json()["subscribed"], "ignored": req.json().get("ignored").cloned().unwrap_or(json!(false)),
                "thread_url": "https://api.github.com/notifications/threads/777"
            }).to_string()),
            ("PATCH", "/api/notifications/threads/777") => (200, "{}".to_string()),
            ("GET", "/api/notifications") => (200, json!([
                { "id": "777", "unread": true, "reason": "subscribed", "updated_at": "2026-01-04T00:00:00Z",
                  "repository": { "full_name": "acme/app" },
                  "subject": { "title": "Broken widget", "type": "Issue", "url": "https://api.github.com/repos/acme/app/issues/42" } }
            ]).to_string()),
            ("PUT", "/api/notifications") => (205, "".to_string()),
            ("POST", "/api/graphql") => {
                let query = req.json()["query"].as_str().unwrap_or("").to_string();
                if query.contains("issueTypes") {
                    (200, json!({ "data": { "repository": { "issueTypes": { "nodes": [
                        { "id": "IT_BUG", "name": "Bug", "description": "Something broken", "color": "red", "isEnabled": true },
                        { "id": "IT_TASK", "name": "Task", "description": "", "color": "blue", "isEnabled": true }
                    ] } } } }).to_string())
                } else if query.contains("projectsV2") {
                    (200, json!({ "data": { "repository": { "projectsV2": { "nodes": [] } } } }).to_string())
                } else if query.contains("updateIssue") {
                    (200, json!({ "data": { "updateIssue": { "issue": { "id": "ISSUE_NODE_42", "issueType": { "id": "IT_BUG", "name": "Bug", "color": "red", "description": "Something broken" } } } } }).to_string())
                } else if query.contains("addProjectV2ItemById") {
                    (200, json!({ "data": { "addProjectV2ItemById": { "item": { "id": "PVTI_I" } } } }).to_string())
                } else if query.contains("deleteProjectV2Item") {
                    (200, json!({ "data": { "deleteProjectV2Item": { "deletedItemId": "PVTI_I" } } }).to_string())
                } else if query.contains("ProjectV2{items") || query.contains("on ProjectV2") {
                    (200, json!({ "data": { "node": { "items": { "nodes": [{ "id": "PVTI_I", "content": { "number": 42 } }] } } } }).to_string())
                } else if query.contains("blockedBy") {
                    (200, json!({ "data": { "repository": { "issue": {
                        "blockedBy": { "nodes": [{ "id": "ISSUE_NODE_44", "number": 44, "title": "Blocker issue", "state": "OPEN", "url": "https://github.com/acme/app/issues/44", "repository": { "nameWithOwner": "acme/app" } }] },
                        "blocking": { "nodes": [{ "id": "ISSUE_NODE_45", "number": 45, "title": "Blocked work", "state": "CLOSED", "url": "https://github.com/acme/app/issues/45", "repository": { "nameWithOwner": "acme/app" } }] }
                    } } } }).to_string())
                } else if query.contains("issue(number") {
                    (200, json!({ "data": { "repository": { "issue": {
                        "id": "ISSUE_NODE_42",
                        "issueType": { "id": "IT_BUG", "name": "Bug", "color": "red", "description": "Something broken" },
                        "stateReason": "NOT_PLANNED",
                        "parent": { "number": 1, "title": "Parent epic", "state": "OPEN", "url": "https://github.com/acme/app/issues/1", "repository": { "nameWithOwner": "acme/app" } },
                        "subIssuesSummary": { "total": 2, "completed": 1, "percentCompleted": 50 },
                        "subIssues": { "nodes": [] },
                        "projectItems": { "nodes": [{ "id": "PVTI_I", "project": { "id": "PVT_1", "title": "Roadmap", "number": 3 } }] }
                    } } } }).to_string())
                } else {
                    (200, json!({ "data": {} }).to_string())
                }
            },
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-issue-gaps");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // Issue options detect .md/.yml templates and organization issue types.
    let options = providers
        .invoke(
            "getIssueOptions",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    let templates = options["templates"].as_array().unwrap();
    assert_eq!(templates.len(), 2, "templates: {templates:?}");
    let bug_tpl = templates
        .iter()
        .find(|t| t["name"] == "Bug report")
        .unwrap();
    assert_eq!(bug_tpl["title"], "[Bug] ");
    assert_eq!(bug_tpl["labels"], json!(["bug", "triage"]));
    assert!(bug_tpl["body"].as_str().unwrap().contains("### Steps"));
    let feature_tpl = templates
        .iter()
        .find(|t| t["name"] == "Feature request")
        .unwrap();
    assert_eq!(feature_tpl["labels"], json!(["enhancement"]));
    assert!(feature_tpl["body"]
        .as_str()
        .unwrap()
        .contains("### Problem"));
    assert!(feature_tpl["body"].as_str().unwrap().contains("### Area"));
    let types = options["issueTypes"].as_array().unwrap();
    assert_eq!(types.len(), 2);
    assert!(types
        .iter()
        .any(|t| t["id"] == "IT_BUG" && t["name"] == "Bug"));

    // Issue listing: project REST pagination/sort, and global search with tabs/state/filters/full qualifiers.
    let listed_page = providers.invoke("listIssuesPage", &json!({
        "id": id, "project": "acme/app", "state": "open", "page": 2, "perPage": 2, "sort": "created", "direction": "asc"
    })).unwrap();
    assert_eq!(listed_page["page"], 2);
    assert_eq!(listed_page["perPage"], 2);
    assert_eq!(listed_page["items"].as_array().unwrap().len(), 2);
    let rest_req = server
        .requests_matching("GET", "/api/repos/acme/app/issues")
        .into_iter()
        .find(|r| r.path.contains("/issues?") && r.path.contains("page=2"))
        .unwrap();
    assert!(
        rest_req.path.contains("state=open"),
        "path: {}",
        rest_req.path
    );
    assert!(
        rest_req.path.contains("per_page=2"),
        "path: {}",
        rest_req.path
    );
    assert!(rest_req.path.contains("page=2"), "path: {}", rest_req.path);
    assert!(
        rest_req.path.contains("sort=created"),
        "path: {}",
        rest_req.path
    );
    assert!(
        rest_req.path.contains("direction=asc"),
        "path: {}",
        rest_req.path
    );

    let global = providers.invoke("listIssuesPage", &json!({
        "id": id, "state": "closed", "tab": "assigned",
        "search": "is:locked label:\"good first issue\"",
        "filters": { "author": "alice", "assignee": "bob", "label": "bug", "milestone": "v1", "mentioned": "carol", "reviewRequested": "@me", "noLabel": false },
        "page": 1, "perPage": 2, "sort": "comments"
    })).unwrap();
    assert_eq!(global["hasMore"], true);
    assert_eq!(
        global["items"].as_array().unwrap().len(),
        1,
        "PR search items are filtered out"
    );
    assert_eq!(global["items"][0]["number"], 42);
    let search_req = server
        .requests_matching("GET", "/api/search/issues")
        .into_iter()
        .find(|r| r.path.contains("is%3Alocked"))
        .unwrap();
    for needle in [
        "is%3Aissue",
        "is%3Aclosed",
        "assignee%3A%40me",
        "author%3Aalice",
        "assignee%3Abob",
        "label%3Abug",
        "milestone%3Av1",
        "mentions%3Acarol",
        "review-requested%3A%40me",
        "label%3A%22good%20first%20issue%22",
        "sort=comments",
        "per_page=2",
        "page=1",
    ] {
        assert!(
            search_req.path.contains(needle),
            "missing {needle} in {}",
            search_req.path
        );
    }

    // Rich issue detail: comments, timeline/cross-ref linked PR, intact fields, sub-issues, dependencies, projects, subscription.
    let detail = providers.invoke("getIssue", &json!({ "id": id, "repoFullName": "acme/app", "issueNumber": 42, "page": 1, "perPage": 50 })).unwrap();
    assert_eq!(detail["title"], "Broken widget");
    assert_eq!(detail["state"], "closed");
    assert_eq!(detail["stateReason"], "NOT_PLANNED");
    assert_eq!(detail["locked"], true);
    assert_eq!(detail["issueType"]["name"], "Bug");
    assert_eq!(detail["comments"].as_array().unwrap().len(), 2);
    assert_eq!(detail["comments"][0]["reactions"][0]["count"], 2);
    assert_eq!(detail["timeline"].as_array().unwrap().len(), 2);
    assert_eq!(detail["linkedPullRequests"][0]["number"], 9);
    assert_eq!(detail["linkedPullRequests"][0]["isPullRequest"], true);
    assert_eq!(detail["parentIssue"]["number"], 1);
    assert_eq!(detail["subIssues"].as_array().unwrap().len(), 2);
    assert_eq!(detail["subIssues"][0]["id"], 4300);
    assert_eq!(detail["blockedBy"][0]["number"], 44);
    assert_eq!(detail["blocking"][0]["number"], 45);
    assert_eq!(detail["projects"][0]["name"], "Roadmap");
    assert_eq!(detail["subscribed"], true);
    assert_eq!(detail["notificationThreadId"], "777");
    assert_eq!(detail["notificationRead"], false);

    // Comments pagination + reply/react/edit/delete.
    let page2_comments = providers
        .invoke(
            "listIssueComments",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "page": 2, "perPage": 2
            }),
        )
        .unwrap();
    assert_eq!(page2_comments["items"].as_array().unwrap().len(), 2);
    assert_eq!(page2_comments["hasMore"], true);
    let created_comment = providers
        .invoke(
            "commentIssue",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "body": "New reply"
            }),
        )
        .unwrap();
    assert_eq!(created_comment["id"], "592");
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/issues/42/comments")
            .pop()
            .unwrap()
            .json()["body"],
        "New reply"
    );
    let edited_comment = providers
        .invoke(
            "updateIssueComment",
            &json!({
                "id": id, "repoFullName": "acme/app", "commentId": 590, "body": "Edited comment"
            }),
        )
        .unwrap();
    assert_eq!(edited_comment["body"], "Edited comment");
    providers
        .invoke(
            "deleteIssueComment",
            &json!({ "id": id, "repoFullName": "acme/app", "commentId": 590 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/issues/comments/590")
            .len(),
        1
    );
    let reaction = providers.invoke("addReaction", &json!({
        "id": id, "repoFullName": "acme/app", "number": 42, "kind": "issue-comment", "commentId": 590, "content": "+1"
    })).unwrap();
    assert_eq!(reaction["content"], "+1");
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/issues/comments/590/reactions")
            .len(),
        1
    );

    // Create issue with assignees, milestone, labels, projects, issue type.
    let created_issue = providers
        .invoke(
            "createIssue",
            &json!({
                "id": id, "input": {
                    "repoFullName": "acme/app", "title": "New issue", "description": "Details",
                    "labels": ["bug"], "assignees": ["alice"], "milestone": 2,
                    "projects": [{ "id": "PVT_1", "kind": "v2" }], "issueTypeId": "IT_BUG"
                }
            }),
        )
        .unwrap();
    assert_eq!(created_issue["number"], 50);
    let create_issue_req = server
        .requests_matching("POST", "/api/repos/acme/app/issues")
        .into_iter()
        .find(|r| r.path.ends_with("/issues"))
        .unwrap();
    assert_eq!(create_issue_req.json()["assignees"], json!(["alice"]));
    assert_eq!(create_issue_req.json()["milestone"], 2);
    assert_eq!(create_issue_req.json()["labels"], json!(["bug"]));
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("updateIssue")
            && r.json()["variables"]["type"] == "IT_BUG"));
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("addProjectV2ItemById")));

    // Edit title, description, metadata, projects, issue type.
    let updated_issue = providers.invoke("updateIssue", &json!({
        "id": id, "repoFullName": "acme/app", "issueNumber": 42,
        "title": "Renamed issue", "description": "Updated body", "assignees": ["bob", "carol"],
        "labels": ["bug", "urgent"], "milestone": 3, "issueTypeId": "IT_TASK",
        "projects": [{ "id": "PVT_1", "kind": "v2" }]
    })).unwrap();
    assert_eq!(updated_issue["title"], "Renamed issue");
    let edit_issue_req = server
        .requests_matching("PATCH", "/api/repos/acme/app/issues/42")
        .into_iter()
        .find(|r| r.json()["title"] == "Renamed issue")
        .unwrap();
    assert_eq!(edit_issue_req.json()["body"], "Updated body");
    assert_eq!(edit_issue_req.json()["assignees"], json!(["bob", "carol"]));
    assert_eq!(edit_issue_req.json()["labels"], json!(["bug", "urgent"]));
    assert_eq!(edit_issue_req.json()["milestone"], 3);
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("updateIssue")
            && r.json()["variables"]["type"] == "IT_TASK"));
    providers.invoke("removeIssueProjects", &json!({
        "id": id, "repoFullName": "acme/app", "issueNumber": 42, "projects": [{ "id": "PVT_1", "kind": "v2" }]
    })).unwrap();
    assert!(server
        .requests_matching("POST", "/api/graphql")
        .iter()
        .any(|r| r.json()["query"]
            .as_str()
            .unwrap_or("")
            .contains("deleteProjectV2Item")));

    // Close as completed / not planned with comment; reopen with comment.
    let closed_issue = providers.invoke("setIssueState", &json!({
        "id": id, "repoFullName": "acme/app", "issueNumber": 42, "state": "closed", "stateReason": "not_planned", "comment": "Closing as stale"
    })).unwrap();
    assert_eq!(closed_issue["state"], "closed");
    let close_req = server
        .requests_matching("PATCH", "/api/repos/acme/app/issues/42")
        .into_iter()
        .find(|r| r.json()["state_reason"] == "not_planned")
        .unwrap();
    assert_eq!(close_req.json()["state"], "closed");
    assert!(server
        .requests_matching("POST", "/api/repos/acme/app/issues/42/comments")
        .iter()
        .any(|r| r.json()["body"] == "Closing as stale"));
    let reopened = providers.invoke("setIssueState", &json!({
        "id": id, "repoFullName": "acme/app", "issueNumber": 42, "state": "open", "stateReason": "reopened", "comment": "Reopening"
    })).unwrap();
    assert_eq!(reopened["state"], "open");
    let reopen_req = server
        .requests_matching("PATCH", "/api/repos/acme/app/issues/42")
        .into_iter()
        .find(|r| r.json()["state"] == "open")
        .unwrap();
    assert_eq!(reopen_req.json()["state_reason"], "reopened");
    assert!(server
        .requests_matching("POST", "/api/repos/acme/app/issues/42/comments")
        .iter()
        .any(|r| r.json()["body"] == "Reopening"));

    // Lock/unlock, pin/unpin, transfer.
    let lock = providers.invoke("setIssueLock", &json!({ "id": id, "repoFullName": "acme/app", "issueNumber": 42, "locked": true, "reason": "resolved" })).unwrap();
    assert_eq!(lock["locked"], true);
    assert_eq!(
        server
            .requests_matching("PUT", "/api/repos/acme/app/issues/42/lock")
            .pop()
            .unwrap()
            .json()["lock_reason"],
        "resolved"
    );
    providers
        .invoke(
            "setIssueLock",
            &json!({ "id": id, "repoFullName": "acme/app", "issueNumber": 42, "locked": false }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/issues/42/lock")
            .len(),
        1
    );
    let pin = providers
        .invoke(
            "setIssuePinned",
            &json!({ "id": id, "repoFullName": "acme/app", "issueNumber": 42, "pinned": true }),
        )
        .unwrap();
    assert_eq!(pin["pinned"], true);
    assert_eq!(
        server
            .requests_matching("PUT", "/api/repos/acme/app/issues/42/pin")
            .len(),
        1
    );
    let moved = providers.invoke("transferIssue", &json!({
        "id": id, "repoFullName": "acme/app", "issueNumber": 42, "targetRepoFullName": "other/repo"
    })).unwrap();
    assert_eq!(moved["number"], 7);
    assert_eq!(moved["project"], "other/repo");
    let transfer_req = server
        .requests_matching("POST", "/api/repos/acme/app/issues/42/transfer")
        .pop()
        .unwrap();
    assert_eq!(transfer_req.json()["new_owner"], "other");
    assert_eq!(transfer_req.json()["new_repo_name"], "repo");

    // Sub-issues and dependencies add/remove.
    let sub_added = providers
        .invoke(
            "addSubIssue",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "subIssueNumber": 43
            }),
        )
        .unwrap();
    assert_eq!(sub_added["added"], true);
    assert_eq!(sub_added["subIssue"]["number"], 43);
    assert_eq!(
        server
            .requests_matching("POST", "/api/repos/acme/app/issues/42/sub_issues")
            .pop()
            .unwrap()
            .json()["sub_issue_id"],
        4300
    );
    providers
        .invoke(
            "removeSubIssue",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "subIssueId": 4300
            }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/api/repos/acme/app/issues/42/sub_issue")
            .pop()
            .unwrap()
            .json()["sub_issue_id"],
        4300
    );
    let dep = providers
        .invoke(
            "addIssueDependency",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "blockedIssueNumber": 44
            }),
        )
        .unwrap();
    assert_eq!(dep["number"], 44);
    assert_eq!(
        server
            .requests_matching(
                "POST",
                "/api/repos/acme/app/issues/42/dependencies/blocked_by"
            )
            .pop()
            .unwrap()
            .json()["issue_id"],
        4400
    );
    providers
        .invoke(
            "removeIssueDependency",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "blockedIssueId": 4400
            }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching(
                "DELETE",
                "/api/repos/acme/app/issues/42/dependencies/blocked_by/4400"
            )
            .len(),
        1
    );

    // Link issue to PR via Development panel action.
    let linked = providers
        .invoke(
            "linkIssueToPullRequest",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "prNumber": 9
            }),
        )
        .unwrap();
    assert_eq!(linked["linked"], true);
    let pr_patch = server
        .requests_matching("PATCH", "/api/repos/acme/app/pulls/9")
        .pop()
        .unwrap();
    assert!(
        pr_patch.json()["body"]
            .as_str()
            .unwrap()
            .contains("Closes #42"),
        "body: {}",
        pr_patch.json()["body"]
    );

    // Subscription, read/unread, notifications listing and mark-all-read.
    let sub = providers.invoke("setIssueSubscription", &json!({
        "id": id, "repoFullName": "acme/app", "issueNumber": 42, "subscribed": false, "ignored": true
    })).unwrap();
    assert_eq!(sub["subscribed"], false);
    assert_eq!(sub["ignored"], true);
    assert_eq!(
        server
            .requests_matching("PUT", "/api/repos/acme/app/issues/42/subscription")
            .pop()
            .unwrap()
            .json()["subscribed"],
        false
    );
    let read = providers
        .invoke(
            "setIssueReadState",
            &json!({
                "id": id, "repoFullName": "acme/app", "issueNumber": 42, "read": true
            }),
        )
        .unwrap();
    assert_eq!(read["read"], true);
    assert!(!server
        .requests_matching("PATCH", "/api/notifications/threads/777")
        .is_empty());
    let notifications = providers
        .invoke(
            "listNotifications",
            &json!({ "id": id, "all": true, "perPage": 50 }),
        )
        .unwrap();
    assert_eq!(notifications["items"].as_array().unwrap().len(), 1);
    assert_eq!(notifications["items"][0]["repoFullName"], "acme/app");
    assert_eq!(notifications["items"][0]["unread"], true);
    let marked = providers
        .invoke(
            "markNotificationsRead",
            &json!({ "id": id, "lastReadAt": "2026-01-04T00:00:00Z" }),
        )
        .unwrap();
    assert_eq!(marked["ok"], true);
    assert_eq!(
        server
            .requests_matching("PUT", "/api/notifications")
            .pop()
            .unwrap()
            .json()["last_read_at"],
        "2026-01-04T00:00:00Z"
    );
}
