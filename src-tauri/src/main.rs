// Prevents an additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Git launches the executable in this mode as GIT_SEQUENCE_EDITOR/GIT_EDITOR
    // for interactive rebase planning.
    let args: Vec<String> = std::env::args().collect();
    if let Some(pos) = args.iter().position(|a| a == "--atlas-rebase-helper") {
        std::process::exit(atlasgit_lib::rebase_helper_entry(&args[pos + 1..]));
    }
    if let Some(pos) = args.iter().position(|a| a == "--atlas-askpass") {
        std::process::exit(atlasgit_lib::git_auth::askpass_entry(&args[pos + 1..]));
    }
    // Git invokes the GIT_ASKPASS program directly as `<exe> <prompt>` (no flag), passing the
    // per-command auth map through ATLAS_GIT_AUTH. Handle that before starting the GUI so HTTPS
    // push/pull/clone with a stored integration token actually receives the username/password.
    if args.len() >= 2
        && std::env::var("ATLAS_GIT_AUTH")
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    {
        std::process::exit(atlasgit_lib::git_auth::askpass_entry(&args[1..]));
    }
    atlasgit_lib::run();
}
