//! Built-in update checker and installer for atlasgit.
//!
//! Updates are published as GitHub Releases in a configurable `owner/repo` repository
//! (default `malikrajat/atlasgit`). On startup (and periodically while running) the app asks
//! GitHub for the latest release, compares its semantic version with the running build and,
//! when newer, offers to download, verify (SHA-256 + PE header + size) and install the
//! Windows installer, after which atlasgit restarts automatically.

use crate::defaults::now_ms;
use crate::services::logger::Logger;
use crate::store::Store;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

pub const DEFAULT_UPDATE_REPO: &str = "malikrajat/atlasgit";

#[derive(Clone)]
struct Candidate {
    version: String,
    asset_name: String,
    asset_url: String,
    asset_size: i64,
    checksum_url: Option<String>,
}

pub struct UpdaterService {
    store: Arc<Mutex<Store>>,
    logger: Arc<Logger>,
    app: AppHandle,
    data_dir: String,
    cancel: AtomicBool,
    candidate: Mutex<Option<Candidate>>,
    verified: Mutex<Option<(String, String)>>,
}

fn s(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .to_string()
}

fn version_parts(raw: &str) -> (Vec<u64>, Vec<String>) {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let no_build = trimmed.split('+').next().unwrap_or(trimmed);
    let (core, pre) = match no_build.split_once('-') {
        Some((a, b)) => (a, b),
        None => (no_build, ""),
    };
    let nums = core
        .split('.')
        .map(|p| {
            p.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
                .parse::<u64>()
                .unwrap_or(0)
        })
        .collect::<Vec<_>>();
    let pre_parts = if pre.is_empty() {
        Vec::new()
    } else {
        pre.split('.').map(|p| p.to_string()).collect()
    };
    (nums, pre_parts)
}

/// Compares two semantic versions. Returns -1, 0 or 1. Build metadata is ignored; a normal
/// release sorts above a pre-release with the same core version.
pub fn compare_versions(a: &str, b: &str) -> i32 {
    let (mut an, ap) = version_parts(a);
    let (mut bn, bp) = version_parts(b);
    let len = an.len().max(bn.len());
    an.resize(len, 0);
    bn.resize(len, 0);
    for i in 0..len {
        if an[i] != bn[i] {
            return if an[i] > bn[i] { 1 } else { -1 };
        }
    }
    match (ap.is_empty(), bp.is_empty()) {
        (true, true) => 0,
        (true, false) => 1,
        (false, true) => -1,
        (false, false) => {
            let max_len = ap.len().max(bp.len());
            for i in 0..max_len {
                match (ap.get(i), bp.get(i)) {
                    (None, Some(_)) => return -1,
                    (Some(_), None) => return 1,
                    (Some(x), Some(y)) => {
                        let xn = x.parse::<u64>().ok();
                        let yn = y.parse::<u64>().ok();
                        let cmp = match (xn, yn) {
                            (Some(a), Some(b)) => a.cmp(&b),
                            (Some(_), None) => std::cmp::Ordering::Less,
                            (None, Some(_)) => std::cmp::Ordering::Greater,
                            (None, None) => x.cmp(y),
                        };
                        if cmp != std::cmp::Ordering::Equal {
                            return if cmp == std::cmp::Ordering::Greater {
                                1
                            } else {
                                -1
                            };
                        }
                    }
                    (None, None) => break,
                }
            }
            0
        }
    }
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    compare_versions(latest, current) > 0
}

fn valid_repo(repo: &str) -> bool {
    let parts: Vec<&str> = repo.split('/').collect();
    parts.len() == 2
        && parts.iter().all(|p| {
            !p.is_empty()
                && p.len() <= 100
                && p.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        })
}

fn api_base() -> String {
    std::env::var("ATLAS_UPDATE_API_BASE")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "https://api.github.com".to_string())
}

