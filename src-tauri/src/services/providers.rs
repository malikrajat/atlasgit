use crate::defaults::{new_id, now_ms, provider_meta};
use crate::services::ai::make_hint;
use crate::services::vault::Vault;
use crate::store::Store;
use base64::Engine;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const REFRESH_EARLY_MS: i64 = 5 * 60 * 1000;
const BACKGROUND_REFRESH_WINDOW_MS: i64 = 20 * 60 * 1000;
const DEFAULT_GITHUB_SCOPES: &str = "repo read:user read:org project";
const DEFAULT_GITLAB_SCOPES: &str = "api read_user read_repository write_repository";
const DEFAULT_BITBUCKET_SCOPES: &str = "repository repository:write pullrequest pullrequest:write account issue issue:write";
const DEFAULT_JIRA_SCOPES: &str = "read:jira-work write:jira-work read:jira-user offline_access";

fn env_nonempty(key: &str) -> String {
    std::env::var(key).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).unwrap_or_default()
}

// Public OAuth application identifiers checked into the repository (see src-tauri/oauth-apps.json).
// These are public app IDs, NOT secrets: they identify atlasgit to the provider and are safe to
// commit so every build can offer browser sign-in without any per-user setup. Client secrets are
// never compiled into or embedded in the binary.
const OAUTH_APPS_JSON: &str = include_str!("../../oauth-apps.json");

fn oauth_public_apps() -> &'static Map<String, Value> {
    static APPS: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
    APPS.get_or_init(|| {
        serde_json::from_str::<Value>(OAUTH_APPS_JSON)
            .ok()
            .and_then(|v| v.as_object().cloned())
            .unwrap_or_default()
    })
}

fn oauth_builtin_client_id(kind: &str) -> String {
    let env_key = match kind {
        "github" => "ATLAS_GITHUB_CLIENT_ID",
        "github-enterprise" => "ATLAS_GITHUB_ENTERPRISE_CLIENT_ID",
        "gitlab" => "ATLAS_GITLAB_CLIENT_ID",
        "gitlab-self-managed" => "ATLAS_GITLAB_SELF_MANAGED_CLIENT_ID",
        "bitbucket" => "ATLAS_BITBUCKET_CLIENT_ID",
        "jira" => "ATLAS_JIRA_CLIENT_ID",
        _ => return String::new(),
    };
    // Runtime override for development, tests and self-hosted builds. Nothing is baked into the binary.
    let from_env = env_nonempty(env_key);
    if !from_env.is_empty() { return from_env; }
    oauth_public_apps()
        .get(kind)
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .unwrap_or_default()
}

fn oauth_default_scopes(kind: &str) -> &'static str {
    match kind {
        "github" | "github-enterprise" => DEFAULT_GITHUB_SCOPES,
        "gitlab" | "gitlab-self-managed" => DEFAULT_GITLAB_SCOPES,
        "bitbucket" => DEFAULT_BITBUCKET_SCOPES,
        "jira" => DEFAULT_JIRA_SCOPES,
        _ => "",
    }
}

pub fn browser_sign_in_supported(kind: &str) -> bool {
    matches!(kind, "github" | "github-enterprise" | "gitlab" | "gitlab-self-managed" | "bitbucket" | "jira")
}

fn random_url_token(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    if getrandom::fill(&mut buf).is_err() {
        // Fallback for platforms where OS randomness is unavailable: still process-unique.
        let seed = format!("{}-{}-{}", now_ms(), std::process::id(), new_id(""));
        buf = Sha256::digest(seed.as_bytes()).to_vec();
        buf.truncate(bytes);
    }
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(buf)
}

fn pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(digest)
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = &input[i + 1..i + 3];
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v);
                    i += 3;
                    continue;
                }
                out.push(b'%');
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn query_params(query: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() { continue; }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        out.insert(percent_decode(k), percent_decode(v));
    }
    out
}

/// Extracts the first path segment (repo owner / organization / workspace) from an http(s) git URL.
pub fn owner_from_url(url: &str) -> Option<String> {
    let rest = url.trim().strip_prefix("https://").or_else(|| url.trim().strip_prefix("http://"))?;
    let (_, path) = rest.split_once('/')?;
    let first = path.split(['/', '?', '#']).next().unwrap_or("").trim();
    if first.is_empty() { None } else { Some(first.to_lowercase()) }
}

fn trim_slash(url: &str) -> String {
    url.trim_end_matches('/').to_string()
}

fn enc(s: &str) -> String {
    urlencoding::encode(s).to_string()
}

fn as_obj(v: &Value) -> &Map<String, Value> {
    static EMPTY: std::sync::OnceLock<Map<String, Value>> = std::sync::OnceLock::new();
    match v {
        Value::Object(m) => m,
        _ => EMPTY.get_or_init(Map::new),
    }
}

fn s(v: &Value, key: &str) -> String {
    v.get(key).and_then(|x| x.as_str()).unwrap_or("").to_string()
}

fn n(v: &Value, key: &str) -> i64 {
    v.get(key).and_then(|x| x.as_i64()).unwrap_or(0)
}

fn arr(v: &Value) -> Vec<Value> {
    v.as_array().cloned().unwrap_or_default()
}

fn plain_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Object(m) => {
            if let Some(t) = m.get("text").and_then(|x| x.as_str()) { return t.to_string(); }
            if let Some(content) = m.get("content").and_then(|x| x.as_array()) {
                return content.iter().map(plain_text).collect::<Vec<_>>().join("");
            }
            if let Some(blocks) = m.get("blocks").and_then(|x| x.as_array()) {
                return blocks.iter().map(plain_text).collect::<Vec<_>>().join("\n");
            }
            String::new()
        }
        _ => String::new(),
    }
}

fn basic_auth(user: &str, pass: &str) -> String {
    let raw = format!("{user}:{pass}");
    format!("Basic {}", base64::engine::general_purpose::STANDARD.encode(raw.as_bytes()))
}


pub trait ValueIdExt {
    fn map_id(&self) -> String;
}
impl ValueIdExt for Value {
    fn map_id(&self) -> String {
        match self {
            Value::String(s) => s.clone(),
            Value::Number(n) => n.to_string(),
            Value::Null => String::new(),
            other => other.to_string(),
        }
    }
}

pub struct HttpResp {
    pub status: u16,
    pub body: Value,
    pub text: String,
}

fn format_error_entry(entry: &Value) -> String {
    match entry {
        Value::String(s) => s.clone(),
        Value::Object(map) => {
            let msg = map.get("message").and_then(|v| v.as_str()).unwrap_or("");
            let field = map.get("field").and_then(|v| v.as_str()).unwrap_or("");
            let code = map.get("code").and_then(|v| v.as_str()).unwrap_or("");
            let resource = map.get("resource").and_then(|v| v.as_str()).unwrap_or("");
            if !msg.is_empty() {
                let loc = if !field.is_empty() && !resource.is_empty() && field != resource {
                    format!(" [{resource}/{field}]")
                } else if !field.is_empty() {
                    format!(" [{field}]")
                } else if !resource.is_empty() {
                    format!(" [{resource}]")
                } else {
                    String::new()
                };
                return format!("{msg}{loc}");
            }
            let mut parts: Vec<String> = Vec::new();
            if !resource.is_empty() { parts.push(resource.to_string()); }
            if !field.is_empty() && field != resource { parts.push(field.to_string()); }
            if !code.is_empty() { parts.push(code.to_string()); }
            if parts.is_empty() { entry.to_string() } else { parts.join(" ") }
        }
        other => other.to_string(),
    }
}

fn error_message_from_body(body: &Value, fallback: &str) -> String {
    match body {
        Value::String(s) if !s.is_empty() => s.chars().take(800).collect(),
        Value::Object(o) => {
            let base = o.get("message").and_then(|x| x.as_str()).unwrap_or("");
            let detail = o.get("errors").and_then(|x| x.as_array()).map(|errs| {
                errs.iter().map(format_error_entry).filter(|s| !s.is_empty()).collect::<Vec<_>>().join("; ")
            }).unwrap_or_default();
            if !detail.is_empty() {
                let combined = if base.is_empty() { detail } else { format!("{base}: {detail}") };
                return combined.chars().take(800).collect();
            }
            if !base.is_empty() { return base.chars().take(800).collect(); }
            if let Some(e) = o.get("error").and_then(|x| x.as_str()) { return e.chars().take(800).collect(); }
            if let Some(e) = o.get("error_description").and_then(|x| x.as_str()) { return e.chars().take(800).collect(); }
            if let Some(fields) = o.get("fields").and_then(|x| x.as_object()) {
                return fields.iter().map(|(k, v)| format!("{k}: {}", v.as_str().map(|s| s.to_string()).unwrap_or_else(|| v.to_string()))).collect::<Vec<_>>().join("; ").chars().take(800).collect();
            }
            fallback.chars().take(300).collect()
        }
        _ => fallback.chars().take(300).collect(),
    }
}

fn http_json(method: &str, url: &str, headers: &[(String, String)], body: Option<&Value>, label: &str) -> Result<Value, String> {
    let mut req = ureq::request(method, url).timeout(Duration::from_secs(30));
    for (k, v) in headers {
        req = req.set(k, v);
    }
    let resp_result = match body {
        Some(b) => req.send_json(b.clone()),
        None => req.call(),
    };
    let (status, text) = match resp_result {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.into_string().map_err(|e| e.to_string())?;
            (status, text)
        }
        Err(ureq::Error::Status(code, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            (code, text)
        }
        Err(e) => return Err(format!("{label} request failed: {e}")),
    };
    let parsed = if text.is_empty() { Value::Null } else { serde_json::from_str::<Value>(&text).unwrap_or_else(|_| Value::String(text.clone())) };
    if !(200..300).contains(&status) {
        let msg = error_message_from_body(&parsed, if text.is_empty() { "request failed" } else { &text });
        return Err(format!("{label} ({status}): {msg}"));
    }
    Ok(if parsed.is_null() { json!({}) } else { parsed })
}

fn split_full_name(full: &str) -> Result<(String, String), String> {
    let parts: Vec<&str> = full.split('/').filter(|p| !p.is_empty()).collect();
    if parts.len() < 2 {
        return Err(format!("Repository must be in \"owner/repo\" form: {full}"));
    }
    Ok((parts[0].to_string(), parts[1..].join("/")))
}

/// Extracts the lower-cased host from an http(s) URL. SSH/scp-style remotes return None
/// because Git uses the SSH key/agent for them rather than an HTTP token.
pub fn host_from_url(url: &str) -> Option<String> {
    let rest = url.trim().strip_prefix("https://").or_else(|| url.trim().strip_prefix("http://"))?;
    let authority = rest.split(['/', '?', '#']).next()?;
    let host_port = authority.rsplit('@').next()?;
    let host = host_port.split(':').next()?.trim().trim_end_matches('.').to_lowercase();
    if host.is_empty() { None } else { Some(host) }
}

pub fn is_auth_error(message: &str) -> bool {
    let m = message.to_lowercase();
    m.contains("(401)")
        || m.contains("(403)")
        || m.contains("returned error: 401")
        || m.contains("returned error: 403")
        || m.contains("authentication failed")
        || m.contains("bad credentials")
        || m.contains("requires authentication")
        || m.contains("invalid token")
        || m.contains("token expired")
        || m.contains("invalid username or password")
        || m.contains("invalid username or token")
        || m.contains("terminal prompts disabled")
        || m.contains("could not read username")
        || m.contains("could not read password")
        || (m.contains("permission to ") && m.contains("denied"))
        || m.contains("access denied")
}

fn is_http_url(url: &str) -> bool {
    let l = url.trim().to_lowercase();
    l.starts_with("https://") || l.starts_with("http://")
}

/// Validates an integration API endpoint. HTTPS is required for remote hosts;
/// plain http is accepted only for loopback hosts (local mock servers/tests).
pub fn valid_endpoint_url(url: &str) -> bool {
    let trimmed = url.trim();
    let lower = trimmed.to_lowercase();
    let (scheme, rest) = if let Some(r) = lower.strip_prefix("https://") {
        ("https", &trimmed[trimmed.len() - r.len()..])
    } else if let Some(r) = lower.strip_prefix("http://") {
        ("http", &trimmed[trimmed.len() - r.len()..])
    } else {
        return false;
    };
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return false;
    }
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = if authority.starts_with('[') {
        let Some(end) = authority.find(']') else { return false };
        let after = &authority[end + 1..];
        if !after.is_empty() {
            let Some(port) = after.strip_prefix(':') else { return false };
            if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
                return false;
            }
        }
        authority[1..end].to_lowercase()
    } else if let Some((h, port)) = authority.rsplit_once(':') {
        if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
        h.to_lowercase()
    } else {
        authority.to_lowercase()
    };
    let host = host.trim_end_matches('.').to_string();
    if host.is_empty() {
        return false;
    }
    let loopback = host == "localhost" || host == "::1" || host == "127.0.0.1" || host.starts_with("127.");
    if scheme == "http" && !loopback {
        return false;
    }
    loopback || host.contains('.')
}

fn oauth_login_base(kind: &str, base_url: &str, extra_login: &str) -> String {
    let custom = extra_login.trim();
    if !custom.is_empty() { return trim_slash(custom); }
    if kind == "github" { return "https://github.com".to_string(); }
    let b = trim_slash(base_url);
    if kind == "bitbucket" { return "https://bitbucket.org".to_string(); }
    if kind == "jira" { return "https://auth.atlassian.com".to_string(); }
    let lower = b.to_lowercase();
    for suffix in ["/api/v4", "/api/v3", "/api"] {
        if lower.ends_with(suffix) {
            return b[..b.len() - suffix.len()].to_string();
        }
    }
    b
}

fn oauth_client_id(kind: &str, explicit: &str, existing: Option<&Value>) -> String {
    let from_arg = explicit.trim().to_string();
    if !from_arg.is_empty() { return from_arg; }
    if let Some(id) = existing.and_then(|e| e["extra"]["oauthClientId"].as_str()).filter(|s| !s.trim().is_empty()) {
        return id.trim().to_string();
    }
    oauth_builtin_client_id(kind)
}

fn error_from_oauth_body(body: &Value) -> String {
    let code = s(body, "error");
    let desc = s(body, "error_description");
    if !desc.is_empty() { return desc; }
    if !code.is_empty() { return code; }
    error_message_from_body(body, "GitHub sign-in failed")
}

struct OAuthHttp {
    status: u16,
    body: Value,
}

fn http_form_with_auth(url: &str, pairs: &[(&str, String)], basic: Option<(&str, &str)>) -> Result<OAuthHttp, String> {
    let payload = pairs.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&");
    let mut req = ureq::post(url)
        .timeout(Duration::from_secs(30))
        .set("Accept", "application/json")
        .set("Content-Type", "application/x-www-form-urlencoded")
        .set("User-Agent", "atlasgit");
    if let Some((user, pass)) = basic {
        req = req.set("Authorization", &basic_auth(user, pass));
    }
    let resp = req.send_string(&payload);
    let (status, text) = match resp {
        Ok(r) => {
            let st = r.status();
            let txt = r.into_string().map_err(|e| format!("GitHub sign-in response could not be read: {e}"))?;
            (st, txt)
        }
        Err(ureq::Error::Status(code, r)) => {
            let txt = r.into_string().unwrap_or_default();
            (code, txt)
        }
        Err(e) => return Err(format!("GitHub sign-in request failed: {e}")),
    };
    let body = if text.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str::<Value>(&text).unwrap_or_else(|_| json!({ "error_description": text.trim() }))
    };
    Ok(OAuthHttp { status, body })
}

fn http_form(url: &str, pairs: &[(&str, String)]) -> Result<OAuthHttp, String> {
    http_form_with_auth(url, pairs, None)
}

#[derive(Clone)]
enum PendingFlow {
    Device { device_code: String, interval: u64, token_url: String },
    Loopback {
        listener: Arc<TcpListener>,
        state: String,
        code_verifier: String,
        redirect_uri: String,
        authorize_url: String,
        token_url: String,
        extra_token_params: Vec<(String, String)>,
        post_token: String,
    },
}

#[derive(Clone)]
struct PendingOAuth {
    id: String,
    profile_id: String,
    kind: String,
    label: String,
    base_url: String,
    login_base: String,
    client_id: String,
    client_secret: Option<String>,
    scopes: String,
    flow: PendingFlow,
    expires_at: i64,
}

struct LoopbackSpec {
    login_base: String,
    authorize_url: String,
    token_url: String,
    scopes: String,
    extra_authorize_params: Vec<(String, String)>,
    extra_token_params: Vec<(String, String)>,
    use_pkce: bool,
    post_token: String,
}

fn loopback_spec(kind: &str, base_url: &str, explicit_login_base: &str, scopes: &str, redirect_uri: &str) -> Result<LoopbackSpec, String> {
    let custom_login = explicit_login_base.trim();
    let login_base = if !custom_login.is_empty() {
        if !is_http_url(custom_login) { return Err("Enter a valid http(s) web/login URL.".into()); }
        trim_slash(custom_login)
    } else {
        oauth_login_base(kind, base_url, "")
    };
    let scope = if !scopes.trim().is_empty() {
        scopes.trim().to_string()
    } else {
        oauth_default_scopes(kind).to_string()
    };
    match kind {
        "gitlab" | "gitlab-self-managed" => Ok(LoopbackSpec {
            login_base: login_base.clone(),
            authorize_url: format!("{login_base}/oauth/authorize"),
            token_url: format!("{login_base}/oauth/token"),
            scopes: scope,
            extra_authorize_params: vec![],
            extra_token_params: vec![],
            use_pkce: true,
            post_token: String::new(),
        }),
        "bitbucket" => Ok(LoopbackSpec {
            login_base: login_base.clone(),
            authorize_url: format!("{login_base}/site/oauth2/authorize"),
            token_url: format!("{login_base}/site/oauth2/access_token"),
            scopes: scope,
            extra_authorize_params: vec![],
            extra_token_params: vec![],
            use_pkce: false,
            post_token: String::new(),
        }),
        "jira" => Ok(LoopbackSpec {
            login_base: login_base.clone(),
            authorize_url: format!("{login_base}/authorize"),
            token_url: format!("{login_base}/oauth/token"),
            scopes: scope,
            extra_authorize_params: vec![
                ("audience".into(), "api.atlassian.com".into()),
                ("prompt".into(), "consent".into()),
            ],
            extra_token_params: vec![],
            use_pkce: true,
            post_token: "jira-cloud".into(),
        }),
        _ => {
            let _ = redirect_uri;
            Err(format!("Browser sign-in is not supported for provider kind: {kind}"))
        }
    }
}

struct Ctx {
    config: Value,
    token: String,
    base_url: String,
    kind: String,
    id: String,
}

impl Ctx {
    fn extra(&self, key: &str) -> String {
        self.config["extra"][key].as_str().unwrap_or("").to_string()
    }
    fn username(&self) -> String {
        self.config["username"].as_str().unwrap_or("").to_string()
    }
    fn email(&self) -> String {
        self.config["email"].as_str().unwrap_or("").to_string()
    }
}

pub struct ProviderService {
    pub store: Arc<Mutex<Store>>,
    pub vault: Vault,
    pub logger: Arc<crate::services::logger::Logger>,
    pending_oauth: Mutex<HashMap<String, PendingOAuth>>,
    refresh_lock: Mutex<()>,
}

impl ProviderService {
    pub fn new(store: Arc<Mutex<Store>>, logger: Arc<crate::services::logger::Logger>) -> Self {
        let vault = Vault::new(store.clone());
        ProviderService {
            store,
            vault,
            logger,
            pending_oauth: Mutex::new(HashMap::new()),
            refresh_lock: Mutex::new(()),
        }
    }

    fn cred_id(id: &str) -> String {
        format!("provider:{id}")
    }

    fn refresh_cred_id(id: &str) -> String {
        format!("provider:{id}:refresh")
    }

    fn client_secret_cred_id(id: &str) -> String {
        format!("provider:{id}:client-secret")
    }

    fn decorate(&self, config: &Value) -> Value {
        let id = config["id"].as_str().unwrap_or("");
        let hint = self.vault.hint(&Self::cred_id(id)).or_else(|| config["tokenHint"].as_str().map(|s| s.to_string()));
        let mut out = config.clone();
        out["hasToken"] = json!(self.vault.has(&Self::cred_id(id)));
        if let Some(h) = hint { out["tokenHint"] = json!(h); }
        let refreshable = self.vault.has(&Self::refresh_cred_id(id));
        out["tokenRefreshable"] = json!(refreshable);
        let mode = config["authMode"].as_str().map(|s| s.to_string()).unwrap_or_else(|| if refreshable { "oauth".into() } else { "token".into() });
        out["authMode"] = json!(mode);
        out["isDefault"] = json!(config["isDefault"].as_bool().unwrap_or(false));
        out
    }

    pub fn list_configured(&self) -> Result<Vec<Value>, String> {
        let active = { let st = self.store.lock().unwrap(); st.get_active_profile_id().unwrap_or_default() };
        let configs = { let st = self.store.lock().unwrap(); st.list_provider_configs()? };
        let mut filtered: Vec<Value> = configs
            .into_iter()
            .filter(|c| c["profileId"].as_str().map(|p| p == active).unwrap_or(true))
            .collect();
        // Backward compatibility: if a provider kind has accounts but none marked default, mark the first one.
        let mut seen_default: std::collections::HashSet<String> = std::collections::HashSet::new();
        for c in &filtered {
            if c["isDefault"].as_bool() == Some(true) {
                if let Some(k) = c["kind"].as_str() { seen_default.insert(k.to_string()); }
            }
        }
        for c in filtered.iter_mut() {
            let kind = c["kind"].as_str().unwrap_or("").to_string();
            if !seen_default.contains(&kind) {
                c["isDefault"] = json!(true);
                seen_default.insert(kind);
            }
        }
        Ok(filtered.into_iter().map(|c| self.decorate(&c)).collect())
    }

    pub fn configured_summary(&self) -> Value {
        let mut out = Map::new();
        if let Ok(list) = self.list_configured() {
            for c in list {
                let id = c["id"].as_str().unwrap_or("").to_string();
                let connected = c["connected"].as_bool().unwrap_or(false) || c["hasToken"].as_bool().unwrap_or(false);
                out.insert(id, json!(connected));
            }
        }
        Value::Object(out)
    }

