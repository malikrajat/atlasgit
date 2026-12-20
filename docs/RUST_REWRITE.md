# Rust/Tauri Rewrite Decision & Migration Notes

## What changed

The earlier Electron + Node.js implementation was replaced at the product level by a **Rust/Tauri 2 desktop runtime** while preserving the original React UI and the typed `window.atlas` contract:

- `src-tauri/` — Rust backend and Tauri configuration (the shipped desktop app).
- `src/renderer/tauriApi.ts` — bridge that installs `window.atlas` over Tauri `invoke`/`listen` when `__TAURI_INTERNALS__` is present.
- `src/renderer/**`, `src/shared/types.ts`, `src/shared/{diff,conflict,graph,defaults}.ts` — original React UI and pure display helpers reused (MIT-licensed AtlasGit code only).
- Legacy `src/main/**`, `server/**`, Electron scripts and installer configs remain only as historical reference / optional Node team server; they are not bundled by the Tauri installer. `package.json` scripts are Tauri-primary (`dev`, `build`, `dist`, `test`, `pack`).

## Why Rust + Tauri

| Concern | Electron (old) | Rust/Tauri (new) |
|---|---|---|
| UI runtime | Bundled Chromium (~150 MB+) + multiple GPU/renderer/utility processes | System WebView2 (shared Edge runtime, bootstrapper only if missing) |
| Backend | Node.js event loop, Electron main, native node-pty addon | Single Rust process; `std::process::Command` for Git; `ureq` (rustls) blocking HTTP; `rusqlite` (bundled SQLite) |
| Memory | Chromium + Node process trees | WebView2 content process + small Rust process; no Node/Chromium bundled |
| Credentials | Electron `safeStorage` | Windows DPAPI via `windows-sys` (`services/vault.rs`), scoped per profile |
| Agents | node-pty | `portable-pty` ConPTY sessions with replay buffer, env metadata, status events |
| Packaging | electron-builder NSIS | `tauri build` NSIS installer (current-user install mode) |
| Footprint / attack surface | Node + Electron APIs exposed | No Node integration in the app, capability-scoped Tauri IPC, single `atlas_call` dispatcher |

## Porting completeness

- **Git engine** (`src-tauri/src/git/`): `runner`, `repository`, `graph`, `diff`, `staging`, `conflict`, `branching`, `rebase`, `stash_tags`, `advanced`, `gitflow`, `undo`, `engine`. Every command runs the real `git` executable with argument arrays (never shell-interpolated), refreshes real state, and emits repo-changed events.
  - Interactive rebase helper: `atlasgit.exe --atlas-rebase-helper {seq|msg} <plan> <file>` (handled in `main.rs` before the Tauri app starts) writes the todo list and queued reword/squash messages; `plan_editor_command` keeps it wired into `rebase --continue` after conflict resolution. Integration tests point `ATLASGIT_REBASE_HELPER_EXE` at `tests/rebase_helper.rs` (harness-less binary built by `cargo test`).
- **Desktop services** (`src-tauri/src/services/`):
  - `store.rs` — SQLite schema/migrations for profiles, preferences, layout, known repos, repo groups (internal `workspaces` table), provider configs, AI providers/usage, kv, AI policies.
  - `vault.rs` — Windows DPAPI-encrypted credential vault (`ai:<id>`, `provider:<id>`, `team:token:<profile>`).
  - `logger.rs` — rotating log file + in-memory log entries + event emission.
  - `ai.rs` — BYOK AI service: 36-preset provider catalog (cloud labs, routers/aggregators, developer/coding platforms, emerging/regional labs, enterprise gateways, local/self-hosted, custom/future), user-defined presets persisted per profile (`aiPresets:<profile>`), protocols `openai-compatible`, `anthropic`, `azure-openai`, `ollama`, per-feature provider routing (`ai.featureProviders`), usage accounting/limits, secret redaction, generation/commit-planning/recompose/explain flows.
  - `providers.rs` — GitHub, GitHub Enterprise, GitLab, GitLab Self-Managed, Bitbucket Cloud, Bitbucket Data Center, Azure DevOps Services/Server, Jira Cloud/Data Center, Trello.
  - `agents.rs` - Agent Tideboard (agent runs): worktree creation, PTY spawn via `portable-pty`, setup commands, stdin writer/resize, replay buffer, status/exits, stop/restart/remove, refresh status, push/PR helpers in the UI.
  - `team.rs` — full desktop client for the optional self-hosted team server (auth, orgs, teams, shared repo groups, activity/presence, Radar, AI policy, audit/analytics/directory, SSO start/poll, AI usage reporting).
- **Testability hooks**: `GitEngine::new_headless`, `Logger::new_headless` (event emission disabled) let integration tests drive services and the real Git engine without a Tauri runtime. `AgentService::new` needs no AppHandle.
- **Provenance**: all shipped code, styling, text and artwork are AtlasGit's own. See `docs/INDEPENDENT_DESIGN.md` for the asset and contribution provenance rules.

## Automated verification (in-repo)

`cargo test --manifest-path src-tauri/Cargo.toml` builds and runs:

| Test target | Coverage |
|---|---|
| `rust_core.rs` (6) | Diff parser + partial patch roundtrip, conflict marker parsing/resolution, AI secret redaction, DPAPI vault + store preferences, Git snapshot/stage/commit/graph/details/diff, real merge conflict → resolve → continue |
| `provider_adapters.rs` (3) | Bitbucket Cloud, Bitbucket Data Center and Azure DevOps adapters against a std-only local mock HTTP server (see `docs/INTEGRATIONS.md`) |
| `ai_features.rs` (1) | Preset catalog (36 built-ins, 7 categories), custom preset save/delete, preset-based provider defaults, provider save/test, per-feature routing (`explain` → second provider), multi-commit explain prompt contents, branch explain base detection, stash-message routing, commit-message generation, recompose validation errors, delivered plan (fixup + reword + preserved omitted commit + co-author trailer + new commit hashes) via real interactive rebase, usage accounting and real HTTP auth headers |
| `agent_sessions.rs` (1) | Real custom agent in a ConPTY worktree: setup command + env/cwd, stdin echo, file creation, refresh status changes, restart race regression (old waiter cannot clobber new process), non-zero exit → error status/exit code, stop, dirty non-force remove refusal, force remove, worktree deletion while keeping branch |
| `rebase_helper`, `fake_agent` | Harness-less helper binaries used only by the tests above |

## Remaining follow-ups / limitations

1. **Optional team server** remains the Node/Fastify+SQLite implementation under `server/`; a Rust server port is pending. The desktop app is fully functional without it.
2. **Live third-party verification pending**: GitHub/GitLab/Bitbucket/Azure/Jira/Trello adapters and cloud AI endpoints are verified against local mock servers, not live credentials/services.
3. **OAuth browser login/renewal** is not implemented; PATs/app passwords/API tokens are entered manually (Azure Entra-style bearer tokens can be supplied through extra headers for OpenAI-compatible gateways).
4. **Vendor-hosted cloud previews** (such as remote patch-sharing previews) are out of scope; team features use the optional self-hosted server.
5. **Vendor coding-agent CLIs** (Claude Code, Codex, Copilot, Gemini, OpenCode) are not installed in this environment; detection/guidance paths exist and a custom command agent was verified end-to-end in a real PTY.
6. **GPG** is not installed in this environment, so signing/GPG key generation was not runtime-tested.
7. **Real remote Git sync** (clone/fetch/push against live hosts) was not exercised in this environment; local Git operations, conflicts, worktrees and rebase were.