fn allow_local_http() -> bool {
    std::env::var("ATLAS_UPDATE_ALLOW_LOCAL")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

pub fn validate_download_url(url: &str) -> Result<(), String> {
    crate::services::net::validate_update_download_url(url, allow_local_http())
}

/// Picks the best installer asset for an explicit platform/architecture.
/// `platform` is one of "windows", "macos" or "linux"; `arch` is a Rust `consts::ARCH` value.
pub fn pick_installer_for(
    platform: &str,
    arch: &str,
    assets: &[Value],
    version: &str,
) -> Option<Value> {
    let arch_tokens: Vec<&str> = match arch {
        "x86_64" => vec!["x64", "x86_64", "amd64", "win64"],
        "aarch64" => vec!["arm64", "aarch64"],
        _ => Vec::new(),
    };
    let clean_version = version.trim().trim_start_matches(['v', 'V']);
    let mut best: Option<(i32, Value)> = None;
    for a in assets {
        let name = s(a, "name");
        let lower = name.to_lowercase();
        let mut score = 0;
        let ext_ok = match platform {
            "windows" => {
                if lower.ends_with(".exe") {
                    score += 25;
                    true
                } else if lower.ends_with(".msi") {
                    score += 15;
                    true
                } else {
                    false
                }
            }
            "macos" => {
                if lower.ends_with(".dmg") {
                    score += 35;
                    true
                } else if lower.ends_with(".pkg") {
                    score += 30;
                    true
                } else if lower.ends_with(".app.tar.gz") || lower.ends_with(".tar.gz") {
                    score += 20;
                    true
                } else {
                    false
                }
            }
            _ => {
                if lower.ends_with(".appimage") {
                    score += 36;
                    true
                } else if lower.ends_with(".deb") {
                    score += 28;
                    true
                } else if lower.ends_with(".rpm") {
                    score += 26;
                    true
                } else if lower.ends_with(".tar.gz") {
                    score += 12;
                    true
                } else {
                    false
                }
            }
        };
        if !ext_ok {
            continue;
        }
        if lower.contains("portable") && !lower.contains("setup") && !lower.ends_with(".appimage") {
            continue;
        }
        if platform == "windows"
            && (lower.contains("setup") || lower.contains("installer") || lower.contains("install"))
        {
            score += 25;
        }
        if platform == "linux" && lower.contains("appimage") {
            score += 8;
        }
        if platform == "macos" && lower.contains("universal") {
            score += 30;
        }
        if lower.contains("atlasgit") {
            score += 10;
        }
        if !clean_version.is_empty() && name.contains(clean_version) {
            score += 12;
        }
        if arch_tokens.iter().any(|t| lower.contains(t)) {
            score += 20;
        } else if !arch_tokens.is_empty()
            && ["x64", "arm64", "amd64", "x86_64", "aarch64"]
                .iter()
                .any(|t| lower.contains(t))
        {
            score -= 8;
        }
        if best.as_ref().map(|(b, _)| score > *b).unwrap_or(true) {
            best = Some((score, a.clone()));
        }
    }
    best.map(|(_, v)| v)
}

fn current_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn pick_installer(assets: &[Value], version: &str) -> Option<Value> {
    pick_installer_for(current_platform(), std::env::consts::ARCH, assets, version)
}

fn pick_checksum_asset(assets: &[Value], asset_name: &str) -> Option<Value> {
    let target = asset_name.to_lowercase();
    for a in assets {
        let n = s(a, "name").to_lowercase();
        if n == format!("{target}.sha256")
            || n == format!("{target}.sha256.txt")
            || n == format!("{target}.sha256sum")
            || (n.contains(&target) && n.ends_with(".sha256"))
        {
            return Some(a.clone());
        }
    }
    for a in assets {
        let n = s(a, "name").to_lowercase();
        if n == "sha256sums"
            || n == "sha256sums.txt"
            || n == "sha256sums.sha256"
            || n == "checksums.txt"
            || n == "checksums.sha256"
            || n == "sha256sum"
        {
            return Some(a.clone());
        }
    }
    None
}

/// Extracts a 64-character SHA-256 hex digest from a checksum file for `file_name`.
pub fn parse_checksum_text(text: &str, file_name: &str) -> Option<String> {
    let target = file_name.to_lowercase();
    let is_hex = |c: char| c.is_ascii_hexdigit();
    let extract = |line: &str| -> Option<String> {
        let chars: Vec<char> = line.chars().collect();
        let mut i = 0;
        while i < chars.len() {
            if is_hex(chars[i]) {
                let start = i;
                while i < chars.len() && is_hex(chars[i]) {
                    i += 1;
                }
                if i - start == 64 {
                    return Some(chars[start..i].iter().collect::<String>().to_lowercase());
                }
            } else {
                i += 1;
            }
        }
        None
    };
    let lines: Vec<&str> = text.lines().collect();
    if !target.is_empty() {
        for line in &lines {
            if line.to_lowercase().contains(&target) {
                if let Some(h) = extract(line) {
                    return Some(h);
                }
            }
        }
    }
    for line in &lines {
        if let Some(h) = extract(line) {
            return Some(h);
        }
    }
    None
}

fn github_get(url: &str, label: &str) -> Result<(u16, Value), String> {
    let (status, text) = fetch_text(url, label)?;
    let parsed = if text.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str::<Value>(&text)
            .unwrap_or_else(|_| json!({ "message": text.chars().take(400).collect::<String>() }))
    };
    Ok((status, parsed))
}

