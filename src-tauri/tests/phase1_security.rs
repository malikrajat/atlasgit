#![recursion_limit = "512"]
mod common;

use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::runner::GitRunner;
use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use common::*;
use serde_json::json;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

fn query_val(url: &str, key: &str) -> String {
    let q = url.split_once('?').map(|(_, q)| q).unwrap_or("");
    q.split('&')
        .find_map(|pair| {
            let (k, v) = pair.split_once('=')?;
            if k == key {
                Some(v.to_string())
            } else {
                None
            }
        })
        .unwrap_or_default()
}

fn send_loopback_callback(redirect_uri: &str, query: &str) -> String {
    let rest = redirect_uri.trim_start_matches("http://");
    let authority = rest.split('/').next().unwrap_or(rest);
    let mut stream = TcpStream::connect(authority).expect("connect loopback callback");
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let req =
        format!("GET /callback?{query} HTTP/1.1\r\nHost: {authority}\r\nConnection: close\r\n\r\n");
    stream.write_all(req.as_bytes()).unwrap();
    stream.flush().unwrap();
    let mut out = String::new();
    let _ = stream.read_to_string(&mut out);
    out
}

fn make_providers(label: &str) -> (Arc<ProviderService>, Arc<Mutex<Store>>) {
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logdir =
        std::env::temp_dir().join(format!("atlasgit-phase1-{}-{}", label, std::process::id()));
    let logger = Arc::new(Logger::new_headless(logdir.to_str().unwrap()));
    (Arc::new(ProviderService::new(store.clone(), logger)), store)
}

#[test]
fn phase1_git_read_commands_reject_option_injection() {
    let dir = temp_repo("phase1-option-injection");
    let runner = GitRunner::new("git");
    let sha = commit_file(&runner, &dir, "a.txt", "hello\n", "initial commit");
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let engine = GitEngine::new_headless(store);
    let p = dir.to_str().unwrap();
    let outside = std::env::temp_dir().join(format!(
        "atlasgit-option-inject-{}-{}.txt",
        std::process::id(),
        now_unique()
    ));
    let _ = std::fs::remove_file(&outside);
    let bad = format!("--output={}", outside.display());

    assert!(engine
        .invoke(p, "getCommitDetails", &json!({ "sha": bad }))
        .is_err());
    assert!(!outside.exists(), "option injection must not create a file");
    assert!(engine
        .invoke(
            p,
            "getDiff",
            &json!({ "source": { "type": "commit", "sha": bad } })
        )
        .is_err());
    assert!(!outside.exists());
    assert!(engine
        .invoke(
            p,
            "getDiff",
            &json!({ "source": { "type": "range", "from": bad, "to": sha } })
        )
        .is_err());
    assert!(!outside.exists());
    assert!(engine
        .invoke(
            p,
            "getFileAtRevision",
            &json!({ "rev": bad, "path": "a.txt" })
        )
        .is_err());
    assert!(engine
        .invoke(p, "getBlame", &json!({ "path": "a.txt", "rev": bad }))
        .is_err());
    assert!(engine
        .invoke(p, "compareRefs", &json!({ "from": bad, "to": sha }))
        .is_err());
    assert!(engine
        .invoke(p, "previewMerge", &json!({ "base": bad, "head": sha }))
        .is_err());
    assert!(!outside.exists());

    let details = engine
        .invoke(p, "getCommitDetails", &json!({ "sha": sha }))
        .unwrap();
    assert_eq!(details["sha"], json!(sha));
    let diff = engine
        .invoke(
            p,
            "getDiff",
            &json!({ "source": { "type": "commit", "sha": sha } }),
        )
        .unwrap();
    assert!(
        diff["files"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false),
        "diff: {diff}"
    );
    let _ = std::fs::remove_dir_all(&dir);
}

fn now_unique() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0)
}

