//! Tiny line-oriented fake coding agent used by `tests/agent_sessions.rs`.
//! Runs inside the agent worktree PTY; prints READY + env info, echoes commands, and can create files or exit.
use std::io::{BufRead, Write};

fn main() {
    if std::env::var("ATLASGIT_SESSION_ID")
        .map(|v| v.is_empty())
        .unwrap_or(true)
    {
        // Invoked directly by `cargo test` as a harness-less test target (not by AgentService): do nothing.
        return;
    }
    let cwd = std::env::current_dir()
        .map(|p| p.display().to_string())
        .unwrap_or_default();
    let branch = std::env::var("ATLASGIT_BRANCH").unwrap_or_default();
    let repo = std::env::var("ATLASGIT_REPO_PATH").unwrap_or_default();
    {
        let out = std::io::stdout();
        let mut o = out.lock();
        let _ = writeln!(o, "READY");
        let _ = writeln!(o, "CWD {cwd}");
        let _ = writeln!(o, "BRANCH {branch}");
        let _ = writeln!(o, "REPO {repo}");
        let _ = o.flush();
    }
    let stdin = std::io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else {
            break;
        };
        let cmd = line.trim();
        if cmd.is_empty() {
            continue;
        }
        if cmd == "exit" {
            println!("BYE");
            let _ = std::io::stdout().flush();
            break;
        }
        if cmd == "fail" {
            eprintln!("FAILING");
            let _ = std::io::stderr().flush();
            std::process::exit(3);
        }
        if let Some(rest) = cmd.strip_prefix("write ") {
            let target = rest.trim();
            match std::fs::write(target, "written by fake agent\n") {
                Ok(_) => println!("WROTE {target}"),
                Err(e) => println!("WRITE_ERROR {e}"),
            }
        } else {
            println!("ECHO:{cmd}");
        }
        let _ = std::io::stdout().flush();
    }
}