fn fetch_text(url: &str, label: &str) -> Result<(u16, String), String> {
    let resp = ureq::get(url)
        .timeout(Duration::from_secs(30))
        .set(
            "Accept",
            "application/vnd.github+json, text/plain;q=0.9, */*;q=0.5",
        )
        .set("X-GitHub-Api-Version", "2022-11-28")
        .set(
            "User-Agent",
            &format!("atlasgit/{}", env!("CARGO_PKG_VERSION")),
        )
        .call();
    match resp {
        Ok(r) => {
            let status = r.status();
            let body = r
                .into_string()
                .map_err(|e| format!("{label}: could not read response: {e}"))?;
            Ok((status, body))
        }
        Err(ureq::Error::Status(code, r)) => {
            let body = r.into_string().unwrap_or_default();
            Ok((code, body))
        }
        Err(e) => Err(format!("{label} request failed: {e}")),
    }
}

/// Pure release check: fetches the latest GitHub release, picks the Windows installer asset
/// and compares versions. Returns the update info object (no side effects except HTTP GET).
pub fn check_for_release(api: &str, repo: &str, current_version: &str) -> Result<Value, String> {
    if !valid_repo(repo) {
        return Err(format!("Update repository must look like \"owner/repo\" (for example malikrajat/atlasgit), got: {repo}"));
    }
    let url = format!("{}/repos/{repo}/releases/latest", api.trim_end_matches('/'));
    let (status, release) = github_get(&url, "GitHub Releases")?;
    let checked_at = now_ms();
    if status == 404 {
        return Ok(json!({
            "currentVersion": current_version,
            "latestVersion": "",
            "available": false,
            "noReleases": true,
            "repo": repo,
            "checkedAt": checked_at,
            "message": format!("No published GitHub releases were found in {repo} yet.")
        }));
    }
    if !(200..300).contains(&status) {
        let msg = {
            let m = s(&release, "message");
            if status == 403 && m.to_lowercase().contains("rate limit") {
                "GitHub API rate limit reached while checking for updates. Try again later."
                    .to_string()
            } else if m.is_empty() {
                format!("GitHub Releases returned HTTP {status}")
            } else {
                format!("GitHub Releases ({status}): {m}")
            }
        };
        return Err(msg);
    }
    let tag = {
        let t = s(&release, "tag_name");
        if t.is_empty() {
            s(&release, "name")
        } else {
            t
        }
    };
    let latest_version = tag.trim().trim_start_matches(['v', 'V']).to_string();
    let available =
        !latest_version.is_empty() && is_newer_version(&latest_version, current_version);
    let assets = release["assets"].as_array().cloned().unwrap_or_default();
    let asset = pick_installer(&assets, &latest_version);
    let checksum_asset = asset
        .as_ref()
        .and_then(|a| pick_checksum_asset(&assets, &s(a, "name")));
    let asset_info = asset.as_ref().map(|a| json!({
        "name": s(a, "name"),
        "url": s(a, "browser_download_url"),
        "size": a["size"].as_i64().unwrap_or(0),
        "checksumUrl": checksum_asset.as_ref().map(|c| s(c, "browser_download_url")).unwrap_or_default(),
        "checksumName": checksum_asset.as_ref().map(|c| s(c, "name")).unwrap_or_default()
    }));
    Ok(json!({
        "currentVersion": current_version,
        "latestVersion": latest_version,
        "available": available,
        "noReleases": false,
        "repo": repo,
        "tagName": tag,
        "name": s(&release, "name"),
        "notes": s(&release, "body"),
        "htmlUrl": s(&release, "html_url"),
        "publishedAt": s(&release, "published_at"),
        "prerelease": release["prerelease"].as_bool().unwrap_or(false),
        "asset": asset_info,
        "checkedAt": checked_at
    }))
}

