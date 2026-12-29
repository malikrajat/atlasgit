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

fn base_pr(state: &str, draft: bool, reviewers: &[String]) -> Value {
    json!({
        "id": 7, "title": "Bitbucket feature", "description": "Original description", "state": state, "draft": draft,
        "author": { "display_name": "Alice", "nickname": "alice", "links": { "avatar": { "href": "https://avatar/alice" } } },
        "source": { "branch": { "name": "feature/x" }, "commit": { "hash": "srcsha" }, "repository": { "full_name": "acme/app" } },
        "destination": { "branch": { "name": "main" }, "commit": { "hash": "dsts" }, "repository": { "full_name": "acme/app" } },
        "links": { "html": { "href": "https://bitbucket.org/acme/app/pull-requests/7" } },
        "created_on": "2026-01-01T00:00:00Z", "updated_on": "2026-01-02T00:00:00Z",
        "reviewers": reviewers.iter().map(|u| json!({ "display_name": u, "uuid": u, "nickname": u })).collect::<Vec<_>>(),
        "participants": [
            { "user": { "display_name": "Bob", "uuid": "{bob}" }, "role": "REVIEWER", "approved": true, "state": "approved", "participated_on": "2026-01-02T00:00:00Z" }
        ]
    })
}

#[test]
fn phase6_bitbucket_cloud_pr_collaboration_tasks_and_checks() {
    let pr_state = Arc::new(Mutex::new((
        "OPEN".to_string(),
        false,
        vec!["Bob".to_string()],
    )));
    let pr_state_c = pr_state.clone();
    let pr_state_get = pr_state.clone();
    let file_content = "const a = 0;\nconst b = 2;\nconst c = 3;\n";
    let file_content_c = file_content.to_string();
    let server = MockServer::start(move |req| {
        let full = req.path.as_str();
        let raw_path = req.path.split('?').next().unwrap_or("").to_string();
        let path = raw_path.replace("%7B", "{").replace("%7D", "}");
        let query = req.path.split('?').nth(1).unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        match (m, p) {
            ("GET", "/2.0/user") => (200, json!({ "display_name": "Cloud User", "username": "cloudy" }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7") => {
                let (st, dr, refs) = pr_state_get.lock().unwrap().clone();
                (200, base_pr(&st, dr, &refs).to_string())
            }
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/comments") => (200, json!({ "values": [
                { "id": 100, "user": { "display_name": "Carol" }, "content": { "raw": "General comment" }, "created_on": "2026-01-03T01:00:00Z" },
                { "id": 501, "user": { "display_name": "Bob" }, "content": { "raw": "Fix line:\n\n```suggestion\nconst fixed = 2;\n```" },
                  "inline": { "path": "src/app.ts", "to": 2 }, "created_on": "2026-01-03T02:00:00Z" },
                { "id": 502, "user": { "display_name": "Alice" }, "content": { "raw": "Reply reply" },
                  "inline": { "path": "src/app.ts", "to": 2 }, "parent": { "id": 501 }, "created_on": "2026-01-03T03:00:00Z" }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/comments/501") => (200, json!({
                "id": 501, "user": { "display_name": "Bob" }, "content": { "raw": "Fix line:\n\n```suggestion\nconst fixed = 2;\n```" },
                "inline": { "path": "src/app.ts", "to": 2 }, "created_on": "2026-01-03T02:00:00Z"
            }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/comments") => {
                let body = req.json();
                let created = json!({
                    "id": 503, "user": { "display_name": "Cloud User" },
                    "content": { "raw": body["content"]["raw"] },
                    "inline": body.get("inline").cloned().unwrap_or(Value::Null),
                    "parent": body.get("parent").cloned().unwrap_or(Value::Null),
                    "created_on": "2026-01-03T04:00:00Z"
                });
                (201, created.to_string())
            }
            ("PUT", "/2.0/repositories/acme/app/pullrequests/7/comments/501") => (200, json!({
                "id": 501, "user": { "display_name": "Bob" }, "content": { "raw": req.json()["content"]["raw"] },
                "created_on": "2026-01-03T02:00:00Z"
            }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/pullrequests/7/comments/501") => (204, "".to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/comments/501/resolve") => (200, "{}".to_string()),
            ("DELETE", "/2.0/repositories/acme/app/pullrequests/7/comments/501/resolve") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/commits") => (200, json!({ "values": [
                { "hash": "abc123", "message": "feat: add widget", "author": { "raw": "Alice <alice@example.test>" }, "date": "2026-01-02T00:00:00Z" }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/diffstat") => (200, json!({ "values": [
                { "status": "modified", "old": { "path": "src/app.ts" }, "new": { "path": "src/app.ts" }, "lines_added": 1, "lines_removed": 1 }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/diff") => (200, "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,2 +1,2 @@\n-const a = 0;\n+const a = 1;\n const b = 2;\n".to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/statuses") => (200, json!({ "values": [
                { "key": "ci/test", "name": "CI / test", "state": "SUCCESSFUL", "description": "passed", "url": "https://ci.test/1", "created_on": "2026-01-02T00:00:00Z" }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/mergeability/checks") => (200, json!({ "values": [
                { "type": "standard_merge_check", "name": "Tasks", "status": "PASSED", "required": true, "blocking": false }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/activity") => (200, json!({ "values": [
                { "id": 1, "approval": { "date": "2026-01-02T00:00:00Z" }, "user": { "display_name": "Bob" }, "created_on": "2026-01-02T00:00:00Z" },
                { "id": 2, "comment": { "content": { "raw": "Looks good" }, "inline": { "path": "src/app.ts", "to": 2 } }, "user": { "display_name": "Bob" }, "created_on": "2026-01-02T00:01:00Z" }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests/7/tasks") => (200, json!({ "values": [
                { "id": 901, "state": "OPEN", "content": { "raw": "Add tests" }, "creator": { "display_name": "Bob" }, "created_on": "2026-01-02T00:00:00Z" },
                { "id": 902, "state": "RESOLVED", "content": { "raw": "Document it" }, "creator": { "display_name": "Alice" }, "resolved_by": { "display_name": "Bob" }, "created_on": "2026-01-02T00:00:00Z" }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/tasks") => {
                let body = req.json();
                (201, json!({ "id": 903, "state": "OPEN", "content": body["content"], "creator": { "display_name": "Cloud User" }, "created_on": "2026-01-04T00:00:00Z" }).to_string())
            }
            ("PUT", "/2.0/repositories/acme/app/pullrequests/7/tasks/901") => {
                let body = req.json();
                (200, json!({ "id": 901, "state": body["state"], "content": { "raw": "Add tests" }, "creator": { "display_name": "Bob" }, "resolved_on": "2026-01-04T00:00:00Z", "resolved_by": { "display_name": "Cloud User" } }).to_string())
            }
            ("DELETE", "/2.0/repositories/acme/app/pullrequests/7/tasks/903") => (204, "".to_string()),
            ("PUT", "/2.0/repositories/acme/app/pullrequests/7") => {
                let body = req.json();
                let mut st = pr_state_c.lock().unwrap();
                if let Some(d) = body.get("draft").and_then(|v| v.as_bool()) { st.1 = d; }
                if let Some(s) = body.get("state").and_then(|v| v.as_str()) { st.0 = s.to_string(); }
                if let Some(list) = body.get("reviewers").and_then(|v| v.as_array()) {
                    st.2 = list.iter().map(|r| r["uuid"].as_str().unwrap_or("").to_string()).filter(|x| !x.is_empty()).collect();
                }
                (200, base_pr(&st.0, st.1, &st.2).to_string())
            }
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/decline") => {
                pr_state_c.lock().unwrap().0 = "DECLINED".into();
                (200, json!({ "state": "DECLINED" }).to_string())
            }
            ("DELETE", "/2.0/repositories/acme/app/pullrequests/7/approve") => (204, "".to_string()),
            ("DELETE", "/2.0/repositories/acme/app/pullrequests/7") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/src/srcsha/src/app.ts") => (200, file_content_c.clone()),
            ("GET", "/2.0/repositories/acme/app") => (200, json!({
                "uuid": "{repo-1}", "full_name": "acme/app", "name": "app", "slug": "app", "workspace": { "slug": "acme" },
                "links": { "clone": [{ "name": "https", "href": "https://bitbucket.org/acme/app.git" }], "html": { "href": "https://bitbucket.org/acme/app" } },
                "mainbranch": { "name": "main" }, "is_private": true, "description": "Demo app", "project": { "key": "PROJ", "name": "Project" }
            }).to_string()),
            ("GET", "/2.0/workspaces/acme/members") => (200, json!({ "values": [
                { "user": { "uuid": "{alice-uuid}", "nickname": "alice", "display_name": "Alice", "links": { "avatar": { "href": "https://a/alice" } } } },
                { "user": { "uuid": "{dave-uuid}", "nickname": "dave", "display_name": "Dave" } }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/default-reviewers") => (200, json!({ "values": [] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/effective-default-reviewers") => (200, json!({ "values": [] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/src") => (201, json!({ "commit": { "hash": "newsha" } }).to_string()),
            _ => {
                let _ = (full, query, m, p);
                (404, json!({ "error": { "message": format!("no mock route for {m} {}", req.path) } }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase6-bbcloud-pr");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket", "label": "Bitbucket Cloud", "baseUrl": server.url("/2.0"), "username": "cloudy", "token": "bb-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // Detail: inline comments threaded, suggestions, tasks, checks, mergeability checks and activity timeline.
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
    assert_eq!(detail["comments"][0]["body"], "General comment");
    assert_eq!(
        detail["reviewComments"].as_array().unwrap().len(),
        2,
        "inline comments: {}",
        detail["reviewComments"]
    );
    let threads = detail["reviewThreads"].as_array().unwrap();
    assert_eq!(threads.len(), 1, "threads: {}", detail["reviewThreads"]);
    assert_eq!(threads[0]["id"], "bb-thread-501");
    assert_eq!(threads[0]["path"], "src/app.ts");
    assert_eq!(threads[0]["line"], 2);
    assert_eq!(threads[0]["comments"].as_array().unwrap().len(), 2);
    assert_eq!(
        threads[0]["comments"][0]["suggestion"]["replacement"],
        "const fixed = 2;"
    );
    assert_eq!(threads[0]["comments"][1]["inReplyToId"], "501");
    assert_eq!(detail["tasks"].as_array().unwrap().len(), 2);
    assert_eq!(detail["unresolvedTaskCount"], 1);
    assert_eq!(detail["checks"][0]["name"], "CI / test");
    assert_eq!(detail["checksStatus"], "success");
    assert_eq!(detail["mergeChecks"][0]["name"], "Tasks");
    assert_eq!(detail["mergeable"], true);
    assert_eq!(detail["approvalsCount"], 1);
    assert_eq!(detail["reviewDecision"], "APPROVED");
    assert_eq!(detail["timeline"].as_array().unwrap().len(), 2);
    assert_eq!(detail["timeline"][0]["event"], "approved");
    assert_eq!(detail["timeline"][1]["event"], "commented");
    assert!(detail["files"][0]["patch"]
        .as_str()
        .unwrap()
        .contains("const a = 1"));
    assert_eq!(detail["commits"][0]["authorEmail"], "alice@example.test");

    // PR tasks create/complete/delete.
    let created_task = providers
        .invoke(
            "createPullRequestTask",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "content": "Ship it" }),
        )
        .unwrap();
    assert_eq!(created_task["id"], "903");
    assert_eq!(created_task["content"], "Ship it");
    let done_task = providers.invoke("updatePullRequestTask", &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "taskId": 901, "resolved": true })).unwrap();
    assert_eq!(done_task["state"], "resolved");
    assert_eq!(
        server
            .requests_matching("PUT", "/pullrequests/7/tasks/901")
            .pop()
            .unwrap()
            .json()["state"],
        "RESOLVED"
    );
    providers
        .invoke(
            "deletePullRequestTask",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "taskId": 903 }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/pullrequests/7/tasks/903"), 1);

    // Edit PR, close/decline, draft/ready, reopen.
    let updated = providers.invoke("updatePullRequest", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "title": "Renamed", "description": "New body", "baseBranch": "develop", "closeSourceBranch": false
    })).unwrap();
    assert_eq!(updated["number"], 7);
    let put = server
        .requests_matching("PUT", "/2.0/repositories/acme/app/pullrequests/7")
        .into_iter()
        .find(|r| r.json()["title"] == "Renamed")
        .unwrap();
    assert_eq!(put.json()["destination"]["branch"]["name"], "develop");
    assert_eq!(put.json()["close_source_branch"], false);
    let declined = providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "state": "closed" }),
        )
        .unwrap();
    assert_eq!(declined["state"], "closed");
    assert_eq!(server.count("POST", "/pullrequests/7/decline"), 1);
    providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "state": "draft" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("PUT", "/2.0/repositories/acme/app/pullrequests/7")
        .iter()
        .any(|r| r.json()["draft"] == true));
    let ready = providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "state": "ready" }),
        )
        .unwrap();
    assert_eq!(ready["draft"], false);
    providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "state": "open" }),
        )
        .unwrap();
    assert!(server
        .requests_matching("PUT", "/2.0/repositories/acme/app/pullrequests/7")
        .iter()
        .any(|r| r.json()["state"] == "OPEN"));

    // Inline comment create/reply/edit/delete/resolve.
    let inline = providers.invoke("createReviewComment", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "body": "New inline", "path": "src/app.ts", "line": 2, "startLine": 1, "side": "RIGHT"
    })).unwrap();
    assert_eq!(inline["id"], "503");
    let comment_post = server
        .requests_matching("POST", "/pullrequests/7/comments")
        .into_iter()
        .find(|r| r.json()["content"]["raw"] == "New inline")
        .unwrap();
    assert_eq!(comment_post.json()["inline"]["path"], "src/app.ts");
    assert_eq!(comment_post.json()["inline"]["to"], 2);
    assert_eq!(comment_post.json()["inline"]["start_to"], 1);
    let reply = providers.invoke("createReviewComment", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "body": "Thread reply", "path": "src/app.ts", "inReplyToId": 501
    })).unwrap();
    assert_eq!(reply["id"], "503");
    let reply_req = server
        .requests_matching("POST", "/pullrequests/7/comments")
        .into_iter()
        .find(|r| r.json()["content"]["raw"] == "Thread reply")
        .unwrap();
    assert_eq!(reply_req.json()["parent"]["id"], 501);
    let edited = providers.invoke("updateReviewComment", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "commentId": 501, "body": "Edited inline"
    })).unwrap();
    assert_eq!(edited["body"], "Edited inline");
    providers
        .invoke(
            "deleteReviewComment",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7, "commentId": 501 }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/pullrequests/7/comments/501"), 1);
    let resolved = providers.invoke("resolveReviewThread", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "threadId": "bb-thread-501", "resolved": true
    })).unwrap();
    assert_eq!(resolved["resolved"], true);
    assert_eq!(
        server.count("POST", "/pullrequests/7/comments/501/resolve"),
        1
    );
    let unresolved = providers.invoke("resolveReviewThread", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "threadId": "bb-thread-501", "resolved": false
    })).unwrap();
    assert_eq!(unresolved["resolved"], false);
    assert_eq!(
        server.count("DELETE", "/pullrequests/7/comments/501/resolve"),
        1
    );

    // Apply suggestion commits the file change through the Bitbucket Source API.
    let applied = providers
        .invoke(
            "applySuggestion",
            &json!({
                "id": id, "repoFullName": "acme/app", "number": 7, "commentId": 501
            }),
        )
        .unwrap();
    assert_eq!(applied["applied"], true);
    assert_eq!(applied["commitSha"], "newsha");
    let src_post = server
        .requests_matching("POST", "/2.0/repositories/acme/app/src")
        .pop()
        .unwrap();
    assert!(
        src_post.body.contains("const fixed = 2;"),
        "body: {}",
        src_post.body
    );
    assert!(
        src_post.body.contains("name=\"branch\"") && src_post.body.contains("feature/x"),
        "body: {}",
        src_post.body
    );

    // Reviewers updated through the PR update endpoint; dismiss removes approval.
    providers
        .invoke(
            "requestPullRequestReviewers",
            &json!({
                "id": id, "repoFullName": "acme/app", "number": 7, "reviewers": ["dave"]
            }),
        )
        .unwrap();
    let reviewer_put = server
        .requests_matching("PUT", "/2.0/repositories/acme/app/pullrequests/7")
        .into_iter()
        .find(|r| r.json().get("reviewers").is_some())
        .unwrap();
    let refs = reviewer_put.json()["reviewers"].as_array().unwrap().clone();
    assert!(
        refs.iter().any(|r| r["uuid"] == "{dave-uuid}"),
        "reviewers: {refs:?}"
    );
    providers
        .invoke(
            "removePullRequestReviewers",
            &json!({
                "id": id, "repoFullName": "acme/app", "number": 7, "reviewers": ["dave"]
            }),
        )
        .unwrap();
    let dismissed = providers.invoke("dismissReview", &json!({
        "id": id, "repoFullName": "acme/app", "number": 7, "reviewId": "{bob}", "message": "Re-requesting"
    })).unwrap();
    assert_eq!(dismissed["state"], "DISMISSED");
    assert_eq!(server.count("DELETE", "/pullrequests/7/approve"), 1);

    // Delete PR.
    let deleted = providers
        .invoke(
            "deletePullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 7 }),
        )
        .unwrap();
    assert_eq!(deleted["deleted"], true);
    assert_eq!(
        server.count("DELETE", "/2.0/repositories/acme/app/pullrequests/7"),
        1
    );
}

