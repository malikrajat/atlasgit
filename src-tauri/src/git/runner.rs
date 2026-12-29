use std::fmt;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Arc;
use std::time::{Duration, Instant};

#[derive(Debug, Clone)]
pub struct GitError {
    pub message: String,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub code: Option<String>,
}

impl GitError {
    pub fn new(message: impl Into<String>) -> Self {
        GitError {
            message: message.into(),
            stdout: String::new(),
            stderr: String::new(),
            exit_code: None,
            code: None,
        }
    }
}

impl fmt::Display for GitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for GitError {}

#[derive(Default, Clone)]
pub struct RunOptions {
    pub input: Option<String>,
    pub env: Vec<(String, String)>,
    pub allow_exit_codes: Vec<i32>,
    pub timeout_ms: Option<u64>,
    pub max_buffer: Option<usize>,
}

impl RunOptions {
    pub fn env(key: &str, value: &str) -> Self {
        RunOptions {
            env: vec![(key.to_string(), value.to_string())],
            ..Default::default()
        }
    }
    pub fn allow(mut self, codes: &[i32]) -> Self {
        self.allow_exit_codes = codes.to_vec();
        self
    }
    pub fn input(mut self, input: impl Into<String>) -> Self {
        self.input = Some(input.into());
        self
    }
    pub fn with_env(mut self, key: &str, value: &str) -> Self {
        self.env.push((key.to_string(), value.to_string()));
        self
    }
    pub fn timeout(mut self, ms: u64) -> Self {
        self.timeout_ms = Some(ms);
        self
    }
    pub fn max_buffer(mut self, bytes: usize) -> Self {
        self.max_buffer = Some(bytes);
        self
    }
}

pub struct RunResult {
    pub stdout: String,
    pub stderr: String,
    pub exit_code: i32,
}

/// Default per-stream capture limit for Git commands that do not set `RunOptions::max_buffer`.
pub const DEFAULT_MAX_BUFFER: usize = 32 * 1024 * 1024;

struct ReaderHandle {
    rx: Receiver<Vec<u8>>,
    handle: Option<std::thread::JoinHandle<()>>,
}

impl ReaderHandle {
    fn collect(mut self, timeout: Duration) -> Option<Vec<u8>> {
        match self.rx.recv_timeout(timeout) {
            Ok(data) => {
                if let Some(handle) = self.handle.take() {
                    let _ = handle.join();
                }
                Some(data)
            }
            Err(RecvTimeoutError::Disconnected) => {
                if let Some(handle) = self.handle.take() {
                    let _ = handle.join();
                }
                Some(Vec::new())
            }
            Err(RecvTimeoutError::Timeout) => {
                // Detach rather than block the caller indefinitely on a descendant holding the pipe.
                if let Some(handle) = self.handle.take() {
                    drop(handle);
                }
                None
            }
        }
    }
}

