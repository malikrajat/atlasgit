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

#[test]
fn github_actions_cicd_flow_with_mock_server() {
    let workflow_yaml = "\
name: CI
on:
  push:
    branches: [main]
  workflow_dispatch:
    inputs:
      environment:
        description: Target environment
        required: true
        default: staging
        type: choice
        options:
          - staging
          - production
      dry_run:
        description: Dry run only
        type: boolean
        default: false
      version:
        description: Version label
        default: dev
";
    let run1 = json!({
        "id": 100, "name": "CI", "display_title": "Fix build", "run_number": 12, "workflow_id": 1, "event": "push",
        "status": "in_progress", "conclusion": null, "head_branch": "main", "head_sha": "abc123def456",
        "actor": { "login": "alice" }, "run_attempt": 1, "html_url": "https://github.com/acme/app/actions/runs/100",
        "jobs_url": "https://api.github.com/repos/acme/app/actions/runs/100/jobs",
        "logs_url": "https://api.github.com/repos/acme/app/actions/runs/100/logs",
        "check_suite_id": 900, "created_at": "2026-01-05T10:00:00Z", "updated_at": "2026-01-05T10:05:00Z", "run_started_at": "2026-01-05T10:00:01Z"
    });
    let run2 = json!({
        "id": 101, "name": "Release", "display_title": "Release v1.0.0", "run_number": 3, "workflow_id": 2, "event": "release",
        "status": "completed", "conclusion": "failure", "head_branch": "main", "head_sha": "def456abc789",
        "actor": { "login": "bob" }, "run_attempt": 2, "html_url": "https://github.com/acme/app/actions/runs/101",
        "check_suite_id": 901, "created_at": "2026-01-04T10:00:00Z", "updated_at": "2026-01-04T10:15:00Z"
    });
    let job1 = json!({
        "id": 1001, "run_id": 100, "run_attempt": 1, "name": "build", "status": "in_progress", "conclusion": null,
        "started_at": "2026-01-05T10:00:05Z", "completed_at": null, "html_url": "https://github.com/acme/app/actions/runs/100/job/1001",
        "check_run_url": "https://api.github.com/repos/acme/app/check-runs/1001", "labels": ["ubuntu-latest"],
        "runner_id": 3, "runner_name": "runner-1", "runner_group_name": "Default",
        "steps": [
            { "name": "Set up job", "number": 1, "status": "completed", "conclusion": "success", "started_at": "2026-01-05T10:00:05Z", "completed_at": "2026-01-05T10:00:10Z" },
            { "name": "Run tests", "number": 2, "status": "in_progress", "conclusion": null, "started_at": "2026-01-05T10:00:11Z", "completed_at": null }
        ]
    });
    let job2 = json!({
        "id": 1002, "run_id": 100, "run_attempt": 1, "name": "lint", "status": "completed", "conclusion": "success",
        "started_at": "2026-01-05T10:00:05Z", "completed_at": "2026-01-05T10:01:05Z",
        "html_url": "https://github.com/acme/app/actions/runs/100/job/1002", "labels": ["ubuntu-latest"],
        "runner_id": 3, "runner_name": "runner-1", "runner_group_name": "Default",
        "steps": [{ "name": "Run lint", "number": 1, "status": "completed", "conclusion": "success", "started_at": "2026-01-05T10:00:05Z", "completed_at": "2026-01-05T10:01:05Z" }]
    });
    let artifact = json!({
        "id": 500, "name": "coverage-report", "size_in_bytes": 4096,
        "url": "https://api.github.com/repos/acme/app/actions/artifacts/500",
        "archive_download_url": "https://api.github.com/repos/acme/app/actions/artifacts/500/zip",
        "expired": false, "created_at": "2026-01-05T10:10:00Z", "expires_at": "2026-04-05T10:10:00Z",
        "updated_at": "2026-01-05T10:10:00Z", "node_id": "MDg6QXJ0aWZhY3Q1MDA=", "workflow_run": { "id": 100, "repository_id": 1, "head_repository_id": 1, "head_branch": "main", "head_sha": "abc123def456" }
    });
    let cache = json!({
        "id": 9, "key": "npm-cache-abc", "ref": "refs/heads/main", "version": "v1", "size_in_bytes": 8192,
        "created_at": "2026-01-05T10:00:00Z", "last_accessed_at": "2026-01-05T10:20:00Z"
    });
    let deployment = json!({
        "id": 70, "node_id": "DE_kwDO", "ref": "main", "sha": "abc123def456", "task": "deploy", "environment": "production",
        "description": "Deploy release", "creator": { "login": "alice" },
        "created_at": "2026-01-05T11:00:00Z", "updated_at": "2026-01-05T11:00:01Z",
        "statuses_url": "https://api.github.com/repos/acme/app/deployments/70/statuses",
        "repository_url": "https://api.github.com/repos/acme/app", "transient_environment": false, "production_environment": true
    });
    let deployment_status = json!({
        "id": 71, "state": "success", "description": "Deployed", "environment": "production",
        "environment_url": "https://app.example.test", "log_url": "https://ci.example.test/logs/70",
        "target_url": "https://ci.example.test/build/70", "creator": { "login": "alice" },
        "created_at": "2026-01-05T11:02:00Z", "updated_at": "2026-01-05T11:02:00Z"
    });
    let public_key = base64::engine::general_purpose::STANDARD.encode([7u8; 32]);
    let server = MockServer::start(move |req| {
        let full = req.path.as_str();
        let path = full.split('?').next().unwrap_or("").to_string();
        let m = req.method.as_str();
        let p = path.as_str();
        let q = full;
        match (m, p) {
            ("GET", "/api/user") => (200, json!({ "login": "tester" }).to_string()),
            ("GET", "/api/repos/acme/app/actions/workflows") => (200, json!({
                "total_count": 2,
                "workflows": [
                    { "id": 1, "node_id": "WF_1", "name": "CI", "path": ".github/workflows/ci.yml", "state": "active", "badge_url": "https://github.com/acme/app/workflows/CI/badge.svg", "html_url": "https://github.com/acme/app/blob/main/.github/workflows/ci.yml", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z" },
                    { "id": 2, "node_id": "WF_2", "name": "Release", "path": ".github/workflows/release.yml", "state": "disabled_manually", "html_url": "https://github.com/acme/app/blob/main/.github/workflows/release.yml" }
                ]
            }).to_string()),
            ("GET", "/api/repos/acme/app/actions/workflows/1") => (200, json!({ "id": 1, "name": "CI", "path": ".github/workflows/ci.yml", "state": "active", "html_url": "https://github.com/acme/app/blob/main/.github/workflows/ci.yml" }).to_string()),
            ("GET", "/api/repos/acme/app/contents/.github/workflows/ci.yml") => (200, json!({
                "name": "ci.yml", "path": ".github/workflows/ci.yml", "sha": "wfsha", "type": "file",
                "content": base64::engine::general_purpose::STANDARD.encode(workflow_yaml),
                "html_url": "https://github.com/acme/app/blob/main/.github/workflows/ci.yml", "download_url": "https://raw/ci.yml"
            }).to_string()),
            ("POST", "/api/repos/acme/app/actions/workflows/1/dispatches") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/actions/runs") => (200, json!({ "total_count": 2, "workflow_runs": [run1, run2] }).to_string()),
            ("GET", "/api/repos/acme/app/actions/workflows/1/runs") => (200, json!({ "total_count": 1, "workflow_runs": [run1] }).to_string()),
            ("GET", "/api/repos/acme/app/actions/runs/100") => (200, run1.to_string()),
            ("GET", "/api/repos/acme/app/actions/runs/101") => (200, run2.to_string()),
            ("GET", "/api/repos/acme/app/actions/runs/100/jobs") => (200, json!({ "total_count": 2, "jobs": [job1, job2] }).to_string()),
            ("GET", "/api/repos/acme/app/actions/jobs/1001/logs") => (200, "line one\nline two\nline three".to_string()),
            ("POST", "/api/repos/acme/app/actions/runs/100/rerun") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/actions/runs/100/rerun-failed-jobs") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/actions/jobs/1001/rerun") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/actions/runs/100/cancel") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/actions/runs/100/artifacts") => (200, json!({ "total_count": 1, "artifacts": [artifact] }).to_string()),
            ("GET", "/api/repos/acme/app/actions/artifacts") => (200, json!({ "total_count": 1, "artifacts": [artifact] }).to_string()),
            ("DELETE", "/api/repos/acme/app/actions/artifacts/500") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/actions/caches") => (200, json!({ "total_count": 1, "actions_caches": [cache] }).to_string()),
            ("DELETE", "/api/repos/acme/app/actions/caches/9") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/actions/caches") => (200, json!({ "total_count": 3 }).to_string()),
            ("GET", "/api/repos/acme/app/commits/abc123def456/check-runs") => (200, json!({
                "total_count": 1, "check_runs": [{
                    "id": 501, "name": "unit-tests", "status": "completed", "conclusion": "failure",
                    "html_url": "https://github.com/acme/app/runs/501", "details_url": "https://github.com/acme/app/actions/runs/100/job/1001",
                    "started_at": "2026-01-05T10:00:10Z", "completed_at": "2026-01-05T10:05:00Z",
                    "output": {
                        "title": "Tests: 5 passed, 1 failed, 2 skipped",
                        "summary": "5 passed\n1 failed\n2 skipped",
                        "text": "FAILED: src/lib.rs::fails_expected",
                        "annotations_count": 1
                    }
                }]
            }).to_string()),
            ("GET", "/api/repos/acme/app/check-runs/501/annotations") => (200, json!([{
                "path": "src/lib.rs", "start_line": 10, "end_line": 10, "annotation_level": "failure",
                "message": "assertion failed", "title": "unit test failed", "raw_details": "expected 1 got 2"
            }]).to_string()),
            ("GET", "/api/repos/acme/app/deployments") => (200, json!([deployment]).to_string()),
            ("GET", "/api/repos/acme/app/deployments/70/statuses") => (200, json!([deployment_status]).to_string()),
            ("POST", "/api/repos/acme/app/deployments") => (201, deployment.to_string()),
            ("POST", "/api/repos/acme/app/deployments/70/statuses") => (201, deployment_status.to_string()),
            ("GET", "/api/repos/acme/app/actions/runs/100/pending_deployments") => (200, json!([{
                "environment": { "id": 5, "name": "production", "url": "https://api.github.com/repos/acme/app/environments/production" },
                "wait_timer": 10, "wait_timer_started_at": "2026-01-05T10:30:00Z", "current_user_can_approve": true,
                "reviewers": [{ "type": "User", "reviewer": { "login": "carol", "id": 2, "type": "User" } }]
            }]).to_string()),
            ("POST", "/api/repos/acme/app/actions/runs/100/pending_deployments") => (200, "[]".to_string()),
            ("GET", "/api/repos/acme/app/actions/secrets") => (200, json!({ "total_count": 1, "secrets": [{ "name": "DEPLOY_TOKEN", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }] }).to_string()),
            ("GET", "/api/repos/acme/app/actions/secrets/public-key") => (200, json!({ "key_id": "kid-repo", "key": public_key }).to_string()),
            ("PUT", "/api/repos/acme/app/actions/secrets/DEPLOY_TOKEN") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/actions/secrets/DEPLOY_TOKEN") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/environments/production/secrets") => (200, json!({ "total_count": 1, "secrets": [{ "name": "ENV_SECRET", "created_at": "2026-01-03T00:00:00Z", "updated_at": "2026-01-03T00:00:00Z" }] }).to_string()),
            ("GET", "/api/repos/acme/app/environments/production/secrets/public-key") => (200, json!({ "key_id": "kid-env", "key": public_key }).to_string()),
            ("PUT", "/api/repos/acme/app/environments/production/secrets/ENV_SECRET") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/environments/production/secrets/ENV_SECRET") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/actions/variables") => (200, json!({ "total_count": 1, "variables": [{ "name": "NODE_ENV", "value": "production", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }] }).to_string()),
            ("GET", "/api/repos/acme/app/actions/variables/NODE_ENV") => (200, json!({ "name": "NODE_ENV", "value": "production" }).to_string()),
            ("PATCH", "/api/repos/acme/app/actions/variables/NODE_ENV") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/actions/variables/NEW_VAR") => (404, json!({ "message": "Not Found" }).to_string()),
            ("POST", "/api/repos/acme/app/actions/variables") => (201, json!({ "name": "NEW_VAR", "value": "new" }).to_string()),
            ("DELETE", "/api/repos/acme/app/actions/variables/NODE_ENV") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/environments/production/variables") => (200, json!({ "total_count": 1, "variables": [{ "name": "ENV_VAR", "value": "staging", "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-02T00:00:00Z" }] }).to_string()),
            ("GET", "/api/repos/acme/app/environments/production/variables/ENV_VAR") => (200, json!({ "name": "ENV_VAR", "value": "staging" }).to_string()),
            ("PATCH", "/api/repos/acme/app/environments/production/variables/ENV_VAR") => (200, "{}".to_string()),
            ("DELETE", "/api/repos/acme/app/environments/production/variables/ENV_VAR") => (200, "{}".to_string()),
            ("GET", "/api/repos/acme/app/actions/runners") => (200, json!({
                "total_count": 1, "runners": [{
                    "id": 3, "name": "self-hosted-1", "os": "Linux", "status": "online", "busy": false, "ephemeral": false,
                    "version": "2.320.0", "architecture": "x64", "runner_group_id": 1, "runner_group_name": "Default",
                    "labels": [{ "id": 1, "name": "self-hosted", "type": "read-only" }, { "id": 2, "name": "linux", "type": "read-only" }]
                }]
            }).to_string()),
            ("GET", "/api/repos/acme/app/actions/runners/3") => (200, json!({
                "id": 3, "name": "self-hosted-1", "os": "Linux", "status": "online", "busy": false,
                "labels": [{ "id": 1, "name": "self-hosted", "type": "read-only" }], "runner_group_name": "Default"
            }).to_string()),
            ("DELETE", "/api/repos/acme/app/actions/runners/3") => (200, "{}".to_string()),
            ("POST", "/api/repos/acme/app/actions/runners/registration-token") => (201, json!({ "token": "reg-token-123", "expires_at": "2026-01-05T12:00:00Z" }).to_string()),
            ("POST", "/api/repos/acme/app/actions/runners/remove-token") => (201, json!({ "token": "remove-token-456", "expires_at": "2026-01-05T12:00:00Z" }).to_string()),
            ("GET", "/api/orgs/acme/packages") if q.contains("package_type=container") => (200, json!([{
                "id": 77, "name": "app", "package_type": "container", "owner": { "login": "acme" }, "visibility": "private",
                "version_count": 2, "html_url": "https://github.com/orgs/acme/packages/container/package/app",
                "created_at": "2026-01-01T00:00:00Z", "updated_at": "2026-01-05T00:00:00Z"
            }]).to_string()),
            ("GET", "/api/orgs/acme/packages/container/app/versions") => (200, json!([{
                "id": 88, "name": "1.0.0", "package_type": "container", "html_url": "https://github.com/orgs/acme/packages/container/app/88",
                "package_html_url": "https://github.com/orgs/acme/packages/container/package/app",
                "created_at": "2026-01-05T00:00:00Z", "updated_at": "2026-01-05T00:00:00Z",
                "metadata": { "container": { "tags": ["latest", "1.0.0"] } }
            }]).to_string()),
            ("DELETE", "/api/orgs/acme/packages/container/app/versions/88") => (200, "{}".to_string()),
            ("POST", "/api/orgs/acme/packages/container/app/versions/88/restore") => (200, json!({ "id": 88, "name": "1.0.0" }).to_string()),
            ("DELETE", "/api/orgs/acme/packages/container/app") => (200, "{}".to_string()),
            ("GET", "/registry/token") => (200, json!({ "token": "ghcr_test_token" }).to_string()),
            ("POST", "/registry/v2/acme/app/blobs/uploads/") => (202, "{}".to_string()),
            ("PUT", "/registry/v2/acme/app/blobs/uploads/") => (201, "{}".to_string()),
            ("PUT", "/registry/v2/acme/app/manifests/latest") => (201, json!({}).to_string()),
            ("PUT", "/npm/@acme%2Fpkg") => (201, "{}".to_string()),
            _ => (404, json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string()),
        }
    });

    let (providers, _store) = make_providers("github-actions-ci");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_actions_test", "username": "alice"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let tested = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(tested["ok"], true, "test: {tested}");

    // Workflows + workflow file + dispatch inputs.
    let workflows = providers
        .invoke(
            "listWorkflows",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(workflows["total"], 2);
    assert_eq!(workflows["items"][0]["name"], "CI");
    assert_eq!(workflows["items"][0]["path"], ".github/workflows/ci.yml");
    assert_eq!(workflows["items"][1]["state"], "disabled_manually");
    let wf = providers
        .invoke(
            "getWorkflow",
            &json!({ "id": id, "repoFullName": "acme/app", "workflowId": 1 }),
        )
        .unwrap();
    assert_eq!(wf["state"], "active");
    let wf_file = providers
        .invoke(
            "getWorkflowFile",
            &json!({ "id": id, "repoFullName": "acme/app", "workflowId": 1 }),
        )
        .unwrap();
    assert_eq!(wf_file["path"], ".github/workflows/ci.yml");
    assert!(wf_file["content"]
        .as_str()
        .unwrap()
        .contains("workflow_dispatch"));
    let inputs = wf_file["dispatchInputs"].as_array().unwrap();
    assert_eq!(inputs.len(), 3, "inputs: {inputs:?}");
    let env_input = inputs.iter().find(|i| i["name"] == "environment").unwrap();
    assert_eq!(env_input["required"], true);
    assert_eq!(env_input["default"], "staging");
    assert_eq!(env_input["type"], "choice");
    assert_eq!(env_input["options"], json!(["staging", "production"]));
    let dry_input = inputs.iter().find(|i| i["name"] == "dry_run").unwrap();
    assert_eq!(dry_input["type"], "boolean");
    let dispatched = providers
        .invoke(
            "dispatchWorkflow",
            &json!({
                "id": id, "repoFullName": "acme/app", "workflowId": 1, "ref": "main",
                "inputs": { "environment": "production", "dry_run": "false", "version": "v1.2" }
            }),
        )
        .unwrap();
    assert_eq!(dispatched["ok"], true);
    let dispatch_req = server
        .requests_matching("POST", "/actions/workflows/1/dispatches")
        .pop()
        .unwrap();
    assert_eq!(dispatch_req.json()["ref"], "main");
    assert_eq!(
        dispatch_req.json()["inputs"],
        json!({ "environment": "production", "dry_run": "false", "version": "v1.2" })
    );

    // Runs, jobs, steps, logs and run/job actions.
    let runs = providers
        .invoke(
            "listWorkflowRuns",
            &json!({ "id": id, "repoFullName": "acme/app", "branch": "main" }),
        )
        .unwrap();
    assert_eq!(runs["total"], 2);
    assert_eq!(runs["items"][0]["id"], "100");
    assert_eq!(runs["items"][0]["conclusion"], Value::Null);
    assert_eq!(runs["items"][1]["conclusion"], "failure");
    let wf_runs = providers
        .invoke(
            "listWorkflowRuns",
            &json!({ "id": id, "repoFullName": "acme/app", "workflowId": 1 }),
        )
        .unwrap();
    assert_eq!(wf_runs["items"].as_array().unwrap().len(), 1);
    let detail_run = providers
        .invoke(
            "getWorkflowRun",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(detail_run["status"], "in_progress");
    assert_eq!(detail_run["actor"], "alice");
    let jobs = providers
        .invoke(
            "listWorkflowRunJobs",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(jobs["total"], 2);
    assert_eq!(jobs["items"][0]["steps"].as_array().unwrap().len(), 2);
    assert_eq!(jobs["items"][0]["steps"][1]["name"], "Run tests");
    assert_eq!(jobs["items"][0]["runnerName"], "runner-1");
    let logs = providers
        .invoke(
            "getWorkflowJobLogs",
            &json!({ "id": id, "repoFullName": "acme/app", "jobId": 1001 }),
        )
        .unwrap();
    assert_eq!(logs["content"], "line one\nline two\nline three");
    assert_eq!(logs["lines"], 3);
    assert_eq!(logs["jobId"], "1001");

    providers.invoke("rerunWorkflowRun", &json!({ "id": id, "repoFullName": "acme/app", "runId": 100, "enableDebugLogging": true })).unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/actions/runs/100/rerun")
            .pop()
            .unwrap()
            .json()["enable_debug_logging"],
        true
    );
    providers
        .invoke(
            "rerunFailedWorkflowJobs",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/actions/runs/100/rerun-failed-jobs")
            .len(),
        1
    );
    providers.invoke("rerunWorkflowJob", &json!({ "id": id, "repoFullName": "acme/app", "jobId": 1001, "enableDebugLogging": false })).unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/actions/jobs/1001/rerun")
            .pop()
            .unwrap()
            .json()["enable_debug_logging"],
        false
    );
    providers
        .invoke(
            "cancelWorkflowRun",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("POST", "/actions/runs/100/cancel")
            .len(),
        1
    );

    // Artifacts, caches and test reports.
    let artifacts = providers
        .invoke(
            "listWorkflowArtifacts",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(artifacts["total"], 1);
    assert_eq!(artifacts["items"][0]["name"], "coverage-report");
    assert_eq!(artifacts["items"][0]["sizeInBytes"], 4096);
    assert_eq!(artifacts["items"][0]["workflowRunId"], "100");
    assert_eq!(
        artifacts["items"][0]["archiveDownloadUrl"],
        "https://api.github.com/repos/acme/app/actions/artifacts/500/zip"
    );
    providers
        .invoke(
            "listWorkflowArtifacts",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(
        server.requests_matching("GET", "/actions/artifacts").len(),
        1
    );
    providers
        .invoke(
            "deleteWorkflowArtifact",
            &json!({ "id": id, "repoFullName": "acme/app", "artifactId": 500 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/actions/artifacts/500")
            .len(),
        1
    );

    let caches = providers.invoke("listActionsCaches", &json!({ "id": id, "repoFullName": "acme/app", "key": "npm-cache-", "ref": "refs/heads/main" })).unwrap();
    assert_eq!(caches["total"], 1);
    assert_eq!(caches["items"][0]["key"], "npm-cache-abc");
    assert_eq!(caches["items"][0]["sizeInBytes"], 8192);
    assert_eq!(caches["items"][0]["lastAccessedAt"], "2026-01-05T10:20:00Z");
    providers
        .invoke(
            "deleteActionsCache",
            &json!({ "id": id, "repoFullName": "acme/app", "cacheId": 9 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/actions/caches/9")
            .len(),
        1
    );
    let deleted_caches = providers.invoke("deleteActionsCachesByKey", &json!({ "id": id, "repoFullName": "acme/app", "key": "npm-cache-", "ref": "refs/heads/main" })).unwrap();
    assert_eq!(deleted_caches["deleted"], 3);
    let cache_del = server
        .requests_matching("DELETE", "/actions/caches")
        .into_iter()
        .find(|r| r.path.contains("key="))
        .unwrap();
    assert!(
        cache_del.path.contains("ref=refs%2Fheads%2Fmain"),
        "path: {}",
        cache_del.path
    );

    let reports = providers
        .invoke(
            "listTestReports",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(reports["total"], 1);
    let report = &reports["items"][0];
    assert_eq!(report["name"], "unit-tests");
    assert_eq!(report["passed"], 5);
    assert_eq!(report["failed"], 1);
    assert_eq!(report["skipped"], 2);
    assert_eq!(report["total"], 8);
    assert_eq!(report["annotationsCount"], 1);
    assert_eq!(report["summary"], "5 passed\n1 failed\n2 skipped");
    let reports_by_ref = providers
        .invoke(
            "listTestReports",
            &json!({ "id": id, "repoFullName": "acme/app", "ref": "abc123def456" }),
        )
        .unwrap();
    assert_eq!(reports_by_ref["items"].as_array().unwrap().len(), 1);
    let annotations = providers
        .invoke(
            "listCheckRunAnnotations",
            &json!({ "id": id, "repoFullName": "acme/app", "checkRunId": 501 }),
        )
        .unwrap();
    assert_eq!(annotations.as_array().unwrap().len(), 1);
    assert_eq!(annotations[0]["path"], "src/lib.rs");
    assert_eq!(annotations[0]["annotationLevel"], "failure");
    assert_eq!(annotations[0]["startLine"], 10);
    assert_eq!(annotations[0]["message"], "assertion failed");

    // Deployments, statuses, pending approvals and reviews.
    let deployments = providers.invoke("listDeployments", &json!({ "id": id, "repoFullName": "acme/app", "environment": "production", "ref": "main" })).unwrap();
    assert_eq!(deployments["items"][0]["id"], "70");
    assert_eq!(deployments["items"][0]["environment"], "production");
    assert_eq!(deployments["items"][0]["creator"], "alice");
    assert_eq!(deployments["items"][0]["productionEnvironment"], true);
    let created_dep = providers.invoke("createDeployment", &json!({
        "id": id, "repoFullName": "acme/app", "ref": "main", "environment": "production", "task": "deploy", "description": "Deploy", "autoMerge": true
    })).unwrap();
    assert_eq!(created_dep["id"], "70");
    let dep_req = server
        .requests_matching("POST", "/repos/acme/app/deployments")
        .pop()
        .unwrap();
    assert_eq!(dep_req.json()["environment"], "production");
    assert_eq!(dep_req.json()["auto_merge"], true);
    let statuses = providers
        .invoke(
            "listDeploymentStatuses",
            &json!({ "id": id, "repoFullName": "acme/app", "deploymentId": 70 }),
        )
        .unwrap();
    assert_eq!(statuses["items"][0]["state"], "success");
    assert_eq!(
        statuses["items"][0]["environmentUrl"],
        "https://app.example.test"
    );
    let created_status = providers.invoke("createDeploymentStatus", &json!({
        "id": id, "repoFullName": "acme/app", "deploymentId": 70, "state": "in_progress", "description": "Rolling out",
        "environmentUrl": "https://app.example.test", "logUrl": "https://ci.example.test/logs/70", "targetUrl": "https://ci.example.test/build/70", "autoInactive": false
    })).unwrap();
    assert_eq!(created_status["state"], "success");
    let status_req = server
        .requests_matching("POST", "/deployments/70/statuses")
        .pop()
        .unwrap();
    assert_eq!(status_req.json()["state"], "in_progress");
    assert_eq!(
        status_req.json()["environment_url"],
        "https://app.example.test"
    );
    assert_eq!(status_req.json()["auto_inactive"], false);
    let pending = providers
        .invoke(
            "listPendingDeployments",
            &json!({ "id": id, "repoFullName": "acme/app", "runId": 100 }),
        )
        .unwrap();
    assert_eq!(pending.as_array().unwrap().len(), 1);
    assert_eq!(pending[0]["environmentId"], 5);
    assert_eq!(pending[0]["environmentName"], "production");
    assert_eq!(pending[0]["waitTimer"], 10);
    assert_eq!(pending[0]["currentUserCanApprove"], true);
    assert_eq!(pending[0]["reviewers"][0]["reviewer"]["login"], "carol");
    providers.invoke("reviewPendingDeployments", &json!({
        "id": id, "repoFullName": "acme/app", "runId": 100, "environmentIds": [5], "state": "approved", "comment": "Ship it"
    })).unwrap();
    let review_req = server
        .requests_matching("POST", "/actions/runs/100/pending_deployments")
        .pop()
        .unwrap();
    assert_eq!(review_req.json()["environment_ids"], json!([5]));
    assert_eq!(review_req.json()["state"], "approved");
    assert_eq!(review_req.json()["comment"], "Ship it");

    // Repository & environment secrets, variables.
    let secrets = providers
        .invoke(
            "listActionsSecrets",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(secrets["items"][0]["name"], "DEPLOY_TOKEN");
    let saved_secret = providers.invoke("saveActionSecret", &json!({ "id": id, "repoFullName": "acme/app", "name": "DEPLOY_TOKEN", "value": "super-secret-value" })).unwrap();
    assert_eq!(saved_secret["ok"], true);
    let secret_req = server
        .requests_matching("PUT", "/actions/secrets/DEPLOY_TOKEN")
        .pop()
        .unwrap();
    assert_eq!(secret_req.json()["key_id"], "kid-repo");
    let sealed = base64::engine::general_purpose::STANDARD
        .decode(secret_req.json()["encrypted_value"].as_str().unwrap())
        .unwrap();
    assert_eq!(sealed.len(), "super-secret-value".len() + 48);
    providers
        .invoke(
            "deleteActionSecret",
            &json!({ "id": id, "repoFullName": "acme/app", "name": "DEPLOY_TOKEN" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/actions/secrets/DEPLOY_TOKEN")
            .len(),
        1
    );
    let env_secrets = providers
        .invoke(
            "listActionsSecrets",
            &json!({ "id": id, "repoFullName": "acme/app", "environmentName": "production" }),
        )
        .unwrap();
    assert_eq!(env_secrets["items"][0]["name"], "ENV_SECRET");
    providers.invoke("saveActionSecret", &json!({ "id": id, "repoFullName": "acme/app", "name": "ENV_SECRET", "value": "env-value", "environmentName": "production" })).unwrap();
    assert_eq!(
        server
            .requests_matching("PUT", "/environments/production/secrets/ENV_SECRET")
            .pop()
            .unwrap()
            .json()["key_id"],
        "kid-env"
    );
    providers.invoke("deleteActionSecret", &json!({ "id": id, "repoFullName": "acme/app", "name": "ENV_SECRET", "environmentName": "production" })).unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/environments/production/secrets/ENV_SECRET")
            .len(),
        1
    );

    let variables = providers
        .invoke(
            "listActionsVariables",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(variables["items"][0]["name"], "NODE_ENV");
    assert_eq!(variables["items"][0]["value"], "production");
    let updated_var = providers.invoke("saveActionVariable", &json!({ "id": id, "repoFullName": "acme/app", "name": "NODE_ENV", "value": "staging" })).unwrap();
    assert_eq!(updated_var["value"], "staging");
    assert_eq!(
        server
            .requests_matching("PATCH", "/actions/variables/NODE_ENV")
            .pop()
            .unwrap()
            .json()["value"],
        "staging"
    );
    let created_var = providers
        .invoke(
            "saveActionVariable",
            &json!({ "id": id, "repoFullName": "acme/app", "name": "NEW_VAR", "value": "new" }),
        )
        .unwrap();
    assert_eq!(created_var["name"], "NEW_VAR");
    assert_eq!(
        server
            .requests_matching("POST", "/actions/variables")
            .pop()
            .unwrap()
            .json()["value"],
        "new"
    );
    providers
        .invoke(
            "deleteActionsVariable",
            &json!({ "id": id, "repoFullName": "acme/app", "name": "NODE_ENV" }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/actions/variables/NODE_ENV")
            .len(),
        1
    );
    let env_vars = providers
        .invoke(
            "listActionsVariables",
            &json!({ "id": id, "repoFullName": "acme/app", "environmentName": "production" }),
        )
        .unwrap();
    assert_eq!(env_vars["items"][0]["name"], "ENV_VAR");
    providers.invoke("saveActionVariable", &json!({ "id": id, "repoFullName": "acme/app", "name": "ENV_VAR", "value": "prod", "environmentName": "production" })).unwrap();
    assert_eq!(
        server
            .requests_matching("PATCH", "/environments/production/variables/ENV_VAR")
            .pop()
            .unwrap()
            .json()["value"],
        "prod"
    );
    providers.invoke("deleteActionsVariable", &json!({ "id": id, "repoFullName": "acme/app", "name": "ENV_VAR", "environmentName": "production" })).unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/environments/production/variables/ENV_VAR")
            .len(),
        1
    );

    // Self-hosted runners.
    let runners = providers
        .invoke(
            "listSelfHostedRunners",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(runners["total"], 1);
    assert_eq!(runners["items"][0]["name"], "self-hosted-1");
    assert_eq!(runners["items"][0]["status"], "online");
    assert_eq!(runners["items"][0]["labels"][0]["name"], "self-hosted");
    let runner = providers
        .invoke(
            "getSelfHostedRunner",
            &json!({ "id": id, "repoFullName": "acme/app", "runnerId": 3 }),
        )
        .unwrap();
    assert_eq!(runner["runnerGroupName"], "Default");
    let reg = providers
        .invoke(
            "createRunnerRegistrationToken",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(reg["token"], "reg-token-123");
    let rem = providers
        .invoke(
            "createRunnerRemoveToken",
            &json!({ "id": id, "repoFullName": "acme/app" }),
        )
        .unwrap();
    assert_eq!(rem["token"], "remove-token-456");
    providers
        .invoke(
            "deleteSelfHostedRunner",
            &json!({ "id": id, "repoFullName": "acme/app", "runnerId": 3 }),
        )
        .unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/actions/runners/3")
            .len(),
        1
    );

    // Packages: list, versions, delete/restore, publish container and npm.
    let packages = providers
        .invoke(
            "listPackages",
            &json!({ "id": id, "repoFullName": "acme/app", "packageType": "container" }),
        )
        .unwrap();
    assert_eq!(packages["items"][0]["name"], "app");
    assert_eq!(packages["items"][0]["packageType"], "container");
    assert_eq!(packages["items"][0]["ownerType"], "org");
    assert_eq!(packages["items"][0]["versionCount"], 2);
    let versions = providers.invoke("listPackageVersions", &json!({
        "id": id, "repoFullName": "acme/app", "packageName": "app", "packageType": "container", "ownerType": "org"
    })).unwrap();
    assert_eq!(versions["items"][0]["id"], "88");
    assert_eq!(versions["items"][0]["version"], "1.0.0");
    assert_eq!(versions["items"][0]["tags"], json!(["latest", "1.0.0"]));
    providers.invoke("deletePackageVersion", &json!({
        "id": id, "repoFullName": "acme/app", "packageName": "app", "packageType": "container", "ownerType": "org", "versionId": 88
    })).unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/packages/container/app/versions/88")
            .len(),
        1
    );
    let restored = providers.invoke("restorePackageVersion", &json!({
        "id": id, "repoFullName": "acme/app", "packageName": "app", "packageType": "container", "ownerType": "org", "versionId": 88
    })).unwrap();
    assert_eq!(restored["id"], "88");
    providers.invoke("deletePackage", &json!({
        "id": id, "repoFullName": "acme/app", "packageName": "app", "packageType": "container", "ownerType": "org"
    })).unwrap();
    assert_eq!(
        server
            .requests_matching("DELETE", "/packages/container/app")
            .iter()
            .filter(|r| r.path.ends_with("/packages/container/app"))
            .count(),
        1
    );

    let published = providers.invoke("publishPackage", &json!({
        "id": id, "repoFullName": "acme/app", "packageType": "container", "name": "app", "version": "latest",
        "registryUrl": server.url("/registry"), "dataBase64": base64::engine::general_purpose::STANDARD.encode("layer-bytes")
    })).unwrap();
    assert_eq!(published["published"], true);
    assert_eq!(published["name"], "acme/app");
    assert_eq!(published["version"], "latest");
    assert_eq!(published["registry"], server.url("/registry"));
    assert!(published["digest"].as_str().unwrap().starts_with("sha256:"));
    let token_req = server
        .requests_matching("GET", "/registry/token")
        .pop()
        .unwrap();
    assert!(token_req.header("authorization").starts_with("Basic "));
    assert_eq!(
        server
            .requests_matching("PUT", "/registry/v2/acme/app/manifests/latest")
            .len(),
        1
    );
    assert_eq!(
        server
            .requests_matching("PUT", "/registry/v2/acme/app/blobs/uploads/")
            .len(),
        2,
        "layer + config blobs"
    );

    let published_npm = providers.invoke("publishPackage", &json!({
        "id": id, "repoFullName": "acme/app", "packageType": "npm", "name": "@acme/pkg", "version": "1.2.3",
        "registryUrl": server.url("/npm"), "dataBase64": base64::engine::general_purpose::STANDARD.encode("tarball-bytes")
    })).unwrap();
    assert_eq!(published_npm["published"], true);
    assert_eq!(published_npm["name"], "@acme/pkg");
    assert_eq!(published_npm["version"], "1.2.3");
    let npm_req = server
        .requests_matching("PUT", "/npm/@acme%2Fpkg")
        .pop()
        .unwrap();
    assert_eq!(npm_req.json()["name"], "@acme/pkg");
    assert_eq!(npm_req.json()["dist-tags"]["latest"], "1.2.3");
    assert!(npm_req.json()["_attachments"]
        .as_object()
        .unwrap()
        .contains_key("pkg-1.2.3.tgz"));
}
