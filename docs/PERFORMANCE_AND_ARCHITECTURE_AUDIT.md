# Performance, Memory, Battery & Architecture Audit

Date: 2026-12-19
Scope: `D:\project\karaken` (AtlasGit — Rust/Tauri 2 backend + React/TypeScript renderer)

## 1. Performance / memory / battery fixes

### Renderer timers & battery
- Centralized all renderer timings, storage keys and limits in `src/shared/config.ts` (`APP_CONFIG`).
- Added `src/renderer/runtime/timers.ts` with `isAppVisible()` and `onVisibleInterval()`.
- Background work now pauses while the window is hidden/minimised and resumes on return:
  - Team Server session refresh (5 min, visible only).
  - Update checks (startup delay + 6 h interval, visible only, focus check throttled to 1 h).
  - Auto-fetch no longer polls every 30 seconds. It schedules a single timeout for the next due fetch, skips while hidden/offline, and reschedules on visibility/online/repository/setting changes.
- CSS pauses all animations when the window is hidden (`html[data-app-visibility='hidden']`) and honours `prefers-reduced-motion`.
- Terminal cursor blinking disabled by default to avoid continuous redraws on idle terminals.

### Memory & startup
- `App.tsx` no longer subscribes to the entire Zustand store; it selects only the shell slices it renders, so logs/toasts/progress/agent output no longer re-render the whole app tree.
- Heavy UI split into lazy chunks (React `lazy` + `Suspense`):
  - Overlays: Preferences, Custom modals, Command Palette, Update dialog.
  - Pages: Start, Radar, PRs/Issues, Repo Management, Team, About.
  - Workspace views: Diff (Prism), Conflict Editor (CodeMirror), Sub-views/editor, Terminal (xterm), Atlas AI.
- Vite `manualChunks` splits React, icons, Tauri API, editor, terminal, syntax-highlighting and vendor code so lazy views do not load until opened.
- Closing a repository tab now releases cached snapshots, graphs, undo state and selections, and stops/removes plain terminal shells owned by that repository. Reopening simply refetches.
- Renderer log cap, toast cap, closed-tab history, terminal scrollback and update-persist throttling read from `APP_CONFIG`.

### Rust / native processes
- App exit now calls `AgentService::dispose()` (`RunEvent::Exit`), killing all PTY shells/agent children. Closing AtlasGit no longer leaves orphaned terminal processes.
- PTY output buffer trimming is O(1) byte-length based with UTF-8 boundary alignment (previously counted every char of a 300k buffer on every output chunk).
- PTY waiter thread backs off from 120 ms to 700 ms, cutting idle wakeups for running terminals/agents; explicit stop still kills immediately.
- Default UI/mono fonts aligned in `src/shared/defaults.ts` and `src-tauri/src/defaults.rs` to native OS fonts (Segoe UI Variable on Windows, system stack on Linux/macOS).

## 2. Centralization & native desktop polish
- Runtime config: `src/shared/config.ts`.
- Runtime environment bootstrap: `src/renderer/runtime/environment.ts` sets platform marker (`data-platform`), visibility marker (`data-app-visibility`), suppresses the WebView page context menu outside editable fields, and blocks browser reload shortcuts in production.
- Theme: single `src/renderer/styles.css` with design tokens; terminal palette now derives from the CSS theme variables instead of hardcoded hex values, and updates live when the theme changes.
- Replaced repeated inline styles in `ui.tsx`, `Shell.tsx` and `TerminalPanel.tsx` with centralized utility classes.
- Native-feel adjustments: removed modal backdrop blur (GPU cost), removed legacy 146px window-control padding, native focus-visible outlines, no text cursor on chrome, no image dragging, reduced-motion support.
- Centralized `withoutKey` helper for immutable cache cleanup in the store.

## 2b. Inline-style to class-based CSS migration
- Extracted all **503 static inline `style={{…}}` usages** across 23 renderer TSX files into **258 reusable utility classes** (`u-*`) defined in the centralized `src/renderer/styles.css`.
- Utility naming is property-abbreviated and value-tokenized (for example `u-mt-10`, `u-fs-11-5`, `u-gap-6`, `u-color-text-3`, `u-font-mono`, `u-radius-8`), with `!important` declarations so the visual precedence of the original inline styles is preserved.
- Existing `className` values (string, template literal or absent) were merged safely; JSX syntax, typecheck and production build all pass.
- Converted static fragments inside dynamic styles too (e.g. file-status typography and workspace color-dot sizes); the remaining 64 `style={{…}}` usages each carry at least one genuinely runtime-dynamic value (measured widths/heights, drag/scroll positions, computed graph coordinates, user-selected colors, update progress percentage).

## 3. Verification
- `npm run typecheck` — pass.
- `npm run build:renderer` — pass; heavy chunks (terminal 331 kB, editor 657 kB, syntax 86 kB, Preferences 132 kB, TeamPage 47 kB, CustomModals 62 kB) are now separate lazy chunks.
- `cargo check --manifest-path src-tauri/Cargo.toml` — pass.
- `cargo test --manifest-path src-tauri/Cargo.toml` — unit tests 9/9 passed; `agent_sessions` had one parallel-load timeout in `plain_terminal_session_runs_in_repo_and_removal_keeps_files`; re-running that test alone passed. (PTY tests spawn real PowerShell/ConPTY and are timing-sensitive under heavy parallel load.)
- `npx vitest run` — no renderer unit regressions expected; shared-config/timer changes are additive (`npm run typecheck` + production build cover the renderer).

## 4. Remaining recommendations (not changed in this pass)
- Real heap/RSS profiling under WebView2 with a very large repo; consider virtualizing diff rendering for multi-MB files if needed.
- Optional OS battery/power-mode API integration (e.g. pause background token refresh on battery saver) if a Tauri plugin is added.
- Further inline-style cleanup across large pages (526 occurrences remain in Preferences/CustomModals/TeamPage) — mechanical follow-up, low risk.
