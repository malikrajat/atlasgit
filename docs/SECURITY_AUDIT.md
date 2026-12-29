# AtlasGit Strict Security Audit

Date: 2026-12-20
Scope: `D:\project\atlesgit` — Tauri 2 / Rust desktop backend (`src-tauri`), React renderer (`src`), optional self-hosted Team Server (`server`), build/release workflows (`.github/workflows`), packaging config and npm dependencies.

Method: manual source review of every security-relevant path (IPC dispatch, Git process spawning, credential vault, URL opening, updater, provider/AI/team HTTP clients, repository path handling, Tauri capabilities/CSP, renderer sinks, Team Server auth/RBAC/SSO, CI workflows), automated tests, and `npm audit`. Findings were fixed where practical and re-tested. Residual risks are listed explicitly.

## 0. 2026-12-27 follow-up hardening (Phase 1 & 2)

The original 2026-12-20 audit above is retained as historical context. A new audit of the v2.0.0 working tree found and fixed additional issues:

- **GitHub Wiki:** titles/paths are strictly validated and canonical-containment/symlink checked; PATs are no longer embedded in Git arguments or URLs (askpass env only); temp checkouts are random private directories with cleanup and Git timeouts.
- **Provider offline queue:** secret-bearing actions/arguments are excluded; queued args/audit/error text is redacted; legacy secrets are migrated out; automatic queueing occurs only when the browser is definitely offline, with item/attempt caps and backoff.
- **OAuth & URL validation:** one shared Rust `url`-based validator enforces HTTPS except exact loopback at save, device-flow, loopback-flow and refresh points; fixes Unicode panic, `127.*` domain bypass and updater userinfo bypass; loopback callback validates state before consuming the flow and percent-decoding is byte-safe.
- **Trello:** credentials moved from query string to `Authorization: OAuth ...` header; HTTP errors are centrally redacted before logs, DB persistence or frontend audit storage.
- **Git commands:** revision/ref inputs are resolved through `rev-parse --end-of-options` with hex validation and leading-dash rejection; read paths and pull/push/tag operations reject option injection (verified `--output=` attempts are blocked).
- **HTTP retries:** only idempotent read methods are retried; provider mutations are not automatically replayed.
- **Dependencies:** `rusqlite` upgraded to 0.44 (`libsqlite3-sys 0.41.0`, fixes RUSTSEC-2026-0459/CVE-2026-119375); MSRV is Rust 1.89. RUSTSEC-2026-0620 for `curve25519-dalek 4.1.3` is documented in `.cargo/audit.toml` as stable-build-only unaffected (AVX-512 backend requires nightly plus target features; tracked until `crypto_box` has a stable fixed release).
- **Desktop runtime:** Tauri main-window creation now installs an `on_navigation` allowlist (embedded app origin + localhost Vite only in debug builds); Markdown links/images from PR/issue content use explicit scheme allowlists and render unsafe URLs inert.
- **Resource/data hardening:** `GitRunner` enforces output byte caps (32 MiB default, configurable `max_buffer`) and kills the process tree on timeout/output overflow; SQLite migrations are transactional/versioned, pre-upgrade backups fail closed and are `0600`; Unix data/log/worktree directories are `0700` and logs/DB/WAL/backups are `0600`.
- **CI/release:** CI now runs on Windows and Ubuntu 22.04 with typecheck, build, provenance, Rust tests, clippy, Vitest unit/integration and Team Server tests, npm audit and cargo audit; workflow actions are pinned to commit SHAs and release artifact upload fails if installers are missing.

Remaining limitations: live provider/GitHub wiki/OAuth flows are still mock/local-verified only; Windows installers remain unsigned; updater installer execution retains a narrow same-user TOCTOU window between the pre-launch re-hash and the delayed restart script starting the installer (no Authenticode/updater signature available yet); runtime SBOMs are generated as CycloneDX JSON in release builds (`scripts/generate-sbom.mjs`); the Rust compiler/clippy warning backlog is resolved (`cargo clippy --all-targets -- -D warnings` passes on Windows), the Rust workspace is formatted with `cargo fmt` and CI gates `cargo fmt --check`; `cargo audit` still reports 6 unmaintained-crate warnings (direct `chrono`, plus transitive `pin-utils`/`serial`/`zbus`/`zvariant` crates); legacy Electron reference code under `src/main` remains isolated and not shipped pending an explicit removal/archive decision.