    fn save_config(&self, args: &Value) -> Result<Value, String> {
        let kind = s(args, "kind");
        let Some(meta) = provider_meta(&kind) else {
            return Err(format!("Unknown integration kind: {kind}"));
        };
        let existing = if let Some(id) = args["id"].as_str().filter(|x| !x.is_empty()) {
            let st = self.store.lock().unwrap();
            st.get_provider_config(id)?
        } else { None };
        let id = args["id"].as_str().filter(|x| !x.is_empty()).map(|x| x.to_string())
            .unwrap_or_else(|| format!("{}-{}", kind, &new_id("")[..8]));
        let input_base = s(args, "baseUrl").trim().to_string();
        let base_raw = if !input_base.is_empty() {
            input_base
        } else if let Some(eb) = existing.as_ref().and_then(|e| e["baseUrl"].as_str()).filter(|x| !x.is_empty()) {
            eb.to_string()
        } else {
            meta.base_url.to_string()
        };
        let base_url = trim_slash(&base_raw);
        if !valid_endpoint_url(&base_url) {
            return Err(format!("{} URL must use https:// (plain http:// is only allowed for localhost). Example: {}", meta.label, meta.base_url));
        }
        if meta.needs_base_url {
            let placeholder = base_url.contains("example.com") || base_url.contains("your-domain") || base_url.contains("your-org");
            if placeholder {
                return Err(format!("Enter your real {} URL instead of the placeholder.", meta.label));
            }
        }
        if let Some(in_extra) = args.get("extra").and_then(|x| x.as_object()) {
            for key in ["oauthAuthorizeUrl", "oauthTokenUrl", "oauthLoginBase"] {
                if let Some(u) = in_extra.get(key).and_then(|v| v.as_str()).map(|s| s.trim()).filter(|s| !s.is_empty()) {
                    if !valid_endpoint_url(u) {
                        return Err(format!("{key} must be an https:// URL (plain http:// is only allowed for localhost)."));
                    }
                }
            }
        }
        let mut token_hint = existing.as_ref().and_then(|e| e["tokenHint"].as_str()).map(|x| x.to_string());
        let token_in = args["token"].as_str().unwrap_or("").trim().to_string();
        let replacing_token = !token_in.is_empty();
        if replacing_token {
            let hint = make_hint(&token_in);
            self.vault.set(&Self::cred_id(&id), &token_in, &hint)?;
            // A manually pasted token is not refreshable; clear any OAuth refresh state.
            self.vault.delete(&Self::refresh_cred_id(&id));
            token_hint = Some(hint);
        }
        let active_profile = { let st = self.store.lock().unwrap(); st.get_active_profile_id().unwrap_or_default() };
        let pick_str = |key: &str| -> Option<String> {
            let iv = args[key].as_str().map(|x| x.trim().to_string()).filter(|x| !x.is_empty());
            iv.or_else(|| existing.as_ref().and_then(|e| e[key].as_str()).filter(|x| !x.is_empty()).map(|x| x.to_string()))
        };
        let mut extra = existing.as_ref().and_then(|e| e.get("extra")).cloned().unwrap_or_else(|| json!({}));
        if let Some(in_extra) = args.get("extra").and_then(|x| x.as_object()) {
            for (k, v) in in_extra {
                extra[k] = v.clone();
            }
        }
        let label = args["label"].as_str().unwrap_or("").trim();
        let label = if label.is_empty() { meta.label.to_string() } else { label.to_string() };
        let mut config = existing.clone().filter(|e| e.is_object()).unwrap_or_else(|| json!({}));
        config["id"] = json!(id);
        config["kind"] = json!(kind);
        config["label"] = json!(label);
        config["baseUrl"] = json!(base_url);
        config["profileId"] = json!(existing.as_ref().and_then(|e| e["profileId"].as_str()).map(|x| x.to_string()).unwrap_or(active_profile));
        config["extra"] = extra;
        config["hasToken"] = json!(token_hint.is_some() || self.vault.has(&Self::cred_id(&id)));
        if let Some(c) = config.as_object_mut() {
            if existing.as_ref().and_then(|e| e["connected"].as_bool()).is_none() { c.insert("connected".into(), json!(false)); }
        }
        if let Some(u) = pick_str("username") { config["username"] = json!(u); }
        if let Some(e) = pick_str("email") { config["email"] = json!(e); }
        if let Some(n) = pick_str("authorName") { config["authorName"] = json!(n); }
        if let Some(e) = pick_str("authorEmail") { config["authorEmail"] = json!(e); }
        if let Some(h) = &token_hint { config["tokenHint"] = json!(h); }
        if let Some(lc) = existing.as_ref().and_then(|e| e["lastCheckedAt"].as_i64()) { config["lastCheckedAt"] = json!(lc); }
        if replacing_token || config["authMode"].is_null() {
            config["authMode"] = json!("token");
        }
        if replacing_token {
            if let Some(obj) = config.as_object_mut() {
                obj.remove("tokenExpiresAt");
                obj.remove("refreshTokenExpiresAt");
                obj.remove("lastRefreshedAt");
                obj.remove("lastError");
            }
            config["tokenRefreshable"] = json!(false);
        }
        if config["extra"].as_object().map(|o| o.contains_key("oauthAuthorizeUrl") || o.contains_key("oauthTokenUrl")).unwrap_or(false) {
            // OAuth metadata belongs to the saved connection; keep it.
        }
        let profile_id = config["profileId"].as_str().unwrap_or("").to_string();
        if existing.is_none() {
            config["isDefault"] = json!(args["isDefault"].as_bool().unwrap_or(true));
        }
        let make_default = args["isDefault"].as_bool() == Some(true)
            || (existing.is_none() && config["isDefault"].as_bool() == Some(true));
        {
            let st = self.store.lock().unwrap();
            let siblings: Vec<Value> = st.list_provider_configs()?.into_iter().filter(|c| {
                c["id"].as_str() != Some(id.as_str())
                    && c["kind"].as_str() == Some(kind.as_str())
                    && c["profileId"].as_str().map(|p| p == profile_id).unwrap_or(true)
            }).collect();
            let has_other_default = siblings.iter().any(|c| c["isDefault"].as_bool() == Some(true));
            if make_default || !has_other_default {
                config["isDefault"] = json!(true);
                for mut sib in siblings {
                    if sib["isDefault"].as_bool() == Some(true) {
                        sib["isDefault"] = json!(false);
                        let _ = st.save_provider_config(&sib);
                    }
                }
            } else if existing.is_none() {
                config["isDefault"] = json!(false);
            }
            st.save_provider_config(&config)?;
        }
        Ok(self.decorate(&config))
    }

    fn set_default_config(&self, id: &str) -> Result<Value, String> {
        let Some(mut config) = self.load_config(id)? else {
            return Err("Integration not found.".into());
        };
        let kind = config["kind"].as_str().unwrap_or("").to_string();
        let profile = config["profileId"].as_str().unwrap_or("").to_string();
        {
            let st = self.store.lock().unwrap();
            let configs = st.list_provider_configs()?;
            for mut c in configs {
                if c["kind"].as_str() == Some(kind.as_str()) && c["profileId"].as_str().map(|p| p == profile).unwrap_or(true) {
                    let cid = c["id"].as_str().unwrap_or("").to_string();
                    let want = cid == id;
                    if c["isDefault"].as_bool() != Some(want) {
                        c["isDefault"] = json!(want);
                        st.save_provider_config(&c)?;
                    }
                }
            }
            if let Some(latest) = st.get_provider_config(id)? { config = latest; }
        }
        Ok(self.decorate(&config))
    }

    fn remove_config(&self, id: &str) -> Result<(), String> {
        let removed = { self.store.lock().unwrap().get_provider_config(id).ok().flatten() };
        {
            let st = self.store.lock().unwrap();
            st.delete_provider_config(id)?;
            if removed.as_ref().and_then(|c| c["isDefault"].as_bool()) == Some(true) {
                let kind = removed.as_ref().and_then(|c| c["kind"].as_str()).unwrap_or("").to_string();
                let profile = removed.as_ref().and_then(|c| c["profileId"].as_str()).unwrap_or("").to_string();
                let mut configs = st.list_provider_configs()?;
                configs.sort_by(|a, b| {
                    a["lastCheckedAt"].as_i64().unwrap_or(0).cmp(&b["lastCheckedAt"].as_i64().unwrap_or(0))
                        .then_with(|| a["label"].as_str().unwrap_or("").cmp(b["label"].as_str().unwrap_or("")))
                });
                if let Some(next) = configs.into_iter().rev().find(|c| {
                    c["kind"].as_str() == Some(kind.as_str()) && c["profileId"].as_str().map(|p| p == profile).unwrap_or(true)
                }) {
                    let mut next = next;
                    next["isDefault"] = json!(true);
                    let _ = st.save_provider_config(&next);
                }
            }
        }
        self.vault.delete(&Self::cred_id(id));
        self.vault.delete(&Self::refresh_cred_id(id));
        self.vault.delete(&Self::client_secret_cred_id(id));
        {
            let mut pending = self.pending_oauth.lock().unwrap();
            pending.retain(|_, p| p.id != id);
        }
        Ok(())
    }

    pub fn account_for_repo(&self, repo_path: &str) -> Option<String> {
        let st = self.store.lock().unwrap();
        if let Ok(Some(k)) = st.get_known_repo(repo_path) {
            if let Some(id) = k["gitAccountId"].as_str().filter(|s| !s.trim().is_empty()) {
                return Some(id.to_string());
            }
        }
        let lower = repo_path.to_lowercase();
        if let Ok(list) = st.list_known_repos() {
            for k in list {
                let p = k["path"].as_str().unwrap_or("");
                if p.to_lowercase() == lower || p.replace('\\', "/").to_lowercase() == lower.replace('\\', "/") {
                    if let Some(id) = k["gitAccountId"].as_str().filter(|s| !s.trim().is_empty()) {
                        return Some(id.to_string());
                    }
                }
            }
        }
        None
    }

    fn load_config(&self, id: &str) -> Result<Option<Value>, String> {
        let st = self.store.lock().unwrap();
        st.get_provider_config(id)
    }

