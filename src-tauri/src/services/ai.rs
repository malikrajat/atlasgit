use crate::defaults::{ai_provider_presets, new_id, now_ms};
use crate::git::engine::GitEngine;
use crate::git::repository::{resolve_repo_path, validate_repo};
use crate::git::runner::{GitRunner, RunOptions};
use crate::services::team::TeamService;
use crate::services::vault::Vault;
use crate::store::Store;
use regex::Regex;
use serde_json::{json, Value};
use std::fs;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const MAX_CONTEXT_CHARS: usize = 16000;
/// OpenAI-compatible reasoning models (for example DeepSeek V4.1 Flash via OpenCode Go) count
/// reasoning tokens against `max_tokens`. Small per-feature caps (connection test, PR title,
/// branch name, ...) would otherwise be spent entirely on reasoning and leave `content` empty.
const MIN_COMPLETION_TOKENS: i64 = 4096;

fn trim_slash(url: &str) -> String {
    url.trim_end_matches('/').to_string()
}

/// Extracts visible text from an OpenAI-compatible content/reasoning field, which may be a
/// string, an array of `{ text }` parts, null, or absent.
fn message_field_text(value: &Value) -> String {
    if let Some(s) = value.as_str() {
        return s.to_string();
    }
    if let Some(arr) = value.as_array() {
        return arr
            .iter()
            .map(|part| {
                if let Some(s) = part.as_str() {
                    return s.to_string();
                }
                part["text"]
                    .as_str()
                    .or_else(|| part["content"].as_str())
                    .unwrap_or("")
                    .to_string()
            })
            .collect::<Vec<_>>()
            .join("");
    }
    String::new()
}

fn push_header_if_absent(headers: &mut Vec<(String, String)>, name: &str, value: String) {
    if !headers.iter().any(|(k, _)| k.eq_ignore_ascii_case(name)) {
        headers.push((name.to_string(), value));
    }
}

/// OpenCode Console / Go requires its own client User-Agent and a stable session ID in
/// `x-opencode-session`. Treat the built-in OpenCode presets as gateways even when a user (or a
/// test) overrides the base URL to a local proxy.
fn is_opencode_gateway(config: &Value) -> bool {
    let base = config["baseUrl"].as_str().unwrap_or("").to_lowercase();
    if base.contains("opencode.ai") {
        return true;
    }
    matches!(
        config["presetId"].as_str().unwrap_or(""),
        "opencode-go" | "opencode-console" | "opencode-zen"
    )
}

fn opencode_session_id(config: &Value) -> String {
    if let Some(sid) = config["sessionId"]
        .as_str()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        return sid.to_string();
    }
    let id: String = config["id"]
        .as_str()
        .unwrap_or("atlasgit")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(24)
        .collect();
    format!("ses_atlasgit{id}")
}

/// Per-request client headers shared by chat completions and model discovery: caller-provided
/// extra headers, an identifying User-Agent, and the OpenCode routing session for OpenCode gateways.
fn client_extra_headers(config: &Value) -> Vec<(String, String)> {
    let mut headers: Vec<(String, String)> = Vec::new();
    if let Some(map) = config.get("extraHeaders").and_then(|v| v.as_object()) {
        for (k, v) in map {
            if let Some(s) = v.as_str() {
                headers.push((k.clone(), s.to_string()));
            }
        }
    }
    push_header_if_absent(
        &mut headers,
        "User-Agent",
        format!("atlasgit/{}", env!("CARGO_PKG_VERSION")),
    );
    if is_opencode_gateway(config) {
        push_header_if_absent(
            &mut headers,
            "x-opencode-session",
            opencode_session_id(config),
        );
    }
    headers
}

/// Extracts model IDs from the common model-list response shapes (OpenAI/Anthropic `data[].id`,
/// Ollama `models[].name`, and plain arrays), preserving a stable sorted order.
fn push_model_id(ids: &mut Vec<String>, candidate: &str) {
    let id = candidate.trim();
    if !id.is_empty() && !ids.iter().any(|x| x == id) {
        ids.push(id.to_string());
    }
}

fn extract_model_ids(body: &str) -> Vec<String> {
    let Ok(json) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let mut ids: Vec<String> = Vec::new();
    if let Some(arr) = json["data"].as_array() {
        for item in arr {
            if let Some(id) = item["id"].as_str() {
                push_model_id(&mut ids, id);
            } else if let Some(id) = item["name"].as_str() {
                push_model_id(&mut ids, id);
            } else if let Some(id) = item.as_str() {
                push_model_id(&mut ids, id);
            }
        }
    }
    if let Some(arr) = json["models"].as_array() {
        for item in arr {
            if let Some(id) = item["id"].as_str() {
                push_model_id(&mut ids, id);
            } else if let Some(id) = item["name"].as_str() {
                push_model_id(&mut ids, id);
            } else if let Some(id) = item["model"].as_str() {
                push_model_id(&mut ids, id);
            } else if let Some(id) = item.as_str() {
                push_model_id(&mut ids, id);
            }
        }
    }
    if ids.is_empty() {
        if let Some(arr) = json.as_array() {
            for item in arr {
                if let Some(id) = item["id"].as_str() {
                    push_model_id(&mut ids, id);
                } else if let Some(id) = item["name"].as_str() {
                    push_model_id(&mut ids, id);
                } else if let Some(id) = item.as_str() {
                    push_model_id(&mut ids, id);
                }
            }
        }
    }
    ids.sort_by_key(|a| a.to_lowercase());
    ids
}

fn estimate_tokens(text: &str) -> i64 {
    ((text.chars().count() as f64 / 4.0).ceil() as i64).max(1)
}

fn truncate_chars(text: &str, max: usize) -> String {
    let count = text.chars().count();
    if count <= max {
        text.to_string()
    } else {
        let head: String = text.chars().take(max).collect();
        format!(
            "{head}\n\n… [truncated {} characters to protect context limits]",
            count - max
        )
    }
}

/// Validates and normalizes a Git branch/tag name proposed by AI before it can enter a plan.
fn valid_ref_name(raw: &str) -> Option<String> {
    let n = raw
        .trim()
        .trim_start_matches("refs/heads/")
        .trim_start_matches("refs/tags/")
        .to_string();
    if n.is_empty() || n.len() > 120 {
        return None;
    }
    if n.starts_with('-')
        || n.starts_with('.')
        || n.starts_with('/')
        || n.ends_with('.')
        || n.ends_with('/')
    {
        return None;
    }
    if n.ends_with(".lock") || n.contains("..") || n.contains("//") || n.contains("@{") {
        return None;
    }
    if n.contains(' ')
        || n.contains('~')
        || n.contains('^')
        || n.contains(':')
        || n.contains('?')
        || n.contains('*')
        || n.contains('[')
        || n.contains('\\')
    {
        return None;
    }
    if !n
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.'))
    {
        return None;
    }
    if n.split('/')
        .any(|p| p.is_empty() || p.starts_with('.') || p.ends_with(".lock") || p == "@")
    {
        return None;
    }
    Some(n)
}

