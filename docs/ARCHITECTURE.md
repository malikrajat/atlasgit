# AtlasGit Architecture (Rust/Tauri runtime)

> Supersedes the earlier Electron architecture. Electron source files under `src/main/`, `src/server/`, `server/`, `scripts/dev.mjs`, `scripts/build-main.mjs` and `dist-electron/` are retained only as a legacy reference/tests artifact and are **not** part of the desktop runtime or installer.

## Runtime overview

```
┌────────────────────────────────────────────────────────────────────┐
│ AtlasGit Desktop (Rust binary: src-tauri/target/release/atlasgit.exe) │
│                                                                    │
│  Tauri 2 shell + WebView2 (system Edge WebView2 runtime)           │
│  ┌──────────────────────────┐      IPC (invoke/listen)            │
│  │ React 19 renderer bundle │◄───────────────────────────────┐    │
│  │ src/renderer/** (dist/)   │                               │    │
│  └──────────────────────────┘                               │    │
│                                                             ▼    │
│  Rust backend (src-tauri/src)                                     │
│   • lib.rs / main.rs   Tauri setup, single `atlas_call` bridge    │
│   • dispatch.rs        domain routing (app/settings/repos/layout/ │
│                        radar/git/providers/ai/agents/team)    │
│   • state.rs           Arc<AppState> shared services              │
│   • store.rs           SQLite via rusqlite (profiles, prefs,      │
│                        repos, workspaces, undo journal, AI usage, │
│                        radar, layout, encrypted credentials)  │
│   • git/               Git engine (system Git CLI, no shell)      │
│   • services/ai.rs     BYOK AI (OpenAI, Anthropic, Azure,          │
│                        Ollama), 36 presets, custom presets,        │
│                        per-feature provider routing                │
│   • services/providers.rs  GitHub, GitLab, Bitbucket Cloud/DC,     │
│                        Azure DevOps, Jira, Trello adapters         │
│   • services/agents.rs portable-pty Agent Tideboard (agent runs) + worktrees     │
│   • services/team.rs   self-hosted team server client              │
│   • services/vault.rs  Windows DPAPI credential vault              │
│   • services/logger.rs SQLite/log file + event log stream          │
└────────────────────────────────────────────────────────────────────┘
```

- **No Node.js, Chromium, or Electron runtime is bundled with the desktop app.** The UI is rendered by the Windows WebView2 runtime that ships with Windows 11 / is embedded by the installer bootstrapper if missing. Rust owns all OS access, process execution, storage, networking, and cryptography.
- **IPC bridge**: the renderer keeps the original typed `window.atlas` API surface. `src/renderer/tauriApi.ts` installs `window.atlas` when running under Tauri (`__TAURI_INTERNALS__`) and forwards every call to one Tauri command `atlas_call({domain, method, args})`. Rust emits one event channel `atlas-event` with `{kind, payload}`; the adapter dispatches to existing `onRepoChanged`, `onAgentEvent`, `onLog`, `onToast`, `onTaskProgress`, `onMenuAction`, `onOpenRepoRequest` listeners.
- **Interactive rebase helper**: Git's `GIT_SEQUENCE_EDITOR`/`GIT_EDITOR` launches the same `atlasgit.exe` with `--atlas-rebase-helper <mode> <plan> <file>`; `main.rs` intercepts this before Tauri starts and exits, avoiding any helper script runtime.
- **Build**: Vite builds `src/renderer` to `dist/`; `tauri-build` embeds `dist/` into the Rust executable; `npx tauri build --bundles nsis` produces the release binary and NSIS installer. Development uses `npx tauri dev` (Vite dev server + debug Rust binary).

## Backend modules

