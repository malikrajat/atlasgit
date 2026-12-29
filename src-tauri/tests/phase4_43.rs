#![recursion_limit = "512"]
mod common;

use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use base64::Engine;
use common::*;
use serde_json::json;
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
fn phase4_43_gitlab_issue_detail_comments_edit_and_list_page() {
    let server = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let query = req.path.split('?').nth(1).unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/api/v4/projects/group%2Fapp/issues/5") => (200, json!({
                "id": 500, "iid": 5, "title": "Fix widget", "description": "Detailed **markdown** body",
                "state": "opened", "author": { "name": "Alice" },
                "assignees": [{ "id": 7, "name": "Alice" }],
                "labels": ["bug", "ui"], "milestone": { "id": 3, "title": "v1.0" },
                "web_url": "https://gitlab.test/group/app/-/issues/5",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z",
                "subscribed": true
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/issues/5/notes") => (200, json!([
                { "id": 101, "system": false, "body": "Looks good", "author": { "name": "Bob" }, "created_at": "2026-01-02T01:00:00Z" },
                { "id": 102, "system": true, "body": "added label ~bug", "author": { "name": "Bob" }, "created_at": "2026-01-02T02:00:00Z" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/issues/5/notes/101/award_emoji") => (200, json!([
                { "name": "thumbsup" }, { "name": "thumbsup" }, { "name": "heart" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/issues/5/related_merge_requests") => (200, json!([
                { "iid": 9, "title": "Related MR", "state": "opened", "web_url": "https://gitlab.test/group/app/-/merge_requests/9" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/issues/5/notes/102/award_emoji") => (200, "[]".to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/issues/5/notes") => (201, json!({
                "id": 201, "body": "New note", "author": { "name": "Alice" }, "created_at": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("PUT", "/api/v4/projects/group%2Fapp/issues/5/notes/201") => (200, json!({
                "id": 201, "body": "Edited note", "author": { "name": "Alice" }, "created_at": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("DELETE", "/api/v4/projects/group%2Fapp/issues/5/notes/201") => (204, "".to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/issues/5/notes/101/award_emoji") => (201, json!({
                "id": 900, "name": "thumbsup", "user": { "name": "Alice" }, "created_at": "2026-01-03T01:00:00Z"
            }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/members/all") => (200, json!([
                { "id": 7, "username": "alice", "name": "Alice" }
            ]).to_string()),
            ("PUT", "/api/v4/projects/group%2Fapp/issues/5") => (200, json!({
                "id": 500, "iid": 5, "title": "Updated widget", "description": "Updated body",
                "state": "closed", "author": { "name": "Alice" },
                "assignees": [{ "id": 7, "name": "Alice" }],
                "labels": ["bug", "ui"], "web_url": "https://gitlab.test/group/app/-/issues/5",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-04T00:00:00Z"
            }).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/issues/5/subscribe") => (201, json!({ "id": 500 }).to_string()),
            ("POST", "/api/v4/projects/group%2Fapp/issues/5/unsubscribe") => (201, json!({ "id": 500 }).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/templates/issues") => (200, json!([
                { "name": "Bug report", "key": "bug", "content": "### Steps\n1. Do thing" }
            ]).to_string()),
            ("GET", "/api/v4/projects/group%2Fapp/issues") => {
                let mut items = vec![json!({
                    "id": 500, "iid": 5, "title": "Fix widget", "description": "d", "state": "closed",
                    "author": { "name": "Alice" }, "labels": ["bug"], "web_url": "https://gitlab.test/group/app/-/issues/5",
                    "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z"
                })];
                if query.split('&').any(|p| p == "page=1") {
                    items.push(json!({
                        "id": 501, "iid": 6, "title": "Second", "description": "d2", "state": "closed",
                        "author": { "name": "Bob" }, "labels": ["bug"], "web_url": "https://gitlab.test/group/app/-/issues/6",
                        "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z"
                    }));
                }
                (200, serde_json::Value::Array(items).to_string())
            }
            ("GET", "/api/v4/user") => (200, json!({ "id": 7, "username": "alice", "name": "Alice" }).to_string()),
            _ => (404, json!({ "message": format!("no route {m} {path}") }).to_string()),
        }
    });
    let (providers, _store) = make_providers("phase4-43-gitlab");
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

    let detail = providers.invoke("getIssue", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueNumber": 5, "issueKey": "#5", "page": 1, "perPage": 50
    })).unwrap();
    assert_eq!(detail["title"], "Fix widget");
    assert_eq!(detail["assignees"], json!(["Alice"]));
    assert_eq!(detail["milestone"], "v1.0");
    assert_eq!(detail["subscribed"], true);
    let comments = detail["comments"].as_array().unwrap();
    assert_eq!(comments.len(), 1, "detail: {detail}");
    assert_eq!(comments[0]["body"], "Looks good");
    assert_eq!(comments[0]["reactions"][0]["content"], "+1");
    assert_eq!(comments[0]["reactions"][0]["count"], 2);
    assert_eq!(detail["timeline"][0]["body"], "added label ~bug");
    assert_eq!(detail["linkedPullRequests"][0]["number"], 9);
    assert_eq!(detail["linkedPullRequests"][0]["repoFullName"], "group/app");

    let opts = providers
        .invoke(
            "getIssueOptions",
            &json!({ "id": id, "repoFullName": "group/app" }),
        )
        .unwrap();
    assert_eq!(opts["templates"][0]["name"], "Bug report");
    assert_eq!(opts["templates"][0]["path"], "bug");

    let created = providers.invoke("commentIssue", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueNumber": 5, "issueKey": "#5", "body": "New note"
    })).unwrap();
    assert_eq!(created["id"], "201");
    let updated_comment = providers.invoke("updateIssueComment", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueNumber": 5, "issueKey": "#5", "commentId": "201", "body": "Edited note"
    })).unwrap();
    assert_eq!(updated_comment["body"], "Edited note");
    providers.invoke("deleteIssueComment", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueNumber": 5, "issueKey": "#5", "commentId": "201"
    })).unwrap();
    assert_eq!(server.requests_matching("DELETE", "/notes/201").len(), 1);

    let reaction = providers.invoke("addReaction", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "number": 5, "kind": "issue-comment", "commentId": "101", "content": "+1"
    })).unwrap();
    assert_eq!(reaction["content"], "+1");
    let award_req = server
        .requests_matching("POST", "/notes/101/award_emoji")
        .pop()
        .unwrap();
    assert_eq!(award_req.json()["name"], "thumbsup");

    let updated = providers.invoke("updateIssue", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueKey": "#5", "issueNumber": 5,
        "title": "Updated widget", "description": "Updated body", "assignees": ["alice"], "labels": ["bug", "ui"],
        "milestone": 3, "state": "closed"
    })).unwrap();
    assert_eq!(updated["title"], "Updated widget");
    let put = server
        .requests_matching("PUT", "/issues/5")
        .pop()
        .unwrap()
        .json();
    assert_eq!(put["title"], "Updated widget");
    assert_eq!(put["labels"], "bug,ui");
    assert_eq!(put["assignee_ids"], json!([7]));
    assert_eq!(put["milestone_id"], 3);
    assert_eq!(put["state_event"], "close");

    let sub = providers.invoke("setIssueSubscription", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueNumber": 5, "issueKey": "#5", "subscribed": true
    })).unwrap();
    assert_eq!(sub["subscribed"], true);
    assert_eq!(server.requests_matching("POST", "/subscribe").len(), 1);
    providers.invoke("setIssueSubscription", &json!({
        "id": id, "project": "group/app", "repoFullName": "group/app", "issueNumber": 5, "issueKey": "#5", "subscribed": false
    })).unwrap();
    assert_eq!(server.requests_matching("POST", "/unsubscribe").len(), 1);

    let page = providers.invoke("listIssuesPage", &json!({
        "id": id, "project": "group/app", "tab": "all", "state": "closed", "sort": "created", "direction": "asc",
        "page": 2, "perPage": 2, "search": "widget",
        "filters": { "assignee": "alice", "label": "bug" }
    })).unwrap();
    let req = server
        .requests_matching("GET", "/projects/group%2Fapp/issues")
        .pop()
        .unwrap();
    assert!(req.path.contains("state=closed"), "path: {}", req.path);
    assert!(req.path.contains("labels=bug"), "path: {}", req.path);
    assert!(
        req.path.contains("assignee_username=alice"),
        "path: {}",
        req.path
    );
    assert!(
        req.path.contains("order_by=created_at"),
        "path: {}",
        req.path
    );
    assert!(req.path.contains("sort=asc"), "path: {}", req.path);
    assert!(req.path.contains("page=2"), "path: {}", req.path);
    assert!(req.path.contains("search=widget"), "path: {}", req.path);
    assert_eq!(page["items"].as_array().unwrap().len(), 1, "page: {page}");
    assert_eq!(page["hasMore"], false);
}