/// Downloads an asset to a temporary file, verifies size and SHA-256, then writes it to `dest`.
/// Returns the final SHA-256 hex digest and byte count.
pub fn download_and_verify(
    url: &str,
    dest: &Path,
    expected_size: i64,
    expected_sha256: Option<&str>,
    cancel: &AtomicBool,
    on_progress: &mut dyn FnMut(u64, u64),
) -> Result<(u64, String), String> {
    if dest.exists() {
        let _ = std::fs::remove_file(dest);
    }
    let part_path = dest.with_extension(format!(
        "{}.part",
        dest.extension().and_then(|e| e.to_str()).unwrap_or("bin")
    ));
    let _ = std::fs::remove_file(&part_path);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create update folder: {e}"))?;
    }
    let resp = ureq::get(url)
        .timeout(Duration::from_secs(120))
        .set(
            "User-Agent",
            &format!("atlasgit/{}", env!("CARGO_PKG_VERSION")),
        )
        .call()
        .map_err(|e| format!("Update download failed: {e}"))?;
    let total = resp
        .header("Content-Length")
        .and_then(|v| v.parse::<u64>().ok())
        .filter(|n| *n > 0)
        .unwrap_or(if expected_size > 0 {
            expected_size as u64
        } else {
            0
        });
    let mut reader = resp.into_reader();
    let mut file =
        File::create(&part_path).map_err(|e| format!("Could not create update file: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 65536];
    let mut downloaded: u64 = 0;
    let mut last_emit = Instant::now();
    let mut first_bytes = Vec::with_capacity(8);
    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(file);
            let _ = std::fs::remove_file(&part_path);
            return Err("Update download cancelled.".into());
        }
        let n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => {
                drop(file);
                let _ = std::fs::remove_file(&part_path);
                return Err(format!("Update download was interrupted: {e}"));
            }
        };
        if first_bytes.len() < 8 {
            let need = 8 - first_bytes.len();
            first_bytes.extend_from_slice(&buf[..n.min(need)]);
        }
        file.write_all(&buf[..n])
            .map_err(|e| format!("Could not write update file: {e}"))?;
        hasher.update(&buf[..n]);
        downloaded += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) {
            last_emit = Instant::now();
            on_progress(downloaded, total);
        }
    }
    file.flush()
        .map_err(|e| format!("Could not finish writing update file: {e}"))?;
    drop(file);
    on_progress(downloaded, total.max(downloaded));
    if expected_size > 0 && downloaded != expected_size as u64 {
        let _ = std::fs::remove_file(&part_path);
        return Err(format!("Downloaded update size mismatch (expected {expected_size} bytes, got {downloaded}). The download may be incomplete."));
    }
    let ext = dest
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    let name_lower = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_lowercase();
    let valid_package = match ext.as_str() {
        "exe" => first_bytes.len() >= 2 && first_bytes[0] == b'M' && first_bytes[1] == b'Z',
        "msi" => first_bytes.as_slice() == [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1],
        "appimage" => first_bytes.as_slice() == b"\x7fELF",
        "deb" => first_bytes.as_slice() == b"!<arch>\n",
        "rpm" => first_bytes.as_slice() == [0xED, 0xAB, 0xEE, 0xDB],
        "dmg" | "pkg" => true,
        "gz" | "tgz" => first_bytes.len() >= 2 && first_bytes[0] == 0x1F && first_bytes[1] == 0x8B,
        _ if name_lower.ends_with(".app.tar.gz") || name_lower.ends_with(".tar.gz") => {
            first_bytes.len() >= 2 && first_bytes[0] == 0x1F && first_bytes[1] == 0x8B
        }
        _ => true,
    };
    if !valid_package {
        let _ = std::fs::remove_file(&part_path);
        return Err(if ext == "exe" {
            "Downloaded update is not a valid Windows executable.".into()
        } else {
            format!("Downloaded update does not look like a valid .{ext} package.")
        });
    }
    if downloaded == 0 {
        let _ = std::fs::remove_file(&part_path);
        return Err("Downloaded update file was empty.".into());
    }
    let digest = hasher.finalize();
    let sha256 = digest
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    if let Some(expected) = expected_sha256.filter(|e| !e.trim().is_empty()) {
        if !sha256.eq_ignore_ascii_case(expected.trim()) {
            let _ = std::fs::remove_file(&part_path);
            return Err(format!("Update checksum verification failed (expected {}, got {sha256}). The download was discarded.", expected.trim()));
        }
    }
    std::fs::rename(&part_path, dest)
        .map_err(|e| format!("Could not finalize update file: {e}"))?;
    Ok((downloaded, sha256))
}

