//! Native OS notifications (Windows toast with balloon fallback) with optional sound.

use std::process::{Command, Stdio};

fn clean(input: &str, max_chars: usize) -> String {
    input
        .chars()
        .filter(|c| *c != '\0' && *c != '\u{0007}' && *c != '\u{001b}')
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_string()
}

pub fn send_system_notification(title: &str, body: &str, sound: bool) -> Result<(), String> {
    let title = clean(title, 120);
    let body = clean(body, 500);
    if title.is_empty() && body.is_empty() {
        return Ok(());
    }
    let title = if title.is_empty() {
        "atlasgit".to_string()
    } else {
        title
    };
    #[cfg(windows)]
    {
        use base64::Engine;
        use std::os::windows::process::CommandExt;
        // PowerShell shows a native Windows toast through WinRT, falling back to a NotifyIcon
        // balloon if toast registration is unavailable. Text is passed via environment variables
        // (never interpolated into the script) so arbitrary notification text is safe.
        let script = r#"
$ErrorActionPreference = 'Stop'
$title = $env:ATLAS_NOTIFY_TITLE
$body = $env:ATLAS_NOTIFY_BODY
$sound = $env:ATLAS_NOTIFY_SOUND -eq '1'
try {
  [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
  [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
  $template = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
  $texts = $template.GetElementsByTagName('text')
  $texts.Item(0).AppendChild($template.CreateTextNode($title)) | Out-Null
  $texts.Item(1).AppendChild($template.CreateTextNode($body)) | Out-Null
  if (-not $sound) {
    $toastEl = $template.GetElementsByTagName('toast').Item(0)
    $toastEl.SetAttribute('silent', 'true')
  }
  $toast = [Windows.UI.Notifications.ToastNotification]::new($template)
  [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('atlasgit').Show($toast)
} catch {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  $n = New-Object System.Windows.Forms.NotifyIcon
  $n.Icon = [System.Drawing.SystemIcons]::Information
  $n.Visible = $true
  $n.ShowBalloonTip(5000, $title, $body, [System.Windows.Forms.ToolTipIcon]::Information)
  Start-Sleep -Seconds 6
  $n.Dispose()
}
"#;
        let encoded: Vec<u8> = script
            .encode_utf16()
            .flat_map(|u| u.to_le_bytes())
            .collect();
        let b64 = base64::engine::general_purpose::STANDARD.encode(encoded);
        let mut cmd = Command::new("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-NonInteractive",
            "-WindowStyle",
            "Hidden",
            "-EncodedCommand",
            &b64,
        ])
        .env("ATLAS_NOTIFY_TITLE", &title)
        .env("ATLAS_NOTIFY_BODY", &body)
        .env("ATLAS_NOTIFY_SOUND", if sound { "1" } else { "0" })
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(0x08000000); // CREATE_NO_WINDOW
        cmd.spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not start system notification: {e}"))
    }
    #[cfg(target_os = "macos")]
    {
        let esc = |v: &str| v.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "display notification \"{}\" with title \"{}\"",
            esc(&body),
            esc(&title)
        );
        Command::new("osascript")
            .args(["-e", &script])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("Could not start macOS notification: {e}"))
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = sound;
        Command::new("notify-send")
            .args(["-a", "atlasgit", "-t", "6000", &title, &body])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map(|_| ())
            .map_err(|e| {
                format!("Could not start Linux notification (install notify-send / libnotify): {e}")
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_text_is_sanitized() {
        assert_eq!(clean("  hello\u{0007}\u{001b}world\0  ", 100), "helloworld");
        assert_eq!(clean("abcdef", 3), "abc");
        assert_eq!(clean("   ", 10), "");
    }
}
