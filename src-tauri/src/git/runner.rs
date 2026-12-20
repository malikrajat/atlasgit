use std::fmt;
use std::io::Write;
use std::process::{Command, Stdio};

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
        GitError { message: message.into(), stdout: String::new(), stderr: String::new(), exit_code: None, code: None }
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
        RunOptions { env: vec![(key.to_string(), value.to_string())], ..Default::default() }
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

#[derive(Clone)]
pub struct GitRunner {
    pub executable: String,
    pub extra_env: Vec<(String, String)>,
}

impl GitRunner {
    pub fn new(executable: impl Into<String>) -> Self {
        let exe = executable.into();
        GitRunner {
            executable: if exe.trim().is_empty() { "git".to_string() } else { exe },
            extra_env: Vec::new(),
        }
    }

    pub fn with_envs(mut self, envs: Vec<(String, String)>) -> Self {
        self.extra_env.extend(envs);
        self
    }

    pub fn run(&self, cwd: &str, args: &[&str], opts: &RunOptions) -> Result<RunResult, GitError> {
        let mut cmd = Command::new(&self.executable);
        cmd.arg("--no-pager");
        cmd.args(args);
        if !cwd.is_empty() {
            cmd.current_dir(cwd);
        }
        cmd.stdin(if opts.input.is_some() { Stdio::piped() } else { Stdio::null() });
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
                code: Some(if not_found { "GIT_NOT_FOUND" } else { "GIT_SPAWN_FAILED" }.to_string()),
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
        let out_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut r) = out_pipe {
                let _ = std::io::Read::read_to_end(&mut r, &mut buf);
            }
            buf
        });
        let err_reader = std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(mut r) = err_pipe {
                let _ = std::io::Read::read_to_end(&mut r, &mut buf);
            }
            buf
        });
        let deadline = opts.timeout_ms.map(|ms| std::time::Instant::now() + std::time::Duration::from_millis(ms));
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if let Some(deadline) = deadline {
                        if std::time::Instant::now() >= deadline {
                            let _ = child.kill();
                            let _ = child.wait();
                            let stdout = String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).to_string();
                            let stderr = String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).to_string();
                            return Err(GitError {
                                message: format!("Git timed out after {} ms and was stopped", opts.timeout_ms.unwrap_or(0)),
                                stdout,
                                stderr,
                                exit_code: None,
                                code: Some("GIT_TIMEOUT".to_string()),
                            });
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(10));
                }
                Err(e) => {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = out_reader.join();
                    let _ = err_reader.join();
                    return Err(GitError::new(format!("Failed waiting for Git: {e}")));
                }
            }
        };
        let stdout = String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).to_string();
        let stderr = String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).to_string();
        let exit_code = status.code().unwrap_or(-1);
        let allowed = if opts.allow_exit_codes.is_empty() { vec![0] } else { opts.allow_exit_codes.clone() };
        if !allowed.contains(&exit_code) {
            let detail = if !stderr.trim().is_empty() { stderr.trim() } else { stdout.trim() };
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
        Ok(RunResult { stdout, stderr, exit_code })
    }

    /// Run git and return stdout, trimming a single trailing newline by default.
    pub fn text(&self, cwd: &str, args: &[&str], opts: &RunOptions) -> Result<String, GitError> {
        let res = self.run(cwd, args, opts)?;
        Ok(res.stdout.trim_end_matches(['\r', '\n']).to_string())
    }
}