#[test]
fn phase6_bitbucket_cloud_repo_admin_access_downloads_and_search() {
    let server = MockServer::start(|req| {
        let raw_path = req.path.split('?').next().unwrap_or("").to_string();
        let path = raw_path.replace("%7B", "{").replace("%7D", "}");
        let full = req.path.as_str();
        let m = req.method.as_str();
        let p = path.as_str();
        match (m, p) {
            ("GET", "/2.0/user") => (200, json!({ "display_name": "Cloud User", "username": "cloudy" }).to_string()),
            ("GET", "/2.0/repositories") => (200, json!({ "values": [
                { "uuid": "{repo-1}", "full_name": "acme/app", "name": "app", "slug": "app", "workspace": { "slug": "acme" },
                  "links": { "clone": [{ "name": "https", "href": "https://bitbucket.org/acme/app.git" }], "html": { "href": "https://bitbucket.org/acme/app" } },
                  "mainbranch": { "name": "main" }, "is_private": true, "project": { "key": "PROJ", "name": "Project One" } }
            ] }).to_string()),
            ("GET", "/2.0/workspaces/acme/projects") => (200, json!({ "values": [
                { "uuid": "{proj-1}", "key": "PROJ", "name": "Project One", "description": "First", "is_private": true, "links": { "html": { "href": "https://bitbucket.org/acme/projects/PROJ" } } }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/newrepo") => (201, json!({
                "uuid": "{repo-new}", "full_name": "acme/newrepo", "name": "newrepo", "slug": "newrepo", "workspace": { "slug": "acme" },
                "links": { "clone": [{ "name": "https", "href": "https://bitbucket.org/acme/newrepo.git" }], "html": { "href": "https://bitbucket.org/acme/newrepo" } },
                "mainbranch": { "name": "main" }, "is_private": true, "project": { "key": "PROJ", "name": "Project One" }
            }).to_string()),
            ("POST", "/2.0/repositories/acme/app/forks") => (201, json!({
                "uuid": "{repo-fork}", "full_name": "acme/app-fork", "name": "app-fork", "slug": "app-fork", "workspace": { "slug": "acme" },
                "links": { "clone": [{ "name": "https", "href": "https://bitbucket.org/acme/app-fork.git" }], "html": { "href": "https://bitbucket.org/acme/app-fork" } },
                "mainbranch": { "name": "main" }, "is_private": true
            }).to_string()),
            ("PUT", "/2.0/repositories/acme/app") => (200, json!({
                "uuid": "{repo-1}", "full_name": "acme/app", "name": "app", "slug": "app", "workspace": { "slug": "acme" },
                "links": { "clone": [{ "name": "https", "href": "https://bitbucket.org/acme/app.git" }], "html": { "href": "https://bitbucket.org/acme/app" } },
                "mainbranch": { "name": "develop" }, "is_private": false, "description": "Updated", "language": "rust", "website": "https://app.test", "project": { "key": "PROJ", "name": "Project One" }
            }).to_string()),
            ("DELETE", "/2.0/repositories/acme/newrepo") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/pullrequests") => (200, json!({ "values": [
                { "id": 7, "title": "Searchable feature", "description": "body", "state": "OPEN", "draft": false,
                  "author": { "display_name": "Alice" }, "source": { "branch": { "name": "feature/x" } }, "destination": { "branch": { "name": "main" } },
                  "links": { "html": { "href": "https://bitbucket.org/acme/app/pull-requests/7" } },
                  "created_on": "2026-01-01T00:00:00Z", "updated_on": "2026-01-02T00:00:00Z" }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/default-reviewers") => (200, json!({ "values": [
                { "uuid": "{alice-uuid}", "display_name": "Alice", "nickname": "alice", "links": { "avatar": { "href": "https://a/alice" } } }
            ] }).to_string()),
            ("PUT", "/2.0/repositories/acme/app/default-reviewers/dave") => (200, json!({ "uuid": "{dave-uuid}", "display_name": "Dave", "nickname": "dave" }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/default-reviewers/dave") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/branch-restrictions") => (200, json!({ "values": [
                { "id": 11, "pattern": "main", "kind": "require_approvals_to_merge", "value": 2, "users": [{ "uuid": "{alice-uuid}", "display_name": "Alice" }], "groups": [{ "slug": "devs", "name": "Devs" }] }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/branch-restrictions") => (201, json!({ "id": 12, "pattern": req.json()["pattern"], "kind": req.json()["kind"], "value": req.json()["value"] }).to_string()),
            ("PUT", "/2.0/repositories/acme/app/branch-restrictions/11") => (200, json!({ "id": 11, "pattern": "main", "kind": "delete" }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/branch-restrictions/11") => (204, "".to_string()),
            ("GET", "/2.0/workspaces/acme/members") => (200, json!({ "values": [
                { "user": { "uuid": "{alice-uuid}", "nickname": "alice", "display_name": "Alice" } }
            ] }).to_string()),
            ("GET", "/2.0/workspaces/acme/groups") => (200, json!({ "values": [
                { "slug": "devs", "name": "Developers", "members": 3 }
            ] }).to_string()),
            ("GET", "/2.0/workspaces/acme/permissions/repositories") => (200, json!({ "values": [
                { "type": "repository_permission", "permission": "admin", "user": { "uuid": "{alice-uuid}", "display_name": "Alice" }, "repository": { "full_name": "acme/app", "name": "app" } }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/hooks") => (200, json!({ "values": [
                { "uuid": "{hook-1}", "description": "CI hook", "url": "https://ci.test/hook", "active": true, "events": ["repo:push"], "created_at": "2026-01-01T00:00:00Z" }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/hooks") => (201, json!({ "uuid": "{hook-2}", "description": req.json()["description"], "url": req.json()["url"], "active": true, "events": req.json()["events"] }).to_string()),
            ("PUT", "/2.0/repositories/acme/app/hooks/{hook-1}") => (200, json!({ "uuid": "{hook-1}", "description": "Updated hook", "url": "https://ci.test/hook2", "active": true, "events": ["repo:push"] }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/hooks/{hook-1}") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/deploy-keys") => (200, json!({ "values": [
                { "id": 21, "label": "CI key", "key": "ssh-ed25519 AAAA", "created_on": "2026-01-01T00:00:00Z" }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/deploy-keys") => (201, json!({ "id": 22, "label": req.json()["label"], "key": req.json()["key"] }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/deploy-keys/21") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/downloads") => (200, json!({ "values": [
                { "name": "app.zip", "size": 2048, "downloads": 5, "created_on": "2026-01-01T00:00:00Z", "user": { "display_name": "Alice" }, "links": { "self": { "href": "https://api.bitbucket.org/2.0/repositories/acme/app/downloads/app.zip" } } }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/downloads") => (201, json!({ "name": "build.zip", "size": 5, "downloads": 0, "created_on": "2026-01-02T00:00:00Z" }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/downloads/app.zip") => (204, "".to_string()),
            ("GET", "/2.0/users/cloudy/app-passwords") => (200, json!({ "values": [
                { "uuid": "{pw-1}", "label": "Laptop", "created_on": "2026-01-01T00:00:00Z", "last_used": "2026-01-02T00:00:00Z", "permissions": ["repository:read"] }
            ] }).to_string()),
            ("POST", "/2.0/users/cloudy/app-passwords") => (201, json!({
                "uuid": "{pw-2}", "label": req.json()["label"], "created_on": "2026-01-03T00:00:00Z", "permissions": req.json()["permissions"], "password": "super-secret"
            }).to_string()),
            ("DELETE", "/2.0/users/cloudy/app-passwords/{pw-1}") => (204, "".to_string()),
            ("GET", "/2.0/users/cloudy/ssh-keys") => (200, json!({ "values": [
                { "uuid": "{ssh-1}", "label": "Laptop", "key": "ssh-ed25519 AAAA", "fingerprint": "aa:bb", "created_on": "2026-01-01T00:00:00Z" }
            ] }).to_string()),
            ("POST", "/2.0/users/cloudy/ssh-keys") => (201, json!({
                "uuid": "{ssh-2}", "label": req.json()["label"], "key": req.json()["key"], "created_on": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("DELETE", "/2.0/users/cloudy/ssh-keys/{ssh-1}") => (204, "".to_string()),
            ("GET", "/2.0/users/cloudy/gpg-keys") => (200, json!({ "values": [
                { "uuid": "{gpg-1}", "key_id": "ABC123", "key": "-----BEGIN PGP PUBLIC KEY BLOCK-----", "fingerprint": "ff:ee", "created_on": "2026-01-01T00:00:00Z" }
            ] }).to_string()),
            ("POST", "/2.0/users/cloudy/gpg-keys") => (201, json!({
                "uuid": "{gpg-2}", "key_id": "DEF456", "key": req.json()["key"], "created_on": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("DELETE", "/2.0/users/cloudy/gpg-keys/{gpg-1}") => (204, "".to_string()),
            _ => {
                let _ = (full, m, p);
                (404, json!({ "error": { "message": format!("no mock route for {m} {}", req.path) } }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase6-bbcloud-admin");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket", "label": "Bitbucket Cloud", "baseUrl": server.url("/2.0"), "username": "cloudy", "token": "bb-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // Server-side PR listing query and sort params.
    let listed = providers.invoke("listPullRequestsPage", &json!({
        "id": id, "repoFullName": "acme/app", "state": "open", "search": "feature", "author": "alice", "headBranch": "feature/x", "draft": false,
        "sort": "comments", "direction": "desc", "page": 2, "perPage": 25
    })).unwrap();
    assert_eq!(
        listed["items"].as_array().unwrap().len(),
        1,
        "listed: {listed}"
    );
    let list_req = server
        .requests_matching("GET", "/2.0/repositories/acme/app/pullrequests")
        .pop()
        .unwrap();
    assert!(
        list_req.path.contains("pagelen=25") && list_req.path.contains("page=2"),
        "path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("q=")
            && list_req.path.contains("author.nickname")
            && list_req.path.contains("source.branch.name"),
        "path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("sort=-comment_count"),
        "path: {}",
        list_req.path
    );

    // Repository list includes project metadata; workspace projects list; repo create/fork/update/delete.
    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
    assert_eq!(repos[0]["projectKey"], "PROJ");
    assert_eq!(repos[0]["projectName"], "Project One");
    let projects = providers
        .invoke(
            "listWorkspaceProjects",
            &json!({ "id": id, "workspace": "acme" }),
        )
        .unwrap();
    assert_eq!(projects["items"][0]["key"], "PROJ");
    let created = providers.invoke("createRepository", &json!({
        "id": id, "organization": "acme", "name": "NewRepo", "description": "Fresh", "private": true, "projectKey": "PROJ"
    })).unwrap();
    assert_eq!(created["fullName"], "acme/newrepo");
    let create_req = server
        .requests_matching("POST", "/2.0/repositories/acme/newrepo")
        .pop()
        .unwrap();
    assert_eq!(create_req.json()["project"]["key"], "PROJ");
    let forked = providers.invoke("forkRepository", &json!({ "id": id, "repoFullName": "acme/app", "name": "app-fork", "organization": "acme" })).unwrap();
    assert_eq!(forked["fullName"], "acme/app-fork");
    assert_eq!(
        server
            .requests_matching("POST", "/2.0/repositories/acme/app/forks")
            .pop()
            .unwrap()
            .json()["workspace"]["slug"],
        "acme"
    );
    let updated = providers.invoke("updateRemoteRepository", &json!({
        "id": id, "repoFullName": "acme/app", "description": "Updated", "homepage": "https://app.test", "language": "rust",
        "private": false, "defaultBranch": "develop", "projectKey": "PROJ", "forkPolicy": "no_public_forks"
    })).unwrap();
    assert_eq!(updated["defaultBranch"], "develop");
    let upd_req = server
        .requests_matching("PUT", "/2.0/repositories/acme/app")
        .pop()
        .unwrap();
    assert_eq!(upd_req.json()["website"], "https://app.test");
    assert_eq!(upd_req.json()["mainbranch"]["name"], "develop");
    assert_eq!(upd_req.json()["forking_mode"], "no_public_forks");
    providers
        .invoke(
            "deleteRepository",
            &json!({ "id": id, "repoFullName": "acme/newrepo" }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/2.0/repositories/acme/newrepo"), 1);

    // Default reviewers.
    let revs = providers
        .invoke(
            "listDefaultReviewers",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(revs["items"][0]["login"], "Alice");
    let added_rev = providers
        .invoke(
            "addDefaultReviewer",
            &json!({ "id": id, "repoFullName": "acme/app", "username": "dave" }),
        )
        .unwrap();
    assert_eq!(added_rev["uuid"], "{dave-uuid}");
    providers
        .invoke(
            "removeDefaultReviewer",
            &json!({ "id": id, "repoFullName": "acme/app", "username": "dave" }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/default-reviewers/dave"), 1);

    // Branch restrictions.
    let rules = providers
        .invoke(
            "listBranchRestrictions",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(rules["items"][0]["id"], "11");
    assert_eq!(rules["items"][0]["users"][0]["displayName"], "Alice");
    let saved_rule = providers.invoke("saveBranchRestriction", &json!({
        "id": id, "repoFullName": "acme/app", "pattern": "release/*", "kind": "require_passing_builds_to_merge", "value": 1, "users": ["{alice-uuid}"], "groups": ["devs"]
    })).unwrap();
    assert_eq!(saved_rule["id"], "12");
    let rule_req = server
        .requests_matching("POST", "/branch-restrictions")
        .pop()
        .unwrap();
    assert_eq!(rule_req.json()["users"][0]["uuid"], "{alice-uuid}");
    assert_eq!(rule_req.json()["groups"][0]["slug"], "devs");
    providers.invoke("saveBranchRestriction", &json!({
        "id": id, "repoFullName": "acme/app", "restrictionId": 11, "pattern": "main", "kind": "delete"
    })).unwrap();
    providers
        .invoke(
            "deleteBranchRestriction",
            &json!({ "id": id, "repoFullName": "acme/app", "restrictionId": 11 }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/branch-restrictions/11"), 1);

    // Workspace members, groups and permissions.
    let members = providers
        .invoke(
            "listWorkspaceMembers",
            &json!({ "id": id, "workspace": "acme" }),
        )
        .unwrap();
    assert_eq!(members["items"][0]["login"], "Alice");
    let groups = providers
        .invoke(
            "listWorkspaceGroups",
            &json!({ "id": id, "workspace": "acme" }),
        )
        .unwrap();
    assert_eq!(groups["items"][0]["slug"], "devs");
    let perms = providers
        .invoke(
            "listWorkspacePermissions",
            &json!({ "id": id, "workspace": "acme" }),
        )
        .unwrap();
    assert_eq!(perms["items"][0]["permission"], "admin");
    assert_eq!(perms["items"][0]["repository"]["fullName"], "acme/app");

    // Webhooks and deploy keys.
    let hooks = providers
        .invoke(
            "listWebhooks",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(hooks["items"][0]["id"], "{hook-1}");
    assert_eq!(hooks["items"][0]["config"]["url"], "https://ci.test/hook");
    let saved_hook = providers.invoke("saveWebhook", &json!({
        "id": id, "repoFullName": "acme/app", "name": "New hook", "events": ["push", "pull_request"], "active": true,
        "config": { "url": "https://ci.test/new" }
    })).unwrap();
    assert_eq!(saved_hook["id"], "{hook-2}");
    let hook_req = server
        .requests_matching("POST", "/2.0/repositories/acme/app/hooks")
        .pop()
        .unwrap();
    assert!(hook_req.json()["events"]
        .as_array()
        .unwrap()
        .contains(&json!("repo:push")));
    assert!(hook_req.json()["events"]
        .as_array()
        .unwrap()
        .contains(&json!("pullrequest:created")));
    providers.invoke("saveWebhook", &json!({
        "id": id, "repoFullName": "acme/app", "hookId": "{hook-1}", "name": "Updated hook", "config": { "url": "https://ci.test/hook2" }
    })).unwrap();
    providers
        .invoke(
            "deleteWebhook",
            &json!({ "id": id, "repoFullName": "acme/app", "hookId": "{hook-1}" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/2.0/repositories/acme/app/hooks/")
            .len(),
        1
    );
    let keys = providers
        .invoke(
            "listDeployKeys",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(keys["items"][0]["title"], "CI key");
    assert_eq!(keys["items"][0]["readOnly"], true);
    let added_key = providers.invoke("addDeployKey", &json!({ "id": id, "repoFullName": "acme/app", "title": "New key", "key": "ssh-rsa AAAA" })).unwrap();
    assert_eq!(added_key["id"], "22");
    providers
        .invoke(
            "removeDeployKey",
            &json!({ "id": id, "repoFullName": "acme/app", "keyId": 21 }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/deploy-keys/21"), 1);

    // Downloads list/upload/delete.
    let downloads = providers
        .invoke(
            "listRepositoryDownloads",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(downloads["items"][0]["name"], "app.zip");
    let b64 = base64::engine::general_purpose::STANDARD.encode(b"hello");
    let uploaded = providers
        .invoke(
            "uploadRepositoryDownload",
            &json!({
                "id": id, "repoFullName": "acme/app", "name": "build.zip", "dataBase64": b64
            }),
        )
        .unwrap();
    assert_eq!(uploaded["name"], "build.zip");
    assert!(server
        .requests_matching("POST", "/downloads")
        .pop()
        .unwrap()
        .body
        .contains("name=\"files\""));
    providers
        .invoke(
            "deleteRepositoryDownload",
            &json!({ "id": id, "repoFullName": "acme/app", "filename": "app.zip" }),
        )
        .unwrap();
    assert_eq!(server.count("DELETE", "/downloads/app.zip"), 1);

    // App passwords, SSH keys and GPG keys list/create/revoke.
    let passwords = providers
        .invoke(
            "listAppPasswords",
            &json!({ "id": id, "username": "cloudy" }),
        )
        .unwrap();
    assert_eq!(passwords["items"][0]["label"], "Laptop");
    let created_pw = providers
        .invoke(
            "createAppPassword",
            &json!({
                "id": id, "name": "AtlasGit laptop", "scopes": "repository:read pullrequest:read"
            }),
        )
        .unwrap();
    assert_eq!(created_pw["uuid"], "{pw-2}");
    assert_eq!(created_pw["password"], "super-secret");
    assert_eq!(
        server
            .requests_matching("POST", "/users/cloudy/app-passwords")
            .pop()
            .unwrap()
            .json()["permissions"],
        json!(["repository:read", "pullrequest:read"])
    );
    providers
        .invoke(
            "deleteAppPassword",
            &json!({ "id": id, "username": "cloudy", "passwordId": "{pw-1}" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/users/cloudy/app-passwords/")
            .len(),
        1
    );

    let ssh_keys = providers
        .invoke("listUserSshKeys", &json!({ "id": id }))
        .unwrap();
    assert_eq!(ssh_keys["items"][0]["label"], "Laptop");
    let added_ssh = providers
        .invoke(
            "addUserSshKey",
            &json!({ "id": id, "label": "Desktop", "key": "ssh-rsa BBBB" }),
        )
        .unwrap();
    assert_eq!(added_ssh["uuid"], "{ssh-2}");
    providers
        .invoke(
            "deleteUserSshKey",
            &json!({ "id": id, "keyUuid": "{ssh-1}" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/users/cloudy/ssh-keys/")
            .len(),
        1
    );

    let gpg_keys = providers
        .invoke("listUserGpgKeys", &json!({ "id": id }))
        .unwrap();
    assert_eq!(gpg_keys["items"][0]["keyId"], "ABC123");
    let added_gpg = providers
        .invoke(
            "addUserGpgKey",
            &json!({ "id": id, "key": "-----BEGIN PGP PUBLIC KEY BLOCK-----\nKEY" }),
        )
        .unwrap();
    assert_eq!(added_gpg["uuid"], "{gpg-2}");
    providers
        .invoke(
            "deleteUserGpgKey",
            &json!({ "id": id, "keyUuid": "{gpg-1}" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/users/cloudy/gpg-keys/")
            .len(),
        1
    );
}

#[test]
fn phase6_bitbucket_cloud_pipelines_full_flow() {
    let server = MockServer::start(|req| {
        let raw_path = req.path.split('?').next().unwrap_or("").to_string();
        let path = raw_path.replace("%7B", "{").replace("%7D", "}");
        let full = req.path.as_str();
        let m = req.method.as_str();
        let p = path.as_str();
        match (m, p) {
            ("GET", "/2.0/user") => (200, json!({ "display_name": "Cloud User", "username": "cloudy" }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines") => (200, json!({ "values": [
                { "uuid": "{pipe-1}", "build_number": 12,
                  "target": { "ref_type": "branch", "ref_name": "main", "commit": { "hash": "abc" } },
                  "trigger": { "name": "PIPELINE" }, "creator": { "display_name": "Alice" },
                  "state": { "name": "COMPLETED", "result": { "name": "SUCCESSFUL" } },
                  "created_on": "2026-01-01T00:00:00Z", "completed_on": "2026-01-01T00:01:00Z", "build_seconds_used": 60,
                  "links": { "html": { "href": "https://bitbucket.org/acme/app/pipelines/results/12" } } },
                { "uuid": "{pipe-2}", "build_number": 13,
                  "target": { "ref_type": "branch", "ref_name": "feature/x" },
                  "state": { "name": "IN_PROGRESS" }, "created_on": "2026-01-02T00:00:00Z" }
            ], "next": "https://api.bitbucket.org/2.0/repositories/acme/app/pipelines?page=2" }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pipelines") => {
                let body = req.json();
                (201, json!({ "uuid": "{pipe-3}", "build_number": 14, "target": body["target"], "state": { "name": "PENDING" }, "created_on": "2026-01-03T00:00:00Z" }).to_string())
            }
            ("GET", "/2.0/repositories/acme/app/pipelines/{pipe-1}") => (200, json!({
                "uuid": "{pipe-1}", "build_number": 12, "target": { "ref_type": "branch", "ref_name": "main" },
                "state": { "name": "COMPLETED", "result": { "name": "SUCCESSFUL" } }, "created_on": "2026-01-01T00:00:00Z"
            }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines/{pipe-1}/steps") => (200, json!({ "values": [
                { "uuid": "{step-1}", "name": "Build", "state": { "name": "COMPLETED", "result": { "name": "SUCCESSFUL" } }, "duration_in_seconds": 30 }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines/{pipe-1}/steps/{step-1}/log") => (200, "line one\nline two\n".to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines/{pipe-1}/steps/{step-1}/test_reports") => (200, json!({ "total": 1, "passed": 1, "failed": 0 }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines/{pipe-1}/steps/{step-1}/test_reports/test_cases") => (200, json!({ "values": [
                { "name": "test_ok", "status": "passed" }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines/{pipe-1}/steps/{step-1}/artifacts") => (200, json!({ "values": [
                { "name": "coverage.xml", "path": "reports/coverage.xml", "size": 120, "links": { "self": { "href": "https://api.bitbucket.org/artifacts/coverage.xml" } }, "created_on": "2026-01-01T00:00:00Z" }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pipelines/{pipe-2}/stopPipeline") => (200, json!({ "state": "STOPPED" }).to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines_config/variables") => (200, json!({ "values": [
                { "uuid": "{var-1}", "key": "DEPLOY_ENV", "value": "staging", "secured": false, "created_on": "2026-01-01T00:00:00Z" },
                { "uuid": "{var-2}", "key": "SECRET_TOKEN", "value": null, "secured": true }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pipelines_config/variables") => (201, json!({ "uuid": "{var-3}", "key": req.json()["key"], "value": req.json()["value"], "secured": req.json()["secured"] }).to_string()),
            ("PUT", "/2.0/repositories/acme/app/pipelines_config/variables/{var-1}") => (200, json!({ "uuid": "{var-1}", "key": "DEPLOY_ENV", "value": req.json()["value"], "secured": false }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/pipelines_config/variables/{var-1}") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines_config/schedules") => (200, json!({ "values": [
                { "uuid": "{sched-1}", "enabled": true, "cron_pattern": "0 0 * * *", "target": { "ref_name": "main" } }
            ] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pipelines_config/schedules") => (201, json!({ "uuid": "{sched-2}", "enabled": true, "cron_pattern": req.json()["cron_pattern"] }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/pipelines_config/schedules/{sched-1}") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines-config/caches") => (200, json!({ "values": [
                { "uuid": "{cache-1}", "name": "node-modules", "key_hash": "abc", "path": "node_modules", "size": 2048, "created_on": "2026-01-01T00:00:00Z" }
            ] }).to_string()),
            ("DELETE", "/2.0/repositories/acme/app/pipelines-config/caches/{cache-1}") => (204, "".to_string()),
            ("GET", "/2.0/repositories/acme/app/pipelines_config/ssh/key_pair") => (200, json!({
                "uuid": "{ssh-1}", "public_key": "ssh-rsa AAAAB3Nza", "fingerprint": "aa:bb", "comment": "pipelines"
            }).to_string()),
            ("PUT", "/2.0/repositories/acme/app/pipelines_config/ssh/key_pair") => (200, json!({
                "uuid": "{ssh-1}", "public_key": "ssh-rsa NEWKEY", "fingerprint": "cc:dd"
            }).to_string()),
            ("GET", "/2.0/repositories/acme/app/deployments_config/environments") => (200, json!({ "values": [
                { "uuid": "{env-1}", "name": "Staging", "environment_type": { "uuid": "{etype-1}", "name": "Staging", "rank": 1 }, "lock": { "name": "unlocked" }, "rank": 1 }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/deployments") => (200, json!({ "values": [
                { "uuid": "{dep-1}", "state": { "name": "DEPLOYED", "label": "Deployed" }, "phase": { "name": "RESTART" },
                  "environment": { "uuid": "{env-1}", "name": "Staging" }, "created_on": "2026-01-02T00:00:00Z", "updated_on": "2026-01-02T00:01:00Z",
                  "links": { "html": { "href": "https://bitbucket.org/acme/app/deployments/dep-1" } } }
            ] }).to_string()),
            _ => {
                let _ = (full, m, p);
                (404, json!({ "error": { "message": format!("no mock route for {m} {}", req.path) } }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase6-bbcloud-pipelines");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket", "label": "Bitbucket Cloud", "baseUrl": server.url("/2.0"), "username": "cloudy", "token": "bb-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // List, filter and paginate pipeline runs.
    let runs = providers.invoke("listPipelines", &json!({ "id": id, "repoFullName": "acme/app", "page": 1, "perPage": 2, "branch": "main" })).unwrap();
    assert_eq!(runs["items"].as_array().unwrap().len(), 2);
    assert_eq!(runs["hasMore"], true);
    assert_eq!(runs["items"][0]["status"], "successful");
    assert_eq!(runs["items"][1]["status"], "running");
    let list_req = server
        .requests_matching("GET", "/2.0/repositories/acme/app/pipelines")
        .pop()
        .unwrap();
    assert!(
        list_req.path.contains("pagelen=2") && list_req.path.contains("target.ref_name=main"),
        "path: {}",
        list_req.path
    );
    let stopped = providers
        .invoke(
            "stopPipeline",
            &json!({ "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-2}" }),
        )
        .unwrap();
    assert_eq!(stopped["stopped"], true);
    assert_eq!(server.requests_matching("POST", "/stopPipeline").len(), 1);
    let triggered = providers
        .invoke(
            "triggerPipeline",
            &json!({
                "id": id, "repoFullName": "acme/app", "branch": "main", "selectorPattern": "Deploy",
                "variables": [{ "key": "ENV", "value": "prod", "secured": true }]
            }),
        )
        .unwrap();
    assert_eq!(triggered["uuid"], "{pipe-3}");
    assert_eq!(triggered["status"], "pending");
    let trigger_req = server
        .requests_matching("POST", "/2.0/repositories/acme/app/pipelines")
        .pop()
        .unwrap();
    assert_eq!(trigger_req.json()["target"]["ref_name"], "main");
    assert_eq!(
        trigger_req.json()["target"]["selector"]["pattern"],
        "Deploy"
    );
    assert_eq!(trigger_req.json()["variables"][0]["key"], "ENV");

    // Pipeline detail with steps, per-step log and test report.
    let detail = providers
        .invoke(
            "getPipeline",
            &json!({ "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-1}" }),
        )
        .unwrap();
    assert_eq!(detail["buildNumber"], 12);
    assert_eq!(detail["steps"][0]["name"], "Build");
    let steps = providers
        .invoke(
            "listPipelineSteps",
            &json!({ "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-1}" }),
        )
        .unwrap();
    assert_eq!(steps["items"][0]["status"], "successful");
    let log = providers.invoke("getPipelineStepLog", &json!({
        "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-1}", "stepUuid": "{step-1}"
    })).unwrap();
    assert!(log["log"].as_str().unwrap().contains("line two"));
    let report = providers.invoke("getPipelineTestReport", &json!({
        "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-1}", "stepUuid": "{step-1}"
    })).unwrap();
    assert_eq!(report["report"]["passed"], 1);
    assert_eq!(report["testCases"][0]["name"], "test_ok");
    let artifacts = providers.invoke("listPipelineArtifacts", &json!({
        "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-1}", "stepUuid": "{step-1}"
    })).unwrap();
    assert_eq!(artifacts["items"][0]["name"], "coverage.xml");
    assert_eq!(artifacts["items"][0]["size"], 120);
    let rerun = providers
        .invoke(
            "rerunPipeline",
            &json!({ "id": id, "repoFullName": "acme/app", "pipelineUuid": "{pipe-1}" }),
        )
        .unwrap();
    assert_eq!(rerun["uuid"], "{pipe-3}");
    let rerun_req = server
        .requests_matching("POST", "/2.0/repositories/acme/app/pipelines")
        .pop()
        .unwrap();
    assert_eq!(rerun_req.json()["target"]["ref_name"], "main");

    // Variables CRUD.
    let vars = providers
        .invoke(
            "listPipelineVariables",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(vars["items"][0]["key"], "DEPLOY_ENV");
    assert_eq!(vars["items"][0]["value"], "staging");
    assert_eq!(vars["items"][1]["value"], Value::Null);
    let saved_var = providers.invoke("savePipelineVariable", &json!({
        "id": id, "repoFullName": "acme/app", "key": "NEW_VAR", "value": "abc", "secured": true
    })).unwrap();
    assert_eq!(saved_var["uuid"], "{var-3}");
    assert_eq!(saved_var["value"], Value::Null);
    providers.invoke("savePipelineVariable", &json!({
        "id": id, "repoFullName": "acme/app", "variableUuid": "{var-1}", "key": "DEPLOY_ENV", "value": "prod"
    })).unwrap();
    providers
        .invoke(
            "deletePipelineVariable",
            &json!({ "id": id, "repoFullName": "acme/app", "variableUuid": "{var-1}" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/pipelines_config/variables/")
            .len(),
        1
    );

    // Schedules, caches, SSH key pair, deployment environments and deployment history.
    let schedules = providers
        .invoke(
            "listPipelineSchedules",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(schedules["items"][0]["uuid"], "{sched-1}");
    let new_sched = providers
        .invoke(
            "createPipelineSchedule",
            &json!({
                "id": id, "repoFullName": "acme/app", "cronPattern": "0 6 * * 1", "branch": "main"
            }),
        )
        .unwrap();
    assert_eq!(new_sched["uuid"], "{sched-2}");
    providers
        .invoke(
            "deletePipelineSchedule",
            &json!({ "id": id, "repoFullName": "acme/app", "scheduleUuid": "{sched-1}" }),
        )
        .unwrap();
    let caches = providers
        .invoke(
            "listPipelineCaches",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(caches["items"][0]["name"], "node-modules");
    providers
        .invoke(
            "deletePipelineCache",
            &json!({ "id": id, "repoFullName": "acme/app", "cacheUuid": "{cache-1}" }),
        )
        .unwrap();
    let ssh = providers
        .invoke(
            "getPipelineSshKey",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(ssh["publicKey"], "ssh-rsa AAAAB3Nza");
    let rotated = providers
        .invoke(
            "updatePipelineSshKey",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(rotated["publicKey"], "ssh-rsa NEWKEY");
    let envs = providers
        .invoke(
            "listDeploymentEnvironments",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(envs["items"][0]["name"], "Staging");
    let deps = providers
        .invoke(
            "listDeploymentHistory",
            &json!({ "id": id, "repoFullName": "acme/app", "environmentUuid": "{env-1}" }),
        )
        .unwrap();
    assert_eq!(deps["items"][0]["state"], "DEPLOYED");
    assert!(server
        .requests_matching("GET", "/deployments")
        .pop()
        .unwrap()
        .path
        .contains("environment_uuid=%7Benv-1%7D"));
}

#[test]
fn phase2_phase4_audit_github_required_approvals_pagination_and_attachment() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let query = req.path.split('?').nth(1).unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester" }).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8") => (200, json!({
                "id": 801, "node_id": "PR_NODE_8", "number": 8, "title": "Audited PR", "body": "Body", "state": "open", "draft": false,
                "user": { "login": "alice" },
                "head": { "ref": "feature/x", "sha": "headsha", "repo": { "full_name": "acme/app" } },
                "base": { "ref": "main", "sha": "basesha" },
                "html_url": "https://github.com/acme/app/pull/8",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z"
            }).to_string()),
            ("GET", "/api/repos/acme/app/issues/8/comments") => {
                if query.contains("page=2") {
                    (200, json!([{ "id": 201, "user": { "login": "bob" }, "body": "Second page", "created_at": "2026-01-02T00:00:00Z" }]).to_string())
                } else {
                    let items: Vec<Value> = (0..100).map(|i| json!({
                        "id": i + 1, "user": { "login": "alice" }, "body": format!("Comment {i}"), "created_at": "2026-01-01T00:00:00Z"
                    })).collect();
                    (200, json!(items).to_string())
                }
            }
            ("GET", "/api/repos/acme/app/pulls/8/reviews") => (200, json!([
                { "id": 701, "node_id": "PRR_1", "user": { "login": "bob" }, "state": "APPROVED", "body": "LGTM", "submitted_at": "2026-01-02T00:00:00Z" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/commits") => (200, json!([
                { "sha": "headsha", "commit": { "message": "Commit", "author": { "name": "alice" } } }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/files") => (200, json!([
                { "filename": "src/app.ts", "status": "modified", "additions": 1, "deletions": 0, "patch": "@@ -1 +1 @@\n-old\n+new" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/pulls/8/comments") => (200, "[]".to_string()),
            ("GET", "/api/repos/acme/app/issues/8/timeline") => (200, "[]".to_string()),
            ("GET", "/api/repos/acme/app/commits/headsha/check-runs") => (200, json!({ "check_runs": [
                { "id": 1, "name": "lint", "status": "completed", "conclusion": "success" }
            ] }).to_string()),
            ("GET", "/api/repos/acme/app/commits/headsha/status") => (200, json!({ "state": "success", "statuses": [] }).to_string()),
            ("GET", "/api/repos/acme/app/branches/main/protection") => (200, json!({
                "required_pull_request_reviews": { "required_approving_review_count": 2 },
                "required_status_checks": { "strict": true, "contexts": ["build"] }
            }).to_string()),
            ("POST", "/api/graphql") => (200, json!({ "data": { "repository": { "pullRequest": {
                "id": "PR_NODE_8", "isDraft": false, "reviewDecision": "REVIEW_REQUIRED", "mergeStateStatus": "BLOCKED", "mergeable": true,
                "isInMergeQueue": false, "autoMergeRequest": null, "mergeQueueEntry": null,
                "projectItems": { "nodes": [] }, "closingIssuesReferences": { "nodes": [] }, "reviewThreads": { "nodes": [] }
            } } } }).to_string()),
            ("GET", "/api/repos/acme/app") => (200, json!({ "default_branch": "main" }).to_string()),
            ("PUT", "/api/repos/acme/app/contents/.github/atlasgit-attachments/attachment.png") => (404, "{}".to_string()),
            ("GET", "/api/repos/acme/app/labels") => (200, "[]".to_string()),
            _ if m == "PUT" && p.starts_with("/api/repos/acme/app/contents/") => (201, json!({
                "content": { "path": ".github/atlasgit-attachments/123-file.png", "download_url": "https://raw.example.test/acme/app/main/attachments/file.png" },
                "commit": { "sha": "attachmentsha" }
            }).to_string()),
            _ => {
                let _ = (m, p);
                (404, json!({ "message": format!("no route {m} {}", req.path) }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase2-4-audit");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    let detail = providers
        .invoke(
            "getPullRequest",
            &json!({ "id": id, "repoFullName": "acme/app", "number": 8 }),
        )
        .unwrap();
    assert_eq!(
        detail["comments"].as_array().unwrap().len(),
        101,
        "comments should paginate past 100: {}",
        detail["comments"].as_array().unwrap().len()
    );
    assert_eq!(detail["comments"][100]["body"], "Second page");
    assert_eq!(detail["approvalsCount"], 1);
    assert_eq!(detail["requiredApprovals"], 2);
    assert_eq!(detail["requiredStatusChecks"]["contexts"], json!(["build"]));
    assert_eq!(detail["requiredStatusChecks"]["strict"], true);
    let reasons = detail["mergeabilityReasons"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|x| x.as_str())
        .collect::<Vec<_>>()
        .join(" | ");
    assert!(
        reasons.contains("2 approvals required (1 so far)"),
        "reasons: {reasons}"
    );
    assert!(
        reasons.contains("Missing required status check: build"),
        "reasons: {reasons}"
    );

    // GitHub attachment upload via Contents API succeeds and returns markdown with download URL.
    let b64 = base64::engine::general_purpose::STANDARD.encode(b"png-bytes");
    let uploaded = providers.invoke("uploadCommentAttachment", &json!({
        "id": id, "repoFullName": "acme/app", "dataBase64": b64, "name": "file.png", "contentType": "image/png"
    })).unwrap();
    assert_eq!(
        uploaded["markdown"],
        "![file.png](https://raw.example.test/acme/app/main/attachments/file.png)"
    );
    assert!(uploaded["path"]
        .as_str()
        .unwrap()
        .starts_with(".github/atlasgit-attachments/"));
    let put = server.requests_matching("PUT", "/contents/").pop().unwrap();
    assert_eq!(put.json()["branch"], "main");
}