## 1. Findings summary

| ID | Severity | Area | Finding | Status |
|---|---|---|---|---|
| SEC-01 | High | Desktop CSP | `tauri.conf.json` had `"csp": null`; any HTML/script injection in the renderer would run unrestricted | **Fixed** — strict `csp`/`devCsp` (`freezePrototype` disabled because it breaks xterm.js terminals) |
| SEC-02 | High | URL open | `openExternalUrl` (app + Team SSO) used `cmd.exe /c start "" <url>`; `&`, `%VAR%`, `^` in a URL could inject commands on Windows | **Fixed** — `ShellExecuteW` via new `sysopen` module + strict URL validation |
| SEC-03 | High | Credential isolation | Git askpass matched map keys with `prompt.contains(host)`; a redirect/look-alike host such as `github.com.evil.test` could receive the stored GitHub token | **Fixed** — exact host parsing/equality + spoofing tests |
| SEC-04 | High | Update integrity | Update checksum was optional (`checksumWarning` path allowed installing with only size/PE header); TOCTOU between download and install; `%` in paths expanded by `cmd.exe` install script | **Fixed** — checksum asset mandatory and fail-closed, re-hash before launch, verified-path binding, `%` escaping, tightened host allowlist |
| SEC-05 | High | Secrets at rest (non-Windows) | macOS/Linux vault fell back to base64 "encryption" | **Fixed** — XChaCha20-Poly1305 authenticated encryption with random 256-bit key in `0600` `vault.key`; `0600` SQLite DB; legacy base64 readable once for migration |
| SEC-06 | High | Repo filesystem | `resolve_repo_path` was lexical only; a symlinked directory inside a repo could redirect write/delete outside it | **Fixed** — canonical containment check on target/nearest existing ancestor; reject unresolved symlinks |
| SEC-07 | Medium | Process timeouts | `RunOptions.timeout_ms` was ignored in `GitRunner::run` and `run_command_capture`; hung Git/helper could hang the backend | **Fixed** — real timeout + kill for Git and helper commands (new unit/integration coverage relies on it) |
| SEC-08 | Medium | HTTP transport | AI provider URLs allowed any `http://host.tld`; integration base URLs had no HTTPS check; Team Server URL had no validation — API keys/tokens could be sent in plaintext | **Fixed** — HTTPS required for remote hosts everywhere (loopback `http://` only) |
| SEC-09 | Medium | Team Server RBAC | An `admin` could promote themselves/others to `owner`, modify owners, create owners, or remove owners | **Fixed** — owner-only elevation/owner-target rules; self-role change blocked; owner-removal restrictions |
| SEC-10 | Medium | Team Server sessions | Logout only wrote an audit row; JWT stayed valid until 30-day expiry; no revocation | **Fixed** — `token_version` claim checked on every request; logout increments it; schema migration included |
| SEC-11 | Medium | Team Server SSO | Callback/ACS could process a state row more than once if replayed before consumption; SSO endpoints unthrottled; no URL validation on issuer/entrypoint | **Fixed** — reject non-pending/consumed states, rate limits on SSO routes, HTTPS URL validation (loopback exempt), expired-state cleanup timer |
| SEC-12 | Medium | Team Server CORS/headers | `@fastify/cors` used `origin: true` (reflected any origin); no security headers | **Fixed** — same-origin default + optional `ATLAS_CORS_ORIGINS` allowlist; `nosniff`, `X-Frame-Options: DENY`, CSP, Referrer/Permissions-Policy headers |
| SEC-13 | Medium | GPG passphrase | Passphrase was passed to `gpg` via `--passphrase <value>` (visible in process list) | **Fixed** — `--pinentry-mode loopback --passphrase-fd 0`; passphrase written to stdin |
| SEC-14 | Medium | Log growth / data hygiene | Log file grew without bound; profile deletion left provider/AI configs and encrypted credentials behind; no periodic DB maintenance | **Fixed** — 5 MB log rotation + field clamps; profile deletion removes scoped configs/credentials/kv; automatic GC prunes/vacuums |
| SEC-15 | Low/Medium | Team Server deployment | JWT secret accepted arbitrary short env value; DB file permissions not restricted; open registration couldn't be disabled; renderer had a dead `fetch()` to team server (would break strict CSP and bypass backend) | **Fixed** — min 32-char secret check, `0600` DB, `ATLAS_DISABLE_REGISTRATION=1`, dead fetch removed |
| SEC-16 | Low | Dependencies | `npm audit` reported 1 low vulnerability (`esbuild` dev dependency, arbitrary file read in dev server on Windows) | **Fixed** — `esbuild` upgraded to `^0.28.2`; `npm audit` → 0 vulnerabilities |
| SEC-17 | Low | CI permissions | `release.yml` granted `contents: write` at workflow level (build jobs inherited it); checkout persisted credentials | **Fixed** — workflow-level `contents: read`; write only on release job; `persist-credentials: false` |
| SEC-18 | Low | Path handling | Relative worktree paths in `removeWorktree`/`lockWorktree` resolved against process cwd instead of repo root | **Fixed** — resolves against validated repository path |