    fn refresh_token_now(&self, id: &str, force: bool) -> Result<Option<String>, String> {
        let _guard = self.refresh_lock.lock().unwrap();
        let Some(mut config) = self.load_config(id)? else {
            return Err("Integration not found. Configure it in Preferences ▸ Integrations.".into());
        };
        let mode = config["authMode"].as_str().unwrap_or("");
        let refresh_token = self.vault.get(&Self::refresh_cred_id(id)).ok().flatten().filter(|t| !t.trim().is_empty());
        let expires_at = config["tokenExpiresAt"].as_i64().unwrap_or(0);
        let now = now_ms();
        if !force && (expires_at == 0 || expires_at > now + REFRESH_EARLY_MS) {
            return Ok(None);
        }
        if mode != "oauth" && refresh_token.is_none() {
            if force {
                return Err("This token cannot be renewed automatically. Sign in again or paste a new token in Preferences ▸ Integrations.".into());
            }
            return Ok(None);
        }
        let Some(refresh_token) = refresh_token else {
            if expires_at != 0 && expires_at <= now {
                let msg = "The sign-in session expired and no refresh token is stored. Sign in again in Preferences ▸ Integrations.".to_string();
                config["connected"] = json!(false);
                config["lastError"] = json!(msg);
                let st = self.store.lock().unwrap();
                let _ = st.save_provider_config(&config);
                return Err(msg);
            }
            return Ok(None);
        };
        let kind = s(&config, "kind");
        let base_url = config["baseUrl"].as_str().unwrap_or("").to_string();
        let extra_login = config["extra"]["oauthLoginBase"].as_str().unwrap_or("").to_string();
        let login_base = oauth_login_base(&kind, &base_url, &extra_login);
        let client_id = oauth_client_id(&kind, "", Some(&config));
        if client_id.is_empty() {
            return Err("OAuth Client ID is missing for this integration. Sign in again in Preferences ▸ Integrations.".into());
        }
        // Only an explicitly user-supplied secret (stored encrypted for their own OAuth app) is ever used.
        // Public device-flow clients (atlasgit's built-in GitHub app) renew without a client secret.
        let stored_secret = self.vault.get(&Self::client_secret_cred_id(id)).ok().flatten().unwrap_or_default();
        let client_secret = stored_secret.trim().to_string();
        let token_url = config["extra"]["oauthTokenUrl"].as_str().filter(|s| !s.trim().is_empty()).map(|s| s.to_string())
            .unwrap_or_else(|| format!("{login_base}/login/oauth/access_token"));
        let mut pairs: Vec<(&str, String)> = vec![
            ("client_id", client_id),
            ("grant_type", "refresh_token".to_string()),
            ("refresh_token", refresh_token),
        ];
        let use_basic = kind == "bitbucket" && !client_secret.is_empty();
        if !client_secret.is_empty() && !use_basic {
            pairs.push(("client_secret", client_secret.clone()));
        }
        if let Some(redirect_uri) = config["extra"]["oauthRedirectUri"].as_str().filter(|s| !s.trim().is_empty()) {
            pairs.push(("redirect_uri", redirect_uri.to_string()));
        }
        let resp = if use_basic {
            let cid = pairs.iter().find(|(k, _)| *k == "client_id").map(|(_, v)| v.clone()).unwrap_or_default();
            http_form_with_auth(&token_url, &pairs, Some((&cid, &client_secret)))?
        } else {
            http_form(&token_url, &pairs)?
        };
        let body = &resp.body;
        let new_token = s(body, "access_token");
        if new_token.is_empty() {
            let code = s(body, "error");
            let detail = error_from_oauth_body(body);
            let expired = matches!(code.as_str(), "bad_refresh_token" | "invalid_grant" | "expired_token" | "unauthorized_client" | "invalid_client");
            let label = config["label"].as_str().unwrap_or("Integration").to_string();
            let msg = if code == "bad_refresh_token" || code == "invalid_grant" || code == "expired_token" {
                format!("{label} sign-in expired or was revoked. Sign in again in Preferences ▸ Integrations.")
            } else {
                format!("Could not renew {label} token: {detail}")
            };
            if expired {
                config["connected"] = json!(false);
                config["lastError"] = json!(msg);
                let st = self.store.lock().unwrap();
                let _ = st.save_provider_config(&config);
            }
            self.logger.warn("integrations", &format!("Token renewal failed for {label}"), Some(&detail));
            return Err(msg);
        }
        let hint = make_hint(&new_token);
        self.vault.set(&Self::cred_id(id), &new_token, &hint)?;
        if let Some(rotated) = body.get("refresh_token").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
            self.vault.set(&Self::refresh_cred_id(id), rotated, "refresh-token")?;
        }
        let expires_in = body["expires_in"].as_i64().unwrap_or(0);
        config["authMode"] = json!("oauth");
        config["tokenHint"] = json!(hint);
        config["lastRefreshedAt"] = json!(now);
        config["tokenRefreshable"] = json!(self.vault.has(&Self::refresh_cred_id(id)));
        if expires_in > 0 {
            config["tokenExpiresAt"] = json!(now + expires_in * 1000);
        }
        if let Some(rte) = body["refresh_token_expires_in"].as_i64().filter(|v| *v > 0) {
            config["refreshTokenExpiresAt"] = json!(now + rte * 1000);
        }
        if let Some(scope) = body.get("scope").and_then(|v| v.as_str()).filter(|v| !v.trim().is_empty()) {
            if let Some(extra) = config["extra"].as_object_mut() {
                extra.insert("oauthScopes".into(), json!(scope));
            }
        }
        config["connected"] = json!(true);
        if let Some(obj) = config.as_object_mut() { obj.remove("lastError"); }
        {
            let st = self.store.lock().unwrap();
            st.save_provider_config(&config)?;
        }
        let label = config["label"].as_str().unwrap_or("Integration");
        self.logger.info("integrations", &format!("Renewed OAuth token for {label} automatically"));
        Ok(Some(new_token))
    }

    fn ensure_ctx_token(&self, id: &str, force: bool) -> Result<Ctx, String> {
        let Some(mut config) = self.load_config(id)? else {
            return Err("Integration not found. Configure it in Preferences ▸ Integrations.".into());
        };
        let mut token = match self.vault.get(&Self::cred_id(id)).ok().flatten() {
            Some(t) => t,
            None => return Err("No token is stored for this integration. Reconnect it in Preferences ▸ Integrations.".into()),
        };
        let mode = config["authMode"].as_str().unwrap_or("");
        let expires_at = config["tokenExpiresAt"].as_i64().unwrap_or(0);
        let now = now_ms();
        let due = force || (mode == "oauth" && expires_at > 0 && expires_at <= now + REFRESH_EARLY_MS);
        if due {
            match self.refresh_token_now(id, force) {
                Ok(Some(fresh)) => {
                    token = fresh;
                    if let Some(c) = self.load_config(id)? { config = c; }
                }
                Ok(None) => {}
                Err(err) => {
                    // Keep using a still-valid token if a proactive renewal failed transiently.
                    if !force && (expires_at == 0 || expires_at > now) {
                        self.logger.warn("integrations", "Proactive token renewal failed; using current unexpired token", Some(&err));
                    } else {
                        return Err(err);
                    }
                }
            }
        }
        let kind = s(&config, "kind");
        let base = trim_slash(config["baseUrl"].as_str().unwrap_or(""));
        Ok(Ctx { config, token, base_url: base, kind, id: id.to_string() })
    }

    fn test_connection(&self, id: &str) -> Value {
        let config = { self.store.lock().unwrap().get_provider_config(id).ok().flatten() };
        let Some(config) = config else {
            return json!({ "ok": false, "message": "Integration not configured" });
        };
        let label = config["label"].as_str().unwrap_or("Integration").to_string();
        let result: Result<(Option<String>, Value), String> = (|| {
            let ctx = self.ensure_ctx_token(id, false)?;
            match self.adapter_test(&ctx) {
                Err(err) if is_auth_error(&err) => {
                    if self.refresh_token_now(id, true).ok().flatten().is_some() {
                        let ctx2 = self.ensure_ctx_token(id, false)?;
                        self.adapter_test(&ctx2)
                    } else {
                        Err(err)
                    }
                }
                other => other,
            }
        })();
        match result {
            Ok((user, extra)) => {
                let mut updated = self.load_config(id).ok().flatten().unwrap_or_else(|| config.clone());
                updated["connected"] = json!(true);
                updated["lastCheckedAt"] = json!(now_ms());
                if let Some(o) = updated.as_object_mut() { o.remove("lastError"); }
                let mut extra_merged = updated["extra"].clone();
                if !extra_merged.is_object() { extra_merged = json!({}); }
                if let Some(eo) = extra.as_object() {
                    for (k, v) in eo { extra_merged[k] = v.clone(); }
                }
                updated["extra"] = extra_merged;
                let current_username = updated["username"].as_str().unwrap_or("").trim().to_string();
                if user.is_some() && ctx_kind_is_not_trello(&updated) && current_username.is_empty() {
                    updated["username"] = json!(user.clone().unwrap_or_default());
                }
                let display_name = updated["extra"]["displayName"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
                    .or_else(|| updated["extra"]["login"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()))
                    .or_else(|| user.clone().filter(|s| !s.trim().is_empty()));
                if updated["authorName"].as_str().map(|s| s.trim().is_empty()).unwrap_or(true) {
                    if let Some(name) = display_name { updated["authorName"] = json!(name); }
                }
                if updated["authorEmail"].as_str().map(|s| s.trim().is_empty()).unwrap_or(true) {
                    if let Some(email) = updated["extra"]["email"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()) {
                        updated["authorEmail"] = json!(email);
                    }
                }
                {
                    let st = self.store.lock().unwrap();
                    let _ = st.save_provider_config(&updated);
                }
                self.logger.info("integrations", &format!("Integration {label} connected{}", user.as_deref().map(|u| format!(" as {u}")).unwrap_or_default()));
                json!({ "ok": true, "user": user, "message": format!("Connected to {label}{}", user.map(|u| format!(" as {u}")).unwrap_or_default()) })
            }
            Err(message) => {
                let mut updated = self.load_config(id).ok().flatten().unwrap_or_else(|| config.clone());
                updated["connected"] = json!(false);
                updated["lastCheckedAt"] = json!(now_ms());
                updated["lastError"] = json!(message);
                {
                    let st = self.store.lock().unwrap();
                    let _ = st.save_provider_config(&updated);
                }
                self.logger.warn("integrations", &format!("Integration {label} connection failed"), Some(&message));
                json!({ "ok": false, "message": message })
            }
        }
    }

    fn adapter_test(&self, ctx: &Ctx) -> Result<(Option<String>, Value), String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let user = http_json("GET", &format!("{}/user", ctx.base_url), &h, None, "GitHub")?;
                let login = if !s(&user, "login").is_empty() { s(&user, "login") } else { s(&user, "name") };
                let display = if !s(&user, "name").is_empty() { s(&user, "name") } else { login.clone() };
                let mut email = s(&user, "email");
                if email.trim().is_empty() {
                    let uid = user["id"].map_id();
                    if !uid.is_empty() && !login.is_empty() {
                        email = format!("{uid}+{login}@users.noreply.github.com");
                    }
                }
                Ok((Some(login.clone()), json!({
                    "userId": user["id"].map_id(), "login": login, "displayName": display,
                    "email": email, "avatarUrl": s(&user, "avatar_url")
                })))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let user = http_json("GET", &format!("{}/user", ctx.base_url), &h, None, "GitLab")?;
                let login = if !s(&user, "username").is_empty() { s(&user, "username") } else { s(&user, "name") };
                let display = if !s(&user, "name").is_empty() { s(&user, "name") } else { login.clone() };
                let mut email = s(&user, "email");
                if email.trim().is_empty() { email = s(&user, "public_email"); }
                if email.trim().is_empty() { email = s(&user, "commit_email"); }
                if email.trim().is_empty() { email = s(&user, "notification_email"); }
                Ok((Some(login.clone()), json!({
                    "userId": user["id"].map_id(), "login": login, "displayName": display,
                    "email": email, "avatarUrl": s(&user, "avatar_url")
                })))
            }
            "jira" | "jira-datacenter" => {
                let h = jira_headers(ctx);
                let me = http_json("GET", &format!("{}/rest/api/2/myself", ctx.base_url), &h, None, "Jira")?;
                let login = if !s(&me, "displayName").is_empty() { s(&me, "displayName") } else if !s(&me, "emailAddress").is_empty() { s(&me, "emailAddress") } else { s(&me, "name") };
                Ok((Some(login.clone()), json!({
                    "displayName": s(&me, "displayName"), "login": login, "email": s(&me, "emailAddress"),
                    "accountId": if !s(&me, "accountId").is_empty() { s(&me, "accountId") } else if !s(&me, "key").is_empty() { s(&me, "key") } else { s(&me, "name") }
                })))
            }
            "trello" => {
                let url = trello_url(ctx, "/members/me", &[("fields", "fullName,username")])?;
                let me = http_json("GET", &url, &[("Accept".into(), "application/json".into())], None, "Trello")?;
                let login = if !s(&me, "username").is_empty() { s(&me, "username") } else { s(&me, "fullName") };
                Ok((Some(login), json!({ "displayName": s(&me, "fullName"), "memberId": s(&me, "id") })))
            }
            "bitbucket" => {
                let h = bb_headers(ctx);
                match http_json("GET", &format!("{}/user", ctx.base_url), &h, None, "Bitbucket") {
                    Ok(me) => Ok((Some(if !s(&me, "display_name").is_empty() { s(&me, "display_name") } else if !s(&me, "username").is_empty() { s(&me, "username") } else { "Bitbucket user".into() }), json!({ "uuid": s(&me, "uuid"), "accountId": s(&me, "account_id"), "avatarUrl": s(&me["links"]["avatar"], "href") }))),
                    Err(_) => {
                        let ws = http_json("GET", &format!("{}/workspaces?pagelen=1", ctx.base_url), &h, None, "Bitbucket")?;
                        let who = if !ctx.username().is_empty() { ctx.username() } else { "workspace-token".into() };
                        Ok((Some(who), json!({ "workspaces": arr(&ws["values"]).len() })))
                    }
                }
            }
            "bitbucket-datacenter" => {
                let h = bb_headers(ctx);
                let api = bbdc_api(ctx);
                let me = http_json("GET", &format!("{api}/users?limit=1"), &h, None, "Bitbucket Data Center")?;
                let first = arr(&me["values"]).into_iter().next().unwrap_or_else(|| json!({}));
                let who = if !s(&first, "displayName").is_empty() { s(&first, "displayName") } else if !ctx.username().is_empty() { ctx.username() } else { "Bitbucket user".into() };
                Ok((Some(who), json!({ "name": s(&first, "name"), "userId": s(&first, "id") })))
            }
            "azure-devops" | "azure-devops-server" => {
                let h = azure_headers(ctx);
                let me = http_json("GET", &format!("{}/_apis/connectionData?api-version=7.0", trim_slash(&ctx.base_url)), &h, None, "Azure DevOps")?;
                let user = s(&me["authenticatedUser"], "providerDisplayName");
                Ok((Some(if user.is_empty() { "Azure DevOps user".into() } else { user }), json!({ "userId": s(&me["authenticatedUser"], "id"), "id": s(&me["authenticatedUser"], "id") })))
            }
            other => Err(format!("Unsupported provider kind: {other}")),
        }
    }

    // ---------- Unified browser OAuth (Device Flow + loopback PKCE) & automatic token renewal ----------

    fn oauth_missing_client_error(kind: &str, label: &str) -> String {
        let env_key = match kind {
            "github" => "ATLAS_GITHUB_CLIENT_ID",
            "github-enterprise" => "ATLAS_GITHUB_ENTERPRISE_CLIENT_ID",
            "gitlab" => "ATLAS_GITLAB_CLIENT_ID",
            "gitlab-self-managed" => "ATLAS_GITLAB_SELF_MANAGED_CLIENT_ID",
            "bitbucket" => "ATLAS_BITBUCKET_CLIENT_ID",
            "jira" => "ATLAS_JIRA_CLIENT_ID",
            _ => "ATLAS_OAUTH_CLIENT_ID",
        };
        if kind == "bitbucket" || kind == "jira" {
            return format!("{label} browser sign-in needs a confidential OAuth app with a client secret, which atlasgit never embeds in public builds. Use token sign-in in Preferences ▸ Integrations, or supply your own OAuth app at runtime.");
        }
        if kind == "github-enterprise" || kind == "gitlab-self-managed" {
            return format!("Enter the public OAuth App Client ID registered on your {label} server in the sign-in dialog. It is a public identifier, not a secret. You can also use token sign-in.");
        }
        format!("One-click {label} sign-in is not configured in this build: no public OAuth App Client ID is set for {kind}. Maintainers can add one to src-tauri/oauth-apps.json (or set {env_key} at runtime) — never a client secret. Token sign-in remains available.")
    }

    fn start_device_login(&self, args: &Value) -> Result<Value, String> {
        let active_profile = { let st = self.store.lock().unwrap(); st.get_active_profile_id().unwrap_or_default() };
        // Reconnect only when an explicit id is supplied; otherwise every sign-in creates a
        // new independent account so several accounts of the same provider can coexist.
        let existing = if let Some(id) = args["id"].as_str().filter(|s| !s.is_empty()) {
            self.load_config(id)?
        } else {
            None
        };
        let requested_kind = args["kind"].as_str().unwrap_or("").trim().to_string();
        let kind = if !requested_kind.is_empty() {
            requested_kind
        } else if let Some(k) = existing.as_ref().and_then(|e| e["kind"].as_str()) {
            k.to_string()
        } else {
            "github".to_string()
        };
        if !browser_sign_in_supported(&kind) {
            return Err(format!("Browser sign-in is available for GitHub, GitHub Enterprise, GitLab, Bitbucket Cloud and Jira Cloud. Use token sign-in for {}.", provider_meta(&kind).map(|m| m.label).unwrap_or(kind.as_str())));
        }
        let meta = provider_meta(&kind).ok_or_else(|| format!("Unknown integration kind: {kind}"))?;
        let id = existing.as_ref().and_then(|e| e["id"].as_str()).map(|s| s.to_string())
            .unwrap_or_else(|| format!("{}-{}", kind, &new_id("")[..8]));
        let label = args["label"].as_str().map(|s| s.trim()).filter(|s| !s.is_empty()).map(|s| s.to_string())
            .or_else(|| existing.as_ref().and_then(|e| e["label"].as_str()).map(|s| s.to_string()))
            .unwrap_or_else(|| meta.label.to_string());
        let base_raw = args["baseUrl"].as_str().map(|s| s.trim()).filter(|s| !s.is_empty()).map(|s| s.to_string())
            .or_else(|| existing.as_ref().and_then(|e| e["baseUrl"].as_str()).filter(|s| !s.trim().is_empty()).map(|s| s.to_string()))
            .unwrap_or_else(|| meta.base_url.to_string());
        let base_url = trim_slash(&base_raw);
        if !is_http_url(&base_url) {
            return Err("Enter a valid http(s) API base URL.".into());
        }
        let login_arg = args["loginBaseUrl"].as_str().unwrap_or("").trim().to_string();
        if !login_arg.is_empty() && !is_http_url(&login_arg) {
            return Err("Enter a valid http(s) web/login URL.".into());
        }
        let login_base = if !login_arg.is_empty() {
            trim_slash(&login_arg)
        } else {
            oauth_login_base(&kind, &base_url, existing.as_ref().and_then(|e| e["extra"]["oauthLoginBase"].as_str()).unwrap_or(""))
        };
        let client_id = oauth_client_id(&kind, args["clientId"].as_str().unwrap_or(""), existing.as_ref());
        if client_id.is_empty() {
            return Err(Self::oauth_missing_client_error(&kind, meta.label));
        }
        let stored_secret = self.vault.get(&Self::client_secret_cred_id(&id)).ok().flatten().filter(|s| !s.trim().is_empty());
        // Never fall back to a compiled-in secret: public clients use PKCE / Device Flow, and
        // confidential providers use tokens or an explicit user-supplied OAuth app.
        let client_secret = args["clientSecret"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
            .or(stored_secret);
        let scopes = args["scopes"].as_str().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
            .or_else(|| existing.as_ref().and_then(|e| e["extra"]["oauthScopes"].as_str()).map(|s| s.to_string()))
            .unwrap_or_else(|| oauth_default_scopes(&kind).to_string());
        let profile_id = existing.as_ref().and_then(|e| e["profileId"].as_str()).map(|s| s.to_string()).unwrap_or(active_profile);
        let now = now_ms();
        let flow_id = new_id("");
        if kind == "github" || kind == "github-enterprise" {
            let resp = http_form(&format!("{login_base}/login/device/code"), &[
                ("client_id", client_id.clone()),
                ("scope", scopes.clone()),
            ])?;
            let device_code = s(&resp.body, "device_code");
            let user_code = s(&resp.body, "user_code");
            let verification_uri = first_nonempty(&[s(&resp.body, "verification_uri"), s(&resp.body, "verification_url")]);
            if device_code.is_empty() || user_code.is_empty() || verification_uri.is_empty() {
                let detail = error_from_oauth_body(&resp.body);
                return Err(format!("Could not start {} sign-in ({}): {detail}", meta.label, resp.status));
            }
            let expires_in = resp.body["expires_in"].as_i64().unwrap_or(900).max(60);
            let interval = resp.body["interval"].as_u64().unwrap_or(5).max(1);
            let pending = PendingOAuth {
                id: id.clone(),
                profile_id,
                kind: kind.clone(),
                label: label.clone(),
                base_url,
                login_base: login_base.clone(),
                client_id,
                client_secret,
                scopes,
                flow: PendingFlow::Device {
                    device_code,
                    interval,
                    token_url: format!("{login_base}/login/oauth/access_token"),
                },
                expires_at: now + expires_in * 1000,
            };
            {
                let mut map = self.pending_oauth.lock().unwrap();
                map.retain(|_, p| p.id != id);
                map.insert(flow_id.clone(), pending);
            }
            self.logger.info("integrations", &format!("Started {} device sign-in (awaiting browser authorization)", meta.label));
            return Ok(json!({
                "flowId": flow_id,
                "providerId": id,
                "mode": "device",
                "userCode": user_code,
                "verificationUri": verification_uri,
                "expiresIn": expires_in,
                "expiresAt": now + expires_in * 1000,
                "interval": interval,
                "loginBase": login_base
            }));
        }
        // Loopback authorization-code flow (PKCE where supported) for GitLab, Bitbucket Cloud, Jira Cloud.
        // Prefer a stable loopback port so provider OAuth apps can register one exact redirect URI
        // (http://127.0.0.1:53682/callback); fall back to an ephemeral port when it is busy.
        let listener = TcpListener::bind(("127.0.0.1", 53682u16))
            .or_else(|_| TcpListener::bind("127.0.0.1:0"))
            .map_err(|e| format!("Could not start local OAuth callback listener: {e}"))?;
        listener.set_nonblocking(true).map_err(|e| format!("Could not configure OAuth callback listener: {e}"))?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let redirect_uri = format!("http://127.0.0.1:{port}/callback");
        let spec = loopback_spec(&kind, &base_url, &login_base, &scopes, &redirect_uri)?;
        let state = random_url_token(24);
        let verifier = random_url_token(48);
        let challenge = pkce_challenge(&verifier);
        let mut pairs: Vec<(&str, String)> = vec![
            ("response_type", "code".into()),
            ("client_id", client_id.clone()),
            ("redirect_uri", redirect_uri.clone()),
            ("scope", spec.scopes.clone()),
            ("state", state.clone()),
        ];
        if spec.use_pkce {
            pairs.push(("code_challenge", challenge));
            pairs.push(("code_challenge_method", "S256".into()));
        }
        for (k, v) in &spec.extra_authorize_params {
            pairs.push((k.as_str(), v.clone()));
        }
        let qs = pairs.iter().map(|(k, v)| format!("{}={}", enc(k), enc(v))).collect::<Vec<_>>().join("&");
        let sep = if spec.authorize_url.contains('?') { '&' } else { '?' };
        let authorize_url = format!("{}{}{}", spec.authorize_url, sep, qs);
        let expires_in = 600i64;
        let pending = PendingOAuth {
            id: id.clone(),
            profile_id,
            kind: kind.clone(),
            label: label.clone(),
            base_url,
            login_base: spec.login_base.clone(),
            client_id,
            client_secret,
            scopes: spec.scopes.clone(),
            flow: PendingFlow::Loopback {
                listener: Arc::new(listener),
                state,
                code_verifier: if spec.use_pkce { verifier } else { String::new() },
                redirect_uri: redirect_uri.clone(),
                authorize_url: authorize_url.clone(),
                token_url: spec.token_url.clone(),
                extra_token_params: spec.extra_token_params.clone(),
                post_token: spec.post_token.clone(),
            },
            expires_at: now + expires_in * 1000,
        };
        {
            let mut map = self.pending_oauth.lock().unwrap();
            map.retain(|_, p| p.id != id);
            map.insert(flow_id.clone(), pending);
        }
        self.logger.info("integrations", &format!("Started {} browser sign-in (loopback callback on 127.0.0.1:{port})", meta.label));
        Ok(json!({
            "flowId": flow_id,
            "providerId": id,
            "mode": "redirect",
            "userCode": "",
            "verificationUri": authorize_url,
            "authorizeUrl": authorize_url,
            "redirectUri": redirect_uri,
            "expiresIn": expires_in,
            "expiresAt": now + expires_in * 1000,
            "interval": 1,
            "loginBase": spec.login_base
        }))
    }

    fn finish_oauth_login(&self, pending: &PendingOAuth, body: &Value) -> Result<Value, String> {
        let token = s(body, "access_token");
        if token.is_empty() {
            return Err(error_from_oauth_body(body));
        }
        let now = now_ms();
        let hint = make_hint(&token);
        self.vault.set(&Self::cred_id(&pending.id), &token, &hint)?;
        let refresh = s(body, "refresh_token");
        if !refresh.is_empty() {
            self.vault.set(&Self::refresh_cred_id(&pending.id), &refresh, "refresh-token")?;
        } else {
            self.vault.delete(&Self::refresh_cred_id(&pending.id));
        }
        if let Some(secret) = pending.client_secret.as_ref().filter(|s| !s.is_empty()) {
            self.vault.set(&Self::client_secret_cred_id(&pending.id), secret, "client-secret")?;
        }
        let (token_url_meta, authorize_url_meta, redirect_uri_meta, post_token) = match &pending.flow {
            PendingFlow::Device { token_url, .. } => (token_url.clone(), String::new(), String::new(), String::new()),
            PendingFlow::Loopback { token_url, authorize_url, redirect_uri, post_token, .. } => (token_url.clone(), authorize_url.clone(), redirect_uri.clone(), post_token.clone()),
        };
        let mut base_url = pending.base_url.clone();
        let mut extra_after = Map::new();
        if post_token == "jira-cloud" {
            let headers = vec![
                ("Authorization".to_string(), format!("Bearer {token}")),
                ("Accept".to_string(), "application/json".to_string()),
                ("User-Agent".to_string(), "atlasgit".to_string()),
            ];
            match http_json("GET", "https://api.atlassian.com/oauth/token/accessible-resources", &headers, None, "Jira OAuth") {
                Ok(resources) => {
                    let first = arr(&resources).into_iter().next().unwrap_or(Value::Null);
                    let cloud_id = s(&first, "id");
                    if cloud_id.is_empty() {
                        return Err("Signed in to Atlassian, but no Jira Cloud site was accessible for this account.".into());
                    }
                    base_url = format!("https://api.atlassian.com/ex/jira/{cloud_id}");
                    extra_after.insert("cloudId".into(), json!(cloud_id));
                    extra_after.insert("cloudUrl".into(), json!(s(&first, "url")));
                }
                Err(err) => return Err(format!("Signed in to Atlassian, but could not discover your Jira Cloud site: {err}")),
            }
        }
        let mut config = self.load_config(&pending.id)?.filter(|c| c.is_object()).unwrap_or_else(|| json!({}));
        let is_new = config["id"].as_str().map(|s| s.is_empty()).unwrap_or(true);
        config["id"] = json!(pending.id);
        config["kind"] = json!(pending.kind);
        config["label"] = json!(pending.label);
        config["baseUrl"] = json!(base_url);
        config["profileId"] = json!(pending.profile_id);
        if !config["extra"].is_object() { config["extra"] = json!({}); }
        if let Some(extra) = config["extra"].as_object_mut() {
            extra.insert("oauthClientId".into(), json!(pending.client_id));
            extra.insert("oauthScopes".into(), json!(pending.scopes));
            extra.insert("oauthLoginBase".into(), json!(pending.login_base));
            if !token_url_meta.is_empty() { extra.insert("oauthTokenUrl".into(), json!(token_url_meta)); }
            if !authorize_url_meta.is_empty() { extra.insert("oauthAuthorizeUrl".into(), json!(authorize_url_meta)); }
            if !redirect_uri_meta.is_empty() { extra.insert("oauthRedirectUri".into(), json!(redirect_uri_meta)); }
            if !post_token.is_empty() { extra.insert("oauthPostToken".into(), json!(post_token)); }
            for (k, v) in extra_after { extra.insert(k, v); }
        }
        config["authMode"] = json!("oauth");
        config["tokenHint"] = json!(hint);
        config["hasToken"] = json!(true);
        config["connected"] = json!(false);
        config["tokenRefreshable"] = json!(!refresh.is_empty());
        config["lastRefreshedAt"] = json!(now);
        if let Some(obj) = config.as_object_mut() { obj.remove("lastError"); }
        let expires_in = body["expires_in"].as_i64().unwrap_or(0);
        if expires_in > 0 { config["tokenExpiresAt"] = json!(now + expires_in * 1000); } else if let Some(o) = config.as_object_mut() { o.remove("tokenExpiresAt"); }
        if let Some(rte) = body["refresh_token_expires_in"].as_i64().filter(|v| *v > 0) { config["refreshTokenExpiresAt"] = json!(now + rte * 1000); }
        if let Some(scope) = body.get("scope").and_then(|v| v.as_str()).filter(|s| !s.trim().is_empty()) {
            if let Some(extra) = config["extra"].as_object_mut() { extra.insert("oauthScopes".into(), json!(scope)); }
        }
        // Default account handling for newly created OAuth accounts.
        let kind = pending.kind.clone();
        let profile = pending.profile_id.clone();
        let id = pending.id.clone();
        {
            let st = self.store.lock().unwrap();
            let siblings: Vec<Value> = st.list_provider_configs()?.into_iter().filter(|c| {
                c["id"].as_str() != Some(id.as_str())
                    && c["kind"].as_str() == Some(kind.as_str())
                    && c["profileId"].as_str().map(|p| p == profile).unwrap_or(true)
            }).collect();
            if is_new {
                let has_default = siblings.iter().any(|c| c["isDefault"].as_bool() == Some(true));
                config["isDefault"] = json!(!has_default);
            } else if config["isDefault"].is_null() {
                config["isDefault"] = json!(!siblings.iter().any(|c| c["isDefault"].as_bool() == Some(true)));
            }
            st.save_provider_config(&config)?;
        }
        let meta_label = provider_meta(&pending.kind).map(|m| m.label.to_string()).unwrap_or_else(|| pending.label.clone());
        self.logger.info("integrations", &format!("Browser sign-in completed for {}", pending.label));
        let test = self.test_connection(&pending.id);
        // Give new OAuth accounts a recognisable label when the caller did not choose one.
        if pending.label == meta_label {
            if let Some(user) = test.get("user").and_then(|u| u.as_str()).filter(|u| !u.trim().is_empty()) {
                if let Ok(Some(mut cfg)) = self.load_config(&pending.id) {
                    cfg["label"] = json!(format!("{} ({})", meta_label, user));
                    let _ = self.store.lock().unwrap().save_provider_config(&cfg);
                }
            }
        }
        let final_config = self.load_config(&pending.id)?.map(|c| self.decorate(&c)).unwrap_or_else(|| self.decorate(&config));
        Ok(json!({
            "status": "complete",
            "config": final_config,
            "ok": test["ok"],
            "user": test.get("user").cloned().unwrap_or(Value::Null),
            "message": test["message"],
            "tokenExpiresAt": final_config.get("tokenExpiresAt").cloned().unwrap_or(Value::Null),
            "tokenRefreshable": final_config.get("tokenRefreshable").cloned().unwrap_or(json!(false))
        }))
    }

    fn poll_device_login(&self, args: &Value) -> Result<Value, String> {
        let flow_id = args["flowId"].as_str().unwrap_or("").trim().to_string();
        if flow_id.is_empty() { return Err("Missing sign-in flow id.".into()); }
        let pending = {
            let map = self.pending_oauth.lock().unwrap();
            map.get(&flow_id).cloned()
        };
        let Some(pending) = pending else {
            return Err("This sign-in session is no longer active. Start sign-in again.".into());
        };
        let meta_label = provider_meta(&pending.kind).map(|m| m.label.to_string()).unwrap_or_else(|| pending.kind.clone());
        if now_ms() > pending.expires_at {
            self.pending_oauth.lock().unwrap().remove(&flow_id);
            return Ok(json!({ "status": "expired", "message": format!("The {} sign-in code expired. Start sign-in again to get a new code.", meta_label) }));
        }
        match pending.flow.clone() {
            PendingFlow::Device { device_code, interval, token_url } => {
                let resp = http_form(&token_url, &[
                    ("client_id", pending.client_id.clone()),
                    ("device_code", device_code),
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code".to_string()),
                ])?;
                let body = &resp.body;
                let token = s(body, "access_token");
                if token.is_empty() {
                    let code = s(body, "error");
                    return match code.as_str() {
                        "authorization_pending" => Ok(json!({ "status": "pending", "interval": interval })),
                        "slow_down" => {
                            let next = interval + 5;
                            let mut map = self.pending_oauth.lock().unwrap();
                            if let Some(p) = map.get_mut(&flow_id) {
                                if let PendingFlow::Device { interval: cur, .. } = &mut p.flow { *cur = next; }
                            }
                            Ok(json!({ "status": "pending", "interval": next }))
                        }
                        "expired_token" => {
                            self.pending_oauth.lock().unwrap().remove(&flow_id);
                            Ok(json!({ "status": "expired", "message": format!("The {} code expired. Start sign-in again to get a new code.", meta_label) }))
                        }
                        "access_denied" => {
                            self.pending_oauth.lock().unwrap().remove(&flow_id);
                            Err(format!("{} sign-in was denied in the browser.", meta_label))
                        }
                        _ => {
                            let detail = error_from_oauth_body(body);
                            self.pending_oauth.lock().unwrap().remove(&flow_id);
                            Err(format!("{} sign-in failed{}{}", meta_label, if resp.status >= 400 { format!(" ({})", resp.status) } else { String::new() }, if detail.is_empty() { String::new() } else { format!(": {detail}") }))
                        }
                    };
                }
                self.pending_oauth.lock().unwrap().remove(&flow_id);
                self.finish_oauth_login(&pending, body)
            }
            PendingFlow::Loopback { listener, state, code_verifier, redirect_uri, token_url, extra_token_params, .. } => {
                let mut callback: Option<HashMap<String, String>> = None;
                for _ in 0..8 {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let _ = stream.set_nonblocking(false);
                            let _ = stream.set_read_timeout(Some(Duration::from_millis(1500)));
                            let _ = stream.set_write_timeout(Some(Duration::from_millis(1500)));
                            let mut buf = [0u8; 8192];
                            let n = stream.read(&mut buf).unwrap_or(0);
                            let req = String::from_utf8_lossy(&buf[..n]).to_string();
                            let first = req.lines().next().unwrap_or("");
                            let target = first.split_whitespace().nth(1).unwrap_or("/");
                            let (path, query) = target.split_once('?').unwrap_or((target, ""));
                            if path.starts_with("/callback") {
                                let params = query_params(query);
                                let (status, body_html) = if params.contains_key("error") {
                                    ("200 OK", "<!doctype html><meta charset=\"utf-8\"><title>atlasgit</title><body style=\"font-family:system-ui;padding:32px\"><h2>Sign-in was cancelled</h2><p>You can close this window and return to atlasgit.</p>")
                                } else if params.contains_key("code") {
                                    ("200 OK", "<!doctype html><meta charset=\"utf-8\"><title>atlasgit</title><body style=\"font-family:system-ui;padding:32px\"><h2>Signed in to atlasgit</h2><p>You can close this window and return to atlasgit.</p>")
                                } else {
                                    ("400 Bad Request", "<!doctype html><meta charset=\"utf-8\"><title>atlasgit</title><body style=\"font-family:system-ui;padding:32px\"><h2>Missing authorization code</h2><p>Return to atlasgit and start sign-in again.</p>")
                                };
                                let resp = format!(
                                    "HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body_html}",
                                    body_html.as_bytes().len()
                                );
                                let _ = stream.write_all(resp.as_bytes());
                                let _ = stream.flush();
                                callback = Some(params);
                                break;
                            }
                            let not_found = "Not found";
                            let resp = format!(
                                "HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{not_found}",
                                not_found.len()
                            );
                            let _ = stream.write_all(resp.as_bytes());
                            let _ = stream.flush();
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
                        Err(_) => break,
                    }
                }
                let Some(params) = callback else {
                    return Ok(json!({ "status": "pending", "interval": 1 }));
                };
                if let Some(err) = params.get("error") {
                    self.pending_oauth.lock().unwrap().remove(&flow_id);
                    let desc = params.get("error_description").cloned().unwrap_or_else(|| err.clone());
                    return Err(format!("{} sign-in was cancelled or denied: {desc}", meta_label));
                }
                if params.get("state").map(|s| s.as_str()) != Some(state.as_str()) {
                    self.pending_oauth.lock().unwrap().remove(&flow_id);
                    return Err(format!("{} sign-in failed: OAuth state mismatch. Start sign-in again.", meta_label));
                }
                let code = params.get("code").cloned().filter(|s| !s.trim().is_empty());
                let Some(code) = code else {
                    self.pending_oauth.lock().unwrap().remove(&flow_id);
                    return Err(format!("{} sign-in failed: no authorization code was returned.", meta_label));
                };
                let mut pairs: Vec<(&str, String)> = vec![
                    ("client_id", pending.client_id.clone()),
                    ("grant_type", "authorization_code".to_string()),
                    ("code", code),
                    ("redirect_uri", redirect_uri.clone()),
                ];
                if !code_verifier.is_empty() {
                    pairs.push(("code_verifier", code_verifier.clone()));
                }
                let use_basic = pending.kind == "bitbucket" && pending.client_secret.as_ref().map(|s| !s.is_empty()).unwrap_or(false);
                if let Some(secret) = pending.client_secret.as_ref().filter(|s| !s.is_empty()) {
                    if !use_basic { pairs.push(("client_secret", secret.clone())); }
                }
                for (k, v) in &extra_token_params {
                    pairs.push((k.as_str(), v.clone()));
                }
                let resp = if use_basic {
                    let secret = pending.client_secret.as_deref().unwrap_or("");
                    http_form_with_auth(&token_url, &pairs, Some((pending.client_id.as_str(), secret)))?
                } else {
                    http_form(&token_url, &pairs)?
                };
                self.pending_oauth.lock().unwrap().remove(&flow_id);
                let body = &resp.body;
                if s(body, "access_token").is_empty() {
                    let detail = error_from_oauth_body(body);
                    return Err(format!("{} sign-in failed{}{}", meta_label, if resp.status >= 400 { format!(" ({})", resp.status) } else { String::new() }, if detail.is_empty() { String::new() } else { format!(": {detail}") }));
                }
                self.finish_oauth_login(&pending, body)
            }
        }
    }

    fn is_git_provider_kind(kind: &str) -> bool {
        matches!(kind, "github" | "github-enterprise" | "gitlab" | "gitlab-self-managed" | "bitbucket" | "bitbucket-datacenter" | "azure-devops" | "azure-devops-server")
    }

    fn config_matches_git_host(&self, config: &Value, host: &str) -> bool {
        let kind = s(config, "kind");
        if !Self::is_git_provider_kind(&kind) { return false; }
        let base = config["baseUrl"].as_str().unwrap_or("");
        let extra_login = config["extra"]["oauthLoginBase"].as_str().unwrap_or("");
        let base_host = host_from_url(base);
        let login_host = host_from_url(extra_login);
        match kind.as_str() {
            "github" => host == "github.com" || host == "www.github.com" || base_host.as_deref() == Some(host),
            "github-enterprise" => base_host.as_deref() == Some(host) || login_host.as_deref() == Some(host),
            "gitlab" => host == "gitlab.com" || host == "www.gitlab.com" || base_host.as_deref() == Some(host),
            "gitlab-self-managed" => base_host.as_deref() == Some(host) || login_host.as_deref() == Some(host),
            "bitbucket" => host == "bitbucket.org" || host == "www.bitbucket.org" || base_host.as_deref() == Some(host),
            "bitbucket-datacenter" => base_host.as_deref() == Some(host) || login_host.as_deref() == Some(host),
            "azure-devops" => host == "dev.azure.com" || base_host.as_deref() == Some(host),
            "azure-devops-server" => base_host.as_deref() == Some(host),
            _ => false,
        }
    }

    fn git_username_for_config(config: &Value) -> String {
        let kind = s(config, "kind");
        let configured = config["username"].as_str().unwrap_or("").trim().to_string();
        let oauth = config["authMode"].as_str() == Some("oauth");
        match kind.as_str() {
            "github" | "github-enterprise" => "x-access-token".to_string(),
            "gitlab" | "gitlab-self-managed" => if oauth || configured.is_empty() { "oauth2".to_string() } else { configured },
            "bitbucket" => if oauth || configured.is_empty() { "x-token-auth".to_string() } else { configured },
            "bitbucket-datacenter" => if configured.is_empty() { "x-token-auth".to_string() } else { configured },
            "azure-devops" | "azure-devops-server" => if configured.is_empty() { "x-access-token".to_string() } else { configured },
            _ => if configured.is_empty() { "x-access-token".to_string() } else { configured },
        }
    }

    /// Chooses which stored provider account should authenticate a Git URL. Explicit per-repository
    /// binding wins; otherwise an account whose login matches the repository owner is preferred,
    /// then the default account for the provider, and finally the only available account.
    fn resolve_git_config(&self, url: &str, repo_path: Option<&str>) -> Option<Value> {
        let host = host_from_url(url)?;
        let active = { let st = self.store.lock().unwrap(); st.get_active_profile_id().unwrap_or_default() };
        let configs: Vec<Value> = { let st = self.store.lock().unwrap(); st.list_provider_configs().ok()? }
            .into_iter()
            .filter(|c| c["profileId"].as_str().map(|p| p == active).unwrap_or(true))
            .filter(|c| Self::is_git_provider_kind(c["kind"].as_str().unwrap_or("")))
            .collect();
        if let Some(bound_id) = repo_path.and_then(|p| self.account_for_repo(p)) {
            if let Some(bound) = configs.iter().find(|c| c["id"].as_str() == Some(bound_id.as_str())) {
                if self.config_matches_git_host(bound, &host) {
                    return Some(bound.clone());
                }
            }
        }
        let candidates: Vec<&Value> = configs.iter().filter(|c| self.config_matches_git_host(c, &host)).collect();
        if candidates.is_empty() { return None; }
        if let Some(owner) = owner_from_url(url) {
            if let Some(matched) = candidates.iter().find(|c| {
                let login = c["username"].as_str().unwrap_or("").trim().to_lowercase();
                let extra_login = c["extra"]["login"].as_str().unwrap_or("").trim().to_lowercase();
                (!login.is_empty() && login == owner) || (!extra_login.is_empty() && extra_login == owner)
            }) {
                return Some((*matched).clone());
            }
        }
        if let Some(default_cfg) = candidates.iter().find(|c| c["isDefault"].as_bool() == Some(true)) {
            return Some((*default_cfg).clone());
        }
        if candidates.len() == 1 {
            return Some(candidates[0].clone());
        }
        None
    }

    /// Returns (username, token) suitable for HTTPS Git authentication to the URL's host. When a
    /// repository path is supplied its bound account (or owner/default heuristics) selects the token.
    pub fn credentials_for_url_in_repo(&self, url: &str, repo_path: Option<&str>) -> Option<(String, String)> {
        let config = self.resolve_git_config(url, repo_path)?;
        let id = config["id"].as_str().unwrap_or("").to_string();
        if id.is_empty() { return None; }
        match self.ensure_ctx_token(&id, false) {
            Ok(ctx) if !ctx.token.is_empty() => Some((Self::git_username_for_config(&config), ctx.token)),
            Ok(_) => None,
            Err(err) => {
                self.logger.warn("integrations", "Stored token could not be refreshed for Git authentication", Some(&err));
                None
            }
        }
    }

    pub fn credentials_for_url(&self, url: &str) -> Option<(String, String)> {
        self.credentials_for_url_in_repo(url, None)
    }

    /// Forces a renewal for the account(s) that authenticate these URLs (used after an HTTP
    /// 401/403 auth failure from Git so the operation can be retried with a fresh token).
    pub fn refresh_credentials_for_urls(&self, urls: &[String], repo_path: Option<&str>) -> bool {
        if urls.is_empty() { return false; }
        let mut ids: Vec<String> = Vec::new();
        for url in urls {
            if let Some(cfg) = self.resolve_git_config(url, repo_path) {
                if let Some(id) = cfg["id"].as_str().filter(|s| !s.is_empty()) {
                    if !ids.iter().any(|x| x == id) { ids.push(id.to_string()); }
                }
            }
        }
        if ids.is_empty() {
            // Fallback: refresh every account matching any host (legacy behavior).
            let mut hosts: Vec<String> = urls.iter().filter_map(|u| host_from_url(u)).collect();
            hosts.sort();
            hosts.dedup();
            let active = { let st = self.store.lock().unwrap(); st.get_active_profile_id().unwrap_or_default() };
            let configs = { let st = self.store.lock().unwrap(); st.list_provider_configs().unwrap_or_default() };
            for config in configs {
                if config["profileId"].as_str().map(|p| p != active).unwrap_or(false) { continue; }
                if !hosts.iter().any(|h| self.config_matches_git_host(&config, h)) { continue; }
                if let Some(id) = config["id"].as_str().filter(|s| !s.is_empty()) { ids.push(id.to_string()); }
            }
        }
        let mut refreshed = false;
        for id in ids {
            match self.refresh_token_now(&id, true) {
                Ok(Some(_)) => refreshed = true,
                Ok(None) => {}
                Err(err) => self.logger.warn("integrations", "Forced token renewal after Git auth failure failed", Some(&err)),
            }
        }
        refreshed
    }

    /// Returns the optional commit author name/email configured on the account that owns this repo.
    pub fn git_identity_for_repo(&self, repo_path: &str, urls: &[String]) -> Option<(Option<String>, Option<String>)> {
        let config = if let Some(bound_id) = self.account_for_repo(repo_path) {
            self.load_config(&bound_id).ok().flatten()
        } else {
            urls.iter().find_map(|u| self.resolve_git_config(u, Some(repo_path)))
        }?;
        let pick = |v: Option<&Value>| -> Option<String> {
            v.and_then(|x| x.as_str()).map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
        };
        let name = pick(config.get("authorName"))
            .or_else(|| pick(config["extra"].get("displayName")))
            .or_else(|| pick(config["extra"].get("login")))
            .or_else(|| pick(config.get("username")));
        let email = pick(config.get("authorEmail"))
            .or_else(|| pick(config["extra"].get("email")));
        if name.is_none() && email.is_none() { None } else { Some((name, email)) }
    }

    /// Background/startup maintenance: renews OAuth tokens that are expired or about to expire.
    pub fn refresh_due_tokens(&self) -> Value {
        let configs = { let st = self.store.lock().unwrap(); st.list_provider_configs().unwrap_or_default() };
        let now = now_ms();
        let mut renewed = 0i64;
        let mut failed = 0i64;
        for config in configs {
            let id = config["id"].as_str().unwrap_or("").to_string();
            if id.is_empty() { continue; }
            let mode = config["authMode"].as_str().unwrap_or("");
            let has_refresh = self.vault.has(&Self::refresh_cred_id(&id));
            if mode != "oauth" && !has_refresh { continue; }
            let expires_at = config["tokenExpiresAt"].as_i64().unwrap_or(0);
            if expires_at == 0 || expires_at > now + BACKGROUND_REFRESH_WINDOW_MS { continue; }
            let force = expires_at <= now;
            match self.refresh_token_now(&id, force) {
                Ok(Some(_)) => renewed += 1,
                Ok(None) => {}
                Err(_) => failed += 1,
            }
        }
        if renewed > 0 || failed > 0 {
            json!({ "renewed": renewed, "failed": failed })
        } else {
            json!({ "renewed": 0, "failed": 0 })
        }
    }

    fn call(&self, id: &str, action: &str, args: &Value) -> Result<Value, String> {
        let ctx = self.ensure_ctx_token(id, false)?;
        match self.dispatch_call(&ctx, action, args) {
            Err(err) if is_auth_error(&err) => {
                if self.refresh_token_now(id, true).ok().flatten().is_some() {
                    let ctx2 = self.ensure_ctx_token(id, false)?;
                    self.dispatch_call(&ctx2, action, args)
                } else {
                    Err(err)
                }
            }
            other => other,
        }
    }

    fn dispatch_call(&self, ctx: &Ctx, action: &str, args: &Value) -> Result<Value, String> {
        match action {
            "listRepositories" => self.list_repositories(&ctx),
            "listPullRequests" => self.list_pull_requests(&ctx, args),
            "getPullRequest" => self.get_pull_request(&ctx, &s(args, "repoFullName"), n(args, "number")),
            "createPullRequest" => self.create_pull_request(&ctx, &args["input"]),
            "getPullRequestOptions" => self.get_pull_request_options(&ctx, &s(args, "repoFullName")),
            "commentPullRequest" => self.comment_pull_request(&ctx, &s(args, "repoFullName"), n(args, "number"), &s(args, "body")),
            "reviewPullRequest" => self.review_pull_request(&ctx, &s(args, "repoFullName"), n(args, "number"), &s(args, "event"), args.get("body").and_then(|v| v.as_str())),
            "mergePullRequest" => self.merge_pull_request(&ctx, &s(args, "repoFullName"), n(args, "number"), args.get("method").and_then(|v| v.as_str())),
            "listIssues" => self.list_issues(&ctx, args),
            "createIssue" => self.create_issue(&ctx, &args["input"]),
            "updateIssueStatus" => self.update_issue_status(&ctx, &s(args, "issueKey"), &s(args, "status"), args.get("project").and_then(|v| v.as_str())),
            other => Err(format!("Unknown provider action: {other}")),
        }
    }

    fn list_repositories(&self, ctx: &Ctx) -> Result<Value, String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let mut out: Vec<Value> = Vec::new();
                for page in 1..=5 {
                    let url = format!("{}/user/repos?per_page=100&page={page}&sort=updated&affiliation=owner,collaborator,organization_member", ctx.base_url);
                    let list = http_json("GET", &url, &h, None, "GitHub")?;
                    let items = arr(&list);
                    out.extend(items.iter().map(map_repo_github));
                    if items.len() < 100 { break; }
                }
                Ok(Value::Array(out))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let mut out: Vec<Value> = Vec::new();
                for page in 1..=5 {
                    let url = format!("{}/projects?membership=true&simple=true&per_page=100&page={page}&order_by=last_activity_at", ctx.base_url);
                    let list = http_json("GET", &url, &h, None, "GitLab")?;
                    let items = arr(&list);
                    out.extend(items.iter().map(map_repo_gitlab));
                    if items.len() < 100 { break; }
                }
                Ok(Value::Array(out))
            }
            "bitbucket" => {
                let h = bb_headers(ctx);
                let mut out: Vec<Value> = Vec::new();
                for page in 1..=5 {
                    let url = if page == 1 {
                        format!("{}/repositories?role=member&pagelen=100&sort=-updated_on", ctx.base_url)
                    } else {
                        format!("{}/repositories?role=member&pagelen=100&sort=-updated_on&page={page}", ctx.base_url)
                    };
                    let res = http_json("GET", &url, &h, None, "Bitbucket")?;
                    let items = arr(&res["values"]);
                    let n_items = items.len();
                    out.extend(items.iter().map(map_repo_bitbucket));
                    if n_items < 100 || res.get("next").is_none() { break; }
                }
                Ok(Value::Array(out))
            }
            "bitbucket-datacenter" => self.bb_dc_list_repos(ctx),
            "azure-devops" | "azure-devops-server" => self.azure_list_repos(ctx),
            _ => Err("This integration does not list Git repositories.".into()),
        }
    }

    fn list_pull_requests(&self, ctx: &Ctx, args: &Value) -> Result<Value, String> {
        let repo = args.get("repoFullName").and_then(|v| v.as_str()).unwrap_or("");
        let state = args.get("state").and_then(|v| v.as_str()).unwrap_or("open");
        let search = args.get("search").and_then(|v| v.as_str()).unwrap_or("").to_lowercase();
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let mut out: Vec<Value> = Vec::new();
                if !repo.is_empty() {
                    let (owner, r) = split_full_name(repo)?;
                    let gh_state = if state == "all" { "all" } else if state == "closed" { "closed" } else { "open" };
                    let url = format!("{}/repos/{}/{}/pulls?state={gh_state}&per_page=100&sort=updated", ctx.base_url, enc(&owner), enc(&r));
                    let list = http_json("GET", &url, &h, None, "GitHub")?;
                    for raw in arr(&list) {
                        let pr = map_pr_github(&raw, repo, ctx);
                        if search.is_empty() || s(&pr, "title").to_lowercase().contains(&search) || s(&pr, "author").to_lowercase().contains(&search) {
                            out.push(pr);
                        }
                    }
                } else {
                    let q = format!("is:pr is:open involves:@me{}", if search.is_empty() { String::new() } else { format!(" {search}") });
                    let url = format!("{}/search/issues?q={}&per_page=100", ctx.base_url, enc(&q));
                    let res = http_json("GET", &url, &h, None, "GitHub")?;
                    for raw in arr(&res["items"]) {
                        let repo_url = s(&raw, "repository_url");
                        let repo_full = repo_url.split("/repos/").nth(1).unwrap_or("").to_string();
                        let number = n(&raw, "number");
                        let pr_raw = http_json("GET", &format!("{}/repos/{repo_full}/pulls/{number}", ctx.base_url), &h, None, "GitHub").unwrap_or_else(|_| raw.clone());
                        let mut merged = pr_raw.clone();
                        if let Some(o) = merged.as_object_mut() { o.insert("repository".into(), json!({ "full_name": repo_full })); }
                        out.push(map_pr_github(&merged, &repo_full, ctx));
                    }
                }
                Ok(Value::Array(out))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let gl_state = match state { "open" => "opened", "closed" => "closed", "merged" => "merged", _ => "all" };
                let list = if !repo.is_empty() {
                    let url = format!("{}/projects/{}/merge_requests?state={gl_state}&per_page=100&order_by=updated_at", ctx.base_url, enc(repo));
                    arr(&http_json("GET", &url, &h, None, "GitLab")?)
                } else {
                    let url = format!("{}/merge_requests?scope=created_by_me&state={}&per_page=100", ctx.base_url, if gl_state == "opened" { "opened" } else { "all" });
                    arr(&http_json("GET", &url, &h, None, "GitLab").unwrap_or_else(|_| json!([])))
                };
                let mut out: Vec<Value> = Vec::new();
                for m in list {
                    let refs = s(&m["references"], "full");
                    let project = if !repo.is_empty() { repo.to_string() } else { refs.split('!').next().unwrap_or("").split('#').next().unwrap_or("").to_string() };
                    let pr = map_pr_gitlab(&m, &project, ctx);
                    if search.is_empty() || s(&pr, "title").to_lowercase().contains(&search) || s(&pr, "author").to_lowercase().contains(&search) {
                        out.push(pr);
                    }
                }
                Ok(Value::Array(out))
            }
            "bitbucket" => self.bb_cloud_list_prs(ctx, repo, state, &search),
            "bitbucket-datacenter" => self.bb_dc_list_prs(ctx, repo, state, &search),
            "azure-devops" | "azure-devops-server" => self.azure_list_prs(ctx, repo, state, &search),
            _ => Err("This integration does not host pull requests.".into()),
        }
    }

    fn get_pull_request(&self, ctx: &Ctx, repo: &str, number: i64) -> Result<Value, String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(repo)?;
                let base = format!("{}/repos/{}/{}/pulls/{number}", ctx.base_url, enc(&owner), enc(&r));
                let pr = http_json("GET", &base, &h, None, "GitHub")?;
                let mut merged = pr.clone();
                if let Some(o) = merged.as_object_mut() { o.insert("repository".into(), json!({ "full_name": repo })); }
                let mapped = map_pr_github(&merged, repo, ctx);
                let issue_base = format!("{}/repos/{}/{}/issues/{number}", ctx.base_url, owner, r);
                let pr_base = format!("{}/repos/{}/{}/pulls/{number}", ctx.base_url, owner, r);
                let comments = http_json("GET", &format!("{issue_base}/comments?per_page=100"), &h, None, "GitHub").unwrap_or_else(|_| json!([]));
                let reviews = http_json("GET", &format!("{pr_base}/reviews?per_page=100"), &h, None, "GitHub").unwrap_or_else(|_| json!([]));
                let commits = http_json("GET", &format!("{pr_base}/commits?per_page=100"), &h, None, "GitHub").unwrap_or_else(|_| json!([]));
                let files = http_json("GET", &format!("{pr_base}/files?per_page=100"), &h, None, "GitHub").unwrap_or_else(|_| json!([]));
                let mapped_comments: Vec<Value> = arr(&comments).iter().map(|c| json!({ "id": c["id"].map_id(), "author": s(&c["user"], "login"), "body": s(c, "body"), "createdAt": s(c, "created_at"), "url": s(c, "html_url") })).collect();
                let mapped_reviews: Vec<Value> = arr(&reviews).iter().map(|r2| json!({ "id": r2["id"].map_id(), "author": s(&r2["user"], "login"), "state": s(r2, "state"), "body": r2["body"].as_str().filter(|x| !x.is_empty()), "submittedAt": r2["submitted_at"].as_str().filter(|x| !x.is_empty()) })).collect();
                let mapped_commits: Vec<Value> = arr(&commits).iter().map(|c| json!({ "sha": s(c, "sha"), "message": s(&c["commit"], "message"), "author": s(&c["commit"]["author"], "name") })).collect();
                let mapped_files: Vec<Value> = arr(&files).iter().map(|f| map_pr_file(f)).collect();
                let mut out = mapped;
                out["comments"] = json!(mapped_comments);
                out["reviews"] = json!(mapped_reviews);
                out["commits"] = json!(mapped_commits);
                out["files"] = json!(mapped_files);
                out["headSha"] = json!(s(&pr["head"], "sha"));
                out["baseSha"] = json!(s(&pr["base"], "sha"));
                Ok(out)
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let base = format!("{}/projects/{}/merge_requests/{number}", ctx.base_url, enc(repo));
                let mr = http_json("GET", &base, &h, None, "GitLab")?;
                let mapped = map_pr_gitlab(&mr, repo, ctx);
                let notes = http_json("GET", &format!("{base}/notes?per_page=100&sort=desc"), &h, None, "GitLab").unwrap_or_else(|_| json!([]));
                let commits = http_json("GET", &format!("{base}/commits?per_page=100"), &h, None, "GitLab").unwrap_or_else(|_| json!([]));
                let approvals = http_json("GET", &format!("{base}/approvals"), &h, None, "GitLab").unwrap_or_else(|_| json!({}));
                let changes = http_json("GET", &format!("{base}/changes"), &h, None, "GitLab").unwrap_or_else(|_| json!({}));
                let comments: Vec<Value> = arr(&notes).iter().filter(|n| n["system"].as_bool() != Some(true)).map(|n| json!({ "id": n["id"].map_id(), "author": s(&n["author"], "name"), "body": s(n, "body"), "createdAt": s(n, "created_at") })).collect();
                let reviews: Vec<Value> = arr(&approvals["approved_by"]).iter().enumerate().map(|(idx, a)| json!({ "id": format!("approval-{idx}"), "author": s(&a["user"], "name"), "state": "APPROVED", "submittedAt": a["created_at"].as_str() })).collect();
                let mapped_files: Vec<Value> = arr(&changes["changes"]).iter().map(|c| {
                    let kind = if c["new_file"].as_bool() == Some(true) { "added" } else if c["deleted_file"].as_bool() == Some(true) { "deleted" } else if c["renamed_file"].as_bool() == Some(true) { "renamed" } else { "modified" };
                    json!({ "path": s(c, "new_path"), "origPath": c["old_path"].as_str().filter(|x| !x.is_empty()), "kind": kind, "indexStatus": "M", "worktreeStatus": ".", "staged": false, "unstaged": false, "conflicted": false, "additions": 0, "deletions": 0 })
                }).collect();
                let mapped_commits: Vec<Value> = arr(&commits).iter().map(|c| json!({ "sha": s(c, "id"), "message": s(c, "title"), "author": s(c, "author_name") })).collect();
                let mut out = mapped;
                out["comments"] = json!(comments);
                out["reviews"] = json!(reviews);
                out["commits"] = json!(mapped_commits);
                out["files"] = json!(mapped_files);
                out["headSha"] = json!(s(&mr["diff_refs"], "head_sha"));
                out["baseSha"] = json!(s(&mr["diff_refs"], "base_sha"));
                Ok(out)
            }
            "bitbucket" => self.bb_cloud_get_pr(ctx, repo, number),
            "bitbucket-datacenter" => self.bb_dc_get_pr(ctx, repo, number),
            "azure-devops" | "azure-devops-server" => self.azure_get_pr(ctx, repo, number),
            _ => Err("This integration does not host pull requests.".into()),
        }
    }

    fn get_pull_request_options(&self, ctx: &Ctx, repo: &str) -> Result<Value, String> {
        let empty = json!({ "users": [], "labels": [], "milestones": [], "projects": [], "issues": [] });
        if repo.is_empty() { return Ok(empty); }
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let project_h = gh_project_headers(ctx);
                let (owner, r) = split_full_name(repo)?;
                let base_repo = format!("{}/repos/{}/{}", ctx.base_url, enc(&owner), enc(&r));

                let mut users_by_login: std::collections::BTreeMap<String, Value> = std::collections::BTreeMap::new();
                for url in [
                    format!("{base_repo}/assignees?per_page=100"),
                    format!("{base_repo}/collaborators?per_page=100&affiliation=all"),
                ] {
                    if let Ok(list) = http_json("GET", &url, &h, None, "GitHub") {
                        for u in arr(&list) {
                            let login = s(&u, "login");
                            if login.is_empty() { continue; }
                            let display = s(&u, "name");
                            users_by_login.entry(login.clone()).or_insert_with(|| json!({
                                "login": login.clone(),
                                "name": nullable_str(Some(if display.is_empty() { login } else { display })),
                                "avatarUrl": nullable_str(Some(s(&u, "avatar_url")))
                            }));
                        }
                    }
                }
                let users: Vec<Value> = users_by_login.into_values().collect();

                let labels: Vec<Value> = http_json("GET", &format!("{base_repo}/labels?per_page=100"), &h, None, "GitHub")
                    .map(|v| arr(&v).iter().filter_map(|l| {
                        let name = s(l, "name");
                        if name.is_empty() { return None; }
                        Some(json!({
                            "name": name,
                            "color": nullable_str(Some(s(l, "color"))),
                            "description": nullable_str(Some(s(l, "description")))
                        }))
                    }).collect())
                    .unwrap_or_default();

                let milestones: Vec<Value> = http_json("GET", &format!("{base_repo}/milestones?state=open&per_page=100"), &h, None, "GitHub")
                    .map(|v| arr(&v).iter().filter_map(|m| {
                        let number = n(m, "number");
                        if number <= 0 { return None; }
                        Some(json!({ "number": number, "title": s(m, "title"), "state": s(m, "state") }))
                    }).collect())
                    .unwrap_or_default();

                let issues: Vec<Value> = http_json("GET", &format!("{base_repo}/issues?state=open&per_page=100&sort=updated"), &h, None, "GitHub")
                    .map(|v| arr(&v).iter().filter(|i| i.get("pull_request").is_none()).filter_map(|i| {
                        let number = n(i, "number");
                        if number <= 0 { return None; }
                        Some(json!({ "number": number, "title": s(i, "title") }))
                    }).collect())
                    .unwrap_or_default();

                let mut projects: Vec<Value> = Vec::new();
                let gql = "query($owner:String!,$repo:String!){repository(owner:$owner,name:$repo){projectsV2(first:50){nodes{id title number closed}}}}";
                if let Ok(res) = http_json("POST", &github_graphql_url(ctx), &h, Some(&json!({
                    "query": gql, "variables": { "owner": &owner, "repo": &r }
                })), "GitHub") {
                    for p in arr(&res["data"]["repository"]["projectsV2"]["nodes"]) {
                        if p["closed"].as_bool() == Some(true) { continue; }
                        let id = s(&p, "id");
                        let title = s(&p, "title");
                        if id.is_empty() || title.is_empty() { continue; }
                        projects.push(json!({
                            "id": id, "name": title, "number": p["number"].as_i64(),
                            "kind": "v2", "columnId": Value::Null
                        }));
                    }
                }
                if let Ok(list) = http_json("GET", &format!("{base_repo}/projects?state=open&per_page=100"), &project_h, None, "GitHub") {
                    for p in arr(&list) {
                        let id = p["id"].map_id();
                        let name = s(&p, "name");
                        if id.is_empty() || name.is_empty() { continue; }
                        let columns_url = s(&p, "columns_url");
                        let columns: Vec<Value> = if !columns_url.is_empty() {
                            http_json("GET", &format!("{columns_url}?per_page=100"), &project_h, None, "GitHub")
                                .map(|v| arr(&v).iter().filter_map(|c| {
                                    let cid = c["id"].map_id();
                                    if cid.is_empty() { return None; }
                                    Some(json!({ "id": cid, "name": s(c, "name") }))
                                }).collect())
                                .unwrap_or_default()
                        } else { Vec::new() };
                        let default_column = columns.iter()
                            .find(|c| {
                                let nm = c["name"].as_str().unwrap_or("").to_lowercase();
                                nm == "todo" || nm == "to do" || nm.contains("backlog") || nm == "open"
                            })
                            .or_else(|| columns.first());
                        let column_id = default_column.and_then(|c| c["id"].as_str()).map(|x| x.to_string()).unwrap_or_default();
                        if column_id.is_empty() { continue; }
                        projects.push(json!({
                            "id": id, "name": name, "number": p["number"].as_i64(),
                            "kind": "classic", "columnId": column_id, "columns": columns
                        }));
                    }
                }

                Ok(json!({
                    "users": users, "labels": labels, "milestones": milestones,
                    "projects": projects, "issues": issues
                }))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let base = format!("{}/projects/{}", ctx.base_url, enc(repo));
                let users: Vec<Value> = http_json("GET", &format!("{base}/members/all?per_page=100"), &h, None, "GitLab")
                    .map(|v| arr(&v).iter().filter_map(|u| {
                        let login = if !s(u, "username").is_empty() { s(u, "username") } else { s(u, "name") };
                        if login.is_empty() { return None; }
                        Some(json!({ "login": login, "name": nullable_str(Some(s(u, "name"))), "avatarUrl": nullable_str(Some(s(u, "avatar_url"))) }))
                    }).collect())
                    .unwrap_or_default();
                let labels: Vec<Value> = http_json("GET", &format!("{base}/labels?per_page=100"), &h, None, "GitLab")
                    .map(|v| arr(&v).iter().filter_map(|l| {
                        let name = s(l, "name");
                        if name.is_empty() { return None; }
                        Some(json!({ "name": name, "color": nullable_str(Some(s(l, "color"))), "description": nullable_str(Some(s(l, "description"))) }))
                    }).collect())
                    .unwrap_or_default();
                let milestones: Vec<Value> = http_json("GET", &format!("{base}/milestones?state=active&per_page=100"), &h, None, "GitLab")
                    .map(|v| arr(&v).iter().filter_map(|m| {
                        let id = n(m, "id");
                        if id <= 0 { return None; }
                        Some(json!({ "number": id, "title": s(m, "title"), "state": s(m, "state") }))
                    }).collect())
                    .unwrap_or_default();
                let issues: Vec<Value> = http_json("GET", &format!("{base}/issues?state=opened&per_page=100&order_by=updated_at"), &h, None, "GitLab")
                    .map(|v| arr(&v).iter().filter_map(|i| {
                        let number = n(i, "iid");
                        if number <= 0 { return None; }
                        Some(json!({ "number": number, "title": s(i, "title") }))
                    }).collect())
                    .unwrap_or_default();
                Ok(json!({ "users": users, "labels": labels, "milestones": milestones, "projects": [], "issues": issues }))
            }
            _ => Ok(empty),
        }
    }

    fn create_pull_request(&self, ctx: &Ctx, input: &Value) -> Result<Value, String> {
        let repo = s(input, "repoFullName");
        let title = s(input, "title");
        let description = s(input, "description");
        let source_branch = s(input, "sourceBranch");
        let target_branch = s(input, "targetBranch");
        let linked_issue = input["linkedIssue"].as_i64().filter(|n| *n > 0);
        if source_branch.trim().is_empty() || target_branch.trim().is_empty() {
            return Err("Source and target branches are required.".into());
        }
        if source_branch.trim() == target_branch.trim() {
            return Err("Source and target branches must be different. Choose another target branch.".into());
        }
        let mut body_text = description.clone();
        if let Some(issue_no) = linked_issue {
            let lower = body_text.to_lowercase();
            let already = lower.contains(&format!("closes #{issue_no}"))
                || lower.contains(&format!("fixes #{issue_no}"))
                || lower.contains(&format!("resolves #{issue_no}"));
            if !already {
                if !body_text.trim().is_empty() { body_text.push_str("\n\n"); }
                body_text.push_str(&format!("Closes #{issue_no}"));
            }
        }
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(&repo)?;
                let created = match http_json("POST", &format!("{}/repos/{}/{}/pulls", ctx.base_url, enc(&owner), enc(&r)), &h, Some(&json!({ "title": title, "body": body_text, "head": source_branch, "base": target_branch, "draft": input["draft"].as_bool().unwrap_or(false) })), "GitHub") {
                    Ok(v) => v,
                    Err(err) if err.contains("(422)") => {
                        return Err(format!("{err}. Check that the source branch \"{source_branch}\" is pushed to GitHub, the target branch \"{target_branch}\" exists on GitHub, the source has commits not already in the target, and no open pull request already exists for this branch pair."));
                    }
                    Err(err) => return Err(err),
                };
                let number = n(&created, "number");
                let issue_base = format!("{}/repos/{owner}/{r}/issues/{number}", ctx.base_url);
                if let Some(reviewers) = input["reviewers"].as_array().filter(|a| !a.is_empty()) {
                    let _ = http_json("POST", &format!("{}/repos/{owner}/{r}/pulls/{number}/requested_reviewers", ctx.base_url), &h, Some(&json!({ "reviewers": reviewers })), "GitHub");
                }
                if let Some(assignees) = input["assignees"].as_array().filter(|a| !a.is_empty()) {
                    let _ = http_json("POST", &format!("{issue_base}/assignees"), &h, Some(&json!({ "assignees": assignees })), "GitHub");
                }
                if let Some(labels) = input["labels"].as_array().filter(|a| !a.is_empty()) {
                    let _ = http_json("POST", &format!("{issue_base}/labels"), &h, Some(&json!({ "labels": labels })), "GitHub");
                }
                if let Some(milestone) = input["milestone"].as_i64().filter(|m| *m > 0) {
                    let _ = http_json("PATCH", &issue_base, &h, Some(&json!({ "milestone": milestone })), "GitHub");
                }
                if let Some(projects) = input["projects"].as_array() {
                    for project in projects {
                        let kind = s(project, "kind");
                        let pid = s(project, "id");
                        if kind == "v2" || pid.starts_with("PVT_") {
                            let content_id = s(&created, "node_id");
                            if pid.is_empty() || content_id.is_empty() { continue; }
                            let mutation = "mutation($project:ID!,$content:ID!){addProjectV2ItemById(input:{projectId:$project,contentId:$content}){item{id}}}";
                            let _ = http_json("POST", &github_graphql_url(ctx), &h, Some(&json!({
                                "query": mutation, "variables": { "project": pid, "content": content_id }
                            })), "GitHub");
                        } else {
                            let column_id = s(project, "columnId");
                            if column_id.is_empty() { continue; }
                            let url = format!("{}/projects/columns/{}/cards", ctx.base_url, enc(&column_id));
                            let body = json!({ "content_id": created["id"], "content_type": "PullRequest" });
                            let _ = http_json("POST", &url, &h, Some(&body), "GitHub")
                                .or_else(|_| http_json("POST", &url, &h, Some(&json!({ "content_id": created["id"], "content_type": "Issue" })), "GitHub"));
                        }
                    }
                }
                let mut merged = created.clone();
                if let Some(o) = merged.as_object_mut() { o.insert("repository".into(), json!({ "full_name": repo })); }
                Ok(map_pr_github(&merged, &repo, ctx))
            }
            "gitlab" | "gitlab-self-managed" => {
                if repo.is_empty() { return Err("GitLab project is required.".into()); }
                let h = gl_headers(ctx);
                let final_title = if input["draft"].as_bool() == Some(true) && !title.to_lowercase().starts_with("draft:") { format!("Draft: {title}") } else { title };
                let labels = input["labels"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(",")).unwrap_or_default();
                let reviewer_names: Vec<String> = input["reviewers"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).map(|x| x.to_lowercase()).collect()).unwrap_or_default();
                let assignee_names: Vec<String> = input["assignees"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).map(|x| x.to_lowercase()).collect()).unwrap_or_default();
                let mut payload = json!({ "source_branch": source_branch, "target_branch": target_branch, "title": final_title, "description": body_text });
                if !labels.is_empty() { payload["labels"] = json!(labels); }
                if let Some(milestone) = input["milestone"].as_i64().filter(|m| *m > 0) { payload["milestone_id"] = json!(milestone); }
                if !reviewer_names.is_empty() || !assignee_names.is_empty() {
                    let mut member_ids: std::collections::HashMap<String, i64> = std::collections::HashMap::new();
                    if let Ok(members) = http_json("GET", &format!("{}/projects/{}/members/all?per_page=100", ctx.base_url, enc(&repo)), &h, None, "GitLab") {
                        for u in arr(&members) {
                            let id = n(&u, "id");
                            if id <= 0 { continue; }
                            let username = s(&u, "username").to_lowercase();
                            let name = s(&u, "name").to_lowercase();
                            if !username.is_empty() { member_ids.insert(username, id); }
                            if !name.is_empty() { member_ids.entry(name).or_insert(id); }
                        }
                    }
                    let reviewers: Vec<i64> = reviewer_names.iter().filter_map(|n| member_ids.get(n).copied()).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
                    let assignees: Vec<i64> = assignee_names.iter().filter_map(|n| member_ids.get(n).copied()).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
                    if !reviewers.is_empty() { payload["reviewer_ids"] = json!(reviewers); }
                    if !assignees.is_empty() { payload["assignee_ids"] = json!(assignees); }
                }
                let created = http_json("POST", &format!("{}/projects/{}/merge_requests", ctx.base_url, enc(&repo)), &h, Some(&payload), "GitLab")?;
                Ok(map_pr_gitlab(&created, &repo, ctx))
            }
            "bitbucket" => {
                if repo.is_empty() { return Err("Select a Bitbucket Cloud repository first.".into()); }
                let (owner, slug) = split_full_name(&repo)?;
                let h = bb_headers(ctx);
                let created = http_json(
                    "POST",
                    &format!("{}/repositories/{}/{}/pullrequests", ctx.base_url, enc(&owner), enc(&slug)),
                    &h,
                    Some(&json!({
                        "title": title, "description": description,
                        "source": { "branch": { "name": source_branch } },
                        "destination": { "branch": { "name": target_branch } },
                        "draft": input["draft"].as_bool().unwrap_or(false),
                        "close_source_branch": true
                    })),
                    "Bitbucket",
                )?;
                let mut item = created.clone();
                item["repository"] = json!({ "full_name": repo });
                Ok(map_pr_bitbucket(&item, &repo, ctx))
            }
            "bitbucket-datacenter" => self.bb_dc_create_pr(ctx, input),
            "azure-devops" | "azure-devops-server" => self.azure_create_pr(ctx, input),
            _ => Err("This integration does not host pull requests.".into()),
        }
    }

    fn comment_pull_request(&self, ctx: &Ctx, repo: &str, number: i64, body: &str) -> Result<Value, String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(repo)?;
                let c = http_json("POST", &format!("{}/repos/{owner}/{r}/issues/{number}/comments", ctx.base_url), &h, Some(&json!({ "body": body })), "GitHub")?;
                Ok(json!({ "id": c["id"].map_id(), "author": s(&c["user"], "login"), "body": s(&c, "body"), "createdAt": s(&c, "created_at"), "url": s(&c, "html_url") }))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let n = http_json("POST", &format!("{}/projects/{}/merge_requests/{number}/notes", ctx.base_url, enc(repo)), &h, Some(&json!({ "body": body })), "GitLab")?;
                Ok(json!({ "id": n["id"].map_id(), "author": s(&n["author"], "name"), "body": s(&n, "body"), "createdAt": s(&n, "created_at") }))
            }
            "bitbucket" => {
                let (owner, slug) = split_full_name(repo)?;
                let h = bb_headers(ctx);
                let c = http_json("POST", &format!("{}/repositories/{}/{}/pullrequests/{number}/comments", ctx.base_url, enc(&owner), enc(&slug)), &h, Some(&json!({ "content": { "raw": body } })), "Bitbucket")?;
                Ok(json!({ "id": c["id"].map_id(), "author": s(&c["user"], "display_name"), "body": s(&c["content"], "raw"), "createdAt": s(&c, "created_on") }))
            }
            "bitbucket-datacenter" => self.bb_dc_comment(ctx, repo, number, body),
            "azure-devops" | "azure-devops-server" => self.azure_comment(ctx, repo, number, body),
            _ => Err("This integration does not support PR comments.".into()),
        }
    }

    fn review_pull_request(&self, ctx: &Ctx, repo: &str, number: i64, event: &str, body: Option<&str>) -> Result<Value, String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(repo)?;
                let gh_event = match event { "approve" => "APPROVE", "request-changes" => "REQUEST_CHANGES", _ => "COMMENT" };
                let resp = http_json("POST", &format!("{}/repos/{owner}/{r}/pulls/{number}/reviews", ctx.base_url), &h, Some(&json!({ "event": gh_event, "body": body.unwrap_or("") })), "GitHub")?;
                Ok(json!({ "id": resp["id"].map_id(), "author": s(&resp["user"], "login"), "state": if s(&resp, "state").is_empty() { gh_event.to_string() } else { s(&resp, "state") }, "body": resp["body"].as_str().filter(|x| !x.is_empty()), "submittedAt": resp["submitted_at"].as_str().filter(|x| !x.is_empty()) }))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let base = format!("{}/projects/{}/merge_requests/{number}", ctx.base_url, enc(repo));
                if event == "approve" {
                    let _ = http_json("POST", &format!("{base}/approve"), &h, None, "GitLab")?;
                    return Ok(json!({ "id": format!("approve-{}", now_ms()), "author": "You", "state": "APPROVED", "body": body }));
                }
                if event == "request-changes" {
                    let _ = http_json("POST", &format!("{base}/unapprove"), &h, None, "GitLab");
                    let msg = match body.map(|b| b.trim()).filter(|b| !b.is_empty()) { Some(b) => format!("Changes requested:\n\n{b}"), None => "Changes requested.".to_string() };
                    let note = http_json("POST", &format!("{base}/notes"), &h, Some(&json!({ "body": msg })), "GitLab")?;
                    return Ok(json!({ "id": note["id"].map_id(), "author": s(&note["author"], "name"), "state": "CHANGES_REQUESTED", "body": body }));
                }
                let note = http_json("POST", &format!("{base}/notes"), &h, Some(&json!({ "body": body.unwrap_or("") })), "GitLab")?;
                Ok(json!({ "id": note["id"].map_id(), "author": s(&note["author"], "name"), "state": "COMMENTED", "body": body }))
            }
            "bitbucket" => self.bb_cloud_review(ctx, repo, number, event, body),
            "bitbucket-datacenter" => self.bb_dc_review(ctx, repo, number, event, body),
            "azure-devops" | "azure-devops-server" => self.azure_review(ctx, repo, number, event, body),
            _ => Err("This integration does not support PR reviews.".into()),
        }
    }

    fn merge_pull_request(&self, ctx: &Ctx, repo: &str, number: i64, method: Option<&str>) -> Result<Value, String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(repo)?;
                let res = http_json("PUT", &format!("{}/repos/{owner}/{r}/pulls/{number}/merge", ctx.base_url), &h, Some(&json!({ "merge_method": method.unwrap_or("merge") })), "GitHub")?;
                if res["merged"].as_bool() == Some(false) {
                    return Err(format!("GitHub refused to merge the pull request: {}", s(&res, "message")));
                }
                Ok(json!({ "merged": true, "message": if s(&res, "message").is_empty() { "Pull request merged".into() } else { s(&res, "message") } }))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let res = http_json("PUT", &format!("{}/projects/{}/merge_requests/{number}/merge", ctx.base_url, enc(repo)), &h, Some(&json!({ "squash": method == Some("squash"), "should_remove_source_branch": true, "merge_when_pipeline_succeeds": false })), "GitLab")?;
                let merged = s(&res, "state") == "merged" || !s(&res, "merge_commit_sha").is_empty();
                let msg = if s(&res, "message").is_empty() { "Merge request merged".to_string() } else { s(&res, "message") };
                Ok(json!({ "merged": merged, "message": msg }))
            }
            "bitbucket" => self.bb_cloud_merge(ctx, repo, number, method),
            "bitbucket-datacenter" => self.bb_dc_merge(ctx, repo, number, method),
            "azure-devops" | "azure-devops-server" => self.azure_merge(ctx, repo, number, method),
            _ => Err("This integration does not support merging PRs.".into()),
        }
    }

    fn list_issues(&self, ctx: &Ctx, args: &Value) -> Result<Value, String> {
        let project = args.get("project").and_then(|v| v.as_str()).unwrap_or("");
        let search = args.get("search").and_then(|v| v.as_str()).unwrap_or("");
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let h = gh_headers(ctx);
                if !search.is_empty() {
                    let q = format!("is:issue {search}{}", if project.is_empty() { " involves:@me".to_string() } else { format!(" repo:{project}") });
                    let res = http_json("GET", &format!("{}/search/issues?q={}&per_page=100", ctx.base_url, enc(&q)), &h, None, "GitHub")?;
                    return Ok(Value::Array(arr(&res["items"]).iter().filter(|i| i.get("pull_request").is_none()).map(|i| map_issue_github(i, ctx, "")).collect()));
                }
                if !project.is_empty() {
                    let (owner, r) = split_full_name(project)?;
                    let list = http_json("GET", &format!("{}/repos/{owner}/{r}/issues?state=open&per_page=100", ctx.base_url), &h, None, "GitHub")?;
                    return Ok(Value::Array(arr(&list).iter().filter(|i| i.get("pull_request").is_none()).map(|i| {
                        let mut item = i.clone();
                        item["repository_url"] = json!(format!("{}/repos/{project}", ctx.base_url));
                        map_issue_github(&item, ctx, project)
                    }).collect()));
                }
                let res = http_json("GET", &format!("{}/search/issues?q={}&per_page=100", ctx.base_url, enc("is:issue is:open involves:@me")), &h, None, "GitHub")?;
                Ok(Value::Array(arr(&res["items"]).iter().filter(|i| i.get("pull_request").is_none()).map(|i| map_issue_github(i, ctx, "")).collect()))
            }
            "gitlab" | "gitlab-self-managed" => {
                let h = gl_headers(ctx);
                let search_q = if search.is_empty() { String::new() } else { format!("&search={}", enc(search)) };
                let list = if !project.is_empty() {
                    let url = format!("{}/projects/{}/issues?state=opened&per_page=100{search_q}", ctx.base_url, enc(project));
                    http_json("GET", &url, &h, None, "GitLab")?
                } else {
                    let url = format!("{}/issues?scope=created_by_me&state=opened&per_page=100{search_q}", ctx.base_url);
                    http_json("GET", &url, &h, None, "GitLab").unwrap_or_else(|_| json!([]))
                };
                Ok(Value::Array(arr(&list).iter().map(|i| map_issue_gitlab(i, ctx)).collect()))
            }
            "jira" | "jira-datacenter" => {
                let h = jira_headers(ctx);
                let mut clauses: Vec<String> = Vec::new();
                if !project.is_empty() { clauses.push(format!("project = \"{}\"", project.replace('"', "\\\""))); }
                if !search.is_empty() {
                    let s2 = search.replace('"', "\\\"");
                    clauses.push(format!("(summary ~ \"{s2}\" OR description ~ \"{s2}\" OR text ~ \"{s2}\")"));
                }
                if project.is_empty() && search.is_empty() { clauses.push("assignee = currentUser() AND resolution = Unresolved".into()); }
                let jql = format!("{} ORDER BY updated DESC", clauses.join(" AND "));
                let url = format!("{}/rest/api/2/search?jql={}&maxResults=50&fields=summary,description,status,assignee,reporter,labels,updated,created,project", ctx.base_url, enc(&jql));
                let res = http_json("GET", &url, &h, None, "Jira")?;
                Ok(Value::Array(arr(&res["issues"]).iter().map(|i| map_issue_jira(i, ctx)).collect()))
            }
            "trello" => {
                let mut out: Vec<Value> = Vec::new();
                let mut targets: Vec<(String, String)> = Vec::new();
                let (board_id, board_name) = parse_board_project(project);
                if !board_id.is_empty() {
                    targets.push((board_id, board_name));
                } else {
                    let boards = http_json("GET", &trello_url(ctx, "/members/me/boards", &[("fields", "id,name,closed"), ("filter", "open")])?, &[("Accept".into(), "application/json".into())], None, "Trello")?;
                    for b in arr(&boards).into_iter().take(8) { targets.push((s(&b, "id"), s(&b, "name"))); }
                }
                for (bid, bname) in targets {
                    let lists = board_lists(ctx, &bid)?;
                    let mut names = Map::new();
                    for l in &lists { names.insert(s(l, "id"), json!(s(l, "name"))); }
                    let cards = http_json("GET", &trello_url(ctx, &format!("/boards/{}/cards", enc(&bid)), &[("fields", "id,name,desc,idList,closed,shortUrl,shortLink,dateLastActivity,idShort")])?, &[("Accept".into(), "application/json".into())], None, "Trello")?;
                    for c in arr(&cards) {
                        let issue = map_issue_trello(&c, &bid, &bname, &Value::Object(names.clone()), ctx);
                        if !search.is_empty() && !format!("{} {}", s(&issue, "title"), s(&issue, "description")).to_lowercase().contains(&search.to_lowercase()) { continue; }
                        out.push(issue);
                    }
                }
                Ok(Value::Array(out))
            }
            "azure-devops" | "azure-devops-server" => self.azure_list_issues(ctx, project, search),
            _ => Err("This integration does not list issues.".into()),
        }
    }

    fn create_issue(&self, ctx: &Ctx, input: &Value) -> Result<Value, String> {
        let title = s(input, "title");
        let description = s(input, "description");
        let project = input["projectKey"].as_str().filter(|x| !x.is_empty()).or_else(|| input["repoFullName"].as_str()).unwrap_or("").to_string();
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let repo = input["repoFullName"].as_str().filter(|x| !x.is_empty()).or_else(|| input["projectKey"].as_str()).unwrap_or("");
                if repo.is_empty() { return Err("Select a GitHub repository for the issue.".into()); }
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(repo)?;
                let created = http_json("POST", &format!("{}/repos/{owner}/{r}/issues", ctx.base_url), &h, Some(&json!({ "title": title, "body": description, "labels": input["labels"] })), "GitHub")?;
                let mut item = created.clone();
                item["repository_url"] = json!(format!("{}/repos/{repo}", ctx.base_url));
                Ok(map_issue_github(&item, ctx, repo))
            }
            "gitlab" | "gitlab-self-managed" => {
                if project.is_empty() { return Err("Select a GitLab project for the issue.".into()); }
                let h = gl_headers(ctx);
                let labels = input["labels"].as_array().map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>().join(",")).unwrap_or_default();
                let created = http_json("POST", &format!("{}/projects/{}/issues", ctx.base_url, enc(&project)), &h, Some(&json!({ "title": title, "description": description, "labels": labels })), "GitLab")?;
                let mut item = created.clone();
                item["references"] = json!({ "full": format!("{project}#{}", n(&created, "iid")) });
                Ok(map_issue_gitlab(&item, ctx))
            }
            "jira" | "jira-datacenter" => {
                if project.is_empty() { return Err("Enter a Jira project key (e.g. ATLAS).".into()); }
                let h = jira_headers(ctx);
                let mut issue_type = "Task".to_string();
                if let Ok(meta) = http_json("GET", &format!("{}/rest/api/2/issue/createmeta?projectKeys={}&expand=projects.issuetypes", ctx.base_url, enc(&project)), &h, None, "Jira") {
                    let types: Vec<String> = arr(&arr(&meta["projects"]).first().cloned().unwrap_or(json!({}))["issuetypes"]).iter().map(|t| s(t, "name")).filter(|x| !x.is_empty()).collect();
                    if let Some(t) = types.iter().find(|t| matches!(t.to_lowercase().as_str(), "task" | "story" | "issue")) { issue_type = t.clone(); }
                    else if let Some(t) = types.first() { issue_type = t.clone(); }
                }
                let mut fields = json!({ "project": { "key": project }, "summary": title, "description": description, "issuetype": { "name": issue_type } });
                if let Some(labels) = input["labels"].as_array().filter(|a| !a.is_empty()) { fields["labels"] = json!(labels); }
                let created = http_json("POST", &format!("{}/rest/api/2/issue", ctx.base_url), &h, Some(&json!({ "fields": fields })), "Jira")?;
                let key = s(&created, "key");
                if key.is_empty() { return Err("Jira did not return an issue key.".into()); }
                Ok(self.fetch_jira_issue(ctx, &key)?)
            }
            "trello" => {
                let (board_id, board_name) = parse_board_project(&project);
                if board_id.is_empty() { return Err("Enter a Trello board id (or id:name) to create a card.".into()); }
                let lists = board_lists(ctx, &board_id)?;
                let target = lists.iter().find(|l| {
                    let n = s(l, "name").to_lowercase();
                    n.contains("to do") || n.contains("todo") || n.contains("backlog") || n.contains("open")
                }).or_else(|| lists.first()).cloned();
                let Some(target) = target else { return Err("The selected Trello board has no lists.".into()); };
                let created = http_json("POST", &trello_url(ctx, "/cards", &[("idList", &s(&target, "id")), ("name", &title), ("desc", &description)])?, &[("Accept".into(), "application/json".into())], None, "Trello")?;
                let mut names = Map::new();
                names.insert(s(&target, "id"), json!(s(&target, "name")));
                Ok(map_issue_trello(&created, &board_id, &board_name, &Value::Object(names), ctx))
            }
            "azure-devops" | "azure-devops-server" => self.azure_create_issue(ctx, input, &project),
            _ => Err("This integration does not support creating issues.".into()),
        }
    }

    fn fetch_jira_issue(&self, ctx: &Ctx, key: &str) -> Result<Value, String> {
        let h = jira_headers(ctx);
        let raw = http_json("GET", &format!("{}/rest/api/2/issue/{}?fields=summary,description,status,assignee,reporter,labels,updated,created,project", ctx.base_url, enc(key)), &h, None, "Jira")?;
        Ok(map_issue_jira(&raw, ctx))
    }

    fn update_issue_status(&self, ctx: &Ctx, issue_key: &str, status: &str, project: Option<&str>) -> Result<Value, String> {
        match ctx.kind.as_str() {
            "github" | "github-enterprise" => {
                let Some(project) = project.filter(|p| !p.is_empty()) else {
                    return Err("Repository is required to update a GitHub issue state.".into());
                };
                let h = gh_headers(ctx);
                let (owner, r) = split_full_name(project)?;
                let number = issue_key.trim_start_matches('#');
                let state = if status.to_lowercase().contains("close") || status.to_lowercase().contains("done") { "closed" } else { "open" };
                let updated = http_json("PATCH", &format!("{}/repos/{owner}/{r}/issues/{number}", ctx.base_url), &h, Some(&json!({ "state": state })), "GitHub")?;
                let dt = if state == "closed" { "closed" } else { "open" };
                let assignee = arr(&updated["assignees"]).first().map(|a| s(a, "login"));
                let labels: Vec<String> = arr(&updated["labels"]).iter().map(|l| s(l, "name")).filter(|x| !x.is_empty()).collect();
                Ok(json!({
                    "id": format!("{}:{}", ctx.id, updated["id"].map_id()),
                    "key": format!("#{}", n(&updated, "number")), "number": n(&updated, "number"), "title": s(&updated, "title"), "description": s(&updated, "body"),
                    "status": s(&updated, "state"), "state": dt, "assignee": assignee.filter(|x| !x.is_empty()), "author": s(&updated["user"], "login"),
                    "labels": labels, "url": s(&updated, "html_url"), "project": project, "providerId": ctx.id, "providerKind": ctx.kind,
                    "updatedAt": s(&updated, "updated_at"), "createdAt": s(&updated, "created_at")
                }))
            }
            "gitlab" | "gitlab-self-managed" => {
                let Some(project) = project.filter(|p| !p.is_empty()) else {
                    return Err("Project is required to update a GitLab issue.".into());
                };
                let h = gl_headers(ctx);
                let iid = issue_key.trim_start_matches('#');
                let closed = status.to_lowercase().contains("close") || status.to_lowercase().contains("done");
                let updated = http_json("PUT", &format!("{}/projects/{}/issues/{iid}", ctx.base_url, enc(project)), &h, Some(&json!({ "state_event": if closed { "close" } else { "reopen" } })), "GitLab")?;
                let mut item = updated.clone();
                item["references"] = json!({ "full": format!("{project}#{}", n(&updated, "iid")) });
                Ok(map_issue_gitlab(&item, ctx))
            }
            "jira" | "jira-datacenter" => {
                let h = jira_headers(ctx);
                let transitions = http_json("GET", &format!("{}/rest/api/2/issue/{}/transitions", ctx.base_url, enc(issue_key)), &h, None, "Jira")?;
                let available: Vec<(String, String, String)> = arr(&transitions["transitions"]).iter().map(|t| (s(t, "id"), s(t, "name"), s(&t["to"], "name"))).collect();
                let wanted = status.trim().to_lowercase();
                let Some(m) = available.iter().find(|(_, name, to)| to.to_lowercase() == wanted || name.to_lowercase() == wanted) else {
                    let names: Vec<String> = available.iter().map(|(_, name, to)| if to.is_empty() { name.clone() } else { to.clone() }).collect();
                    return Err(format!("Jira has no transition to \"{status}\". Available: {}.", if names.is_empty() { "none".into() } else { names.join(", ") }));
                };
                let _ = http_json("POST", &format!("{}/rest/api/2/issue/{}/transitions", ctx.base_url, enc(issue_key)), &h, Some(&json!({ "transition": { "id": m.0 } })), "Jira")?;
                self.fetch_jira_issue(ctx, issue_key)
            }
            "trello" => {
                let card_id = issue_key.rsplit(':').next().unwrap_or(issue_key);
                let card = http_json("GET", &trello_url(ctx, &format!("/cards/{}", enc(card_id)), &[("fields", "id,name,desc,idList,idBoard,closed,shortUrl,shortLink,dateLastActivity,idShort")])?, &[("Accept".into(), "application/json".into())], None, "Trello")?;
                let board_id = s(&card, "idBoard");
                let lists = board_lists(ctx, &board_id)?;
                let Some(target) = lists.iter().find(|l| s(l, "id") == status || s(l, "name").to_lowercase() == status.to_lowercase()).cloned() else {
                    let names: Vec<String> = lists.iter().map(|l| s(l, "name")).collect();
                    return Err(format!("Trello list \"{status}\" was not found. Available lists: {}", names.join(", ")));
                };
                let updated = http_json("PUT", &trello_url(ctx, &format!("/cards/{}", enc(card_id)), &[("idList", &s(&target, "id"))])?, &[("Accept".into(), "application/json".into())], None, "Trello")?;
                let mut names = Map::new();
                names.insert(s(&target, "id"), json!(s(&target, "name")));
                Ok(map_issue_trello(&updated, &board_id, &board_id, &Value::Object(names), ctx))
            }
            "azure-devops" | "azure-devops-server" => self.azure_update_issue(ctx, issue_key, status, project.unwrap_or("")),
            _ => Err("This integration does not support updating issue status.".into()),
        }
    }

    // ===================== Bitbucket Cloud =====================
    fn bb_cloud_list_prs(&self, ctx: &Ctx, repo: &str, state: &str, search: &str) -> Result<Value, String> {
        let h = bb_headers(ctx);
        let mut raws: Vec<(Value, String)> = Vec::new();
        if !repo.is_empty() {
            let (owner, slug) = split_full_name(repo)?;
            let want_states: Vec<&str> = match state {
                "all" => vec!["OPEN", "MERGED", "DECLINED", "SUPERSEDED"],
                "merged" => vec!["MERGED"],
                "closed" => vec!["DECLINED", "SUPERSEDED"],
                _ => vec!["OPEN"],
            };
            for st in &want_states {
                let url = format!("{}/repositories/{}/{}/pullrequests?state={st}&pagelen=50&sort=-updated_on", ctx.base_url, enc(&owner), enc(&slug));
                if let Ok(res) = http_json("GET", &url, &h, None, "Bitbucket") {
                    for p in arr(&res["values"]) {
                        if state == "closed" && s(&p, "state").eq_ignore_ascii_case("MERGED") { continue; }
                        if state == "merged" && !s(&p, "state").eq_ignore_ascii_case("MERGED") { continue; }
                        raws.push((p, repo.to_string()));
                    }
                } else if want_states.len() == 1 {
                    return http_json("GET", &url, &h, None, "Bitbucket").map(|_| json!([]));
                }
            }
        } else {
            let who = ctx.username();
            if who.is_empty() {
                return Err("Choose a Bitbucket Cloud repository, or set your workspace slug in the integration username field, to list pull requests.".into());
            }
            let res = http_json("GET", &format!("{}/pullrequests/{}?pagelen=50", ctx.base_url, enc(&who)), &h, None, "Bitbucket")?;
            for p in arr(&res["values"]) {
                let full = s(&p["repository"], "full_name");
                raws.push((p, full));
            }
        }
        let needle = search.to_lowercase();
        let mut out: Vec<Value> = Vec::new();
        for (p, full) in raws {
            let pr = map_pr_bitbucket(&p, &full, ctx);
            if needle.is_empty() || s(&pr, "title").to_lowercase().contains(&needle) || s(&pr, "author").to_lowercase().contains(&needle) {
                out.push(pr);
            }
        }
        Ok(Value::Array(out))
    }

    fn bb_cloud_get_pr(&self, ctx: &Ctx, repo: &str, number: i64) -> Result<Value, String> {
        let (owner, slug) = split_full_name(repo)?;
        let h = bb_headers(ctx);
        let base = format!("{}/repositories/{}/{}/pullrequests/{number}", ctx.base_url, enc(&owner), enc(&slug));
        let pr = http_json("GET", &base, &h, None, "Bitbucket")?;
        let mut out = map_pr_bitbucket(&pr, repo, ctx);
        let comments_res = http_json("GET", &format!("{base}/comments?pagelen=100"), &h, None, "Bitbucket").unwrap_or_else(|_| json!({}));
        let mapped_comments: Vec<Value> = arr(&comments_res["values"]).iter().map(|c| json!({
            "id": c["id"].map_id(),
            "author": if !s(&c["user"], "display_name").is_empty() { s(&c["user"], "display_name") } else { s(&c["user"], "nickname") },
            "body": s(&c["content"], "raw"),
            "createdAt": s(&c, "created_on")
        })).collect();
        let commits_res = http_json("GET", &format!("{base}/commits?pagelen=50"), &h, None, "Bitbucket").unwrap_or_else(|_| json!({}));
        let mapped_commits: Vec<Value> = arr(&commits_res["values"]).iter().map(|c| {
            let raw_author = s(&c["author"], "raw");
            let author = raw_author.split('<').next().unwrap_or("").trim().to_string();
            let who = if !author.is_empty() { author } else { s(&c["author"], "user") };
            json!({ "sha": s(c, "hash"), "message": s(c, "message"), "author": who })
        }).collect();
        let diffstat = http_json("GET", &format!("{base}/diffstat?pagelen=100"), &h, None, "Bitbucket").unwrap_or_else(|_| json!({}));
        let mapped_files: Vec<Value> = arr(&diffstat["values"]).iter().map(|d| {
            let oldp = s(&d["old"], "path");
            let newp = s(&d["new"], "path");
            let path = if newp.is_empty() { oldp.clone() } else { newp };
            let kind = match s(d, "status").as_str() { "added" => "added", "removed" => "deleted", "renamed" => "renamed", _ => "modified" };
            json!({
                "path": path, "origPath": if !oldp.is_empty() && oldp != path { json!(oldp) } else { Value::Null }, "kind": kind,
                "indexStatus": "M", "worktreeStatus": ".", "staged": false, "unstaged": false, "conflicted": false,
                "additions": n(d, "lines_added"), "deletions": n(d, "lines_removed")
            })
        }).collect();
        let mut reviews: Vec<Value> = Vec::new();
        for part in arr(&pr["participants"]) {
            let st_raw = s(&part, "state").to_lowercase();
            let st = if part["approved"].as_bool().unwrap_or(false) || st_raw == "approved" { "APPROVED" } else if st_raw == "changes_requested" { "CHANGES_REQUESTED" } else { continue };
            let who = if !s(&part["user"], "display_name").is_empty() { s(&part["user"], "display_name") } else { s(&part["user"], "nickname") };
            reviews.push(json!({ "id": format!("participant-{}", s(&part["user"], "uuid")), "author": who, "state": st, "body": Value::Null, "submittedAt": s(&part, "participated_on") }));
        }
        out["comments"] = json!(mapped_comments);
        out["reviews"] = json!(reviews);
        out["commits"] = json!(mapped_commits);
        out["files"] = json!(mapped_files);
        out["headSha"] = json!(s(&pr["source"]["commit"], "hash"));
        out["baseSha"] = json!(s(&pr["destination"]["commit"], "hash"));
        Ok(out)
    }

    fn bb_cloud_review(&self, ctx: &Ctx, repo: &str, number: i64, event: &str, body: Option<&str>) -> Result<Value, String> {
        let (owner, slug) = split_full_name(repo)?;
        let h = bb_headers(ctx);
        let base = format!("{}/repositories/{}/{}/pullrequests/{number}", ctx.base_url, enc(&owner), enc(&slug));
        match event {
            "approve" => {
                let _ = http_json("POST", &format!("{base}/approve"), &h, None, "Bitbucket")?;
                Ok(json!({ "id": format!("approve-{}", now_ms()), "author": "You", "state": "APPROVED", "body": body, "submittedAt": now_iso() }))
            }
            "request-changes" => {
                let msg = match body.map(|b| b.trim()).filter(|b| !b.is_empty()) {
                    Some(b) => format!("Changes requested:\n\n{b}"),
                    None => "Changes requested.".to_string(),
                };
                let _ = http_json("POST", &format!("{base}/request-changes"), &h, Some(&json!({ "content": { "raw": msg } })), "Bitbucket")?;
                Ok(json!({ "id": format!("changes-{}", now_ms()), "author": "You", "state": "CHANGES_REQUESTED", "body": body, "submittedAt": now_iso() }))
            }
            _ => {
                let c = http_json("POST", &format!("{base}/comments"), &h, Some(&json!({ "content": { "raw": body.unwrap_or("") } })), "Bitbucket")?;
                Ok(json!({ "id": c["id"].map_id(), "author": s(&c["user"], "display_name"), "state": "COMMENTED", "body": body, "submittedAt": s(&c, "created_on") }))
            }
        }
    }

    fn bb_cloud_merge(&self, ctx: &Ctx, repo: &str, number: i64, method: Option<&str>) -> Result<Value, String> {
        let (owner, slug) = split_full_name(repo)?;
        let h = bb_headers(ctx);
        let strategy = match method {
            Some("squash") => "squash",
            Some("rebase") => "fast_forward",
            _ => "merge_commit",
        };
        let res = http_json(
            "POST",
            &format!("{}/repositories/{}/{}/pullrequests/{number}/merge", ctx.base_url, enc(&owner), enc(&slug)),
            &h,
            Some(&json!({ "merge_strategy": strategy, "close_source_branch": true, "message": format!("Merged pull request #{number} with atlasgit") })),
            "Bitbucket",
        )?;
        let merged = res["merge_commit"].is_object()
            || s(&res, "state").eq_ignore_ascii_case("MERGED")
            || res.as_object().map(|o| o.is_empty()).unwrap_or(false);
        if !merged {
            let msg = if s(&res, "message").is_empty() { "unknown provider response".to_string() } else { s(&res, "message") };
            return Err(format!("Bitbucket did not merge the pull request: {msg}"));
        }
        Ok(json!({ "merged": true, "message": format!("Pull request #{number} merged") }))
    }

    // ===================== Bitbucket Data Center =====================
    fn bb_dc_list_repos(&self, ctx: &Ctx) -> Result<Value, String> {
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let mut out: Vec<Value> = Vec::new();
        let mut start = 0i64;
        for _ in 0..5 {
            let url = format!("{api}/repos?limit=100&start={start}");
            let res = http_json("GET", &url, &h, None, "Bitbucket Data Center")?;
            let vals = arr(&res["values"]);
            let count = vals.len();
            out.extend(vals.iter().map(|r| map_repo_bitbucket_dc(r, ctx)));
            if res["isLastPage"].as_bool().unwrap_or(true) || count == 0 { break; }
            start += count as i64;
        }
        Ok(Value::Array(out))
    }

    fn bb_dc_list_prs(&self, ctx: &Ctx, repo: &str, state: &str, search: &str) -> Result<Value, String> {
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let mut raws: Vec<(Value, String)> = Vec::new();
        if !repo.is_empty() {
            let (project, repository) = split_full_name(repo)?;
            let st = match state { "all" => "ALL", "merged" => "MERGED", "closed" => "DECLINED", _ => "OPEN" };
            let url = format!("{api}/projects/{}/repos/{}/pull-requests?state={st}&limit=100", enc(&project), enc(&repository));
            let res = http_json("GET", &url, &h, None, "Bitbucket Data Center")?;
            for p in arr(&res["values"]) {
                if state == "closed" && s(&p, "state").eq_ignore_ascii_case("MERGED") { continue; }
                if state == "merged" && !s(&p, "state").eq_ignore_ascii_case("MERGED") { continue; }
                raws.push((p, repo.to_string()));
            }
        } else {
            let res = http_json("GET", &format!("{api}/inbox/pull-requests?role=REVIEWER&limit=100"), &h, None, "Bitbucket Data Center").unwrap_or_else(|_| json!({}));
            for p in arr(&res["values"]) {
                let pstate = s(&p, "state").to_uppercase();
                let keep = match state { "all" => true, "merged" => pstate == "MERGED", "closed" => pstate == "DECLINED", _ => pstate == "OPEN" || pstate.is_empty() };
                if keep { raws.push((p, String::new())); }
            }
        }
        let needle = search.to_lowercase();
        let mut out: Vec<Value> = Vec::new();
        for (p, fallback) in raws {
            let pr = map_pr_bitbucket_dc(&p, &fallback, ctx);
            if needle.is_empty() || s(&pr, "title").to_lowercase().contains(&needle) || s(&pr, "author").to_lowercase().contains(&needle) {
                out.push(pr);
            }
        }
        Ok(Value::Array(out))
    }

    fn bb_dc_get_pr(&self, ctx: &Ctx, repo: &str, number: i64) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let pr_base = format!("{api}/projects/{}/repos/{}/pull-requests/{number}", enc(&project), enc(&repository));
        let pr = http_json("GET", &pr_base, &h, None, "Bitbucket Data Center")?;
        let mut out = map_pr_bitbucket_dc(&pr, repo, ctx);
        let acts = http_json("GET", &format!("{pr_base}/activities?limit=100"), &h, None, "Bitbucket Data Center").unwrap_or_else(|_| json!({}));
        let mut comments: Vec<Value> = Vec::new();
        let mut reviews: Vec<Value> = Vec::new();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for a in arr(&acts["values"]) {
            let action = s(&a, "action").to_uppercase();
            match action.as_str() {
                "COMMENTED" => {
                    if let Some(c) = map_bbdc_comment(&a["comment"]) {
                        if seen.insert(s(&c, "id")) { comments.push(c); }
                    }
                    for raw_c in arr(&a["commentComments"]) {
                        if let Some(c) = map_bbdc_comment(&raw_c) {
                            if seen.insert(s(&c, "id")) { comments.push(c); }
                        }
                    }
                }
                "APPROVED" => {
                    let who = first_nonempty(&[s(&a["user"], "displayName"), s(&a["user"], "name"), "Reviewer".into()]);
                    reviews.push(json!({ "id": format!("activity-{}", a["id"].map_id()), "author": who, "state": "APPROVED", "body": Value::Null, "submittedAt": ms_to_iso(a["createdDate"].as_i64().unwrap_or(0)) }));
                }
                "NEEDS_WORK" => {
                    let who = first_nonempty(&[s(&a["user"], "displayName"), s(&a["user"], "name"), "Reviewer".into()]);
                    reviews.push(json!({ "id": format!("activity-{}", a["id"].map_id()), "author": who, "state": "CHANGES_REQUESTED", "body": Value::Null, "submittedAt": ms_to_iso(a["createdDate"].as_i64().unwrap_or(0)) }));
                }
                _ => {}
            }
        }
        if comments.is_empty() {
            if let Ok(list) = http_json("GET", &format!("{pr_base}/comments?limit=100"), &h, None, "Bitbucket Data Center") {
                for raw_c in arr(&list["values"]) {
                    if let Some(c) = map_bbdc_comment(&raw_c) {
                        if seen.insert(s(&c, "id")) { comments.push(c); }
                    }
                }
            }
        }
        for r in arr(&pr["reviewers"]) {
            let status = s(&r, "status").to_uppercase();
            let st = if r["approved"].as_bool().unwrap_or(false) || status == "APPROVED" { "APPROVED" } else if status == "NEEDS_WORK" { "CHANGES_REQUESTED" } else { continue };
            let who = first_nonempty(&[s(&r["user"], "displayName"), s(&r["user"], "name"), "Reviewer".into()]);
            let id = if !s(&r["user"], "name").is_empty() { s(&r["user"], "name") } else { who.clone() };
            reviews.push(json!({ "id": format!("reviewer-{id}"), "author": who, "state": st, "body": Value::Null }));
        }
        let commits = http_json("GET", &format!("{pr_base}/commits?limit=50"), &h, None, "Bitbucket Data Center").unwrap_or_else(|_| json!({}));
        let mapped_commits: Vec<Value> = arr(&commits["values"]).iter().map(|c| {
            let who = first_nonempty(&[s(&c["author"], "displayName"), s(&c["author"], "name"), s(&c["author"], "emailAddress")]);
            json!({ "sha": s(c, "id"), "message": s(c, "message"), "author": who })
        }).collect();
        let changes = http_json("GET", &format!("{pr_base}/changes?limit=100"), &h, None, "Bitbucket Data Center").unwrap_or_else(|_| json!({}));
        let mapped_files: Vec<Value> = arr(&changes["values"]).iter().map(|c| {
            let t = s(c, "type").to_uppercase();
            let kind = match t.as_str() { "ADD" => "added", "DELETE" => "deleted", "MOVE" | "COPY" => "renamed", _ => "modified" };
            let path = s(&c["path"], "toString");
            let src = s(&c["srcPath"], "toString");
            json!({
                "path": path, "origPath": if !src.is_empty() && src != s(&c["path"], "toString") { json!(src) } else { Value::Null },
                "kind": kind, "indexStatus": "M", "worktreeStatus": ".", "staged": false, "unstaged": false, "conflicted": false,
                "additions": 0, "deletions": 0
            })
        }).collect();
        out["comments"] = json!(comments);
        out["reviews"] = json!(reviews);
        out["commits"] = json!(mapped_commits);
        out["files"] = json!(mapped_files);
        out["headSha"] = json!(s(&pr["fromRef"], "latestCommit"));
        out["baseSha"] = json!(s(&pr["toRef"], "latestCommit"));
        Ok(out)
    }

    fn bb_dc_create_pr(&self, ctx: &Ctx, input: &Value) -> Result<Value, String> {
        let repo = s(input, "repoFullName");
        let (project, repository) = split_full_name(&repo)?;
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let repo_ref = json!({ "slug": repository, "project": { "key": project } });
        let body = json!({
            "title": s(input, "title"),
            "description": s(input, "description"),
            "fromRef": { "id": format!("refs/heads/{}", s(input, "sourceBranch")), "repository": repo_ref },
            "toRef": { "id": format!("refs/heads/{}", s(input, "targetBranch")), "repository": repo_ref },
        });
        let created = http_json("POST", &format!("{api}/projects/{}/repos/{}/pull-requests", enc(&project), enc(&repository)), &h, Some(&body), "Bitbucket Data Center")?;
        Ok(map_pr_bitbucket_dc(&created, &repo, ctx))
    }

    fn bb_dc_comment(&self, ctx: &Ctx, repo: &str, number: i64, body: &str) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let c = http_json("POST", &format!("{api}/projects/{}/repos/{}/pull-requests/{number}/comments", enc(&project), enc(&repository)), &h, Some(&json!({ "text": body })), "Bitbucket Data Center")?;
        Ok(map_bbdc_comment(&c).unwrap_or_else(|| json!({ "id": c["id"].map_id(), "author": "You", "body": body, "createdAt": now_iso() })))
    }

    fn bb_dc_review(&self, ctx: &Ctx, repo: &str, number: i64, event: &str, body: Option<&str>) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let pr_base = format!("{api}/projects/{}/repos/{}/pull-requests/{number}", enc(&project), enc(&repository));
        match event {
            "approve" => {
                let _ = http_json("POST", &format!("{pr_base}/approve"), &h, None, "Bitbucket Data Center")?;
                Ok(json!({ "id": format!("approve-{}", now_ms()), "author": "You", "state": "APPROVED", "body": body, "submittedAt": now_iso() }))
            }
            "request-changes" => {
                let _ = http_json("POST", &format!("{pr_base}/needs-work"), &h, None, "Bitbucket Data Center")?;
                if let Some(b) = body.map(|x| x.trim()).filter(|x| !x.is_empty()) {
                    let _ = http_json("POST", &format!("{pr_base}/comments"), &h, Some(&json!({ "text": b })), "Bitbucket Data Center");
                }
                Ok(json!({ "id": format!("changes-{}", now_ms()), "author": "You", "state": "CHANGES_REQUESTED", "body": body, "submittedAt": now_iso() }))
            }
            _ => {
                let c = http_json("POST", &format!("{pr_base}/comments"), &h, Some(&json!({ "text": body.unwrap_or("") })), "Bitbucket Data Center")?;
                let mut out = map_bbdc_comment(&c).unwrap_or_else(|| json!({ "id": c["id"].map_id(), "author": "You", "body": body, "createdAt": now_iso() }));
                out["state"] = json!("COMMENTED");
                out["body"] = json!(body);
                Ok(out)
            }
        }
    }

    fn bb_dc_merge(&self, ctx: &Ctx, repo: &str, number: i64, method: Option<&str>) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let api = bbdc_api(ctx);
        let h = bb_headers(ctx);
        let pr_base = format!("{api}/projects/{}/repos/{}/pull-requests/{number}", enc(&project), enc(&repository));
        let pr = http_json("GET", &pr_base, &h, None, "Bitbucket Data Center")?;
        let version = pr["version"].as_i64().unwrap_or(0);
        let strategy = if method == Some("squash") { "squash" } else { "no-ff" };
        let _ = http_json("POST", &format!("{pr_base}/merge?version={version}"), &h, Some(&json!({ "strategyId": strategy, "autoSubject": true })), "Bitbucket Data Center")?;
        Ok(json!({ "merged": true, "message": format!("Pull request #{number} merged") }))
    }

    // ===================== Azure DevOps =====================
    fn azure_list_repos(&self, ctx: &Ctx) -> Result<Value, String> {
        let h = azure_headers(ctx);
        let url = format!("{}/_apis/git/repositories?api-version=7.0", trim_slash(&ctx.base_url));
        let res = http_json("GET", &url, &h, None, "Azure DevOps")?;
        let out: Vec<Value> = arr(&res["value"]).iter().filter(|r| !s(&r["project"], "name").is_empty() && !s(r, "name").is_empty()).map(map_repo_azure).collect();
        Ok(Value::Array(out))
    }

    fn azure_list_prs(&self, ctx: &Ctx, repo: &str, state: &str, search: &str) -> Result<Value, String> {
        let h = azure_headers(ctx);
        let status = match state { "open" | "" => "active", "merged" => "completed", "closed" => "abandoned", _ => "all" };
        let mut raws: Vec<(Value, String)> = Vec::new();
        if !repo.is_empty() {
            let (project, repository) = split_full_name(repo)?;
            let url = format!("{}/pullrequests?searchCriteria.status={status}&api-version=7.0", azure_repo_api(ctx, &project, &repository));
            let res = http_json("GET", &url, &h, None, "Azure DevOps")?;
            for p in arr(&res["value"]) { raws.push((p, repo.to_string())); }
        } else {
            let org = trim_slash(&ctx.base_url);
            let org_url = format!("{org}/_apis/git/pullrequests?searchCriteria.status={status}&api-version=7.0");
            match http_json("GET", &org_url, &h, None, "Azure DevOps") {
                Ok(res) if res.get("value").is_some() => {
                    for p in arr(&res["value"]) {
                        let project = s(&p["repository"]["project"], "name");
                        let rname = s(&p["repository"], "name");
                        let full = if !project.is_empty() && !rname.is_empty() { format!("{project}/{rname}") } else { String::new() };
                        raws.push((p, full));
                    }
                }
                _ => {
                    // Organization-level listing can be unavailable; fall back to a bounded scan of repositories.
                    let repos = self.azure_list_repos(ctx)?;
                    let repo_list = arr(&repos);
                    for r in repo_list.iter().take(15) {
                        let full = s(r, "fullName");
                        if let Ok((project, repository)) = split_full_name(&full) {
                            let url = format!("{}/pullrequests?searchCriteria.status={status}&api-version=7.0", azure_repo_api(ctx, &project, &repository));
                            if let Ok(res) = http_json("GET", &url, &h, None, "Azure DevOps") {
                                for p in arr(&res["value"]) { raws.push((p, full.clone())); }
                            }
                        }
                    }
                }
            }
        }
        let needle = search.to_lowercase();
        let mut out: Vec<Value> = Vec::new();
        for (p, full) in raws {
            let pr = map_pr_azure(&p, &full, ctx);
            if needle.is_empty() || s(&pr, "title").to_lowercase().contains(&needle) || s(&pr, "author").to_lowercase().contains(&needle) {
                out.push(pr);
            }
        }
        Ok(Value::Array(out))
    }

    fn azure_get_pr(&self, ctx: &Ctx, repo: &str, number: i64) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let base = azure_repo_api(ctx, &project, &repository);
        let h = azure_headers(ctx);
        let pr = http_json("GET", &format!("{base}/pullrequests/{number}?api-version=7.0"), &h, None, "Azure DevOps")?;
        let mut mapped_pr = pr.clone();
        if mapped_pr.get("repository").is_none() || mapped_pr["repository"].is_null() {
            mapped_pr["repository"] = json!({ "name": repository, "project": { "name": project } });
        }
        let mut out = map_pr_azure(&mapped_pr, repo, ctx);
        let threads = http_json("GET", &format!("{base}/pullRequests/{number}/threads?api-version=7.0"), &h, None, "Azure DevOps").unwrap_or_else(|_| json!({}));
        let mut comments: Vec<Value> = Vec::new();
        for t in arr(&threads["value"]) {
            for c in arr(&t["comments"]) {
                if c["isDeleted"].as_bool().unwrap_or(false) || s(&c, "commentType").eq_ignore_ascii_case("system") { continue; }
                comments.push(json!({
                    "id": c["id"].map_id(), "author": s(&c["author"], "displayName"), "body": s(&c, "content"),
                    "createdAt": if s(&c, "publishedDate").is_empty() { now_iso() } else { s(&c, "publishedDate") }
                }));
            }
        }
        let reviews: Vec<Value> = arr(&pr["reviewers"]).iter().map(|r| {
            let vote = r["vote"].as_i64().unwrap_or(0);
            let st = match vote { 10 | 5 => "APPROVED", -5 | -10 => "CHANGES_REQUESTED", _ => "PENDING" };
            let who = first_nonempty(&[s(r, "displayName"), s(r, "uniqueName"), "Reviewer".into()]);
            json!({ "id": if !s(r, "id").is_empty() { s(r, "id") } else { who.clone() }, "author": who, "state": st, "body": Value::Null })
        }).collect();
        let commits = http_json("GET", &format!("{base}/pullRequests/{number}/commits?api-version=7.0"), &h, None, "Azure DevOps").unwrap_or_else(|_| json!({}));
        let mapped_commits: Vec<Value> = arr(&commits["value"]).iter().map(|c| {
            let who = first_nonempty(&[s(&c["author"], "name"), s(&c["author"], "email")]);
            json!({ "sha": s(c, "commitId"), "message": s(c, "comment"), "author": who })
        }).collect();
        let mut mapped_files: Vec<Value> = Vec::new();
        if let Ok(iters) = http_json("GET", &format!("{base}/pullRequests/{number}/iterations?api-version=7.0"), &h, None, "Azure DevOps") {
            if let Some(last) = arr(&iters["value"]).last() {
                let iter_id = last["id"].as_i64().unwrap_or(1);
                if let Ok(changes) = http_json("GET", &format!("{base}/pullRequests/{number}/iterations/{iter_id}/changes?api-version=7.0"), &h, None, "Azure DevOps") {
                    let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
                    for entry in arr(&changes["changeEntries"]) {
                        if entry["item"]["gitObjectType"].as_str() != Some("blob") { continue; }
                        let raw_path = s(&entry["item"], "path");
                        let path = raw_path.trim_start_matches('/').to_string();
                        if path.is_empty() || !seen.insert(path.clone()) { continue; }
                        let ct = s(&entry, "changeType").to_lowercase();
                        let kind = if ct.contains("rename") { "renamed" } else if ct.contains("delete") { "deleted" } else if ct.split(',').any(|p| p.trim() == "add") { "added" } else { "modified" };
                        mapped_files.push(json!({
                            "path": path, "origPath": Value::Null, "kind": kind,
                            "indexStatus": "M", "worktreeStatus": ".", "staged": false, "unstaged": false, "conflicted": false,
                            "additions": 0, "deletions": 0
                        }));
                    }
                }
            }
        }
        out["comments"] = json!(comments);
        out["reviews"] = json!(reviews);
        out["commits"] = json!(mapped_commits);
        out["files"] = json!(mapped_files);
        out["headSha"] = json!(s(&pr["lastMergeSourceCommit"], "commitId"));
        out["baseSha"] = json!(s(&pr["lastMergeTargetCommit"], "commitId"));
        Ok(out)
    }

    fn azure_create_pr(&self, ctx: &Ctx, input: &Value) -> Result<Value, String> {
        let repo = s(input, "repoFullName");
        let (project, repository) = split_full_name(&repo)?;
        let base = azure_repo_api(ctx, &project, &repository);
        let h = azure_headers(ctx);
        let body = json!({
            "sourceRefName": format!("refs/heads/{}", s(input, "sourceBranch")),
            "targetRefName": format!("refs/heads/{}", s(input, "targetBranch")),
            "title": s(input, "title"),
            "description": s(input, "description"),
            "isDraft": input["draft"].as_bool().unwrap_or(false)
        });
        let mut created = http_json("POST", &format!("{base}/pullrequests?api-version=7.0"), &h, Some(&body), "Azure DevOps")?;
        if created.get("repository").is_none() || created["repository"].is_null() {
            created["repository"] = json!({ "name": repository, "project": { "name": project } });
        }
        Ok(map_pr_azure(&created, &repo, ctx))
    }

    fn azure_comment(&self, ctx: &Ctx, repo: &str, number: i64, body: &str) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let base = azure_repo_api(ctx, &project, &repository);
        let h = azure_headers(ctx);
        let thread = http_json(
            "POST",
            &format!("{base}/pullRequests/{number}/threads?api-version=7.0"),
            &h,
            Some(&json!({ "comments": [{ "parentCommentId": 0, "content": body, "commentType": 1 }], "status": "active" })),
            "Azure DevOps",
        )?;
        let c = arr(&thread["comments"]).into_iter().next().unwrap_or_else(|| json!({}));
        let who = first_nonempty(&[s(&c["author"], "displayName"), "You".into()]);
        Ok(json!({
            "id": if c["id"].is_null() { format!("comment-{}", now_ms()) } else { c["id"].map_id() },
            "author": who, "body": if s(&c, "content").is_empty() { body.to_string() } else { s(&c, "content") },
            "createdAt": if s(&c, "publishedDate").is_empty() { now_iso() } else { s(&c, "publishedDate") }
        }))
    }

    fn azure_review(&self, ctx: &Ctx, repo: &str, number: i64, event: &str, body: Option<&str>) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let base = azure_repo_api(ctx, &project, &repository);
        let h = azure_headers(ctx);
        if event == "comment" {
            let mut c = self.azure_comment(ctx, repo, number, body.unwrap_or(""))?;
            c["state"] = json!("COMMENTED");
            c["body"] = json!(body);
            return Ok(c);
        }
        let vote: i64 = match event { "approve" => 10, "request-changes" => -5, "reset" => 0, _ => return Err(format!("Unknown Azure DevOps review event: {event}")) };
        let mut user_id = ctx.extra("userId");
        if user_id.is_empty() {
            let me = http_json("GET", &format!("{}/_apis/connectionData?api-version=7.0", trim_slash(&ctx.base_url)), &h, None, "Azure DevOps")?;
            user_id = s(&me["authenticatedUser"], "id");
        }
        if user_id.is_empty() { return Err("Could not determine your Azure DevOps user id for review voting. Reconnect the integration and try again.".into()); }
        let resp = http_json("PUT", &format!("{base}/pullRequests/{number}/reviewers/{}?api-version=7.0", enc(&user_id)), &h, Some(&json!({ "vote": vote })), "Azure DevOps")?;
        if event == "request-changes" {
            if let Some(b) = body.map(|x| x.trim()).filter(|x| !x.is_empty()) {
                let _ = self.azure_comment(ctx, repo, number, &format!("Changes requested:\n\n{b}"));
            }
        }
        let state = match vote { 10 | 5 => "APPROVED", -5 | -10 => "CHANGES_REQUESTED", _ => "PENDING" };
        let who = first_nonempty(&[s(&resp, "displayName"), s(&resp, "uniqueName"), "You".into()]);
        Ok(json!({
            "id": if !s(&resp, "id").is_empty() { s(&resp, "id") } else { format!("vote-{user_id}") },
            "author": who, "state": state, "body": body, "submittedAt": now_iso()
        }))
    }

    fn azure_merge(&self, ctx: &Ctx, repo: &str, number: i64, method: Option<&str>) -> Result<Value, String> {
        let (project, repository) = split_full_name(repo)?;
        let base = azure_repo_api(ctx, &project, &repository);
        let h = azure_headers(ctx);
        let pr = http_json("GET", &format!("{base}/pullrequests/{number}?api-version=7.0"), &h, None, "Azure DevOps")?;
        if s(&pr, "status").eq_ignore_ascii_case("completed") {
            return Ok(json!({ "merged": true, "message": format!("Pull request #{number} is already completed") }));
        }
        let source_sha = s(&pr["lastMergeSourceCommit"], "commitId");
        if source_sha.is_empty() { return Err("Azure DevOps pull request has no source commit to merge.".into()); }
        let strategy = match method { Some("squash") => "squash", Some("rebase") => "rebase", _ => "noFastForward" };
        let body = json!({
            "status": "completed",
            "lastMergeSourceCommit": { "commitId": source_sha },
            "completionOptions": { "mergeStrategy": strategy, "deleteSourceBranch": true, "bypassPolicy": false }
        });
        let res = http_json("PATCH", &format!("{base}/pullrequests/{number}?api-version=7.0"), &h, Some(&body), "Azure DevOps")?;
        let merged = s(&res, "status").eq_ignore_ascii_case("completed") || res["merged"].as_bool().unwrap_or(false);
        if !merged {
            let status = if s(&res, "status").is_empty() { "unknown".to_string() } else { s(&res, "status") };
            return Err(format!("Azure DevOps did not complete the merge (status: {status})."));
        }
        Ok(json!({ "merged": true, "message": format!("Pull request #{number} merged") }))
    }

    fn azure_list_issues(&self, ctx: &Ctx, project: &str, search: &str) -> Result<Value, String> {
        if project.is_empty() { return Err("Enter an Azure DevOps project name to list work items.".into()); }
        let h = azure_headers(ctx);
        let project_api = azure_project_api(ctx, project);
        let org = trim_slash(&ctx.base_url);
        let mut where_clauses = vec![
            format!("[System.TeamProject] = '{}'", project.replace('\'', "''")),
            "[System.State] <> 'Closed'".to_string(),
            "[System.State] <> 'Removed'".to_string(),
        ];
        if !search.is_empty() {
            where_clauses.push(format!("[System.Title] CONTAINS '{}'", search.replace('\'', "''")));
        }
        let wiql = format!("SELECT [System.Id] FROM WorkItems WHERE {} ORDER BY [System.ChangedDate] DESC", where_clauses.join(" AND "));
        let res = http_json("POST", &format!("{project_api}/_apis/wit/wiql?api-version=7.0"), &h, Some(&json!({ "query": wiql })), "Azure DevOps")?;
        let ids: Vec<String> = arr(&res["workItems"]).iter().filter_map(|w| w["id"].as_i64().map(|x| x.to_string())).take(200).collect();
        if ids.is_empty() { return Ok(json!([])); }
        let fields = "System.Id,System.TeamProject,System.Title,System.Description,System.State,System.AssignedTo,System.CreatedBy,System.CreatedDate,System.ChangedDate,System.Tags";
        let batch_url = format!("{org}/_apis/wit/workitems?ids={}&fields={fields}&api-version=7.0", ids.join(","));
        let items = match http_json("GET", &batch_url, &h, None, "Azure DevOps") {
            Ok(v) => v,
            Err(_) => http_json("GET", &format!("{project_api}/_apis/wit/workitems?ids={}&fields={fields}&api-version=7.0", ids.join(",")), &h, None, "Azure DevOps")?,
        };
        let mut out: Vec<Value> = arr(&items["value"]).iter().map(|w| map_issue_azure(w, project, ctx)).collect();
        let needle = search.to_lowercase();
        if !needle.is_empty() {
            out.retain(|i| s(i, "title").to_lowercase().contains(&needle) || s(i, "description").to_lowercase().contains(&needle));
        }
        Ok(Value::Array(out))
    }

    fn azure_create_issue(&self, ctx: &Ctx, input: &Value, project: &str) -> Result<Value, String> {
        if project.is_empty() { return Err("Enter an Azure DevOps project name for the work item.".into()); }
        let mut h = azure_headers(ctx);
        for (k, v) in h.iter_mut() { if k == "Content-Type" { *v = "application/json-patch+json".into(); } }
        let mut ops = vec![
            json!({ "op": "add", "path": "/fields/System.Title", "value": s(input, "title") }),
            json!({ "op": "add", "path": "/fields/System.Description", "value": s(input, "description") }),
        ];
        if let Some(tags) = input["labels"].as_array().filter(|a| !a.is_empty()) {
            let joined = tags.iter().filter_map(|x| x.as_str()).filter(|x| !x.is_empty()).collect::<Vec<_>>().join("; ");
            if !joined.is_empty() { ops.push(json!({ "op": "add", "path": "/fields/System.Tags", "value": joined })); }
        }
        let created = http_json("POST", &format!("{}/_apis/wit/workitems/$Task?api-version=7.0", azure_project_api(ctx, project)), &h, Some(&Value::Array(ops)), "Azure DevOps")?;
        if created.get("id").is_none() { return Err("Azure DevOps did not return the created work item.".into()); }
        Ok(map_issue_azure(&created, project, ctx))
    }

    fn azure_update_issue(&self, ctx: &Ctx, issue_key: &str, status: &str, project: &str) -> Result<Value, String> {
        let id = issue_key.trim_start_matches('#');
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) { return Err(format!("Invalid Azure DevOps work item id: {issue_key}")); }
        let mut h = azure_headers(ctx);
        for (k, v) in h.iter_mut() { if k == "Content-Type" { *v = "application/json-patch+json".into(); } }
        let ops = json!([{ "op": "add", "path": "/fields/System.State", "value": status }]);
        let org = trim_slash(&ctx.base_url);
        let updated = http_json("PATCH", &format!("{org}/_apis/wit/workitems/{id}?api-version=7.0"), &h, Some(&ops), "Azure DevOps")?;
        let mut out = map_issue_azure(&updated, project, ctx);
        if s(&out, "title").is_empty() { out["title"] = json!(format!("Work item #{id}")); }
        out["status"] = json!(if s(&out, "status").is_empty() { status.to_string() } else { s(&out, "status") });
        Ok(out)
    }
}

