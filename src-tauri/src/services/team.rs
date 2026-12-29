use crate::services::logger::Logger;
use crate::services::vault::Vault;
use crate::store::Store;
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn trim_slash(url: &str) -> String {
    url.trim_end_matches('/').to_string()
}

fn enc(s: &str) -> String {
    urlencoding::encode(s).to_string()
}

struct HttpResponse {
    status: u16,
    body: Value,
}

fn http_request(
    method: &str,
    url: &str,
    headers: &[(String, String)],
    body: Option<&Value>,
) -> Result<HttpResponse, String> {
    let mut req = ureq::request(method, url).timeout(Duration::from_secs(30));
    for (k, v) in headers {
        req = req.set(k, v);
    }
    let result = match body {
        Some(b) => req.send_json(b.clone()),
        None => req.call(),
    };
    let (status, text) = match result {
        Ok(resp) => {
            let status = resp.status();
            let text = resp.into_string().map_err(|e| e.to_string())?;
            (status, text)
        }
        Err(ureq::Error::Status(code, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            (code, text)
        }
        Err(e) => return Err(format!("request failed: {e}")),
    };
    let body = if text.is_empty() {
        json!({})
    } else {
        serde_json::from_str::<Value>(&text)
            .unwrap_or_else(|_| json!({ "message": text.chars().take(300).collect::<String>() }))
    };
    Ok(HttpResponse { status, body })
}

/// Validate a self-hosted team server URL. Plain HTTP is only allowed for loopback
/// hosts (local development); remote servers must use HTTPS so bearer tokens are
/// never sent unencrypted. Embedded credentials are rejected.
pub fn validate_server_url(raw: &str) -> Result<String, String> {
    crate::services::net::validate_team_server_url(raw)
}

fn open_external_url(url: &str) {
    if let Err(e) = crate::sysopen::open_url(url) {
        eprintln!("Could not open external URL: {e}");
    }
}

pub struct TeamService {
    pub store: Arc<Mutex<Store>>,
    pub vault: Vault,
    pub logger: Arc<Logger>,
    cached: Mutex<Option<Value>>,
}

impl TeamService {
    pub fn new(store: Arc<Mutex<Store>>, logger: Arc<Logger>) -> Self {
        let vault = Vault::new(store.clone());
        TeamService {
            store,
            vault,
            logger,
            cached: Mutex::new(None),
        }
    }

    fn active_profile(&self) -> String {
        let st = self.store.lock().unwrap();
        st.get_active_profile_id().unwrap_or_default()
    }

    fn token_key(&self) -> String {
        format!("team:token:{}", self.active_profile())
    }
    fn server_url(&self) -> String {
        let st = self.store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap_or_default();
        if let Ok(Some(kv)) = st.get_kv(&format!("team:serverUrl:{pid}")) {
            if !kv.is_empty() {
                return trim_slash(&kv);
            }
        }
        let prefs = st.get_preferences(&pid).unwrap_or_else(|_| json!({}));
        trim_slash(prefs["teamServerUrl"].as_str().unwrap_or(""))
    }

    fn token(&self) -> Option<String> {
        self.vault.get(&self.token_key()).ok().flatten()
    }

    pub fn has_session(&self) -> bool {
        !self.server_url().is_empty() && self.vault.has(&self.token_key())
    }

    pub fn get_policy(&self) -> Option<Value> {
        let cached = self.cached.lock().unwrap();
        let status = cached.as_ref()?;
        if status["connected"].as_bool() == Some(true) {
            status.get("policy").filter(|p| p.is_object()).cloned()
        } else {
            None
        }
    }

    fn request_with_status(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        auth: bool,
    ) -> Result<Value, (u16, String)> {
        let base = self.server_url();
        if base.is_empty() {
            return Err((400, "No team server URL configured. Add your self-hosted atlasgit server in Team settings.".into()));
        }
        let mut headers: Vec<(String, String)> = vec![("Accept".into(), "application/json".into())];
        if auth {
            match self.token() {
                Some(t) => headers.push(("Authorization".into(), format!("Bearer {t}"))),
                None => return Err((401, "Not signed in to the team server.".into())),
            }
        }
        if body.is_some() {
            headers.push(("Content-Type".into(), "application/json".into()));
        }
        let resp = match http_request(method, &format!("{base}{path}"), &headers, body) {
            Ok(r) => r,
            Err(e) => return Err((0, format!("Cannot reach team server at {base}: {e}"))),
        };
        if !(200..300).contains(&resp.status) {
            let msg = resp.body["message"]
                .as_str()
                .map(|s| s.to_string())
                .unwrap_or_else(|| format!("{} {}", resp.status, "request failed"));
            return Err((resp.status, msg));
        }
        Ok(if resp.body.is_null() {
            json!({})
        } else {
            resp.body
        })
    }

    fn request(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
        auth: bool,
    ) -> Result<Value, String> {
        self.request_with_status(method, path, body, auth)
            .map_err(|(_, m)| m)
    }

    fn configure(&self, server_url: &str) -> Result<Value, String> {
        let prev = self.server_url();
        let next = validate_server_url(server_url)?;
        if prev != next {
            self.vault.delete(&self.token_key());
            *self.cached.lock().unwrap() = None;
        }
        {
            let st = self.store.lock().unwrap();
            let pid = st.get_active_profile_id().unwrap_or_default();
            let _ = st.set_kv(&format!("team:serverUrl:{pid}"), &next);
            if let Ok(prefs) = st.get_preferences(&pid) {
                let mut next_prefs = prefs;
                next_prefs["teamServerUrl"] = json!(next);
                let _ = st.save_preferences(&pid, &next_prefs);
            }
        }
        let status = if next.is_empty() {
            None
        } else {
            Some(json!({ "connected": false, "serverUrl": next }))
        };
        *self.cached.lock().unwrap() = status.clone();
        Ok(status.unwrap_or_else(|| json!({ "connected": false, "serverUrl": "" })))
    }

    fn store_session(&self, token: &str, user: &Value, org: &Value) -> Value {
        let email = user["email"].as_str().unwrap_or("");
        let hint = format!("{email} @ {}", self.server_url());
        let _ = self.vault.set(&self.token_key(), token, &hint);
        let status = json!({
            "connected": true,
            "serverUrl": self.server_url(),
            "user": {
                "id": user["id"], "email": user["email"], "name": user["name"], "role": user["role"],
                "orgId": user["orgId"].as_str().map(|s| s.to_string()).or_else(|| org["id"].as_str().map(|s| s.to_string())),
                "orgName": user["orgName"].as_str().map(|s| s.to_string()).or_else(|| org["name"].as_str().map(|s| s.to_string())),
                "teamIds": user["teamIds"].as_array().cloned().unwrap_or_default()
            },
            "org": org,
            "policy": org.get("aiPolicy").filter(|p| p.is_object()).cloned().unwrap_or(Value::Null)
        });
        *self.cached.lock().unwrap() = Some(status.clone());
        status
    }

    pub fn status(&self, refresh: bool) -> Value {
        let base = self.server_url();
        if base.is_empty() {
            return json!({ "connected": false, "serverUrl": "" });
        }
        let Some(_token) = self.token() else {
            return json!({ "connected": false, "serverUrl": base });
        };
        if !refresh {
            if let Some(c) = self.cached.lock().unwrap().as_ref() {
                if c["connected"].as_bool() == Some(true) {
                    return c.clone();
                }
            }
        }
        match self.request_with_status("GET", "/api/me", None, true) {
            Ok(me) => {
                let org = me["org"].clone();
                let user = me["user"].clone();
                let status = json!({
                    "connected": true, "serverUrl": base,
                    "user": {
                        "id": user["id"], "email": user["email"], "name": user["name"], "role": user["role"],
                        "orgId": org["id"], "orgName": org["name"],
                        "teamIds": user["teamIds"].as_array().cloned().unwrap_or_default()
                    },
                    "org": org,
                    "policy": me["org"].get("aiPolicy").filter(|p| p.is_object()).cloned().unwrap_or(Value::Null)
                });
                *self.cached.lock().unwrap() = Some(status.clone());
                status
            }
            Err((status_code, message)) => {
                if status_code == 401 {
                    self.vault.delete(&self.token_key());
                }
                let failed = json!({ "connected": false, "serverUrl": base, "error": message });
                *self.cached.lock().unwrap() = Some(failed.clone());
                failed
            }
        }
    }

    pub fn invoke(&self, action: &str, args: &Value) -> Result<Value, String> {
        match action {
            "status" | "refresh" => Ok(self.status(true)),
            "configure" => self.configure(args["serverUrl"].as_str().unwrap_or("")),
            "login" => {
                if let Some(u) = args["serverUrl"].as_str().filter(|s| !s.trim().is_empty()) {
                    self.configure(u)?;
                }
                let res = self.request(
                    "POST",
                    "/api/auth/login",
                    Some(&json!({ "email": args["email"], "password": args["password"] })),
                    false,
                )?;
                let st = self.store_session(
                    res["token"].as_str().unwrap_or(""),
                    &res["user"],
                    &res["org"],
                );
                self.logger.info(
                    "team",
                    &format!(
                        "Signed in to team server as {}",
                        st["user"]["email"].as_str().unwrap_or("")
                    ),
                );
                Ok(st)
            }
            "register" => {
                if let Some(u) = args["serverUrl"].as_str().filter(|s| !s.trim().is_empty()) {
                    self.configure(u)?;
                }
                let res = self.request("POST", "/api/auth/register", Some(&json!({ "email": args["email"], "password": args["password"], "name": args["name"], "orgName": args["orgName"] })), false)?;
                let st = self.store_session(
                    res["token"].as_str().unwrap_or(""),
                    &res["user"],
                    &res["org"],
                );
                self.logger.info(
                    "team",
                    &format!(
                        "Registered team server organization {}",
                        st["org"]["name"].as_str().unwrap_or("")
                    ),
                );
                Ok(st)
            }
            "logout" => {
                let _ = self.request("POST", "/api/auth/logout", Some(&json!({})), true);
                self.vault.delete(&self.token_key());
                let st = json!({ "connected": false, "serverUrl": self.server_url() });
                *self.cached.lock().unwrap() = Some(st.clone());
                Ok(st)
            }
            "listMembers" => self.request("GET", "/api/members", None, true),
            "addMember" => self.request("POST", "/api/members", Some(args), true),
            "updateMemberRole" => {
                let member_id = args["memberId"].as_str().unwrap_or("");
                let mut body = json!({ "role": args["role"] });
                if let Some(t) = args.get("teamIds") {
                    body["teamIds"] = t.clone();
                }
                self.request(
                    "PATCH",
                    &format!("/api/members/{}", enc(member_id)),
                    Some(&body),
                    true,
                )
            }
            "removeMember" => {
                self.request(
                    "DELETE",
                    &format!(
                        "/api/members/{}",
                        enc(args["memberId"].as_str().unwrap_or(""))
                    ),
                    None,
                    true,
                )?;
                Ok(Value::Null)
            }
            "listTeams" => self.request("GET", "/api/teams", None, true),
            "createTeam" => self.request("POST", "/api/teams", Some(args), true),
            "updateTeam" => self.request(
                "PATCH",
                &format!("/api/teams/{}", enc(args["teamId"].as_str().unwrap_or(""))),
                Some(args),
                true,
            ),
            "deleteTeam" => {
                self.request(
                    "DELETE",
                    &format!("/api/teams/{}", enc(args["teamId"].as_str().unwrap_or(""))),
                    None,
                    true,
                )?;
                Ok(Value::Null)
            }
            "listSharedWorkspaces" => self.request("GET", "/api/workspaces", None, true),
            "createSharedWorkspace" => self.request("POST", "/api/workspaces", Some(args), true),
            "updateSharedWorkspace" => self.request(
                "PATCH",
                &format!("/api/workspaces/{}", enc(args["id"].as_str().unwrap_or(""))),
                Some(args),
                true,
            ),
            "deleteSharedWorkspace" => {
                self.request(
                    "DELETE",
                    &format!("/api/workspaces/{}", enc(args["id"].as_str().unwrap_or(""))),
                    None,
                    true,
                )?;
                Ok(Value::Null)
            }
            "publishActivity" => {
                if self.token().is_none() {
                    return Err("Not signed in to the team server.".into());
                }
                self.request("POST", "/api/activity", Some(args), true)
            }
            "teamActivity" => self.request("GET", "/api/activity", None, true),
            "checkOverlaps" => {
                let activity = self.request("GET", "/api/activity", None, true)?;
                let me = {
                    let cached = self.cached.lock().unwrap();
                    cached
                        .as_ref()
                        .and_then(|c| c["user"]["id"].as_str().map(|s| s.to_string()))
                }
                .unwrap_or_else(|| {
                    self.status(false)["user"]["id"]
                        .as_str()
                        .unwrap_or("")
                        .to_string()
                });
                let files: std::collections::HashSet<String> = args["modifiedFiles"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|f| f.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                let branch = args["branch"].as_str().unwrap_or("");
                let mut overlaps: Vec<Value> = Vec::new();
                if let Some(list) = activity.as_array() {
                    for a in list {
                        if a["userId"].as_str() == Some(me.as_str()) {
                            continue;
                        }
                        let overlap_files: Vec<String> = a["modifiedFiles"]
                            .as_array()
                            .map(|arr| {
                                arr.iter()
                                    .filter_map(|f| f.as_str())
                                    .filter(|f| files.contains(*f))
                                    .map(|s| s.to_string())
                                    .collect()
                            })
                            .unwrap_or_default();
                        let same_branch =
                            !branch.is_empty() && a["branch"].as_str() == Some(branch);
                        if !overlap_files.is_empty() || same_branch {
                            overlaps.push(json!({ "activity": a, "overlapFiles": overlap_files, "sameBranch": same_branch }));
                        }
                    }
                }
                Ok(Value::Array(overlaps))
            }
            "teamRadar" => {
                let _ = self.status(false);
                self.request("GET", "/api/radar", None, true)
            }
            "publishRadarItem" => {
                if self.token().is_none() {
                    return Err("Not signed in to the team server.".into());
                }
                self.request(
                    "POST",
                    "/api/radar",
                    Some(&json!({ "item": args["item"] })),
                    true,
                )
            }
            "getPolicies" => {
                let policy = self.request("GET", "/api/policies", None, true)?;
                let mut cached = self.cached.lock().unwrap();
                if let Some(c) = cached.as_mut() {
                    c["policy"] = policy.clone();
                }
                Ok(policy)
            }
            "updatePolicies" => {
                let policy = self.request("PUT", "/api/policies", Some(&args["policy"]), true)?;
                let mut cached = self.cached.lock().unwrap();
                if let Some(c) = cached.as_mut() {
                    c["policy"] = policy.clone();
                }
                Ok(policy)
            }
            "auditLogs" => {
                let mut q: Vec<String> = Vec::new();
                if let Some(v) = args["limit"].as_i64() {
                    q.push(format!("limit={v}"));
                }
                if let Some(v) = args["offset"].as_i64() {
                    q.push(format!("offset={v}"));
                }
                if let Some(v) = args["action"].as_str().filter(|s| !s.is_empty()) {
                    q.push(format!("action={}", enc(v)));
                }
                let path = if q.is_empty() {
                    "/api/audit".to_string()
                } else {
                    format!("/api/audit?{}", q.join("&"))
                };
                self.request("GET", &path, None, true)
            }
            "analytics" => self.request("GET", "/api/analytics", None, true),
            "directory" => self.request("GET", "/api/directory", None, true),
            "upsertDirectoryEntry" => {
                let entry = args["entry"].clone();
                if let Some(id) = entry["id"].as_str().filter(|s| !s.is_empty()) {
                    self.request("PATCH", &format!("/api/directory/{id}"), Some(&entry), true)
                } else {
                    self.request("POST", "/api/directory", Some(&entry), true)
                }
            }
            "deleteDirectoryEntry" => {
                self.request(
                    "DELETE",
                    &format!("/api/directory/{}", enc(args["id"].as_str().unwrap_or(""))),
                    None,
                    true,
                )?;
                Ok(Value::Null)
            }
            "ssoConfig" => self.request("GET", "/api/sso-config", None, true),
            "updateSsoConfig" => self.request("PUT", "/api/sso-config", Some(args), true),
            "updateOrg" => {
                let res = self.request("PATCH", "/api/org", Some(args), true)?;
                Ok(res["org"].clone())
            }
            "updateProfile" => self.request("PATCH", "/api/me", Some(args), true),
            "reportAiUsage" => {
                self.request("POST", "/api/usage/ai", Some(&json!({ "provider": args["provider"], "model": args["model"], "requests": args["requests"], "tokens": args["tokens"] })), true)?;
                Ok(Value::Null)
            }
            "ssoStart" => {
                let base = self.server_url();
                let protocol = if args["protocol"].as_str() == Some("saml") {
                    "saml"
                } else {
                    "oidc"
                };
                let org_id = args["orgId"].as_str().unwrap_or("");
                let res = self.request(
                    "POST",
                    &format!("/api/sso/{protocol}/{}/start", enc(org_id)),
                    Some(&json!({})),
                    false,
                )?;
                if let Some(url) = res["authorizeUrl"].as_str() {
                    open_external_url(url);
                }
                self.logger.info(
                    "team",
                    &format!("Started {} SSO against {base}", protocol.to_uppercase()),
                );
                Ok(res)
            }
            "ssoPoll" => {
                let poll_token = args["pollToken"].as_str().unwrap_or("");
                let res = self.request(
                    "GET",
                    &format!("/api/sso/poll/{}", enc(poll_token)),
                    None,
                    false,
                )?;
                if res["status"].as_str() == Some("complete") {
                    if let (Some(token), Some(user), Some(org)) =
                        (res["token"].as_str(), res.get("user"), res.get("org"))
                    {
                        let stored = self.store_session(token, user, org);
                        return Ok(
                            json!({ "status": "complete", "token": "stored", "user": stored["user"], "org": stored["org"] }),
                        );
                    }
                }
                Ok(res)
            }
            other => Err(format!("Unknown team action: {other}")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::validate_server_url;

    #[test]
    fn server_url_validation_requires_https_except_loopback() {
        assert_eq!(
            validate_server_url("https://team.example.com/").unwrap(),
            "https://team.example.com"
        );
        assert_eq!(
            validate_server_url("http://127.0.0.1:4620").unwrap(),
            "http://127.0.0.1:4620"
        );
        assert_eq!(
            validate_server_url("http://localhost:4620/").unwrap(),
            "http://localhost:4620"
        );
        assert_eq!(validate_server_url("").unwrap(), "");
        assert!(validate_server_url("http://team.example.com").is_err());
        assert!(validate_server_url("ftp://team.example.com").is_err());
        assert!(validate_server_url("https://user:pass@team.example.com").is_err());
        assert!(validate_server_url("https://team.example.com/a\nb").is_err());
    }
}
