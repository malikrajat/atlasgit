# Testing Strategy & Current Verification

## Layers

### 1. Rust unit/integration tests (primary runtime)

Command: `cargo test --manifest-path src-tauri/Cargo.toml`

Current result (2026-12-27, Phase 1, 2, 4 & 5 hardening/cleanup): **full `cargo test --no-fail-fast` suite passing on Windows (106 passed, 0 failed; includes new `tests/phase1_security.rs` and `tests/phase2_hardening.rs`)**, plus **86 Vitest unit/integration tests** and **7 Team Server tests**, `npm run typecheck` (strict, with `noUnusedLocals`/`noUnusedParameters` enabled for the renderer), `npm run build:renderer`, `npm run check:provenance`, `cargo fmt --check` (Rust workspace formatted), `cargo clippy --all-targets -- -D warnings` (zero compiler/clippy warnings), `npm audit` (0 vulnerabilities) and `cargo audit` (0 unignored vulnerabilities). Earlier note: **18 test functions passing, 0 failed** plus two harness-less helper binaries that `cargo test` builds and runs as no-ops (latest pass added `tests/conflict_rebase_flow.rs` — 5 tests — and a plain-terminal test in `tests/agent_sessions.rs`; see `docs/REBASE_AND_CONFLICT_UX.md`):

| Test target | Tests | Covers |
|---|---|---|
| `tests/conflict_rebase_flow.rs` | 5 | Conflict suggestion heuristics; `getRebasePreview` (steps, merge-tree conflict prediction, fast-forward, up-to-date, detached, invalid target); rebase conflict → resolve incoming → continue; enriched conflict-file labels/suggestions; safe partial auto-resolve + skipping ambiguous files + explicit ours + merge continue; invalid strategy/binary choice rejection; engine dispatch of `getRebasePreview`, `autoResolveConflicts`, `getRepoInfo`, `runMaintenance`. |
| `tests/rust_core.rs` | 6 | Unified diff parsing + forward/reverse partial patches + synthetic added file; 2-way/diff3 conflict marker parsing and ours/theirs/both/base resolution; AI secret redaction; Windows DPAPI vault roundtrip + SQLite preferences shape/merge; real Git snapshot/stage/commit/graph decorations/commit details/worktree diff; real merge conflict → operation state → resolve/stage → continue |
| `tests/provider_adapters.rs` | 3 | All three adapter flows over real HTTP (`ureq`) against a std-only local mock HTTP server (`tests/common/mod.rs`): **Bitbucket Cloud** (Basic + Bearer auth, connected state/extras, repos, PR list by repo/workspace with search, PR detail incl. comments, participant review filtering, commits, diffstat files, SHAs; create, comment, approve/request-changes/comment, merge strategies merge_commit/squash/fast_forward incl. empty body success, explicit no-issue error); **Bitbucket Data Center** (`/rest/api/1.0` routing, users test, repos, PR list/search/state, detail from activities + replies + reviewer approvals + `/changes` kinds + commits + SHAs, create with repository refs, comment, approve/needs-work+comment/comment, merge with PR version + `strategyId`); **Azure DevOps** (Basic PAT auth, connectionData + stored reviewer id, repositories, PR list by repo (`active`/`completed`) + organization-wide, detail incl. threads skipping system comments, reviewer votes, commits, latest-iteration blob changes, create, comment thread, approve/request-changes+comment votes with stored user id, merge PATCH body/strategy, WIQL work items + batch get, create `$Task` JSON Patch + content type, update state PATCH, invalid ID rejection) |
| `tests/ai_features.rs` | 2 | **Presets/routing/recompose test** (two mock OpenAI-compatible servers, real temp repo): 36 built-in presets / 7 categories / 4 protocol kinds; custom preset save+delete and invalid URL rejection; presetId-based provider defaults (DeepSeek base URL/model/kind/category); provider save + `testProvider` with Bearer auth; `featureProviders.explain` routes `explain-commits` (3-commit prompt) and `explain-branch` (base auto-detected `main`) to provider B only; `stash-message` (prompt includes untracked content) and `commit-message` stay on active A; dirty tree blocks recompose before any AI call; `recomposePreview` combines two commits, preserves an omitted commit as its own group, sends all selected commits/diffs; incomplete and unknown-SHA plans rejected with history untouched; `recomposeApply` runs real `git rebase -i` via the `rebase_helper` binary → verified subjects, description, `Co-authored-by` trailer, clean tree, surviving files, new hashes; usage rows per provider/feature. **Prompt/composer test**: explain-commit, explain-working (untracked content), code-review (single commit + branch range), changelog, pr-title, pr-description, custom prompt calls and prompt contents; `composeCommits` groups + automatic "Remaining changes" augmentation for an omitted file; invalid bucket path rejected; `applyComposerBucket` stages exactly each group's files and creates real commits (subjects, body, per-commit file lists, clean tree); usage rows for every feature including `commit-composer` |
| `tests/agent_sessions.rs` | 1 | Real custom-command agent (`tests/fake_agent.rs`) running in a portable-pty ConPTY inside a real worktree: worktree/branch creation, setup command before the agent, `ATLASGIT_BRANCH`/cwd env, session status RUNNING, stdin `write` → stdout echo, file creation in the worktree, `resize` clamping, `refreshStatus` changed-file detection, snapshot of the worktree for review, **restart race regression** (old waiter cannot overwrite the new process; writer still works after waiting > poll interval), non-zero exit → `error` + exit code, stop, dirty non-force removal refused, force removal deletes worktree while keeping the branch, worktree metadata pruned |
| `tests/rebase_helper.rs`, `tests/fake_agent.rs` | helpers | `harness = false` binaries declared as `[[test]]` targets; the rebase helper is selected through `ATLASGIT_REBASE_HELPER_EXE` during tests; the fake agent exits immediately unless `ATLASGIT_SESSION_ID` is set (so `cargo test` runs them as harmless no-ops) |

