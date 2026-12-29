#![recursion_limit = "512"]

pub mod defaults;
pub mod diffparse;
pub mod dispatch;
pub mod fsperm;
pub mod git;
pub mod git_auth;
pub mod reposcan;
pub mod services;
pub mod state;
pub mod store;
pub mod sysopen;

use serde_json::Value;
use state::AppState;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::WebviewWindow;
use tauri::{LogicalSize, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WindowEvent};

static FITTING_WINDOW: AtomicBool = AtomicBool::new(false);

pub use git::rebase::rebase_helper as _rebase_helper_impl;

pub fn rebase_helper_entry(args: &[String]) -> i32 {
    git::rebase::rebase_helper(args)
}

#[tauri::command]
async fn atlas_call(
    state: tauri::State<'_, Arc<AppState>>,
    payload: Value,
) -> Result<Value, String> {
    let st = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| dispatch::handle_call(&st, payload)));
        match outcome {
            Ok(result) => result,
            Err(panic) => {
                let detail = if let Some(s) = panic.downcast_ref::<&str>() {
                    (*s).to_string()
                } else if let Some(s) = panic.downcast_ref::<String>() {
                    s.clone()
                } else {
                    "unexpected internal failure".to_string()
                };
                Err(format!(
                    "atlasgit backend hit an internal error ({detail}). The action was stopped instead of crashing the app. Refresh the repository and try again."
                ))
            }
        }
    })
    .await
    .map_err(|e| format!("Backend task failed: {e}"))?
}

fn extract_launch_path() -> Option<String> {
    if let Ok(p) = std::env::var("ATLAS_OPEN_PATH") {
        if Path::new(&p).exists() {
            return Some(p);
        }
    }
    for arg in std::env::args().skip(1) {
        if arg.starts_with('-') || arg == "." {
            continue;
        }
        let p = PathBuf::from(&arg);
        if p.exists() && p.is_dir() {
            let lower = arg.to_lowercase();
            if !lower.ends_with(".exe") {
                return Some(p.to_string_lossy().to_string());
            }
        }
    }
    None
}

struct FittedBounds {
    inner_size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    min_size: LogicalSize<f64>,
    resized: bool,
    moved: bool,
}

/// Pure geometry helper: shrink `inner_size` (when needed) and compute a position that
/// keeps the whole window inside the monitor work area (excluding the taskbar/dock).
fn compute_fitted_bounds(
    inner_size: PhysicalSize<u32>,
    frame_size: PhysicalSize<u32>,
    work_pos: PhysicalPosition<i32>,
    work_size: PhysicalSize<u32>,
    scale_factor: f64,
    current_pos: PhysicalPosition<i32>,
    center: bool,
) -> FittedBounds {
    let scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    // Small breathing room (in logical pixels) so decorations stay clear of taskbar edges.
    let margin = ((8.0 * scale).round() as u32)
        .min(work_size.width / 10)
        .min(work_size.height / 10);
    let avail_w = work_size
        .width
        .saturating_sub(margin.saturating_mul(2))
        .max(1);
    let avail_h = work_size
        .height
        .saturating_sub(margin.saturating_mul(2))
        .max(1);
    let max_inner_w = avail_w.saturating_sub(frame_size.width).max(1);
    let max_inner_h = avail_h.saturating_sub(frame_size.height).max(1);
    let new_inner_w = inner_size.width.min(max_inner_w).max(1);
    let new_inner_h = inner_size.height.min(max_inner_h).max(1);
    let resized = new_inner_w != inner_size.width || new_inner_h != inner_size.height;

    let outer_w = new_inner_w.saturating_add(frame_size.width);
    let outer_h = new_inner_h.saturating_add(frame_size.height);
    let max_x = work_pos.x + work_size.width.saturating_sub(outer_w) as i32;
    let max_y = work_pos.y + work_size.height.saturating_sub(outer_h) as i32;
    let (target_x, target_y) = if center {
        (
            work_pos.x + work_size.width.saturating_sub(outer_w) as i32 / 2,
            work_pos.y + work_size.height.saturating_sub(outer_h) as i32 / 2,
        )
    } else {
        (
            current_pos.x.clamp(work_pos.x, max_x.max(work_pos.x)),
            current_pos.y.clamp(work_pos.y, max_y.max(work_pos.y)),
        )
    };
    let moved = target_x != current_pos.x || target_y != current_pos.y;

    // Never let the configured minimum size exceed what this monitor can display.
    let min_size = LogicalSize::new(
        960.0_f64.min(max_inner_w as f64 / scale),
        600.0_f64.min(max_inner_h as f64 / scale),
    );

    FittedBounds {
        inner_size: PhysicalSize::new(new_inner_w, new_inner_h),
        position: PhysicalPosition::new(target_x, target_y),
        min_size,
        resized,
        moved,
    }
}