No critical findings remained open after fixes. The previous review confirmed several good properties (no shell for Git, argument arrays, `GIT_TERMINAL_PROMPT=0`, DPAPI on Windows, OAuth public clients only, no client secrets compiled in, no telemetry, redaction controls, Tauri `core:default` capability only, secrets excluded from settings export).

## 2. Fix details and files

- **CSP / Tauri config** — `src-tauri/tauri.conf.json`: production `csp` allows only `self` scripts, self + inline styles (required by React inline style props), `self`/data/blob images, IPC `connect-src`, no frames/objects/forms. `devCsp` adds only the local Vite dev server/HMR websocket. `freezePrototype` is disabled because freezing `Object.prototype` makes xterm.js fail with `Cannot assign to read only property 'toString'` when the terminal panel opens. Capabilities remain `core:default` (no shell/fs/http plugins, no `withGlobalTauri`).
- **Safe OS opening** — new `src-tauri/src/sysopen.rs`: `validate_external_url` (http/https/mailto only, length/char checks), `open_url`/`open_path` using `ShellExecuteW` on Windows and structured `Command::arg` (`open`/`xdg-open`) elsewhere. Wired into `dispatch.rs` (`openExternalUrl`, `openPath`, `showItemInFolder`) and `services/team.rs` (SSO browser start). `Cargo.toml` adds `Win32_UI_Shell` feature.
- **Askpass host isolation** — `src-tauri/src/git_auth.rs`: `host_from_prompt` extracts the exact host Git prints; lookup is exact (case-insensitive) instead of substring; tests cover `github.com.evil.test`, `evilgithub.com`, userinfo and port prompts.
- **Updater** — `src-tauri/src/services/updater.rs`: host allowlist trimmed to `github.com`, `api.github.com`, `codeload.github.com`, `objects.githubusercontent.com`, `github-releases.githubusercontent.com`, `release-assets.githubusercontent.com`, `*.githubusercontent.com`. `download_update` requires a checksum asset, valid SHA-256 digest, and matching hash; otherwise deletes the download and errors (`checksumVerified: true` always on success). `install_update` only accepts a path inside `<dataDir>/updates` that matches the session's verified path and re-hashes the file immediately before launching. Windows install script escapes `%` before embedding paths. `download_and_verify` remains a low-level helper (still verifies size/magic/when hash supplied) used by tests.
- **Vault** — `src-tauri/src/services/vault.rs` + `Cargo.toml` (`chacha20poly1305 = "0.10"`): Windows unchanged DPAPI; non-Windows XChaCha20-Poly1305 with 24-byte random nonce, 4-byte envelope `ATL1`, key generated with `getrandom` and stored in `<dataDir>/vault.key` (`0600` on Unix, `create_new` race-safe). Tamper rejection test. Legacy non-Windows base64 blobs are still readable for migration and re-encrypted on next write. `Store::open` sets `0600` on the SQLite file on Unix.
- **Repository path containment** — `src-tauri/src/git/repository.rs::resolve_repo_path` keeps lexical checks and adds canonical resolution of the target or nearest existing ancestor against canonical repo root; dangling/unresolvable symlinks rejected. `advanced.rs` worktree relative paths resolve against the repository.
- **Command execution timeouts** — `git/runner.rs` and `dispatch.rs::run_command_capture` now stream stdout/stderr on reader threads while polling `try_wait` with deadline, kill on timeout, and return a structured timeout error. Git runner now honors `RunOptions.timeout_ms` for every command (GC Git pass uses 120 s).
- **HTTPS enforcement** — `services/ai.rs::valid_http_url`, `services/providers.rs::valid_endpoint_url` (checks `baseUrl` + OAuth URL fields in `extra`), `services/team.rs::validate_server_url` (`https://` required except `localhost`/`127.x`/`[::1]`; embedded credentials/spaces/control chars rejected). Team `configure/login/register` propagate validation errors.
- **GPG stdin** — `dispatch.rs::generate_gpg_key` uses `--pinentry-mode loopback --passphrase-fd 0` and pipes the passphrase via stdin; arguments no longer contain it.
- **Logger** — `services/logger.rs`: 5 MB rotation to `atlasgit.log.1`, truncation of message/detail fields, `gc_logs()` removes rotated file and trims oversized active log.
- **Profile/data hygiene** — `store.rs`: `delete_profile` calls `cleanup_profile_data` (provider configs, AI providers, matching vault ids `provider:<id>[:refresh|:client-secret]`, `ai:<id>`, `team:token:<pid>`, profile kv). New `gc_database` prunes aged usage/undo/orphan rows/kv/credentials, checkpoints WAL, and vacuums when free pages > 64 or >15%.
- **Team Server** — `server/src/auth.ts`: `token_version` in signed JWT payload verified against DB; `alg` check; `revokeUserTokens`. `server/src/db.ts`: `token_version` column + migration for existing DBs, min 32-char `ATLAS_SERVER_SECRET` if provided, `0600` DB on Unix. `server/src/index.ts`: same-origin CORS default, security headers hook, role escalation guards on member create/update/delete, logout revocation, SSO state replay rejection, SSO route rate limits, expired state cleanup (30 min interval, unref'd, cleared on close), `ATLAS_DISABLE_REGISTRATION=1`, OIDC/SAML URL validation. Tests added in `server/test/server.test.ts`.
- **Renderer** — removed unused `addMember` function containing a raw `fetch()` to the team server from `TeamPage.tsx`. XSS review of the only `dangerouslySetInnerHTML` sinks (`DiffView`, `SubViews`) confirms content comes from `highlightCode` in `prism.ts`, which delegates to Prism's escaped token output or `escapeHtml`; no raw user HTML is injected. Inline scripts are not used in `index.html`.
- **CI/CD** — `ci.yml`: top-level `permissions: contents: read`, checkout `persist-credentials: false`. `release.yml`: top-level read, release job write, checkout `persist-credentials: false`. Reviewed `gitlab-sync.yml`: tokens only in env/askpass temp files with `umask 077`, no untrusted `${{ }}` interpolation in scripts, `permissions: contents: read`.

## 3. Verification performed

- `npm run typecheck` — pass.
- `npm run build:renderer` — pass.
- `npm audit` — 0 vulnerabilities.
- `cargo test --manifest-path src-tauri/Cargo.toml --lib` — 14/14 passed (includes GC cleanup/service tests, askpass host spoofing tests, URL validation tests, Team Server URL validation tests).
- `cargo test --manifest-path src-tauri/Cargo.toml -j 1 --no-fail-fast` — full integration suite passed (agent_sessions, ai_features, conflict_rebase_flow, github_oauth, multi_account_and_oauth, provider_adapters, push_flow, rust_core, updater; 43 integration tests, 0 failures).
- `npx vitest run tests/unit tests/integration` — 49/49 passed.
- `npx vitest run server/test` — 7/7 passed including new security headers/CORS/RBAC/revocation/SSO-replay tests.
- `npm run typecheck` and `npm run build:renderer` — pass after all edits.
- Manual review of `Cargo.lock` dependency additions: only `chacha20poly1305` and its RustCrypto transitive crates (pure Rust AEAD, widely used); no unsafe code added.

## 4. Residual risks and recommendations (not blockers, documented honestly)

1. **macOS not available / cannot be generated**: the developer does not own a MacBook or any Apple machine and cannot afford Apple hardware/signing/notarization, so no macOS build or release is produced, tested or provided in any case. See README/BUILD_DISTRIBUTABLES.
2. **Non-Windows vault key file**: XChaCha20-Poly1305 with a separate `0600` key file protects database copies/backups without the key, but malware running as the same user can read both DB and key file. For higher assurance on macOS/Linux, integrate the OS keychain (macOS Keychain / libsecret) or require a user passphrase. Windows builds use per-user DPAPI.
3. **Legacy base64 vault compatibility**: old non-Windows development databases containing base64 "encrypted" credentials can still be read to allow migration; re-saving a credential encrypts it properly. Fresh installs never write base64.
4. **ssh-keygen passphrase**: OpenSSH `ssh-keygen -N <passphrase>` only supports the passphrase as an argument in non-interactive mode, so it can be observed by local process-listing tools during key generation. Use an empty passphrase with a separate SSH agent/keychain, or generate keys in `ssh-keygen` interactively outside AtlasGit if this matters.
5. **OIDC id_token verification**: the Team Server obtains the token directly from the IdP token endpoint over TLS and checks state/PKCE/nonce/expiry, but does not verify the JWT signature locally (no JOSE dependency). This is acceptable for the code flow to a trusted HTTPS token endpoint; verifying `id_token` signatures with JWKS is recommended for higher-assurance deployments.
6. **Team Server OIDC client secret at rest**: stored in the local SQLite DB (file mode `0600`) and returned only masked in config endpoints. Use full-disk encryption / secret injection and restrict server host access.
7. **In-memory secrets**: Rust `String` values are not zeroized after use. Treat local process memory as trusted; avoid running on untrusted shared machines.
8. **GitHub Actions pinning**: actions are referenced by major tags (`actions/checkout@v4`, etc.). For high-assurance supply chains, pin to full commit SHAs and use Dependabot/renovate; the workflows now use least-privilege permissions and don't persist credentials.
9. **`panic = "abort"` in release**: the `catch_unwind` panic guard in `atlas_call` is effective in debug but not in release builds. Panics are still caught by the OS process boundary; no unsafe panic-to-shell path was found.
10. **Optional Team Server runtime**: it is a Node/Fastify service with `node:sqlite`; operators must keep Node.js patched, run behind TLS, back up the DB and follow `SECURITY.md`. It is not bundled in the desktop installer.
11. **Legacy Electron/Node code** under `src/main`, `src/shared`, `server` is retained for reference/optional server and is not bundled into the Tauri desktop app; do not deploy `src/main` or `dist-electron` artifacts.
12. **`cargo audit`**: not installed in the audit environment; run `cargo audit` (RustSec) in CI as a supply-chain gate. Current dependency set is intentionally small; only the audited `chacha20poly1305` crate was added.

## 5. Company acceptance checklist

- [x] No account, telemetry, vendor cloud or hidden network calls; endpoints are user-configured.
- [x] Secrets encrypted at rest (DPAPI on Windows) and excluded from exports/logs/argv.
- [x] HTTPS required for remote API/token/team endpoints; loopback-only HTTP exception is documented.
- [x] Strict renderer CSP and minimal Tauri capability surface.
- [x] No shell interpolation for Git or external URL opening; path traversal/symlink escape blocked.
- [x] Updates are fail-closed on checksum verification and re-hashed before execution.
- [x] Team Server: RBAC elevation guards, token revocation, SSO replay protection, CORS same-origin default, security headers, rate limiting, registration lock.
- [x] `npm audit` clean; tests/build/typecheck pass.
- [ ] macOS binaries remain unavailable until a Mac build machine and Apple signing/notarization are funded (see README / GitHub Sponsors).
- [ ] Run `cargo audit` and pin Actions to SHAs in your fork/CI for the strictest supply-chain policy.