pub fn redact_secrets(text: &str) -> String {
    let mut out = text.to_string();
    let patterns: Vec<(Regex, &str)> = vec![
        (Regex::new(r"(?s)-----BEGIN [A-Z ]*PRIVATE KEY-----.*?-----END [A-Z ]*PRIVATE KEY-----").unwrap(), "[REDACTED PRIVATE KEY]"),
        (Regex::new(r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b").unwrap(), "[REDACTED TOKEN]"),
        (Regex::new(r"\bgithub_pat_[A-Za-z0-9_]{20,}\b").unwrap(), "[REDACTED TOKEN]"),
        (Regex::new(r"\bglpat-[A-Za-z0-9_-]{16,}\b").unwrap(), "[REDACTED TOKEN]"),
        (Regex::new(r"\bsk-[A-Za-z0-9_-]{16,}\b").unwrap(), "[REDACTED KEY]"),
        (Regex::new(r"\bAKIA[0-9A-Z]{16}\b").unwrap(), "[REDACTED AWS KEY]"),
        (Regex::new(r"\b(xox[baprs])-[A-Za-z0-9-]{10,}\b").unwrap(), "[REDACTED SLACK TOKEN]"),
        (Regex::new(r#"(?i)((?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*)["']?[^\s"',;]{4,}["']?"#).unwrap(), "${1}[REDACTED]"),
    ];
    for (re, replacement) in patterns {
        out = re.replace_all(&out, replacement).to_string();
    }
    out
}

fn extract_json(text: &str) -> Result<Value, String> {
    let fenced = Regex::new(r"(?is)```(?:json)?\s*(.*?)```").unwrap();
    let candidate = fenced
        .captures(text)
        .and_then(|c| c.get(1))
        .map(|m| m.as_str().trim().to_string())
        .unwrap_or_else(|| text.trim().to_string());
    if let Ok(v) = serde_json::from_str::<Value>(&candidate) {
        return Ok(v);
    }
    let Some(start) = candidate.find(['[', '{']) else {
        return Err("The AI response did not contain JSON.".into());
    };
    let open = candidate[start..].chars().next().unwrap_or('{');
    let close = if open == '[' { ']' } else { '}' };
    let Some(end) = candidate.rfind(close) else {
        return Err("The AI response did not contain valid JSON.".into());
    };
    if end <= start {
        return Err("The AI response did not contain valid JSON.".into());
    }
    serde_json::from_str::<Value>(&candidate[start..=end])
        .map_err(|_| "The AI response was not valid JSON. Try again or switch models.".to_string())
}

pub fn make_hint(secret: &str) -> String {
    let s = secret.trim();
    let count = s.chars().count();
    if count <= 8 {
        return "••••••••".to_string();
    }
    let head: String = s.chars().take(3).collect();
    let tail: String = s.chars().skip(count - 3).collect();
    format!("{head}…{tail}")
}

fn http_post_json(
    url: &str,
    headers: &[(String, String)],
    body: &Value,
    timeout_secs: u64,
) -> Result<(u16, String), String> {
    let mut req = ureq::post(url).timeout(Duration::from_secs(timeout_secs));
    for (k, v) in headers {
        req = req.set(k, v);
    }
    match req.send_json(body.clone()) {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.into_string().map_err(|e| e.to_string())?;
            Ok((status, body))
        }
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            Ok((code, body))
        }
        Err(e) => Err(e.to_string()),
    }
}

fn http_get_json(
    url: &str,
    headers: &[(String, String)],
    timeout_secs: u64,
) -> Result<(u16, String), String> {
    let mut req = ureq::get(url).timeout(Duration::from_secs(timeout_secs));
    for (k, v) in headers {
        req = req.set(k, v);
    }
    match req.call() {
        Ok(resp) => {
            let status = resp.status();
            let body = resp.into_string().map_err(|e| e.to_string())?;
            Ok((status, body))
        }
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            Ok((code, body))
        }
        Err(e) => Err(e.to_string()),
    }
}

/// True for an https URL with a dotted host, or for loopback http(s) URLs used by
/// local model servers. Plain http to a remote host is rejected so API keys are
/// never transmitted unencrypted.
fn valid_http_url(url: &str) -> bool {
    crate::services::net::valid_endpoint_url(url)
}

fn start_of_today_ms() -> i64 {
    use chrono::{Local, TimeZone};
    let now = Local::now();
    let naive = now
        .date_naive()
        .and_hms_opt(0, 0, 0)
        .unwrap_or_else(|| now.naive_local());
    Local
        .from_local_datetime(&naive)
        .single()
        .map(|d| d.timestamp_millis())
        .unwrap_or_else(|| now.timestamp_millis() - 86_400_000)
}

pub struct AiService {
    pub store: Arc<Mutex<Store>>,
    pub vault: Vault,
    pub git: Arc<GitEngine>,
    pub logger: Arc<crate::services::logger::Logger>,
    pub team: Arc<TeamService>,
}

struct Completion {
    text: String,
    input_tokens: i64,
    output_tokens: i64,
}

impl AiService {
    pub fn new(
        store: Arc<Mutex<Store>>,
        git: Arc<GitEngine>,
        logger: Arc<crate::services::logger::Logger>,
        team: Arc<TeamService>,
    ) -> Self {
        let vault = Vault::new(store.clone());
        AiService {
            store,
            vault,
            git,
            logger,
            team,
        }
    }

    fn key_id(id: &str) -> String {
        format!("ai:{id}")
    }

    fn decorate(&self, config: &Value) -> Value {
        let id = config["id"].as_str().unwrap_or("");
        let key_id = Self::key_id(id);
        let hint = self
            .vault
            .hint(&key_id)
            .or_else(|| config["keyHint"].as_str().map(|s| s.to_string()));
        let has_key = self.vault.has(&key_id);
        let base_url = config["baseUrl"].as_str().unwrap_or("");
        let lower = base_url.to_lowercase();
        let local = lower.starts_with("http://localhost")
            || lower.starts_with("http://127.0.0.1")
            || lower.starts_with("http://[::1]")
            || lower.starts_with("https://localhost")
            || lower.starts_with("https://127.0.0.1")
            || lower.starts_with("https://[::1]");
        let kind = config["kind"].as_str().unwrap_or("");
        let model = config["model"].as_str().unwrap_or("");
        let configured = if kind == "azure-openai" {
            !model.is_empty() && !base_url.is_empty() && has_key
        } else {
            !model.is_empty() && !base_url.is_empty() && (has_key || kind == "ollama" || local)
        };
        let mut out = config.clone();
        out["hasKey"] = json!(has_key);
        out["keyHint"] = match hint {
            Some(h) => json!(h),
            None => Value::Null,
        };
        out["configured"] = json!(configured);
        out
    }

    pub fn list_providers(&self) -> Result<Value, String> {
        let st = self.store.lock().unwrap();
        let active = st.get_active_profile_id().unwrap_or_default();
        drop(st);
        let list = {
            let st = self.store.lock().unwrap();
            st.list_ai_providers()?
        };
        let filtered: Vec<Value> = list
            .into_iter()
            .filter(|c| c["profileId"].as_str().map(|p| p == active).unwrap_or(true))
            .map(|c| self.decorate(&c))
            .collect();
        Ok(Value::Array(filtered))
    }

    fn prefs_ai(&self) -> Value {
        let st = self.store.lock().unwrap();
        let pid = st.get_active_profile_id().unwrap_or_default();
        st.get_preferences(&pid)
            .map(|p| p["ai"].clone())
            .unwrap_or_else(|_| json!({}))
    }

    fn get_provider(&self, id: &str) -> Result<Option<Value>, String> {
        let st = self.store.lock().unwrap();
        st.get_ai_provider(id)
    }

    fn save_provider_raw(&self, args: &Value) -> Result<Value, String> {
        let preset_id = args["presetId"].as_str().unwrap_or("").trim().to_string();
        let preset = if preset_id.is_empty() {
            None
        } else {
            self.all_presets()
                .into_iter()
                .find(|p| p["id"].as_str() == Some(preset_id.as_str()))
        };
        let kind = args["kind"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .or_else(|| {
                preset
                    .as_ref()
                    .and_then(|p| p["kind"].as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_default();
        if !["openai-compatible", "anthropic", "ollama", "azure-openai"].contains(&kind.as_str()) {
            return Err(format!("Unsupported AI provider kind: {kind}"));
        }
        let explicit_id = args["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let mut existing = if let Some(id) = explicit_id.as_deref() {
            self.get_provider(id)?
        } else {
            None
        };
        let mut id = explicit_id
            .clone()
            .unwrap_or_else(|| format!("ai-{}", &new_id("")[..8]));
        let default_base = match kind.as_str() {
            "openai-compatible" => "https://api.openai.com/v1",
            "anthropic" => "https://api.anthropic.com/v1",
            "azure-openai" => "https://YOUR-RESOURCE.openai.azure.com",
            _ => "http://127.0.0.1:11434",
        };
        let raw_base = args["baseUrl"].as_str().unwrap_or("").trim().to_string();
        let base_raw = if !raw_base.is_empty() {
            raw_base
        } else if let Some(p) = preset
            .as_ref()
            .and_then(|p| p["baseUrl"].as_str())
            .filter(|s| !s.is_empty())
        {
            p.to_string()
        } else if let Some(eb) = existing
            .as_ref()
            .and_then(|e| e["baseUrl"].as_str())
            .filter(|s| !s.is_empty())
        {
            eb.to_string()
        } else {
            default_base.to_string()
        };
        let base_url = trim_slash(&base_raw);
        if !valid_http_url(&base_url) {
            return Err("Enter a valid http(s) base URL for the AI provider.".into());
        }
        let raw_model = args["model"].as_str().unwrap_or("").trim().to_string();
        let model = if !raw_model.is_empty() {
            raw_model
        } else if let Some(m) = preset
            .as_ref()
            .and_then(|p| p["defaultModel"].as_str())
            .filter(|s| !s.is_empty())
        {
            m.to_string()
        } else if let Some(em) = existing
            .as_ref()
            .and_then(|e| e["model"].as_str())
            .filter(|s| !s.is_empty())
        {
            em.to_string()
        } else {
            String::new()
        };
        if model.is_empty() {
            return Err("Model name or deployment name is required.".into());
        }
        let raw_label = args["label"].as_str().unwrap_or("").trim().to_string();
        let label = if !raw_label.is_empty() {
            raw_label
        } else if let Some(n) = preset
            .as_ref()
            .and_then(|p| p["name"].as_str())
            .filter(|s| !s.is_empty())
        {
            n.to_string()
        } else if let Some(el) = existing
            .as_ref()
            .and_then(|e| e["label"].as_str())
            .filter(|s| !s.is_empty())
        {
            el.to_string()
        } else {
            "AI Provider".to_string()
        };
        let active_profile = {
            let st = self.store.lock().unwrap();
            st.get_active_profile_id().unwrap_or_default()
        };
        let mut profile_id = existing
            .as_ref()
            .and_then(|e| e["profileId"].as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| active_profile.clone());
        // Re-saving the same hand-entered provider (for example double-clicking Save) must update
        // the existing provider instead of creating duplicate cards. Match the identity fields the
        // user sees and inherit the existing provider's stored key/session; clean up stale
        // duplicates left behind by older builds.
        if explicit_id.is_none() {
            let normalized = |s: &str| s.trim().trim_end_matches('/').to_lowercase();
            let providers = {
                let st = self.store.lock().unwrap();
                st.list_ai_providers()?
            };
            let mut matches: Vec<Value> = providers
                .into_iter()
                .filter(|p| {
                    let p_profile = p["profileId"].as_str().unwrap_or(active_profile.as_str());
                    let same_profile = if p_profile.is_empty() {
                        profile_id.is_empty()
                    } else {
                        p_profile == profile_id.as_str()
                    };
                    same_profile
                        && p["kind"].as_str().map(normalized) == Some(normalized(&kind))
                        && normalized(p["baseUrl"].as_str().unwrap_or("")) == normalized(&base_url)
                        && p["model"].as_str().map(|s| s.trim()) == Some(model.as_str())
                        && normalized(p["label"].as_str().unwrap_or("")) == normalized(&label)
                })
                .collect();
            if !matches.is_empty() {
                let chosen = matches.remove(0);
                if let Some(chosen_id) = chosen["id"].as_str() {
                    id = chosen_id.to_string();
                    if let Some(pid) = chosen["profileId"].as_str() {
                        profile_id = pid.to_string();
                    }
                    existing = Some(chosen);
                }
                let duplicate_ids: Vec<String> = matches
                    .iter()
                    .filter_map(|p| p["id"].as_str().map(|s| s.to_string()))
                    .collect();
                for dup_id in duplicate_ids {
                    {
                        let st = self.store.lock().unwrap();
                        let _ = st.delete_ai_provider(&dup_id);
                    }
                    self.vault.delete(&Self::key_id(&dup_id));
                }
            }
        }
        let mut key_hint = existing
            .as_ref()
            .and_then(|e| e["keyHint"].as_str())
            .map(|s| s.to_string());
        let key_in = args["apiKey"].as_str().unwrap_or("").trim().to_string();
        if !key_in.is_empty() {
            let hint = make_hint(&key_in);
            self.vault.set(&Self::key_id(&id), &key_in, &hint)?;
            key_hint = Some(hint);
        }
        let extra_headers = args
            .get("extraHeaders")
            .filter(|v| v.is_object())
            .cloned()
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e.get("extraHeaders"))
                    .cloned()
            })
            .unwrap_or_else(|| json!({}));
        let category = args["category"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .or_else(|| {
                preset
                    .as_ref()
                    .and_then(|p| p["category"].as_str())
                    .map(|s| s.to_string())
            })
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e["category"].as_str())
                    .map(|s| s.to_string())
            });
        let api_version = args["apiVersion"]
            .as_str()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e["apiVersion"].as_str())
                    .map(|s| s.to_string())
            });
        let effective_preset = if !preset_id.is_empty() {
            Some(preset_id.clone())
        } else {
            existing
                .as_ref()
                .and_then(|e| e["presetId"].as_str())
                .map(|s| s.to_string())
        };
        let opencode_gateway = base_url.to_lowercase().contains("opencode.ai")
            || matches!(
                effective_preset.as_deref(),
                Some("opencode-go") | Some("opencode-console") | Some("opencode-zen")
            );
        let session_id = existing
            .as_ref()
            .and_then(|e| e["sessionId"].as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                if opencode_gateway {
                    Some(format!("ses_{}", new_id("").replace('-', "")))
                } else {
                    None
                }
            });
        let mut config = json!({
            "id": id, "label": label, "kind": kind, "baseUrl": base_url, "model": model,
            "profileId": profile_id, "hasKey": key_hint.is_some(), "configured": false, "extraHeaders": extra_headers
        });
        if let Some(h) = &key_hint {
            config["keyHint"] = json!(h);
        }
        if let Some(p) = effective_preset {
            config["presetId"] = json!(p);
        }
        if let Some(c) = category {
            config["category"] = json!(c);
        }
        if let Some(v) = api_version {
            config["apiVersion"] = json!(v);
        }
        if let Some(sid) = session_id {
            config["sessionId"] = json!(sid);
        }
        {
            let st = self.store.lock().unwrap();
            st.save_ai_provider(&config)?;
        }
        Ok(self.decorate(&config))
    }

    fn remove_provider(&self, id: &str) -> Result<(), String> {
        {
            let st = self.store.lock().unwrap();
            st.delete_ai_provider(id)?;
        }
        self.vault.delete(&Self::key_id(id));
        Ok(())
    }

    fn complete(
        &self,
        config: &Value,
        api_key: Option<&str>,
        system: &str,
        prompt: &str,
        max_tokens: i64,
    ) -> Result<Completion, String> {
        let kind = config["kind"].as_str().unwrap_or("");
        let label = config["label"].as_str().unwrap_or("AI provider");
        let base_url = trim_slash(config["baseUrl"].as_str().unwrap_or(""));
        let model = config["model"].as_str().unwrap_or("");
        let extra_headers = client_extra_headers(config);

        if kind == "openai-compatible" {
            let url = format!("{base_url}/chat/completions");
            #[allow(clippy::too_many_arguments)]
            fn do_request(
                label: &str,
                url: &str,
                model: &str,
                api_key: Option<&str>,
                extra_headers: &[(String, String)],
                system: &str,
                prompt: &str,
                max_tokens: i64,
                minimal: bool,
            ) -> Result<Completion, String> {
                let mut body = json!({
                    "model": model,
                    "messages": [{ "role": "system", "content": system }, { "role": "user", "content": prompt }],
                    "stream": false
                });
                if !minimal {
                    body["temperature"] = json!(0.2);
                    body["max_tokens"] = json!(max_tokens.max(MIN_COMPLETION_TOKENS));
                }
                let mut headers =
                    vec![("Content-Type".to_string(), "application/json".to_string())];
                if let Some(k) = api_key.filter(|s| !s.is_empty()) {
                    headers.push(("Authorization".into(), format!("Bearer {k}")));
                }
                headers.extend(extra_headers.iter().cloned());
                let (status, text) = http_post_json(url, &headers, &body, 120)
                    .map_err(|e| format!("{label} request failed: {e}"))?;
                let json: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
                if !(200..300).contains(&status) {
                    let msg = json["error"]["message"]
                        .as_str()
                        .map(|s| s.to_string())
                        .or_else(|| json["message"].as_str().map(|s| s.to_string()))
                        .unwrap_or_else(|| text.chars().take(300).collect::<String>());
                    if !minimal && status == 400 {
                        let lower = msg.to_lowercase();
                        if lower.contains("max_tokens")
                            || lower.contains("temperature")
                            || lower.contains("unsupported")
                        {
                            return do_request(
                                label,
                                url,
                                model,
                                api_key,
                                extra_headers,
                                system,
                                prompt,
                                max_tokens,
                                true,
                            );
                        }
                    }
                    return Err(format!("{label} ({status}): {msg}"));
                }
                let choice = &json["choices"][0];
                let message = &choice["message"];
                let mut content = message_field_text(&message["content"]);
                // Some OpenAI-compatible gateways (notably OpenCode Go's DeepSeek V4.1 Flash
                // route) intermittently deliver the assistant's reply only in
                // reasoning_content/reasoning while content is empty/null. Accept that text
                // instead of failing with a misleading "empty response" error.
                if content.trim().is_empty() {
                    for candidate in [
                        &message["reasoning_content"],
                        &message["reasoning"],
                        &choice["reasoning_content"],
                        &choice["reasoning"],
                    ] {
                        let fallback = message_field_text(candidate);
                        if !fallback.trim().is_empty() {
                            content = fallback;
                            break;
                        }
                    }
                }
                let trimmed = content.trim().to_string();
                if trimmed.is_empty() {
                    let finish = choice["finish_reason"].as_str().unwrap_or("unknown");
                    return Err(format!("{label} returned an empty response (finish_reason: {finish}). The model may have spent its output budget on reasoning or stopped before producing visible text; try again or switch models."));
                }
                let input_tokens = json["usage"]["prompt_tokens"]
                    .as_i64()
                    .unwrap_or_else(|| estimate_tokens(&format!("{system}{prompt}")));
                let output_tokens = json["usage"]["completion_tokens"]
                    .as_i64()
                    .unwrap_or_else(|| estimate_tokens(&trimmed));
                Ok(Completion {
                    text: trimmed,
                    input_tokens,
                    output_tokens,
                })
            }
            return do_request(
                label,
                &url,
                model,
                api_key,
                &extra_headers,
                system,
                prompt,
                max_tokens,
                false,
            );
        }

        if kind == "anthropic" {
            let url = format!("{base_url}/messages");
            let body = json!({
                "model": model, "max_tokens": max_tokens, "system": system,
                "messages": [{ "role": "user", "content": prompt }]
            });
            let mut headers = vec![
                ("Content-Type".to_string(), "application/json".to_string()),
                ("x-api-key".to_string(), api_key.unwrap_or("").to_string()),
                ("anthropic-version".to_string(), "2023-06-01".to_string()),
            ];
            headers.extend(extra_headers);
            let (status, text) = http_post_json(&url, &headers, &body, 120)
                .map_err(|e| format!("{label} request failed: {e}"))?;
            let json: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
            if !(200..300).contains(&status) {
                let msg = json["error"]["message"]
                    .as_str()
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| text.chars().take(300).collect());
                return Err(format!("{label} ({status}): {msg}"));
            }
            let content = json["content"]
                .as_array()
                .map(|arr| {
                    arr.iter()
                        .filter(|c| c["type"].as_str() == Some("text"))
                        .map(|c| c["text"].as_str().unwrap_or(""))
                        .collect::<Vec<_>>()
                        .join("")
                })
                .unwrap_or_default();
            let trimmed = content.trim().to_string();
            if trimmed.is_empty() {
                return Err(format!("{label} returned an empty response."));
            }
            let input_tokens = json["usage"]["input_tokens"]
                .as_i64()
                .unwrap_or_else(|| estimate_tokens(&format!("{system}{prompt}")));
            let output_tokens = json["usage"]["output_tokens"]
                .as_i64()
                .unwrap_or_else(|| estimate_tokens(&trimmed));
            return Ok(Completion {
                text: trimmed,
                input_tokens,
                output_tokens,
            });
        }

        if kind == "azure-openai" {
            let dep = model;
            let api_ver = config["apiVersion"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("2024-10-21");
            let url = format!(
                "{base_url}/openai/deployments/{dep}/chat/completions?api-version={api_ver}"
            );
            let key = api_key
                .filter(|s| !s.is_empty())
                .ok_or_else(|| format!("{label}: Azure OpenAI API key is required."))?;
            let body = json!({
                "messages": [{ "role": "system", "content": system }, { "role": "user", "content": prompt }],
                "temperature": 0.2, "max_tokens": max_tokens
            });
            let mut headers = vec![
                ("Content-Type".to_string(), "application/json".to_string()),
                ("api-key".to_string(), key.to_string()),
            ];
            headers.extend(extra_headers);
            let (status, text) = http_post_json(&url, &headers, &body, 120)
                .map_err(|e| format!("{label} request failed: {e}"))?;
            let json: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
            if !(200..300).contains(&status) {
                let msg = json["error"]["message"]
                    .as_str()
                    .map(|s| s.to_string())
                    .or_else(|| json["message"].as_str().map(|s| s.to_string()))
                    .unwrap_or_else(|| text.chars().take(300).collect::<String>());
                return Err(format!("{label} ({status}): {msg}"));
            }
            let message = &json["choices"][0]["message"];
            let content = if let Some(s) = message["content"].as_str() {
                s.to_string()
            } else if let Some(arr) = message["content"].as_array() {
                arr.iter()
                    .map(|c| c["text"].as_str().unwrap_or(""))
                    .collect::<Vec<_>>()
                    .join("")
            } else {
                String::new()
            };
            let trimmed = content.trim().to_string();
            if trimmed.is_empty() {
                return Err(format!("{label} returned an empty response."));
            }
            let input_tokens = json["usage"]["prompt_tokens"]
                .as_i64()
                .unwrap_or_else(|| estimate_tokens(&format!("{system}{prompt}")));
            let output_tokens = json["usage"]["completion_tokens"]
                .as_i64()
                .unwrap_or_else(|| estimate_tokens(&trimmed));
            return Ok(Completion {
                text: trimmed,
                input_tokens,
                output_tokens,
            });
        }

        // Ollama native API
        let url = format!("{base_url}/api/chat");
        let body = json!({
            "model": model, "stream": false,
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": prompt }],
            "options": { "temperature": 0.2 }
        });
        let mut headers = vec![("Content-Type".to_string(), "application/json".to_string())];
        headers.extend(extra_headers);
        let (status, text) = http_post_json(&url, &headers, &body, 180)
            .map_err(|e| format!("Cannot reach Ollama at {base_url}: {e}"))?;
        let json: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
        if !(200..300).contains(&status) {
            let msg = json["error"]
                .as_str()
                .map(|s| s.to_string())
                .unwrap_or_else(|| text.chars().take(300).collect());
            return Err(format!("Ollama ({status}): {msg}"));
        }
        let content = json["message"]["content"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let trimmed = content.trim().to_string();
        if trimmed.is_empty() {
            return Err("Ollama returned an empty response.".into());
        }
        let input_tokens = json["prompt_eval_count"]
            .as_i64()
            .unwrap_or_else(|| estimate_tokens(&format!("{system}{prompt}")));
        let output_tokens = json["eval_count"]
            .as_i64()
            .unwrap_or_else(|| estimate_tokens(&trimmed));
        Ok(Completion {
            text: trimmed,
            input_tokens,
            output_tokens,
        })
    }

    fn list_models_for_config(
        &self,
        config: &Value,
        api_key: Option<&str>,
    ) -> Result<Vec<String>, String> {
        let kind = config["kind"].as_str().unwrap_or("openai-compatible");
        let label = config["label"].as_str().unwrap_or("AI provider");
        let base_url = trim_slash(config["baseUrl"].as_str().unwrap_or(""));
        if !valid_http_url(&base_url) {
            return Err("Enter a valid http(s) base URL first.".into());
        }
        let mut headers = client_extra_headers(config);
        let url = match kind {
            "anthropic" => {
                push_header_if_absent(&mut headers, "anthropic-version", "2023-06-01".to_string());
                if let Some(k) = api_key.filter(|s| !s.is_empty()) {
                    headers.push(("x-api-key".to_string(), k.to_string()));
                }
                format!("{base_url}/models")
            }
            "azure-openai" => {
                let api_ver = config["apiVersion"]
                    .as_str()
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .unwrap_or("2024-10-21");
                if let Some(k) = api_key.filter(|s| !s.is_empty()) {
                    headers.push(("api-key".to_string(), k.to_string()));
                }
                format!("{base_url}/openai/models?api-version={api_ver}")
            }
            "ollama" => {
                if base_url.ends_with("/v1") {
                    format!("{base_url}/models")
                } else {
                    format!("{base_url}/api/tags")
                }
            }
            _ => {
                if let Some(k) = api_key.filter(|s| !s.is_empty()) {
                    headers.push(("Authorization".to_string(), format!("Bearer {k}")));
                }
                format!("{base_url}/models")
            }
        };
        let (status, text) = http_get_json(&url, &headers, 20)
            .map_err(|e| format!("{label}: could not load model list: {e}"))?;
        if !(200..300).contains(&status) {
            let json: Value = serde_json::from_str(&text).unwrap_or_else(|_| json!({}));
            let msg = json["error"]["message"]
                .as_str()
                .map(|s| s.to_string())
                .or_else(|| json["error"].as_str().map(|s| s.to_string()))
                .or_else(|| json["message"].as_str().map(|s| s.to_string()))
                .unwrap_or_else(|| text.chars().take(240).collect::<String>());
            return Err(format!("{label} ({status}): {msg}"));
        }
        let models = extract_model_ids(&text);
        if models.is_empty() {
            return Err(format!(
                "{label}: the endpoint returned no models. Enter the model ID manually."
            ));
        }
        Ok(models)
    }

    /// Fetches the model list for the provider settings currently being edited, without saving.
    fn list_models(&self, args: &Value) -> Result<Value, String> {
        let id = args["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let existing = if let Some(id) = id.as_deref() {
            self.get_provider(id)?
        } else {
            None
        };
        let kind = args["kind"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e["kind"].as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| "openai-compatible".to_string());
        let base_in = args["baseUrl"].as_str().unwrap_or("").trim();
        let base_url = trim_slash(if base_in.is_empty() {
            existing
                .as_ref()
                .and_then(|e| e["baseUrl"].as_str())
                .unwrap_or("")
        } else {
            base_in
        });
        let extra_headers = args
            .get("extraHeaders")
            .filter(|v| v.is_object())
            .cloned()
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e.get("extraHeaders"))
                    .cloned()
            })
            .unwrap_or_else(|| json!({}));
        let api_version = args["apiVersion"]
            .as_str()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e["apiVersion"].as_str())
                    .map(|s| s.to_string())
            });
        let label = args["label"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .or_else(|| existing.as_ref().and_then(|e| e["label"].as_str()))
            .unwrap_or("AI provider");
        let mut config = json!({
            "id": id.as_deref().unwrap_or("atlasgit"),
            "label": label,
            "kind": kind,
            "baseUrl": base_url,
            "extraHeaders": extra_headers,
        });
        if let Some(preset_id) = args["presetId"].as_str().filter(|s| !s.trim().is_empty()) {
            config["presetId"] = json!(preset_id);
        } else if let Some(preset_id) = existing.as_ref().and_then(|e| e["presetId"].as_str()) {
            config["presetId"] = json!(preset_id);
        }
        if let Some(v) = api_version {
            config["apiVersion"] = json!(v);
        }
        if let Some(sid) = existing.as_ref().and_then(|e| e["sessionId"].as_str()) {
            config["sessionId"] = json!(sid);
        }
        let api_key = args["apiKey"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                id.as_deref()
                    .and_then(|id| self.vault.get(&Self::key_id(id)).ok().flatten())
            });
        let models = self.list_models_for_config(&config, api_key.as_deref())?;
        Ok(json!({ "models": models }))
    }

    /// Tests the provider settings currently in the Add/Edit dialog without saving them first.
    fn test_provider_config(&self, args: &Value) -> Result<Value, String> {
        let id = args["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let existing = if let Some(id) = id.as_deref() {
            self.get_provider(id)?
        } else {
            None
        };
        let kind = args["kind"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(|s| s.trim().to_string())
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e["kind"].as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_default();
        if !["openai-compatible", "anthropic", "ollama", "azure-openai"].contains(&kind.as_str()) {
            return Ok(
                json!({ "ok": false, "message": format!("Unsupported AI provider kind: {kind}") }),
            );
        }
        let base_in = args["baseUrl"].as_str().unwrap_or("").trim();
        let base_url = trim_slash(if base_in.is_empty() {
            existing
                .as_ref()
                .and_then(|e| e["baseUrl"].as_str())
                .unwrap_or("")
        } else {
            base_in
        });
        if !valid_http_url(&base_url) {
            return Ok(
                json!({ "ok": false, "message": "Enter a valid http(s) base URL for the AI provider." }),
            );
        }
        let model_in = args["model"].as_str().unwrap_or("").trim();
        let model = if model_in.is_empty() {
            existing
                .as_ref()
                .and_then(|e| e["model"].as_str())
                .unwrap_or("")
                .to_string()
        } else {
            model_in.to_string()
        };
        if model.is_empty() {
            return Ok(
                json!({ "ok": false, "message": "Model name or deployment name is required." }),
            );
        }
        let label = args["label"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .or_else(|| existing.as_ref().and_then(|e| e["label"].as_str()))
            .unwrap_or("AI provider")
            .to_string();
        let extra_headers = args
            .get("extraHeaders")
            .filter(|v| v.is_object())
            .cloned()
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e.get("extraHeaders"))
                    .cloned()
            })
            .unwrap_or_else(|| json!({}));
        let api_version = args["apiVersion"]
            .as_str()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                existing
                    .as_ref()
                    .and_then(|e| e["apiVersion"].as_str())
                    .map(|s| s.to_string())
            });
        let mut config = json!({
            "id": id.clone().unwrap_or_else(|| "atlasgit".to_string()),
            "label": label,
            "kind": kind,
            "baseUrl": base_url,
            "model": model.clone(),
            "extraHeaders": extra_headers,
        });
        if let Some(preset_id) = args["presetId"].as_str().filter(|s| !s.trim().is_empty()) {
            config["presetId"] = json!(preset_id);
        } else if let Some(preset_id) = existing.as_ref().and_then(|e| e["presetId"].as_str()) {
            config["presetId"] = json!(preset_id);
        }
        if let Some(v) = api_version {
            config["apiVersion"] = json!(v);
        }
        if let Some(sid) = existing.as_ref().and_then(|e| e["sessionId"].as_str()) {
            config["sessionId"] = json!(sid);
        }
        let api_key = args["apiKey"]
            .as_str()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .or_else(|| {
                id.as_deref()
                    .and_then(|id| self.vault.get(&Self::key_id(id)).ok().flatten())
            });
        match self.complete(
            &config,
            api_key.as_deref(),
            "You are a connectivity test.",
            "Reply with exactly: OK",
            512,
        ) {
            Ok(res) => Ok(json!({
                "ok": true,
                "message": format!("Connected to {} ({}). Response: {}", config["label"].as_str().unwrap_or(""), model, res.text.chars().take(40).collect::<String>())
            })),
            Err(e) => Ok(json!({ "ok": false, "message": e })),
        }
    }

    fn test_provider(&self, id: &str) -> Result<Value, String> {
        let Some(config) = self.get_provider(id)? else {
            return Ok(json!({ "ok": false, "message": "AI provider not found." }));
        };
        let api_key = self.vault.get(&Self::key_id(id)).ok().flatten();
        match self.complete(
            &config,
            api_key.as_deref(),
            "You are a connectivity test.",
            "Reply with exactly: OK",
            512,
        ) {
            Ok(res) => {
                let mut updated = config.clone();
                updated["configured"] = json!(true);
                {
                    let st = self.store.lock().unwrap();
                    let _ = st.save_ai_provider(&updated);
                }
                Ok(
                    json!({ "ok": true, "message": format!("Connected to {} ({}). Response: {}", config["label"].as_str().unwrap_or(""), config["model"].as_str().unwrap_or(""), res.text.chars().take(40).collect::<String>()) }),
                )
            }
            Err(e) => Ok(json!({ "ok": false, "message": e })),
        }
    }

    fn effective_settings(
        &self,
        feature: &str,
    ) -> Result<(Value, Option<String>, bool, i64, i64), String> {
        let prefs = self.prefs_ai();
        if prefs["enabled"].as_bool() != Some(true) {
            return Err("AI is disabled. Enable it in Preferences -> AI and configure a provider with your own key or local model.".into());
        }
        let group = match feature {
            "commit-message" | "commit-composer" | "recompose-commits" => "commit",
            "explain-commit" | "explain-commits" | "explain-branch" | "explain-working"
            | "code-review" | "changelog" | "pre-commit-review" | "explain-file" => "explain",
            "conflict-resolution" => "conflict",
            "pr-title" | "pr-description" => "pr",
            "stash-message" => "stash",
            "repo-brief" | "standup-summary" | "copilot-chat" | "command-plan" => "copilot",
            _ => "custom",
        };
        let override_id = prefs["featureProviders"][group]
            .as_str()
            .unwrap_or("")
            .to_string();
        let active_id = if !override_id.is_empty() && self.get_provider(&override_id)?.is_some() {
            override_id
        } else {
            prefs["activeProviderId"].as_str().unwrap_or("").to_string()
        };
        let Some(config) = self.get_provider(&active_id)? else {
            return Err(
                "No active AI provider selected. Configure one in Preferences -> AI.".into(),
            );
        };
        let decorated = self.decorate(&config);
        if decorated["configured"].as_bool() != Some(true) {
            return Err(format!(
                "{} is not fully configured (base URL, model, and API key for hosted providers).",
                config["label"].as_str().unwrap_or("Provider")
            ));
        }
        let policy = self.team.get_policy();
        if let Some(pol) = &policy {
            if pol["byokEnabled"].as_bool() == Some(false) {
                return Err(
                    "Your organization AI policy disables bring-your-own-key providers.".into(),
                );
            }
            let allowed: Vec<String> = pol["allowedProviders"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            let kind = config["kind"].as_str().unwrap_or("");
            if !allowed.is_empty() && !allowed.iter().any(|k| k == kind) {
                return Err(format!(
                    "Your organization AI policy does not allow {kind} providers."
                ));
            }
        }
        let api_key = self.vault.get(&Self::key_id(&active_id)).ok().flatten();
        let redact = prefs["redactSecrets"].as_bool().unwrap_or(true)
            || policy
                .as_ref()
                .and_then(|p| p["redactSecrets"].as_bool())
                .unwrap_or(false);
        let policy_req = policy
            .as_ref()
            .and_then(|p| p["dailyRequestLimit"].as_i64())
            .unwrap_or(0);
        let policy_tok = policy
            .as_ref()
            .and_then(|p| p["dailyTokenLimit"].as_i64())
            .unwrap_or(0);
        let req_limits: Vec<i64> = [prefs["dailyRequestLimit"].as_i64().unwrap_or(0), policy_req]
            .into_iter()
            .filter(|n| *n > 0)
            .collect();
        let tok_limits: Vec<i64> = [prefs["dailyTokenLimit"].as_i64().unwrap_or(0), policy_tok]
            .into_iter()
            .filter(|n| *n > 0)
            .collect();
        let limit_requests = req_limits.into_iter().min().unwrap_or(0);
        let limit_tokens = tok_limits.into_iter().min().unwrap_or(0);
        Ok((config, api_key, redact, limit_requests, limit_tokens))
    }

    fn check_limits(&self, limit_requests: i64, limit_tokens: i64) -> Result<(), String> {
        let today = {
            let st = self.store.lock().unwrap();
            st.ai_usage_today(start_of_today_ms())?
        };
        if limit_requests > 0 && today.0 >= limit_requests {
            return Err(format!(
                "Daily AI request limit reached ({}/{}). Adjust it in Preferences ▸ AI.",
                today.0, limit_requests
            ));
        }
        if limit_tokens > 0 && today.1 >= limit_tokens {
            return Err(format!(
                "Daily AI token limit reached ({}/{}). Adjust it in Preferences ▸ AI.",
                today.1, limit_tokens
            ));
        }
        Ok(())
    }

    fn run_completion(
        &self,
        feature: &str,
        system: &str,
        prompt: &str,
        extra_instructions: &str,
        max_tokens: i64,
    ) -> Result<Value, String> {
        let (config, api_key, redact, limit_requests, limit_tokens) =
            self.effective_settings(feature)?;
        self.check_limits(limit_requests, limit_tokens)?;
        if config["baseUrl"].as_str().unwrap_or("").is_empty() {
            return Err("AI provider base URL is missing.".into());
        }
        let prefs = self.prefs_ai();
        let global_instr = prefs["globalInstructions"].as_str().unwrap_or("").trim();
        let full_system = [system, global_instr, extra_instructions]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");
        let final_prompt = if redact {
            redact_secrets(prompt)
        } else {
            prompt.to_string()
        };
        let provider_id = config["id"].as_str().unwrap_or("").to_string();
        let model = config["model"].as_str().unwrap_or("").to_string();
        match self.complete(
            &config,
            api_key.as_deref(),
            &full_system,
            &final_prompt,
            max_tokens,
        ) {
            Ok(res) => {
                {
                    let st = self.store.lock().unwrap();
                    let _ = st.add_ai_usage(
                        now_ms(),
                        &provider_id,
                        &model,
                        feature,
                        res.input_tokens,
                        res.output_tokens,
                        1,
                        true,
                        None,
                    );
                }
                self.logger.info(
                    "ai",
                    &format!(
                        "AI {feature} completed via {}/{} ({} tokens)",
                        config["label"].as_str().unwrap_or(""),
                        model,
                        res.input_tokens + res.output_tokens
                    ),
                );
                Ok(json!({ "text": res.text, "providerId": provider_id, "model": model }))
            }
            Err(err) => {
                let est_in = estimate_tokens(&format!("{full_system}{final_prompt}"));
                {
                    let st = self.store.lock().unwrap();
                    let _ = st.add_ai_usage(
                        now_ms(),
                        &provider_id,
                        &model,
                        feature,
                        est_in,
                        0,
                        1,
                        false,
                        Some(&err),
                    );
                }
                Err(err)
            }
        }
    }

    fn repo_context(
        &self,
        repo_path: &str,
    ) -> Result<(crate::git::repository::ValidatedRepo, Value), String> {
        if repo_path.is_empty() {
            return Err("A repository is required for this AI action.".into());
        }
        let runner = self.git.runner();
        let v = validate_repo(&runner, repo_path).map_err(|e| e.message)?;
        let snap = self.git.snapshot(&v.path, Some(&v))?;
        Ok((v, snap))
    }

    fn raw_diff(&self, repo: &str, args: &[&str]) -> String {
        let runner = self.git.runner();
        let mut opts = RunOptions::env("GIT_OPTIONAL_LOCKS", "0");
        opts.max_buffer = Some(8 * 1024 * 1024);
        runner
            .run(repo, args, &opts)
            .map(|r| r.stdout)
            .unwrap_or_default()
    }

    fn diff_for_ai(&self, repo_path: &str, source: Value) -> Result<String, String> {
        let res = self
            .git
            .invoke(repo_path, "getDiff", &json!({ "source": source }))?;
        let mut chunks: Vec<String> = Vec::new();
        if let Some(files) = res["files"].as_array() {
            for f in files {
                chunks.push(format!(
                    "File: {} ({}) +{}/-{}",
                    f["path"].as_str().unwrap_or(""),
                    f["status"].as_str().unwrap_or(""),
                    f["additions"].as_i64().unwrap_or(0),
                    f["deletions"].as_i64().unwrap_or(0)
                ));
                if let Some(hunks) = f["hunks"].as_array() {
                    for h in hunks {
                        chunks.push(h["header"].as_str().unwrap_or("").to_string());
                        if let Some(lines) = h["lines"].as_array() {
                            for l in lines {
                                let prefix = match l["kind"].as_str().unwrap_or("") {
                                    "add" => "+",
                                    "del" => "-",
                                    "context" => " ",
                                    _ => "",
                                };
                                chunks.push(format!(
                                    "{prefix}{}",
                                    l["content"].as_str().unwrap_or("")
                                ));
                            }
                        }
                    }
                }
            }
        }
        Ok(truncate_chars(&chunks.join("\n"), MAX_CONTEXT_CHARS))
    }

    fn working_diff(&self, repo_path: &str) -> Result<(String, Vec<String>), String> {
        let (v, snap) = self.repo_context(repo_path)?;
        let mut diff = self.raw_diff(
            &v.path,
            &["diff", "HEAD", "--no-color", "--no-ext-diff", "-M"],
        );
        if diff.trim().is_empty() {
            diff = self.raw_diff(
                &v.path,
                &["diff", "--cached", "--no-color", "--no-ext-diff", "-M"],
            );
        }
        let mut files: Vec<String> = Vec::new();
        if let Some(arr) = snap["files"].as_array() {
            for f in arr {
                let Some(path) = f["path"].as_str() else {
                    continue;
                };
                files.push(path.to_string());
                if f["kind"].as_str() == Some("untracked") && files.len() <= 20 {
                    if let Ok(abs) = resolve_repo_path(&v.path, path) {
                        if std::path::Path::new(&abs).exists() {
                            if let Ok(content) = fs::read_to_string(&abs) {
                                if content.contains('\0') {
                                    diff.push_str(&format!("\ndiff --git a/{path} b/{path}\nnew file mode 100644\nBinary file (not shown)\n"));
                                } else {
                                    let lines: Vec<&str> = content.split('\n').collect();
                                    diff.push_str(&format!("\ndiff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n+++ b/{path}\n@@ -0,0 +1,{} @@\n", lines.len()));
                                    for l in &lines {
                                        diff.push('+');
                                        diff.push_str(l);
                                        diff.push('\n');
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        Ok((truncate_chars(&diff, MAX_CONTEXT_CHARS), files))
    }

    fn git_output(&self, repo: &str, args: &[&str]) -> String {
        let runner = self.git.runner();
        let mut opts = RunOptions::env("GIT_OPTIONAL_LOCKS", "0");
        opts.max_buffer = Some(4 * 1024 * 1024);
        runner
            .run(repo, args, &opts)
            .map(|r| r.stdout)
            .unwrap_or_default()
    }

    /// Plain-text description of the real repository state for Copilot prompts.
    fn repo_state_text(&self, snap: &Value) -> String {
        let head = &snap["head"];
        let head_kind = head["type"].as_str().unwrap_or("unknown");
        let branch = head["branch"].as_str().unwrap_or("");
        let sha: String = head["sha"]
            .as_str()
            .unwrap_or("")
            .chars()
            .take(10)
            .collect();
        let mut out = String::new();
        if head_kind == "branch" && !branch.is_empty() {
            out.push_str(&format!("Current branch: {branch} (HEAD {sha})\n"));
        } else if head_kind == "detached" {
            out.push_str(&format!("Detached HEAD at {sha}\n"));
        } else {
            out.push_str(&format!("Unborn branch: {branch} (no commits yet)\n"));
        }
        let upstream = head["upstream"].as_str().unwrap_or("");
        let ahead = head["ahead"]
            .as_i64()
            .unwrap_or_else(|| snap["ahead"].as_i64().unwrap_or(0));
        let behind = head["behind"]
            .as_i64()
            .unwrap_or_else(|| snap["behind"].as_i64().unwrap_or(0));
        if !upstream.is_empty() {
            out.push_str(&format!(
                "Upstream: {upstream}; ahead {ahead}, behind {behind}\n"
            ));
        } else {
            out.push_str("Upstream: none\n");
        }
        if let Some(kind) = snap["operation"]["kind"].as_str().filter(|s| !s.is_empty()) {
            let conflicts = snap["operation"]["conflicts"]
                .as_array()
                .map(|a| a.len())
                .unwrap_or(0);
            out.push_str(&format!(
                "Operation in progress: {kind} ({conflicts} conflicted file(s))\n"
            ));
        }
        let files = snap["files"].as_array().cloned().unwrap_or_default();
        if files.is_empty() {
            out.push_str("Working tree: clean (no uncommitted changes)\n");
        } else {
            let mut staged: Vec<String> = Vec::new();
            let mut unstaged: Vec<String> = Vec::new();
            let mut untracked: Vec<String> = Vec::new();
            let mut conflicted: Vec<String> = Vec::new();
            for f in &files {
                let path = f["path"].as_str().unwrap_or("");
                if path.is_empty() {
                    continue;
                }
                let kind = f["kind"].as_str().unwrap_or("modified");
                if f["conflicted"].as_bool() == Some(true) {
                    conflicted.push(format!("{path} ({kind})"));
                } else if kind == "untracked" {
                    untracked.push(path.to_string());
                } else {
                    if f["staged"].as_bool() == Some(true) {
                        staged.push(format!("{path} ({kind})"));
                    }
                    if f["unstaged"].as_bool() == Some(true) {
                        unstaged.push(format!("{path} ({kind})"));
                    }
                }
            }
            out.push_str(&format!("Working tree: {} changed file(s)\n", files.len()));
            if !conflicted.is_empty() {
                out.push_str(&format!("  Conflicted: {}\n", conflicted.join(", ")));
            }
            if !staged.is_empty() {
                out.push_str(&format!("  Staged: {}\n", staged.join(", ")));
            }
            if !unstaged.is_empty() {
                out.push_str(&format!("  Unstaged: {}\n", unstaged.join(", ")));
            }
            if !untracked.is_empty() {
                out.push_str(&format!("  Untracked: {}\n", untracked.join(", ")));
            }
        }
        let stashes = snap["stashes"].as_array().cloned().unwrap_or_default();
        if !stashes.is_empty() {
            let list: Vec<String> = stashes
                .iter()
                .take(5)
                .map(|s| {
                    format!(
                        "stash@{{{}}}: {}",
                        s["index"].as_i64().unwrap_or(0),
                        s["message"].as_str().unwrap_or("")
                    )
                })
                .collect();
            out.push_str(&format!(
                "Stashes ({}): {}\n",
                stashes.len(),
                list.join(" | ")
            ));
        }
        let branches = snap["branches"].as_array().cloned().unwrap_or_default();
        let locals: Vec<String> = branches
            .iter()
            .filter(|b| b["isRemote"].as_bool() != Some(true))
            .filter_map(|b| {
                let name = b["name"].as_str()?;
                let b_ahead = b["ahead"].as_i64().unwrap_or(0);
                let b_behind = b["behind"].as_i64().unwrap_or(0);
                if b["isCurrent"].as_bool() == Some(true) {
                    Some(format!("{name} (current)"))
                } else if b_ahead > 0 || b_behind > 0 {
                    Some(format!("{name} (ahead {b_ahead}, behind {b_behind})"))
                } else {
                    Some(name.to_string())
                }
            })
            .collect();
        if !locals.is_empty() {
            out.push_str(&format!("Local branches: {}\n", locals.join(", ")));
        }
        let remotes = snap["remotes"].as_array().cloned().unwrap_or_default();
        if !remotes.is_empty() {
            let names: Vec<String> = remotes
                .iter()
                .filter_map(|r| r["name"].as_str().map(|s| s.to_string()))
                .collect();
            out.push_str(&format!("Remotes: {}\n", names.join(", ")));
        }
        let tags = snap["tags"].as_array().cloned().unwrap_or_default();
        if !tags.is_empty() {
            let names: Vec<String> = tags
                .iter()
                .rev()
                .take(5)
                .filter_map(|t| t["name"].as_str().map(|s| s.to_string()))
                .collect();
            out.push_str(&format!("Recent tags: {}\n", names.join(", ")));
        }
        out
    }

    fn settings_extra(&self, feature: &str, specific: &str) -> String {
        let prefs = self.prefs_ai();
        let mut parts: Vec<&str> = vec![specific];
        let pick = |key: &str| -> &str { prefs[key].as_str().unwrap_or("") };
        if feature == "commit-message" && !pick("commitInstructions").is_empty() {
            parts.push(pick("commitInstructions"));
        }
        if (feature.starts_with("explain")
            || matches!(
                feature,
                "code-review" | "pre-commit-review" | "explain-file"
            ))
            && !pick("explainInstructions").is_empty()
        {
            parts.push(pick("explainInstructions"));
        }
        if feature == "conflict-resolution" && !pick("conflictInstructions").is_empty() {
            parts.push(pick("conflictInstructions"));
        }
        if feature.starts_with("pr-") && !pick("prInstructions").is_empty() {
            parts.push(pick("prInstructions"));
        }
        parts
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn pr_context(
        &self,
        repo_path: &str,
        source_branch: &str,
        target_branch: &str,
    ) -> Result<String, String> {
        let (v, snap) = self.repo_context(repo_path)?;
        let source = if !source_branch.is_empty() {
            source_branch.to_string()
        } else {
            snap["head"]["branch"].as_str().unwrap_or("").to_string()
        };
        if source.is_empty() {
            return Err("No source branch selected.".into());
        }
        let target = if target_branch.is_empty() {
            "main".to_string()
        } else {
            target_branch.to_string()
        };
        let range = format!("{target}..{source}");
        let runner = self.git.runner();
        let log = runner
            .run(
                &v.path,
                &["log", "--format=%h %s%n%b", &range],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .map(|r| r.stdout)
            .unwrap_or_default();
        let three = format!("{target}...{source}");
        let diff = self.raw_diff(
            &v.path,
            &["diff", "--no-color", "--no-ext-diff", "-M", &three],
        );
        if log.trim().is_empty() && diff.trim().is_empty() {
            return Err(format!("No changes found between {target} and {source}."));
        }
        Ok(format!(
            "Source: {source}\nTarget: {target}\n\nCommits:\n{}\n\nDiff:\n{}",
            truncate_chars(&log, 5000),
            truncate_chars(&diff, 10000)
        ))
    }

    pub fn generate(&self, args: &Value) -> Result<Value, String> {
        let feature = args["feature"].as_str().unwrap_or("custom");
        let payload = args.get("payload").cloned().unwrap_or_else(|| json!({}));
        let repo_path = args["repoPath"].as_str().unwrap_or("");
        match feature {
            "commit-message" => {
                let (_v, snap) = self.repo_context(repo_path)?;
                let staged_count = snap["files"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter(|f| {
                                f["staged"].as_bool() == Some(true)
                                    || f["conflicted"].as_bool() == Some(true)
                            })
                            .count()
                    })
                    .unwrap_or(0);
                if staged_count == 0 {
                    return Err("Stage some changes first so the AI can summarize them.".into());
                }
                let diff = self.diff_for_ai(repo_path, json!({ "type": "staged" }))?;
                if diff.trim().is_empty() {
                    return Err("No staged diff is available for the AI.".into());
                }
                self.run_completion(feature, "You write clear Git commit messages. Reply with only the commit message in plain text (no markdown fences, no quotes). First line: imperative summary, max 72 characters. Then optionally a blank line and a concise body wrapped at 72 characters explaining what changed and why.", &format!("Staged changes:\n{diff}"), &self.settings_extra(feature, "Use Conventional Commits style when it fits the change."), 500)
            }
            "explain-commit" => {
                let sha = payload["sha"].as_str().unwrap_or("").to_string();
                let details =
                    self.git
                        .invoke(repo_path, "getCommitDetails", &json!({ "sha": sha }))?;
                let diff = self.diff_for_ai(repo_path, json!({ "type": "commit", "sha": sha }))?;
                let prompt = format!(
                    "Commit: {}\nAuthor: {}\nMessage:\n{}\n\n{}\n\nDiff:\n{}",
                    details["sha"].as_str().unwrap_or(""),
                    details["authorName"].as_str().unwrap_or(""),
                    details["subject"].as_str().unwrap_or(""),
                    details["body"].as_str().unwrap_or(""),
                    diff
                );
                self.run_completion(feature, "You explain Git commits to developers. Reply in concise plain text (short summary + bullet points). Explain intent, behavior changes, and any risks you can infer from the actual diff.", &prompt, &self.settings_extra(feature, ""), 800)
            }
            "explain-commits" => {
                let shas: Vec<String> = payload["shas"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                if shas.is_empty() {
                    return Err("Select at least one commit to explain.".into());
                }
                let runner = self.git.runner();
                let _v = validate_repo(&runner, repo_path).map_err(|e| e.message)?;
                let mut parts: Vec<String> = Vec::new();
                let selected: Vec<String> = shas.iter().take(12).cloned().collect();
                for sha in &selected {
                    let details =
                        self.git
                            .invoke(repo_path, "getCommitDetails", &json!({ "sha": sha }))?;
                    let diff = self
                        .diff_for_ai(repo_path, json!({ "type": "commit", "sha": sha }))
                        .unwrap_or_default();
                    let files: Vec<String> = details["files"]
                        .as_array()
                        .map(|a| {
                            a.iter()
                                .take(20)
                                .map(|f| {
                                    format!(
                                        "{} {} (+{}/-{})",
                                        f["kind"].as_str().unwrap_or("modified"),
                                        f["path"].as_str().unwrap_or(""),
                                        f["additions"].as_i64().unwrap_or(0),
                                        f["deletions"].as_i64().unwrap_or(0)
                                    )
                                })
                                .collect()
                        })
                        .unwrap_or_default();
                    parts.push(format!(
                        "Commit {} ({})
Author: {} <{}>
Date: {}
Message:
{}
{}
Files:
{}
Diff:
{}",
                        details["sha"].as_str().unwrap_or(sha),
                        &sha.chars().take(7).collect::<String>(),
                        details["authorName"].as_str().unwrap_or(""),
                        details["authorEmail"].as_str().unwrap_or(""),
                        details["authorDate"].as_str().unwrap_or(""),
                        details["subject"].as_str().unwrap_or(""),
                        details["body"].as_str().unwrap_or(""),
                        files.join(
                            "
"
                        ),
                        truncate_chars(&diff, 5000)
                    ));
                }
                let prompt = format!(
                    "Selected commits ({}):
{}",
                    selected.len(),
                    truncate_chars(
                        &parts.join(
                            "

---

"
                        ),
                        15000
                    )
                );
                self.run_completion(feature, "You explain Git commits to developers. You receive one or more commits with their messages and diffs. Reply in concise plain text: a short overall summary, then bullet points per commit or theme describing intent, behavior changes, and risks. Note how the commits relate to each other when several are selected.", &prompt, &self.settings_extra(feature, ""), 1100)
            }
            "explain-branch" => {
                let (v, snap) = self.repo_context(repo_path)?;
                let branch = payload["branch"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string())
                    .or_else(|| snap["head"]["branch"].as_str().map(|s| s.to_string()))
                    .unwrap_or_default();
                if branch.is_empty() {
                    return Err("No branch selected to explain.".into());
                }
                let mut base = payload["base"].as_str().unwrap_or("").to_string();
                if base.is_empty() {
                    let branches = snap["branches"].as_array().cloned().unwrap_or_default();
                    let cur = branches.iter().find(|b| {
                        b["isRemote"].as_bool() != Some(true)
                            && b["name"].as_str() == Some(branch.as_str())
                    });
                    if let Some(up) = cur
                        .and_then(|c| c["upstream"].as_str())
                        .filter(|s| !s.is_empty())
                    {
                        base = up.to_string();
                    } else {
                        for cand in ["main", "master"] {
                            if cand != branch
                                && branches.iter().any(|b| {
                                    b["isRemote"].as_bool() != Some(true)
                                        && b["name"].as_str() == Some(cand)
                                })
                            {
                                base = cand.to_string();
                                break;
                            }
                        }
                    }
                }
                if base.is_empty() {
                    return Err(
                        "Could not determine a base branch. Pass a base branch to compare against."
                            .into(),
                    );
                }
                let runner = self.git.runner();
                let range = format!("{base}..{branch}");
                let log = runner
                    .run(
                        &v.path,
                        &["log", "--format=%h %s%n%b", &range],
                        &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
                    )
                    .map(|r| r.stdout)
                    .unwrap_or_default();
                let three = format!("{base}...{branch}");
                let diff = self.raw_diff(
                    &v.path,
                    &["diff", "--no-color", "--no-ext-diff", "-M", &three],
                );
                if log.trim().is_empty() {
                    return Err(format!(
                        "Branch \"{branch}\" has no commits ahead of \"{base}\"."
                    ));
                }
                let prompt = format!(
                    "Branch: {branch}\nBase: {base}\n\nCommits:\n{}\n\nDiff:\n{}",
                    truncate_chars(&log, 6000),
                    truncate_chars(&diff, MAX_CONTEXT_CHARS)
                );
                self.run_completion(feature, "You summarize feature branches for code reviewers. Produce a plain-text summary of what this branch changes, why it appears to exist, notable risks, and a short review checklist. Base it only on the commits and diff.", &prompt, &self.settings_extra(feature, ""), 900)
            }
            "explain-working" => {
                let (diff, _files) = self.working_diff(repo_path)?;
                if diff.trim().is_empty() {
                    return Err("No working-directory changes to explain.".into());
                }
                self.run_completion(feature, "You summarize uncommitted working changes. Reply in plain text with a short overview and bullet points describing each logical change and anything that looks unfinished or risky.", &format!("Working directory diff:\n{diff}"), &self.settings_extra(feature, ""), 800)
            }
            "conflict-resolution" => {
                let path = payload["path"].as_str().unwrap_or("").to_string();
                let file =
                    self.git
                        .invoke(repo_path, "getConflictFile", &json!({ "path": path }))?;
                if file["binary"].as_bool() == Some(true) {
                    return Err("Binary conflicts must be resolved by choosing current or incoming content.".into());
                }
                let prompt = format!(
                    "Current (ours):\n{}\n\nCommon ancestor (base):\n{}\n\nIncoming (theirs):\n{}",
                    file["oursText"].as_str().unwrap_or(""),
                    file["baseText"].as_str().unwrap_or(""),
                    file["theirsText"].as_str().unwrap_or("")
                );
                self.run_completion(feature, "You help resolve Git merge conflicts. You receive the current version, common ancestor, and incoming version of a file. Produce a single merged version of the whole file that preserves the intent of both sides. Reply with ONLY the merged file content (no explanations, no markdown fences). Do not include conflict markers.", &prompt, &self.settings_extra(feature, "If the changes are incompatible, prefer keeping both intents in a coherent way and preserve surrounding code exactly."), 2500)
            }
            "pr-title" => {
                let ctx = self.pr_context(
                    repo_path,
                    payload["sourceBranch"].as_str().unwrap_or(""),
                    payload["targetBranch"].as_str().unwrap_or(""),
                )?;
                self.run_completion(feature, "Write a concise pull request title (max 72 characters) for the changes below. Reply with only the title text.", &ctx, &self.settings_extra(feature, ""), 80)
            }
            "pr-description" => {
                let ctx = self.pr_context(
                    repo_path,
                    payload["sourceBranch"].as_str().unwrap_or(""),
                    payload["targetBranch"].as_str().unwrap_or(""),
                )?;
                self.run_completion(feature, "Write a clear pull request description in Markdown with a short Summary section and a Test plan section with checklist items. Base it only on the diff.", &ctx, &self.settings_extra(feature, ""), 700)
            }
            "stash-message" => {
                let (diff, _files) = self.working_diff(repo_path)?;
                if diff.trim().is_empty() {
                    return Err("No changes to describe for a stash message.".into());
                }
                let res = self.run_completion(feature, "Write a short work-in-progress stash message (max 60 characters), plain text only.", &format!("Changes being stashed:\n{diff}"), &self.settings_extra(feature, ""), 60)?;
                let text = res["text"]
                    .as_str()
                    .unwrap_or("")
                    .trim_matches(|c| c == '"' || c == '\'' || c == '`')
                    .split('\n')
                    .next()
                    .unwrap_or("")
                    .chars()
                    .take(80)
                    .collect::<String>();
                let mut out = res.clone();
                out["text"] = json!(text);
                Ok(out)
            }
            "code-review" => {
                let diff = if payload["sha"].as_str().filter(|s| !s.is_empty()).is_some() {
                    self.diff_for_ai(
                        repo_path,
                        json!({ "type": "commit", "sha": payload["sha"] }),
                    )?
                } else if payload["sourceBranch"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .is_some()
                    && payload["targetBranch"]
                        .as_str()
                        .filter(|s| !s.is_empty())
                        .is_some()
                {
                    let (v, _snap) = self.repo_context(repo_path)?;
                    let three = format!(
                        "{}...{}",
                        payload["targetBranch"].as_str().unwrap_or(""),
                        payload["sourceBranch"].as_str().unwrap_or("")
                    );
                    truncate_chars(
                        &self.raw_diff(
                            &v.path,
                            &["diff", "--no-color", "--no-ext-diff", "-M", &three],
                        ),
                        MAX_CONTEXT_CHARS,
                    )
                } else {
                    self.working_diff(repo_path)?.0
                };
                if diff.trim().is_empty() {
                    return Err("Nothing to review in the selected changes.".into());
                }
                self.run_completion(feature, "You are a careful senior code reviewer. Review only the provided diff. Reply in plain text with sections: Summary, Findings (ordered by severity, each with file and reasoning), Questions, and Suggested tests. If you see no issues, say so honestly.", &format!("Diff to review:\n{diff}"), &self.settings_extra(feature, ""), 1200)
            }
            "changelog" => {
                let (v, _snap) = self.repo_context(repo_path)?;
                let from = payload["from"].as_str().unwrap_or("");
                let to = payload["to"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .unwrap_or("HEAD");
                let range = if !from.is_empty() {
                    format!("{from}..{to}")
                } else {
                    to.to_string()
                };
                let runner = self.git.runner();
                let log = runner
                    .run(
                        &v.path,
                        &["log", "--format=%h %s%n%b", &range],
                        &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
                    )
                    .map(|r| r.stdout)
                    .unwrap_or_default();
                if log.trim().is_empty() {
                    return Err("No commits found in the selected range.".into());
                }
                let prompt = format!("Commits ({range}):\n{}", truncate_chars(&log, 14000));
                self.run_completion(feature, "Generate a Markdown changelog for the commits below. Group under Features, Fixes, Improvements, and Other. Use concise bullet points and include short commit hashes in parentheses. Do not invent changes.", &prompt, &self.settings_extra(feature, ""), 1200)
            }
            "pre-commit-review" => {
                let (_v, snap) = self.repo_context(repo_path)?;
                let staged_count = snap["files"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter(|f| {
                                f["staged"].as_bool() == Some(true)
                                    || f["conflicted"].as_bool() == Some(true)
                            })
                            .count()
                    })
                    .unwrap_or(0);
                if staged_count == 0 {
                    return Err(
                        "Stage some changes first so the AI can review them before you commit."
                            .into(),
                    );
                }
                let diff = self.diff_for_ai(repo_path, json!({ "type": "staged" }))?;
                if diff.trim().is_empty() {
                    return Err("No staged diff is available to review.".into());
                }
                self.run_completion(feature, "You are a careful senior reviewer performing a pre-commit review of staged changes. Review only the provided staged diff. Reply in plain text with: Verdict (Ready to commit / Needs attention), then Findings ordered by severity (blocker/high/medium/low) with the file name and reasoning, then Suggested tests, then a one-line commit message suggestion. If there are no real issues, say so clearly and keep it brief. Do not invent files or changes.", &format!("Staged changes to review:\n{diff}"), &self.settings_extra(feature, "Err on the side of useful, concrete findings; avoid generic style nitpicks."), 1300)
            }
            "branch-name" => {
                let description = payload["description"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let mut context = String::new();
                if !description.is_empty() {
                    context.push_str(&format!("Description: {description}\n"));
                }
                if let Ok((diff, files)) = self.working_diff(repo_path) {
                    if !diff.trim().is_empty() {
                        context.push_str(&format!(
                            "Changed files:\n{}\n\nWorking diff:\n{}\n",
                            files.join("\n"),
                            truncate_chars(&diff, 6000)
                        ));
                    }
                }
                if context.trim().is_empty() {
                    return Err("Describe what the branch is for or make some working changes so the AI can suggest a name.".into());
                }
                let res = self.run_completion(feature, "Suggest a short Git branch name for the change described below. Reply with ONLY the branch name on one line: lowercase, words separated by hyphens, with a conventional prefix such as feat/, fix/, chore/, docs/, refactor/ or test/ when it fits. Max 48 characters. No quotes and no explanation.", &context, &self.settings_extra(feature, ""), 40)?;
                let raw = res["text"].as_str().unwrap_or("");
                let lowered = raw
                    .lines()
                    .next()
                    .unwrap_or("")
                    .trim()
                    .trim_matches(|c| c == '"' || c == '\'' || c == '`')
                    .to_lowercase();
                let mut name: String = lowered
                    .chars()
                    .map(|c| {
                        if c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '_' | '.') {
                            c
                        } else if c.is_whitespace() {
                            '-'
                        } else {
                            '\0'
                        }
                    })
                    .filter(|c| *c != '\0')
                    .collect();
                while name.contains("--") {
                    name = name.replace("--", "-");
                }
                while name.contains("//") {
                    name = name.replace("//", "/");
                }
                while name.contains("..") {
                    name = name.replace("..", ".");
                }
                let name: String = name
                    .trim_matches(|c| c == '-' || c == '/' || c == '.')
                    .chars()
                    .take(60)
                    .collect();
                if name.is_empty() {
                    return Err("The AI did not return a usable branch name. Try again or type one manually.".into());
                }
                let mut out = res.clone();
                out["text"] = json!(name);
                Ok(out)
            }
            "explain-file" => {
                let path = payload["path"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .replace('\\', "/");
                if path.is_empty() {
                    return Err("Choose a file to explain.".into());
                }
                if path.starts_with('/') || path.contains(':') || path.split('/').any(|p| p == "..")
                {
                    return Err("Invalid repository file path.".into());
                }
                let (v, _snap) = self.repo_context(repo_path)?;
                let runner = self.git.runner();
                let rev = payload["rev"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .map(|s| s.to_string());
                let history = runner
                    .run(
                        &v.path,
                        &[
                            "log",
                            "--follow",
                            "--format=%h %ad %an: %s",
                            "--date=short",
                            "-n",
                            "20",
                            "--",
                            &path,
                        ],
                        &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
                    )
                    .map(|r| r.stdout)
                    .unwrap_or_default();
                let history = if history.trim().is_empty() {
                    String::from("(no commit history for this path)")
                } else {
                    history
                };
                let diff = if let Some(sha) = rev.as_deref() {
                    self.diff_for_ai(
                        repo_path,
                        json!({ "type": "commit", "sha": sha, "path": path }),
                    )
                    .unwrap_or_default()
                } else {
                    self.diff_for_ai(repo_path, json!({ "type": "worktree", "path": path }))
                        .unwrap_or_default()
                };
                let content = if let Some(sha) = rev.as_deref() {
                    runner
                        .run(
                            &v.path,
                            &["show", &format!("{sha}:{path}")],
                            &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
                        )
                        .map(|x| x.stdout)
                        .unwrap_or_default()
                } else {
                    resolve_repo_path(&v.path, &path)
                        .ok()
                        .and_then(|abs| fs::read_to_string(abs).ok())
                        .unwrap_or_default()
                };
                let content = if content.contains('\0') {
                    String::from("(binary file)")
                } else {
                    truncate_chars(&content, 12000)
                };
                if content.trim().is_empty() && history.trim().is_empty() && diff.trim().is_empty()
                {
                    return Err("No readable content or history was found for this file.".into());
                }
                let prompt = format!(
                    "File: {path}\nRecent history:\n{}\n\nDiff:\n{}\n\nFile content:\n{}",
                    truncate_chars(&history, 3000),
                    truncate_chars(&diff, 8000),
                    content
                );
                self.run_completion(feature, "You explain a single file in a repository to a developer. Based only on the provided path, recent commit history, diff and file content, explain what the file is for, its key parts or flow, recent notable changes and any risks or follow-ups. Be concise and use plain text with short sections and bullet points.", &prompt, &self.settings_extra(feature, ""), 1000)
            }
            "gitignore" => {
                let (v, _snap) = self.repo_context(repo_path)?;
                let root = std::path::Path::new(&v.path);
                let mut entries: Vec<String> = Vec::new();
                if let Ok(rd) = fs::read_dir(root) {
                    for e in rd.flatten().take(120) {
                        let name = e.file_name().to_string_lossy().to_string();
                        if name == ".git" {
                            continue;
                        }
                        let kind = if e.path().is_dir() { "dir" } else { "file" };
                        entries.push(format!("{kind}: {name}"));
                    }
                }
                entries.sort();
                let mut manifests = String::new();
                for m in [
                    "package.json",
                    "Cargo.toml",
                    "pyproject.toml",
                    "requirements.txt",
                    "go.mod",
                    "pom.xml",
                    "build.gradle",
                    "build.gradle.kts",
                    "composer.json",
                    "Gemfile",
                    "deno.json",
                    "vite.config.ts",
                    "next.config.js",
                    "tsconfig.json",
                ] {
                    let p = root.join(m);
                    if p.is_file() {
                        if let Ok(txt) = fs::read_to_string(&p) {
                            manifests.push_str(&format!(
                                "--- {m} ---\n{}\n",
                                truncate_chars(&txt, 1500)
                            ));
                        }
                    }
                }
                if let Ok(rd) = fs::read_dir(root) {
                    for e in rd.flatten() {
                        let name = e.file_name().to_string_lossy().to_string();
                        if name.to_lowercase().ends_with(".csproj")
                            || name.to_lowercase().ends_with(".sln")
                        {
                            if let Ok(txt) = fs::read_to_string(e.path()) {
                                manifests.push_str(&format!(
                                    "--- {name} ---\n{}\n",
                                    truncate_chars(&txt, 800)
                                ));
                            }
                        }
                    }
                }
                if entries.is_empty() && manifests.is_empty() {
                    return Err(
                        "The repository folder is empty; nothing to base a .gitignore on.".into(),
                    );
                }
                let existing = fs::read_to_string(root.join(".gitignore")).unwrap_or_default();
                let prompt = format!("Repository root entries:\n{}\n\nBuild/dependency manifest hints:\n{}\n\nExisting .gitignore:\n{}", truncate_chars(&entries.join("\n"), 4000), truncate_chars(&manifests, 6000), truncate_chars(&existing, 2000));
                let res = self.run_completion(feature, "Write a practical .gitignore for this repository based on its detected languages, frameworks and build tools. Reply with ONLY the .gitignore contents (lines starting with # are fine). Do not include markdown fences or explanations. Include secrets like .env, dependency folders, build outputs and OS/editor junk that fit the detected stack. Do not ignore source code or lockfiles that should be committed.", &prompt, &self.settings_extra(feature, ""), 900)?;
                let raw = res["text"].as_str().unwrap_or("");
                let cleaned = raw
                    .trim()
                    .trim_start_matches("```gitignore")
                    .trim_start_matches("```")
                    .trim_end_matches("```")
                    .trim()
                    .to_string();
                if cleaned.is_empty() {
                    return Err("The AI did not return any .gitignore content. Try again.".into());
                }
                let mut out = res.clone();
                out["text"] = json!(cleaned);
                Ok(out)
            }
            "repo-brief" => {
                let (v, snap) = self.repo_context(repo_path)?;
                let state = self.repo_state_text(&snap);
                let log = self.git_output(
                    &v.path,
                    &["log", "--date=short", "--format=%h %ad %an: %s", "-n", "15"],
                );
                let (diff, _files) = self.working_diff(repo_path).unwrap_or_default();
                let prompt = format!(
                    "Repository: {}\n\nRepository state:\n{}\nRecent commits (newest first):\n{}\n\nUncommitted working diff (truncated):\n{}",
                    snap["name"].as_str().unwrap_or("repository"),
                    state,
                    if log.trim().is_empty() { "(no commits yet)" } else { log.trim() },
                    if diff.trim().is_empty() { "(none)".to_string() } else { truncate_chars(&diff, 8000) }
                );
                self.run_completion(feature, "You are atlasgit Copilot, a concise Git workflow assistant. Based ONLY on the real repository state, recent commits and diff provided, write a plain-text project brief with exactly three short sections: \"Where you are\" (1-2 sentences), \"What needs attention\" (bullets, only real issues visible in the state), and \"Suggested next steps\" (2-4 numbered, concrete Git actions such as staging, committing, merging, pulling or pushing specific files or branches). Do not invent files, branches or commits.", &prompt, &self.settings_extra(feature, ""), 750)
            }
            "standup-summary" => {
                let (v, snap) = self.repo_context(repo_path)?;
                let days = payload["days"].as_i64().unwrap_or(7).clamp(1, 60);
                let author_name = self
                    .git_output(&v.path, &["config", "user.name"])
                    .trim()
                    .to_string();
                let author_email = self
                    .git_output(&v.path, &["config", "user.email"])
                    .trim()
                    .to_string();
                let since = format!("{days} days ago");
                let mut log = String::new();
                if !author_email.is_empty() {
                    log = self.git_output(
                        &v.path,
                        &[
                            "log",
                            "--since",
                            &since,
                            &format!("--author={author_email}"),
                            "--date=short",
                            "--format=%h %ad %s%n%b",
                            "-n",
                            "80",
                        ],
                    );
                }
                if log.trim().is_empty() && !author_name.is_empty() {
                    log = self.git_output(
                        &v.path,
                        &[
                            "log",
                            "--since",
                            &since,
                            &format!("--author={author_name}"),
                            "--date=short",
                            "--format=%h %ad %s%n%b",
                            "-n",
                            "80",
                        ],
                    );
                }
                if log.trim().is_empty() {
                    log = self.git_output(
                        &v.path,
                        &[
                            "log",
                            "--since",
                            &since,
                            "--date=short",
                            "--format=%h %ad %an: %s%n%b",
                            "-n",
                            "80",
                        ],
                    );
                }
                let state = self.repo_state_text(&snap);
                let (diff, _files) = self.working_diff(repo_path).unwrap_or_default();
                if log.trim().is_empty() && diff.trim().is_empty() {
                    return Err(format!("No commits or uncommitted changes found in the last {days} day(s) to summarize."));
                }
                let who = if author_name.is_empty() {
                    "(unknown)".to_string()
                } else {
                    author_name.clone()
                };
                let email = if author_email.is_empty() {
                    "(unknown)".to_string()
                } else {
                    author_email.clone()
                };
                let prompt = format!(
                    "Time window: last {days} day(s)\nDeveloper: {who} <{email}>\nRepository state:\n{state}\nCommits in window:\n{}\n\nUncommitted working diff (truncated):\n{}",
                    if log.trim().is_empty() { "(none)" } else { log.trim() },
                    if diff.trim().is_empty() { "(none)".to_string() } else { truncate_chars(&diff, 5000) }
                );
                self.run_completion(feature, "You write concise developer standup / progress updates from real Git history. Use ONLY the provided commits and repository state. Reply in plain text with short sections: Done (grouped bullets with short commit hashes), In progress (uncommitted work or current branch), Blockers or risks (only if visible; say None if none), Next steps (1-3 concrete suggestions).", &prompt, &self.settings_extra(feature, ""), 650)
            }
            "copilot-chat" => {
                let (v, snap) = self.repo_context(repo_path)?;
                let state = self.repo_state_text(&snap);
                let log = self.git_output(
                    &v.path,
                    &["log", "--date=short", "--format=%h %ad %an: %s", "-n", "12"],
                );
                let (diff, files) = self.working_diff(repo_path).unwrap_or_default();
                let mut convo = String::new();
                if let Some(msgs) = payload["messages"].as_array() {
                    let start = msgs.len().saturating_sub(12);
                    for m in &msgs[start..] {
                        let role = match m["role"].as_str().unwrap_or("user") {
                            "assistant" => "Assistant",
                            _ => "Developer",
                        };
                        let content = truncate_chars(m["content"].as_str().unwrap_or(""), 2000);
                        if !content.trim().is_empty() {
                            convo.push_str(&format!("{role}: {content}\n"));
                        }
                    }
                }
                let question = payload["question"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if question.is_empty() && convo.trim().is_empty() {
                    return Err("Ask a question about this repository.".into());
                }
                if !question.is_empty() {
                    convo.push_str(&format!("Developer: {question}\n"));
                }
                let prompt = format!(
                    "Repository: {}\n{state}Changed files: {}\nRecent commits (newest first):\n{}\n\nWorking tree diff (truncated):\n{}\n\nConversation:\n{}",
                    snap["name"].as_str().unwrap_or("repository"),
                    if files.is_empty() { "(none)".to_string() } else { files.join(", ") },
                    if log.trim().is_empty() { "(no commits yet)" } else { log.trim() },
                    if diff.trim().is_empty() { "(clean working tree)".to_string() } else { truncate_chars(&diff, 8000) },
                    convo.trim()
                );
                self.run_completion(feature, "You are atlasgit Copilot, an expert Git and software-engineering assistant inside a desktop Git client. You can see the repository state, recent commits and working diff below. Answer the developer's latest message accurately and concisely in plain text. Reference real branch, file and commit names from the context when relevant. Suggest concrete Git steps. You cannot run commands yourself, change files or push; if the developer wants an action performed, explain what to do or mention that the Do it tab in Copilot prepares a reviewable plan. Never claim an action was already executed.", &prompt, &self.settings_extra(feature, ""), 1100)
            }
            _ => {
                let custom_prompt = args["customPrompt"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_string();
                let payload_prompt = payload["prompt"].as_str().unwrap_or("").trim().to_string();
                let prompt = if !custom_prompt.is_empty() {
                    custom_prompt
                } else {
                    payload_prompt
                };
                if prompt.is_empty() {
                    return Err("Enter a prompt for the custom AI request.".into());
                }
                let mut context = String::new();
                if !repo_path.is_empty() && payload["includeDiff"].as_bool() != Some(false) {
                    if let Ok((diff, _files)) = self.working_diff(repo_path) {
                        if !diff.trim().is_empty() {
                            context = format!("\n\nRepository working diff:\n{diff}");
                        }
                    }
                }
                let prefs = self.prefs_ai();
                let extra = prefs["commitInstructions"]
                    .as_str()
                    .unwrap_or("")
                    .to_string();
                self.run_completion("custom", "You are a helpful assistant embedded in a Git desktop client. Answer accurately and concisely. Never claim to have performed Git operations.", &format!("{prompt}{context}"), &extra, 1400)
            }
        }
    }

    /// Turns a plain-English developer request into a validated, reviewable Git plan.
    /// The AI can only choose from a fixed whitelist of safe operations; every branch, tag and
    /// file path is checked against the real repository state before it is returned to the UI.
    fn command_plan(&self, repo_path: &str, args: &Value) -> Result<Value, String> {
        let request = args["request"].as_str().unwrap_or("").trim().to_string();
        if request.is_empty() {
            return Err("Describe what you want to do in plain English (for example: \"create a branch for the login fix, stage my changes and commit them\").".into());
        }
        let (v, snap) = self.repo_context(repo_path)?;
        let state = self.repo_state_text(&snap);
        let log = self.git_output(
            &v.path,
            &["log", "--date=short", "--format=%h %ad %an: %s", "-n", "10"],
        );
        let prompt = format!(
            "Developer request: {request}\n\nRepository state:\n{state}\nRecent commits:\n{}\n\nAllowed operations (respond with ONLY a JSON object):\n- create-branch: {{\"action\":\"create-branch\",\"name\":\"type/short-name\",\"checkout\":true,\"explain\":\"...\"}}\n- checkout-branch: {{\"action\":\"checkout-branch\",\"name\":\"<existing local or remote branch name>\",\"explain\":\"...\"}}\n- stage-files: {{\"action\":\"stage-files\",\"paths\":[\"<exact changed path>\"],\"explain\":\"...\"}}\n- unstage-files: {{\"action\":\"unstage-files\",\"paths\":[\"<exact staged path>\"],\"explain\":\"...\"}}\n- discard-files: {{\"action\":\"discard-files\",\"paths\":[\"<exact changed path>\"],\"explain\":\"...\"}} (ONLY when the developer explicitly asks to discard or delete changes; permanent)\n- commit: {{\"action\":\"commit\",\"message\":\"imperative summary, max 72 chars\",\"description\":\"optional body\",\"explain\":\"...\"}}\n- stash-push: {{\"action\":\"stash-push\",\"message\":\"short WIP message\",\"includeUntracked\":true,\"explain\":\"...\"}}\n- stash-pop: {{\"action\":\"stash-pop\",\"index\":0,\"explain\":\"...\"}}\n- pull: {{\"action\":\"pull\",\"mode\":\"ff|ff-only|rebase|merge\",\"explain\":\"...\"}}\n- fetch: {{\"action\":\"fetch\",\"prune\":true,\"explain\":\"...\"}}\n- push: {{\"action\":\"push\",\"explain\":\"...\"}}\n- create-tag: {{\"action\":\"create-tag\",\"name\":\"v1.2.3\",\"message\":\"optional annotation\",\"annotated\":true,\"explain\":\"...\"}}\n- undo: {{\"action\":\"undo\",\"explain\":\"...\"}}\n- redo: {{\"action\":\"redo\",\"explain\":\"...\"}}\n\nReturn exactly this shape: {{\"summary\":\"one sentence describing the plan\",\"steps\":[ ... ]}}. Use only actions listed above, exact changed file paths and existing branch names from the repository state. Order steps as they must run. Keep the plan minimal (1-6 steps). Never invent paths, branches or remotes. If the request is already satisfied or cannot be done with these operations, return {{\"summary\":\"...\",\"steps\":[]}}.",
            if log.trim().is_empty() { "(no commits yet)" } else { log.trim() }
        );
        let res = self.run_completion(
            "command-plan",
            "You convert a developer's plain-English Git request into a safe, minimal JSON execution plan for atlasgit. Reply with ONLY valid JSON, no markdown fences or commentary. Prefer create-branch + stage-files + commit when asked to commit new work. Never use destructive actions (discard-files, undo) unless the developer explicitly requests them. Never invent files, branches or remotes.",
            &prompt,
            &self.settings_extra("command-plan", ""),
            950,
        )?;
        let parsed = extract_json(res["text"].as_str().unwrap_or(""))?;
        let branches = snap["branches"].as_array().cloned().unwrap_or_default();
        let local_names: std::collections::HashSet<String> = branches
            .iter()
            .filter(|b| b["isRemote"].as_bool() != Some(true))
            .filter_map(|b| b["name"].as_str().map(|s| s.to_string()))
            .collect();
        let changed: std::collections::HashSet<String> = snap["files"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|f| f["path"].as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let stash_count = snap["stashes"].as_array().map(|a| a.len()).unwrap_or(0);
        let has_remote = snap["remotes"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false);
        let can_push = snap["head"]["type"].as_str() == Some("branch")
            && snap["head"]["branch"]
                .as_str()
                .filter(|s| !s.is_empty())
                .is_some();
        let find_branch =
            |input: &str| -> Option<(String, bool)> {
                let raw = input.trim().trim_start_matches("refs/heads/");
                if raw.is_empty() {
                    return None;
                }
                if let Some(local) = branches.iter().find(|b| {
                    b["isRemote"].as_bool() != Some(true) && b["name"].as_str() == Some(raw)
                }) {
                    return Some((local["name"].as_str().unwrap_or(raw).to_string(), false));
                }
                if let Some(remote) = branches.iter().find(|b| {
                    b["isRemote"].as_bool() == Some(true) && b["name"].as_str() == Some(raw)
                }) {
                    return Some((remote["name"].as_str().unwrap_or(raw).to_string(), true));
                }
                if let Some(remote) = branches.iter().find(|b| {
                    b["isRemote"].as_bool() == Some(true) && b["remoteBranch"].as_str() == Some(raw)
                }) {
                    return Some((remote["name"].as_str().unwrap_or(raw).to_string(), true));
                }
                None
            };
        let raw_steps = parsed["steps"].as_array().cloned().unwrap_or_default();
        let mut steps_out: Vec<Value> = Vec::new();
        for raw in raw_steps.into_iter().take(20) {
            if steps_out.len() >= 8 {
                break;
            }
            let action = raw["action"].as_str().unwrap_or("").trim();
            let explain: String = raw["explain"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|s| s.chars().take(240).collect())
                .unwrap_or_else(|| format!("Run {action}"));
            let valid_paths = |key: &str| -> Vec<String> {
                let mut seen = std::collections::HashSet::new();
                raw[key]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|p| p.as_str())
                            .map(|p| p.trim().trim_start_matches("./").to_string())
                            .filter(|p| changed.contains(p) && seen.insert(p.clone()))
                            .collect()
                    })
                    .unwrap_or_default()
            };
            match action {
                "create-branch" => {
                    if let Some(name) = valid_ref_name(raw["name"].as_str().unwrap_or("")) {
                        if local_names.contains(&name) {
                            steps_out.push(json!({"action":"checkout-branch","name":name,"fromRemote":false,"explain":explain}));
                        } else {
                            steps_out.push(json!({"action":"create-branch","name":name,"checkout":raw["checkout"].as_bool().unwrap_or(true),"explain":explain}));
                        }
                    }
                }
                "checkout-branch" => {
                    if let Some((name, from_remote)) =
                        find_branch(raw["name"].as_str().unwrap_or(""))
                    {
                        steps_out.push(json!({"action":"checkout-branch","name":name,"fromRemote":from_remote,"explain":explain}));
                    }
                }
                "stage-files" | "unstage-files" => {
                    let paths = valid_paths("paths");
                    if !paths.is_empty() {
                        steps_out.push(json!({"action":action,"paths":paths,"explain":explain}));
                    }
                }
                "discard-files" => {
                    let paths = valid_paths("paths");
                    if !paths.is_empty() {
                        steps_out.push(json!({"action":"discard-files","paths":paths,"includeUntracked":true,"danger":true,"explain":explain}));
                    }
                }
                "commit" => {
                    let raw_msg = raw["message"].as_str().unwrap_or("").trim().to_string();
                    let mut lines = raw_msg.lines();
                    let summary: String = lines
                        .next()
                        .unwrap_or("")
                        .trim()
                        .chars()
                        .take(200)
                        .collect();
                    let rest = lines.collect::<Vec<_>>().join("\n").trim().to_string();
                    if !summary.is_empty() {
                        let mut step =
                            json!({"action":"commit","message":summary,"explain":explain});
                        let desc = raw["description"]
                            .as_str()
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(|s| s.chars().take(2000).collect::<String>())
                            .unwrap_or_else(|| rest.chars().take(2000).collect());
                        if !desc.is_empty() {
                            step["description"] = json!(desc);
                        }
                        steps_out.push(step);
                    }
                }
                "stash-push" if !changed.is_empty() => {
                    let message: String = raw["message"]
                        .as_str()
                        .unwrap_or("")
                        .trim()
                        .chars()
                        .take(200)
                        .collect();
                    let mut step = json!({"action":"stash-push","includeUntracked":raw["includeUntracked"].as_bool().unwrap_or(true),"explain":explain});
                    if !message.is_empty() {
                        step["message"] = json!(message);
                    }
                    steps_out.push(step);
                }
                "stash-pop" if stash_count > 0 => {
                    let idx = raw["index"].as_i64().unwrap_or(0);
                    let idx = if idx >= 0 && (idx as usize) < stash_count {
                        idx
                    } else {
                        0
                    };
                    steps_out.push(json!({"action":"stash-pop","index":idx,"explain":explain}));
                }
                "pull" if has_remote => {
                    let mode = match raw["mode"].as_str().unwrap_or("ff") {
                        "ff-only" => "ff-only",
                        "rebase" => "rebase",
                        "merge" => "merge",
                        _ => "ff",
                    };
                    steps_out.push(json!({"action":"pull","mode":mode,"explain":explain}));
                }
                "fetch" if has_remote => {
                    steps_out.push(json!({"action":"fetch","prune":raw["prune"].as_bool().unwrap_or(true),"explain":explain}));
                }
                "push" if can_push && has_remote => {
                    steps_out.push(json!({"action":"push","explain":explain}));
                }
                "create-tag" => {
                    if let Some(name) = valid_ref_name(raw["name"].as_str().unwrap_or("")) {
                        let message: String = raw["message"]
                            .as_str()
                            .unwrap_or("")
                            .trim()
                            .chars()
                            .take(500)
                            .collect();
                        let annotated = raw["annotated"].as_bool().unwrap_or(!message.is_empty());
                        let mut step = json!({"action":"create-tag","name":name,"annotated":annotated,"explain":explain});
                        if !message.is_empty() {
                            step["message"] = json!(message);
                        }
                        steps_out.push(step);
                    }
                }
                "undo" | "redo" => {
                    steps_out.push(json!({"action":action,"explain":explain}));
                }
                _ => {}
            }
        }
        if steps_out.is_empty() {
            return Err("The AI could not turn that request into a runnable Git plan. Try rephrasing with explicit file or branch names.".into());
        }
        let summary = parsed["summary"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("Proposed plan for: {request}"));
        Ok(json!({
            "summary": summary,
            "request": request,
            "steps": steps_out,
            "providerId": res["providerId"],
            "model": res["model"]
        }))
    }

    pub fn compose_commits(&self, repo_path: &str) -> Result<Value, String> {
        let (diff, files) = self.working_diff(repo_path)?;
        if diff.trim().is_empty() || files.is_empty() {
            return Err("There are no working-directory changes to compose.".into());
        }
        let prefs = self.prefs_ai();
        let extra = prefs["commitInstructions"].as_str().unwrap_or("");
        let prompt = format!(
            "Changed files:\n{}\n\nDiff:\n{diff}\n\nReturn only valid JSON.",
            files.join("\n")
        );
        let res = self.run_completion("commit-composer", "You organize uncommitted changes into logical commits. Reply ONLY with a JSON object: {\"groups\":[{\"title\":\"short label\",\"message\":\"imperative commit summary max 72 chars\",\"description\":\"optional body\",\"files\":[\"path1\",\"path2\"]}]}. Every changed file must appear in at least one group, using exact repository-relative paths from the input. Prefer 1-4 cohesive groups; a group may not be empty. Do not invent files.", &prompt, extra, 1400)?;
        let parsed = extract_json(res["text"].as_str().unwrap_or(""))?;
        let raw_groups = if let Some(arr) = parsed.as_array() {
            arr.clone()
        } else {
            parsed["groups"].as_array().cloned().unwrap_or_default()
        };
        if raw_groups.is_empty() {
            return Err("The AI did not return any usable commit groups.".into());
        }
        let file_set: std::collections::HashSet<String> = files.iter().cloned().collect();
        let mut groups: Vec<Value> = Vec::new();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for raw in raw_groups {
            let g_files: Vec<String> = raw["files"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .filter_map(|f| f.as_str())
                        .filter(|f| file_set.contains(*f))
                        .map(|f| f.to_string())
                        .collect()
                })
                .unwrap_or_default();
            let msg = raw["message"].as_str().unwrap_or("").trim().to_string();
            if msg.is_empty() || g_files.is_empty() {
                continue;
            }
            let title = raw["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(&msg)
                .trim()
                .to_string();
            let mut g = json!({ "title": title, "message": msg, "files": g_files });
            if let Some(d) = raw["description"].as_str().filter(|s| !s.is_empty()) {
                g["description"] = json!(d);
            }
            for f in &g_files {
                seen.insert(f.clone());
            }
            groups.push(g);
        }
        if groups.is_empty() {
            return Err("The AI response did not contain valid commit groups. Try again.".into());
        }
        let missing: Vec<String> = files
            .iter()
            .filter(|f| !seen.contains(*f))
            .cloned()
            .collect();
        if !missing.is_empty() {
            groups.push(json!({ "title": "Remaining changes", "message": "chore: include remaining changes", "files": missing }));
        }
        Ok(json!({ "groups": groups }))
    }

    pub fn apply_composer_bucket(
        &self,
        repo_path: &str,
        files: &[String],
        message: &str,
        description: Option<&str>,
    ) -> Result<Value, String> {
        let snap = self.git.snapshot(repo_path, None)?;
        let changed: std::collections::HashSet<String> = snap["files"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|f| f["path"].as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default();
        let valid: Vec<String> = files
            .iter()
            .filter(|f| changed.contains(*f))
            .cloned()
            .collect();
        if valid.is_empty() {
            return Err("None of the selected files have pending changes.".into());
        }
        let path = snap["path"].as_str().unwrap_or(repo_path);
        self.git.invoke(path, "stage", &json!({ "paths": valid }))?;
        let mut commit_args = json!({ "message": message });
        if let Some(d) = description.filter(|s| !s.is_empty()) {
            commit_args["description"] = json!(d);
        }
        let committed = self.git.invoke(path, "commit", &commit_args)?;
        Ok(json!({ "sha": committed["sha"] }))
    }

    fn custom_presets(&self) -> Vec<Value> {
        let st = self.store.lock().unwrap();
        let raw = st
            .get_kv(&format!(
                "aiPresets:{}",
                st.get_active_profile_id().unwrap_or_default()
            ))
            .ok()
            .flatten();
        raw.and_then(|r| serde_json::from_str::<Vec<Value>>(&r).ok())
            .unwrap_or_default()
    }

    fn all_presets(&self) -> Vec<Value> {
        let mut list = ai_provider_presets()
            .as_array()
            .cloned()
            .unwrap_or_default();
        for p in self.custom_presets() {
            let pid = p["id"].as_str().unwrap_or("").to_string();
            if !pid.is_empty() && !list.iter().any(|x| x["id"].as_str() == Some(pid.as_str())) {
                list.push(p);
            }
        }
        list
    }

    fn list_presets_value(&self) -> Value {
        Value::Array(self.all_presets())
    }

    fn save_custom_preset(&self, args: &Value) -> Result<Value, String> {
        let p = args.get("preset").cloned().unwrap_or_else(|| args.clone());
        let name = p["name"].as_str().unwrap_or("").trim().to_string();
        if name.is_empty() {
            return Err("Preset name is required.".into());
        }
        let kind = p["kind"]
            .as_str()
            .unwrap_or("openai-compatible")
            .to_string();
        if !["openai-compatible", "anthropic", "ollama", "azure-openai"].contains(&kind.as_str()) {
            return Err(format!("Unsupported AI provider protocol: {kind}"));
        }
        let base_url = trim_slash(p["baseUrl"].as_str().unwrap_or("").trim());
        if !valid_http_url(&base_url) {
            return Err("Preset base URL must be a valid http(s) URL.".into());
        }
        let default_model = p["defaultModel"].as_str().unwrap_or("").trim().to_string();
        if default_model.is_empty() {
            return Err("Default model is required for a custom preset.".into());
        }
        let existing = self.custom_presets();
        let supplied_id = p["id"]
            .as_str()
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        let id = match supplied_id {
            Some(sid)
                if existing
                    .iter()
                    .any(|x| x["id"].as_str() == Some(sid.as_str())) =>
            {
                sid
            }
            _ => format!("custom-{}", &new_id("")[..8]),
        };
        let models: Vec<String> = p["models"]
            .as_array()
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                    .filter(|s| !s.is_empty())
                    .collect()
            })
            .unwrap_or_else(|| {
                default_model
                    .split(',')
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                    .collect()
            });
        let category = p["category"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or("Custom & future providers")
            .trim()
            .to_string();
        let preset = json!({
            "id": id, "name": name, "category": category, "kind": kind, "baseUrl": base_url,
            "defaultModel": default_model, "models": models,
            "requiresKey": p["requiresKey"].as_bool().unwrap_or(false),
            "keyLabel": p["keyLabel"].as_str().filter(|s| !s.is_empty()).unwrap_or("API key"),
            "keyHint": p["keyHint"].as_str().unwrap_or(""),
            "docsUrl": p["docsUrl"].as_str().filter(|s| !s.is_empty()),
            "notes": p["notes"].as_str().filter(|s| !s.is_empty()),
            "custom": true
        });
        let mut list: Vec<Value> = existing
            .into_iter()
            .filter(|x| x["id"].as_str() != Some(id.as_str()))
            .collect();
        list.push(preset);
        {
            let st = self.store.lock().unwrap();
            let key = format!(
                "aiPresets:{}",
                st.get_active_profile_id().unwrap_or_default()
            );
            st.set_kv(&key, &Value::Array(list).to_string())?;
        }
        Ok(self.list_presets_value())
    }

    fn remove_custom_preset(&self, id: &str) -> Result<Value, String> {
        let list: Vec<Value> = self
            .custom_presets()
            .into_iter()
            .filter(|x| x["id"].as_str() != Some(id))
            .collect();
        {
            let st = self.store.lock().unwrap();
            let key = format!(
                "aiPresets:{}",
                st.get_active_profile_id().unwrap_or_default()
            );
            st.set_kv(&key, &Value::Array(list).to_string())?;
        }
        Ok(self.list_presets_value())
    }

    fn full_commit(runner: &GitRunner, repo: &str, sha: &str) -> Result<String, String> {
        let spec = format!("{}^{{commit}}", sha.trim());
        runner
            .text(
                repo,
                &["rev-parse", "--verify", "--quiet", &spec],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .map(|s| s.trim().to_string())
            .map_err(|_| format!("Unknown or non-commit revision: {sha}"))
    }

    fn commit_author(runner: &GitRunner, repo: &str, sha: &str) -> (String, String) {
        let out = runner
            .text(
                repo,
                &["show", "-s", "--format=%an%x1f%ae", sha],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .unwrap_or_default();
        let mut it = out.split('\x1f');
        (
            it.next().unwrap_or("").trim().to_string(),
            it.next().unwrap_or("").trim().to_string(),
        )
    }

    fn commit_original_message(runner: &GitRunner, repo: &str, sha: &str) -> (String, String) {
        let out = runner
            .text(
                repo,
                &["show", "-s", "--format=%B", sha],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .unwrap_or_default();
        let trimmed = out.trim();
        let mut lines = trimmed.splitn(2, '\n');
        let subject = lines.next().unwrap_or("").trim().to_string();
        let body = lines.next().unwrap_or("").trim().to_string();
        (subject, body)
    }

    fn recompose_context(
        &self,
        repo_path: &str,
        shas: &[String],
    ) -> Result<
        (
            crate::git::repository::ValidatedRepo,
            Vec<String>,
            Vec<String>,
            String,
        ),
        String,
    > {
        let runner = self.git.runner();
        let v = validate_repo(&runner, repo_path).map_err(|e| e.message)?;
        let snap = self.git.snapshot(&v.path, Some(&v))?;
        if snap["head"]["type"].as_str() != Some("branch") {
            return Err(
                "Restructure commits requires a checked-out local branch (not detached HEAD)."
                    .into(),
            );
        }
        if snap["files"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false)
        {
            return Err(
                "Commit or stash working-directory changes before recomposing commits.".into(),
            );
        }
        let mut unique: Vec<String> = Vec::new();
        for s in shas {
            let t = s.trim();
            if t.is_empty() {
                continue;
            }
            if !unique.iter().any(|x| x == t) {
                unique.push(t.to_string());
            }
        }
        if unique.is_empty() {
            return Err("Select at least one commit to restructure.".into());
        }
        let mut resolved: Vec<String> = Vec::new();
        for sha in &unique {
            let full = Self::full_commit(&runner, &v.path, sha)?;
            if !resolved.contains(&full) {
                resolved.push(full);
            }
        }
        let chain_out = runner
            .run(
                &v.path,
                &["rev-list", "--first-parent", "HEAD"],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .map_err(|e| e.message)?
            .stdout;
        let chain: Vec<String> = chain_out
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect();
        let mut idxs: Vec<usize> = Vec::new();
        for full in &resolved {
            match chain.iter().position(|c| c == full) {
                Some(i) => {
                    if !idxs.contains(&i) {
                        idxs.push(i);
                    }
                }
                None => {
                    let short: String = full.chars().take(7).collect();
                    return Err(format!("Commit {short} is not on the current branch's first-parent history (restructuring only rewrites commits on the checked-out branch)."));
                }
            }
        }
        idxs.sort();
        let min = *idxs.first().unwrap();
        let max = *idxs.last().unwrap();
        if idxs.len() != max - min + 1 {
            return Err("Select a contiguous range of commits to restructure.".into());
        }
        let oldest = chain[max].clone();
        let upstream = runner
            .text(
                &v.path,
                &["rev-parse", "--verify", &format!("{oldest}^")],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .map_err(|_| {
                "Restructure cannot include the root commit (it has no parent).".to_string()
            })?
            .trim()
            .to_string();
        let merges = runner
            .run(
                &v.path,
                &["rev-list", "--merges", &format!("{oldest}^..HEAD")],
                &RunOptions::env("GIT_OPTIONAL_LOCKS", "0"),
            )
            .map(|r| r.stdout)
            .unwrap_or_default();
        if !merges.trim().is_empty() {
            return Err("Restructure requires no merge commits between the branch head and the oldest selected commit.".into());
        }
        let selected: Vec<String> = (min..=max).rev().map(|i| chain[i].clone()).collect();
        let later: Vec<String> = (0..min).rev().map(|i| chain[i].clone()).collect();
        Ok((v, selected, later, upstream))
    }

    fn recompose_prompt(&self, repo_path: &str, selected: &[String]) -> Result<String, String> {
        let per_diff = (9000 / selected.len().max(1)).max(1200);
        let mut parts: Vec<String> = Vec::new();
        for sha in selected {
            let details = self
                .git
                .invoke(repo_path, "getCommitDetails", &json!({ "sha": sha }))?;
            let diff = self
                .diff_for_ai(repo_path, json!({ "type": "commit", "sha": sha }))
                .unwrap_or_default();
            let files: Vec<String> = details["files"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .take(15)
                        .map(|f| {
                            format!(
                                "{} {}",
                                f["kind"].as_str().unwrap_or("modified"),
                                f["path"].as_str().unwrap_or("")
                            )
                        })
                        .collect()
                })
                .unwrap_or_default();
            parts.push(format!(
                "Commit-SHA: {sha}\nAuthor: {} <{}>\nSubject: {}\nBody: {}\nFiles: {}\nDiff:\n{}",
                details["authorName"].as_str().unwrap_or(""),
                details["authorEmail"].as_str().unwrap_or(""),
                details["subject"].as_str().unwrap_or(""),
                details["body"].as_str().unwrap_or(""),
                files.join(", "),
                truncate_chars(&diff, per_diff)
            ));
        }
        Ok(truncate_chars(&parts.join("\n\n---\n\n"), 15000))
    }

    pub fn recompose_preview(&self, repo_path: &str, shas: &[String]) -> Result<Value, String> {
        let (_v, selected, _later, _upstream) = self.recompose_context(repo_path, shas)?;
        let prompt = self.recompose_prompt(repo_path, &selected)?;
        let extra = self.prefs_ai()["commitInstructions"]
            .as_str()
            .unwrap_or("")
            .to_string();
        let system = "You reorganize existing Git commits into a cleaner reviewable history without changing code. Reply ONLY with a JSON object: {\"groups\":[{\"title\":\"short label\",\"message\":\"imperative commit summary max 72 chars\",\"description\":\"optional body\",\"shas\":[\"<commit-sha>\"]}]}. Every provided commit SHA must appear in exactly one group. Group order is the new desired order from oldest group to newest; commits inside one group are combined/squashed preserving their original order. Do not invent, duplicate, or drop SHAs. Do not rename or change code.";
        let full_prompt = format!(
            "Selected commits to reorganize (oldest first):\n{prompt}\n\nReturn only valid JSON."
        );
        let res = self.run_completion("recompose-commits", system, &full_prompt, &extra, 1800)?;
        let parsed = extract_json(res["text"].as_str().unwrap_or(""))?;
        let raw_groups = if let Some(arr) = parsed.as_array() {
            arr.clone()
        } else {
            parsed["groups"].as_array().cloned().unwrap_or_default()
        };
        let selected_set: std::collections::HashSet<String> = selected.iter().cloned().collect();
        let runner = self.git.runner();
        let mut groups: Vec<Value> = Vec::new();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for raw in raw_groups {
            let msg = raw["message"].as_str().unwrap_or("").trim().to_string();
            if msg.is_empty() {
                continue;
            }
            let mut g_shas: Vec<String> = Vec::new();
            if let Some(arr) = raw["shas"].as_array() {
                for sh in arr {
                    if let Some(s) = sh.as_str() {
                        if let Ok(full) = Self::full_commit(&runner, repo_path, s) {
                            if selected_set.contains(&full)
                                && !seen.contains(&full)
                                && !g_shas.contains(&full)
                            {
                                g_shas.push(full);
                            }
                        }
                    }
                }
            }
            if g_shas.is_empty() {
                continue;
            }
            for sh in &g_shas {
                seen.insert(sh.clone());
            }
            let title = raw["title"]
                .as_str()
                .filter(|s| !s.is_empty())
                .unwrap_or(&msg)
                .trim()
                .to_string();
            let mut g = json!({ "title": title, "message": msg, "shas": g_shas });
            if let Some(d) = raw["description"].as_str().filter(|s| !s.trim().is_empty()) {
                g["description"] = json!(d.trim());
            }
            groups.push(g);
        }
        if groups.is_empty() {
            return Err(
                "The AI response did not contain usable recompose groups. Try again.".into(),
            );
        }
        // Keep every selected commit: anything the model omitted becomes its own unchanged group.
        let missing: Vec<String> = selected
            .iter()
            .filter(|s| !seen.contains(*s))
            .cloned()
            .collect();
        for sha in missing {
            let short: String = sha.chars().take(7).collect();
            let (subject, body) = Self::commit_original_message(&runner, repo_path, &sha);
            let mut g = json!({ "title": if subject.is_empty() { format!("Commit {short}") } else { subject.clone() }, "message": if subject.is_empty() { format!("chore: preserve commit {short}") } else { subject }, "shas": [sha] });
            if !body.is_empty() {
                g["description"] = json!(body);
            }
            groups.push(g);
        }
        Ok(json!({ "groups": groups, "shas": selected }))
    }

    pub fn recompose_apply(
        &self,
        repo_path: &str,
        shas: &[String],
        groups: &Value,
    ) -> Result<Value, String> {
        let (v, selected, later, upstream) = self.recompose_context(repo_path, shas)?;
        let groups_arr = groups.as_array().cloned().unwrap_or_default();
        if groups_arr.is_empty() {
            return Err("No recompose groups were provided.".into());
        }
        let runner = self.git.runner();
        let selected_set: std::collections::HashSet<String> = selected.iter().cloned().collect();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        let mut normalized: Vec<Vec<String>> = Vec::new();
        let mut steps: Vec<Value> = Vec::new();
        for g in &groups_arr {
            let msg = g["message"].as_str().unwrap_or("").trim().to_string();
            if msg.is_empty() {
                return Err("Every recompose group needs a commit message.".into());
            }
            let desc = g["description"]
                .as_str()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let mut g_shas: Vec<String> = Vec::new();
            if let Some(arr) = g["shas"].as_array() {
                for sh in arr {
                    if let Some(s) = sh.as_str() {
                        let full = Self::full_commit(&runner, &v.path, s)?;
                        if !selected_set.contains(&full) {
                            let short: String = full.chars().take(7).collect();
                            return Err(format!(
                                "Commit {short} is not part of the selected recompose range."
                            ));
                        }
                        if seen.contains(&full) {
                            return Err(
                                "A commit appears more than once in the recompose plan.".into()
                            );
                        }
                        seen.insert(full.clone());
                        g_shas.push(full);
                    }
                }
            }
            if g_shas.is_empty() {
                return Err("Every recompose group must contain at least one commit.".into());
            }
            normalized.push(g_shas.clone());
            let first_author = Self::commit_author(&runner, &v.path, &g_shas[0]);
            let mut trailers: Vec<String> = Vec::new();
            for other in g_shas.iter().skip(1) {
                let (name, email) = Self::commit_author(&runner, &v.path, other);
                if !name.is_empty()
                    && !email.is_empty()
                    && (name != first_author.0 || email != first_author.1)
                {
                    let line = format!("Co-authored-by: {name} <{email}>");
                    if !trailers.contains(&line)
                        && (name != first_author.0 || email != first_author.1)
                    {
                        trailers.push(line);
                    }
                }
            }
            let mut final_msg = msg;
            if let Some(d) = desc {
                final_msg.push_str("\n\n");
                final_msg.push_str(&d);
            }
            if !trailers.is_empty() {
                final_msg.push_str("\n\n");
                final_msg.push_str(&trailers.join("\n"));
            }
            steps.push(json!({ "sha": g_shas[0], "action": "reword", "message": final_msg }));
            for other in g_shas.iter().skip(1) {
                steps.push(json!({ "sha": other, "action": "fixup" }));
            }
        }
        if seen.len() != selected.len() {
            return Err(format!("The recompose plan covers {}/{} selected commits; include every selected commit exactly once.", seen.len(), selected.len()));
        }
        for sha in &later {
            steps.push(json!({ "sha": sha, "action": "pick" }));
        }
        let plan = json!({ "upstream": upstream, "steps": steps });
        match crate::git::rebase::run_interactive_rebase(&runner, &v.path, &plan) {
            Ok(()) => {
                let snapshot = self.git.refresh(&v.path, "recompose-commits")?;
                Ok(json!({ "snapshot": snapshot, "paused": false }))
            }
            Err(e) => {
                let snapshot = self
                    .git
                    .refresh(&v.path, "recompose-commits")
                    .unwrap_or(Value::Null);
                if snapshot["operation"]["kind"].as_str() == Some("rebase") {
                    Ok(json!({ "snapshot": snapshot, "paused": true }))
                } else {
                    Err(e.message)
                }
            }
        }
    }

    pub fn usage(&self, limit: i64) -> Result<Value, String> {
        let (entries, today) = {
            let st = self.store.lock().unwrap();
            let entries = st.list_ai_usage(limit.max(1))?;
            let (requests, tokens) = st.ai_usage_today(start_of_today_ms())?;
            (entries, (requests, tokens))
        };
        Ok(json!({
            "entries": entries,
            "today": { "requests": today.0, "tokens": today.1 },
            "policy": self.team.get_policy().unwrap_or(Value::Null)
        }))
    }

    pub fn invoke(&self, action: &str, args: &Value) -> Result<Value, String> {
        match action {
            "saveProvider" => self.save_provider_raw(args),
            "removeProvider" => {
                self.remove_provider(args["id"].as_str().unwrap_or(""))?;
                Ok(Value::Null)
            }
            "listProviders" => self.list_providers(),
            "testProvider" => self.test_provider(args["id"].as_str().unwrap_or("")),
            "testProviderConfig" => self.test_provider_config(args),
            "listModels" => self.list_models(args),
            "generate" => self.generate(args),
            "planCommand" => self.command_plan(args["repoPath"].as_str().unwrap_or(""), args),
            "composeCommits" => self.compose_commits(args["repoPath"].as_str().unwrap_or("")),
            "listPresets" => Ok(self.list_presets_value()),
            "savePreset" => self.save_custom_preset(args),
            "removePreset" => self.remove_custom_preset(args["id"].as_str().unwrap_or("")),
            "recomposePreview" => {
                let shas: Vec<String> = args["shas"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                self.recompose_preview(args["repoPath"].as_str().unwrap_or(""), &shas)
            }
            "recomposeApply" => {
                let shas: Vec<String> = args["shas"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                self.recompose_apply(
                    args["repoPath"].as_str().unwrap_or(""),
                    &shas,
                    &args["groups"],
                )
            }
            "usage" => self.usage(args["limit"].as_i64().unwrap_or(200)),
            "clearUsage" => {
                let st = self.store.lock().unwrap();
                st.clear_ai_usage()?;
                Ok(Value::Null)
            }
            "applyComposerBucket" => {
                let files: Vec<String> = args["files"]
                    .as_array()
                    .map(|a| {
                        a.iter()
                            .filter_map(|x| x.as_str().map(|s| s.to_string()))
                            .collect()
                    })
                    .unwrap_or_default();
                self.apply_composer_bucket(
                    args["repoPath"].as_str().unwrap_or(""),
                    &files,
                    args["message"].as_str().unwrap_or(""),
                    args["description"].as_str(),
                )
            }
            other => Err(format!("Unknown AI action: {other}")),
        }
    }
}