fn monitor_for_window(window: &WebviewWindow) -> Option<tauri::Monitor> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
        .or_else(|| {
            window
                .available_monitors()
                .ok()
                .and_then(|mut list| list.drain(..).next())
        })
}

/// Returns true when Windows reports the window as maximized or minimized. Tao updates its cached
/// `WindowFlags::MAXIMIZED` only while handling WM_SIZE, which arrives *after* the Moved event
/// emitted during a native maximize. Checking the OS state directly avoids mistaking a window that
/// is midway through maximizing for a normal off-screen window and restoring it.
#[cfg(windows)]
fn native_window_is_zoomed_or_iconic(window: &WebviewWindow) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsIconic, IsZoomed};
    match window.hwnd() {
        Ok(hwnd) => {
            let raw = hwnd.0;
            unsafe { IsZoomed(raw) != 0 || IsIconic(raw) != 0 }
        }
        Err(_) => false,
    }
}

#[cfg(not(windows))]
fn native_window_is_zoomed_or_iconic(_window: &WebviewWindow) -> bool {
    false
}

/// Resize/reposition the main window so it always fits inside the work area of whichever
/// monitor it is on. Returns true when the window was resized or moved.
fn fit_window_to_monitor(window: &WebviewWindow, center: bool, update_min_size: bool) -> bool {
    if window.is_maximized().unwrap_or(false)
        || window.is_fullscreen().unwrap_or(false)
        || window.is_minimized().unwrap_or(false)
        || native_window_is_zoomed_or_iconic(window)
    {
        return false;
    }
    let Some(monitor) = monitor_for_window(window) else {
        return false;
    };
    let work = monitor.work_area();
    let (work_pos, work_size) = if work.size.width > 0 && work.size.height > 0 {
        (work.position, work.size)
    } else {
        (*monitor.position(), *monitor.size())
    };
    if work_size.width == 0 || work_size.height == 0 {
        return false;
    }
    let inner = window
        .inner_size()
        .unwrap_or_else(|_| PhysicalSize::new(1280, 800));
    let outer = window.outer_size().unwrap_or(inner);
    let frame = PhysicalSize::new(
        outer.width.saturating_sub(inner.width),
        outer.height.saturating_sub(inner.height),
    );
    let current_pos = window.outer_position().unwrap_or(work_pos);
    let fitted = compute_fitted_bounds(
        inner,
        frame,
        work_pos,
        work_size,
        monitor.scale_factor(),
        current_pos,
        center,
    );
    if update_min_size {
        let _ = window.set_min_size(Some(fitted.min_size));
    }
    if fitted.resized {
        let _ = window.set_size(fitted.inner_size);
    }
    if fitted.moved || fitted.resized {
        let _ = window.set_position(fitted.position);
    }
    fitted.resized || fitted.moved
}

fn is_allowed_internal_navigation(url: &tauri::Url, dev_mode: bool) -> bool {
    match url.scheme() {
        // Production app origin embedded by Tauri (custom scheme on Linux/macOS, HTTP(S)
        // localhost on Windows WebView2).
        "tauri" => url.host_str() == Some("localhost"),
        "http" | "https" => {
            if url.host_str() == Some("tauri.localhost") {
                return true;
            }
            // Vite dev server/HMR is allowed only in debug builds (tauri dev).
            if dev_mode {
                let host = url.host_str().unwrap_or("");
                if (host == "localhost" || host == "127.0.0.1") && url.port() == Some(5173) {
                    return true;
                }
            }
            false
        }
        "about" => url.path() == "blank",
        _ => false,
    }
}

fn install_window_fit(window: &WebviewWindow) {
    fit_window_to_monitor(window, true, true);
    let _ = window.show();
    let event_window = window.clone();
    window.on_window_event(move |event| {
        let (center, update_min) = match event {
            WindowEvent::Moved(_) => (false, false),
            WindowEvent::ScaleFactorChanged { .. } => (false, true),
            _ => return,
        };
        if FITTING_WINDOW.swap(true, Ordering::SeqCst) {
            return;
        }
        fit_window_to_monitor(&event_window, center, update_min);
        FITTING_WINDOW.store(false, Ordering::SeqCst);
    });
}

pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle().clone();
            // Create the main window manually so navigation can be restricted to the embedded
            // app origin and the local Vite dev server. All external links go through the
            // validated OS-browser bridge instead of replacing the app UI.
            let _main_window =
                tauri::WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("AtlasGit")
                    .inner_size(1480.0, 940.0)
                    .min_inner_size(960.0, 600.0)
                    .resizable(true)
                    .center()
                    .visible(false)
                    .background_color(tauri::window::Color(15, 22, 38, 255))
                    .on_navigation(|url| {
                        is_allowed_internal_navigation(url, cfg!(debug_assertions))
                    })
                    .build()?;
            let data_dir = match std::env::var("ATLAS_DATA_DIR") {
                Ok(v) if !v.trim().is_empty() => v,
                _ => app
                    .path()
                    .app_data_dir()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_else(|_| "atlasgit-data".to_string()),
            };
            let logs_dir = Path::new(&data_dir)
                .join("logs")
                .to_string_lossy()
                .to_string();
            std::fs::create_dir_all(&data_dir)?;
            std::fs::create_dir_all(&logs_dir)?;
            std::fs::create_dir_all(Path::new(&data_dir).join("locales"))?;
            fsperm::harden_private_dir(Path::new(&data_dir));
            fsperm::harden_private_dir(Path::new(&logs_dir));
            fsperm::harden_private_dir(&Path::new(&data_dir).join("locales"));
            let db_path = Path::new(&data_dir)
                .join("atlasgit.db")
                .to_string_lossy()
                .to_string();
            let store = Arc::new(Mutex::new(
                store::Store::open(&db_path)
                    .map_err(|e| -> Box<dyn std::error::Error> { e.into() })?,
            ));

            let logger = Arc::new(services::logger::Logger::new(&logs_dir, handle.clone()));
            {
                let st = store.lock().unwrap();
                let pid = st.get_active_profile_id().unwrap_or_default();
                if let Ok(prefs) = st.get_preferences(&pid) {
                    logger.set_extended(prefs["extendedLogging"].as_bool().unwrap_or(false));
                }
            }

            // Hydrate the first profile's Git identity from the user's existing global Git config.
            {
                let runner = git::runner::GitRunner::new("git");
                let opts = git::runner::RunOptions::default();
                let name = runner
                    .text(".", &["config", "--global", "--get", "user.name"], &opts)
                    .map(|s| s.trim().to_string())
                    .unwrap_or_default();
                let email = runner
                    .text(".", &["config", "--global", "--get", "user.email"], &opts)
                    .map(|s| s.trim().to_string())
                    .unwrap_or_default();
                let st = store.lock().unwrap();
                if let Ok(pid) = st.get_active_profile_id() {
                    if let Ok(Some(mut profile)) = st.get_profile(&pid) {
                        let missing_name = profile["authorName"]
                            .as_str()
                            .map(|s| s.is_empty())
                            .unwrap_or(true);
                        let missing_email = profile["authorEmail"]
                            .as_str()
                            .map(|s| s.is_empty())
                            .unwrap_or(true);
                        let mut changed = false;
                        if missing_name && !name.is_empty() {
                            profile["authorName"] = serde_json::json!(name);
                            changed = true;
                        }
                        if missing_email && !email.is_empty() {
                            profile["authorEmail"] = serde_json::json!(email);
                            changed = true;
                        }
                        if changed {
                            let _ = st.update_profile(&profile);
                        }
                    }
                }
            }

            let vault = services::vault::Vault::new(store.clone());
            let providers = Arc::new(services::providers::ProviderService::new(
                store.clone(),
                logger.clone(),
            ));
            let git_engine = Arc::new(
                git::engine::GitEngine::new(store.clone(), handle.clone())
                    .with_providers(providers.clone()),
            );
            let team = Arc::new(services::team::TeamService::new(
                store.clone(),
                logger.clone(),
            ));
            let ai = Arc::new(services::ai::AiService::new(
                store.clone(),
                git_engine.clone(),
                logger.clone(),
                team.clone(),
            ));
            let worktrees_root = Path::new(&data_dir)
                .join("worktrees")
                .to_string_lossy()
                .to_string();
            let agents = Arc::new(services::agents::AgentService::new(
                store.clone(),
                git_engine.clone(),
                worktrees_root,
                logger.clone(),
            ));

            // Keep connected OAuth tokens fresh in the background (at startup and periodically)
            // so API calls and Git push/pull keep working without manual re-authentication.
            {
                let providers_bg = providers.clone();
                std::thread::spawn(move || {
                    let initial = providers_bg.refresh_due_tokens();
                    if initial["renewed"].as_i64().unwrap_or(0) > 0
                        || initial["failed"].as_i64().unwrap_or(0) > 0
                    {
                        // refresh_due_tokens already logs individual results; nothing else to emit at startup.
                    }
                    loop {
                        std::thread::sleep(std::time::Duration::from_secs(600));
                        let _ = providers_bg.refresh_due_tokens();
                    }
                });
            }
            let updater = Arc::new(services::updater::UpdaterService::new(
                store.clone(),
                logger.clone(),
                handle.clone(),
                data_dir.clone(),
            ));
            let gc = Arc::new(services::gc::GcService::new(
                store.clone(),
                logger.clone(),
                git_engine.clone(),
                agents.clone(),
                data_dir.clone(),
            ));
            gc.spawn_background();
            let launch_path = extract_launch_path();
            let state = AppState {
                store,
                git: git_engine,
                logger,
                ai,
                providers,
                agents,
                team,
                updater,
                gc,
                vault,
                data_dir,
                logs_dir,
                launch_path: Mutex::new(launch_path),
                app: handle,
            };
            app.manage(Arc::new(state));
            if let Some(window) = app.get_webview_window("main") {
                install_window_fit(&window);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![atlas_call])
        .build(tauri::generate_context!())
        .expect("error while building atlasgit");

    // Release every PTY/shell/agent child process when the app exits so closing
    // atlasgit never leaves orphaned terminal processes consuming memory/CPU.
    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                state.agents.dispose();
            }
        }
    });
}