fn ctx_kind_is_not_trello(config: &Value) -> bool {
    config["kind"].as_str() != Some("trello")
}

fn gh_headers(ctx: &Ctx) -> Vec<(String, String)> {
    vec![
        ("Accept".into(), "application/vnd.github+json".into()),
        ("Authorization".into(), format!("Bearer {}", ctx.token)),
        ("X-GitHub-Api-Version".into(), "2022-11-28".into()),
        ("User-Agent".into(), "atlasgit".into()),
        ("Content-Type".into(), "application/json".into()),
    ]
}

fn gh_project_headers(ctx: &Ctx) -> Vec<(String, String)> {
    let mut h = gh_headers(ctx);
    for (k, v) in &mut h {
        if k == "Accept" { *v = "application/vnd.github.inertia-preview+json".into(); }
    }
    h
}

fn github_graphql_url(ctx: &Ctx) -> String {
    if let Some(base) = ctx.base_url.strip_suffix("/api/v3") {
        format!("{base}/api/graphql")
    } else {
        format!("{}/graphql", ctx.base_url)
    }
}

fn gl_headers(ctx: &Ctx) -> Vec<(String, String)> {
    let token_header = if ctx.config["authMode"].as_str() == Some("oauth") {
        ("Authorization".into(), format!("Bearer {}", ctx.token))
    } else {
        ("PRIVATE-TOKEN".into(), ctx.token.clone())
    };
    vec![
        token_header,
        ("Accept".into(), "application/json".into()),
        ("User-Agent".into(), "atlasgit".into()),
        ("Content-Type".into(), "application/json".into()),
    ]
}

