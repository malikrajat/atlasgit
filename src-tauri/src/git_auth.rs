//! Git askpass helper for HTTPS remotes authenticated with the stored GitHub token.
//!
//! Git invokes this executable (`GIT_ASKPASS=<current exe> --atlas-askpass "<prompt>"`)
//! whenever a network operation needs a username or password. The auth map is passed per
//! command through the `ATLAS_GIT_AUTH` environment variable so tokens never touch disk
//! or the command line arguments.

use serde_json::Value;

/// Extracts the exact lower-cased host from the URL Git prints in its credential prompt.
fn host_from_prompt(prompt: &str) -> Option<String> {
    let scheme = prompt.find("://")?;
    let after = &prompt[scheme + 3..];
    let authority = after
        .split(|c: char| {
            c == '/' || c == '\'' || c == '"' || c == '?' || c == '#' || c.is_whitespace()
        })
        .next()?;
    let host_port = authority.rsplit('@').next()?;
    let host = if host_port.starts_with('[') {
        format!("{}]", host_port.split(']').next()?)
    } else {
        host_port.split(':').next()?.to_string()
    };
    let host = host.trim_end_matches('.').to_lowercase();
    if host.is_empty() {
        None
    } else {
        Some(host)
    }
}

/// Pure helper: given the parsed auth map (host -> { username, token }) and Git's prompt
/// text, return the answer Git expects. The host must match an auth-map entry exactly so a
/// redirected or look-alike host (e.g. `github.com.evil.test`) never receives a token.
pub fn askpass_answer_from(map: &Value, prompt: &str) -> Option<String> {
    let obj = map.as_object()?;
    let lower = prompt.to_lowercase();
    let host = host_from_prompt(prompt)?;
    let (_, entry) = obj
        .iter()
        .find(|(key, _)| key.trim_end_matches('.').eq_ignore_ascii_case(&host))?;
    if lower.contains("username") {
        entry
            .get("username")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
    } else if lower.contains("password") {
        entry
            .get("token")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
    } else {
        None
    }
}

/// Entry point used by main.rs when launched with `--atlas-askpass <prompt>`.
pub fn askpass_entry(args: &[String]) -> i32 {
    // Git normally passes the prompt as one argument; joining also handles launchers that split it.
    let prompt = args.join(" ");
    let prompt = prompt.as_str();
    let Some(raw) = std::env::var("ATLAS_GIT_AUTH")
        .ok()
        .filter(|s| !s.trim().is_empty())
    else {
        return 1;
    };
    let Ok(map) = serde_json::from_str::<Value>(&raw) else {
        return 1;
    };
    match askpass_answer_from(&map, prompt) {
        Some(answer) if !answer.is_empty() => {
            println!("{answer}");
            0
        }
        _ => 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn askpass_answers_username_and_password_for_matching_host() {
        let map = json!({
            "github.com": { "username": "x-access-token", "token": "gho_test_token" },
            "ghe.example.com": { "username": "x-access-token", "token": "gho_enterprise" }
        });
        assert_eq!(
            askpass_answer_from(&map, "Username for 'https://github.com': ").as_deref(),
            Some("x-access-token")
        );
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://x-access-token@github.com': ")
                .as_deref(),
            Some("gho_test_token")
        );
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://ghe.example.com': ").as_deref(),
            Some("gho_enterprise")
        );
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://gitlab.com': "),
            None
        );
        // Look-alike or redirected hosts must not receive an existing host's token.
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://github.com.evil.test': "),
            None
        );
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://evilgithub.com': "),
            None
        );
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://user@github.com.evil.test/x': "),
            None
        );
        assert_eq!(
            askpass_answer_from(&map, "Password for 'https://github.com:443/': ").as_deref(),
            Some("gho_test_token")
        );
    }
}