Additional checks: `cargo check --manifest-path src-tauri/Cargo.toml` (clean besides dead-code/unused-mut warnings), `npm run typecheck` (tsc against `tsconfig.tauri.json`), `npm run build:renderer`.

### 2. Release-app UI automation (Playwright over WebView2 CDP)

`tools/run-ai-ui-flow.ps1` launches the packaged release `atlasgit.exe` with an isolated `ATLAS_DATA_DIR`, `ATLAS_OPEN_PATH=<disposable repo>` and `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223`, waits for the port, and runs `node tools/tauri-ai-flow.mjs <repo>`. The script starts two mock OpenAI-compatible HTTP servers (ports 18998 = active provider A, 18997 = routed explain provider B) and asserts real UI and Git outcomes.

`tools/tauri-ai-flow.mjs` steps (all passing in the release build):

1. **Preferences ▸ AI catalog, providers, custom presets, routing** — click through the real dialog: 34 preset cards + 8 category pills (All + 7 categories); DeepSeek preset prefills `https://api.deepseek.com/v1` / `deepseek-chat` / `openai-compatible`; OpenAI preset prefills official base URL + default model; provider B ("Mock B (Explain)") saved from the "Custom OpenAI-compatible / future provider" preset against `http://127.0.0.1:18997/v1`, Save & Test succeeds; provider A ("Mock A (Active)") saved against `http://127.0.0.1:18998/v1` and activated with the card's Use button; custom preset "Acme Future AI" created (two model suggestions) appears with `custom` badge + URL, is persisted in `listPresets`, then deleted via its trash button; per-feature routing sets `Summaries & code review` → provider B and `settings.get` confirms `ai.enabled=true`, active provider = A, `featureProviders.explain` = B. Screenshots `80-ai-provider-catalog.png`, `80b-ai-custom-preset.png`, `81-ai-preferences.png`.
2. **Graph multi-selection + multi-commit explain** — plain click on `feat: add beta`, Shift+click on `feat: add delta` → selection bar "3 commits selected", 3 highlighted rows; Summarize with AI → confirm dialog shows the routed provider (Mock B) → modal "Summarize 3 commits" shows `MOCK_B_REPLY`; mock server records exactly one request on B with `Bearer sk-test-b-12345` and a prompt containing all three commit subjects/diffs, and zero explain requests on A; selection persists after closing the modal. Screenshots `82-graph-multiselect.png`, `83-ai-explain-result.png`.
3. **Restructure dirty-tree guard** — with the untracked `wip-note.txt` present, Restructure with AI → confirm → error toast "Commit or stash working-directory changes before recomposing commits.", zero provider requests, no plan modal. (Proves AI is never called / history is never touched when validation fails.)
4. **Draft stash message** — WIP row context menu shows the new item; click → confirm → editable Stash form opens with `#df_message` prefilled to `stash: AI wip note` (drafted by mock A from the untracked file content — prompt asserted), 3 option checkboxes; submit runs real `git stash push` → `git stash list` contains `stash: AI wip note`, working tree clean, `wip-note.txt` captured. Screenshot `86-ai-stash-form.png`.
5. **Restructure with AI** — after reselecting the 3 commits (exact-subject row matching), Restructure with AI → confirm → provider A receives the recompose prompt (all selected commits + diffs); review modal shows 2 groups: AI's combined group (2 commit chips, title/summary `feat: combine beta and gamma`) and the backend-preserved omitted commit (`feat: add delta`, 1 chip, original message). Edit group 1 summary to `feat: combine beta and gamma (AI plan)`, click "Approve & Rewrite 2 Commits" → real interactive rebase through the release exe's `--atlas-rebase-helper`; `git log --format=%s` becomes `feat: add delta`, `feat: combine beta and gamma (AI plan)`, `feat: add alpha`, `chore: initial commit`; commit body contains the description; all files survive; working tree clean; pre-rewrite gamma is no longer an ancestor of HEAD; branch commit count 4; graph refreshes with the combined subject; selection bar clears (stale pre-rewrite selection removed). Screenshots `84-ai-recompose-plan.png`, `85-after-recompose.png`.
6. **Branch explain from Left Panel** — right-click local branch `feature/ai-demo` → "Summarize branch with AI" → confirm → modal "Summarize branch feature/ai-demo" with `MOCK_B_REPLY`; provider B request prompt contains `Branch: feature/ai-demo` and `Base: main` (auto base). Screenshot `87-branch-explain.png`.
7. **Agent Tideboard panel lifecycle** - creates a real agent run (branch `agent/ui-demo`, base `feature/ai-demo`, custom command = `tests/fake_agent` helper, setup command `echo UI_AGENT_SETUP_OK`), switches the Left Panel to Agent Tideboard; card renders branch `agent/ui-demo`, label, repo folder, live `RUNNING` status, and Review/Terminal/Restart/Stop/Push/PR/Remove buttons; live PTY buffer contains `READY`, `UI_AGENT_SETUP_OK`, and `BRANCH agent/ui-demo`; right-click → Remove session & worktree → confirm dialog → card disappears, worktree directory deleted, branch `agent/ui-demo` kept, current branch intact; returns panel to List mode. Screenshot `88-agents-panel.png`.
8. Final state screenshot `89-ai-flow-final.png`; script fails on any console/page error (0 observed) and reports AtlasGit working set (~30 MB).

