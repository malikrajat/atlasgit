#![recursion_limit = "512"]
mod common;

use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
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

fn dc_pr() -> Value {
    json!({
        "id": 12, "version": 5, "title": "DC feature", "description": "Original description", "state": "OPEN", "draft": false,
        "author": { "user": { "name": "alice", "displayName": "Alice" } },
        "reviewers": [
            { "user": { "name": "bob", "displayName": "Bob" }, "approved": true, "status": "APPROVED" },
            { "user": { "name": "carol", "displayName": "Carol" }, "approved": false, "status": "NEEDS_WORK" }
        ],
        "fromRef": { "id": "refs/heads/feature/x", "displayId": "feature/x", "latestCommit": "abc123" },
        "toRef": { "id": "refs/heads/main", "displayId": "main", "latestCommit": "def456" },
        "project": { "key": "PROJ", "name": "Project" },
        "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/app/pull-requests/12" }] },
        "createdDate": 1767225600000i64, "updatedDate": 1767229200000i64,
        "open": true
    })
}

#[test]
fn phase3_bitbucket_datacenter_pr_collaboration_checks_and_mutations() {
    let server = MockServer::start(|req| {
        let full = req.path.as_str();
        let raw_path = full.split('?').next().unwrap_or("").to_string();
        let query = full.split('?').nth(1).unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = raw_path.as_str();
        match (m, p) {
            ("GET", "/rest/api/1.0/users") => (200, json!({ "values": [{ "name": "tester", "displayName": "Tester", "id": 1 }], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12") => (200, dc_pr().to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/activities") => (200, json!({ "values": [
                {
                    "id": 1, "action": "COMMENTED", "user": { "displayName": "Alice" }, "createdDate": 1767225600000i64,
                    "comment": { "id": 100, "text": "General comment", "author": { "displayName": "Carol" }, "createdDate": 1767225600000i64, "severity": "NORMAL", "state": "OPEN", "version": 1 },
                    "commentComments": [
                        { "id": 501, "text": "Fix line:\n\n```suggestion\nconst fixed = 2;\n```", "author": { "displayName": "Bob" }, "createdDate": 1767225700000i64,
                          "anchor": { "path": "src/app.ts", "line": 2, "lineType": "ADDED", "fileType": "TO" }, "severity": "NORMAL", "state": "OPEN", "version": 3,
                          "comments": [
                              { "id": 502, "text": "Reply", "parent": { "id": 501 }, "author": { "displayName": "Alice" }, "createdDate": 1767225800000i64,
                                "anchor": { "path": "src/app.ts", "line": 2, "lineType": "ADDED", "fileType": "TO" }, "severity": "NORMAL", "state": "OPEN", "version": 1 }
                          ] }
                    ]
                },
                { "id": 2, "action": "APPROVED", "user": { "displayName": "Bob" }, "createdDate": 1767225900000i64 }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/commits") => (200, json!({ "values": [
                { "id": "abc123", "displayId": "abc123", "message": "feat: add widget", "author": { "name": "Bob", "emailAddress": "bob@example.test", "displayName": "Bob" }, "authorTimestamp": 1767225600000i64, "parents": [{ "id": "def456" }] }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/changes") => (200, json!({ "values": [
                { "type": "MODIFY", "path": { "toString": "src/app.ts" }, "srcPath": { "toString": "src/app.ts" } }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/diff") => (200, "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1,2 +1,2 @@\n-const a = 0;\n+const a = 1;\n const b = 2;\n".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/commits/abc123/builds") => (200, json!({ "values": [
                { "key": "ci/test", "name": "CI / test", "state": "SUCCESSFUL", "description": "passed", "url": "https://ci.test/1", "dateAdded": 1767225600000i64, "lastUpdated": 1767225700000i64 }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/blocker-comments") => (200, json!({ "values": [
                { "id": 901, "text": "Add tests", "state": "OPEN", "severity": "BLOCKER", "version": 2, "author": { "displayName": "Bob" }, "createdDate": 1767225600000i64 },
                { "id": 902, "text": "Document it", "state": "RESOLVED", "severity": "BLOCKER", "version": 1, "author": { "displayName": "Alice" }, "resolvedBy": { "displayName": "Bob" }, "createdDate": 1767225600000i64 }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/merge") => (200, json!({ "canMerge": false, "conflicted": true, "vetoes": [{ "summaryMessage": "Build required", "detailedMessage": "Need green build" }] }).to_string()),
            ("GET", "/rest/required-builds/latest/projects/PROJ/repos/app/conditions") => (200, json!({ "values": [{ "id": 1, "buildParentKeys": ["ci/build"] }], "isLastPage": true }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12") => (200, "{}".to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/decline") => (200, "{}".to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/comments") => (201, json!({
                "id": 700, "text": req.json()["text"], "author": { "displayName": "Tester" }, "createdDate": 1767226000000i64, "version": 1,
                "anchor": req.json().get("anchor").cloned().unwrap_or(Value::Null)
            }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/comments/501") => (200, json!({ "id": 501, "text": "Fix line", "version": 3, "author": { "displayName": "Bob" }, "createdDate": 1767225700000i64 }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/comments/501") => (200, json!({ "id": 501, "text": req.json()["text"], "version": 4, "author": { "displayName": "Bob" }, "createdDate": 1767225700000i64 }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/comments/501") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/blocker-comments/901") => (200, json!({ "id": 901, "text": "Add tests", "state": "OPEN", "version": 2 }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/blocker-comments/901") => (200, json!({ "id": 901, "text": "Add tests", "state": req.json()["state"], "version": 3, "author": { "displayName": "Bob" }, "createdDate": 1767225600000i64 }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/blocker-comments") => (201, json!({ "id": 903, "text": req.json()["text"], "state": "OPEN", "version": 1, "author": { "displayName": "Tester" }, "createdDate": 1767226000000i64 }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/blocker-comments/903") => (204, "".to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/approve") => (204, "".to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/merge") => (200, "{}".to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/auto-merge") => (200, "{}".to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/auto-merge") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/commits/abc123") => (200, json!({
                "id": "abc123", "message": "feat: add widget", "author": { "name": "Bob", "emailAddress": "bob@example.test" }, "authorTimestamp": 1767225600000i64,
                "committer": { "name": "Bob" }, "committerTimestamp": 1767225600000i64, "parents": []
            }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/commits/abc123/diff") => (200, "diff --git a/src/app.ts b/src/app.ts\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -1 +1 @@\n-const a = 0;\n+const a = 1;\n".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests") => (200, json!({ "values": [
                { "id": 12, "version": 5, "title": "Searchable DC feature", "description": "body", "state": "OPEN", "draft": false,
                  "author": { "user": { "name": "alice", "displayName": "Alice" } },
                  "reviewers": [{ "user": { "name": "bob", "displayName": "Bob" } }],
                  "fromRef": { "id": "refs/heads/feature/x", "displayId": "feature/x", "latestCommit": "abc123" },
                  "toRef": { "id": "refs/heads/main", "displayId": "main", "latestCommit": "def456" },
                  "project": { "key": "PROJ", "name": "Project" }, "createdDate": 1767225600000i64, "updatedDate": 1767229200000i64 }
            ], "isLastPage": false, "nextPageStart": 25 }).to_string()),
            ("GET", "/rest/api/1.0/inbox/pull-requests") => (200, json!({ "values": [
                { "id": 12, "version": 5, "title": "Inbox DC feature", "state": "OPEN",
                  "author": { "user": { "name": "alice", "displayName": "Alice" } },
                  "fromRef": { "id": "refs/heads/feature/x", "displayId": "feature/x", "latestCommit": "abc123" },
                  "toRef": { "id": "refs/heads/main", "displayId": "main", "latestCommit": "def456" },
                  "project": { "key": "PROJ", "name": "Project" } }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests") => (201, json!({
                "id": 99, "version": 1, "title": req.json()["title"], "description": req.json()["description"], "state": "OPEN", "draft": req.json()["draft"],
                "author": { "user": { "name": "tester", "displayName": "Tester" } }, "reviewers": req.json()["reviewers"],
                "fromRef": { "id": "refs/heads/feature/y", "displayId": "feature/y", "latestCommit": "aaa" },
                "toRef": { "id": "refs/heads/main", "displayId": "main", "latestCommit": "bbb" },
                "project": { "key": "PROJ", "name": "Project" }, "open": true
            }).to_string()),
            _ => {
                let _ = (&query, full);
                (404, json!({ "errors": [{ "message": format!("no mock route for {m} {p}") }] }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase3-bbdc-pr");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket-datacenter", "label": "Bitbucket DC", "baseUrl": server.url("/rest/api/1.0"),
        "username": "tester", "token": "dc-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // PR detail: pagination, diff hunks, inline threads, suggestions, tasks, checks, merge checks, timeline and reviews.
    let detail = providers
        .invoke(
            "getPullRequest",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12 }),
        )
        .unwrap();
    assert_eq!(detail["comments"].as_array().unwrap().len(), 1);
    assert_eq!(detail["comments"][0]["body"], "General comment");
    assert_eq!(
        detail["reviewComments"].as_array().unwrap().len(),
        2,
        "inline comments: {}",
        detail["reviewComments"]
    );
    let threads = detail["reviewThreads"].as_array().unwrap();
    assert_eq!(threads.len(), 1, "threads: {}", detail["reviewThreads"]);
    assert_eq!(threads[0]["id"], "dc-thread-501");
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
    assert_eq!(
        detail["mergeChecks"].as_array().unwrap().len(),
        2,
        "mergeChecks: {}",
        detail["mergeChecks"]
    );
    assert_eq!(detail["mergeable"], false);
    assert_eq!(detail["conflict"], true);
    assert!(detail["mergeabilityReasons"]
        .as_array()
        .unwrap()
        .iter()
        .any(|x| x.as_str().unwrap_or("").contains("Merge veto")));
    assert!(detail["mergeabilityReasons"]
        .as_array()
        .unwrap()
        .iter()
        .any(|x| x.as_str().unwrap_or("").contains("Required build")));
    assert_eq!(detail["approvalsCount"], 1);
    assert_eq!(detail["timeline"].as_array().unwrap().len(), 2);
    assert_eq!(detail["commits"][0]["sha"], "abc123");
    assert_eq!(detail["commits"][0]["authorEmail"], "bob@example.test");
    assert!(detail["files"][0]["patch"]
        .as_str()
        .unwrap()
        .contains("+const a = 1;"));
    let acts_req = server
        .requests_matching("GET", "/pull-requests/12/activities")
        .pop()
        .unwrap();
    assert!(
        acts_req.path.contains("limit=100") && acts_req.path.contains("start=0"),
        "activities path: {}",
        acts_req.path
    );
    let builds_req = server
        .requests_matching("GET", "/commits/abc123/builds")
        .pop()
        .unwrap();
    assert!(builds_req.path.contains("limit=100"));

    // Server-side PR listing with filters/sort/pagination, and inbox role selection.
    let listed = providers.invoke("listPullRequestsPage", &json!({
        "id": id, "repoFullName": "PROJ/app", "state": "open", "search": "feature", "author": "alice", "reviewer": "bob",
        "headBranch": "feature/x", "baseBranch": "main", "draft": false, "sort": "comments", "direction": "desc", "page": 2, "perPage": 25
    })).unwrap();
    assert_eq!(
        listed["items"].as_array().unwrap().len(),
        1,
        "listed: {listed}"
    );
    assert_eq!(listed["hasMore"], true);
    let list_req = server
        .requests_matching("GET", "/projects/PROJ/repos/app/pull-requests?")
        .pop()
        .unwrap();
    assert!(
        list_req.path.contains("limit=25") && list_req.path.contains("start=25"),
        "list path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("filterText=feature"),
        "list path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("at=refs") && list_req.path.contains("main"),
        "list path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("author=alice") && list_req.path.contains("reviewer=bob"),
        "list path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("sourceBranch=feature") && list_req.path.contains("draft=false"),
        "list path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("order=NEWEST"),
        "list path: {}",
        list_req.path
    );
    let inbox = providers
        .invoke(
            "listPullRequestsPage",
            &json!({ "id": id, "state": "open", "role": "AUTHOR", "page": 1, "perPage": 10 }),
        )
        .unwrap();
    assert_eq!(inbox["items"].as_array().unwrap().len(), 1);
    let inbox_req = server
        .requests_matching("GET", "/inbox/pull-requests")
        .pop()
        .unwrap();
    assert!(
        inbox_req.path.contains("role=AUTHOR"),
        "inbox path: {}",
        inbox_req.path
    );

    // Create PR with reviewers/assignees, draft, then edit title/description/base/reviewers.
    let created = providers.invoke("createPullRequest", &json!({ "id": id, "input": {
        "repoFullName": "PROJ/app", "title": "New DC PR", "description": "Desc", "sourceBranch": "feature/y", "targetBranch": "main",
        "draft": true, "reviewers": ["alice"], "assignees": ["bob"]
    } })).unwrap();
    assert_eq!(created["number"], 99);
    let create_req = server
        .requests_matching("POST", "/projects/PROJ/repos/app/pull-requests")
        .pop()
        .unwrap();
    assert_eq!(
        create_req.json()["reviewers"],
        json!([{ "user": { "name": "alice" } }, { "user": { "name": "bob" } }])
    );
    assert_eq!(create_req.json()["draft"], true);
    providers.invoke("updatePullRequest", &json!({
        "id": id, "repoFullName": "PROJ/app", "number": 12, "title": "Renamed", "description": "New body", "baseBranch": "develop", "reviewers": ["alice", "dave"]
    })).unwrap();
    let edit_req = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/pull-requests/12")
        .pop()
        .unwrap();
    assert_eq!(edit_req.json()["title"], "Renamed");
    assert_eq!(edit_req.json()["description"], "New body");
    assert_eq!(edit_req.json()["version"], 5);
    assert_eq!(edit_req.json()["toRef"]["id"], "refs/heads/develop");
    assert_eq!(edit_req.json()["reviewers"].as_array().unwrap().len(), 2);

    // Decline / reopen / draft / ready state changes.
    providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "state": "closed" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/pull-requests/12/decline")
            .len(),
        1
    );
    providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "state": "open" }),
        )
        .unwrap();
    let reopen_req = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/pull-requests/12")
        .last()
        .unwrap()
        .clone();
    assert_eq!(reopen_req.json()["state"], "OPEN");
    providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "state": "draft" }),
        )
        .unwrap();
    let draft_req = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/pull-requests/12")
        .last()
        .unwrap()
        .clone();
    assert_eq!(draft_req.json()["draft"], true);
    providers
        .invoke(
            "setPullRequestState",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "state": "ready" }),
        )
        .unwrap();
    let ready_req = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/pull-requests/12")
        .last()
        .unwrap()
        .clone();
    assert_eq!(ready_req.json()["draft"], false);

    // Merge with fast-forward, delete source branch toggle and auto-merge.
    providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "method": "fast-forward", "deleteBranch": false })).unwrap();
    let merge_req = server
        .requests_matching("POST", "/pull-requests/12/merge")
        .pop()
        .unwrap();
    assert_eq!(merge_req.json()["strategyId"], "fast-forward");
    assert_eq!(server.requests_matching("DELETE", "/branches").len(), 0);
    providers.invoke("mergePullRequest", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "method": "rebase", "deleteBranch": true })).unwrap();
    let merge_req = server
        .requests_matching("POST", "/pull-requests/12/merge")
        .pop()
        .unwrap();
    assert_eq!(merge_req.json()["strategyId"], "rebase-no-ff");
    assert_eq!(server.requests_matching("DELETE", "/branches").len(), 1);
    providers.invoke("setPullRequestAutoMerge", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "enabled": true, "method": "squash" })).unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/pull-requests/12/auto-merge")
            .pop()
            .unwrap()
            .json()["strategyId"],
        "squash"
    );
    providers
        .invoke(
            "setPullRequestAutoMerge",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "enabled": false }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/pull-requests/12/auto-merge")
            .len(),
        1
    );

    // Inline comments: create anchored/reply, edit, delete, resolve thread.
    let inline = providers.invoke("createReviewComment", &json!({
        "id": id, "repoFullName": "PROJ/app", "number": 12, "body": "New inline", "path": "src/app.ts", "line": 2, "side": "RIGHT"
    })).unwrap();
    assert_eq!(inline["id"], "700");
    let inline_post = server
        .requests_matching("POST", "/pull-requests/12/comments")
        .pop()
        .unwrap();
    assert_eq!(inline_post.json()["anchor"]["path"], "src/app.ts");
    assert_eq!(inline_post.json()["anchor"]["line"], 2);
    assert_eq!(inline_post.json()["anchor"]["toHash"], "def456");
    let reply = providers.invoke("createReviewComment", &json!({
        "id": id, "repoFullName": "PROJ/app", "number": 12, "body": "Thread reply", "path": "src/app.ts", "inReplyToId": 501
    })).unwrap();
    assert_eq!(reply["id"], "700");
    let reply_post = server
        .requests_matching("POST", "/pull-requests/12/comments")
        .pop()
        .unwrap();
    assert_eq!(reply_post.json()["parent"]["id"], 501);
    let edited = providers.invoke("updateReviewComment", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "commentId": 501, "body": "Edited inline" })).unwrap();
    assert_eq!(edited["body"], "Edited inline");
    let upd_req = server
        .requests_matching("PUT", "/pull-requests/12/comments/501")
        .pop()
        .unwrap();
    assert_eq!(upd_req.json()["version"], 3);
    assert!(upd_req.path.contains("version=3"));
    let resolved = providers.invoke("resolveReviewThread", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "threadId": "dc-thread-501", "resolved": true })).unwrap();
    assert_eq!(resolved["resolved"], true);
    let resolve_req = server
        .requests_matching("PUT", "/pull-requests/12/comments/501")
        .pop()
        .unwrap();
    assert_eq!(resolve_req.json()["state"], "RESOLVED");
    assert_eq!(resolve_req.json()["threadResolved"], true);
    providers
        .invoke(
            "deleteReviewComment",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "commentId": 501 }),
        )
        .unwrap();
    let del_req = server
        .requests_matching("DELETE", "/pull-requests/12/comments/501")
        .pop()
        .unwrap();
    assert!(del_req.path.contains("version=3"));

    // Reviewer request/removal, dismiss review.
    providers
        .invoke(
            "requestPullRequestReviewers",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "reviewers": ["dave"] }),
        )
        .unwrap();
    let rev_req = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/pull-requests/12")
        .last()
        .unwrap()
        .clone();
    let names: Vec<String> = rev_req.json()["reviewers"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["user"]["name"].as_str().unwrap_or("").to_string())
        .collect();
    assert!(
        names.contains(&"bob".to_string()) && names.contains(&"dave".to_string()),
        "names: {names:?}"
    );
    providers
        .invoke(
            "removePullRequestReviewers",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "reviewers": ["dave"] }),
        )
        .unwrap();
    let rev_req = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/pull-requests/12")
        .last()
        .unwrap()
        .clone();
    assert!(!rev_req.json()["reviewers"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["user"]["name"] == "dave"));
    providers.invoke("dismissReview", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "reviewId": "reviewer-bob", "message": "Re-requesting" })).unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/pull-requests/12/approve")
            .len(),
        1
    );

    // Tasks create/assign/complete/reopen/delete.
    let created_task = providers.invoke("createPullRequestTask", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "content": "Ship it", "assignee": "bob" })).unwrap();
    assert_eq!(created_task["id"], "903");
    assert_eq!(created_task["content"], "Ship it");
    let task_post = server
        .requests_matching("POST", "/pull-requests/12/blocker-comments")
        .pop()
        .unwrap();
    assert_eq!(task_post.json()["properties"]["assignee"]["name"], "bob");
    let done_task = providers.invoke("updatePullRequestTask", &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "taskId": 901, "resolved": true, "assignee": "carol" })).unwrap();
    assert_eq!(done_task["state"], "resolved");
    let task_put = server
        .requests_matching("PUT", "/pull-requests/12/blocker-comments/901")
        .pop()
        .unwrap();
    assert_eq!(task_put.json()["state"], "RESOLVED");
    assert_eq!(task_put.json()["version"], 2);
    assert_eq!(task_put.json()["properties"]["assignee"]["name"], "carol");
    providers
        .invoke(
            "deletePullRequestTask",
            &json!({ "id": id, "repoFullName": "PROJ/app", "number": 12, "taskId": 903 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/pull-requests/12/blocker-comments/903")
            .len(),
        1
    );

    // Per-commit file/diff view inside the PR.
    let commit = providers
        .invoke(
            "getPullRequestCommit",
            &json!({ "id": id, "repoFullName": "PROJ/app", "sha": "abc123" }),
        )
        .unwrap();
    assert_eq!(commit["commit"]["sha"], "abc123");
    assert_eq!(commit["commit"]["authorName"], "Bob");
    assert_eq!(commit["files"][0]["filename"], "src/app.ts");
    assert!(commit["files"][0]["patch"]
        .as_str()
        .unwrap()
        .contains("+const a = 1;"));
}

#[test]
fn phase3_bitbucket_datacenter_repos_admin_search_and_tokens() {
    let server = MockServer::start(|req| {
        let full = req.path.as_str();
        let raw_path = full.split('?').next().unwrap_or("").to_string();
        let query = full.split('?').nth(1).unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = raw_path.as_str();
        match (m, p) {
            ("GET", "/rest/api/1.0/users") => (200, json!({ "values": [{ "name": "tester", "displayName": "Tester", "id": 1 }], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects") => (200, json!({ "values": [{ "key": "PROJ", "id": 1, "name": "Project One", "description": "First", "public": false, "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ" }] } }], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/repos") => (200, json!({ "values": [
                { "id": 2, "slug": "app", "name": "app", "project": { "key": "PROJ", "name": "Project One" }, "public": false, "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/app" }] } }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app") => (200, json!({
                "id": 2, "slug": "app", "name": "app", "description": "Demo", "public": false, "forkable": true,
                "defaultBranch": { "id": "refs/heads/main", "displayId": "main" }, "project": { "key": "PROJ", "name": "Project One" },
                "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/app" }], "clone": [{ "name": "http", "href": "https://bbdc.test/scm/PROJ/app.git" }, { "name": "ssh", "href": "ssh://git@bbdc.test/PROJ/app.git" }] }
            }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app") => (200, json!({
                "id": 2, "slug": "app-renamed", "name": "App Renamed", "description": "Updated", "public": true, "forkable": false,
                "defaultBranch": { "id": "refs/heads/develop", "displayId": "develop" }, "project": { "key": "NEW", "name": "New Project" }, "links": { "self": [{ "href": "https://bbdc.test/projects/NEW/repos/app" }] }
            }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos") => (201, json!({
                "id": 3, "slug": "newrepo", "name": req.json()["name"], "description": req.json()["description"], "public": req.json()["public"], "forkable": req.json()["forkable"],
                "defaultBranch": { "id": "refs/heads/main", "displayId": "main" }, "project": { "key": "PROJ", "name": "Project One" }, "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/newrepo" }] }
            }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app") => (201, json!({
                "id": 4, "slug": "app-fork", "name": "app-fork", "public": false, "forkable": true,
                "defaultBranch": { "id": "refs/heads/main", "displayId": "main" }, "project": { "key": "PROJ", "name": "Project One" }, "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/app-fork" }] }
            }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/browse/docs") => (200, json!({
                "type": "DIRECTORY", "children": { "values": [
                    { "path": { "toString": "docs/readme.md" }, "type": "FILE", "size": 12 },
                    { "path": { "toString": "docs/guide" }, "type": "DIRECTORY", "size": 0 }
                ] }
            }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/raw/README.md") => (200, "# AtlasGit DC\n".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/branches") => (200, json!({ "values": [
                { "id": "refs/heads/main", "displayId": "main", "latestCommit": "abc123", "isDefault": true }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/tags") => (200, json!({ "values": [
                { "id": "refs/tags/v1.0.0", "displayId": "v1.0.0", "latestCommit": "abc123" }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/commits") => (200, json!({ "values": [
                { "id": "abc123", "message": "Initial commit", "author": { "name": "Alice", "emailAddress": "alice@example.test" }, "authorTimestamp": 1767225600000i64, "committer": { "name": "Alice" }, "committerTimestamp": 1767225600000i64, "parents": [] }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/commits/abc123") => (200, json!({
                "id": "abc123", "message": "Initial commit", "author": { "name": "Alice", "emailAddress": "alice@example.test" }, "authorTimestamp": 1767225600000i64, "committer": { "name": "Alice" }, "committerTimestamp": 1767225600000i64, "parents": []
            }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/commits/abc123/diff") => (200, "diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-old\n+new\n".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/compare/diff") => (200, "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n".to_string()),
            ("GET", "/rest/search/latest/search") => {
                if query.contains("type=commit") {
                    (200, json!({ "commits": { "count": 1, "values": [
                        { "id": "abc123", "message": "feat: search commit", "author": { "displayName": "Alice" }, "authorTimestamp": 1767225600000i64,
                          "repository": { "slug": "app", "project": { "key": "PROJ" }, "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/app" }] } } }
                    ] } }).to_string())
                } else {
                    (200, json!({ "code": { "count": 1, "values": [
                        { "file": { "path": "src/app.ts" }, "repository": { "slug": "app", "project": { "key": "PROJ" }, "links": { "self": [{ "href": "https://bbdc.test/projects/PROJ/repos/app" }] } },
                          "matches": [{ "fragment": "const answer = 42;" }] }
                    ] } }).to_string())
                }
            }
            ("GET", "/rest/default-reviewers/latest/projects/PROJ/repos/app/conditions") => (200, json!({ "values": [
                { "id": 1, "version": 2, "requiredApprovals": 1, "scope": { "type": "REPOSITORY" },
                  "reviewers": [{ "id": 5, "name": "alice", "slug": "alice", "displayName": "Alice" }, { "id": 6, "name": "bob", "slug": "bob", "displayName": "Bob" }],
                  "reviewerGroups": [], "sourceMatcher": { "id": "ANY", "type": { "id": "ANY_REF" } }, "targetMatcher": { "id": "ANY", "type": { "id": "ANY_REF" } } }
            ] }).to_string()),
            ("PUT", "/rest/default-reviewers/latest/projects/PROJ/repos/app/condition/1") => (200, "{}".to_string()),
            ("POST", "/rest/default-reviewers/latest/projects/PROJ/repos/app/condition") => (201, "{}".to_string()),
            ("GET", "/rest/branch-permissions/latest/projects/PROJ/repos/app/restrictions") => (200, json!({ "values": [
                { "id": 11, "version": 1, "type": "read-only", "matchers": [{ "id": "refs/heads/main", "displayId": "main", "type": { "id": "BRANCH" } }],
                  "users": [{ "name": "alice", "displayName": "Alice" }], "groups": [{ "name": "developers" }] }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/branch-permissions/latest/projects/PROJ/repos/app/restrictions") => (201, json!({ "id": 12, "version": 1, "type": req.json()["type"], "matchers": req.json()["matchers"] }).to_string()),
            ("PUT", "/rest/branch-permissions/latest/projects/PROJ/repos/app/restrictions/11") => (200, json!({ "id": 11, "version": 2, "type": req.json()["type"], "matchers": req.json()["matchers"] }).to_string()),
            ("DELETE", "/rest/branch-permissions/latest/projects/PROJ/repos/app/restrictions/11") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/permissions/users") => (200, json!({ "values": [
                { "permission": "PROJECT_ADMIN", "user": { "id": 1, "name": "alice", "slug": "alice", "displayName": "Alice" } }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/permissions/groups") => (200, json!({ "values": [
                { "permission": "PROJECT_WRITE", "group": { "name": "developers", "slug": "developers" } }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/webhooks") => (200, json!({ "values": [
                { "id": 5, "name": "CI hook", "url": "https://ci.test/hook", "active": true, "events": ["repo:push"], "createdAt": 1767225600000i64 }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/webhooks") => (201, json!({ "id": 6, "name": req.json()["name"], "url": req.json()["url"], "active": req.json()["active"], "events": req.json()["events"] }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app/webhooks/5") => (200, json!({ "id": 5, "name": req.json()["name"], "url": req.json()["url"], "active": true, "events": req.json()["events"] }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/webhooks/5") => (204, "".to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/webhooks/5/test") => (200, "{}".to_string()),
            ("GET", "/rest/ssh/latest/projects/PROJ/repos/app/keys") => (200, json!({ "values": [
                { "id": 7, "label": "Deploy key", "key": "ssh-ed25519 AAAA", "createdDate": 1767225600000i64 }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/ssh/latest/projects/PROJ/repos/app/keys") => (201, json!({ "id": 8, "label": req.json()["label"], "key": req.json()["key"], "createdDate": 1767225600000i64 }).to_string()),
            ("DELETE", "/rest/ssh/latest/projects/PROJ/repos/app/keys/7") => (204, "".to_string()),
            ("GET", "/rest/access-tokens/latest/users/tester") => (200, json!({ "values": [
                { "id": "tok-1", "name": "Laptop", "createdDate": 1767225600000i64, "lastAuthenticated": 1767229200000i64, "permissions": ["REPO_READ"] }
            ], "isLastPage": true }).to_string()),
            ("PUT", "/rest/access-tokens/latest/users/tester") => (200, json!({
                "id": "tok-2", "name": req.json()["name"], "createdDate": 1767230000000i64, "permissions": req.json()["permissions"], "token": "secret-token-value"
            }).to_string()),
            ("DELETE", "/rest/access-tokens/latest/users/tester/tok-1") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/settings/pull-requests") => (200, json!({
                "requiredApprovers": 2, "requiredAllApprovers": false, "requiredAllTasksComplete": true, "requiredSuccessfulBuilds": 1,
                "mergeConfig": { "defaultStrategy": { "id": "no-ff" }, "strategies": [
                    { "id": "no-ff", "name": "Merge commit", "enabled": true },
                    { "id": "squash", "name": "Squash", "enabled": true },
                    { "id": "fast-forward", "name": "Fast-forward", "enabled": false }
                ] }
            }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/settings/pull-requests") => (200, json!({
                "requiredApprovers": req.json()["requiredApprovers"], "requiredAllApprovers": req.json()["requiredAllApprovers"],
                "requiredAllTasksComplete": req.json()["requiredAllTasksComplete"], "requiredSuccessfulBuilds": req.json()["requiredSuccessfulBuilds"],
                "mergeConfig": req.json().get("mergeConfig").cloned().unwrap_or_else(|| json!({}))
            }).to_string()),
            _ => {
                let _ = (&query, full);
                (404, json!({ "errors": [{ "message": format!("no mock route for {m} {p}") }] }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase3-bbdc-admin");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket-datacenter", "label": "Bitbucket DC", "baseUrl": server.url("/rest/api/1.0"),
        "username": "tester", "token": "dc-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    // Projects, repo list/search, create/fork/update/delete.
    let projects = providers
        .invoke("listWorkspaceProjects", &json!({ "id": id }))
        .unwrap();
    assert_eq!(projects["items"][0]["key"], "PROJ");
    assert_eq!(projects["items"][0]["name"], "Project One");
    let search_repos = providers
        .invoke("searchRepositories", &json!({ "id": id, "query": "app" }))
        .unwrap();
    assert_eq!(search_repos["items"][0]["fullName"], "PROJ/app");
    let created = providers.invoke("createRepository", &json!({
        "id": id, "organization": "PROJ", "name": "NewRepo", "description": "Fresh", "private": true, "forkable": true
    })).unwrap();
    assert_eq!(created["fullName"], "PROJ/newrepo");
    let create_req = server
        .requests_matching("POST", "/rest/api/1.0/projects/PROJ/repos")
        .pop()
        .unwrap();
    assert_eq!(create_req.json()["scmId"], "git");
    assert_eq!(create_req.json()["public"], false);
    let forked = providers.invoke("forkRepository", &json!({ "id": id, "repoFullName": "PROJ/app", "name": "app-fork", "projectKey": "PROJ" })).unwrap();
    assert_eq!(forked["fullName"], "PROJ/app-fork");
    let updated = providers.invoke("updateRemoteRepository", &json!({
        "id": id, "repoFullName": "PROJ/app", "name": "App Renamed", "description": "Updated", "defaultBranch": "develop",
        "private": false, "forkable": false, "projectKey": "NEW"
    })).unwrap();
    assert_eq!(updated["fullName"], "NEW/app-renamed");
    let upd_req = server
        .requests_matching("PUT", "/rest/api/1.0/projects/PROJ/repos/app")
        .pop()
        .unwrap();
    assert_eq!(upd_req.json()["public"], true);
    assert_eq!(upd_req.json()["forkable"], false);
    assert_eq!(upd_req.json()["project"]["key"], "NEW");
    providers
        .invoke(
            "deleteRepository",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(
        server.count("DELETE", "/rest/api/1.0/projects/PROJ/repos/app"),
        1
    );

    // Remote browser: repo, files, readme, branches, tags, commits, compare.
    let repo_info = providers
        .invoke(
            "getRemoteRepository",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(repo_info["defaultBranch"], "main");
    let files = providers
        .invoke(
            "listRemoteFiles",
            &json!({ "id": id, "repoFullName": "PROJ/app", "path": "docs" }),
        )
        .unwrap();
    assert_eq!(files["entries"].as_array().unwrap().len(), 2);
    assert_eq!(files["entries"][0]["type"], "file");
    let readme = providers
        .invoke(
            "getRemoteReadme",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(readme["content"], "# AtlasGit DC\n");
    let branches = providers
        .invoke(
            "listRemoteBranches",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(branches["items"][0]["name"], "main");
    let tags = providers
        .invoke(
            "listRemoteTags",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(tags["items"][0]["name"], "v1.0.0");
    let commits = providers
        .invoke(
            "listRemoteCommits",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(commits["items"][0]["sha"], "abc123");
    let commit = providers
        .invoke(
            "getRemoteCommit",
            &json!({ "id": id, "repoFullName": "PROJ/app", "sha": "abc123" }),
        )
        .unwrap();
    assert_eq!(commit["commit"]["authorName"], "Alice");
    assert_eq!(commit["files"][0]["filename"], "README.md");
    let compare = providers
        .invoke(
            "compareRemoteRefs",
            &json!({ "id": id, "repoFullName": "PROJ/app", "base": "main", "head": "feature" }),
        )
        .unwrap();
    assert_eq!(compare["commits"][0]["sha"], "abc123");
    assert_eq!(compare["files"][0]["filename"], "a.txt");

    // Server-wide code/commit search.
    let code = providers
        .invoke("searchCode", &json!({ "id": id, "query": "const answer" }))
        .unwrap();
    assert_eq!(code["items"][0]["path"], "src/app.ts");
    assert_eq!(code["items"][0]["repositoryFullName"], "PROJ/app");
    assert_eq!(
        code["items"][0]["textMatches"][0]["fragment"],
        "const answer = 42;"
    );
    let commit_search = providers
        .invoke(
            "searchCommits",
            &json!({ "id": id, "query": "search commit" }),
        )
        .unwrap();
    assert_eq!(commit_search["items"][0]["sha"], "abc123");
    assert_eq!(commit_search["items"][0]["repositoryFullName"], "PROJ/app");

    // Default reviewer conditions, branch permissions, project permissions.
    let reviewers = providers
        .invoke(
            "listDefaultReviewers",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(reviewers["items"].as_array().unwrap().len(), 2);
    assert_eq!(reviewers["items"][0]["login"], "alice");
    let added = providers
        .invoke(
            "addDefaultReviewer",
            &json!({ "id": id, "repoFullName": "PROJ/app", "username": "dave" }),
        )
        .unwrap();
    assert_eq!(added["login"], "dave");
    let cond_put = server
        .requests_matching(
            "PUT",
            "/rest/default-reviewers/latest/projects/PROJ/repos/app/condition/1",
        )
        .pop()
        .unwrap();
    assert!(cond_put.json()["reviewers"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["name"] == "dave"));
    providers
        .invoke(
            "removeDefaultReviewer",
            &json!({ "id": id, "repoFullName": "PROJ/app", "username": "alice" }),
        )
        .unwrap();
    let cond_put = server
        .requests_matching(
            "PUT",
            "/rest/default-reviewers/latest/projects/PROJ/repos/app/condition/1",
        )
        .pop()
        .unwrap();
    assert!(!cond_put.json()["reviewers"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["name"] == "alice"));

    let restrictions = providers
        .invoke(
            "listBranchRestrictions",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(restrictions["items"][0]["id"], "11");
    assert_eq!(restrictions["items"][0]["kind"], "read-only");
    assert_eq!(restrictions["items"][0]["pattern"], "main");
    let saved_rule = providers.invoke("saveBranchRestriction", &json!({
        "id": id, "repoFullName": "PROJ/app", "pattern": "release/*", "kind": "pull-request-only", "users": ["alice"], "groups": ["developers"]
    })).unwrap();
    assert_eq!(saved_rule["id"], "12");
    let rule_post = server
        .requests_matching(
            "POST",
            "/branch-permissions/latest/projects/PROJ/repos/app/restrictions",
        )
        .pop()
        .unwrap();
    assert_eq!(rule_post.json()["matchers"][0]["type"]["id"], "PATTERN");
    assert_eq!(rule_post.json()["users"][0]["name"], "alice");
    providers.invoke("saveBranchRestriction", &json!({
        "id": id, "repoFullName": "PROJ/app", "restrictionId": 11, "pattern": "main", "kind": "no-deletes"
    })).unwrap();
    let rule_put = server
        .requests_matching(
            "PUT",
            "/branch-permissions/latest/projects/PROJ/repos/app/restrictions/11",
        )
        .pop()
        .unwrap();
    assert_eq!(rule_put.json()["version"], 1);
    assert_eq!(rule_put.json()["type"], "no-deletes");
    providers
        .invoke(
            "deleteBranchRestriction",
            &json!({ "id": id, "repoFullName": "PROJ/app", "restrictionId": 11 }),
        )
        .unwrap();
    assert_eq!(
        server.count(
            "DELETE",
            "/branch-permissions/latest/projects/PROJ/repos/app/restrictions/11"
        ),
        1
    );

    let members = providers
        .invoke(
            "listWorkspaceMembers",
            &json!({ "id": id, "workspace": "PROJ" }),
        )
        .unwrap();
    assert_eq!(members["items"][0]["login"], "alice");
    let groups = providers
        .invoke(
            "listWorkspaceGroups",
            &json!({ "id": id, "workspace": "PROJ" }),
        )
        .unwrap();
    assert_eq!(groups["items"][0]["slug"], "developers");
    let perms = providers
        .invoke(
            "listWorkspacePermissions",
            &json!({ "id": id, "workspace": "PROJ" }),
        )
        .unwrap();
    assert_eq!(perms["items"].as_array().unwrap().len(), 2);
    assert_eq!(perms["items"][0]["permission"], "PROJECT_ADMIN");

    // Webhooks, deploy/access keys, PR settings and access tokens.
    let hooks = providers
        .invoke(
            "listWebhooks",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(hooks["items"][0]["id"], "5");
    assert_eq!(hooks["items"][0]["name"], "CI hook");
    let new_hook = providers.invoke("saveWebhook", &json!({
        "id": id, "repoFullName": "PROJ/app", "name": "New hook", "events": ["repo:push"], "active": true, "config": { "url": "https://ci.test/new" }
    })).unwrap();
    assert_eq!(new_hook["id"], "6");
    let hook_post = server
        .requests_matching("POST", "/projects/PROJ/repos/app/webhooks")
        .pop()
        .unwrap();
    assert_eq!(hook_post.json()["url"], "https://ci.test/new");
    providers.invoke("saveWebhook", &json!({ "id": id, "repoFullName": "PROJ/app", "hookId": 5, "name": "Updated", "config": { "url": "https://ci.test/hook2" } })).unwrap();
    let hook_put = server
        .requests_matching("PUT", "/projects/PROJ/repos/app/webhooks/5")
        .pop()
        .unwrap();
    assert_eq!(hook_put.json()["name"], "Updated");
    providers
        .invoke(
            "pingWebhook",
            &json!({ "id": id, "repoFullName": "PROJ/app", "hookId": 5 }),
        )
        .unwrap();
    providers
        .invoke(
            "deleteWebhook",
            &json!({ "id": id, "repoFullName": "PROJ/app", "hookId": 5 }),
        )
        .unwrap();
    assert_eq!(
        server.count("DELETE", "/projects/PROJ/repos/app/webhooks/5"),
        1
    );

    let keys = providers
        .invoke(
            "listDeployKeys",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(keys["items"][0]["title"], "Deploy key");
    let added_key = providers.invoke("addDeployKey", &json!({ "id": id, "repoFullName": "PROJ/app", "title": "New key", "key": "ssh-rsa AAAA" })).unwrap();
    assert_eq!(added_key["id"], "8");
    providers
        .invoke(
            "removeDeployKey",
            &json!({ "id": id, "repoFullName": "PROJ/app", "keyId": 7 }),
        )
        .unwrap();
    assert_eq!(
        server.count("DELETE", "/rest/ssh/latest/projects/PROJ/repos/app/keys/7"),
        1
    );

    let settings = providers
        .invoke(
            "getPullRequestSettings",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(settings["requiredApprovers"], 2);
    assert_eq!(settings["requiredAllTasksComplete"], true);
    assert_eq!(settings["defaultMergeStrategy"], "no-ff");
    assert_eq!(settings["mergeStrategies"][0]["id"], "no-ff");
    let saved_settings = providers.invoke("savePullRequestSettings", &json!({
        "id": id, "repoFullName": "PROJ/app", "requiredApprovals": 1, "requiredAllApprovers": true, "requiredAllTasksComplete": false,
        "requiredSuccessfulBuilds": 2,
        "mergeStrategies": [{ "id": "no-ff", "enabled": true }, { "id": "squash", "enabled": true }, { "id": "fast-forward", "enabled": true, "default": true }]
    })).unwrap();
    assert_eq!(saved_settings["requiredApprovers"], 1);
    assert_eq!(saved_settings["defaultMergeStrategy"], "fast-forward");
    let settings_post = server
        .requests_matching("POST", "/projects/PROJ/repos/app/settings/pull-requests")
        .pop()
        .unwrap();
    assert_eq!(settings_post.json()["requiredApprovers"], 1);
    assert_eq!(
        settings_post.json()["mergeConfig"]["defaultStrategy"]["id"],
        "fast-forward"
    );
    assert_eq!(
        settings_post.json()
            ["com.atlassian.bitbucket.server.bundled-hooks.requiredApproversMergeHook"]
            ["requiredCount"],
        1
    );

    let tokens = providers
        .invoke("listAppPasswords", &json!({ "id": id }))
        .unwrap();
    assert_eq!(tokens["items"][0]["label"], "Laptop");
    let created_token = providers.invoke("createAppPassword", &json!({ "id": id, "name": "CI token", "scopes": "repository:read project:read", "expiryDays": 30 })).unwrap();
    assert_eq!(created_token["uuid"], "tok-2");
    assert_eq!(created_token["password"], "secret-token-value");
    let token_post = server
        .requests_matching("PUT", "/rest/access-tokens/latest/users/tester")
        .pop()
        .unwrap();
    assert_eq!(
        token_post.json()["permissions"],
        json!(["REPO_READ", "PROJECT_READ"])
    );
    assert_eq!(token_post.json()["expiryDays"], 30);
    providers
        .invoke(
            "deleteAppPassword",
            &json!({ "id": id, "passwordId": "tok-1" }),
        )
        .unwrap();
    assert_eq!(
        server.count("DELETE", "/rest/access-tokens/latest/users/tester/tok-1"),
        1
    );
}

#[test]
fn phase3_bitbucket_datacenter_pipelines_builds_and_deployments() {
    let server = MockServer::start(|req| {
        let full = req.path.as_str();
        let raw_path = full
            .split('?')
            .next()
            .unwrap_or("")
            .replace("%7B", "{")
            .replace("%7D", "}");
        let query = full.split('?').nth(1).unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = raw_path.as_str();
        match (m, p) {
            ("GET", "/rest/api/1.0/users") => (200, json!({ "values": [{ "name": "tester", "displayName": "Tester" }], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines") => (200, json!({ "values": [
                { "uuid": "{pipe-1}", "build_number": 12, "target": { "refType": "branch", "refName": "main", "commit": "abc123" },
                  "trigger": "MANUAL", "creator": "Alice", "state": { "name": "COMPLETED", "result": { "name": "SUCCESSFUL" } },
                  "createdDate": 1767225600000i64, "completedDate": 1767225660000i64, "durationSeconds": 60, "url": "https://bbdc.test/pipelines/12" },
                { "uuid": "{pipe-2}", "build_number": 13, "target": { "refType": "branch", "refName": "feature/x" },
                  "state": { "name": "IN_PROGRESS" }, "createdDate": 1767226000000i64 }
            ], "isLastPage": false, "nextPageStart": 2 }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pipelines") => {
                let body = req.json();
                let source = body["target"]["refName"].as_str().unwrap_or("main");
                let uuid = if source == "main" && body.get("__rerun").is_none() && body["target"].get("refType").is_some() && body["target"].get("selector").is_none() { "{pipe-3}" } else { "{pipe-4}" };
                (201, json!({ "uuid": uuid, "build_number": if uuid == "{pipe-3}" { 14 } else { 15 }, "target": body["target"], "state": { "name": "PENDING" }, "createdDate": 1767226400000i64 }).to_string())
            }
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-1}") => (200, json!({
                "uuid": "{pipe-1}", "build_number": 12, "target": { "refType": "branch", "refName": "main" },
                "state": { "name": "COMPLETED", "result": { "name": "SUCCESSFUL" } }, "createdDate": 1767225600000i64
            }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-1}/steps") => (200, json!({ "values": [
                { "uuid": "{step-1}", "name": "Build", "state": { "name": "COMPLETED", "result": { "name": "SUCCESSFUL" } }, "durationSeconds": 30 }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-1}/steps/{step-1}/log") => (200, "line one\nline two\n".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-1}/steps/{step-1}/test_reports") => (200, json!({ "total": 1, "passed": 1, "failed": 0 }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-1}/steps/{step-1}/test_reports/test_cases") => (200, json!({ "values": [{ "name": "test_ok", "status": "passed" }] }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-1}/steps/{step-1}/artifacts") => (200, json!({ "values": [
                { "name": "coverage.xml", "path": "reports/coverage.xml", "size": 120, "url": "https://bbdc.test/artifacts/coverage.xml", "createdDate": 1767225600000i64 }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pipelines/{pipe-2}/stopPipeline") => (200, "{}".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/variables") => (200, json!({ "values": [
                { "uuid": "{var-1}", "key": "DEPLOY_ENV", "value": "staging", "secured": false },
                { "uuid": "{var-2}", "key": "SECRET_TOKEN", "value": null, "secured": true }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/variables") => (201, json!({ "uuid": "{var-3}", "key": req.json()["key"], "value": req.json()["value"], "secured": req.json()["secured"] }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/variables/{var-1}") => (200, json!({ "uuid": "{var-1}", "key": "DEPLOY_ENV", "value": req.json()["value"], "secured": false }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/variables/{var-1}") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/schedules") => (200, json!({ "values": [
                { "uuid": "{sched-1}", "enabled": true, "cron_pattern": "0 0 * * *", "target": { "refName": "main" } }
            ], "isLastPage": true }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/schedules") => (201, json!({ "uuid": "{sched-2}", "enabled": true, "cron_pattern": req.json()["cronPattern"] }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/schedules/{sched-1}") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/caches") => (200, json!({ "values": [
                { "uuid": "{cache-1}", "name": "node-modules", "keyHash": "abc", "path": "node_modules", "size": 2048, "createdDate": 1767225600000i64 }
            ], "isLastPage": true }).to_string()),
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/caches/{cache-1}") => (204, "".to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/ssh/key_pair") => (200, json!({ "uuid": "{ssh-1}", "public_key": "ssh-rsa AAAAB3Nza", "fingerprint": "aa:bb", "comment": "pipelines" }).to_string()),
            ("PUT", "/rest/api/1.0/projects/PROJ/repos/app/pipelines_config/ssh/key_pair") => (200, json!({ "uuid": "{ssh-1}", "public_key": "ssh-rsa NEWKEY", "fingerprint": "cc:dd" }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/deployments_config/environments") => (200, json!({ "values": [
                { "uuid": "{env-1}", "id": 1, "name": "Staging", "environmentType": { "uuid": "{et-1}", "name": "Staging", "rank": 1 }, "lock": { "name": "unlocked" }, "rank": 1 }
            ], "isLastPage": true }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/deployments") => (200, json!({ "values": [
                { "uuid": "{dep-1}", "state": { "name": "DEPLOYED", "label": "Deployed" }, "phase": { "name": "RESTART" },
                  "environment": { "uuid": "{env-1}", "name": "Staging" }, "createdDate": 1767225600000i64, "updatedDate": 1767225660000i64, "url": "https://bbdc.test/deployments/dep-1" }
            ], "isLastPage": true }).to_string()),
            _ => {
                let _ = (&query, full);
                (404, json!({ "errors": [{ "message": format!("no mock route for {m} {p}") }] }).to_string())
            }
        }
    });

    let (providers, _store) = make_providers("phase3-bbdc-pipelines");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "bitbucket-datacenter", "label": "Bitbucket DC", "baseUrl": server.url("/rest/api/1.0"),
        "username": "tester", "token": "dc-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    let runs = providers.invoke("listPipelines", &json!({ "id": id, "repoFullName": "PROJ/app", "page": 1, "perPage": 2, "branch": "main", "status": "COMPLETED", "buildNumber": 12 })).unwrap();
    assert_eq!(runs["items"].as_array().unwrap().len(), 2);
    assert_eq!(runs["hasMore"], true);
    assert_eq!(runs["items"][0]["status"], "successful");
    assert_eq!(runs["items"][1]["status"], "running");
    let list_req = server
        .requests_matching("GET", "/projects/PROJ/repos/app/pipelines?")
        .pop()
        .unwrap();
    assert!(
        list_req.path.contains("limit=2") && list_req.path.contains("branch=main"),
        "path: {}",
        list_req.path
    );
    assert!(
        list_req.path.contains("status=COMPLETED") && list_req.path.contains("buildNumber=12"),
        "path: {}",
        list_req.path
    );

    let stopped = providers
        .invoke(
            "stopPipeline",
            &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-2}" }),
        )
        .unwrap();
    assert_eq!(stopped["stopped"], true);
    let triggered = providers
        .invoke(
            "triggerPipeline",
            &json!({
                "id": id, "repoFullName": "PROJ/app", "branch": "main", "selectorPattern": "Deploy",
                "variables": [{ "key": "ENV", "value": "prod", "secured": true }]
            }),
        )
        .unwrap();
    assert_eq!(triggered["uuid"], "{pipe-4}");
    assert_eq!(triggered["status"], "pending");
    let trigger_req = server
        .requests_matching("POST", "/projects/PROJ/repos/app/pipelines")
        .pop()
        .unwrap();
    assert_eq!(trigger_req.json()["target"]["refName"], "main");
    assert_eq!(
        trigger_req.json()["target"]["selector"]["pattern"],
        "Deploy"
    );
    assert_eq!(trigger_req.json()["variables"][0]["key"], "ENV");

    let detail = providers
        .invoke(
            "getPipeline",
            &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-1}" }),
        )
        .unwrap();
    assert_eq!(detail["buildNumber"], 12);
    assert_eq!(detail["steps"][0]["name"], "Build");
    let steps = providers
        .invoke(
            "listPipelineSteps",
            &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-1}" }),
        )
        .unwrap();
    assert_eq!(steps["items"][0]["status"], "successful");
    let log = providers.invoke("getPipelineStepLog", &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-1}", "stepUuid": "{step-1}" })).unwrap();
    assert!(log["log"].as_str().unwrap().contains("line two"));
    let report = providers.invoke("getPipelineTestReport", &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-1}", "stepUuid": "{step-1}" })).unwrap();
    assert_eq!(report["report"]["passed"], 1);
    assert_eq!(report["testCases"][0]["name"], "test_ok");
    let artifacts = providers.invoke("listPipelineArtifacts", &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-1}", "stepUuid": "{step-1}" })).unwrap();
    assert_eq!(artifacts["items"][0]["name"], "coverage.xml");
    assert_eq!(artifacts["items"][0]["size"], 120);
    providers
        .invoke(
            "rerunPipeline",
            &json!({ "id": id, "repoFullName": "PROJ/app", "pipelineUuid": "{pipe-1}" }),
        )
        .unwrap();
    let rerun_req = server
        .requests_matching("POST", "/projects/PROJ/repos/app/pipelines")
        .pop()
        .unwrap();
    assert_eq!(rerun_req.json()["target"]["refName"], "main");

    let vars = providers
        .invoke(
            "listPipelineVariables",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(vars["items"][0]["key"], "DEPLOY_ENV");
    assert_eq!(vars["items"][1]["value"], Value::Null);
    let saved_var = providers.invoke("savePipelineVariable", &json!({ "id": id, "repoFullName": "PROJ/app", "key": "NEW_VAR", "value": "abc", "secured": true })).unwrap();
    assert_eq!(saved_var["uuid"], "{var-3}");
    assert_eq!(saved_var["value"], Value::Null);
    providers.invoke("savePipelineVariable", &json!({ "id": id, "repoFullName": "PROJ/app", "variableUuid": "{var-1}", "key": "DEPLOY_ENV", "value": "prod" })).unwrap();
    providers
        .invoke(
            "deletePipelineVariable",
            &json!({ "id": id, "repoFullName": "PROJ/app", "variableUuid": "{var-1}" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/pipelines_config/variables/")
            .len(),
        1
    );

    let schedules = providers
        .invoke(
            "listPipelineSchedules",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(schedules["items"][0]["uuid"], "{sched-1}");
    let new_sched = providers.invoke("createPipelineSchedule", &json!({ "id": id, "repoFullName": "PROJ/app", "cronPattern": "0 6 * * 1", "branch": "main" })).unwrap();
    assert_eq!(new_sched["uuid"], "{sched-2}");
    providers
        .invoke(
            "deletePipelineSchedule",
            &json!({ "id": id, "repoFullName": "PROJ/app", "scheduleUuid": "{sched-1}" }),
        )
        .unwrap();
    let caches = providers
        .invoke(
            "listPipelineCaches",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(caches["items"][0]["name"], "node-modules");
    providers
        .invoke(
            "deletePipelineCache",
            &json!({ "id": id, "repoFullName": "PROJ/app", "cacheUuid": "{cache-1}" }),
        )
        .unwrap();
    let ssh = providers
        .invoke(
            "getPipelineSshKey",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(ssh["publicKey"], "ssh-rsa AAAAB3Nza");
    let rotated = providers
        .invoke(
            "updatePipelineSshKey",
            &json!({ "id": id, "repoFullName": "PROJ/app", "publicKey": "ssh-rsa NEWKEY" }),
        )
        .unwrap();
    assert_eq!(rotated["publicKey"], "ssh-rsa NEWKEY");
    let envs = providers
        .invoke(
            "listDeploymentEnvironments",
            &json!({ "id": id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(envs["items"][0]["name"], "Staging");
    let deps = providers.invoke("listDeploymentHistory", &json!({ "id": id, "repoFullName": "PROJ/app", "environmentUuid": "{env-1}", "page": 1, "perPage": 10 })).unwrap();
    assert_eq!(deps["items"][0]["state"], "DEPLOYED");
    assert_eq!(deps["items"][0]["environment"]["name"], "Staging");
    assert!(server
        .requests_matching("GET", "/projects/PROJ/repos/app/deployments")
        .pop()
        .unwrap()
        .path
        .contains("environmentUuid=%7Benv-1%7D"));
}
