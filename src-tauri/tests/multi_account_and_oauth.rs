mod common;

use atlasgit_lib::git::engine::GitEngine;
use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use atlasgit_lib::services::logger::Logger;
use atlasgit_lib::services::providers::ProviderService;
use atlasgit_lib::store::Store;
use common::*;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

fn make_providers(label: &str) -> (Arc<ProviderService>, Arc<Mutex<Store>>) {
    let store = Arc::new(Mutex::new(Store::open(":memory:").unwrap()));
    let logdir =
        std::env::temp_dir().join(format!("atlasgit-multi-{}-{}", label, std::process::id()));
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

fn send_callback(redirect_uri: &str, query: &str) -> String {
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

#[test]
fn multiple_github_accounts_route_tokens_per_repository_and_commit_identity() {
    let (providers, store) = make_providers("routing");
    let account_a = providers
        .invoke(
            "saveConfig",
            &json!({
                "kind": "github",
                "label": "Personal GitHub",
                "username": "alice",
                "authorName": "Alice Personal",
                "authorEmail": "alice@example.test",
                "token": "ghp_alice_token"
            }),
        )
        .unwrap();
    let account_b = providers
        .invoke(
            "saveConfig",
            &json!({
                "kind": "github",
                "label": "Work GitHub",
                "username": "bob",
                "authorName": "Bob Work",
                "authorEmail": "bob@example.test",
                "token": "ghp_bob_token",
                "isDefault": false
            }),
        )
        .unwrap();
    let id_a = account_a["id"].as_str().unwrap().to_string();
    let id_b = account_b["id"].as_str().unwrap().to_string();
    assert_ne!(id_a, id_b);
    assert_eq!(account_a["isDefault"], true);
    assert_eq!(account_b["isDefault"], false);

    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 2);
    let a_entry = listed
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == id_a.as_str())
        .unwrap();
    let b_entry = listed
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["id"] == id_b.as_str())
        .unwrap();
    assert_eq!(a_entry["isDefault"], true);
    assert_eq!(b_entry["isDefault"], false);

    // Owner match picks the account whose login matches the repository owner.
    let (user, token) = providers
        .credentials_for_url("https://github.com/bob/project.git")
        .expect("bob credentials");
    assert_eq!(user, "x-access-token");
    assert_eq!(token, "ghp_bob_token");
    let (_, token) = providers
        .credentials_for_url("https://github.com/alice/project.git")
        .expect("alice credentials");
    assert_eq!(token, "ghp_alice_token");

    // Organization repositories cannot match by owner, so the default account is used.
    let (_, token) = providers
        .credentials_for_url("https://github.com/acme/shared.git")
        .expect("default credentials");
    assert_eq!(token, "ghp_alice_token");

    // Explicit per-repository binding overrides owner/default heuristics.
    let repo_path = "D:\\work\\shared-repo";
    {
        let st = store.lock().unwrap();
        st.touch_known_repo(
            repo_path,
            &json!({ "path": repo_path, "name": "shared-repo", "gitAccountId": id_b }),
        )
        .unwrap();
    }
    let (_, token) = providers
        .credentials_for_url_in_repo("https://github.com/acme/shared.git", Some(repo_path))
        .expect("bound credentials");
    assert_eq!(token, "ghp_bob_token");
    let identity = providers
        .git_identity_for_repo(repo_path, &[])
        .expect("bound identity");
    assert_eq!(identity.0.as_deref(), Some("Bob Work"));
    assert_eq!(identity.1.as_deref(), Some("bob@example.test"));

    // Changing the default account changes routing for unbound org repositories.
    let updated = providers
        .invoke("setDefault", &json!({ "id": id_b }))
        .unwrap();
    assert_eq!(updated["isDefault"], true);
    let (_, token) = providers
        .credentials_for_url("https://github.com/acme/shared.git")
        .expect("new default credentials");
    assert_eq!(token, "ghp_bob_token");

    // Removing the bound account falls back to the remaining/default account.
    providers
        .invoke("removeConfig", &json!({ "id": id_b }))
        .unwrap();
    let listed = providers.invoke("listConfigured", &json!({})).unwrap();
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert_eq!(listed[0]["isDefault"], true);
    let (_, token) = providers
        .credentials_for_url_in_repo("https://github.com/acme/shared.git", Some(repo_path))
        .expect("fallback credentials");
    assert_eq!(token, "ghp_alice_token");
}

