mod common;

use atlasgit_lib::defaults::now_ms;
use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use common::*;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

fn make_providers(label: &str) -> (Arc<ProviderService>, Arc<Mutex<Store>>) {
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logdir =
        std::env::temp_dir().join(format!("atlasgit-ghoauth-{}-{}", label, std::process::id()));
    let logger = Arc::new(Logger::new_headless(logdir.to_str().unwrap()));
    (Arc::new(ProviderService::new(store.clone(), logger)), store)
}

fn urlencode_val(body: &str, key: &str) -> String {
    for pair in body.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == key {
                return v.replace('+', " ");
            }
        }
    }
    String::new()
}

#[test]
fn github_device_flow_login_and_automatic_token_renewal() {
    let device_polls = Arc::new(AtomicUsize::new(0));
    let refreshes = Arc::new(AtomicUsize::new(0));
    let dp = device_polls.clone();
    let rf = refreshes.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("");
        let m = req.method.as_str();
        match (m, path) {
            ("POST", "/login/device/code") => {
                if urlencode_val(&req.body, "client_id") != "client-123" {
                    return (400, json!({ "error": "invalid_client" }).to_string());
                }
                (
                    200,
                    json!({
                        "device_code": "dev-code-1",
                        "user_code": "ABCD-1234",
                        "verification_uri": "https://github.example.com/login/device",
                        "expires_in": 900,
                        "interval": 1
                    })
                    .to_string(),
                )
            }
            ("POST", "/login/oauth/access_token") => {
                let grant = urlencode_val(&req.body, "grant_type");
                if grant == "refresh_token" {
                    let n = rf.fetch_add(1, Ordering::SeqCst) + 1;
                    let rt = urlencode_val(&req.body, "refresh_token");
                    if !rt.starts_with("refresh-") {
                        return (200, json!({ "error": "bad_refresh_token" }).to_string());
                    }
                    // Device-flow tokens refresh with the public client_id only; no client secret.
                    if urlencode_val(&req.body, "client_id") != "client-123" {
                        return (200, json!({ "error": "invalid_client" }).to_string());
                    }
                    let tok = if n == 1 {
                        "gho_new".to_string()
                    } else {
                        format!("gho_new{n}")
                    };
                    let next_rt = format!("refresh-{}", n + 1);
                    return (
                        200,
                        json!({
                            "access_token": tok,
                            "token_type": "bearer",
                            "scope": "repo read:user",
                            "refresh_token": next_rt,
                            "expires_in": 28800,
                            "refresh_token_expires_in": 15897600
                        })
                        .to_string(),
                    );
                }
                if urlencode_val(&req.body, "client_id") != "client-123"
                    || urlencode_val(&req.body, "device_code") != "dev-code-1"
                {
                    return (200, json!({ "error": "incorrect_device_code" }).to_string());
                }
                let poll = dp.fetch_add(1, Ordering::SeqCst);
                if poll == 0 {
                    return (200, json!({ "error": "authorization_pending" }).to_string());
                }
                (
                    200,
                    json!({
                        "access_token": "gho_device",
                        "token_type": "bearer",
                        "scope": "repo read:user",
                        "refresh_token": "refresh-1",
                        "expires_in": 28800,
                        "refresh_token_expires_in": 15897600
                    })
                    .to_string(),
                )
            }
            ("GET", "/api/v3/user") => {
                let auth = req.header("authorization");
                if auth == "Bearer gho_device"
                    || auth == "Bearer gho_new"
                    || auth.starts_with("Bearer gho_new")
                {
                    (200, json!({ "login": "octotest", "id": 42, "avatar_url": "https://avatars/octotest" }).to_string())
                } else {
                    (401, json!({ "message": "Bad credentials" }).to_string())
                }
            }
            ("GET", "/api/v3/user/repos") => {
                let auth = req.header("authorization");
                if auth.starts_with("Bearer gho_new") {
                    (200, "[]".to_string())
                } else {
                    (401, json!({ "message": "Bad credentials" }).to_string())
                }
            }
            _ => (
                404,
                json!({ "message": format!("no mock route for {m} {}", req.path) }).to_string(),
            ),
        }
    });

    let (providers, store) = make_providers("device");
    let start = providers
        .invoke(
            "startDeviceLogin",
            &json!({
                "kind": "github-enterprise",
                "label": "GitHub Enterprise Test",
                "baseUrl": server.url("/api/v3"),
                "loginBaseUrl": server.url(""),
                "clientId": "client-123",
                "scopes": "repo read:user"
            }),
        )
        .unwrap();
    let flow_id = start["flowId"].as_str().unwrap().to_string();
    assert_eq!(start["userCode"], "ABCD-1234");
    assert_eq!(
        start["verificationUri"],
        "https://github.example.com/login/device"
    );
    assert_eq!(start["interval"], 1);
    assert!(server.requests_matching("POST", "/login/device/code")[0]
        .body
        .contains("scope=repo%20read%3Auser"));

    // First poll: pending while the user finishes in the browser.
    let pending = providers
        .invoke("pollDeviceLogin", &json!({ "flowId": flow_id }))
        .unwrap();
    assert_eq!(pending["status"], "pending");

    // A fresh flow is required after the mock completes it (the first flow is still pending in the backend).
    let complete = providers
        .invoke("pollDeviceLogin", &json!({ "flowId": flow_id }))
        .unwrap();
    assert_eq!(complete["status"], "complete", "poll result: {complete}");
    assert_eq!(complete["ok"], true, "complete result: {complete}");
    assert_eq!(complete["user"], "octotest");
    let saved = &complete["config"];
    let id = saved["id"].as_str().unwrap().to_string();
    assert_eq!(saved["connected"], true);
    assert_eq!(saved["authMode"], "oauth");
    assert_eq!(saved["tokenRefreshable"], true);
    assert_eq!(saved["username"], "octotest");
    assert!(saved["tokenExpiresAt"].as_i64().unwrap() > now_ms());
    assert!(saved["lastRefreshedAt"].as_i64().unwrap() > 0);
    assert_eq!(
        providers
            .vault
            .get(&format!("provider:{id}:refresh"))
            .unwrap()
            .as_deref(),
        Some("refresh-1")
    );

    // Stored GitHub login can authenticate HTTPS git operations for the matching host.
    let (user, token) = providers
        .credentials_for_url(&server.url("/owner/repo.git"))
        .expect("git credentials");
    assert_eq!(user, "x-access-token");
    assert_eq!(token, "gho_device");

    // Expire the access token: the next API call automatically refreshes and rotates the refresh token.
    {
        let st = store.lock().unwrap();
        let mut cfg = st.get_provider_config(&id).unwrap().unwrap();
        cfg["tokenExpiresAt"] = json!(now_ms() - 1000);
        st.save_provider_config(&cfg).unwrap();
    }
    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 0);
    let refresh_req = server
        .requests_matching("POST", "/login/oauth/access_token")
        .into_iter()
        .rev()
        .find(|r| r.body.contains("grant_type=refresh_token"))
        .expect("refresh request");
    assert!(refresh_req.body.contains("refresh_token=refresh-1"));
    assert!(refresh_req.body.contains("client_id=client-123"));
    assert!(
        !refresh_req.body.contains("client_secret"),
        "device-flow refresh must not send a client secret: {}",
        refresh_req.body
    );
    let latest_cfg = store
        .lock()
        .unwrap()
        .get_provider_config(&id)
        .unwrap()
        .unwrap();
    assert!(latest_cfg["tokenExpiresAt"].as_i64().unwrap() > now_ms());
    assert_eq!(
        providers
            .vault
            .get(&format!("provider:{id}"))
            .unwrap()
            .as_deref(),
        Some("gho_new")
    );
    assert_eq!(
        providers
            .vault
            .get(&format!("provider:{id}:refresh"))
            .unwrap()
            .as_deref(),
        Some("refresh-2")
    );

    // Simulate a server-side revoked/expired access token (401) while expiry metadata is still in the future:
    // the adapter call must refresh once and retry transparently.
    providers
        .vault
        .set(&format!("provider:{id}"), "gho_bad", "bad")
        .unwrap();
    {
        let st = store.lock().unwrap();
        let mut cfg = st.get_provider_config(&id).unwrap().unwrap();
        cfg["tokenExpiresAt"] = json!(now_ms() + 3_600_000);
        st.save_provider_config(&cfg).unwrap();
    }
    let test = providers
        .invoke("testConnection", &json!({ "id": id }))
        .unwrap();
    assert_eq!(test["ok"], true, "test after 401 retry: {test}");
    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    let entry = listed
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == id.as_str())
        .unwrap();
    assert_eq!(entry["connected"], true);
    assert_eq!(entry["tokenRefreshable"], true);
    assert_ne!(
        providers
            .vault
            .get(&format!("provider:{id}"))
            .unwrap()
            .as_deref(),
        Some("gho_bad")
    );

    // Background maintenance renews tokens that are about to expire.
    {
        let st = store.lock().unwrap();
        let mut cfg = st.get_provider_config(&id).unwrap().unwrap();
        cfg["tokenExpiresAt"] = json!(now_ms() + 60_000);
        st.save_provider_config(&cfg).unwrap();
    }
    let due = providers.invoke("refreshDueTokens", &json!({})).unwrap();
    assert_eq!(due["renewed"], 1, "due result: {due}");
    assert_eq!(due["failed"], 0);
    let final_cfg = store
        .lock()
        .unwrap()
        .get_provider_config(&id)
        .unwrap()
        .unwrap();
    assert!(final_cfg["tokenExpiresAt"].as_i64().unwrap() > now_ms() + 3_600_000);

    // Manual refresh action works too.
    let refreshed = providers
        .invoke("refreshToken", &json!({ "id": id }))
        .unwrap();
    assert_eq!(refreshed["ok"], true, "refreshToken: {refreshed}");

    // Disconnecting removes access + refresh + client secret from the vault.
    providers
        .invoke("removeConfig", &json!({ "id": id }))
        .unwrap();
    assert!(providers
        .vault
        .get(&format!("provider:{id}"))
        .unwrap()
        .is_none());
    assert!(providers
        .vault
        .get(&format!("provider:{id}:refresh"))
        .unwrap()
        .is_none());
    assert!(providers
        .vault
        .get(&format!("provider:{id}:client-secret"))
        .unwrap()
        .is_none());
}

