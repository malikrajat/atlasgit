//! Safe OS integration helpers.
//!
//! URLs and paths are handed to the operating system through structured APIs
//! (`ShellExecuteW` on Windows, `open`/`xdg-open` elsewhere) instead of a
//! `cmd.exe /c start` command line. This prevents shell metacharacters in a
//! URL/path from being interpreted by `cmd.exe`.

/// Reject characters that could be abused in a URI/shell context and require a
/// scheme we are willing to hand to the OS.
pub fn validate_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 {
        return Err("URL is empty or too long.".into());
    }
    if trimmed.chars().any(|c| {
        c.is_control() || c.is_whitespace() || matches!(c, '"' | '\'' | '`' | '<' | '>' | '|' | '^')
    }) {
        return Err("URL contains characters that are not allowed.".into());
    }
    let lower = trimmed.to_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
    {
        Ok(())
    } else {
        Err("Only http(s) and mailto URLs can be opened externally.".into())
    }
}

/// Open an http(s)/mailto URL in the user's default browser/mail client.
pub fn open_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    validate_external_url(trimmed)?;
    open_target(trimmed)
}

/// Reveal a local file/folder with the OS default handler.
pub fn open_path(path: &str) -> Result<(), String> {
    if path.trim().is_empty() {
        return Err("No path was provided.".into());
    }
    if path.chars().any(|c| c.is_control() || c == '\0') {
        return Err("Path contains characters that are not allowed.".into());
    }
    open_target(path)
}

/// Open an arbitrary local path (folder/file) in the default application.
#[cfg(windows)]
fn open_target(target: &str) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let wide = |s: &str| -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() };
    let op = wide("open");
    let file = wide(target);
    // ShellExecuteW returns a value > 32 on success; it does not use cmd.exe,
    // so `&`, `|`, `%VAR%`, quotes, etc. in the target are not interpreted.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            op.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    if (result as isize) > 32 {
        Ok(())
    } else {
        Err(format!(
            "Could not open \"{target}\" with the system handler."
        ))
    }
}

#[cfg(target_os = "macos")]
fn open_target(target: &str) -> Result<(), String> {
    std::process::Command::new("open")
        .arg(target)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open target: {e}"))
}

#[cfg(all(unix, not(target_os = "macos")))]
fn open_target(target: &str) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .arg(target)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open target: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_external_urls_strictly() {
        assert!(validate_external_url("https://github.com/malikrajat/atlasgit").is_ok());
        assert!(validate_external_url("mailto:dev@example.com?subject=Hi").is_ok());
        assert!(validate_external_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("https://example.com/\"calc.exe").is_err());
        assert!(validate_external_url("https://example.com/a|calc").is_err());
        assert!(validate_external_url("https://example.com/a?x=1&y=2").is_ok());
        assert!(validate_external_url("https://example.com/a b").is_err());
        assert!(validate_external_url("https://example.com/\ncalc").is_err());
    }
}
