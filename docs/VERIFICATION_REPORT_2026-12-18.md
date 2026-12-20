# AtlasGit Verification, GitHub Auth, AI Additions, Smoothness & Auto-Update Report

Date: 2026-12-18
Scope: `D:\project\karaken` (AtlasGit — Rust/Tauri 2 backend + React/TypeScript renderer)

## 1. Verification run in this pass

| Check | Command | Result |
|---|---|---|
| Renderer typecheck | `npm run typecheck` | PASS (0 errors) |
| Renderer production build | `npm run build:renderer` | PASS (`dist/` rebuilt, 2344 modules) |
| Rust tests (new + affected) | `cargo test --manifest-path src-tauri/Cargo.toml --test github_oauth --test updater --test ai_features --test rust_core` | PASS — github_oauth 3/3, updater 4/4, ai_features 3/3, rust_core 6/6 |
| Prior full Rust suite | `cargo test --manifest-path src-tauri/Cargo.toml` | All test functions passed (agent_sessions 2, ai_features 2→3, conflict_rebase_flow 5, provider_adapters 3, rust_core 6; the two `harness = false` helper binaries are not test suites) |
| Paywall / subscription / trial scan | source search across `src/` and `src-tauri/src/` | No payment, subscription, trial, account-wall, plan-gate, license-activation or checkout code. Everything is enabled without payment/subscription. The only hits were Git “checkout” operations and documentation strings saying “no subscriptions”. |

### Feature status summary

- Capabilities are tracked through the test suites and the project's own documentation; nothing is marked verified without a tested workflow.
- Nothing in the app asks for payment, a subscription, a trial, or a vendor account. AI is bring-your-own-key (or local Ollama) with no bundled credits; integrations use the user's own tokens/OAuth app; the optional team server is self-hosted.

### What is NOT fully implemented / NOT yet verified (honest gaps)

1. **Live third-party API / Git remote verification** — no real GitHub/GitLab/Bitbucket/Azure DevOps/Jira/Trello accounts were used. GitHub OAuth Device Flow + refresh is now verified against a local mock GitHub server (`tests/github_oauth.rs`); live GitHub login and live HTTPS push/pull still require a real OAuth App / account. GitLab/Jira/Trello adapters still have no dedicated mock-server test (Bitbucket Cloud/DC and Azure DevOps do).
2. **GitHub OAuth needs a public OAuth App Client ID configured by the maintainer** — GitHub requires an app identity for Device Flow, but only the **public Client ID** (not a secret). Maintainers register one OAuth App (Device Flow enabled) and commit its public Client ID in `src-tauri/oauth-apps.json` (see `docs/OAUTH_SETUP.md`), so every build and every user gets one-click sign-in with nothing hardcoded per user and no client secret in the binary. Expiring device-flow tokens renew with the public Client ID only; classic non-expiring tokens need no renewal.
3. **Live end-to-end auto-update install** — check/download/verify/cancel/skip logic is tested with local mock HTTP; the actual silent NSIS installer run + restart needs one published GitHub Release (Windows `.exe`/`.msi` asset, ideally with `.sha256`/`SHA256SUMS` checksum) in `malikrajat/atlasgit` or the repo configured in Preferences ▸ General. No real release was published from this environment. A single click on **Update now (download & restart)** now downloads, verifies and starts the installer/restart automatically.
4. **Localization coverage** — the custom i18n engine (`src/renderer/i18n.ts`) ships English, German and French; menus, dialogs, notifications, Start page, About/developer card, Update dialog, Preferences navigation and key sections, main Git toolbar, graph/diff/conflict labels and commit planner are translated. Some secondary panels/long help paragraphs still fall back to English. Additional languages are fully supported as JSON files (`{ code, name, translations }`) via Preferences ▸ Language import/export or `<dataDir>/locales/<code>.json` — no code change needed.
5. **Developer contact links** — About page shows the developer card, Hire me, Send a query form (email app / contact page / copy / GitHub). The exact personal website, email, hire URL and contact URL were not supplied, so those fields default to empty and are editable in Preferences ▸ About; GitHub defaults to `https://github.com/malikrajat`.
6. **System notifications** — native Windows toast (WinRT via hidden PowerShell) with NotifyIcon balloon fallback and configurable sound/in-app chime implemented (`src-tauri/src/services/notify.rs`, `utils/sound.ts`). Automated tests cover text sanitization; live visual/audio toast behavior was not asserted by an automated UI test on this machine.
7. **Live AI provider calls** — all AI features (including the 4 new ones) are tested against local mock OpenAI-compatible servers; no real paid/free provider key was used.
5. **Vendor coding-agent CLIs** (Claude Code, Codex CLI, Copilot CLI, Gemini CLI, OpenCode) are not installed here; detection probes PATH and a custom-command agent was verified with a real ConPTY.
6. **Team server** remains Node/TypeScript (optional, self-hosted); desktop Team client is Rust. Live OIDC/SAML IdP login not tested.
7. **GPG key generation/signing** returns real Git/GPG errors where GnuPG is missing (not installed here). SSH key generation uses system `ssh-keygen`.
8. **UI automation** of every new surface (GitHub sign-in waiting panel, update popup/progress, new AI buttons) was not re-run under WebView2 in this pass; typecheck + Vite build pass and backend tests cover the logic.
9. **Intentionally out of scope**: vendor-hosted cloud services and previews, paid-plan gateways, and proprietary third-party assets/code. Team features use the optional self-hosted server; GitHub Actions links open in the browser.
10. **No automated heap/leak profiler run**; leak/flicker fixes are code-level and verified by build/typecheck.