Earlier release/debug evidence:
- `tools/tauri-flow.mjs` (run against the release binary with embedded frontend): graph load (12 rows), commit details + Tree toggle, staging `src/debug.ts` + commit `a36a92d test: commit from rust flow` (rows 12 → 13), branch `feature/rust-flow` via Command Palette, all 14 Preferences sections, mock AI provider save/test (earlier run verified `generate commit-message` → `feat: mock AI commit` and usage 1 request / 16 tokens; screenshot `73-rust-after-flow.png`). Caveat: the final AI step in that script uses a hard-coded old tab name for the repo path.
- `tools/tauri-conflict.mjs`: real merge conflict with 2 files, manual quick-accept, AI suggestion review → Apply → Save & Mark Resolved, Continue merge → merge commit `828d500`, clean tree; screenshots `74-rust-conflict-editor.png`, `75-rust-conflict-ai.png`, `76-rust-conflict-after.png`.
- Screenshots `70-rust-tauri-start.png`, `71-rust-tauri-repo.png`, `72-rust-prefs.png`, `77-rust-release-repo.png` (installed exe).

Automation notes learned during this pass:
- Confirm dialogs are `.modal[role=alertdialog]`; wait for the actual content modal with `.modal:not([role=alertdialog])` to avoid racing the closing confirm dialog.
- `innerText` reflects CSS `text-transform`, so the agent status pill reads `RUNNING`; match case-insensitively.
- Stash entries add internal snapshot commits whose subjects contain the base subject (e.g. `untracked files on ...: <sha> feat: add delta`); match graph rows by `.graph-msg-subject` exact text and keep stash snapshot rows out of multi-selection (`GraphView.tsx::stashInternal`).
- Native `rfd` dialogs cannot be automated; tests use `ATLAS_OPEN_PATH` and `window.atlas.*` for a few setup steps.

