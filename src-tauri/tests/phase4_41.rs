#![recursion_limit = "512"]
mod common;

use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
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
fn phase4_41_github_metadata_search_and_projects_permission_error() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let full = req.path.as_str();
        let m = req.method.as_str();
        match (m, path.as_str()) {
            ("GET", "/api/user") => (200, json!({ "login": "tester" }).to_string()),
            ("GET", "/api/repos/acme/app/assignees") => (200, json!([
                { "login": "alice", "name": "Alice", "avatar_url": "https://a/alice" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/collaborators") => (200, json!([
                { "login": "bob", "name": "Bob", "avatar_url": "https://a/bob" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/labels") => (200, json!([
                { "name": "bug", "color": "ff0000", "description": "Something broken" },
                { "name": "frontend", "color": "00ff00", "description": "UI" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/milestones") => (200, json!([
                { "number": 3, "title": "v1.0", "state": "open", "description": "First release" }
            ]).to_string()),
            ("GET", "/api/repos/acme/app/teams") => (200, json!([
                { "id": 7, "slug": "platform", "name": "Platform", "description": "Platform team", "organization": { "login": "acme", "avatar_url": "https://a/org" } }
            ]).to_string()),
            ("GET", "/api/orgs/acme/teams") => (200, json!([
                { "id": 8, "slug": "qa", "name": "Quality", "description": "QA team", "organization": { "login": "acme" } }
            ]).to_string()),
            ("GET", "/api/search/issues") => (200, json!({
                "total_count": 2,
                "items": [
                    { "number": 42, "title": "Fix login bug", "state": "open", "html_url": "https://github.com/acme/app/issues/42", "repository_url": "https://api.github.com/repos/acme/app" },
                    { "number": 43, "title": "A pull request", "state": "open", "html_url": "https://github.com/acme/app/pull/43", "repository_url": "https://api.github.com/repos/acme/app", "pull_request": { "url": "https://api.github.com/repos/acme/app/pulls/43" } }
                ]
            }).to_string()),
            ("POST", "/api/graphql") => {
                let body = req.json();
                let q = body["query"].as_str().unwrap_or("");
                if q.contains("projectsV2") {
                    (200, json!({ "data": { "repository": { "projectsV2": { "nodes": [
                        { "id": "PVT_1", "title": "Roadmap", "number": 1, "closed": false, "fields": { "nodes": [
                            { "id": "PVF_1", "name": "Status", "dataType": "SINGLE_SELECT", "options": [{ "id": "OPT_1", "name": "Todo" }] }
                        ] } },
                        { "id": "PVT_2", "title": "Bugs", "number": 2, "closed": false, "fields": { "nodes": [] } }
                    ] } } } }).to_string())
                } else {
                    (200, json!({ "data": {} }).to_string())
                }
            }
            ("GET", "/api/repos/acme/app/projects") => (200, "[]".to_string()),
            _ => {
                let _ = full;
                (404, json!({ "message": format!("no mock route for {m} {full}") }).to_string())
            }
        }
    });
    let (providers, _store) = make_providers("phase4-41-github");
    let saved = providers.invoke("saveConfig", &json!({ "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_phase41" })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": id }))
            .unwrap()["ok"],
        true
    );

    let users = providers
        .invoke(
            "searchPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app", "kind": "users", "query": "ali" }),
        )
        .unwrap();
    assert_eq!(users["items"].as_array().unwrap().len(), 1);
    assert_eq!(users["items"][0]["login"], "alice");
    let no_users = providers
        .invoke(
            "searchPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app", "kind": "users", "query": "zzz" }),
        )
        .unwrap();
    assert_eq!(no_users["items"].as_array().unwrap().len(), 0);
    let labels = providers
        .invoke(
            "searchPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app", "kind": "labels", "query": "bug" }),
        )
        .unwrap();
    assert_eq!(labels["items"].as_array().unwrap().len(), 1);
    assert_eq!(labels["items"][0]["name"], "bug");
    let milestones = providers
        .invoke(
            "searchPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app", "kind": "milestones", "query": "v1" }),
        )
        .unwrap();
    assert_eq!(milestones["items"][0]["number"], 3);
    let teams = providers
        .invoke(
            "searchPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app", "kind": "teams", "query": "qa" }),
        )
        .unwrap();
    assert_eq!(teams["items"].as_array().unwrap().len(), 1);
    assert_eq!(teams["items"][0]["slug"], "qa");
    let issues = providers.invoke("searchPullRequestOptions", &json!({ "id": id, "repoFullName": "acme/app", "kind": "issues", "query": "login", "page": 1, "perPage": 10 })).unwrap();
    assert_eq!(
        issues["items"].as_array().unwrap().len(),
        1,
        "issues: {issues}"
    );
    assert_eq!(issues["items"][0]["number"], 42);
    assert_eq!(issues["total"], 2);
    let projects = providers
        .invoke(
            "searchPullRequestOptions",
            &json!({ "id": id, "repoFullName": "acme/app", "kind": "projects", "query": "road" }),
        )
        .unwrap();
    assert_eq!(
        projects["items"].as_array().unwrap().len(),
        1,
        "projects: {projects}"
    );
    assert_eq!(projects["items"][0]["id"], "PVT_1");
    assert_eq!(projects["items"][0]["fields"][0]["name"], "Status");

    // Pagination across provider results.
    let labels_page = providers.invoke("searchPullRequestOptions", &json!({ "id": id, "repoFullName": "acme/app", "kind": "labels", "page": 1, "perPage": 1 })).unwrap();
    assert_eq!(labels_page["items"].as_array().unwrap().len(), 1);
    assert_eq!(labels_page["hasMore"], true);
    assert_eq!(labels_page["total"], 2);

    // Projects permission error is surfaced instead of silently returning an empty list.
    let denied = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (req.method.as_str(), path.as_str()) {
            ("GET", "/api/user") => (200, json!({ "login": "tester" }).to_string()),
            ("POST", "/api/graphql") => (200, json!({ "errors": [{ "message": "Resource not accessible by personal access token: missing read:project scope" }] }).to_string()),
            ("GET", "/api/repos/acme/app/projects") => (403, json!({ "message": "Resource not accessible by personal access token" }).to_string()),
            _ => (404, json!({ "message": "not found" }).to_string()),
        }
    });
    let saved_denied = providers.invoke("saveConfig", &json!({ "kind": "github", "label": "GitHub denied", "baseUrl": denied.url("/api"), "token": "ghp_denied" })).unwrap();
    let denied_id = saved_denied["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": denied_id }))
            .unwrap()["ok"],
        true
    );
    let opts = providers
        .invoke(
            "getPullRequestOptions",
            &json!({ "id": denied_id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(opts["projects"].as_array().unwrap().len(), 0);
    assert!(
        opts["projectsError"]
            .as_str()
            .unwrap_or("")
            .contains("read:project"),
        "opts: {opts}"
    );
}

#[test]
fn phase4_41_bitbucket_azure_creation_fields() {
    // Bitbucket Cloud: reviewer lookup and create reviewers field.
    let bb = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        match (m, path.as_str()) {
            ("GET", "/2.0/user") => (200, json!({ "display_name": "Cloud User", "username": "cloudy" }).to_string()),
            ("GET", "/2.0/repositories") => (200, json!({ "values": [{ "full_name": "acme/app", "name": "app", "workspace": { "slug": "acme" } }] }).to_string()),
            ("GET", "/2.0/workspaces/acme/members") => (200, json!({ "values": [
                { "user": { "uuid": "{alice-uuid}", "nickname": "alice", "display_name": "Alice", "links": { "avatar": { "href": "https://a/alice" } } } }
            ] }).to_string()),
            ("GET", "/2.0/repositories/acme/app/default-reviewers") => (200, json!({ "values": [] }).to_string()),
            ("POST", "/2.0/repositories/acme/app/pullrequests") => (201, json!({
                "id": 9, "title": "Cloud PR", "description": "Desc", "state": "OPEN", "draft": false,
                "author": { "display_name": "Cloud User" },
                "source": { "branch": { "name": "feature/x" } }, "destination": { "branch": { "name": "main" } },
                "links": { "html": { "href": "https://bitbucket.org/acme/app/pull-requests/9" } },
                "created_on": "2026-01-01T00:00:00Z", "updated_on": "2026-01-01T00:00:00Z"
            }).to_string()),
            _ => (404, json!({ "message": "not found" }).to_string()),
        }
    });
    let (providers, _store) = make_providers("phase4-41-bbcloud");
    let saved_bb = providers.invoke("saveConfig", &json!({ "kind": "bitbucket", "label": "Bitbucket", "baseUrl": bb.url("/2.0"), "username": "cloudy", "token": "bb-pass" })).unwrap();
    let bb_id = saved_bb["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": bb_id }))
            .unwrap()["ok"],
        true
    );
    let bb_opts = providers
        .invoke(
            "getPullRequestOptions",
            &json!({ "id": bb_id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(bb_opts["users"][0]["login"], "alice");
    assert_eq!(bb_opts["users"][0]["id"], "{alice-uuid}");
    let created_bb = providers.invoke("createPullRequest", &json!({ "id": bb_id, "input": {
        "repoFullName": "acme/app", "title": "Cloud PR", "description": "Desc", "sourceBranch": "feature/x", "targetBranch": "main",
        "reviewers": ["alice"]
    } })).unwrap();
    assert_eq!(created_bb["number"], 9);
    let bb_create = bb
        .requests_matching("POST", "/2.0/repositories/acme/app/pullrequests")
        .pop()
        .unwrap();
    assert_eq!(
        bb_create.json()["reviewers"],
        json!([{ "uuid": "{alice-uuid}" }])
    );
    assert_eq!(bb_create.json()["close_source_branch"], true);

    // Bitbucket Data Center: reviewer options and create reviewers array.
    let dc = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        match (m, path.as_str()) {
            ("GET", "/rest/api/1.0/projects/PROJ") => (200, json!({ "key": "PROJ" }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app") => (200, json!({ "slug": "app", "name": "app", "project": { "key": "PROJ", "name": "Project" } }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/repos") => (200, json!({ "isLastPage": true, "values": [{ "slug": "app", "name": "app", "project": { "key": "PROJ", "name": "Project" } }] }).to_string()),
            ("GET", "/rest/api/1.0/projects/PROJ/permissions/users") => (200, json!({ "isLastPage": true, "values": [
                { "user": { "name": "alice", "displayName": "Alice", "emailAddress": "alice@example.test" } }
            ] }).to_string()),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests") => (201, json!({
                "id": 12, "title": "DC PR", "description": "Desc", "state": "OPEN",
                "author": { "user": { "displayName": "Alice" } },
                "fromRef": { "id": "refs/heads/feature/x", "latestCommit": "abc" }, "toRef": { "id": "refs/heads/main", "latestCommit": "def" },
                "links": { "self": [{ "href": "https://bbdc.example.test/projects/PROJ/repos/app/pull-requests/12" }] },
                "createdDate": 1767225600000i64, "updatedDate": 1767225600000i64
            }).to_string()),
            _ => (404, json!({ "message": "not found" }).to_string()),
        }
    });
    let saved_dc = providers.invoke("saveConfig", &json!({ "kind": "bitbucket-datacenter", "label": "Bitbucket DC", "baseUrl": dc.url("/rest/api/1.0"), "token": "dc-token" })).unwrap();
    let dc_id = saved_dc["id"].as_str().unwrap().to_string();
    let dc_opts = providers
        .invoke(
            "getPullRequestOptions",
            &json!({ "id": dc_id, "repoFullName": "PROJ/app" }),
        )
        .unwrap();
    assert_eq!(dc_opts["users"][0]["login"], "alice", "dc opts: {dc_opts}");
    let created_dc = providers.invoke("createPullRequest", &json!({ "id": dc_id, "input": {
        "repoFullName": "PROJ/app", "title": "DC PR", "description": "Desc", "sourceBranch": "feature/x", "targetBranch": "main",
        "reviewers": ["alice"], "draft": true
    } })).unwrap();
    assert_eq!(created_dc["number"], 12);
    let dc_create = dc
        .requests_matching("POST", "/projects/PROJ/repos/app/pull-requests")
        .pop()
        .unwrap();
    assert_eq!(
        dc_create.json()["reviewers"],
        json!([{ "user": { "name": "alice" } }])
    );
    assert_eq!(dc_create.json()["draft"], true);

    // Azure DevOps: reviewer identities, labels and linked work items after create.
    let az = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        match (m, path.as_str()) {
            ("GET", "/org/_apis/connectionData") => (200, json!({ "authenticatedUser": { "id": "user-guid-me", "providerDisplayName": "Me" } }).to_string()),
            ("GET", "/org/_apis/graph/users") => (200, json!({ "value": [
                { "id": "user-guid-alice", "principalName": "alice@acme.test", "mailAddress": "alice@acme.test", "displayName": "Alice" }
            ] }).to_string()),
            ("POST", "/org/Proj/_apis/git/repositories/app/pullrequests") => (201, json!({
                "pullRequestId": 9, "title": "Azure PR", "description": "Desc", "status": "active", "isDraft": false,
                "createdBy": { "displayName": "Me" },
                "sourceRefName": "refs/heads/feature/x", "targetRefName": "refs/heads/main",
                "creationDate": "2026-01-01T00:00:00Z",
                "repository": { "name": "app", "project": { "name": "Proj" } }
            }).to_string()),
            ("POST", "/org/Proj/_apis/git/repositories/app/pullRequests/9/labels") => (200, json!({ "name": "bug" }).to_string()),
            ("POST", "/org/Proj/_apis/git/repositories/app/pullRequests/9/workItems") => (200, "{}".to_string()),
            _ => (404, json!({ "message": format!("no route {m} {path}") }).to_string()),
        }
    });
    let saved_az = providers.invoke("saveConfig", &json!({ "kind": "azure-devops", "label": "Azure DevOps", "baseUrl": az.url("/org"), "token": "az-token" })).unwrap();
    let az_id = saved_az["id"].as_str().unwrap().to_string();
    assert_eq!(
        providers
            .invoke("testConnection", &json!({ "id": az_id }))
            .unwrap()["ok"],
        true
    );
    let az_opts = providers
        .invoke(
            "getPullRequestOptions",
            &json!({ "id": az_id, "repoFullName": "Proj/app" }),
        )
        .unwrap();
    assert_eq!(
        az_opts["users"][0]["login"], "alice@acme.test",
        "az opts: {az_opts}"
    );
    assert_eq!(az_opts["users"][0]["id"], "user-guid-alice");
    let created_az = providers.invoke("createPullRequest", &json!({ "id": az_id, "input": {
        "repoFullName": "Proj/app", "title": "Azure PR", "description": "Desc", "sourceBranch": "feature/x", "targetBranch": "main",
        "reviewers": ["Alice"], "labels": ["bug"], "draft": true, "linkedIssues": [42]
    } })).unwrap();
    assert_eq!(created_az["number"], 9);
    let az_create = az
        .requests_matching("POST", "/org/Proj/_apis/git/repositories/app/pullrequests")
        .pop()
        .unwrap();
    assert_eq!(
        az_create.json()["reviewers"],
        json!([{ "id": "user-guid-alice" }])
    );
    assert_eq!(az_create.json()["isDraft"], true);
    let az_label = az
        .requests_matching("POST", "/pullRequests/9/labels")
        .pop()
        .unwrap();
    assert_eq!(az_label.json()["name"], "bug");
    let az_work = az
        .requests_matching("POST", "/pullRequests/9/workItems")
        .pop()
        .unwrap();
    assert_eq!(az_work.json()["id"], 42);
}