#[test]
fn phase4_43_jira_issue_detail_comments_watch_attachment_and_edit() {
    let attachment_b64 = base64::engine::general_purpose::STANDARD.encode(b"png-data");
    let server = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let query = req.path.split('?').nth(1).unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/rest/api/2/myself") => (200, json!({ "name": "me", "accountId": "acc-me", "displayName": "Me" }).to_string()),
            ("GET", "/rest/api/2/issue/ATLAS-7") => (200, json!({
                "id": "10007", "key": "ATLAS-7",
                "fields": {
                    "summary": "Jira issue", "description": "Jira *markdown* body",
                    "status": { "name": "In Progress", "statusCategory": { "key": "indeterminate" } },
                    "assignee": { "displayName": "Bob" }, "reporter": { "displayName": "Alice" },
                    "labels": ["bug"], "created": "2026-01-01T00:00:00Z", "updated": "2026-01-02T00:00:00Z",
                    "project": { "key": "ATLAS" }, "issuetype": { "name": "Bug" },
                    "attachment": [{ "id": "att1", "filename": "diagram.png", "content": "https://jira.test/attachments/att1", "mimeType": "image/png", "size": 2048 }]
                },
                "changelog": { "histories": [{ "id": "h1", "created": "2026-01-02T00:00:00Z",
                    "author": { "displayName": "Alice" },
                    "items": [{ "field": "status", "fromString": "To Do", "toString": "In Progress" }]
                }] }
            }).to_string()),
            ("GET", "/rest/api/2/issue/ATLAS-7/comment") => (200, json!({
                "total": 1,
                "comments": [{ "id": "c1", "author": { "displayName": "Bob" }, "body": "Looking good", "created": "2026-01-02T01:00:00Z", "updated": "2026-01-02T01:00:00Z" }]
            }).to_string()),
            ("POST", "/rest/api/2/issue/ATLAS-7/comment") => (201, json!({
                "id": "c2", "author": { "displayName": "Me" }, "body": "New comment", "created": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("PUT", "/rest/api/2/issue/ATLAS-7/comment/c1") => (200, json!({
                "id": "c1", "author": { "displayName": "Bob" }, "body": "Edited", "created": "2026-01-02T01:00:00Z", "updated": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("DELETE", "/rest/api/2/issue/ATLAS-7/comment/c1") => (204, "".to_string()),
            ("GET", "/rest/api/2/issue/ATLAS-7/remotelink") => (200, json!([
                { "object": { "url": "https://github.com/acme/app/pull/12", "title": "Fix" } }
            ]).to_string()),
            ("GET", "/rest/api/2/issue/ATLAS-7/watchers") => (200, json!({ "isWatching": true, "watchCount": 1 }).to_string()),
            ("POST", "/rest/api/2/issue/ATLAS-7/watchers") => (204, "".to_string()),
            ("DELETE", "/rest/api/2/issue/ATLAS-7/watchers") => (204, "".to_string()),
            ("POST", "/rest/api/2/issue/ATLAS-7/attachments") => (200, json!([
                { "id": "att2", "filename": "file.png", "content": "https://jira.test/attachments/att2", "mimeType": "image/png" }
            ]).to_string()),
            ("GET", "/rest/api/2/user/assignable/search") => (200, json!([
                { "name": "bob", "accountId": "acc-bob", "displayName": "Bob", "emailAddress": "bob@example.test" }
            ]).to_string()),
            ("GET", "/rest/api/2/issue/createmeta") => (200, json!({
                "projects": [{ "key": "ATLAS", "issuetypes": [{ "id": "1", "name": "Bug" }, { "id": "2", "name": "Task" }] }]
            }).to_string()),
            ("PUT", "/rest/api/2/issue/ATLAS-7") => (204, "".to_string()),
            ("GET", "/rest/api/2/issue/ATLAS-7/transitions") => (200, json!({
                "transitions": [{ "id": "31", "name": "Done", "to": { "name": "Done" } }]
            }).to_string()),
            ("POST", "/rest/api/2/issue/ATLAS-7/transitions") => (204, "".to_string()),
            ("GET", "/rest/api/2/search") => (200, json!({
                "total": 5,
                "issues": [{ "id": "10007", "key": "ATLAS-7", "fields": {
                    "summary": "Jira issue", "description": "body", "status": { "name": "Done", "statusCategory": { "key": "done" } },
                    "assignee": { "displayName": "Bob" }, "reporter": { "displayName": "Alice" }, "labels": ["bug"],
                    "created": "2026-01-01T00:00:00Z", "updated": "2026-01-02T00:00:00Z",
                    "project": { "key": "ATLAS" }, "issuetype": { "name": "Bug" }
                } }]
            }).to_string()),
            _ => (404, json!({ "message": format!("no route {m} {path}?{query}") }).to_string()),
        }
    });
    let (providers, _store) = make_providers("phase4-43-jira");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "jira", "label": "Jira", "baseUrl": server.url(""), "username": "me@example.test", "email": "me@example.test", "token": "jira-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();

    let detail = providers.invoke("getIssue", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7", "page": 1, "perPage": 50
    })).unwrap();
    assert_eq!(detail["key"], "ATLAS-7");
    assert_eq!(detail["title"], "Jira issue");
    assert_eq!(detail["comments"][0]["body"], "Looking good");
    assert_eq!(
        detail["timeline"][0]["body"],
        "status: To Do -> In Progress"
    );
    assert_eq!(
        detail["attachments"][0]["url"],
        "https://jira.test/attachments/att1"
    );
    assert_eq!(detail["linkedPullRequests"][0]["repoFullName"], "acme/app");
    assert_eq!(detail["linkedPullRequests"][0]["number"], 12);
    assert_eq!(detail["subscribed"], true);

    let opts = providers
        .invoke(
            "getIssueOptions",
            &json!({ "id": id, "repoFullName": "ATLAS" }),
        )
        .unwrap();
    assert_eq!(opts["users"][0]["login"], "bob");
    assert_eq!(opts["issueTypes"].as_array().unwrap().len(), 2);

    let comment = providers.invoke("commentIssue", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7", "body": "New comment"
    })).unwrap();
    assert_eq!(comment["id"], "c2");
    let edited = providers.invoke("updateIssueComment", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7", "commentId": "c1", "body": "Edited"
    })).unwrap();
    assert_eq!(edited["body"], "Edited");
    providers.invoke("deleteIssueComment", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7", "commentId": "c1"
    })).unwrap();
    assert_eq!(server.requests_matching("DELETE", "/comment/c1").len(), 1);

    let uploaded = providers.invoke("uploadCommentAttachment", &json!({
        "id": id, "repoFullName": "ATLAS", "issueKey": "ATLAS-7", "dataBase64": attachment_b64, "name": "file.png", "contentType": "image/png"
    })).unwrap();
    assert_eq!(
        uploaded["markdown"],
        "![file.png](https://jira.test/attachments/att2)"
    );
    let att_req = server
        .requests_matching("POST", "/attachments")
        .pop()
        .unwrap();
    assert_eq!(att_req.header("x-atlassian-token"), "no-check");
    assert!(
        att_req
            .header("content-type")
            .contains("multipart/form-data"),
        "ct: {}",
        att_req.header("content-type")
    );
    assert!(att_req.body.contains("png-data"));

    providers.invoke("setIssueSubscription", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7", "subscribed": true
    })).unwrap();
    let watch_req = server.requests_matching("POST", "/watchers").pop().unwrap();
    assert_eq!(watch_req.body, "\"me\"");
    providers.invoke("setIssueSubscription", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7", "subscribed": false
    })).unwrap();
    assert!(server
        .requests_matching("DELETE", "/watchers")
        .pop()
        .unwrap()
        .path
        .contains("username=me"));

    let updated = providers.invoke("updateIssue", &json!({
        "id": id, "project": "ATLAS", "repoFullName": "ATLAS", "issueNumber": 7, "issueKey": "ATLAS-7",
        "title": "Edited Jira", "description": "Edited body", "labels": ["bug", "p1"], "assignees": ["bob"]
    })).unwrap();
    assert_eq!(updated["key"], "ATLAS-7");
    let put = server
        .requests_matching("PUT", "/rest/api/2/issue/ATLAS-7")
        .pop()
        .unwrap()
        .json();
    assert_eq!(put["fields"]["summary"], "Edited Jira");
    assert_eq!(put["fields"]["labels"], json!(["bug", "p1"]));
    assert_eq!(put["fields"]["assignee"]["accountId"], "acc-bob");

    let page = providers.invoke("listIssuesPage", &json!({
        "id": id, "project": "ATLAS", "state": "closed", "sort": "created", "direction": "asc",
        "page": 2, "perPage": 2, "search": "issue", "filters": { "assignee": "bob", "label": "bug", "noLabel": false }
    })).unwrap();
    let req = server
        .requests_matching("GET", "/rest/api/2/search")
        .pop()
        .unwrap();
    let decoded = req
        .path
        .replace("%20", " ")
        .replace("%22", "\"")
        .replace("%3D", "=")
        .replace("%28", "(")
        .replace("%29", ")");
    assert!(
        decoded.contains("project = \"ATLAS\""),
        "path: {}",
        req.path
    );
    assert!(
        decoded.contains("statusCategory = Done"),
        "path: {}",
        req.path
    );
    assert!(decoded.contains("assignee = \"bob\""), "path: {}", req.path);
    assert!(
        decoded.contains("labels in (\"bug\")"),
        "path: {}",
        req.path
    );
    assert!(
        decoded.contains("ORDER BY created ASC"),
        "path: {}",
        req.path
    );
    assert!(req.path.contains("startAt=2"), "path: {}", req.path);
    assert!(req.path.contains("maxResults=2"), "path: {}", req.path);
    assert_eq!(page["items"].as_array().unwrap().len(), 1);
    assert_eq!(page["hasMore"], true);
}