impl UpdaterService {
    pub fn new(
        store: Arc<Mutex<Store>>,
        logger: Arc<Logger>,
        app: AppHandle,
        data_dir: String,
    ) -> Self {
        UpdaterService {
            store,
            logger,
            app,
            data_dir,
            cancel: AtomicBool::new(false),
            candidate: Mutex::new(None),
            verified: Mutex::new(None),
        }
    }

    fn emit_progress(&self, payload: Value) {
        let _ = self.app.emit(
            "atlas-event",
            json!({ "kind": "updateProgress", "payload": payload }),
        );
    }

    pub fn current_version(&self) -> String {
        env!("CARGO_PKG_VERSION").to_string()
    }

    fn configured_repo(&self, explicit: Option<&str>) -> String {
        if let Some(r) = explicit.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            return r.to_string();
        }
        if let Ok(env_repo) = std::env::var("ATLAS_UPDATE_REPO") {
            if !env_repo.trim().is_empty() {
                return env_repo.trim().to_string();
            }
        }
        if let Ok(st) = self.store.lock() {
            if let Ok(pid) = st.get_active_profile_id() {
                if let Ok(prefs) = st.get_preferences(&pid) {
                    if let Some(r) = prefs["updateRepo"]
                        .as_str()
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                    {
                        return r.to_string();
                    }
                }
            }
        }
        DEFAULT_UPDATE_REPO.to_string()
    }

    pub fn check_for_updates(&self, repo_arg: Option<&str>) -> Result<Value, String> {
        let repo = self.configured_repo(repo_arg);
        let current = self.current_version();
        let info = check_for_release(&api_base(), &repo, &current)?;
        let candidate = if info["available"].as_bool() == Some(true) {
            info.get("asset").and_then(|a| {
                if a.is_object() {
                    Some(Candidate {
                        version: info["latestVersion"].as_str().unwrap_or("").to_string(),
                        asset_name: a["name"]
                            .as_str()
                            .unwrap_or("atlasgit-Setup.exe")
                            .to_string(),
                        asset_url: a["url"].as_str().unwrap_or("").to_string(),
                        asset_size: a["size"].as_i64().unwrap_or(0),
                        checksum_url: a["checksumUrl"]
                            .as_str()
                            .filter(|s| !s.is_empty())
                            .map(|s| s.to_string()),
                    })
                } else {
                    None
                }
            })
        } else {
            None
        };
        *self.candidate.lock().unwrap() = candidate;
        if info["available"].as_bool() == Some(true) {
            self.logger.info(
                "updater",
                &format!(
                    "Update available: v{} (current v{}) from {repo}",
                    info["latestVersion"].as_str().unwrap_or("?"),
                    current
                ),
            );
        }
        Ok(info)
    }

    fn safe_asset_name(name: &str) -> String {
        let base = Path::new(name)
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("atlasgit-Setup.exe");
        let cleaned: String = base
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        if cleaned.is_empty() {
            "atlasgit-Setup.exe".to_string()
        } else {
            cleaned
        }
    }

    pub fn download_update(&self) -> Result<Value, String> {
        let candidate = self.candidate.lock().unwrap().clone().ok_or_else(|| {
            "No update is available to download. Check for updates first.".to_string()
        })?;
        validate_download_url(&candidate.asset_url)?;
        if let Some(cu) = &candidate.checksum_url {
            validate_download_url(cu)?;
        }
        let file_name = Self::safe_asset_name(&candidate.asset_name);
        let updates_dir = PathBuf::from(&self.data_dir).join("updates");
        std::fs::create_dir_all(&updates_dir)
            .map_err(|e| format!("Could not create updates folder: {e}"))?;
        let dest = updates_dir.join(&file_name);
        self.cancel.store(false, Ordering::Relaxed);
        let max_attempts = 3;
        let (mut downloaded, mut sha256) = (0u64, String::new());
        for attempt in 1..=max_attempts {
            self.emit_progress(json!({ "phase": "downloading", "attempt": attempt, "downloaded": 0, "total": candidate.asset_size.max(0), "percent": 0, "fileName": file_name, "version": candidate.version }));
            let res = download_and_verify(
                &candidate.asset_url,
                &dest,
                candidate.asset_size,
                None,
                &self.cancel,
                &mut |got, total| {
                    let percent = if total > 0 {
                        ((got as f64 / total as f64) * 100.0).min(100.0).round() as i64
                    } else {
                        0
                    };
                    self.emit_progress(json!({ "phase": "downloading", "downloaded": got, "total": total, "percent": percent, "fileName": file_name, "version": candidate.version }));
                },
            );
            match res {
                Ok((bytes, hash)) => {
                    downloaded = bytes;
                    sha256 = hash;
                    break;
                }
                Err(e) => {
                    if self.cancel.load(Ordering::Relaxed) {
                        self.emit_progress(json!({ "phase": "cancelled" }));
                        return Err(e);
                    }
                    if attempt == max_attempts {
                        self.emit_progress(json!({ "phase": "error", "message": e }));
                        return Err(e);
                    }
                    self.logger.warn(
                        "updater",
                        &format!("Update download attempt {attempt} failed; retrying"),
                        Some(&e),
                    );
                    std::thread::sleep(Duration::from_millis(700 * attempt as u64));
                }
            }
        }
        // Verify the SHA-256 checksum from the release assets. Verification is mandatory:
        // an update without a matching checksum is discarded and never offered for install.
        let Some(cu) = candidate.checksum_url.clone() else {
            let _ = std::fs::remove_file(&dest);
            let msg = "This release does not publish a SHA-256 checksum file, so the update was discarded. Ask the maintainers to attach SHA256SUMS.txt.".to_string();
            self.logger
                .warn("updater", "Update rejected: no checksum asset", Some(&msg));
            self.emit_progress(json!({ "phase": "error", "message": msg }));
            return Err(msg);
        };
        let (status, text) = match fetch_text(&cu, "Update checksum") {
            Ok(v) => v,
            Err(e) => {
                let _ = std::fs::remove_file(&dest);
                return Err(format!(
                    "Could not fetch the update checksum ({e}); the download was discarded."
                ));
            }
        };
        if !(200..300).contains(&status) {
            let _ = std::fs::remove_file(&dest);
            return Err(format!(
                "Could not fetch the update checksum (HTTP {status}); the download was discarded."
            ));
        }
        let expected = parse_checksum_text(&text, &file_name)
            .or_else(|| parse_checksum_text(&text, &candidate.asset_name))
            .ok_or_else(|| {
                let _ = std::fs::remove_file(&dest);
                "The release checksum file did not contain a valid SHA-256 digest; the download was discarded.".to_string()
            })?;
        if !expected.eq_ignore_ascii_case(&sha256) {
            let _ = std::fs::remove_file(&dest);
            let msg = format!("Update checksum verification failed (expected {expected}, computed {sha256}). The download was discarded.");
            self.logger
                .warn("updater", "Update checksum mismatch", Some(&msg));
            self.emit_progress(json!({ "phase": "error", "message": msg }));
            return Err(msg);
        }
        let checksum_verified = true;
        let checksum_warning: Option<String> = None;
        let canonical_dest = std::fs::canonicalize(&dest)
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| dest.to_string_lossy().to_string());
        *self.verified.lock().unwrap() = Some((canonical_dest, sha256.clone()));
        let payload = json!({
            "phase": "verified",
            "downloaded": downloaded,
            "total": downloaded,
            "percent": 100,
            "fileName": file_name,
            "version": candidate.version,
            "sha256": sha256,
            "checksumVerified": checksum_verified,
            "checksumWarning": checksum_warning
        });
        self.emit_progress(payload.clone());
        self.logger.info(
            "updater",
            &format!(
                "Downloaded update v{} to {} (checksum verified: {checksum_verified})",
                candidate.version,
                dest.display()
            ),
        );
        Ok(json!({
            "path": dest.to_string_lossy(),
            "fileName": file_name,
            "size": downloaded,
            "sha256": sha256,
            "checksumVerified": checksum_verified,
            "checksumWarning": checksum_warning
        }))
    }

    pub fn cancel_download(&self) -> Value {
        self.cancel.store(true, Ordering::Relaxed);
        json!({ "ok": true })
    }

    pub fn install_update(&self, path_arg: Option<&str>) -> Result<Value, String> {
        let updates_dir = std::fs::canonicalize(PathBuf::from(&self.data_dir).join("updates"))
            .unwrap_or_else(|_| PathBuf::from(&self.data_dir).join("updates"));
        let chosen = if let Some(p) = path_arg.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            PathBuf::from(p)
        } else {
            let candidate = self
                .candidate
                .lock()
                .unwrap()
                .clone()
                .ok_or_else(|| "No update has been downloaded yet.".to_string())?;
            let name = Self::safe_asset_name(&candidate.asset_name);
            let direct = updates_dir.join(&name);
            if direct.exists() {
                direct
            } else {
                // Fall back to the most recently modified package in the updates folder.
                std::fs::read_dir(&updates_dir)
                    .map(|rd| {
                        rd.filter_map(|e| e.ok())
                            .map(|e| e.path())
                            .filter(|p| {
                                let n = p
                                    .file_name()
                                    .and_then(|e| e.to_str())
                                    .unwrap_or("")
                                    .to_lowercase();
                                n.ends_with(".exe")
                                    || n.ends_with(".msi")
                                    || n.ends_with(".dmg")
                                    || n.ends_with(".pkg")
                                    || n.ends_with(".appimage")
                                    || n.ends_with(".deb")
                                    || n.ends_with(".rpm")
                                    || n.ends_with(".tar.gz")
                            })
                            .max_by_key(|p| std::fs::metadata(p).and_then(|m| m.modified()).ok())
                    })
                    .ok()
                    .flatten()
                    .ok_or_else(|| {
                        "Downloaded installer was not found. Download the update again.".to_string()
                    })?
            }
        };
        let canonical = std::fs::canonicalize(&chosen)
            .map_err(|_| format!("Update installer not found: {}", chosen.display()))?;
        if !canonical.starts_with(&updates_dir) {
            return Err("Refusing to run an installer from outside the updates folder.".into());
        }
        #[allow(unused_variables)]
        let name_lower = canonical
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_lowercase();
        let meta = std::fs::metadata(&canonical)
            .map_err(|e| format!("Could not read update installer: {e}"))?;
        if meta.len() < 10_000 {
            return Err(
                "The downloaded installer looks incomplete. Download the update again.".into(),
            );
        }
        // Only install a file that was downloaded and checksum-verified in this session,
        // and re-verify its bytes immediately before execution.
        let canonical_key = canonical.to_string_lossy().to_string();
        let expected_sha = {
            let verified = self.verified.lock().unwrap();
            match verified.as_ref() {
                Some((path, sha)) if *path == canonical_key => sha.clone(),
                _ => return Err("Refusing to install an update that has not been checksum-verified. Download the update again.".into()),
            }
        };
        {
            use std::io::Read as _;
            let mut f = std::fs::File::open(&canonical)
                .map_err(|e| format!("Could not open update installer: {e}"))?;
            let mut hasher = Sha256::new();
            let mut buf = [0u8; 65536];
            loop {
                let n = f
                    .read(&mut buf)
                    .map_err(|e| format!("Could not verify update installer: {e}"))?;
                if n == 0 {
                    break;
                }
                hasher.update(&buf[..n]);
            }
            let digest: String = hasher
                .finalize()
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            if !digest.eq_ignore_ascii_case(&expected_sha) {
                return Err("Update installer changed after verification and was not run. Download the update again.".into());
            }
        }
        let installer_str = canonical.to_string_lossy().to_string();

        #[cfg(windows)]
        {
            let ext = canonical
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_lowercase();
            if ext != "exe" && ext != "msi" {
                return Err("The update file is not a Windows installer (.exe or .msi).".into());
            }
            let current_exe = std::env::current_exe()
                .map_err(|e| format!("Could not locate the running atlasgit executable: {e}"))?;
            // Escape `%` so cmd.exe cannot expand environment variables inside paths.
            let cmd_path = |p: &str| p.replace('%', "%%").replace('"', "");
            let installer_cmd = cmd_path(&installer_str);
            let app_cmd = cmd_path(&current_exe.to_string_lossy());
            let script_path = updates_dir.join("install-update.cmd");
            let wait_cmd = if ext == "msi" {
                format!("start \"\" /wait msiexec.exe /i \"{installer_cmd}\" /qn /norestart")
            } else {
                // /S runs silently and /UPDATE tells the NSIS installer this is an
                // in-place upgrade, so user data in the app-data folder is preserved.
                format!("start \"\" /wait \"{installer_cmd}\" /S /UPDATE")
            };
            let script = format!(
                "@echo off\r\nping -n 3 127.0.0.1 >nul\r\n{wait_cmd}\r\nstart \"\" \"{app_cmd}\"\r\n(goto) 2>nul & del \"%~f0\"\r\n"
            );
            std::fs::write(&script_path, script)
                .map_err(|e| format!("Could not write update restart script: {e}"))?;
            let mut cmd = std::process::Command::new(
                std::env::var("ComSpec").unwrap_or_else(|_| "cmd.exe".into()),
            );
            cmd.args(["/d", "/c", &script_path.to_string_lossy()])
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null());
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000 | 0x00000200); // CREATE_NO_WINDOW | CREATE_NEW_PROCESS_GROUP
            cmd.spawn()
                .map_err(|e| format!("Could not start the update installer: {e}"))?;
            self.logger.info(
                "updater",
                &format!(
                    "Installing update {} and restarting atlasgit",
                    canonical.display()
                ),
            );
            let app = self.app.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(600));
                app.exit(0);
            });
            return Ok(json!({
                "ok": true,
                "restarting": true,
                "message": "atlasgit is restarting to finish the update. The installer will reopen the app when complete.",
                "installer": installer_str
            }));
        }

        #[cfg(target_os = "macos")]
        {
            let is_package = name_lower.ends_with(".dmg") || name_lower.ends_with(".pkg");
            if !is_package {
                return Err("The update file is not a macOS installer (.dmg or .pkg).".into());
            }
            std::process::Command::new("open")
                .arg(&canonical)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .map_err(|e| format!("Could not open the macOS installer: {e}"))?;
            self.logger.info(
                "updater",
                &format!("Opened macOS update package {}", canonical.display()),
            );
            return Ok(json!({
                "ok": true,
                "restarting": false,
                "message": "Opened the macOS installer. Drag atlasgit into Applications (or complete the package installer), then reopen atlasgit.",
                "installer": installer_str
            }));
        }

        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let is_pkg = name_lower.ends_with(".appimage")
                || name_lower.ends_with(".deb")
                || name_lower.ends_with(".rpm");
            if !is_pkg {
                return Err(
                    "The update file is not a Linux package (.AppImage, .deb or .rpm).".into(),
                );
            }
            if name_lower.ends_with(".appimage") {
                use std::os::unix::fs::PermissionsExt;
                let mut perms = meta.permissions();
                perms.set_mode(perms.mode() | 0o755);
                let _ = std::fs::set_permissions(&canonical, perms);
                std::process::Command::new(&canonical)
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .spawn()
                    .map_err(|e| format!("Could not start the updated AppImage: {e}"))?;
                self.logger.info(
                    "updater",
                    &format!("Started updated AppImage {}", canonical.display()),
                );
                return Ok(json!({
                    "ok": true,
                    "restarting": false,
                    "message": "Started the new atlasgit AppImage. Replace your old AppImage with the downloaded one if you want to keep it.",
                    "installer": installer_str
                }));
            }
            std::process::Command::new("xdg-open")
                .arg(&canonical)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .map_err(|e| {
                    format!("Could not open the Linux package with your system installer: {e}")
                })?;
            self.logger.info(
                "updater",
                &format!("Opened Linux update package {}", canonical.display()),
            );
            return Ok(json!({
                "ok": true,
                "restarting": false,
                "message": "Opened the Linux package with your system installer. Complete the installation and relaunch atlasgit.",
                "installer": installer_str
            }));
        }

        #[allow(unreachable_code)]
        Err("Automatic installer launch is not supported on this platform.".into())
    }

    pub fn invoke(&self, action: &str, args: &Value) -> Result<Value, String> {
        match action {
            "version" | "getVersion" => {
                Ok(json!({ "version": self.current_version(), "repo": self.configured_repo(None) }))
            }
            "check" => self.check_for_updates(args["repo"].as_str()),
            "download" => self.download_update(),
            "install" => self.install_update(args["path"].as_str()),
            "cancel" => Ok(self.cancel_download()),
            other => Err(format!("Unknown updater action: {other}")),
        }
    }
}
