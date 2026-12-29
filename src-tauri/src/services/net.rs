//! Shared network URL validation and error redaction helpers.
//!
//! These helpers intentionally use the `url` parser instead of hand-written string slicing so
//! malformed or non-ASCII input can never panic and URL userinfo tricks (for example
//! `https://github.com:443@evil.example/file`) cannot pass a host allowlist.

use regex::Regex;
use std::sync::OnceLock;
use url::{Host, Url};

pub const MAX_URL_LEN: usize = 2048;

fn reject_chars(raw: &str) -> Result<(), String> {
    if raw.len() > MAX_URL_LEN {
        return Err("URL is too long.".into());
    }
    if raw.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("URL contains invalid whitespace or control characters.".into());
    }
    if raw.contains('\\') {
        return Err("URL contains invalid backslash characters.".into());
    }
    Ok(())
}

pub fn is_loopback_host(host: &Host<&str>) -> bool {
    match host {
        Host::Domain(domain) => domain
            .trim_end_matches('.')
            .eq_ignore_ascii_case("localhost"),
        Host::Ipv4(ip) => ip.is_loopback(),
        Host::Ipv6(ip) => ip.is_loopback(),
    }
}

fn is_dotted_or_loopback(host: &Host<&str>) -> bool {
    match host {
        Host::Ipv4(_) | Host::Ipv6(_) => true,
        Host::Domain(domain) => {
            let trimmed = domain.trim_end_matches('.');
            trimmed.eq_ignore_ascii_case("localhost") || trimmed.contains('.')
        }
    }
}

/// Parses an integration / AI endpoint URL. Remote endpoints must use HTTPS; plain HTTP is
/// accepted only for exact loopback hosts (`localhost`, `127.0.0.0/8`, `::1`).
pub fn parse_endpoint_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("URL is empty.".into());
    }
    reject_chars(trimmed)?;
    let url = Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    match url.scheme() {
        "http" | "https" => {}
        _ => {
            return Err(
                "URL must use https:// (plain http:// is only allowed for localhost).".into(),
            )
        }
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("URL must not contain embedded credentials.".into());
    }
    let host = url
        .host()
        .ok_or_else(|| "URL is missing a host.".to_string())?;
    if url.scheme() == "http" && !is_loopback_host(&host) {
        return Err(
            "Remote URLs must use https:// (plain http:// is only allowed for localhost).".into(),
        );
    }
    if !is_dotted_or_loopback(&host) {
        return Err("URL host must be a fully-qualified domain or loopback address.".into());
    }
    Ok(url)
}

pub fn valid_endpoint_url(url: &str) -> bool {
    parse_endpoint_url(url).is_ok()
}

/// Validates a team server base URL. An empty value clears the configured server. Remote servers
/// must use HTTPS; plain HTTP is accepted only for exact loopback hosts.
pub fn validate_team_server_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(String::new());
    }
    reject_chars(trimmed)?;
    if trimmed
        .chars()
        .any(|c| matches!(c, '"' | '\'' | '`' | '<' | '>' | '\\'))
    {
        return Err("Team server URL contains invalid characters.".into());
    }
    let url = Url::parse(trimmed).map_err(|_| "Team server URL is not a valid URL.".to_string())?;
    match url.scheme() {
        "https" | "http" => {}
        _ => {
            return Err(
                "Team server URL must start with https:// (http:// is only allowed for localhost)."
                    .into(),
            )
        }
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(
            "Team server URL must not contain embedded credentials. Use the sign-in form instead."
                .into(),
        );
    }
    let host = url
        .host()
        .ok_or_else(|| "Team server URL is missing a host.".to_string())?;
    if url.scheme() == "http" && !is_loopback_host(&host) {
        return Err("Team server URL must use HTTPS. Plain http:// is only allowed for localhost development servers.".into());
    }
    if url.query().is_some() || url.fragment().is_some() {
        return Err("Team server URL must not include a query string or fragment.".into());
    }
    Ok(trimmed.trim_end_matches('/').to_string())
}

/// Validates an update asset/checksum download URL. Only HTTPS GitHub hosts are trusted in
/// production; local loopback HTTP is allowed only when the caller explicitly enables it for
/// local tests (`allow_local_http`).
pub fn validate_update_download_url(raw: &str, allow_local_http: bool) -> Result<(), String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Update asset URL is missing.".into());
    }
    reject_chars(trimmed)?;
    let url = Url::parse(trimmed).map_err(|_| "Update asset URL is not valid.".to_string())?;
    if !url.username().is_empty() || url.password().is_some() {
        return Err("Update download URL must not contain embedded credentials.".into());
    }
    let host = url
        .host()
        .ok_or_else(|| "Update download URL is missing a host.".to_string())?;
    if url.scheme() == "http" {
        if allow_local_http && is_loopback_host(&host) {
            return Ok(());
        }
        return Err("Update downloads must use HTTPS from GitHub.".into());
    }
    if url.scheme() != "https" {
        return Err("Update downloads must use HTTPS from GitHub.".into());
    }
    if url.port().is_some() {
        return Err("Update download URL must not use a non-default port.".into());
    }
    let loopback = is_loopback_host(&host);
    let allowed = match host {
        Host::Domain(domain) => {
            let domain = domain.trim_end_matches('.');
            matches!(
                domain,
                "github.com"
                    | "api.github.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
                    | "release-assets.githubusercontent.com"
                    | "codeload.github.com"
            ) || domain.ends_with(".githubusercontent.com")
        }
        Host::Ipv4(_) | Host::Ipv6(_) => loopback,
    };
    if !allowed {
        let shown = url.host_str().unwrap_or("unknown");
        return Err(format!("Update download host is not trusted: {shown}"));
    }
    Ok(())
}