## 2. GitHub login, Git communication and automatic token renewal

Implementation: `src-tauri/src/services/providers.rs`, `src-tauri/src/git_auth.rs`, `src-tauri/src/git/engine.rs`, `src-tauri/src/git/runner.rs`, `src/renderer/components/Preferences.tsx`.
Tests: `src-tauri/tests/github_oauth.rs`, unit test in `git_auth.rs`.

- **Sign in with GitHub (browser OAuth Device Flow)** for `github` and `github-enterprise`:
  - `providers.startDeviceLogin` requests a device/user code; UI shows the code, copies it, opens the verification URL in the browser and polls `providers.pollDeviceLogin`.
  - Supports `authorization_pending`, `slow_down` (increases interval), `access_denied`, expired codes and cancellation.
  - Public OAuth App Client ID comes from `src-tauri/oauth-apps.json` (safe to commit; runtime env override `ATLAS_GITHUB_CLIENT_ID` / `ATLAS_GITHUB_ENTERPRISE_CLIENT_ID`); GitHub Enterprise Server and GitLab Self-Managed ask once for the server's public Client ID. No client secret is embedded or required for device-flow refresh.
  - Access token and refresh token are stored encrypted with Windows DPAPI (separate vault keys). Tokens are never returned to the renderer; only hints/expiry metadata are exposed.
- **Automatic renewal (“forget manual labor”)**:
  - Before any provider API call, if the token expires within 5 minutes (or is already expired), it refreshes using `grant_type=refresh_token`, rotates the stored refresh token if a new one is returned, updates expiry and logs the renewal without secrets.
  - On a 401/403 auth error from an API call or connection test, it forces a refresh once and retries transparently.
  - A background thread runs at startup and every 10 minutes, renewing any OAuth token due within 20 minutes across profiles.
  - `providers.refreshToken` exposes manual refresh for diagnostics; `providers.refreshDueTokens` exposes the maintenance pass.
  - Non-expiring/PAT tokens remain valid and are not broken by the renewal changes; pasting a manual token clears OAuth refresh state and switches `authMode` to `token`.