### 3. Legacy JavaScript test suite (not the shipped runtime)

The previous implementation's Vitest suite (`tests/unit/graph-diff.test.ts`, `tests/integration/git-*.test.ts`) and server tests (`server/test/server.test.ts`) remain in the tree for historical/reference checking of the Node team server. They are not evidence for the Rust backend; the Tauri app does not import them at runtime.

### 4. Packaging verification (final installer)

Command: `npx tauri build --bundles nsis` (release LTO build, NSIS current-user installer). The bundled app is the latest frontend + Rust backend (including AI catalog/recompose/stash, providers, agent restart guard and the GraphView stale-selection fix).

- The Windows installer is built locally with `npm run dist:win:exe` and written to `release/atlasgit_2.2.0_x64-setup.exe`.
- Release-app UI smoke in this pass (`tools/tauri-revise-smoke.mjs` against the rebuilt release exe with isolated data dir): toolbar → Revise on Top wizard showed commit preview + conflict heads-up for `a.txt`; real rebase paused in conflict editor with guide + deterministic suggestion; applying suggestions, auto-advancing to the next conflicted file, Save & Mark Resolved and Continue rebase completed; plain terminal opened a live Windows PowerShell session in the repository folder (`isTerminal`, status `running`, xterm rendered); Preferences ▸ Editor & In-App Terminal opened; **0 console/page errors**. Screenshots `.tmp/screenshots/90-revise-wizard.png`, `91-conflict-guide-suggestion.png`, `92-plain-terminal.png`.
- Earlier installer evidence (pre-rebase-pass build) remains valid for NSIS install/uninstall mechanics:
- Installers are build outputs and are never committed; see `THIRD_PARTY_NOTICES.md` for dependency licenses.
- Silent install (`/S` via `tools/verify-installer.ps1`) exit code 0 → `%LOCALAPPDATA%\AtlasGit\atlasgit.exe` (**8,557,568 bytes**) + `uninstall.exe` (**80,987 bytes**); Start Menu shortcut, Desktop shortcut and HKCU uninstall registry entry (`AtlasGit 1.0.0`, InstallLocation `%LOCALAPPDATA%\AtlasGit`) created; exe version info ProductName `AtlasGit`, FileVersion `1.0.0`.
- Installed-exe smoke test (`tools/verify-installer.ps1` launches the installed exe with isolated `ATLAS_DATA_DIR`, `ATLAS_OPEN_PATH=<smoke repo>` and WebView2 CDP port 9224; `tools/tauri-release-smoke.mjs` attaches): embedded production UI served from `http://tauri.localhost/`, title `AtlasGit`, tabs `Start` + `smoke-repo`, graph loaded 3 rows (WIP + 2 commits), **0 console/page errors**, installed `atlasgit.exe` working set **27.4 MB**; screenshot `.tmp/screenshots/77-rust-release-repo.png` (now captured from the installed build).
- Silent uninstall (`uninstall.exe /S`) exit code 0: `atlasgit.exe` removed, program directory removed, Start Menu and Desktop shortcuts removed, uninstall registry entries remaining **0**; an isolated user-data probe file was preserved (user data is not deleted by the silent uninstaller).
- No admin rights required (current-user install mode). Previous installer verification (earlier build) had the same outcomes with size 5,191,963 bytes; the numbers above supersede it.
- Note: `tools/tauri-release-smoke.mjs` counts `.branch-row` elements, but Left Panel rows use the `left-row` class in current markup; the `branches: 0` line in its output is a selector mismatch in the smoke script, not missing branches.

### 1.7.0 upgrade data-preservation verification

