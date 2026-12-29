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
fn phase4_42_merge_methods_and_delete_branch_propagation() {
    // Bitbucket Cloud: strategy + close_source_branch follow the selected method/toggle.
    let bb = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("POST", "/2.0/repositories/acme/app/pullrequests/7/merge") => (
                200,
                json!({ "merge_commit": { "hash": "abc" } }).to_string(),
            ),
            _ => (
                404,
                json!({ "message": format!("no route {m} {path}") }).to_string(),
            ),
        }
    });
    let (providers, _store) = make_providers("phase4-42-bbcloud");
    let saved = providers.invoke("saveConfig", &json!({ "kind": "bitbucket", "label": "Bitbucket", "baseUrl": bb.url("/2.0"), "token": "bb-token" })).unwrap();
    let bb_id = saved["id"].as_str().unwrap().to_string();
    let merged = providers.invoke("mergePullRequest", &json!({ "id": bb_id, "repoFullName": "acme/app", "number": 7, "method": "squash", "deleteBranch": false })).unwrap();
    assert_eq!(merged["merged"], true);
    let req = bb
        .requests_matching("POST", "/pullrequests/7/merge")
        .pop()
        .unwrap();
    assert_eq!(req.json()["merge_strategy"], "squash");
    assert_eq!(req.json()["close_source_branch"], false);
    providers.invoke("mergePullRequest", &json!({ "id": bb_id, "repoFullName": "acme/app", "number": 7, "method": "rebase", "deleteBranch": true })).unwrap();
    let req = bb
        .requests_matching("POST", "/pullrequests/7/merge")
        .pop()
        .unwrap();
    assert_eq!(req.json()["merge_strategy"], "fast_forward");
    assert_eq!(req.json()["close_source_branch"], true);

    // Bitbucket Data Center: merge strategy ids (including rebase) and branch cleanup toggle.
    let dc = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12") => (
                200,
                json!({
                    "id": 12, "version": 5, "title": "DC PR", "state": "OPEN",
                    "fromRef": { "id": "refs/heads/feature/x", "displayId": "feature/x" },
                    "toRef": { "id": "refs/heads/main" }
                })
                .to_string(),
            ),
            ("POST", "/rest/api/1.0/projects/PROJ/repos/app/pull-requests/12/merge") => {
                (200, json!({}).to_string())
            }
            ("DELETE", "/rest/api/1.0/projects/PROJ/repos/app/branches") => (204, "".to_string()),
            _ => (
                404,
                json!({ "message": format!("no route {m} {path}") }).to_string(),
            ),
        }
    });
    let saved = providers.invoke("saveConfig", &json!({ "kind": "bitbucket-datacenter", "label": "Bitbucket DC", "baseUrl": dc.url("/rest/api/1.0"), "token": "dc-token" })).unwrap();
    let dc_id = saved["id"].as_str().unwrap().to_string();
    providers.invoke("mergePullRequest", &json!({ "id": dc_id, "repoFullName": "PROJ/app", "number": 12, "method": "rebase", "deleteBranch": false })).unwrap();
    let req = dc
        .requests_matching("POST", "/pull-requests/12/merge")
        .pop()
        .unwrap();
    assert_eq!(req.json()["strategyId"], "rebase-no-ff");
    assert_eq!(
        dc.requests_matching("DELETE", "/branches").len(),
        0,
        "deleteBranch=false must keep the branch"
    );
    providers.invoke("mergePullRequest", &json!({ "id": dc_id, "repoFullName": "PROJ/app", "number": 12, "method": "squash", "deleteBranch": true })).unwrap();
    let req = dc
        .requests_matching("POST", "/pull-requests/12/merge")
        .pop()
        .unwrap();
    assert_eq!(req.json()["strategyId"], "squash");
    let del = dc.requests_matching("DELETE", "/branches").pop().unwrap();
    assert_eq!(del.json()["name"], "feature/x");

    // Azure DevOps: merge strategy and deleteSourceBranch completion option.
    let az = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        match (m, path.as_str()) {
            ("GET", "/org/Proj/_apis/git/repositories/app/pullrequests/3") => (200, json!({
                "pullRequestId": 3, "title": "Azure PR", "status": "active",
                "sourceRefName": "refs/heads/feature/x", "targetRefName": "refs/heads/main",
                "lastMergeSourceCommit": { "commitId": "azsrc" }, "reviewers": []
            }).to_string()),
            ("PATCH", "/org/Proj/_apis/git/repositories/app/pullrequests/3") => (200, json!({
                "pullRequestId": 3, "status": "completed", "sourceRefName": "refs/heads/feature/x", "targetRefName": "refs/heads/main"
            }).to_string()),
            _ => (404, json!({ "message": format!("no route {m} {path}") }).to_string()),
        }
    });
    let saved = providers.invoke("saveConfig", &json!({ "kind": "azure-devops", "label": "Azure", "baseUrl": az.url("/org"), "token": "az-token" })).unwrap();
    let az_id = saved["id"].as_str().unwrap().to_string();
    providers.invoke("mergePullRequest", &json!({ "id": az_id, "repoFullName": "Proj/app", "number": 3, "method": "rebase", "deleteBranch": false })).unwrap();
    let req = az
        .requests_matching("PATCH", "/pullrequests/3")
        .pop()
        .unwrap();
    assert_eq!(req.json()["completionOptions"]["mergeStrategy"], "rebase");
    assert_eq!(req.json()["completionOptions"]["deleteSourceBranch"], false);
    providers.invoke("mergePullRequest", &json!({ "id": az_id, "repoFullName": "Proj/app", "number": 3, "method": "squash", "deleteBranch": true })).unwrap();
    let req = az
        .requests_matching("PATCH", "/pullrequests/3")
        .pop()
        .unwrap();
    assert_eq!(req.json()["completionOptions"]["mergeStrategy"], "squash");
    assert_eq!(req.json()["completionOptions"]["deleteSourceBranch"], true);

    // GitLab: squash flag and should_remove_source_branch follow method + toggle.
    let gl = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        if m == "PUT" && path.ends_with("/merge_requests/5/merge") {
            (
                200,
                json!({ "state": "merged", "merge_commit_sha": "glsha" }).to_string(),
            )
        } else {
            (
                404,
                json!({ "message": format!("no route {m} {path}") }).to_string(),
            )
        }
    });
    let saved = providers.invoke("saveConfig", &json!({ "kind": "gitlab", "label": "GitLab", "baseUrl": gl.url("/api/v4"), "token": "gl-token" })).unwrap();
    let gl_id = saved["id"].as_str().unwrap().to_string();
    providers.invoke("mergePullRequest", &json!({ "id": gl_id, "repoFullName": "group/proj", "number": 5, "method": "rebase", "deleteBranch": false })).unwrap();
    let req = gl.requests_matching("PUT", "/merge").pop().unwrap();
    assert_eq!(req.json()["squash"], false);
    assert_eq!(req.json()["should_remove_source_branch"], false);
    providers.invoke("mergePullRequest", &json!({ "id": gl_id, "repoFullName": "group/proj", "number": 5, "method": "squash", "deleteBranch": true })).unwrap();
    let req = gl.requests_matching("PUT", "/merge").pop().unwrap();
    assert_eq!(req.json()["squash"], true);
    assert_eq!(req.json()["should_remove_source_branch"], true);
}

