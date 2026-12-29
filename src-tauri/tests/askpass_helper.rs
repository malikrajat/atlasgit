//! Standalone copy of the GIT_ASKPASS entry point used by integration tests (the real app
//! binary handles this in src/main.rs). Built automatically by `cargo test`.
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--atlas-askpass") {
        std::process::exit(atlasgit_lib::git_auth::askpass_entry(&args[pos + 1..]));
    }
    // `cargo test` also executes harness=false test binaries directly without arguments.
    if args.len() < 2 {
        return;
    }
    std::process::exit(atlasgit_lib::git_auth::askpass_entry(&args[1..]));
}
