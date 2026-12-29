//! Shared helpers for Rust integration tests: a tiny std-only HTTP mock server and Git repo fixtures.
#![allow(dead_code)]

use atlasgit_lib::defaults::new_id;
use atlasgit_lib::git::runner::{GitRunner, RunOptions};
use serde_json::Value;
use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

#[derive(Clone, Debug)]
pub struct Req {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl Req {
    pub fn json(&self) -> Value {
        serde_json::from_str(&self.body).unwrap_or(Value::Null)
    }

    pub fn header(&self, name: &str) -> String {
        let lower = name.to_lowercase();
        self.headers
            .iter()
            .find(|(k, _)| *k == lower)
            .map(|(_, v)| v.clone())
            .unwrap_or_default()
    }

    pub fn body_text(&self) -> String {
        self.json()["messages"]
            .as_array()
            .map(|a| {
                a.iter()
                    .map(|m| m["content"].as_str().unwrap_or(""))
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_else(|| self.body.clone())
    }
}

fn find_subslice(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn decode_chunked(initial: &[u8], stream: &mut TcpStream) -> Vec<u8> {
    let mut data = initial.to_vec();
    let mut out = Vec::new();
    let mut pos = 0usize;
    let mut tmp = [0u8; 4096];
    loop {
        let line_end = loop {
            if let Some(p) = find_subslice(&data[pos..], b"\r\n") {
                break pos + p;
            }
            match stream.read(&mut tmp) {
                Ok(0) => return out,
                Ok(n) => data.extend_from_slice(&tmp[..n]),
                Err(_) => return out,
            }
        };
        let size_line = String::from_utf8_lossy(&data[pos..line_end]).to_string();
        let size =
            usize::from_str_radix(size_line.trim().split(';').next().unwrap_or("0").trim(), 16)
                .unwrap_or(0);
        pos = line_end + 2;
        if size == 0 {
            break;
        }
        while data.len() < pos + size + 2 {
            match stream.read(&mut tmp) {
                Ok(0) => return out,
                Ok(n) => data.extend_from_slice(&tmp[..n]),
                Err(_) => return out,
            }
        }
        out.extend_from_slice(&data[pos..pos + size]);
        pos += size + 2;
    }
    out
}

fn read_request(stream: &mut TcpStream) -> Option<Req> {
    let mut buf: Vec<u8> = Vec::new();
    let mut tmp = [0u8; 4096];
    let header_end;
    loop {
        if let Some(pos) = find_subslice(&buf, b"\r\n\r\n") {
            header_end = pos;
            break;
        }
        match stream.read(&mut tmp) {
            Ok(0) => return None,
            Ok(n) => buf.extend_from_slice(&tmp[..n]),
            Err(_) => return None,
        }
        if buf.len() > 4 * 1024 * 1024 {
            return None;
        }
    }
    let head = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let mut lines = head.split("\r\n");
    let first = lines.next().unwrap_or("");
    let mut first_parts = first.split_whitespace();
    let method = first_parts.next().unwrap_or("").to_string();
    let path = first_parts.next().unwrap_or("").to_string();
    let mut headers = Vec::new();
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            headers.push((k.trim().to_lowercase(), v.trim().to_string()));
        }
    }
    let mut content_length = 0usize;
    let mut chunked = false;
    for (k, v) in &headers {
        if k == "content-length" {
            content_length = v.parse().unwrap_or(0);
        }
        if k == "transfer-encoding" && v.to_lowercase().contains("chunked") {
            chunked = true;
        }
    }
    let mut body_bytes: Vec<u8> = buf[header_end + 4..].to_vec();
    if chunked {
        body_bytes = decode_chunked(&body_bytes, stream);
    } else {
        while body_bytes.len() < content_length {
            match stream.read(&mut tmp) {
                Ok(0) => break,
                Ok(n) => body_bytes.extend_from_slice(&tmp[..n]),
                Err(_) => break,
            }
        }
        body_bytes.truncate(content_length);
    }
    Some(Req {
        method,
        path,
        headers,
        body: String::from_utf8_lossy(&body_bytes).to_string(),
    })
}

/// Minimal HTTP/1.1 mock server on 127.0.0.1 with an ephemeral port. Each accepted connection is
/// handled synchronously; responses always close the connection.
pub struct MockServer {
    pub addr: SocketAddr,
    pub requests: Arc<Mutex<Vec<Req>>>,
    stop: Arc<AtomicBool>,
    join: Option<thread::JoinHandle<()>>,
}

impl MockServer {
    pub fn start<F>(handler: F) -> Self
    where
        F: Fn(&Req) -> (u16, String) + Send + Sync + 'static,
    {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        listener
            .set_nonblocking(true)
            .expect("nonblocking listener");
        let addr = listener.local_addr().unwrap();
        let requests = Arc::new(Mutex::new(Vec::new()));
        let stop = Arc::new(AtomicBool::new(false));
        let handler = Arc::new(handler);
        let reqs = requests.clone();
        let stop2 = stop.clone();
        let join = thread::spawn(move || {
            while !stop2.load(Ordering::Relaxed) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                        let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
                        let req = read_request(&mut stream);
                        let (status, body) = match &req {
                            Some(r) => handler(r),
                            None => (400, "{}".to_string()),
                        };
                        if let Some(r) = req {
                            reqs.lock().unwrap().push(r);
                        }
                        let reason = match status {
                            200 => "OK",
                            201 => "Created",
                            204 => "No Content",
                            400 => "Bad Request",
                            401 => "Unauthorized",
                            403 => "Forbidden",
                            404 => "Not Found",
                            409 => "Conflict",
                            422 => "Unprocessable Entity",
                            500 => "Internal Server Error",
                            _ => "OK",
                        };
                        let resp = format!(
                            "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        );
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.flush();
                    }
                    Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(4))
                    }
                    Err(_) => thread::sleep(Duration::from_millis(4)),
                }
            }
        });
        MockServer {
            addr,
            requests,
            stop,
            join: Some(join),
        }
    }

    /// Full URL for a path that starts with `/`.
    pub fn url(&self, path: &str) -> String {
        format!("http://{}{}", self.addr, path)
    }

    pub fn count(&self, method: &str, path_suffix: &str) -> usize {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.method == method && r.path.ends_with(path_suffix))
            .count()
    }

    pub fn requests_matching(&self, method: &str, path_fragment: &str) -> Vec<Req> {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|r| r.method == method && r.path.contains(path_fragment))
            .cloned()
            .collect()
    }
}