/// Redacts common secret-bearing query parameters and token formats from error/diagnostic text.
pub fn redact_sensitive(text: &str) -> String {
    static QUERY: OnceLock<Regex> = OnceLock::new();
    static TOKENS: OnceLock<Regex> = OnceLock::new();
    static BEARER: OnceLock<Regex> = OnceLock::new();
    let query = QUERY.get_or_init(|| {
        Regex::new(r#"(?i)([?&](?:token|key|access_token|refresh_token|id_token|api[_-]?key|apikey|client_secret|secret|password|passphrase|sig|signature|auth)=)[^&#\s"'<>]+"#).unwrap()
    });
    let tokens = TOKENS.get_or_init(|| {
        Regex::new(r"(?i)\b(?:gh[pousr]_[A-Za-z0-9_]{8,}|github_pat_[A-Za-z0-9_]{8,}|glpat-[A-Za-z0-9_-]{8,}|sk-[A-Za-z0-9_-]{8,})\b").unwrap()
    });
    let bearer =
        BEARER.get_or_init(|| Regex::new(r"(?i)\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}").unwrap());
    let step1 = query.replace_all(text, "${1}[REDACTED]");
    let step2 = tokens.replace_all(&step1, "[REDACTED TOKEN]");
    bearer.replace_all(&step2, "${1}[REDACTED]").into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn endpoint_validation_requires_https_except_exact_loopback() {
        assert!(valid_endpoint_url("https://api.github.com"));
        assert!(valid_endpoint_url("https://gitlab.example.com/api/v4"));
        assert!(valid_endpoint_url("http://127.0.0.1:8080/api"));
        assert!(valid_endpoint_url("http://127.0.0.2:8080/api"));
        assert!(valid_endpoint_url("http://[::1]:8080/api"));
        assert!(valid_endpoint_url("http://localhost:8080"));
        assert!(!valid_endpoint_url("http://gitlab.example.com"));
        assert!(!valid_endpoint_url("http://127.evil.example.com"));
        assert!(!valid_endpoint_url("http://localhost.evil.example.com"));
        assert!(!valid_endpoint_url("https://user:pass@github.com"));
        assert!(!valid_endpoint_url("ftp://example.com"));
        assert!(!valid_endpoint_url("https://example.com\u{0000}"));
        // Non-ASCII input must be rejected cleanly, never panic on byte slicing.
        assert!(!valid_endpoint_url(&format!("HTTPS://{}", "İ".repeat(12))));
        assert!(!valid_endpoint_url("https://exa mple.com"));
    }

    #[test]
    fn team_server_validation_matches_rules() {
        assert_eq!(
            validate_team_server_url("https://team.example.com/").unwrap(),
            "https://team.example.com"
        );
        assert_eq!(
            validate_team_server_url("http://127.0.0.1:4620").unwrap(),
            "http://127.0.0.1:4620"
        );
        assert_eq!(
            validate_team_server_url("http://localhost:4620/").unwrap(),
            "http://localhost:4620"
        );
        assert_eq!(validate_team_server_url("").unwrap(), "");
        assert!(validate_team_server_url("http://team.example.com").is_err());
        assert!(validate_team_server_url("http://127.evil.example.com").is_err());
        assert!(validate_team_server_url("ftp://team.example.com").is_err());
        assert!(validate_team_server_url("https://user:pass@team.example.com").is_err());
        assert!(validate_team_server_url("https://team.example.com/a\nb").is_err());
        assert!(validate_team_server_url("https://team.example.com/?x=1").is_err());
    }

    #[test]
    fn update_url_validation_rejects_userinfo_and_wrong_hosts() {
        assert!(validate_update_download_url("https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit-Setup-1.2.0.exe", false).is_ok());
        assert!(validate_update_download_url(
            "https://objects.githubusercontent.com/github-production-release-asset/abc",
            false
        )
        .is_ok());
        assert!(validate_update_download_url(
            "https://release-assets.githubusercontent.com/github-production-release-asset/abc",
            false
        )
        .is_ok());
        assert!(
            validate_update_download_url("https://evil.example.com/atlasgit-Setup.exe", false)
                .is_err()
        );
        assert!(validate_update_download_url("http://github.com/file.exe", false).is_err());
        assert!(validate_update_download_url(
            "https://github.com:443@evil.example.com/file.exe",
            false
        )
        .is_err());
        assert!(validate_update_download_url("https://github.com:8443/file.exe", false).is_err());
        assert!(validate_update_download_url(
            "https://github.com.evil.example.com/file.exe",
            false
        )
        .is_err());
        assert!(validate_update_download_url("http://127.0.0.1:9000/file.exe", false).is_err());
        assert!(validate_update_download_url("http://127.0.0.1:9000/file.exe", true).is_ok());
        assert!(validate_update_download_url("", false).is_err());
    }

    #[test]
    fn redacts_query_secrets_and_token_formats() {
        let text = "request failed for https://api.trello.com/1/members/me?key=abc123&token=secret456&fields=id: connection reset";
        let redacted = redact_sensitive(text);
        assert!(!redacted.contains("secret456"), "redacted: {redacted}");
        assert!(!redacted.contains("abc123"), "redacted: {redacted}");
        assert!(redacted.contains("key=[REDACTED]"));
        assert!(redacted.contains("fields=id"));
        let token_text = redact_sensitive("Bearer ghp_1234567890abcdef and Authorization: token");
        assert!(
            !token_text.contains("ghp_1234567890abcdef"),
            "redacted: {token_text}"
        );
    }
}
