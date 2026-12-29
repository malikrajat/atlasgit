mod common;

use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use common::*;
use std::net::TcpListener;
use std::time::Instant;

#[test]
fn phase2_git_runner_enforces_max_buffer() {
    let dir = temp_repo("phase2-max-buffer");
    let runner = GitRunner::new("git");
    commit_file(
        &runner,
        &dir,
        "big.txt",
        &"line of text\n".repeat(256),
        "big file",
    );
    let opts = RunOptions {
        max_buffer: Some(128),
        ..Default::default()
    };
    let err = match runner.run(dir.to_str().unwrap(), &["show", "HEAD:big.txt"], &opts) {
        Ok(_) => panic!("expected max_buffer error"),
        Err(err) => err,
    };
    assert_eq!(
        err.code.as_deref(),
        Some("GIT_OUTPUT_LIMIT"),
        "unexpected error: {err}"
    );
    assert!(
        err.message.contains("128-byte limit"),
        "unexpected message: {}",
        err.message
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn phase2_git_runner_timeout_kills_hung_network_helper() {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind hanging server");
    let addr = listener.local_addr().unwrap();
    std::thread::spawn(move || {
        if let Ok((stream, _)) = listener.accept() {
            // Accept and intentionally never respond so git waits on the HTTP request.
            std::thread::sleep(std::time::Duration::from_secs(3));
            drop(stream);
        }
    });
    let runner = GitRunner::new("git");
    let url = format!("http://{addr}/repo.git");
    let opts = RunOptions {
        timeout_ms: Some(350),
        ..Default::default()
    };
    let started = Instant::now();
    let err = match runner.run(".", &["ls-remote", &url], &opts) {
        Ok(_) => panic!("expected timeout error"),
        Err(err) => err,
    };
    let elapsed = started.elapsed();
    assert_eq!(
        err.code.as_deref(),
        Some("GIT_TIMEOUT"),
        "unexpected error: {err}"
    );
    assert!(
        err.message.contains("timed out"),
        "unexpected message: {}",
        err.message
    );
    assert!(elapsed.as_secs() < 5, "timeout took too long: {elapsed:?}");
}

#[cfg(unix)]
#[test]
fn phase2_unix_store_and_backup_permissions_are_private() {
    use atlasgit_lib::store::{Store, PRE_UPGRADE_BACKUP_FILE};
    use std::os::unix::fs::PermissionsExt;
    let root = std::env::temp_dir().join(format!(
        "atlasgit-phase2-perms-{}",
        atlasgit_lib::defaults::new_id("")
    ));
    std::fs::create_dir_all(&root).unwrap();
    let db = root.join("atlasgit.db");
    let path = db.to_string_lossy().to_string();
    {
        let store = Store::open(&path).unwrap();
        store.set_meta("appVersion", "0.0.1").unwrap();
    }
    // Re-open from an older app version: pre-upgrade backup must be created and user-only.
    let store = Store::open(&path).unwrap();
    drop(store);
    let backup = root.join(PRE_UPGRADE_BACKUP_FILE);
    assert!(backup.exists(), "pre-upgrade backup missing");
    for file in [&db, &backup] {
        let mode = std::fs::metadata(file).unwrap().permissions().mode() & 0o777;
        assert_eq!(
            mode,
            0o600,
            "expected 0600 for {} but was {:o}",
            file.display(),
            mode
        );
    }
    let dir_mode = std::fs::metadata(&root).unwrap().permissions().mode() & 0o777;
    assert_eq!(
        dir_mode, 0o700,
        "expected data directory mode 0700, got {:o}",
        dir_mode
    );
    let _ = std::fs::remove_dir_all(&root);
}