#[test]
fn device_login_requires_client_id_and_handles_expired_flows() {
    let (providers, _store) = make_providers("validation");
    let err = providers
        .invoke("startDeviceLogin", &json!({ "kind": "github" }))
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("client id"),
        "unexpected error: {err}"
    );
    let err = providers
        .invoke(
            "startDeviceLogin",
            &json!({ "kind": "trello", "clientId": "x" }),
        )
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("browser sign-in"),
        "unexpected error: {err}"
    );
    let err = providers
        .invoke("pollDeviceLogin", &json!({ "flowId": "missing" }))
        .unwrap_err();
    assert!(
        err.to_lowercase().contains("no longer active"),
        "unexpected error: {err}"
    );
}

#[test]
fn auth_error_classifier_and_host_parser() {
    use atlasgit_lib::services::providers::{host_from_url, is_auth_error};
    assert_eq!(
        host_from_url("https://github.com/owner/repo.git").as_deref(),
        Some("github.com")
    );
    assert_eq!(
        host_from_url("https://x-access-token@GitHub.Enterprise.example:8443/a/b.git").as_deref(),
        Some("github.enterprise.example")
    );
    assert_eq!(host_from_url("git@github.com:owner/repo.git"), None);
    assert_eq!(host_from_url("C:\\local\\repo"), None);
    assert!(is_auth_error("GitHub (401): Bad credentials"));
    assert!(!is_auth_error("GitHub (404): Not Found"));
    let _ = Value::Null;
}
