//! Small permission-hardening helpers for application data on Unix-like systems.
//! On Windows, per-user profile ACLs protect these paths, so the helpers are no-ops.

use std::path::Path;

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

pub fn harden_private_dir(path: &Path) {
    #[cfg(unix)]
    {
        if path.is_dir() {
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700));
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}

pub fn harden_private_file(path: &Path) {
    #[cfg(unix)]
    {
        if path.is_file() {
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
    }
    #[cfg(not(unix))]
    {
        let _ = path;
    }
}
