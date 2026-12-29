mod common;

use atlasgit_lib::services::updater::{
    check_for_release, compare_versions, download_and_verify, is_newer_version,
    parse_checksum_text, pick_installer_for, validate_download_url,
};
use common::*;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

fn temp_path(label: &str, file: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("atlasgit-updater-{label}-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(file)
}

#[test]
fn semver_comparison_handles_releases_and_prereleases() {
    assert!(is_newer_version("1.0.1", "1.0.0"));
    assert!(is_newer_version("v1.2.0", "1.1.9"));
    assert!(is_newer_version("2.0", "1.99.99"));
    assert!(!is_newer_version("1.0.0", "1.0.0"));
    assert!(!is_newer_version("1.0.0", "1.0.0+build.5"));
    assert!(!is_newer_version("0.9.9", "1.0.0"));
    assert!(is_newer_version("1.1.0-beta.1", "1.0.0"));
    assert!(is_newer_version("1.0.0", "1.0.0-beta.1"));
    assert!(is_newer_version("1.0.0-beta.2", "1.0.0-beta.1"));
    assert!(!is_newer_version("1.0.0-beta.1", "1.0.0-beta.2"));
    assert!(is_newer_version("1.0.0-beta.10", "1.0.0-beta.2"));
    assert_eq!(compare_versions("1.2.3", "v1.2.3"), 0);
}

#[test]
fn release_check_selects_windows_setup_asset_and_checksum() {
    let server = MockServer::start(|req| {
        let path = req.path.split('?').next().unwrap_or("");
        match (req.method.as_str(), path) {
            ("GET", "/repos/malikrajat/atlasgit/releases/latest") => (200, json!({
                "tag_name": "v1.2.0",
                "name": "atlasgit 1.2.0",
                "body": "## Highlights\n- Smooth updates\n- Faster graph",
                "html_url": "https://github.com/malikrajat/atlasgit/releases/tag/v1.2.0",
                "published_at": "2026-12-18T10:00:00Z",
                "prerelease": false,
                "assets": [
                    { "name": "atlasgit-Setup-1.2.0.exe.sha256", "size": 70, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit-Setup-1.2.0.exe.sha256" },
                    { "name": "atlasgit-Setup-1.2.0.exe", "size": 5298953, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit-Setup-1.2.0.exe" },
                    { "name": "atlasgit-1.2.0-portable.zip", "size": 100, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit-1.2.0-portable.zip" }
                ]
            }).to_string()),
            ("GET", "/repos/malikrajat/Empty/releases/latest") => (404, json!({ "message": "Not Found" }).to_string()),
            ("GET", "/repos/malikrajat/Limited/releases/latest") => (403, json!({ "message": "API rate limit exceeded for 127.0.0.1" }).to_string()),
            _ => (404, json!({ "message": "no route" }).to_string()),
        }
    });

    let base = server.url("");
    let info = check_for_release(&base, "malikrajat/atlasgit", "1.0.0").unwrap();
    assert_eq!(info["available"], true, "info: {info}");
    assert_eq!(info["latestVersion"], "1.2.0");
    assert_eq!(info["currentVersion"], "1.0.0");
    assert_eq!(
        info["notes"],
        "## Highlights\n- Smooth updates\n- Faster graph"
    );
    assert_eq!(
        info["htmlUrl"],
        "https://github.com/malikrajat/atlasgit/releases/tag/v1.2.0"
    );
    assert_eq!(info["asset"]["name"], "atlasgit-Setup-1.2.0.exe");
    assert_eq!(info["asset"]["size"], 5298953);
    assert!(info["asset"]["checksumUrl"]
        .as_str()
        .unwrap()
        .ends_with(".exe.sha256"));

    let same = check_for_release(&base, "malikrajat/atlasgit", "1.2.0").unwrap();
    assert_eq!(same["available"], false);

    let none = check_for_release(&base, "malikrajat/Empty", "1.0.0").unwrap();
    assert_eq!(none["available"], false);
    assert_eq!(none["noReleases"], true);

    let limited = check_for_release(&base, "malikrajat/Limited", "1.0.0").unwrap_err();
    assert!(
        limited.to_lowercase().contains("rate limit"),
        "unexpected error: {limited}"
    );

    let bad_repo = check_for_release(&base, "not a repo", "1.0.0").unwrap_err();
    assert!(bad_repo.contains("owner/repo"));

    // Version tag without patch/with v prefix is normalised.
    let no_v = check_for_release(&base, "malikrajat/atlasgit", "1.1.9").unwrap();
    assert_eq!(no_v["available"], true);
}

#[test]
fn checksum_parser_and_download_verification() {
    let payload = b"MZ this-is-a-fake-installer-payload-for-tests".to_vec();
    let mut hasher = Sha256::new();
    hasher.update(&payload);
    let hex = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>();
    assert_eq!(
        parse_checksum_text(
            &format!("{hex}  atlasgit-Setup-1.2.0.exe\n"),
            "atlasgit-Setup-1.2.0.exe"
        )
        .as_deref(),
        Some(hex.as_str())
    );
    assert!(parse_checksum_text("not a checksum", "file.exe").is_none());

    let payload_for_server = payload.clone();
    let hex_for_server = hex.clone();
    let server = MockServer::start(move |req| {
        let path = req.path.split('?').next().unwrap_or("");
        match (req.method.as_str(), path) {
            ("GET", "/download/atlasgit-Setup-1.2.0.exe") => {
                (200, String::from_utf8(payload_for_server.clone()).unwrap())
            }
            ("GET", "/download/atlasgit-Setup-1.2.0.exe.sha256") => {
                (200, format!("{hex_for_server}  atlasgit-Setup-1.2.0.exe\n"))
            }
            ("GET", "/download/not-an-exe.exe") => (200, "this is not an executable".to_string()),
            _ => (404, "not found".to_string()),
        }
    });
    let cancel = AtomicBool::new(false);
    let dest = temp_path("download", "atlasgit-Setup-1.2.0.exe");
    let mut progress_calls = 0;
    let (bytes, computed) = download_and_verify(
        &server.url("/download/atlasgit-Setup-1.2.0.exe"),
        &dest,
        payload.len() as i64,
        Some(&hex),
        &cancel,
        &mut |_, _| progress_calls += 1,
    )
    .unwrap();
    assert_eq!(bytes as usize, payload.len());
    assert_eq!(computed, hex);
    assert!(progress_calls >= 1);
    assert_eq!(std::fs::read(&dest).unwrap(), payload);

    // Wrong checksum discards the file.
    let dest_bad = temp_path("badhash", "atlasgit-Setup-1.2.0.exe");
    let err = download_and_verify(
        &server.url("/download/atlasgit-Setup-1.2.0.exe"),
        &dest_bad,
        payload.len() as i64,
        Some(&"0".repeat(64)),
        &cancel,
        &mut |_, _| {},
    )
    .unwrap_err();
    assert!(err.contains("checksum"), "unexpected error: {err}");
    assert!(!dest_bad.exists());

    // Size mismatch is rejected.
    let dest_size = temp_path("badsize", "atlasgit-Setup-1.2.0.exe");
    let err = download_and_verify(
        &server.url("/download/atlasgit-Setup-1.2.0.exe"),
        &dest_size,
        999_999,
        None,
        &cancel,
        &mut |_, _| {},
    )
    .unwrap_err();
    assert!(err.contains("size mismatch"), "unexpected error: {err}");
    assert!(!dest_size.exists());

    // Non-PE .exe payload is rejected even with matching hash.
    let dest_mz = temp_path("notmz", "not-an-exe.exe");
    let err = download_and_verify(
        &server.url("/download/not-an-exe.exe"),
        &dest_mz,
        25,
        None,
        &cancel,
        &mut |_, _| {},
    )
    .unwrap_err();
    assert!(
        err.contains("not a valid Windows executable"),
        "unexpected error: {err}"
    );
    assert!(!dest_mz.exists());

    // Cancellation removes the partial file.
    let cancelled = AtomicBool::new(true);
    let dest_cancel = temp_path("cancel", "atlasgit-Setup-1.2.0.exe");
    let err = download_and_verify(
        &server.url("/download/atlasgit-Setup-1.2.0.exe"),
        &dest_cancel,
        payload.len() as i64,
        None,
        &cancelled,
        &mut |_, _| {},
    )
    .unwrap_err();
    assert!(err.contains("cancelled"), "unexpected error: {err}");
    assert!(!dest_cancel.exists());
}

#[test]
fn platform_and_arch_asset_selection() {
    let assets = vec![
        json!({ "name": "atlasgit_1.2.0_x64-setup.exe", "size": 100, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_x64-setup.exe" }),
        json!({ "name": "atlasgit_1.2.0_x64_en-US.msi", "size": 90, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_x64_en-US.msi" }),
        json!({ "name": "atlasgit_1.2.0_universal.dmg", "size": 80, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_universal.dmg" }),
        json!({ "name": "atlasgit_1.2.0_aarch64.dmg", "size": 81, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_aarch64.dmg" }),
        json!({ "name": "atlasgit_1.2.0_x64.dmg", "size": 82, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_x64.dmg" }),
        json!({ "name": "atlasgit_1.2.0_amd64.deb", "size": 70, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_amd64.deb" }),
        json!({ "name": "atlasgit-1.2.0-1.x86_64.rpm", "size": 71, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit-1.2.0-1.x86_64.rpm" }),
        json!({ "name": "atlasgit_1.2.0_amd64.AppImage", "size": 72, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_amd64.AppImage" }),
        json!({ "name": "atlasgit_1.2.0_arm64.deb", "size": 73, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit_1.2.0_arm64.deb" }),
        json!({ "name": "SHA256SUMS.txt", "size": 10, "browser_download_url": "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/SHA256SUMS.txt" }),
    ];
    assert_eq!(
        pick_installer_for("windows", "x86_64", &assets, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_x64-setup.exe"
    );
    assert_eq!(
        pick_installer_for("macos", "aarch64", &assets, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_universal.dmg"
    );
    assert_eq!(
        pick_installer_for("macos", "x86_64", &assets, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_universal.dmg"
    );
    assert_eq!(
        pick_installer_for("linux", "x86_64", &assets, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_amd64.AppImage"
    );
    assert_eq!(
        pick_installer_for("linux", "aarch64", &assets, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_arm64.deb"
    );
    // Windows without setup exe still finds MSI.
    let only_msi: Vec<serde_json::Value> = assets
        .iter()
        .filter(|a| a["name"].as_str().unwrap().ends_with(".msi"))
        .cloned()
        .collect();
    assert_eq!(
        pick_installer_for("windows", "x86_64", &only_msi, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_x64_en-US.msi"
    );
    // Linux without AppImage falls back to DEB/RPM.
    let no_appimage: Vec<serde_json::Value> = assets
        .iter()
        .filter(|a| {
            !a["name"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .ends_with(".appimage")
        })
        .cloned()
        .collect();
    assert_eq!(
        pick_installer_for("linux", "x86_64", &no_appimage, "1.2.0").unwrap()["name"],
        "atlasgit_1.2.0_amd64.deb"
    );
}

#[test]
fn download_url_trust_policy() {
    assert!(validate_download_url(
        "https://github.com/malikrajat/atlasgit/releases/download/v1.2.0/atlasgit-Setup-1.2.0.exe"
    )
    .is_ok());
    assert!(validate_download_url(
        "https://objects.githubusercontent.com/github-production-release-asset/abc"
    )
    .is_ok());
    assert!(validate_download_url(
        "https://release-assets.githubusercontent.com/github-production-release-asset/abc"
    )
    .is_ok());
    assert!(validate_download_url("https://evil.example.com/atlasgit-Setup.exe").is_err());
    assert!(validate_download_url("http://github.com/file.exe").is_err());
    assert!(validate_download_url("").is_err());
}