- **Git push / pull / clone / fetch / prune / remote branch delete over HTTPS**:
  - If a remote URL host matches a connected GitHub/GitHub Enterprise integration, the engine builds a per-command auth map `{host: {username: "x-access-token", token}}` and runs Git with `GIT_ASKPASS` pointing to the app's `--atlas-askpass` mode, `GIT_ASKPASS_REQUIRE=force`, and credential helpers disabled for that command. The new `src-tauri/src/git_auth.rs` answers username/password prompts per host without writing tokens to disk or command-line args.
  - Passwords/tokens are refreshed proactively via `credentials_for_url`; auth failures trigger `refresh_credentials_for_urls` and a one-time retry for clone/fetch/push/pull/delete-branch/prune.
  - SSH remotes are untouched (system OpenSSH/agent); other hosts are untouched.
  - UI card shows “GitHub browser sign-in · token renews automatically · next renewal …”, and Test/Disconnect/Reconnect all keep working.

## 3. New AI features added

Backend: `src-tauri/src/services/ai.rs`; tests: new test in `src-tauri/tests/ai_features.rs`.
UI: `src/renderer/actions.ts`, `RightPanel.tsx`, `DiffView.tsx`, `CustomModals.tsx`, `RepoWorkspace.tsx`, `commands.tsx`, `commands.tsx` palette, Preferences help text.

1. **AI pre-commit staged review (`pre-commit-review`)** — Right panel “Review staged with AI” button + palette action. Reviews only the staged diff; returns Verdict / Findings / Suggested tests / Commit message hint. Advisory only; never commits. Uses the `explain` routing group and explain instructions.
2. **AI branch-name suggestion (`branch-name`)** — Branch menu “Suggest branch name with AI…” + palette action. Uses an optional description or current working diff, sanitizes to a conventional slug, then prefills the real Create Branch dialog. Uses the `custom` routing group.
3. **AI file explanation (`explain-file`)** — Diff toolbar “AI summary” + file context menu (working changes and commit file lists). Uses `git log --follow`, current/revision content and diff; rejects path traversal. Uses the `explain` routing group.
4. **AI .gitignore generation (`gitignore`)** — Repo menu “Generate .gitignore with AI…” + palette action. Sends root entries and manifest hints (package.json, Cargo.toml, pyproject.toml, go.mod, Maven/Gradle, NuGet, etc.); strips code fences; the AI result modal has an explicit **Apply to .gitignore** button that writes the file only after confirmation and never stages/commits. Uses the `custom` routing group.

All four: use the existing confirmation-before-send, secret redaction, daily limits, per-group provider routing, usage tracking, and never mutate the repository on their own. The AI usage feature keys and feature-group mappings were updated (`src/shared/types.ts`).

## 4. Smoothness / flickering / memory-leak pass

Concrete fixes:
- **GraphView**: scroll state updates are batched to one `requestAnimationFrame` instead of re-rendering on every scroll event; SVG edges and node shapes are now virtualized to the visible row window (previously all loaded edges/nodes rendered even though rows were virtualized); pending rAF and active column-resize window listeners are cleaned up on unmount.
- **TerminalPanel**: init fit timeout is cleared on unmount; async `getBuffer` writes are ignored after unmount; resize invocations stop after unmount; xterm font preferences now update live without recreating the terminal/PTY; component no longer subscribes to the entire preferences object on every change.
- **Store/UI timers**: toast auto-dismiss timers are cleared on dismiss/overflow; DialogHost focus timer, CommandPalette focus timer, CodeEditor focus timer, Preferences flash timers and TeamPage SSO poll timers/listeners are cleaned up on unmount; RepoWorkspace panel-resize window listeners are cleaned up on unmount.
- **tauriApi event bus**: empty event-kind sets are removed on unsubscribe (no map growth).
- No visual layout changes to existing screens; Vite build and typecheck pass.

## 5. Automatic update check, popup and installer