fn spawn_pipe_reader<R: Read + Send + 'static>(
    pipe: Option<R>,
    limit: usize,
    truncated: Arc<AtomicBool>,
) -> ReaderHandle {
    let (tx, rx) = mpsc::channel();
    let handle = std::thread::spawn(move || {
        let mut out: Vec<u8> = Vec::new();
        if let Some(mut reader) = pipe {
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let remaining = limit.saturating_sub(out.len());
                        if remaining == 0 {
                            truncated.store(true, Ordering::SeqCst);
                            break;
                        }
                        let take = n.min(remaining);
                        out.extend_from_slice(&buf[..take]);
                        if take < n {
                            truncated.store(true, Ordering::SeqCst);
                            break;
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
        }
        let _ = tx.send(out);
    });
    ReaderHandle {
        rx,
        handle: Some(handle),
    }
}

#[cfg(windows)]
fn terminate_process_tree(child: &mut std::process::Child) {
    use std::os::windows::process::CommandExt;
    let pid = child.id();
    // /T also stops ssh/credential/askpass helper children holding stdout/stderr pipes.
    let _ = std::process::Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(0x08000000)
        .status();
    let _ = child.kill();
}

#[cfg(unix)]
fn terminate_process_tree(child: &mut std::process::Child) {
    let pid = child.id() as i32;
    if pid > 0 {
        // The child was spawned with process_group(0), so its pid is also the group id.
        unsafe {
            libc::kill(-pid, libc::SIGKILL);
        }
    }
    let _ = child.kill();
}

#[cfg(not(any(windows, unix)))]
fn terminate_process_tree(child: &mut std::process::Child) {
    let _ = child.kill();
}

#[derive(Clone)]
pub struct GitRunner {
    pub executable: String,
    pub extra_env: Vec<(String, String)>,
}

impl GitRunner {
    pub fn new(executable: impl Into<String>) -> Self {
        let exe = executable.into();
        GitRunner {
            executable: if exe.trim().is_empty() {
                "git".to_string()
            } else {
                exe
            },
            extra_env: Vec::new(),
        }
    }

    pub fn with_envs(mut self, envs: Vec<(String, String)>) -> Self {
        self.extra_env.extend(envs);
        self
    }

    pub fn run(&self, cwd: &str, args: &[&str], opts: &RunOptions) -> Result<RunResult, GitError> {
        let limit = opts.max_buffer.unwrap_or(DEFAULT_MAX_BUFFER).max(1);
        let mut cmd = Command::new(&self.executable);
        cmd.arg("--no-pager");
        cmd.args(args);
        if !cwd.is_empty() {
            cmd.current_dir(cwd);
        }
        cmd.stdin(if opts.input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
        cmd.stdout(Stdio::piped());
        cmd.stderr(Stdio::piped());
        cmd.env("GIT_TERMINAL_PROMPT", "0");
        cmd.env("GIT_PAGER", "cat");
        cmd.env("PAGER", "cat");
        cmd.env("LC_ALL", "C");
        cmd.env("LANG", "C");
        for (k, v) in &opts.env {
            cmd.env(k, v);
        }
        for (k, v) in &self.extra_env {
            cmd.env(k, v);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Put Git and its helper children in a dedicated process group so timeouts can stop
            // the whole tree rather than leaving ssh/credential helpers holding output pipes.
            cmd.process_group(0);
        }
        let mut child = cmd.spawn().map_err(|e| {
            let not_found = e.kind() == std::io::ErrorKind::NotFound;
            GitError {
                message: if not_found {
                    format!("Git executable not found: {}", self.executable)
                } else {
                    format!("Failed to start Git: {e}")
                },
                stdout: String::new(),
                stderr: e.to_string(),
                exit_code: None,
                code: Some(
                    if not_found {
                        "GIT_NOT_FOUND"
                    } else {
                        "GIT_SPAWN_FAILED"
                    }
                    .to_string(),
                ),
            }
        })?;
        if let Some(input) = &opts.input {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(input.as_bytes());
                // Dropping stdin signals EOF so Git does not wait for more input.
            }
        } else {
            drop(child.stdin.take());
        }
        let out_pipe = child.stdout.take();
        let err_pipe = child.stderr.take();
        let out_truncated = Arc::new(AtomicBool::new(false));
        let err_truncated = Arc::new(AtomicBool::new(false));
        let out_reader = spawn_pipe_reader(out_pipe, limit, out_truncated.clone());
        let err_reader = spawn_pipe_reader(err_pipe, limit, err_truncated.clone());

        let deadline = opts
            .timeout_ms
            .map(|ms| Instant::now() + Duration::from_millis(ms));
        let status = loop {
            if out_truncated.load(Ordering::SeqCst) || err_truncated.load(Ordering::SeqCst) {
                terminate_process_tree(&mut child);
                let _ = child.wait();
                let stdout = String::from_utf8_lossy(
                    &out_reader
                        .collect(Duration::from_secs(2))
                        .unwrap_or_default(),
                )
                .to_string();
                let stderr = String::from_utf8_lossy(
                    &err_reader
                        .collect(Duration::from_secs(2))
                        .unwrap_or_default(),
                )
                .to_string();
                return Err(GitError {
                    message: format!(
                        "Git output exceeded the configured {limit}-byte limit and was stopped"
                    ),
                    stdout,
                    stderr,
                    exit_code: None,
                    code: Some("GIT_OUTPUT_LIMIT".to_string()),
                });
            }
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if let Some(deadline) = deadline {
                        if Instant::now() >= deadline {
                            terminate_process_tree(&mut child);
                            let _ = child.wait();
                            let stdout = String::from_utf8_lossy(
                                &out_reader
                                    .collect(Duration::from_secs(2))
                                    .unwrap_or_default(),
                            )
                            .to_string();
                            let stderr = String::from_utf8_lossy(
                                &err_reader
                                    .collect(Duration::from_secs(2))
                                    .unwrap_or_default(),
                            )
                            .to_string();
                            return Err(GitError {
                                message: format!(
                                    "Git timed out after {} ms and was stopped",
                                    opts.timeout_ms.unwrap_or(0)
                                ),
                                stdout,
                                stderr,
                                exit_code: None,
                                code: Some("GIT_TIMEOUT".to_string()),
                            });
                        }
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Err(e) => {
                    terminate_process_tree(&mut child);
                    let _ = child.wait();
                    let _ = out_reader.collect(Duration::from_secs(2));
                    let _ = err_reader.collect(Duration::from_secs(2));
                    return Err(GitError::new(format!("Failed waiting for Git: {e}")));
                }
            }
        };
        let stdout_bytes = out_reader.collect(Duration::from_secs(5));
        let stderr_bytes = err_reader.collect(Duration::from_secs(5));
        let stdout = String::from_utf8_lossy(&stdout_bytes.clone().unwrap_or_default()).to_string();
        let stderr = String::from_utf8_lossy(&stderr_bytes.clone().unwrap_or_default()).to_string();
        if out_truncated.load(Ordering::SeqCst) || err_truncated.load(Ordering::SeqCst) {
            return Err(GitError {
                message: format!(
                    "Git output exceeded the configured {limit}-byte limit and was stopped"
                ),
                stdout,
                stderr,
                exit_code: status.code(),
                code: Some("GIT_OUTPUT_LIMIT".to_string()),
            });
        }
        if stdout_bytes.is_none() || stderr_bytes.is_none() {
            // A detached descendant kept the stdout/stderr pipe open after Git exited.
            terminate_process_tree(&mut child);
            return Err(GitError {
                message: "Git exited but left a background process holding its output stream; the helper was stopped".into(),
                stdout,
                stderr,
                exit_code: status.code(),
                code: Some("GIT_STREAM_STUCK".to_string()),
            });
        }
        let exit_code = status.code().unwrap_or(-1);
        let allowed = if opts.allow_exit_codes.is_empty() {
            vec![0]
        } else {
            opts.allow_exit_codes.clone()
        };
        if !allowed.contains(&exit_code) {
            let detail = if !stderr.trim().is_empty() {
                stderr.trim()
            } else {
                stdout.trim()
            };
            let message = if detail.is_empty() {
                format!("Git exited with code {exit_code}")
            } else {
                detail.to_string()
            };
            return Err(GitError {
                message,
                stdout,
                stderr,
                exit_code: Some(exit_code),
                code: None,
            });
        }
        Ok(RunResult {
            stdout,
            stderr,
            exit_code,
        })
    }

    /// Run git and return stdout, trimming a single trailing newline by default.
    pub fn text(&self, cwd: &str, args: &[&str], opts: &RunOptions) -> Result<String, GitError> {
        let res = self.run(cwd, args, opts)?;
        Ok(res.stdout.trim_end_matches(['\r', '\n']).to_string())
    }
}
