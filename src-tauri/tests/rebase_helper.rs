//! Standalone copy of the `--atlas-rebase-helper` entry point used only by integration tests
//! (the real app binary handles the flag in src/main.rs). Built automatically by `cargo test`.
fn main() {
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--atlas-rebase-helper") {
        std::process::exit(atlasgit_lib::rebase_helper_entry(&args[pos + 1..]));
    }
}