#[cfg(test)]
mod navigation_policy_tests {
    use super::is_allowed_internal_navigation;

    fn allowed_for(url: &str, dev: bool) -> bool {
        is_allowed_internal_navigation(&tauri::Url::parse(url).unwrap(), dev)
    }

    #[test]
    fn allows_only_embedded_app_origin_and_dev_server() {
        assert!(allowed_for("tauri://localhost/index.html", false));
        assert!(allowed_for("http://tauri.localhost/index.html", false));
        assert!(allowed_for("http://tauri.localhost/assets/app.js", false));
        assert!(allowed_for("about:blank", false));
        assert!(allowed_for("http://localhost:5173/", true));
        assert!(allowed_for("http://127.0.0.1:5173/", true));
        assert!(
            !allowed_for("http://localhost:5173/", false),
            "dev server must not be allowed in production"
        );
    }

    #[test]
    fn blocks_external_and_custom_scheme_navigation() {
        for url in [
            "https://github.com/acme/app",
            "https://evil.example/phish",
            "http://tauri.localhost.evil.example/",
            "file:///C:/Windows/System32/calc.exe",
            "javascript:alert(1)",
            "data:text/html,<h1>hi</h1>",
            "ms-msdt:/id",
            "tauri://evil/app",
            "http://localhost:8080/",
        ] {
            assert!(!allowed_for(url, true), "expected blocked in dev: {url}");
            assert!(!allowed_for(url, false), "expected blocked in prod: {url}");
        }
    }
}

#[cfg(test)]
mod window_fit_tests {
    use super::*;

    #[test]
    fn shrinks_and_centers_a_window_larger_than_the_work_area() {
        // 1920x1080 display at 125% scaling with a 60px taskbar (physical work area 1920x1020).
        let fitted = compute_fitted_bounds(
            PhysicalSize::new(1850, 1175),
            PhysicalSize::new(0, 40),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1020),
            1.25,
            PhysicalPosition::new(10, 10),
            true,
        );
        assert!(fitted.resized);
        assert_eq!(fitted.inner_size, PhysicalSize::new(1850, 960));
        assert_eq!(fitted.position, PhysicalPosition::new(35, 10));
        assert!(fitted.min_size.width <= 1480.0);
        assert!(fitted.min_size.height <= 768.0);
    }

    #[test]
    fn small_screen_window_fits_with_decorations() {
        // 1366x768 display at 100% scaling, 40px taskbar.
        let fitted = compute_fitted_bounds(
            PhysicalSize::new(1480, 940),
            PhysicalSize::new(16, 40),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1366, 728),
            1.0,
            PhysicalPosition::new(0, 0),
            true,
        );
        assert_eq!(fitted.inner_size, PhysicalSize::new(1334, 672));
        assert_eq!(fitted.position, PhysicalPosition::new(8, 8));
        assert_eq!(fitted.min_size.height, 600.0);
    }

    #[test]
    fn clamps_min_size_and_position_on_tiny_or_offscreen_displays() {
        let fitted = compute_fitted_bounds(
            PhysicalSize::new(1400, 900),
            PhysicalSize::new(16, 40),
            PhysicalPosition::new(-800, 0),
            PhysicalSize::new(800, 500),
            1.0,
            PhysicalPosition::new(-2000, -500),
            false,
        );
        assert_eq!(fitted.inner_size, PhysicalSize::new(768, 444));
        assert_eq!(fitted.position, PhysicalPosition::new(-800, 0));
        assert!(fitted.min_size.width <= 768.0);
        assert!(fitted.min_size.height <= 444.0);
    }

    #[test]
    fn leaves_a_fitting_window_untouched_on_the_same_monitor() {
        let fitted = compute_fitted_bounds(
            PhysicalSize::new(1400, 850),
            PhysicalSize::new(16, 40),
            PhysicalPosition::new(0, 0),
            PhysicalSize::new(1920, 1020),
            1.0,
            PhysicalPosition::new(100, 80),
            false,
        );
        assert!(!fitted.resized);
        assert!(!fitted.moved);
        assert_eq!(fitted.position, PhysicalPosition::new(100, 80));
    }
}