fn jira_headers(ctx: &Ctx) -> Vec<(String, String)> {
    let email = ctx.email();
    let username = ctx.username();
    let auth = if ctx.config["authMode"].as_str() == Some("oauth") {
        format!("Bearer {}", ctx.token)
    } else if ctx.kind == "jira" || !username.is_empty() {
        basic_auth(if !email.is_empty() { &email } else { &username }, &ctx.token)
    } else {
        format!("Bearer {}", ctx.token)
    };
    vec![("Authorization".into(), auth), ("Accept".into(), "application/json".into()), ("User-Agent".into(), "atlasgit".into()), ("Content-Type".into(), "application/json".into())]
}

fn bb_headers(ctx: &Ctx) -> Vec<(String, String)> {
    let auth = if ctx.config["authMode"].as_str() == Some("oauth") {
        format!("Bearer {}", ctx.token)
    } else if !ctx.username().is_empty() {
        basic_auth(&ctx.username(), &ctx.token)
    } else {
        format!("Bearer {}", ctx.token)
    };
    vec![
        ("Authorization".into(), auth),
        ("Accept".into(), "application/json".into()),
        ("Content-Type".into(), "application/json".into()),
        ("User-Agent".into(), "atlasgit".into()),
    ]
}

fn bbdc_api(ctx: &Ctx) -> String {
    let base = trim_slash(&ctx.base_url);
    if base.ends_with("/rest/api/1.0") { base } else { format!("{base}/rest/api/1.0") }
}

