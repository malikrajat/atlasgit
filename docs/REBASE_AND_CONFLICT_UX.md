# Rebase & Conflict Resolution — Plain-Language Workflow

This pass makes history rewriting and merge-conflict resolution easier to understand and safer to operate while keeping every feature free (no account, trial, pro or subscription gate).

## 1. "Revise on Top" — plain-language rebase

Git's "rebase current onto X" is presented as **Revise on Top of Another Branch**:

1. **Wording everywhere** — branch/tag context menus, the toolbar Branch menu and Command Palette use:
   - `Revise current on top of <branch> (rebase)…`
   - `Review & revise commits from here (interactive rebase)…`
   - `Revise Current Branch on Top of Another Branch (Rebase)…`
2. **Guided wizard (`openRebaseWizard`, modal `rebase` mode `wizard`)**:
   - Choose the branch/revision to put your commits on top of (local branches first, then remote-tracking branches; tags are pre-filled when opened from a tag).
   - Live preview from the new backend command **`getRebasePreview`**:
     - current branch and target branch/commit,
     - commits that will be replayed (oldest first: SHA, subject, author, date),
     - `alreadyUpToDate` / `fastForward` / `unrelatedHistories` guidance,
     - **conflict prediction** using `git merge-tree --write-tree --name-only` (Git 2.38+). If that command is unavailable or fails, the wizard shows a friendly "conflict prediction unavailable" note instead of failing.
   - Optional **Review each commit before applying (interactive)** opens the step-by-step plan with the target branch passed through as `onto`, so the plan is replayed *on top of* the selected target.
   - Normal apply runs real `git rebase <target>`; if conflicts occur the wizard closes, opens the first conflicted file in the Merge Tool and shows guidance. **Abort** restores the pre-rebase state.
3. **Interactive plan wording** — actions are shown with explanations:
   - `Keep commit (pick)`, `Keep, edit message (reword)`, `Pause here to edit files (edit)`,
   - `Combine with previous — keep both messages (squash)`, `Fold into previous — drop this message (fixup)`, `Remove this commit (drop)`.
   - Invalid plans (no commits kept, first commit squash/fixup, empty reword) are blocked with clear validation errors; merge conflicts pause the rebase and can be continued/skipped/aborted from the operation card or Merge Tool.
4. **Drop commit** — `dropCommitAction` removes one commit by replaying the remaining commits through the interactive-rebase helper. Root commits and commits not on the current branch are rejected with an explanation instead of a crash.
5. **Backend fallbacks** — `get_rebase_preview` validates targets (`Invalid target…`, `Target branch or revision not found`, no commits yet, detached HEAD warnings), never mutates the working tree, and degrades optional probes (`merge-base` exit 1, `merge-tree` exit 128/errors) to warnings.

## 2. Conflict resolution — easier and explainable

### Backend (`src-tauri/src/git/conflict.rs`)

- **`getConflictFile` enrichment**:
  - Clean labels: `Current (branch)` / `Incoming (branch)` with short SHA + subject; base label `Base (common ancestor)`; rebase labels explain direction (`Current (target being rebased onto, <sha>)` / `Incoming (your commit on <branch>)`).
  - `operationKind`, `currentBranch`, `incomingBranch`, `existsBase/ours/theirs`, `workingExists`, `summary`.
  - Each conflict segment gets a deterministic **`suggestion`**: `{ choice, label, reason, confidence: high|medium|low }`.
- **Suggestion rules (`suggest_conflict`)**:
  - `high` (safe to auto-apply): sides identical; one side unchanged from base; whitespace-only difference.
  - `medium` (advisory only): one side is a line-subsequence superset of the other; add/add with no base lines → `both (review)`.
  - `low` (manual): delete-vs-modify and genuinely divergent edits — never auto-chosen.
- **`autoResolveConflicts(strategy)`**:
  - `safe`: applies only `high`-confidence suggestions. Files with remaining ambiguous blocks are written as a **partial** resolution with markers intact and left un-staged; files with no remaining conflicts are written and staged. Files with no obvious blocks are skipped with a reason. Binary files are skipped.
  - `ours` / `theirs` / `both`: explicit bulk resolution of every block (staged); binary files support `ours`/`theirs` (invalid choices rejected).
  - Returns `{ strategy, resolved[], skipped[], failed[] }`; every per-file error is isolated so one bad file does not abort the rest.
- **Hardening**: invalid binary choices are rejected (`resolve_binary_conflict`), unknown strategies are rejected, and files that already have a clean working copy but are still unmerged in the index can be staged safely.

### Merge Tool UI (`src/renderer/components/ConflictEditor.tsx`)

- **Guide bar** (toggleable) with three plain steps and a legend for **A Current / B Base / C Incoming**.
- **Per-block suggestions** with confidence, reason and `Apply suggestion`; **`Apply all suggestions (N)`**; batch actions **Keep current / Take incoming / Keep both for all remaining** (output-only until save).
- **Plain button names**: `Keep current`, `Take incoming`, `Keep both`, `Use base` with keyboard shortcuts: `Alt+Left/Right` moves between blocks; `Alt+1/2/3/4` accepts Current/Incoming/Both/Base on the active block when focus is outside the editor.
- **Conflicted-file navigation** (`1 / N files`) with previous/next arrows, progress badges, missing-side badges (`Deleted on current/incoming side`), `Reset to conflict blocks`, reload, and explicit `Continue <operation>` when all conflicted files are resolved.
- **Binary conflict view** explains why and offers `Keep Current Version`, `Keep Incoming Version`, and `Use Base Version` (when present) with no writes until chosen.
- **AI Auto-resolve** remains approval-only (suggestion preview → `Apply to Output` → explicit `Save & Mark Resolved`). When AI is unavailable/fails it suggests using the deterministic suggestions or comparing panels.
- **Save & Mark Resolved** blocks while markers remain or blocks are unresolved, reports remaining files, and points to `Continue <operation>` when none remain. All failures show the Git error plus an actionable hint.