impl Drop for MockServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(j) = self.join.take() {
            let _ = j.join();
        }
    }
}

pub fn ai_chat_response(content: &str) -> String {
    serde_json::json!({
        "id": "mock-chat",
        "choices": [{ "index": 0, "message": { "role": "assistant", "content": content }, "finish_reason": "stop" }],
        "usage": { "prompt_tokens": 12, "completion_tokens": 5, "total_tokens": 17 }
    }).to_string()
}

pub fn temp_repo(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "atlasgit-it-{}-{}",
        label,
        new_id("").replace(':', "-")
    ));
    fs::create_dir_all(&dir).unwrap();
    let runner = GitRunner::new("git");
    let p = dir.to_str().unwrap();
    let opts = RunOptions::default();
    runner.run(p, &["init", "-b", "main"], &opts).unwrap();
    runner
        .run(p, &["config", "user.name", "Atlas Tester"], &opts)
        .unwrap();
    runner
        .run(p, &["config", "user.email", "tester@example.test"], &opts)
        .unwrap();
    runner
        .run(p, &["config", "core.autocrlf", "false"], &opts)
        .unwrap();
    runner
        .run(p, &["config", "commit.gpgsign", "false"], &opts)
        .unwrap();
    dir
}

pub fn commit_file(
    runner: &GitRunner,
    dir: &Path,
    file: &str,
    content: &str,
    message: &str,
) -> String {
    fs::write(dir.join(file), content).unwrap();
    let p = dir.to_str().unwrap();
    let opts = RunOptions::default();
    runner.run(p, &["add", "-A"], &opts).unwrap();
    runner.run(p, &["commit", "-m", message], &opts).unwrap();
    runner
        .text(p, &["rev-parse", "HEAD"], &opts)
        .unwrap()
        .trim()
        .to_string()
}

pub fn git_text(runner: &GitRunner, dir: &Path, args: &[&str]) -> String {
    runner
        .text(dir.to_str().unwrap(), args, &RunOptions::default())
        .unwrap()
        .trim()
        .to_string()
}

/// Locate a helper test binary (declared with `harness = false` in Cargo.toml) that cargo built into
/// the same `deps` directory as the calling integration test.
pub fn find_test_helper(prefix: &str) -> PathBuf {
    let exe = std::env::current_exe().expect("current test exe");
    let dir = exe.parent().expect("deps dir");
    let mut found: Vec<PathBuf> = fs::read_dir(dir)
        .expect("read deps dir")
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            p.is_file()
                && name.starts_with(prefix)
                && (name.ends_with(".exe") || !name.contains('.'))
        })
        .collect();
    found.sort();
    found.pop().unwrap_or_else(|| {
        panic!(
            "{prefix} helper binary should be built by cargo test; declare [[test]] in Cargo.toml"
        )
    })
}

pub fn wait_until<F: FnMut() -> bool>(timeout_ms: u64, mut condition: F) -> bool {
    let start = std::time::Instant::now();
    loop {
        if condition() {
            return true;
        }
        if start.elapsed().as_millis() as u64 > timeout_ms {
            return false;
        }
        thread::sleep(Duration::from_millis(40));
    }
}