#[test]
fn phase1_oauth_loopback_ignores_wrong_state_and_survives_malformed_percent_encoding() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("");
        match (req.method.as_str(), path) {
            ("POST", "/oauth/token") => {
                if req.body.contains("code=ok-code")
                    && req.body.contains("grant_type=authorization_code")
                {
                    (
                        200,
                        json!({
                            "access_token": "gl_access_1", "token_type": "Bearer",
                            "expires_in": 7200, "refresh_token": "gl_refresh_1"
                        })
                        .to_string(),
                    )
                } else {
                    (400, json!({ "error": "invalid_grant" }).to_string())
                }
            }
            ("GET", "/api/v4/user") => {
                if req.header("authorization") == "Bearer gl_access_1" {
                    (
                        200,
                        json!({ "id": 7, "username": "gluser", "name": "GitLab User" }).to_string(),
                    )
                } else {
                    (401, json!({ "message": "unauthorized" }).to_string())
                }
            }
            ("GET", "/api/v4/projects") => (200, "[]".to_string()),
            _ => (404, json!({ "message": "not found" }).to_string()),
        }
    });
    let (providers, _store) = make_providers("oauth-loopback");
    let started = providers
        .invoke(
            "startDeviceLogin",
            &json!({
                "kind": "gitlab", "baseUrl": server.url("/api/v4"), "loginBaseUrl": server.url(""),
                "clientId": "gl-client"
            }),
        )
        .unwrap();
    let flow_id = started["flowId"].as_str().unwrap().to_string();
    let state = query_val(started["authorizeUrl"].as_str().unwrap(), "state");
    let redirect_uri = started["redirectUri"].as_str().unwrap().to_string();
    assert!(!state.is_empty());

    // A wrong-state error callback from any local process/browser tab must not cancel the flow.
    let redirect_bad = redirect_uri.clone();
    let bad = thread::spawn(move || {
        send_loopback_callback(&redirect_bad, "error=access_denied&state=wrong-state")
    });
    for _ in 0..80 {
        let res = providers
            .invoke("pollDeviceLogin", &json!({ "flowId": flow_id }))
            .unwrap();
        assert_eq!(
            res["status"], "pending",
            "wrong-state callback must be ignored: {res}"
        );
        if bad.is_finished() {
            break;
        }
        thread::sleep(Duration::from_millis(25));
    }
    let bad_response = bad.join().unwrap();
    assert!(
        bad_response.starts_with("HTTP/1.1 400"),
        "bad state response: {bad_response}"
    );
    // The flow is still active after the ignored wrong-state callback.
    let still_pending = providers
        .invoke("pollDeviceLogin", &json!({ "flowId": flow_id }))
        .unwrap();
    assert_eq!(still_pending["status"], "pending");

    // Malformed percent escapes in the query string must not panic the polling thread.
    let redirect_ok = redirect_uri.clone();
    let good_state = state.clone();
    let good = thread::spawn(move || {
        send_loopback_callback(
            &redirect_ok,
            &format!("code=ok-code&state={good_state}&x=%€"),
        )
    });
    let mut complete = serde_json::Value::Null;
    for _ in 0..80 {
        let res = providers
            .invoke("pollDeviceLogin", &json!({ "flowId": flow_id }))
            .unwrap();
        if res["status"] == "complete" {
            complete = res;
            break;
        }
        thread::sleep(Duration::from_millis(25));
    }
    let response = good.join().unwrap();
    assert!(
        response.starts_with("HTTP/1.1 200"),
        "good callback response: {response}"
    );
    assert_eq!(
        complete["status"], "complete",
        "complete result: {complete}"
    );
    assert_eq!(complete["ok"], true, "complete result: {complete}");
    assert_eq!(complete["user"], "gluser");
}

#[test]
fn phase1_provider_https_enforcement_and_url_validation() {
    let (providers, _store) = make_providers("urls");
    let err = providers
        .invoke(
            "startDeviceLogin",
            &json!({
                "kind": "github-enterprise", "baseUrl": "http://gitlab.example.com/api/v3",
                "loginBaseUrl": "https://gitlab.example.com", "clientId": "client"
            }),
        )
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("https"),
        "unexpected error: {err}"
    );

    let err = providers
        .invoke(
            "startDeviceLogin",
            &json!({
                "kind": "github-enterprise", "baseUrl": "https://gitlab.example.com/api/v3",
                "loginBaseUrl": "http://gitlab.example.com", "clientId": "client"
            }),
        )
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("https"),
        "unexpected error: {err}"
    );

    let unicode_bad = format!("HTTPS://{}", "İ".repeat(12));
    for bad_url in [
        "http://127.evil.example.com",
        "https://user:pass@gitlab.example.com",
        "http://gitlab.example.com",
        "ftp://gitlab.example.com",
        unicode_bad.as_str(),
    ] {
        let result = providers.invoke(
            "saveConfig",
            &json!({
                "kind": "gitlab-self-managed", "label": "Bad", "baseUrl": bad_url, "token": "token"
            }),
        );
        assert!(result.is_err(), "base URL should be rejected: {bad_url}");
    }
}