### Right panel & operation cards

- Operation card title/explanation in plain language, e.g. for rebase: `Replaying the commits of <branch> on top of <onto> · Step X of Y`; merge/cherry-pick/revert show their commit/branch context.
- Buttons: `Resolve conflicts (N)`, `Continue <operation>`, `Skip commit` / `Skip`, `Abort <operation>` (confirm explains consequences), and **`Resolve obvious blocks`** on the Conflicted Files section.
- `Mark All Resolved` now only stages files without markers and reports/opens the first file that still needs work (never silently pretends success).

## 3. Error handling, fallbacks and resilience

- **Backend IPC panic guard** — `atlas_call` wraps dispatch in `catch_unwind`; an internal panic returns a friendly error (`AtlasGit backend hit an internal error…`) instead of crashing the app.
- **Global actionable hints** — `gitErrorHint()` maps common Git failures (conflicts, `index.lock`, non-fast-forward, auth/permission, missing upstream, not a repo, nothing to commit, missing Git executable, hooks, already exists) to a `Tip:` appended to error toasts while preserving the raw error.
- **Global UI safety net** — `AppErrorBoundary` shows a recoverable fallback UI; `unhandledrejection` and uncaught renderer errors become toasts instead of silent failures.
- **AI changelog bug fixed** — the commit-details AI changelog button now checks AI readiness and asks for send confirmation *before* calling the provider (it previously sent first and checked in the catch block).
- **Defensive async flows** — abort/continue/skip, auto-resolve, drop commit, terminal creation and maintenance actions wrap calls in try/catch with specific messages and leave repositories untouched on failure.
- **Fallback behavior** — conflict prediction unavailable → note; AI unavailable → deterministic suggestions; merge-tree/merge-base failures → preview still works; terminal shell missing → configurable shell path with explicit error; unknown targets → friendly errors.

## 4. Additional features in this pass

| Area | Change |
|---|---|
| In-app terminal | Plain interactive shell tabs (`createTerminal`) in the repository folder, per-repository terminal sets, New Terminal button, stop/restart/close tab (never deletes files). Agent Tideboard runs remain separate worktree-backed run terminals. |
| Terminal preferences | Terminal shell is honored for plain shells (and non-Windows agent shells); terminal font size, editor tab size/insert-spaces wired to the editor. New Preferences category **Editor & In-App Terminal**. |
| Notifications | `Notification Position` preference (bottom-right/left, top-right/left) with CSS placement. |
| Status bar | Optional **Radar summary** showing local WIP count, clickable to Radar. |
| Repo menu / palette | Repository info (path, git dirs, Git version, object format, worktrees, config, remotes) and `git gc` / `git fsck` maintenance commands with output. Background maintenance still runs safe `git gc --auto`. |
| Clone | Partial clone filters (`blob:none`, `tree:0`, `blob:limit=1m`) and `--recurse-submodules` option. |
| Tags/commits/branches | Tag annotation editing, tag fast-forward/merge/rebase/revert, annotated tag context, compare branch with current, create PR from branch, drop commit, single-commit AI recompose. |
| Lane map/diff | Branch-head jump, dirty/operation dot on repository tabs, diff word-wrap toggle. |
| Reopen tabs on launch | `rememberTabs` preference now actually controls whether tabs are restored at startup. |

## 5. Automated verification added

| Test | Coverage |
|---|---|
| `tests/conflict_rebase_flow.rs` (5 tests) | suggestion heuristics; `get_rebase_preview` steps/predicted conflicts/fast-forward/up-to-date/detached/invalid target; rich conflict file labels/suggestions; safe partial auto-resolve + explicit ours + merge continue; rebase conflict → resolve incoming → continue; engine dispatch `getRebasePreview`, `autoResolveConflicts`, `getRepoInfo`, `runMaintenance`. |
| `tests/agent_sessions.rs` (new test) | real ConPTY shell in repository folder, git command I/O, restart, safe removal that keeps `.git` and files. |

## 6. Release-app verification

The release binary and NSIS installer are rebuilt from the current tree with `npm run dist:win:exe`.

`tools/tauri-revise-smoke.mjs` ran against the rebuilt `atlasgit.exe` with an isolated data directory and a disposable two-file conflict repo: wizard preview showed `feat: feature edit` and predicted `a.txt` conflict; real rebase paused; guide + suggestion rendered; Apply suggestion → Save & Mark Resolved auto-opened the second conflicted file → resolved → Continue rebase completed; graph restored with the rebased commit; New Terminal opened a running PowerShell shell in the repository folder with xterm rendered; Preferences ▸ Editor & In-App Terminal opened; **0 console/page errors**. Screenshots: `.tmp/screenshots/90-revise-wizard.png`, `91-conflict-guide-suggestion.png`, `92-plain-terminal.png`.

Not individually click-through-tested in the release UI: tag/commit context additions, drop commit button, clone partial filters, notification corner positions, Radar status toggle, repo info/gc/fsck menu entries (all compile and build; relevant backends covered by Rust tests).