#[test]
fn commit_uses_bound_account_git_identity() {
    let repo_dir = temp_repo("bound-commit-identity");
    let repo_path = fs::canonicalize(&repo_dir)
        .unwrap()
        .to_string_lossy()
        .trim_start_matches("\\\\?\\")
        .to_string();
    let (providers, store) = make_providers("commit-identity");
    let work = providers
        .invoke(
            "saveConfig",
            &json!({
                "kind": "github",
                "label": "Work GitHub",
                "username": "bob",
                "authorName": "Bob Work",
                "authorEmail": "bob@work.example",
                "token": "ghp_bob_token"
            }),
        )
        .unwrap();
    let work_id = work["id"].as_str().unwrap().to_string();
    {
        let st = store.lock().unwrap();
        st.touch_known_repo(
            &repo_path,
            &json!({ "path": repo_path, "name": "bound-commit-identity", "gitAccountId": work_id }),
        )
        .unwrap();
    }
    fs::write(repo_dir.join("hello.txt"), "hello\n").unwrap();
    let engine = GitEngine::new_headless(store.clone()).with_providers(providers.clone());
    engine.invoke(&repo_path, "stageAll", &json!({})).unwrap();
    let res = engine
        .invoke(
            &repo_path,
            "commit",
            &json!({ "message": "Commit with bound identity" }),
        )
        .unwrap();
    assert!(res["sha"].as_str().map(|s| !s.is_empty()).unwrap_or(false));
    let runner = GitRunner::new("git");
    let author = runner
        .text(
            &repo_path,
            &["log", "-1", "--format=%an|%ae"],
            &RunOptions::default(),
        )
        .unwrap();
    assert_eq!(author.trim(), "Bob Work|bob@work.example");
}