#[test]
fn phase1_mutations_are_not_retried_automatically() {
    let attempts = Arc::new(AtomicUsize::new(0));
    let counter = attempts.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("");
        if req.method == "POST" && path == "/api/repos/acme/app/issues" {
            counter.fetch_add(1, Ordering::SeqCst);
            return (500, json!({ "message": "temporary failure" }).to_string());
        }
        (404, json!({ "message": "not found" }).to_string())
    });
    let (providers, _store) = make_providers("no-retry");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": server.url("/api"), "token": "ghp_test_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let err = providers.invoke("createIssue", &json!({
        "id": id, "input": { "repoFullName": "acme/app", "title": "Issue", "description": "Body" }
    })).unwrap_err();
    assert!(err.contains("500"), "unexpected error: {err}");
    assert_eq!(
        attempts.load(Ordering::SeqCst),
        1,
        "POST mutation must not be retried on 5xx"
    );
}

#[test]
fn phase1_wiki_rejects_unsafe_titles_and_remote_urls_before_clone() {
    let (providers, _store) = make_providers("wiki-guard");
    let saved = providers.invoke("saveConfig", &json!({
        "kind": "github", "label": "GitHub", "baseUrl": "https://api.github.com", "token": "ghp_wiki_token"
    })).unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let outside = std::env::temp_dir().join(format!(
        "atlasgit-wiki-escape-{}-{}.md",
        std::process::id(),
        now_unique()
    ));
    let bad_title = format!("C:/{}", outside.to_string_lossy().replace('\\', "/"));
    let err = providers
        .invoke(
            "saveWikiPage",
            &json!({
                "id": id, "repoFullName": "acme/app", "title": bad_title, "content": "x"
            }),
        )
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("title"),
        "unexpected error: {err}"
    );
    assert!(!outside.exists());

    for bad_remote in [
        "--upload-pack=calc.exe",
        "relative/wiki.git",
        "ext::sh -c calc",
    ] {
        let err = providers.invoke("saveWikiPage", &json!({
            "id": id, "repoFullName": "acme/app", "title": "Home", "content": "x", "remoteUrl": bad_remote
        })).unwrap_err();
        assert!(
            err.to_lowercase().contains("wiki remote") || err.to_lowercase().contains("invalid"),
            "unexpected remote error for {bad_remote}: {err}"
        );
    }
}

#[test]
fn phase1_trello_credentials_are_sent_in_header_not_url() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("");
        if req.method == "GET" && path == "/1/members/me" {
            return (
                200,
                json!({ "id": "me", "username": "trello_user", "fullName": "Trello User" })
                    .to_string(),
            );
        }
        (404, json!({ "message": "not found" }).to_string())
    });
    let (providers, _store) = make_providers("trello-header");
    let saved = providers
        .invoke(
            "saveConfig",
            &json!({
                "kind": "trello", "label": "Trello", "baseUrl": server.url("/1"),
                "username": "key-123", "token": "token-456"
            }),
        )
        .unwrap();
    let id = saved["id"].as_str().unwrap().to_string();
    let test = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(test["ok"], true, "test result: {test}");
    let req = server
        .requests_matching("GET", "/1/members/me")
        .into_iter()
        .next()
        .expect("trello request");
    assert!(
        !req.path.contains("token="),
        "token must not be in URL: {}",
        req.path
    );
    assert!(
        !req.path.contains("key="),
        "key must not be in URL: {}",
        req.path
    );
    let auth = req.header("authorization");
    assert!(
        auth.contains("oauth_consumer_key=\"key-123\""),
        "auth header: {auth}"
    );
    assert!(
        auth.contains("oauth_token=\"token-456\""),
        "auth header: {auth}"
    );
}