#[test]
fn phase4_43_azure_issue_detail_comments_edit_and_list_page() {
    let work_item = json!({
        "id": 42,
        "fields": {
            "System.Id": 42, "System.TeamProject": "Proj", "System.Title": "Azure work item",
            "System.Description": "<div>Steps:<br/>One<br/>Two &amp; more</div>",
            "System.State": "Active", "System.AssignedTo": { "displayName": "Dana" },
            "System.CreatedBy": { "displayName": "Alice" },
            "System.CreatedDate": "2026-01-01T00:00:00Z", "System.ChangedDate": "2026-01-02T00:00:00Z",
            "System.Tags": "bug; ui"
        },
        "relations": [
            { "rel": "AttachedFile", "url": "https://dev.azure.test/org/_apis/wit/attachments/att-9", "attributes": { "name": "spec.pdf" } },
            { "rel": "ArtifactLink", "url": "vstfs:///Git/PullRequestId/proj/repo/88", "attributes": { "name": "Pull Request" } }
        ]
    });
    let work_for_get = work_item.clone();
    let work_for_patch = work_item.clone();
    let server = MockServer::start(move |req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/org/_apis/wit/workitems/42") => (200, work_for_get.to_string()),
            ("GET", "/org/Proj/_apis/wit/workItems/42/comments") => (200, json!({
                "comments": [{ "id": 1, "text": "Azure comment", "createdBy": { "displayName": "Dana" }, "createdDate": "2026-01-02T01:00:00Z", "modifiedDate": null }]
            }).to_string()),
            ("POST", "/org/Proj/_apis/wit/workItems/42/comments") => (200, json!({
                "id": 2, "text": "New azure comment", "createdBy": { "displayName": "Dana" }, "createdDate": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("PATCH", "/org/Proj/_apis/wit/workItems/42/comments/1") => (200, json!({
                "id": 1, "text": "Edited azure", "createdBy": { "displayName": "Dana" }, "createdDate": "2026-01-02T01:00:00Z", "modifiedDate": "2026-01-03T00:00:00Z"
            }).to_string()),
            ("DELETE", "/org/Proj/_apis/wit/workItems/42/comments/1") => (204, "".to_string()),
            ("GET", "/org/_apis/wit/workitems/42/revisions") => (200, json!({
                "value": [
                    { "rev": 1, "fields": { "System.State": "New", "System.ChangedBy": { "displayName": "Alice" }, "System.ChangedDate": "2026-01-01T00:00:00Z" } },
                    { "rev": 2, "fields": { "System.State": "Active", "System.AssignedTo": { "displayName": "Dana" }, "System.ChangedBy": { "displayName": "Dana" }, "System.ChangedDate": "2026-01-02T00:00:00Z" } }
                ]
            }).to_string()),
            ("PATCH", "/org/_apis/wit/workitems/42") => {
                let ops = req.json();
                let mut updated = work_for_patch.clone();
                for op in ops.as_array().cloned().unwrap_or_default() {
                    let p = op["path"].as_str().unwrap_or("").to_string();
                    let v = op["value"].clone();
                    if p == "/fields/System.Title" { updated["fields"]["System.Title"] = v.clone(); }
                    if p == "/fields/System.Description" { updated["fields"]["System.Description"] = v.clone(); }
                    if p == "/fields/System.Tags" { updated["fields"]["System.Tags"] = v.clone(); }
                    if p == "/fields/System.State" { updated["fields"]["System.State"] = v.clone(); }
                    if p == "/fields/System.AssignedTo" { updated["fields"]["System.AssignedTo"] = json!({ "displayName": v }); }
                }
                (200, updated.to_string())
            }
            ("POST", "/org/Proj/_apis/wit/wiql") => (200, json!({ "workItems": [{ "id": 42 }, { "id": 43 }] }).to_string()),
            ("GET", "/org/_apis/wit/workitems") => {
                let mut w2 = work_for_get.clone();
                w2["id"] = json!(43);
                w2["fields"]["System.Title"] = json!("Second work item");
                w2["fields"]["System.State"] = json!("Active");
                w2["relations"] = json!([]);
                let ids = req.path.split("ids=").nth(1).unwrap_or("").split('&').next().unwrap_or("").to_string();
                let mut values = vec![work_for_get.clone(), w2];
                if !ids.is_empty() {
                    values.retain(|v| {
                        let id = v["id"].as_i64().unwrap_or(0).to_string();
                        ids.split(',').any(|x| x == id)
                    });
                }
                (200, json!({ "value": values }).to_string())
            }
            _ => (404, json!({ "message": format!("no route {m} {path}") }).to_string()),
        }
    });
    let (providers, _store) = make_providers("phase4-43-azure");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "azure-devops", "label": "Azure DevOps", "baseUrl": server.url("/org"), "token": "az-token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();

    let detail = providers.invoke("getIssue", &json!({
        "id": id, "project": "Proj", "repoFullName": "Proj", "issueNumber": 42, "issueKey": "#42", "page": 1, "perPage": 50
    })).unwrap();
    assert_eq!(detail["title"], "Azure work item");
    assert_eq!(detail["comments"][0]["body"], "Azure comment");
    assert_eq!(
        detail["timeline"].as_array().unwrap().len(),
        2,
        "detail: {detail}"
    );
    assert_eq!(
        detail["timeline"][1]["body"],
        "State: Active - Assigned to: Dana"
    );
    assert_eq!(detail["attachments"][0]["name"], "spec.pdf");
    assert_eq!(detail["linkedPullRequests"][0]["number"], 88);

    let created = providers.invoke("commentIssue", &json!({
        "id": id, "project": "Proj", "repoFullName": "Proj", "issueNumber": 42, "issueKey": "#42", "body": "New azure comment"
    })).unwrap();
    assert_eq!(created["id"], "2");
    let edited = providers.invoke("updateIssueComment", &json!({
        "id": id, "project": "Proj", "repoFullName": "Proj", "issueNumber": 42, "issueKey": "#42", "commentId": "1", "body": "Edited azure"
    })).unwrap();
    assert_eq!(edited["body"], "Edited azure");
    providers.invoke("deleteIssueComment", &json!({
        "id": id, "project": "Proj", "repoFullName": "Proj", "issueNumber": 42, "issueKey": "#42", "commentId": "1"
    })).unwrap();
    assert_eq!(server.requests_matching("DELETE", "/comments/1").len(), 1);

    let updated = providers.invoke("updateIssue", &json!({
        "id": id, "project": "Proj", "repoFullName": "Proj", "issueNumber": 42, "issueKey": "#42",
        "title": "Edited Azure", "description": "New desc", "assignees": ["Eve"], "labels": ["bug", "p1"], "state": "closed"
    })).unwrap();
    assert_eq!(updated["title"], "Edited Azure");
    let patch = server
        .requests_matching("PATCH", "/org/_apis/wit/workitems/42")
        .pop()
        .unwrap()
        .json();
    let paths: Vec<String> = patch
        .as_array()
        .unwrap()
        .iter()
        .map(|op| op["path"].as_str().unwrap_or("").to_string())
        .collect();
    assert!(paths.contains(&"/fields/System.Title".to_string()));
    assert!(paths.contains(&"/fields/System.Description".to_string()));
    assert!(paths.contains(&"/fields/System.Tags".to_string()));
    assert!(paths.contains(&"/fields/System.AssignedTo".to_string()));
    assert!(paths.contains(&"/fields/System.State".to_string()));
    assert_eq!(
        patch
            .as_array()
            .unwrap()
            .iter()
            .find(|op| op["path"] == "/fields/System.Tags")
            .unwrap()["value"],
        "bug; p1"
    );

    let page = providers.invoke("listIssuesPage", &json!({
        "id": id, "project": "Proj", "state": "open", "sort": "created", "direction": "desc",
        "page": 2, "perPage": 1, "search": "widget", "filters": { "assignee": "dana@example.test", "label": "bug" }
    })).unwrap();
    let wiql_req = server
        .requests_matching("POST", "/org/Proj/_apis/wit/wiql")
        .pop()
        .unwrap();
    let wiql = wiql_req.json()["query"].as_str().unwrap_or("").to_string();
    assert!(
        wiql.contains("[System.TeamProject] = 'Proj'"),
        "wiql: {wiql}"
    );
    assert!(
        wiql.contains("[System.Title] CONTAINS 'widget'"),
        "wiql: {wiql}"
    );
    assert!(
        wiql.contains("[System.AssignedTo] = 'dana@example.test'"),
        "wiql: {wiql}"
    );
    assert!(
        wiql.contains("[System.Tags] CONTAINS 'bug'"),
        "wiql: {wiql}"
    );
    assert!(
        wiql.contains("ORDER BY [System.CreatedDate] DESC"),
        "wiql: {wiql}"
    );
    // Page 2 of 2 items with perPage 1 returns the second item and no more pages.
    assert_eq!(page["items"].as_array().unwrap().len(), 1, "page: {page}");
    assert_eq!(page["items"][0]["number"], 43);
    assert_eq!(page["hasMore"], false);
    assert_eq!(page["total"], 2);
}

#[test]
fn phase4_43_trello_issue_detail_comments_attachment_edit_and_list_page() {
    let card_id = "5f0000000000000000000001";
    let card_json = json!({
        "id": card_id, "idShort": "5", "name": "Trello card", "desc": "Card description",
        "idList": "list1", "idBoard": "board1", "closed": false,
        "shortUrl": "https://trello.com/c/card5", "shortLink": "card5",
        "dateLastActivity": "2026-01-02T00:00:00Z",
        "labels": [{ "id": "lbl1", "name": "bug", "color": "red" }],
        "idLabels": ["lbl1"],
        "members": [{ "id": "mem1", "fullName": "Dana", "username": "dana" }],
        "idMembers": ["mem1"]
    });
    let card_for_get = card_json.clone();
    let card_for_list = card_json.clone();
    let card_for_after = card_json.clone();
    let server = MockServer::start(move |req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/1/boards/board1/lists") => (200, json!([
                { "id": "list1", "name": "To Do" }, { "id": "list2", "name": "Done" }
            ]).to_string()),
            ("GET", "/1/boards/board1/cards") => {
                let mut second = card_for_list.clone();
                second["id"] = json!("5f0000000000000000000002");
                second["idShort"] = json!("6");
                second["name"] = json!("Second card");
                second["labels"] = json!([]);
                second["idLabels"] = json!([]);
                second["members"] = json!([]);
                second["idMembers"] = json!([]);
                (200, json!([card_for_list, second]).to_string())
            }
            ("GET", "/1/cards/5f0000000000000000000001") => (200, card_for_get.to_string()),
            ("PUT", "/1/cards/5f0000000000000000000001") => (200, card_for_get.to_string()),
            ("GET", "/1/cards/5f0000000000000000000001/actions") => (200, json!([
                { "id": "action1", "type": "commentCard", "date": "2026-01-02T01:00:00Z",
                    "memberCreator": { "id": "mem1", "fullName": "Dana" }, "data": { "text": "Trello comment" } },
                { "id": "action2", "type": "updateCard", "date": "2026-01-02T02:00:00Z",
                    "memberCreator": { "id": "mem1", "fullName": "Dana" }, "data": { "list": { "name": "Done" } } }
            ]).to_string()),
            ("GET", "/1/cards/5f0000000000000000000001/attachments") => (200, json!([
                { "id": "att1", "name": "spec.pdf", "url": "https://trello.test/att1", "mimeType": "application/pdf", "bytes": 4096 }
            ]).to_string()),
            ("POST", "/1/cards/5f0000000000000000000001/actions/comments") => (200, json!({
                "id": "action3", "type": "commentCard", "date": "2026-01-03T00:00:00Z",
                "memberCreator": { "id": "mem1", "fullName": "Dana" }, "data": { "text": "New trello comment" }
            }).to_string()),
            ("PUT", "/1/actions/action1") => (200, json!({
                "id": "action1", "type": "commentCard", "date": "2026-01-02T01:00:00Z",
                "memberCreator": { "id": "mem1", "fullName": "Dana" }, "data": { "text": "Edited trello" }
            }).to_string()),
            ("DELETE", "/1/actions/action1") => (200, "{}".to_string()),
            ("POST", "/1/cards/5f0000000000000000000001/attachments") => (200, json!({
                "id": "att2", "name": "pic.png", "url": "https://trello.test/att2", "mimeType": "image/png"
            }).to_string()),
            ("GET", "/1/boards/board1/members") => (200, json!([
                { "id": "mem1", "fullName": "Dana", "username": "dana" },
                { "id": "mem2", "fullName": "Eve", "username": "eve" }
            ]).to_string()),
            ("GET", "/1/boards/board1/labels") => (200, json!([
                { "id": "lbl1", "name": "bug", "color": "red" },
                { "id": "lbl2", "name": "p1", "color": "orange" }
            ]).to_string()),
            ("POST", "/1/cards/5f0000000000000000000001/idMembers") => (200, json!({}).to_string()),
            ("DELETE", "/1/cards/5f0000000000000000000001/idMembers/mem1") => (200, json!({}).to_string()),
            ("POST", "/1/cards/5f0000000000000000000001/idLabels") => (200, json!({}).to_string()),
            ("DELETE", "/1/cards/5f0000000000000000000001/idLabels/lbl1") => (200, json!({}).to_string()),
            ("GET", "/1/members/me") => (200, json!({ "id": "me", "username": "trello_user", "fullName": "Trello User" }).to_string()),
            _ => {
                let _ = card_for_after.clone();
                (404, json!({ "message": format!("no route {m} {path}") }).to_string())
            }
        }
    });
    let (providers, _store) = make_providers("phase4-43-trello");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "trello", "label": "Trello", "baseUrl": server.url("/1"), "username": "key123", "token": "token456"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();

    let detail = providers.invoke("getIssue", &json!({
        "id": id, "project": "board1:Board", "repoFullName": "board1:Board", "issueNumber": 0, "issueKey": "5", "page": 1, "perPage": 50
    })).unwrap();
    assert_eq!(detail["title"], "Trello card");
    assert_eq!(detail["project"], "board1:Board");
    assert_eq!(detail["labels"], json!(["bug"]));
    assert_eq!(detail["assignees"], json!(["Dana"]));
    assert_eq!(detail["comments"][0]["body"], "Trello comment");
    assert_eq!(detail["timeline"][0]["body"], "updated card: Done");
    assert_eq!(detail["attachments"][0]["name"], "spec.pdf");

    let comment_key = detail["id"].as_str().unwrap().to_string();
    let created = providers.invoke("commentIssue", &json!({
        "id": id, "project": "board1:Board", "repoFullName": "board1:Board", "issueNumber": 0, "issueKey": comment_key, "body": "New trello comment"
    })).unwrap();
    assert_eq!(created["id"], "action3");
    let edited = providers.invoke("updateIssueComment", &json!({
        "id": id, "project": "board1:Board", "repoFullName": "board1:Board", "issueNumber": 0, "issueKey": comment_key, "commentId": "action1", "body": "Edited trello"
    })).unwrap();
    assert_eq!(edited["body"], "Edited trello");
    providers.invoke("deleteIssueComment", &json!({
        "id": id, "project": "board1:Board", "repoFullName": "board1:Board", "issueNumber": 0, "issueKey": comment_key, "commentId": "action1"
    })).unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/1/actions/action1")
            .len(),
        1
    );

    let b64 = base64::engine::general_purpose::STANDARD.encode(b"trello-png");
    let uploaded = providers.invoke("uploadCommentAttachment", &json!({
        "id": id, "repoFullName": "board1:Board", "issueKey": comment_key, "dataBase64": b64, "name": "pic.png", "contentType": "image/png"
    })).unwrap();
    assert_eq!(uploaded["markdown"], "![pic.png](https://trello.test/att2)");
    let att_req = server
        .requests_matching("POST", "/5f0000000000000000000001/attachments")
        .into_iter()
        .next()
        .expect("trello attachment request");
    assert!(
        !att_req.path.contains("key=") && !att_req.path.contains("token="),
        "credentials must not appear in URL: {}",
        att_req.path
    );
    let auth_header = att_req.header("authorization");
    assert!(
        auth_header.contains("oauth_consumer_key=\"key123\""),
        "auth header: {auth_header}"
    );
    assert!(
        auth_header.contains("oauth_token=\"token456\""),
        "auth header: {auth_header}"
    );
    assert!(att_req.body.contains("trello-png"));
    assert!(att_req.body.contains("filename=\"pic.png\""));

    let updated = providers.invoke("updateIssue", &json!({
        "id": id, "project": "board1:Board", "repoFullName": "board1:Board", "issueNumber": 0, "issueKey": comment_key,
        "title": "Edited card", "description": "Edited desc", "assignees": ["Eve"], "labels": ["p1"]
    })).unwrap();
    assert_eq!(updated["title"], "Trello card");
    let put_reqs = server.requests_matching("PUT", "/1/cards/5f0000000000000000000001");
    assert!(
        put_reqs.iter().any(|r| r.path.contains("name=Edited")),
        "put reqs: {:?}",
        put_reqs.iter().map(|r| r.path.clone()).collect::<Vec<_>>()
    );
    assert!(
        put_reqs.iter().any(|r| r.path.contains("desc=Edited")),
        "put reqs should include desc"
    );
    assert!(server
        .requests_matching("POST", "/idMembers")
        .iter()
        .any(|r| r.path.contains("value=mem2")));
    assert!(server.requests_matching("DELETE", "/idMembers/mem1").len() == 1);
    assert!(server
        .requests_matching("POST", "/idLabels")
        .iter()
        .any(|r| r.path.contains("value=lbl2")));
    assert!(server.requests_matching("DELETE", "/idLabels/lbl1").len() == 1);

    let page = providers.invoke("listIssuesPage", &json!({
        "id": id, "project": "board1:Board", "state": "open", "sort": "updated", "direction": "desc",
        "page": 1, "perPage": 1, "filters": { "label": "bug", "assignee": "Dana" }
    })).unwrap();
    assert_eq!(page["items"].as_array().unwrap().len(), 1, "page: {page}");
    assert_eq!(page["items"][0]["key"], "5");
    assert_eq!(
        page["hasMore"], false,
        "only one card matches label bug: {page}"
    );
}