#[test]
fn gitlab_loopback_oauth_sign_in_and_refresh_use_pkce_without_client_secret() {
    let refreshes = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let rf = refreshes.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("");
        match (req.method.as_str(), path) {
            ("POST", "/oauth/token") => {
                let grant = urlencode_val(&req.body, "grant_type");
                if urlencode_val(&req.body, "client_id") != "gl-client" {
                    return (400, json!({ "error": "invalid_client" }).to_string());
                }
                if grant == "authorization_code" {
                    if urlencode_val(&req.body, "code") != "gl-code"
                        || urlencode_val(&req.body, "code_verifier").is_empty()
                    {
                        return (400, json!({ "error": "invalid_grant" }).to_string());
                    }
                    return (
                        200,
                        json!({
                            "access_token": "gl_access_1",
                            "token_type": "Bearer",
                            "expires_in": 7200,
                            "refresh_token": "gl_refresh_1",
                            "scope": "api read_user"
                        })
                        .to_string(),
                    );
                }
                if grant == "refresh_token" {
                    let n = rf.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    if urlencode_val(&req.body, "refresh_token") != "gl_refresh_1" || n > 0 {
                        return (200, json!({ "error": "invalid_grant" }).to_string());
                    }
                    return (
                        200,
                        json!({
                            "access_token": "gl_access_2",
                            "token_type": "Bearer",
                            "expires_in": 7200,
                            "refresh_token": "gl_refresh_2",
                            "scope": "api read_user"
                        })
                        .to_string(),
                    );
                }
                (
                    400,
                    json!({ "error": "unsupported_grant_type" }).to_string(),
                )
            }
            ("GET", "/api/v4/user") => {
                let auth = req.header("authorization");
                if auth == "Bearer gl_access_1" || auth == "Bearer gl_access_2" {
                    (
                        200,
                        json!({
                            "id": 7,
                            "username": "gluser",
                            "name": "GitLab User",
                            "email": "gl@example.test",
                            "avatar_url": "https://gitlab.example.test/avatar.png"
                        })
                        .to_string(),
                    )
                } else {
                    (401, json!({ "message": "401 Unauthorized" }).to_string())
                }
            }
            ("GET", "/api/v4/projects") => {
                let auth = req.header("authorization");
                if auth == "Bearer gl_access_2" {
                    (200, "[]".to_string())
                } else {
                    (401, json!({ "message": "401 Unauthorized" }).to_string())
                }
            }
            _ => (
                404,
                json!({ "message": format!("no mock route for {} {}", req.method, req.path) })
                    .to_string(),
            ),
        }
    });

    let (providers, store) = make_providers("gitlab-loopback");
    let started = providers
        .invoke(
            "startDeviceLogin",
            &json!({
                "kind": "gitlab",
                "baseUrl": server.url("/api/v4"),
                "loginBaseUrl": server.url(""),
                "clientId": "gl-client",
                "scopes": "api read_user"
            }),
        )
        .unwrap();
    assert_eq!(started["mode"], "redirect");
    let authorize_url = started["authorizeUrl"].as_str().unwrap();
    assert!(authorize_url.contains("code_challenge="));
    assert!(authorize_url.contains("code_challenge_method=S256"));
    let state = query_val(authorize_url, "state");
    assert!(!state.is_empty());
    let redirect_uri = started["redirectUri"].as_str().unwrap().to_string();
    let flow_id = started["flowId"].as_str().unwrap().to_string();

    let pending = providers
        .invoke("pollDeviceLogin", &json!({ "flowId": flow_id }))
        .unwrap();
    assert_eq!(pending["status"], "pending");

    let redirect_thread = redirect_uri.clone();
    let query = format!("code=gl-code&state={state}");
    let handle = thread::spawn(move || send_callback(&redirect_thread, &query));
    let mut complete = Value::Null;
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
    let browser_response = handle.join().unwrap();
    assert!(
        browser_response.starts_with("HTTP/1.1 200"),
        "callback response: {browser_response}"
    );
    assert_eq!(
        complete["status"], "complete",
        "complete result: {complete}"
    );
    assert_eq!(complete["ok"], true, "complete result: {complete}");
    assert_eq!(complete["user"], "gluser");
    let cfg = &complete["config"];
    let id = cfg["id"].as_str().unwrap().to_string();
    assert_eq!(cfg["authMode"], "oauth");
    assert_eq!(cfg["tokenRefreshable"], true);
    assert_eq!(cfg["username"], "gluser");
    assert_eq!(cfg["authorName"], "GitLab User");
    assert_eq!(cfg["authorEmail"], "gl@example.test");
    assert_eq!(
        providers
            .vault
            .get(&format!("provider:{id}:refresh"))
            .unwrap()
            .as_deref(),
        Some("gl_refresh_1")
    );

    let (user, token) = providers
        .credentials_for_url(&server.url("/owner/repo.git"))
        .expect("gitlab git credentials");
    assert_eq!(user, "oauth2");
    assert_eq!(token, "gl_access_1");

    let refreshed = providers
        .invoke("refreshToken", &json!({ "id": id }))
        .unwrap();
    assert_eq!(refreshed["ok"], true, "refresh result: {refreshed}");
    assert_eq!(
        providers
            .vault
            .get(&format!("provider:{id}"))
            .unwrap()
            .as_deref(),
        Some("gl_access_2")
    );
    assert_eq!(
        providers
            .vault
            .get(&format!("provider:{id}:refresh"))
            .unwrap()
            .as_deref(),
        Some("gl_refresh_2")
    );
    let refresh_req = server
        .requests_matching("POST", "/oauth/token")
        .into_iter()
        .rev()
        .find(|r| r.body.contains("grant_type=refresh_token"))
        .expect("refresh request");
    assert!(refresh_req.body.contains("redirect_uri="));

    // The refreshed token is used by API calls.
    let repos = providers
        .invoke("listRepositories", &json!({ "id": id }))
        .unwrap();
    assert_eq!(repos.as_array().unwrap().len(), 0);
    let (_, token) = providers
        .credentials_for_url(&server.url("/owner/repo.git"))
        .expect("refreshed git credentials");
    assert_eq!(token, "gl_access_2");
    let _ = store;
}