| Module | Responsibility |
|---|---|
| `git/runner.rs` | Spawns the configured Git executable with argument arrays, never a shell; sets `GIT_TERMINAL_PROMPT=0`, C locale, no pager, `CREATE_NO_WINDOW`; maps failures to structured errors. |
| `git/repository.rs` | Repo validation/canonicalization, porcelain v2 status parser, refs/tags/remotes/stash/worktree/submodule parsers, operation state detection (`MERGE_HEAD`, rebase dirs, cherry-pick/revert, bisect, sequencer), parallel snapshot probes. |
| `git/graph.rs` | Commit log parsing, HEAD/branch/remote/tag/stash decorations, paginated graph (`getGraph`), commit details with rename-aware file stats, notes. |
| `git/diff.rs` + `diffparse.rs` | Unified diff parser, partial-patch builder for hunk/line staging with reverse support, added-file diff synthesis, diff worktree/staged/untracked/commit/range/stash, file-at-revision, history, blame, reflog, ref comparison. |
| `git/staging.rs` | Stage/unstage paths, stage/discard hunks and selections (`git apply --cached`/`--reverse`), discard files/all, commit message builder and `git commit -F -`, file create/save/delete/editor read. |
| `git/branching.rs` | Branch create/delete/rename/checkout/upstream, merge/rebase/cherry-pick/revert/reset, abort/continue/skip, remotes/fetch/pull/push/prune. |
| `git/stash_tags.rs` | Stash push/apply/pop/drop/branch, tag create/delete/push. |
| `git/advanced.rs` | Bisect, notes, worktrees, submodules, Git LFS, hooks, local/global Git config, patch create/apply. |
| `git/rebase.rs` | Interactive rebase plan generation, todo/message queue plan file, helper dispatch, cleanup. |
| `git/gitflow.rs` | Gitflow config in local Git config, status/branch classification, init/start/finish/abort with pending step file. |
| `git/conflict.rs` | Reads index stages 1/2/3 and working file, parses 2-way/diff3 conflict markers into segments, applies ours/theirs/both/base choices, serializes output, resolves/stages files, binary conflict choices. |
| `git/undo.rs` | Captures ref snapshots (HEAD/branches/tags), records undo journal entries, restores snapshots with safety stash on hard undo, redo, undo state. |
| `git/engine.rs` | Orchestrates the command dispatch table, snapshot pinning, repo-change events, known-repo tracking, undo wrapping for mutating operations, init/clone, external tools, and pending in-progress operation handling. |
| `store.rs` | SQLite schema and queries mirroring the desktop data model; per-profile preferences and layout; credentials table used by DPAPI vault; AI usage and undo journals. |
| `services/ai.rs` | AI providers, 36-preset provider catalog + per-profile custom presets, per-feature provider routing (incl. `copilot` group), completion adapters (`openai-compatible`, `anthropic`, `azure-openai`, `ollama`), redaction, JSON extraction, every feature prompt, Atlas AI features (`repo-brief`, `standup-summary`, `copilot-chat`, sanitized/validated `command-plan` via `planCommand`), commit planner, AI recompose preview/apply via interactive rebase, multi-commit explain, usage/limits, team policy enforcement. |
| `services/providers.rs` | Integration configs, encrypted tokens, provider connectivity, repositories/PRs/issue/work-item adapters for GitHub/GitLab/Bitbucket Cloud + Data Center/Azure DevOps/Jira/Trello. |
| `services/agents.rs` | PATH detection, portable-pty agent runs for Agent Tideboard with per-run worktree, setup commands, buffer replay, resize/write/stop/restart/remove, status refresh with child-handle generation guard against stale exit waiters, session/buffer garbage collection. |
| `services/gc.rs` | Automatic garbage collection: background scheduler (startup + interval), SQLite prune/WAL-checkpoint/VACUUM, stale session + idle buffer cleanup, orphan worktree directory cleanup, stale update/temp/log cleanup, safe `git gc --auto` + `git worktree prune` on idle repositories. |
| `sysopen.rs` | Validated external URL/path opening via `ShellExecuteW` (Windows) or structured `open`/`xdg-open` arguments (no `cmd.exe` shell). |
| `services/team.rs` | Per-profile team server URL/token, status, login/register/SSO polling, member/team/shared repo group/activity/policy/audit/analytics/directory endpoints. |
| `services/vault.rs` | Windows DPAPI (`CryptProtectData`/`CryptUnprotectData`) encryption at rest for tokens/API keys/passwords; macOS/Linux XChaCha20-Poly1305 with `0600` per-install key file. |
| `services/logger.rs` | Append-only log file + bounded in-memory ring + `atlas-event` log stream + diagnostics export. |

## Data and profile isolation

- App data directory: `ATLAS_DATA_DIR` environment override, otherwise Tauri app-data directory (`dev.atlasgit.desktop`). Contains `atlasgit.db` (SQLite WAL), `logs/atlasgit.log`, and `worktrees/` root for Agent Tideboard runs.
- Profiles own preferences, Git identity, integration configs, AI providers/keys, server URL/tokens, layout/tab restoration. Tokens and API keys are stored only as DPAPI ciphertext in `credentials`; export/settings files never include secrets.
- **Credential security**: Windows DPAPI-bound encryption is used on Windows (`windows-sys`); Linux builds use XChaCha20-Poly1305 with a random per-installation key file (`vault.key`, mode `0600`) and a `0600` SQLite database (macOS builds are not available — no MacBook/Apple machine). Legacy non-Windows base64 entries are readable once for migration and re-encrypted on next save. The renderer enforces a strict Content Security Policy and only `core:default` Tauri capabilities; see `docs/SECURITY_AUDIT.md` for the full audit and residual risks.
- **Automatic maintenance**: a background GC service (Preferences ▸ General) periodically prunes/vacuums SQLite, trims idle agent buffers, removes stale temp/update/worktree artifacts, bounds logs and runs `git gc --auto` on idle repositories. See `docs/GARBAGE_COLLECTION.md`.

## Memory footprint rationale

- Electron bundles its own Chromium + Node.js runtime (hundreds of MB on disk and tens to >150 MB RAM per process set, plus GPU helpers). The Rust/Tauri build removes Node/Chromium entirely: the executable is a small Rust binary plus WebView2 (OS-shared runtime), and backend services use blocking, lightweight `ureq` HTTP and `rusqlite` rather than Node's event loop, Electron helpers, or heavy node_modules.
- First Rust debug smoke test showed all core state (SQLite, Git, AI, providers, agents, team, UI) loading within seconds with zero console errors. Release app UI runs measured `atlasgit.exe` working set at ~28–30 MB; WebView2 helper processes are additional OS-managed processes (no isolated total/Electron comparison captured — see `KNOWN_LIMITATIONS.md`).

## Legacy Electron code (not shipped)

The earlier Electron/Node/Fastify implementation remains under `src/main/`, `src/shared/`, `server/` and `tests/` as a behavioral reference and for historical test coverage. The Tauri app uses only `src/shared/types.ts` as TypeScript type contracts for the original React UI and `src/shared/*.ts` pure helpers still bundled into the renderer (diff/conflict parsing for display). All Git, AI, provider, agent, team, storage, and security paths in the shipped desktop app execute in Rust.