- The upgrade procedure is retained for future releases.
- `tools/verify-upgrade.ps1`: installed 1.6.0, seeded an isolated app-data dir with an AI/model provider (`ai:provider:upgrade-test`, `model-upgrade-x`, base URL), `ai.enabled=true`, active provider, `featureProviders.explain` routing, a provider config, an encrypted credential row, preference changes, a known repo and a custom locale file; upgraded silently (`/S /UPDATE`) to 1.7.0; relaunched 1.7.0 with the same data dir. Exit code 0, installed/registry version 1.7.0, **all seeded AI provider/model/token/config/preference data preserved**, `atlasgit-pre-upgrade.db` backup created with the provider row, custom locale preserved, and the real default `%APPDATA%\dev.atlasgit.desktop` file fingerprint unchanged. Result: `UPGRADE DATA PRESERVATION: PASS`.
- Rust test `store_upgrade_backs_up_and_preserves_ai_providers_tokens_and_preferences` additionally verifies the pre-upgrade snapshot plus DPAPI vault token decryption and preference/provider reload across the simulated 1.6.0 → 1.7.0 reopen.

## Manual test matrix (summary)

| Area | Scenario | Status |
|---|---|---|
| Repository | Open via launch path; tab restore | Verified in Tauri debug + release UI runs; native picker still manual |
| Graph | Load, decorations, select commit, WIP/stash rows, search/filter | Verified (Rust tests + release UI) |
| Graph multi-select | Shift range, Ctrl/Cmd toggle, explain, recompose, compare, cherry-pick, copy | Explain/recompose/compare verified in release UI; cherry-pick/copy wired and share tested Git commands |
| Staging | Stage/unstage file/hunk/line, discard, commit, amend | File-level stage/unstage/commit verified (Rust + UI); hunk/line UI + discard still manual |
| Branches | Create/checkout/rename/delete/merge/rebase/cherry-pick/revert/reset | create/checkout/merge+continue verified; recompose/rename/delete/cherry-pick/revert/reset wired with real Git but not individually UI-automated |
| History edit | Interactive rebase (AI recompose), Gitflow start/finish/abort | Restructure via interactive rebase verified (Rust + release UI) including helper messages; Gitflow not runtime-tested |
| Remotes | add/fetch/pull/push/prune/delete remote branch | Implemented via Git CLI; live network/auth not tested |
| Conflicts | Manual quick accepts, manual output, AI suggestion, binary, merge/rebase flows | Merge conflict manual + AI verified end-to-end; paused-recompose conflict continue wired but not automated |
| AI | Provider catalog, custom presets, routing, commit message, composer, recompose, explain commit/multi/branch/working/review/changelog, PR text, stash message, custom, conflict suggestion, usage | Catalog/routing/explain/recompose/stash/branch verified in release UI; all other prompts + composer + usage verified via Rust mock tests; live providers/Anthropic/Azure/Ollama HTTP branches pending |
| Providers | GitHub/GitLab/Bitbucket Cloud+DC/Azure DevOps/Jira/Trello | Bitbucket Cloud/DC + Azure verified against mock HTTP servers; GitHub/GitLab/Jira/Trello implemented, live + Rust mock tests pending |
| Team | Configure, register/login, teams/members/shared repo groups/policies/audit/analytics, SSO | Rust client + optional Node server present; not exercised end-to-end in this pass |
| Agents | Detect, create session/worktree, PTY I/O, resize, stop/restart/remove, review | Custom-command agent verified end-to-end (Rust + release UI panel/card/cleanup); vendor CLIs not installed; UI Start modal not clicked in script |
| Installer | Install, launch, shortcuts, uninstall | See packaging section above |

## How to run

```powershell
# Rust backend tests (12 test functions + 2 helper binaries)
cargo test --manifest-path src-tauri\Cargo.toml

# Frontend typecheck / build
npm run typecheck
npm run build:renderer

# Release exe without installer (embeds dist/)
npx tauri build --no-bundle

# Release installer (NSIS, current-user)
npx tauri build --bundles nsis

# Release UI flow (requires built release exe + disposable repo with commits alpha/beta/gamma/delta + untracked file)
powershell -NoProfile -ExecutionPolicy Bypass -File tools\run-ai-ui-flow.ps1

# Dev run (Tauri + Vite)
npm run dev
```