fn azure_headers(ctx: &Ctx) -> Vec<(String, String)> {
    vec![
        ("Authorization".into(), basic_auth("", &ctx.token)),
        ("Accept".into(), "application/json".into()),
        ("Content-Type".into(), "application/json".into()),
        ("User-Agent".into(), "atlasgit".into()),
    ]
}

fn azure_repo_api(ctx: &Ctx, project: &str, repository: &str) -> String {
    format!("{}/{}/_apis/git/repositories/{}", trim_slash(&ctx.base_url), enc(project), enc(repository))
}

fn azure_project_api(ctx: &Ctx, project: &str) -> String {
    format!("{}/{}", trim_slash(&ctx.base_url), enc(project))
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}

fn ms_to_iso(ms: i64) -> String {
    if ms <= 0 { return now_iso(); }
    chrono::DateTime::<chrono::Utc>::from_timestamp_millis(ms).map(|d| d.to_rfc3339()).unwrap_or_else(now_iso)
}

fn first_nonempty(candidates: &[String]) -> String {
    candidates.iter().find(|x| !x.trim().is_empty()).map(|x| x.trim().to_string()).unwrap_or_default()
}

fn strip_html(html: &str) -> String {
    let mut replaced = html.replace("<br>", "\n").replace("<br/>", "\n").replace("<br />", "\n").replace("<br  />", "\n");
    for tag in ["</p>", "</div>", "</li>"] {
        replaced = replaced.replace(tag, "\n");
    }
    let mut out = String::new();
    let mut in_tag = false;
    for c in replaced.chars() {
        match c {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    out.replace("&nbsp;", " ").replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"")
        .lines().map(|l| l.trim_end()).collect::<Vec<_>>().join("\n").trim().to_string()
}

fn map_bbdc_comment(c: &Value) -> Option<Value> {
    if !c.is_object() { return None; }
    let id = c["id"].map_id();
    if id.is_empty() { return None; }
    let who = first_nonempty(&[s(&c["author"], "displayName"), s(&c["author"], "name"), "Unknown".into()]);
    Some(json!({
        "id": id, "author": who, "body": s(c, "text"),
        "createdAt": ms_to_iso(c["createdDate"].as_i64().unwrap_or(0))
    }))
}

fn map_repo_bitbucket(raw: &Value) -> Value {
    let clone = arr(&raw["links"]["clone"]);
    let https = clone.iter().find(|c| s(c, "name") == "https").cloned().unwrap_or_else(|| json!({}));
    let ssh = clone.iter().find(|c| s(c, "name") == "ssh").cloned().unwrap_or_else(|| json!({}));
    let full = s(raw, "full_name");
    let owner = if !s(&raw["workspace"], "slug").is_empty() { s(&raw["workspace"], "slug") } else { full.split('/').next().unwrap_or("").to_string() };
    json!({
        "id": if !s(raw, "uuid").is_empty() { s(raw, "uuid") } else { raw["id"].map_id() },
        "fullName": full, "name": s(raw, "name"), "owner": owner,
        "cloneUrl": s(&https, "href"), "sshUrl": nullable_str(Some(s(&ssh, "href"))),
        "webUrl": s(&raw["links"]["html"], "href"),
        "defaultBranch": nullable_str(Some(s(&raw["mainbranch"], "name"))),
        "private": raw["is_private"].as_bool().unwrap_or(false),
        "description": nullable_str(Some(s(raw, "description"))),
        "avatarUrl": nullable_str(Some(s(&raw["links"]["avatar"], "href")))
    })
}

fn map_repo_bitbucket_dc(raw: &Value, ctx: &Ctx) -> Value {
    let project = &raw["project"];
    let project_key = s(project, "key");
    let slug = s(raw, "slug");
    let clones = arr(&raw["links"]["clone"]);
    let http = clones.iter().find(|c| s(c, "name") == "http").or_else(|| clones.first()).cloned().unwrap_or_else(|| json!({}));
    let ssh = clones.iter().find(|c| s(c, "name") == "ssh").cloned().unwrap_or_else(|| json!({}));
    let web = arr(&raw["links"]["self"]).first().map(|l| s(l, "href")).unwrap_or_default();
    let default_branch = {
        let d = &raw["defaultBranch"];
        let raw_name = if !s(d, "displayId").is_empty() { s(d, "displayId") } else { s(d, "id") };
        raw_name.trim_start_matches("refs/heads/").to_string()
    };
    let avatar_raw = s(project, "avatar");
    let avatar = if avatar_raw.is_empty() { String::new() } else if avatar_raw.starts_with("http") { avatar_raw } else { format!("{}{}", trim_slash(&ctx.base_url), avatar_raw) };
    json!({
        "id": raw["id"].map_id(),
        "fullName": format!("{project_key}/{slug}"),
        "name": s(raw, "name"),
        "owner": project_key,
        "cloneUrl": s(&http, "href"),
        "sshUrl": nullable_str(Some(s(&ssh, "href"))),
        "webUrl": web,
        "defaultBranch": nullable_str(Some(default_branch)),
        "private": raw["public"].as_bool().map(|p| !p).unwrap_or(true),
        "description": nullable_str(Some(s(raw, "description"))),
        "avatarUrl": nullable_str(Some(avatar))
    })
}

fn map_repo_azure(raw: &Value) -> Value {
    let project = &raw["project"];
    let project_name = s(project, "name");
    let name = s(raw, "name");
    let default_branch = s(raw, "defaultBranch").trim_start_matches("refs/heads/").to_string();
    let clone = if !s(raw, "remoteUrl").is_empty() { s(raw, "remoteUrl") } else { s(raw, "webUrl") };
    json!({
        "id": raw["id"].map_id(),
        "fullName": format!("{project_name}/{name}"),
        "name": name, "owner": project_name,
        "cloneUrl": clone,
        "sshUrl": nullable_str(Some(s(raw, "sshUrl"))),
        "webUrl": s(raw, "webUrl"),
        "defaultBranch": nullable_str(Some(default_branch)),
        "private": s(project, "visibility") != "public",
        "description": nullable_str(Some(s(raw, "description"))),
        "avatarUrl": Value::Null
    })
}

fn trello_url(ctx: &Ctx, path: &str, params: &[(&str, &str)]) -> Result<String, String> {
    let key = if !ctx.username().is_empty() { ctx.username() } else { ctx.extra("apiKey") };
    if key.is_empty() { return Err("Trello API key is missing. Reconnect the Trello integration.".into()); }
    let mut query = format!("key={}&token={}", enc(&key), enc(&ctx.token));
    for (k, v) in params { query.push_str(&format!("&{k}={}", enc(v))); }
    Ok(format!("{}{path}?{query}", ctx.base_url))
}

fn parse_board_project(project: &str) -> (String, String) {
    if project.is_empty() { return (String::new(), "Trello".into()); }
    match project.split_once(':') {
        Some((id, rest)) => (id.to_string(), if rest.is_empty() { id.to_string() } else { rest.to_string() }),
        None => (project.to_string(), project.to_string()),
    }
}

fn board_lists(ctx: &Ctx, board_id: &str) -> Result<Vec<Value>, String> {
    let url = trello_url(ctx, &format!("/boards/{}/lists", enc(board_id)), &[("fields", "id,name")])?;
    let lists = http_json("GET", &url, &[("Accept".into(), "application/json".into())], None, "Trello")?;
    Ok(arr(&lists).iter().map(|l| json!({ "id": s(l, "id"), "name": s(l, "name") })).collect())
}

fn nullable_str(v: Option<String>) -> Value {
    match v { Some(s) if !s.is_empty() => json!(s), _ => Value::Null }
}

fn map_repo_github(raw: &Value) -> Value {
    let r = raw;
    let owner = &r["owner"];
    let login = s(owner, "login");
    json!({
        "id": r["id"].map_id(),
        "fullName": s(r, "full_name"), "name": s(r, "name"), "owner": login,
        "cloneUrl": s(r, "clone_url"), "sshUrl": nullable_str(Some(s(r, "ssh_url"))), "webUrl": s(r, "html_url"),
        "defaultBranch": nullable_str(Some(s(r, "default_branch"))), "private": r["private"].as_bool().unwrap_or(false),
        "description": nullable_str(Some(s(r, "description"))), "avatarUrl": nullable_str(Some(s(owner, "avatar_url")))
    })
}

fn map_repo_gitlab(raw: &Value) -> Value {
    let r = raw;
    let ns = &r["namespace"];
    let owner = if !s(ns, "full_path").is_empty() { s(ns, "full_path") } else { s(ns, "name") };
    json!({
        "id": r["id"].map_id(),
        "fullName": s(r, "path_with_namespace"), "name": s(r, "name"), "owner": owner,
        "cloneUrl": s(r, "http_url_to_repo"), "sshUrl": nullable_str(Some(s(r, "ssh_url_to_repo"))), "webUrl": s(r, "web_url"),
        "defaultBranch": nullable_str(Some(s(r, "default_branch"))), "private": s(r, "visibility") == "private",
        "description": nullable_str(Some(s(r, "description"))), "avatarUrl": nullable_str(Some(if !s(r, "avatar_url").is_empty() { s(r, "avatar_url") } else { s(ns, "avatar_url") }))
    })
}

fn map_pr_github(p: &Value, repo: &str, ctx: &Ctx) -> Value {
    let user = &p["user"];
    let head = &p["head"];
    let base = &p["base"];
    let merged = p["merged_at"].as_str().map(|s| !s.is_empty()).unwrap_or(false) || p["merged"].as_bool().unwrap_or(false);
    let state_raw = if s(p, "state").is_empty() { "open".to_string() } else { s(p, "state") };
    let state = if merged { "merged" } else if state_raw == "closed" { "closed" } else { "open" };
    let repo_full = if s(&p["repository"], "full_name").is_empty() { repo.to_string() } else { s(&p["repository"], "full_name") };
    let reviewers: Vec<String> = arr(&p["requested_reviewers"]).iter().map(|r| s(r, "login")).chain(arr(&p["reviewers"]).iter().map(|r| s(r, "login"))).filter(|x| !x.is_empty()).collect();
    let labels: Vec<String> = arr(&p["labels"]).iter().map(|l| s(l, "name")).filter(|x| !x.is_empty()).collect();
    let assignees: Vec<String> = arr(&p["assignees"]).iter().map(|a| s(a, "login")).filter(|x| !x.is_empty()).collect();
    json!({
        "id": format!("{}:{}#{}", ctx.id, repo_full, n(p, "number")),
        "number": n(p, "number"), "title": s(p, "title"), "description": s(p, "body"), "state": state,
        "draft": p["draft"].as_bool().unwrap_or(false),
        "sourceBranch": if !s(head, "ref").is_empty() { s(head, "ref") } else { s(&p["headRef"], "ref") },
        "targetBranch": if !s(base, "ref").is_empty() { s(base, "ref") } else { s(&p["baseRef"], "ref") },
        "author": if !s(user, "login").is_empty() { s(user, "login") } else if !s(user, "name").is_empty() { s(user, "name") } else { "unknown".into() },
        "authorAvatar": nullable_str(Some(s(user, "avatar_url"))),
        "url": s(p, "html_url"), "repoFullName": repo_full, "providerId": ctx.id, "providerKind": ctx.kind,
        "createdAt": s(p, "created_at"), "updatedAt": if s(p, "updated_at").is_empty() { s(p, "created_at") } else { s(p, "updated_at") },
        "mergeable": p["mergeable"].as_bool(),
        "conflict": p["mergeable"].as_bool() == Some(false),
        "additions": p["additions"].as_i64(), "deletions": p["deletions"].as_i64(), "changedFiles": p["changed_files"].as_i64(),
        "reviewers": reviewers, "labels": labels, "assignees": assignees,
        "sourceSha": nullable_str(Some(s(head, "sha"))), "targetSha": nullable_str(Some(s(base, "sha")))
    })
}

fn map_pr_gitlab(m: &Value, project: &str, ctx: &Ctx) -> Value {
    let author = &m["author"];
    let state = match s(m, "state").as_str() { "merged" => "merged", "closed" => "closed", _ => "open" };
    let diff_refs = &m["diff_refs"];
    let title = s(m, "title");
    let description = s(m, "description");
    let _ = (&title, &description);
    let reviewers: Vec<String> = arr(&m["reviewers"]).iter().map(|r| s(r, "name")).filter(|x| !x.is_empty()).collect();
    let labels: Vec<String> = arr(&m["labels"]).iter().filter_map(|l| l.as_str().map(|x| x.to_string())).filter(|x| !x.is_empty()).collect();
    let assignees: Vec<String> = arr(&m["assignees"]).iter().map(|a| s(a, "name")).filter(|x| !x.is_empty()).collect();
    let conflict = m["has_conflicts"].as_bool().unwrap_or(false);
    json!({
        "id": format!("{}:{}!{}", ctx.id, project, n(m, "iid")),
        "number": n(m, "iid"), "title": s(m, "title"), "description": s(m, "description"), "state": state,
        "draft": m["draft"].as_bool().unwrap_or(false) || m["work_in_progress"].as_bool().unwrap_or(false),
        "sourceBranch": s(m, "source_branch"), "targetBranch": s(m, "target_branch"),
        "author": if !s(author, "name").is_empty() { s(author, "name") } else if !s(author, "username").is_empty() { s(author, "username") } else { "unknown".into() },
        "authorAvatar": nullable_str(Some(s(author, "avatar_url"))),
        "url": s(m, "web_url"), "repoFullName": project, "providerId": ctx.id, "providerKind": ctx.kind,
        "createdAt": s(m, "created_at"), "updatedAt": if s(m, "updated_at").is_empty() { s(m, "created_at") } else { s(m, "updated_at") },
        "conflict": conflict, "mergeable": if m.get("has_conflicts").is_none() { Value::Null } else { json!(!conflict) },
        "reviewers": reviewers, "labels": labels, "assignees": assignees,
        "sourceSha": nullable_str(Some(s(diff_refs, "head_sha"))), "targetSha": nullable_str(Some(s(diff_refs, "base_sha")))
    })
}

fn map_pr_bitbucket(p: &Value, repo: &str, ctx: &Ctx) -> Value {
    let state_raw = s(p, "state").to_uppercase();
    let state = if state_raw == "MERGED" { "merged" } else if state_raw == "OPEN" || state_raw.is_empty() { "open" } else { "closed" };
    let author = &p["author"];
    let source = &p["source"];
    let dest = &p["destination"];
    let repo_obj = &p["repository"];
    let html_url = s(&p["links"]["html"], "href");
    let from_html = html_url.split("/pull-requests/").next().and_then(|b| b.split("bitbucket.org/").nth(1)).map(|x| x.trim_matches('/').to_string()).unwrap_or_default();
    let repo_full = first_nonempty(&[
        s(repo_obj, "full_name"),
        s(&p["destination"]["repository"], "full_name"),
        s(&p["source"]["repository"], "full_name"),
        from_html,
        repo.to_string(),
    ]);
    let url = html_url;
    let avatar = s(&author["links"]["avatar"], "href");
    let who = first_nonempty(&[s(author, "display_name"), s(author, "nickname"), "unknown".into()]);
    json!({
        "id": format!("{}:{}#{}", ctx.id, repo_full, n(p, "id")),
        "number": n(p, "id"), "title": s(p, "title"), "description": s(p, "description"), "state": state,
        "draft": p["draft"].as_bool().unwrap_or(false),
        "sourceBranch": s(&source["branch"], "name"), "targetBranch": s(&dest["branch"], "name"),
        "author": who,
        "authorAvatar": nullable_str(Some(avatar)),
        "url": url, "repoFullName": repo_full, "providerId": ctx.id, "providerKind": ctx.kind,
        "createdAt": s(p, "created_on"), "updatedAt": if s(p, "updated_on").is_empty() { s(p, "created_on") } else { s(p, "updated_on") },
        "conflict": false, "mergeable": Value::Null,
        "reviewers": arr(&p["reviewers"]).iter().map(|r| s(r, "display_name")).filter(|x| !x.is_empty()).collect::<Vec<_>>(),
        "labels": [],
        "sourceSha": nullable_str(Some(s(&source["commit"], "hash"))),
        "targetSha": nullable_str(Some(s(&dest["commit"], "hash")))
    })
}

fn map_pr_bitbucket_dc(p: &Value, repo: &str, ctx: &Ctx) -> Value {
    let state_raw = s(p, "state").to_uppercase();
    let state = if state_raw == "MERGED" { "merged" } else if state_raw == "OPEN" || state_raw.is_empty() { "open" } else { "closed" };
    let author = &p["author"];
    let user = &author["user"];
    let from = &p["fromRef"];
    let to = &p["toRef"];
    let repo_obj = &to["repository"];
    let project_key = s(&repo_obj["project"], "key");
    let slug = s(repo_obj, "slug");
    let repo_full = if !project_key.is_empty() && !slug.is_empty() { format!("{project_key}/{slug}") } else { repo.to_string() };
    let from_id = if !s(from, "displayId").is_empty() { s(from, "displayId") } else { s(from, "id") };
    let to_id = if !s(to, "displayId").is_empty() { s(to, "displayId") } else { s(to, "id") };
    let self_href = arr(&p["links"]["self"]).first().map(|l| s(l, "href")).unwrap_or_default();
    let url = if !self_href.is_empty() { self_href } else { format!("{}/projects/{}/repos/{}/pull-requests/{}", trim_slash(&ctx.base_url), project_key, slug, n(p, "id")) };
    let who = first_nonempty(&[s(user, "displayName"), s(user, "name"), "unknown".into()]);
    let created_ms = n(p, "createdDate");
    let updated_ms = if n(p, "updatedDate") > 0 { n(p, "updatedDate") } else { created_ms };
    let reviewers: Vec<String> = arr(&p["reviewers"]).iter().map(|r| s(&r["user"], "displayName")).filter(|x| !x.is_empty()).collect();
    json!({
        "id": format!("{}:{}#{}", ctx.id, repo_full, n(p, "id")),
        "number": n(p, "id"), "title": s(p, "title"), "description": s(p, "description"), "state": state,
        "draft": p["draft"].as_bool().unwrap_or(false),
        "sourceBranch": from_id.trim_start_matches("refs/heads/"), "targetBranch": to_id.trim_start_matches("refs/heads/"),
        "author": who,
        "authorAvatar": nullable_str(Some(s(user, "avatarUrl"))),
        "url": url, "repoFullName": repo_full, "providerId": ctx.id, "providerKind": ctx.kind,
        "createdAt": ms_to_iso(created_ms), "updatedAt": ms_to_iso(updated_ms),
        "conflict": false,
        "mergeable": if p["open"].as_bool().unwrap_or(false) { json!(true) } else { Value::Null },
        "reviewers": reviewers, "labels": [],
        "sourceSha": nullable_str(Some(s(from, "latestCommit"))),
        "targetSha": nullable_str(Some(s(to, "latestCommit")))
    })
}

fn map_pr_azure(p: &Value, repo: &str, ctx: &Ctx) -> Value {
    let status_raw = s(p, "status").to_lowercase();
    let state = if status_raw == "completed" { "merged" } else if status_raw == "abandoned" { "closed" } else { "open" };
    let (project_name, repo_name) = match split_full_name(repo) {
        Ok((p, r)) => (p, r),
        Err(_) => (s(&p["repository"]["project"], "name"), s(&p["repository"], "name")),
    };
    let web = arr(&p["links"]["web"]).first().map(|l| s(l, "href")).unwrap_or_default();
    let url = if !web.is_empty() { web } else if !project_name.is_empty() && !repo_name.is_empty() {
        format!("{}/{}/_git/{}/pullrequest/{}", trim_slash(&ctx.base_url), enc(&project_name), enc(&repo_name), n(p, "pullRequestId"))
    } else { String::new() };
    let merge_status = s(p, "mergeStatus").to_lowercase();
    let created_by = &p["createdBy"];
    let avatar = s(&created_by["_links"]["avatar"], "href");
    let who = first_nonempty(&[s(created_by, "displayName"), s(created_by, "uniqueName"), "unknown".into()]);
    let source_sha = s(&p["lastMergeSourceCommit"], "commitId");
    let target_sha = s(&p["lastMergeTargetCommit"], "commitId");
    json!({
        "id": format!("{}:{}#{}", ctx.id, repo, n(p, "pullRequestId")),
        "number": n(p, "pullRequestId"), "title": s(p, "title"), "description": s(p, "description"), "state": state,
        "draft": p["isDraft"].as_bool().unwrap_or(false),
        "sourceBranch": s(p, "sourceRefName").trim_start_matches("refs/heads/").to_string(),
        "targetBranch": s(p, "targetRefName").trim_start_matches("refs/heads/").to_string(),
        "author": who,
        "authorAvatar": nullable_str(Some(avatar)),
        "url": url,
        "repoFullName": repo, "providerId": ctx.id, "providerKind": ctx.kind,
        "createdAt": s(p, "creationDate"), "updatedAt": s(p, "creationDate"),
        "conflict": merge_status == "conflicts",
        "mergeable": if merge_status == "succeeded" { json!(true) } else if merge_status == "conflicts" { json!(false) } else { Value::Null },
        "reviewers": arr(&p["reviewers"]).iter().map(|r| s(r, "displayName")).filter(|x| !x.is_empty()).collect::<Vec<_>>(),
        "labels": [],
        "sourceSha": nullable_str(Some(source_sha)),
        "targetSha": nullable_str(Some(target_sha))
    })
}

fn map_pr_file(o: &Value) -> Value {
    let status = s(o, "status");
    let kind = match status.as_str() { "added" => "added", "removed" => "deleted", "renamed" => "renamed", _ => "modified" };
    json!({
        "path": s(o, "filename"), "origPath": o["previous_filename"].as_str().filter(|x| !x.is_empty()),
        "kind": kind, "indexStatus": "M", "worktreeStatus": ".", "staged": false, "unstaged": false, "conflicted": false,
        "additions": n(o, "additions"), "deletions": n(o, "deletions")
    })
}

fn map_issue_github(i: &Value, ctx: &Ctx, fallback_repo: &str) -> Value {
    let user = &i["user"];
    let assignee = arr(&i["assignees"]).first().cloned().unwrap_or_else(|| i["assignee"].clone());
    let repo_url = s(i, "repository_url");
    let repo_from_url = if repo_url.contains("/repos/") { repo_url.split("/repos/").nth(1).unwrap_or("").to_string() } else { fallback_repo.to_string() };
    let state_raw = if s(i, "state").is_empty() { "open".to_string() } else { s(i, "state") };
    let number = n(i, "number");
    let id_suffix = if !s(i, "id").is_empty() { s(i, "id") } else if !s(i, "node_id").is_empty() { s(i, "node_id") } else { format!("{repo_from_url}#{number}") };
    let labels: Vec<String> = arr(&i["labels"]).iter().map(|l| s(l, "name")).filter(|x| !x.is_empty()).collect();
    let assignee_name = if !s(&assignee, "login").is_empty() { s(&assignee, "login") } else { s(&assignee, "name") };
    json!({
        "id": format!("{}:{}", ctx.id, id_suffix),
        "key": format!("#{number}"), "number": number, "title": s(i, "title"), "description": s(i, "body"),
        "status": state_raw, "state": if state_raw == "closed" { "closed" } else { "open" },
        "assignee": nullable_str(Some(assignee_name)), "author": nullable_str(Some(s(user, "login"))),
        "labels": labels, "url": s(i, "html_url"), "project": repo_from_url,
        "providerId": ctx.id, "providerKind": ctx.kind,
        "updatedAt": if s(i, "updated_at").is_empty() { s(i, "created_at") } else { s(i, "updated_at") }, "createdAt": s(i, "created_at")
    })
}

fn map_issue_gitlab(i: &Value, ctx: &Ctx) -> Value {
    let assignee = arr(&i["assignees"]).first().cloned().unwrap_or_else(|| json!({}));
    let author = &i["author"];
    let refs = &i["references"];
    let project = {
        let full = s(refs, "full");
        let p = full.split('#').next().unwrap_or("").to_string();
        if !p.is_empty() { p } else { i["project_id"].map_id() }
    };
    let state = if s(i, "state").is_empty() { "opened".to_string() } else { s(i, "state") };
    let iid = n(i, "iid");
    let labels: Vec<String> = arr(&i["labels"]).iter().filter_map(|l| l.as_str().map(|x| x.to_string())).filter(|x| !x.is_empty()).collect();
    let assignee_name = s(&assignee, "name");
    json!({
        "id": format!("{}:{}", ctx.id, i["id"].map_id()),
        "key": format!("#{iid}"), "number": iid, "title": s(i, "title"), "description": s(i, "description"),
        "status": state, "state": if state == "closed" { "closed" } else { "open" },
        "assignee": nullable_str(Some(assignee_name)), "author": nullable_str(Some(s(author, "name"))),
        "labels": labels, "url": s(i, "web_url"), "project": project,
        "providerId": ctx.id, "providerKind": ctx.kind, "updatedAt": s(i, "updated_at"), "createdAt": s(i, "created_at")
    })
}

fn map_issue_jira(i: &Value, ctx: &Ctx) -> Value {
    let f = &i["fields"];
    let status = &f["status"];
    let status_name = if s(status, "name").is_empty() { "Open".to_string() } else { s(status, "name") };
    let category = s(&status["statusCategory"], "key").to_lowercase();
    let assignee = &f["assignee"];
    let reporter = &f["reporter"];
    let key = s(i, "key");
    let labels: Vec<String> = arr(&f["labels"]).iter().filter_map(|l| l.as_str().map(|x| x.to_string())).filter(|x| !x.is_empty()).collect();
    let now = chrono::Utc::now().to_rfc3339();
    let web_extra = ctx.extra("webBaseUrl");
    let web_base = trim_slash(if !web_extra.is_empty() { &web_extra } else { &ctx.base_url });
    let id = if !s(i, "id").is_empty() { s(i, "id") } else { key.clone() };
    let project = if !s(&f["project"], "key").is_empty() { s(&f["project"], "key") } else { key.split('-').next().unwrap_or("").to_string() };
    json!({
        "id": format!("{}:{}", ctx.id, id), "key": key, "title": s(f, "summary"), "description": plain_text(&f["description"]),
        "status": status_name, "state": if category == "done" { "closed" } else { "open" },
        "assignee": nullable_str(Some(s(assignee, "displayName"))), "author": nullable_str(Some(s(reporter, "displayName"))),
        "labels": labels, "url": format!("{web_base}/browse/{key}"), "project": project,
        "providerId": ctx.id, "providerKind": ctx.kind,
        "updatedAt": if s(f, "updated").is_empty() { now.clone() } else { s(f, "updated") },
        "createdAt": if s(f, "created").is_empty() { now } else { s(f, "created") }
    })
}

fn map_issue_trello(c: &Value, board_id: &str, board_name: &str, list_names: &Value, ctx: &Ctx) -> Value {
    let list_id = s(c, "idList");
    let closed = c["closed"].as_bool().unwrap_or(false) || c["dueComplete"].as_bool() == Some(false) && false;
    let list_name = list_names.get(&list_id).and_then(|v| v.as_str()).unwrap_or(&list_id).to_string();
    let id = s(c, "id");
    let key = if !s(c, "idShort").is_empty() { s(c, "idShort") } else { id.chars().take(8).collect() };
    let short_url = if !s(c, "shortUrl").is_empty() { s(c, "shortUrl") } else { format!("https://trello.com/c/{}", s(c, "shortLink")) };
    let now = chrono::Utc::now().to_rfc3339();
    let project = if !board_id.is_empty() { format!("{board_id}:{board_name}") } else { board_name.to_string() };
    json!({
        "id": format!("{}:{}", ctx.id, id), "key": key, "title": s(c, "name"), "description": s(c, "desc"),
        "status": list_name, "state": if closed { "closed" } else { "open" }, "labels": [],
        "url": short_url, "project": project, "providerId": ctx.id, "providerKind": ctx.kind,
        "updatedAt": if s(c, "dateLastActivity").is_empty() { now.clone() } else { s(c, "dateLastActivity") },
        "createdAt": if s(c, "dateLastActivity").is_empty() { now } else { s(c, "dateLastActivity") }
    })
}

fn map_issue_azure(w: &Value, project: &str, ctx: &Ctx) -> Value {
    let f = &w["fields"];
    let id = if let Some(n) = w["id"].as_i64() { n } else { w["id"].map_id().trim_matches('"').parse::<i64>().unwrap_or(0) };
    let state = if s(f, "System.State").is_empty() { "New".to_string() } else { s(f, "System.State") };
    let state_l = state.to_lowercase();
    let closed = state_l.contains("closed") || state_l.contains("done") || state_l.contains("removed");
    let labels: Vec<String> = s(f, "System.Tags").split(';').map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect();
    let assignee = s(&f["System.AssignedTo"], "displayName");
    let author = s(&f["System.CreatedBy"], "displayName");
    let proj = if !project.is_empty() { project.to_string() } else { s(f, "System.TeamProject") };
    let web = s(&w["_links"]["html"], "href");
    let url = if !web.is_empty() { web } else if !proj.is_empty() && id > 0 {
        format!("{}/_workitems/edit/{id}", azure_project_api(ctx, &proj))
    } else { String::new() };
    let now = now_iso();
    json!({
        "id": format!("{}:{}", ctx.id, id), "key": format!("#{id}"), "number": id,
        "title": s(f, "System.Title"), "description": strip_html(&s(f, "System.Description")),
        "status": state, "state": if closed { "closed" } else { "open" },
        "assignee": nullable_str(Some(assignee)), "author": nullable_str(Some(author)),
        "labels": labels, "url": url, "project": proj,
        "providerId": ctx.id, "providerKind": ctx.kind,
        "updatedAt": if s(f, "System.ChangedDate").is_empty() { now.clone() } else { s(f, "System.ChangedDate") },
        "createdAt": if s(f, "System.CreatedDate").is_empty() { now } else { s(f, "System.CreatedDate") }
    })
}

impl ProviderService {
    pub fn invoke(&self, action: &str, args: &Value) -> Result<Value, String> {
        match action {
            "saveConfig" => self.save_config(args),
            "setDefault" => self.set_default_config(&args["id"].as_str().unwrap_or("")),
            "removeConfig" => { self.remove_config(&args["id"].as_str().unwrap_or(""))?; Ok(Value::Null) }
            "testConnection" => Ok(self.test_connection(&args["id"].as_str().unwrap_or(""))),
            "listConfigured" => Ok(Value::Array(self.list_configured()?)),
            "startDeviceLogin" => self.start_device_login(args),
            "pollDeviceLogin" => self.poll_device_login(args),
            "cancelDeviceLogin" => {
                let flow_id = args["flowId"].as_str().unwrap_or("");
                if let Some(p) = self.pending_oauth.lock().unwrap().remove(flow_id) {
                    self.logger.info("integrations", &format!("Cancelled browser sign-in for {}", p.label));
                }
                Ok(json!({ "ok": true }))
            }
            "refreshToken" => {
                let id = args["id"].as_str().unwrap_or("");
                match self.refresh_token_now(id, true) {
                    Ok(Some(_)) => {
                        let config = self.load_config(id)?.map(|c| self.decorate(&c)).unwrap_or(Value::Null);
                        Ok(json!({ "ok": true, "config": config, "message": "Token renewed" }))
                    }
                    Ok(None) => Ok(json!({ "ok": false, "message": "This integration does not use a renewable OAuth token." })),
                    Err(e) => Ok(json!({ "ok": false, "message": e })),
                }
            }
            "refreshDueTokens" => Ok(self.refresh_due_tokens()),
            "listRepositories" | "listPullRequests" | "getPullRequest" | "createPullRequest" | "getPullRequestOptions" | "commentPullRequest" | "reviewPullRequest" | "mergePullRequest" | "listIssues" | "createIssue" | "updateIssueStatus" => {
                self.call(&args["id"].as_str().unwrap_or(""), action, args)
            }
            other => Err(format!("Unknown provider action: {other}")),
        }
    }
}

#[cfg(test)]
mod auth_error_tests {
    use super::is_auth_error;

    #[test]
    fn recognizes_git_https_auth_and_permission_failures() {
        for msg in [
            "remote: Permission to malikrajat/atlesgit-web.git denied to malikrajat.\nfatal: unable to access 'https://github.com/malikrajat/atlesgit-web.git/': The requested URL returned error: 403",
            "fatal: unable to access 'https://github.com/x/y.git/': The requested URL returned error: 401",
            "fatal: Authentication failed for 'https://github.com/x/y.git/'",
            "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
            "GitHub (401): Bad credentials",
            "GitHub (403): Resource not accessible by integration",
        ] {
            assert!(is_auth_error(msg), "expected auth error for: {msg}");
        }
    }

    #[test]
    fn ignores_non_auth_git_failures() {
        for msg in [
            "fatal: not a git repository (or any of the parent directories): .git",
            "! [rejected] main -> main (non-fast-forward)\nerror: failed to push some refs",
            "fatal: pathspec 'nope' did not match any files",
        ] {
            assert!(!is_auth_error(msg), "did not expect auth error for: {msg}");
        }
    }
}