Backend: `src-tauri/src/services/updater.rs`; dispatch: `src-tauri/src/dispatch.rs`; renderer: `store.ts`, `components/UpdateDialog.tsx`, `App.tsx`, `AboutPage.tsx`, `Preferences.tsx`, `commands.tsx`, `Shell.tsx` Help menu, `src/shared/types.ts`/`api.ts`.
Tests: `src-tauri/tests/updater.rs` (4 tests) and renderer typecheck/build.

- **When it checks**: after 1.8s on every startup (if `autoCheckUpdates` is on, default true), every 6 hours while running, on window focus/visibility when the last check is >1 hour old, and manually from Help ▸ Check for Updates…, command palette “Check for Updates…”, About page, and Preferences ▸ General. `lastUpdateCheckAt` is persisted.
- **Repository**: defaults to `malikrajat/atlasgit`, editable in Preferences ▸ General (or env `ATLAS_UPDATE_REPO`). Requests `GET https://api.github.com/repos/<owner>/<repo>/releases/latest`.
- **Version comparison**: semantic version compare (numeric core, pre-release ordering, build metadata ignored, leading `v` accepted). Only newer versions prompt; equal/older is reported as up to date for manual checks.
- **Popup**: dedicated update dialog shows current → latest version, release notes, installer name/size, download progress bar, errors, verification result and SHA-256. Buttons: Download & Install, Later, Skip this version, Release page, Cancel download, Retry, Restart & Install. Skipping persists `skippedUpdateVersion`; a newer version later will prompt again. If no Windows installer asset is attached, the dialog opens the release page instead.
- **Download & verification**: streams to `<dataDir>/updates/<file>` with progress events, 3 attempts, cancellation deleting partial files, trusts only HTTPS GitHub hosts (local HTTP only when `ATLAS_UPDATE_ALLOW_LOCAL=1` for tests), checks expected asset size, checks PE `MZ` header for `.exe`, and verifies SHA-256 when a `.sha256`/`SHA256SUMS`/`checksums.txt` asset exists (mismatch deletes the file and aborts). Missing checksum asset is surfaced as a warning and size/PE checks are still enforced.
- **Smooth install**: `installUpdate` validates the installer exists inside `<dataDir>/updates`, writes `install-update.cmd` which waits briefly for AtlasGit to exit, runs the installer silently (`/S` for NSIS `.exe` or `msiexec /i ... /qn /norestart` for `.msi`), and relaunches the installed AtlasGit executable. The app exits after spawning the script. (Live end-to-end installer run pending a real release.)
- **Release packaging requirement**: attach `atlasgit-Setup-<version>.exe` (or `.msi`) plus e.g. `atlasgit-Setup-<version>.exe.sha256` or `SHA256SUMS` to GitHub Releases.

## 6. Suggested next verification steps (manual)

1. Register the AtlasGit GitHub OAuth App (Device Flow enabled) once, put its public Client ID in `src-tauri/oauth-apps.json` (see `docs/OAUTH_SETUP.md`), build, then click Preferences ▸ Integrations ▸ GitHub ▸ Sign in with GitHub, complete browser authorization, and push/pull an HTTPS GitHub repo to confirm auto-renewal.
2. Publish a test GitHub Release in `malikrajat/atlasgit` with a Windows Setup `.exe` and `.sha256`, then run the installed app, confirm the startup popup, download, verification, silent install and restart.
3. Click through the four new AI actions in the packaged UI with a configured test provider, and optionally run a long session with the graph open to confirm memory stability.
4. Cross-platform installers: run `npm run dist:win:exe` / `dist:win` locally on Windows, `npm run dist:mac:universal` on a Mac (or push tag `v1.1.0` / run the **Build & Release** workflow), and `npm run dist:linux` on Linux to produce `.deb`, `.rpm` and `.AppImage`; attach/publish all via GitHub Release. See `docs/BUILD_DISTRIBUTABLES.md`.