#[test]
fn phase4_42_comment_attachment_upload_and_url_fallback() {
    // GitLab multipart upload returns markdown pointing at the uploaded file.
    let gl = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        if m == "POST" && path.ends_with("/uploads") {
            (
                201,
                json!({
                    "alt": "file.png",
                    "url": "/uploads/abc123/file.png",
                    "full_path": "/group/proj/uploads/abc123/file.png",
                    "markdown": "![file.png](/group/proj/uploads/abc123/file.png)"
                })
                .to_string(),
            )
        } else {
            (
                404,
                json!({ "message": format!("no route {m} {path}") }).to_string(),
            )
        }
    });
    let (providers, _store) = make_providers("phase4-42-attachments");
    let saved = providers.invoke("saveConfig", &json!({ "kind": "gitlab", "label": "GitLab", "baseUrl": gl.url("/api/v4"), "token": "gl-token" })).unwrap();
    let gl_id = saved["id"].as_str().unwrap().to_string();
    let b64 = base64::engine::general_purpose::STANDARD.encode(b"png-bytes");
    let uploaded = providers.invoke("uploadCommentAttachment", &json!({
        "id": gl_id, "repoFullName": "group/proj", "dataBase64": b64, "name": "file.png", "contentType": "image/png"
    })).unwrap();
    assert_eq!(
        uploaded["markdown"],
        "![file.png](/group/proj/uploads/abc123/file.png)"
    );
    assert_eq!(
        uploaded["url"],
        gl.url("/api/v4/group/proj/uploads/abc123/file.png")
    );
    let req = gl.requests_matching("POST", "/uploads").pop().unwrap();
    assert!(
        req.header("content-type").contains("multipart/form-data"),
        "content-type: {}",
        req.header("content-type")
    );
    assert!(
        req.body.contains("filename=\"file.png\""),
        "body: {}",
        req.body
    );
    assert!(req.body.contains("png-bytes"), "body: {}", req.body);

    // Azure DevOps attachment upload + image markdown.
    let az = MockServer::start(|req| {
        let m = req.method.as_str();
        let path = req.path.split('?').next().unwrap_or("").to_string();
        if m == "POST" && path.ends_with("/_apis/wit/attachments") {
            (201, json!({ "id": "att-1", "url": "https://dev.azure.com/org/Proj/_apis/wit/attachments/att-1" }).to_string())
        } else {
            (
                404,
                json!({ "message": format!("no route {m} {path}") }).to_string(),
            )
        }
    });
    let saved = providers.invoke("saveConfig", &json!({ "kind": "azure-devops", "label": "Azure", "baseUrl": az.url("/org"), "token": "az-token" })).unwrap();
    let az_id = saved["id"].as_str().unwrap().to_string();
    let uploaded = providers.invoke("uploadCommentAttachment", &json!({
        "id": az_id, "repoFullName": "Proj/app", "dataBase64": b64, "name": "diagram.png", "contentType": "image/png"
    })).unwrap();
    assert_eq!(
        uploaded["markdown"],
        "![diagram.png](https://dev.azure.com/org/Proj/_apis/wit/attachments/att-1)"
    );
    let req = az
        .requests_matching("POST", "/_apis/wit/attachments")
        .pop()
        .unwrap();
    assert!(
        req.path.contains("fileName=diagram.png"),
        "path: {}",
        req.path
    );
    assert_eq!(req.body, "png-bytes");

    // GitHub: hosted URL insertion works for every provider; raw file upload gives actionable guidance.
    let saved = providers.invoke("saveConfig", &json!({ "kind": "github", "label": "GitHub", "baseUrl": "http://127.0.0.1:9/api", "token": "ghp_token" })).unwrap();
    let gh_id = saved["id"].as_str().unwrap().to_string();
    let by_url = providers.invoke("uploadCommentAttachment", &json!({
        "id": gh_id, "repoFullName": "acme/app", "url": "https://example.test/shot.png", "name": "shot.png"
    })).unwrap();
    assert_eq!(
        by_url["markdown"],
        "![shot.png](https://example.test/shot.png)"
    );
    let by_link = providers.invoke("uploadCommentAttachment", &json!({
        "id": gh_id, "repoFullName": "acme/app", "url": "https://example.test/spec.pdf", "name": "spec.pdf"
    })).unwrap();
    assert_eq!(
        by_link["markdown"],
        "[spec.pdf](https://example.test/spec.pdf)"
    );
    let failed = providers.invoke("uploadCommentAttachment", &json!({
        "id": gh_id, "repoFullName": "acme/app", "dataBase64": b64, "name": "file.png", "contentType": "image/png"
    }));
    assert!(failed.is_err());
    let err = failed.unwrap_err();
    assert!(err.contains("REST attachment upload API"), "err: {err}");
    assert!(
        err.contains("URL"),
        "err should suggest URL fallback: {err}"
    );
}
