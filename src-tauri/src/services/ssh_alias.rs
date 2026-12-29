//! Reads the user's OpenSSH config and collects exact `Host <alias>` -> `HostName`
//! mappings. Aliases such as `Host my-work` / `HostName github.com` are local-only
//! nicknames; resolving them lets "Open in browser" visit the real public host.

use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

const MAX_DEPTH: usize = 8;
const MAX_FILES: usize = 64;
const MAX_FILE_BYTES: u64 = 256 * 1024;

struct ParseState {
    aliases: BTreeMap<String, String>,
    visited: HashSet<PathBuf>,
    files: usize,
}

fn home_dir() -> Option<PathBuf> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

/// Returns lower-case alias -> hostname pairs from `~/.ssh/config` (including
/// `Include` files). Missing/unreadable config simply yields an empty map.
pub fn read_ssh_config_aliases() -> BTreeMap<String, String> {
    let Some(home) = home_dir() else {
        return BTreeMap::new();
    };
    let config = home.join(".ssh").join("config");
    read_ssh_aliases_from(&config, &home)
}

fn read_ssh_aliases_from(config: &Path, home: &Path) -> BTreeMap<String, String> {
    let mut state = ParseState {
        aliases: BTreeMap::new(),
        visited: HashSet::new(),
        files: 0,
    };
    let ssh_dir = config.parent().unwrap_or(home);
    parse_file(config, ssh_dir, home, &mut state, 0);
    state.aliases
}

fn parse_file(path: &Path, base_dir: &Path, home: &Path, state: &mut ParseState, depth: usize) {
    if depth > MAX_DEPTH || state.files >= MAX_FILES {
        return;
    }
    let canonical = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if !state.visited.insert(canonical) {
        return;
    }
    let Ok(meta) = fs::metadata(path) else {
        return;
    };
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return;
    }
    let Ok(text) = fs::read_to_string(path) else {
        return;
    };
    state.files += 1;

    let mut current_aliases: Vec<String> = Vec::new();
    let mut current_hostname: Option<String> = None;

    for raw in text.lines() {
        let line = strip_comment(raw).trim();
        if line.is_empty() {
            continue;
        }
        let Some((key, value)) = split_directive(line) else {
            continue;
        };
        match key.as_str() {
            "host" => {
                current_hostname = None;
                current_aliases = value
                    .split_whitespace()
                    .map(|p| p.to_ascii_lowercase())
                    .filter(|p| !p.is_empty() && !p.contains(['*', '?', '!']))
                    .collect();
            }
            "hostname" => {
                if current_hostname.is_none() {
                    if let Some(host) = value.split_whitespace().next() {
                        let host = host.to_ascii_lowercase();
                        if !host.is_empty() {
                            current_hostname = Some(host.clone());
                            for alias in &current_aliases {
                                state.aliases.entry(alias.clone()).or_insert_with(|| host.clone());
                            }
                        }
                    }
                }
            }
            "include" => {
                for inc in value.split_whitespace() {
                    for target in include_targets(inc, base_dir, home) {
                        parse_file(&target, base_dir, home, state, depth + 1);
                    }
                }
            }
            _ => {}
        }
    }
}

fn strip_comment(line: &str) -> &str {
    let mut in_quotes = false;
    let mut prev_ws = true;
    for (i, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '#' if !in_quotes && prev_ws => return &line[..i],
            _ => {}
        }
        prev_ws = ch.is_whitespace();
    }
    line
}

fn split_directive(line: &str) -> Option<(String, &str)> {
    let line = line.trim();
    if line.is_empty() {
        return None;
    }
    if let Some(eq) = line.find('=') {
        let before = line[..eq].trim();
        if !before.is_empty() && !before.contains(char::is_whitespace) {
            return Some((before.to_ascii_lowercase(), line[eq + 1..].trim()));
        }
    }
    let mut parts = line.splitn(2, char::is_whitespace);
    let key = parts.next()?.trim();
    if key.is_empty() {
        return None;
    }
    let value = parts.next().unwrap_or("").trim();
    Some((key.to_ascii_lowercase(), value))
}

fn include_targets(token: &str, base_dir: &Path, home: &Path) -> Vec<PathBuf> {
    let token = token.trim_matches('"').trim_matches('\'');
    if token.is_empty() {
        return Vec::new();
    }
    let expanded = if let Some(rest) = token.strip_prefix("~/") {
        home.join(rest)
    } else if token == "~" {
        home.to_path_buf()
    } else if let Some(rest) = token.strip_prefix("~\\") {
        home.join(rest)
    } else {
        let p = PathBuf::from(token);
        if p.is_absolute() {
            p
        } else {
            base_dir.join(p)
        }
    };

    let has_glob = expanded
        .file_name()
        .and_then(|s| s.to_str())
        .map(|s| s.contains(['*', '?']))
        .unwrap_or(false);
    if !has_glob {
        return vec![expanded];
    }
    let Some(parent) = expanded.parent() else {
        return Vec::new();
    };
    let Some(pattern) = expanded.file_name().and_then(|s| s.to_str()) else {
        return Vec::new();
    };
    let Ok(entries) = fs::read_dir(parent) else {
        return Vec::new();
    };
    let mut matches: Vec<PathBuf> = entries
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|s| s.to_str())
                .map(|name| wildcard_match(&pattern.to_ascii_lowercase(), &name.to_ascii_lowercase()))
                .unwrap_or(false)
        })
        .collect();
    matches.sort();
    matches.truncate(MAX_FILES);
    matches
}

fn wildcard_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let mut star: Option<usize> = None;
    let mut mark = 0usize;
    while ti < t.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == t[ti]) {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some(pi);
            pi += 1;
            mark = ti;
        } else if let Some(s) = star {
            pi = s + 1;
            mark += 1;
            ti = mark;
        } else {
            return false;
        }
    }
    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "atlasgit-ssh-alias-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn parses_custom_host_aliases_and_first_hostname_wins() {
        let dir = temp_dir("custom");
        let home = dir.join("home");
        let ssh = home.join(".ssh");
        fs::create_dir_all(&ssh).unwrap();
        fs::write(
            ssh.join("config"),
            "# comment\nHost my-work\n  HostName github.com\n  User git\n\nHost github-personal\n  HostName=github.com\n\nHost my-work\n  HostName gitlab.com\n",
        )
        .unwrap();
        let aliases = read_ssh_aliases_from(&ssh.join("config"), &home);
        assert_eq!(aliases.get("my-work").map(String::as_str), Some("github.com"));
        assert_eq!(aliases.get("github-personal").map(String::as_str), Some("github.com"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn follows_includes_and_supports_multiple_host_names() {
        let dir = temp_dir("include");
        let home = dir.join("home");
        let ssh = home.join(".ssh");
        let conf_d = ssh.join("conf.d");
        fs::create_dir_all(&conf_d).unwrap();
        fs::write(
            ssh.join("config"),
            "Include conf.d/*.conf\nHost skip-*\n  HostName ignored.example.com\n",
        )
        .unwrap();
        fs::write(
            conf_d.join("10-work.conf"),
            "Host my-work work-github\n  HostName gitlab.com\n",
        )
        .unwrap();
        let aliases = read_ssh_aliases_from(&ssh.join("config"), &home);
        assert_eq!(aliases.get("my-work").map(String::as_str), Some("gitlab.com"));
        assert_eq!(aliases.get("work-github").map(String::as_str), Some("gitlab.com"));
        assert!(!aliases.contains_key("skip-*"));
        let _ = fs::remove_dir_all(&dir);
    }
}
