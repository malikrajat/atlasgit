# AtlasGit Priority Roadmap — Phased Implementation Plan

**Companion to:** [docs/COMPARISON_GITCOMET.md](COMPARISON_GITCOMET.md)
**Created:** 2026-12-27
**Purpose:** Turn the comparison findings into an ordered, selectable implementation backlog so work can be invoked at phase, sub-phase or single-point granularity.

This file is a planning document. Nothing in it is implemented yet unless explicitly marked otherwise. When a phase is requested, implement only the selected point(s), follow the repository's originality rules in [CONTRIBUTING.md](../CONTRIBUTING.md), and run the verification gates listed for that point.

---

## 0. How to use this roadmap

### 0.1 How to call work

Each work item has a stable ID such as `1.2.3`. IDs never renumber when an item is skipped or deferred.

Example requests:

- `Start Phase 1` — implement every non-skipped item in Phase 1 in dependency order.
- `Start Phase 1, sub-phase 1.1` — implement `1.1.1`, `1.1.2`, and so on.
- `Start Phase 1, sub-phase 1.1, point 1.1.1` — implement only that work item.
- `Start 1.4.1 and 1.4.2; skip 1.4.4` — selected items only.
- `Show plan for 2.1` — inspect scope, files and acceptance criteria without editing code.
- `Mark 1.1.6 deferred` / `Skip 3.2.3` — record the decision in section 8.

When a request starts, first read the chosen item's **Current state**, **Target state**, **Implement**, and **Acceptance criteria** sections, then inspect the live files because line numbers and code will have changed since this document was written.

### 0.2 Priority model

Priorities are ordered by **end-user pain relieved × product-growth value ÷ implementation risk**. The score is directional, not a promise of exact effort.

| Field | Meaning |
| --- | --- |
| **User impact** | How directly the change helps an everyday Git user on common or painful tasks. |
| **Growth impact** | How much it improves trust, review quality, word-of-mouth, differentiation or distribution. |
| **Effort** | **S** ≤ 1 dev-day, **M** 2–4 dev-days, **L** 5–10 dev-days, **XL** > 10 dev-days or external dependency. |
| **Risk** | Technical or product risk: **Low / Medium / High**. |
| **Depends on** | Work that should land first; a dependency is not a hard technical lock unless marked **Hard**. |
| **Decision** | `[ ] Pick`, `[ ] Defer`, `[ ] Skip` — filled in after review. |

### 0.3 Phases at a glance

| Phase | Theme | Primary user outcome | Primary growth outcome | Approx. effort | Decision |
| --- | --- | --- | --- | --- | --- |
| **Phase 1** | Trust, conflict and rebase essentials | Tools stop feeling half-wired; hard merges and history rewrites become safer and smoother | Higher trust, fewer support issues, stronger "best free Git client" story | L–XL | [ ] Pick / [ ] Defer / [ ] Skip |
| **Phase 2** | Everyday UX parity and visible polish | Reading diffs, managing worktrees/files and using external tools feels modern | Review screenshots and demos compete visually with the best clients | XL | [ ] Pick / [ ] Defer / [ ] Skip |
| **Phase 3** | Scale, platform, ecosystem and new bets | Faster on huge repositories, broader platforms, deeper integrations, first-of-kind workflows | New markets, enterprise credibility and capabilities competitors do not have | XL+ | [ ] Pick / [ ] Defer / [ ] Skip |

### 0.4 Global implementation rules

1. **Original implementation only.** Do not copy competitor code, UI strings, icons, CSS, screenshots, docs or assets. Use public Git behavior and observed functional requirements, then write AtlasGit's own design, copy and code. Add dependencies only with OSI-approved licences and update `THIRD_PARTY_NOTICES.md`.
2. **Real Git engine.** Every mutation must still go through `src-tauri/src/git/runner.rs` with argument arrays, no shell, timeout handling and friendly errors. Never fake success in the renderer.
3. **Local-first and safe by default.** No new account, telemetry or cloud requirement. Network access only for features the user configured. Destructive operations need confirmation and, where feasible, an undo path.
4. **Preference honesty.** If a preference exists, either make it work or remove/disable it with clear copy. No UI toggle that stores a value without effect.
5. **No silent data loss.** Never overwrite uncommitted work in a repository, worktree or submodule without an explicit user choice. Prefer stash/branch/keep/leave options over force.
6. **Keyboard parity.** New drag-and-drop interactions need keyboard-accessible equivalents and visible focus states.
7. **Every point ships with tests.** Backend behavior needs Rust tests under `src-tauri/tests/`; pure frontend logic needs Vitest tests; user-facing flows need either Playwright/WebDriver/WebView2 automation when available or a documented manual verification checklist.
8. **Provenance gate.** Run `npm run typecheck`, `npm run build:renderer`, `npm test` and `npm run check:provenance` before considering any point done. Also run `cargo fmt --check` and `cargo clippy --all-targets -- -D warnings` for Rust changes.

---

## Phase 1 — Trust, conflict and rebase essentials

**Why this phase first:** the comparison found visible trust gaps in existing AtlasGit features (a stored-but-unwired submodule preference, a crowded Conflict Studio layout, and rebase/merge editors that lack the fluid mechanics users expect). These are not new product bets; they make what we already advertise feel solid, reduce frustration and produce screenshots worth sharing. They also help every later phase because they exercise the same Git engine, tests and UI components.

**Phase 1 before → after**

| Area | Before | After |
| --- | --- | --- |
| Submodules | Basic manual list/add/update actions; auto-refresh preference stored but not executed; no push safety | Submodules follow pointer moves automatically when safe, block risky moves with clear choices, warn before unpublished submodule commits, and show useful pointer details |
| Conflict Studio | Good explanations and AI, but guide text can overlap, right rail is crowded, panes are not row-aligned, no per-decision undo | Clean responsive layout, decluttered operation mode, aligned three-way rows, two-way mode, split/join, manual alignment, decision undo and opt-in auto-solve |
| Rebase | Guided wizard is strong, but reordering uses arrows, no autosquash, no combined squash preview, no interactive cherry-pick | Wizard plus drag/keyboard plan editing, autosquash, combined squash-message preview, dedicated squash-range and interactive cherry-pick |

**Phase 1 exit criteria**

- [ ] Every Phase 1 point marked Pick meets its acceptance criteria.
- [ ] New Rust tests and UI flow scripts pass; packaged Windows build is smoke-tested on a disposable repository with real conflicts, rebase and a submodule.
- [ ] `REBASE_AND_CONFLICT_UX.md`, `CAPABILITIES.md`, `KNOWN_LIMITATIONS.md` and `CHANGELOG.md` are updated; any unimplemented preference is removed or clearly disabled.
- [ ] Fresh screenshots at 1366×768, 1600×900 and 1920×1080 show no overlapping controls in Conflict Studio or rebase dialogs.
- [ ] `npm run check:provenance` passes with no competitor copy/assets added.

### 1.1 Submodule correctness, safety and automatic tracking

**Sub-phase before → after**

| Before | After |
| --- | --- |
| Submodule actions are manual; `keepSubmodulesUpToDate` is stored in prefs/Gitflow config but no Git operation reads it; risky pointer updates and unpushed submodule commits have no guard | A real submodule maintenance pipeline runs after relevant Git operations, follows moved pointers only when safe, protects local work, checks push completeness and shows pointer changes clearly |

**Recommended implementation order:** `1.1.1` → `1.1.3` → `1.1.2` → `1.1.4` → `1.1.5` → `1.1.6`.

#### 1.1.1 Wire `keepSubmodulesUpToDate` to real Git operations

- **Priority:** P0 · **User impact:** High · **Growth impact:** High (trust) · **Effort:** M · **Risk:** Medium
- **Depends on:** none
- **Current state:** `src-tauri/src/defaults.rs` and `src/renderer/components/Preferences.tsx` expose `keepSubmodulesUpToDate`; `src-tauri/src/git/gitflow.rs` reads/writes it only as Gitflow config; no checkout/pull/merge/rebase path calls `git submodule update`. Submodule actions live in `src-tauri/src/git/advanced.rs::submodule_action`; mutations funnel through `GitEngine::mutate` in `src-tauri/src/git/engine.rs`. Snapshot parsing is in `repository.rs::parse_submodule_config`.
- **Target state:** When the preference is enabled (and Git's own `submodule.recurse` is not enabled), supported operations refresh initialized first-level submodules to their recorded commits after the operation completes. Paused operations (conflicts, edit stop) do not move submodules until continued. Dirty submodules are never overwritten; a notice tells the user which stayed put. When the preference is off, behavior remains unchanged.
- **Implement:**
  - **Backend:** add a submodule-maintenance helper module or functions (e.g. in `src-tauri/src/git/advanced.rs`) that lists initialized first-level submodules, compares old/new recorded SHAs, checks for dirty tracked files and runs `git -C <submodule> ...`/`git submodule update --init -- <path>` with argument arrays. Read the active profile preference through `self.store`/`GitEngine`.
  - Hook it into the successful completion path of `mutate` (or explicit per-command callbacks) for operations that move submodule pointers: `checkout`, `merge`, `pull`, `rebase`, `runInteractiveRebase`, `cherryPick`, `revert`, `reset`, `stashApply`/`stashBranch`, `continueOperation`, and Gitflow finish/update when applicable. Do **not** run while `snap["operation"]["kind"]` is non-null or when conflicts exist.
  - Return/emit a structured maintenance result (updated paths, skipped paths + reason) so the renderer can toast it. Add a log/diagnostic event for failures without failing the parent Git operation.
  - **Frontend/IPC:** surface a concise success toast like "Submodules updated: 2" or a warning toast listing skipped dirty submodules; add an "Update submodules now" action if not already reachable from the Submodules header.
  - **Tests:** unit/integration test with a parent repo + local file-protocol submodule: enable pref, checkout/merge a commit that changes the gitlink, assert submodule HEAD moves; disable pref, assert it does not; dirty-submodule case stays put and reports skip; paused rebase/merge case does not move until continue.
  - **Docs:** update `CAPABILITIES.md` and `GIT_OPERATIONS.md`; keep preference hint accurate.
- **Acceptance criteria:**
  - [ ] Preference on: clean first-level submodule synchronizes after checkout/pull/merge/reset/stash-apply/continue without a separate manual step.
  - [ ] Preference off: no automatic submodule mutation occurs.
  - [ ] Paused conflict/rebase never moves submodules mid-operation.
  - [ ] Dirty/unreadable submodule is skipped, not overwritten, and reported to the user.
  - [ ] `submodule.recurse=true` is respected (do not double-run Git's own recursion).
- **Skip/defer note:** If the team prefers not to automate pointer movement yet, at minimum implement the dirty guard in `1.1.3` and remove the misleading preference copy until this point lands.

#### 1.1.2 Automatic pointer following with opt-out

- **Priority:** P0 · **User impact:** High · **Growth impact:** High · **Effort:** M · **Risk:** Medium
- **Depends on:** `1.1.1` (shares helper), `1.1.3` for dirty-submodule choices
- **Current state:** Snapshot records `sha` and status from `git submodule status --recursive` but does not compare previous vs new recorded commits or auto-move checkouts. Worktree heavy use of submodules often leaves checkouts stale.
- **Target state:** After successful operations listed in `1.1.1`, any first-level submodule whose recorded commit moved is checked out to the new commit only when its working copy was previously on the old recorded commit and is clean. Users can turn this off with a new preference ("Move submodules to their recorded commits after checkouts and merges", default on). Dirty or independently-moved submodules stay where they are with a short explanatory notice.
- **Implement:**
  - Backend: capture pre-operation gitlink SHAs from `get_repo_snapshot`/`git ls-files -s` or `submodule status`; after success compare with post-operation recorded SHAs and current submodule HEAD. Move only matching clean ones.
  - New preference key + defaults + Preferences UI row under repository/change-tracking settings; do not overload `keepSubmodulesUpToDate` silently — either make this the detailed behavior of that preference or introduce a separate clearly named key with migration docs.
  - Handle nested submodules conservatively: only first-level automatically; `--recursive` manual update remains available.
  - **Tests:** old→new pointer move; independent commit in submodule not overwritten; dirty submodule skipped; opt-out works; nested submodule left to Git.
- **Acceptance criteria:**
  - [ ] Clean submodule that tracks the old recorded commit advances to the new recorded commit after supported operations.
  - [ ] A submodule with local commits/checkout elsewhere is not forcibly moved.
  - [ ] Opt-out preference stops automatic moves and is documented.
  - [ ] Notice explains any skipped submodule in plain language.
- **Skip/defer note:** Can ship after `1.1.1` if you want only "refresh on demand" first.

#### 1.1.3 Dirty-submodule guard and explicit update choices

- **Priority:** P0 · **User impact:** High · **Growth impact:** Medium–High (prevents data loss complaints) · **Effort:** M · **Risk:** Medium
- **Depends on:** `1.1.1`
- **Current state:** Update/deinit/remove actions call Git directly with no preflight inspection of uncommitted tracked changes or detached commits not reachable from a branch/tag. Git may refuse with raw error or — for deinit/remove — could remove working files.
- **Target state:** Before any action that moves or removes a submodule checkout (update to recorded commit, deinit, remove submodule, discard pointer, automatic follow in `1.1.2`), AtlasGit inspects the submodule:
  - Clean or only untracked files: proceed (untracked files stay; never silently delete).
  - Uncommitted tracked changes: offer **Stash and continue**, **Save on a branch and continue**, or **Leave checkout as is** (cancel/keep).
  - Detached commit not contained in a branch/tag and not recorded by parent: offer **Keep on a branch** before moving.
  - If stash/update fails, restore the stash where possible and report clearly.
- **Implement:**
  - **Backend:** new IPC helpers like `inspectSubmoduleWork` (returns dirty tracked/untracked, HEAD, detached/unreferenced status, branches containing HEAD) and guarded operations that accept a `workPolicy: 'abort' | 'stash' | 'branch' | 'leave'`; run stash/branch creation inside submodule with clear generated messages; never use `--force` without an explicit user choice.
  - **Frontend:** reusable modal (`CustomModals`/`DialogHost`) showing submodule path, branch/detached SHA, changed file count and choices; use it from manual submodule update/deinit and auto-follow notices.
  - **Tests:** clean update; dirty tracked changes require choice; untracked file preserved; stash restore on failure; detached commit saved to branch before update; no prompt on clean submodule.
- **Acceptance criteria:**
  - [ ] No submodule update/deinit/remove can silently discard tracked working changes.
  - [ ] Stash/branch choices produce real Git state and clear follow-up text.
  - [ ] Untracked files are never deleted by an update.
  - [ ] Failures leave the user with an actionable message and, where possible, original work restored.
- **Skip/defer note:** At minimum implement for manual submodule update/deinit first; automatic follow can skip when dirty without a dialog.

#### 1.1.4 Push guard for unpublished submodule commits

- **Priority:** P1 · **User impact:** High for teams using submodules · **Growth impact:** Medium · **Effort:** L · **Risk:** Medium–High
- **Depends on:** `1.1.1`, `1.1.3`
- **Current state:** `push_branch` sends the parent push without checking whether referenced submodule commits exist on the submodule remote. Teams can publish a parent commit pointing at an unavailable submodule SHA.
- **Target state:** Before a push that would publish a new gitlink, AtlasGit checks first-level initialized submodules whose recorded commits are not contained in any remote-tracking branch/tag known to be on a remote. If any are missing, the push stops and offers **Push submodule first** (push its containing branch to its configured upstream, then retry parent push) or **Push anyway**. If the check itself fails (e.g. no submodule remote info), the parent push proceeds with a note rather than blocking unexpectedly.
- **Implement:**
  - Backend: collect commits being pushed (use `git rev-list <remote>/<branch>..<branch>` and/or ancestry checks), find gitlinks in those trees; for each submodule, resolve containing branch and upstream; check reachability in submodule remote-tracking refs; return structured report.
  - Push actions in `engine.rs`/renderer (`actions.ts::pushActiveRepo`, push menu, Gitflow push) need an options path for "push submodule first"; if submodule push fails, abort parent push. Do not handle `push.recurseSubmodules=only` silently: detect and explain before push.
  - UI: modal listing submodule, commit SHA/subject, suggested branch/remote; "Push submodule first" primary; "Push anyway" secondary; show progress results.
  - **Tests:** parent commit with new submodule commit missing on remote (local bare remotes) triggers guard; pushing submodule first makes parent push succeed; already-published SHA passes; detached submodule can push containing branch if it has one, otherwise explain; check failure does not block.
- **Acceptance criteria:**
  - [ ] Parent never silently publishes a submodule SHA that no configured remote has, unless user chooses "Push anyway".
  - [ ] "Push submodule first" sequence is atomic from the user's view: failure stops parent push.
  - [ ] Works for normal push and push after commit; document coverage for Gitflow/tags if not covered in first pass.
  - [ ] Clear message when submodule is detached without a containing branch.
- **Skip/defer note:** Useful for teams with submodules; can be deferred if single-user/local-first users are the priority.

#### 1.1.5 Submodule details and pointer-diff presentation

- **Priority:** P1 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** none (parallel with 1.1.1)
- **Current state:** `SubmoduleInfo` exposes path/name/url/branch/sha/status. Left sidebar lists them with update/sync/deinit actions; changed gitlink rows appear as ordinary files with no dedicated pointer summary.
- **Target state:** Selecting a submodule shows recorded commit, checked-out commit, branch/detached state, dirty/untracked count and status badge. A changed gitlink in Committed/Working diffs renders a card: old SHA → new SHA, branch name if resolvable, short subject links, "Open submodule", "Update to recorded commit", "Open in new tab" and "Discard pointer change" (guarded by `1.1.3`). When a commit diff includes submodule content changes and the submodule object is locally available, show a lazy inner diff summary (added/removed files) without making it mandatory.
- **Implement:**
  - Enrich snapshot `SubmoduleInfo` with `recordedSha`, `checkedOutSha`, `headMode` (branch/detached), `dirty`, `untracked`, `aheadBehind`, `initialized`. Keep `git submodule status` parsing backward-compatible.
  - Add diff source kind `gitlink` or detection in `getDiff` for mode `160000`; render a `SubmoduleDiffCard` in `DiffView.tsx`; enrich `LeftPanel.tsx` detail/notes and `RightPanel` context menu.
  - Inner diff: backend IPC `getSubmoduleDiff` bounded by timeout/object availability; only on demand.
  - **Tests:** snapshot parser cases (uninitialized, different commit, dirty); gitlink diff returns old/new SHAs; UI card actions gated correctly; missing submodule object does not crash.
- **Acceptance criteria:**
  - [ ] Selecting a submodule shows recorded vs checked-out commit and status without opening a terminal.
  - [ ] A gitlink change shows a readable card with old/new commit and actions.
  - [ ] Inner diff failure/availability falls back gracefully.
  - [ ] No regressions to normal submodule list/open/add actions.
- **Skip/defer note:** High visual payoff for low risk; good candidate if you only pick one submodule presentation point.

#### 1.1.6 Record submodule commit in parent when committing inside a submodule

- **Priority:** P2 · **User impact:** Medium (specialist workflow) · **Growth impact:** Medium · **Effort:** L · **Risk:** Medium–High
- **Depends on:** `1.1.1`, `1.1.4`
- **Current state:** Opening an initialized submodule as its own repo path lets the user commit there, but the parent repository pointer change must be committed separately.
- **Target state:** When the submodule checkout is open in its own tab, the commit form offers **Also record in parent** (default off or remembered per preference). If enabled, after the submodule commit succeeds, create a parent commit that updates only the submodule gitlink (`git commit --only -- <submodule-path>`) with a user-editable parent message defaulting to a clear "Update submodule..." sentence. For **Commit & Push**, push submodule first, then parent. Never record on amend. Show a clear error and preserve state if the parent commit fails.
- **Implement:**
  - Backend: detect whether repo path is a submodule of an initialized parent worktree (via `.git` file/gitdir `config` `core.worktree` or `git rev-parse --show-superproject-working-tree`); add `commit` option or separate `commitSubmoduleAndParent` IPC; stage only the gitlink path in parent; keep parent identity/hooks/no-verify semantics; push ordering helper.
  - Frontend: detect parent relationship when opening submodule; show option in `RightPanel` commit form; add parent-message field; commit-push flow updates; tests.
  - **Tests:** parent pointer-only commit; staged parent files remain staged; parent push failure/retry; amend does not record parent; detached submodule commit works.
- **Acceptance criteria:**
  - [ ] Optional parent commit contains only the updated gitlink and chosen message.
  - [ ] Unrelated staged parent changes are not included.
  - [ ] Commit & Push publishes submodule before parent and surfaces retry guidance if it fails.
  - [ ] Clear UI copy explains when the option is unavailable (amend, no parent, parent busy).
- **Skip/defer note:** Advanced workflow; safe to defer until basic submodule safety ships.

### 1.2 Conflict Studio layout and interaction fixes

**Sub-phase before → after**

| Before | After |
| --- | --- |
| Guide text can collide across columns at common window sizes; right rail shows operation card + conflict list + commit form + competing abort buttons; decision changes cannot be undone individually | Guide is readable at all widths, operation mode focuses on resolving/finishing the operation, and users can undo/redo individual block decisions with keyboard support |

#### 1.2.1 Fix guide bar overflow and make Conflict Studio responsive

- **Priority:** P0 · **User impact:** Very high (visible defect on the flagship hard-workflow screen) · **Growth impact:** Very high (demo/screenshot quality) · **Effort:** S–M · **Risk:** Low
- **Depends on:** none
- **Current state:** `ConflictEditor.tsx` renders `.conflict-guide` with three `.cg-step` items plus `.cg-keys`; `styles.css` uses `grid-template-columns: repeat(auto-fit, minmax(230px, 1fr))` and small font sizes. At 1600×900 the checked packaged-build capture shows step text colliding/running across adjacent columns and visually crowding the panes below.
- **Target state:** Guide is a real responsive component: each step is contained in its own readable column/row, no text overlaps or clips at 1366×768, 1440×900, 1600×900, 1920×1080 or high zoom; the shortcut line wraps independently; the guide can be collapsed and its state remembered. Copy is shortened to actionable phrases without losing meaning.
- **Implement:**
  - Rework markup/classes in `ConflictEditor.tsx`: give each step a bounded card or list item, separate shortcut row, optional "Hide guide" control in header (existing Guide button toggles).
  - CSS in `styles.css`: use `grid-template-columns: repeat(3, minmax(0, 1fr))` on wide screens with `overflow-wrap:anywhere`, stack to one column below a breakpoint; remove fixed-height assumptions; enforce `min-width:0`; check the global CSS layers that currently override `.conflict-guide` repeatedly (there are several duplicated rule blocks in `styles.css`).
  - Capture/automated layout checks at target viewport sizes; verify no horizontal overflow and no overlap with `.conflict-top` or `.conflict-panes`.
  - **Tests:** visual smoke via Playwright/WebView2 script; computed-overflow assertions or screenshot diffs; manual checklist at 125% and 150% app zoom.
- **Acceptance criteria:**
  - [ ] No text overlaps across columns at 1366×768 or 1600×900.
  - [ ] All three steps and shortcuts remain legible at 100%, 125% and 150% UI zoom.
  - [ ] Guide toggle persists during the session; layout does not shift the panes unexpectedly.
  - [ ] Existing guide copy/shortcut behavior still works.
- **Skip/defer note:** Do not skip — this is the highest visibility defect found in the review.

#### 1.2.2 Declutter the right rail during an active Git operation

- **Priority:** P0 · **User impact:** High · **Growth impact:** High (calmer flagship screen) · **Effort:** S–M · **Risk:** Low–Medium
- **Depends on:** none
- **Current state:** During merge/rebase/cherry-pick, `RightPanel.tsx` shows the operation card with Resolve/Continue/Skip/Abort, then conflicted files, then the full commit form and another Abort action near the bottom. The screenshot shows duplicate red Abort controls and the commit form competing with conflict resolution in a narrow column.
- **Target state:** During an in-progress operation the right rail prioritizes the operation: one clear status card with progress/step, one primary resolve/continue action, one secondary skip, one Abort with confirmation; commit form is hidden or replaced by a compact "Resolve conflicts to continue" placeholder until the operation finishes; duplicate Abort merged; AI review/commit buttons not competing. After the operation, the normal commit form returns with state preserved.
- **Implement:**
  - In `RightPanel.tsx`, branch layout on `snap.operation.kind`; extract operation block into a dedicated component if useful. Avoid losing user draft summary/description when hiding form (preserve state in store or local state during operation).
  - Remove duplicate operation actions; keep one Abort in operation card. Use distinct button hierarchy (primary accent for Continue when enabled, outline/danger for Abort).
  - Update CSS for operation cards in `styles.css`; check other operation types (rebase step banner, bisect, cherry-pick).
  - **Tests:** component-level state test for commit-form preservation; UI flow captures for merge/rebase/cherry-pick operation states; ensure buttons still wired.
- **Acceptance criteria:**
  - [ ] During an operation, only one Abort control and one primary Continue/Skip grouping are visible.
  - [ ] Commit form is hidden/disabled with a clear reason until operation completion; draft text is not lost.
  - [ ] After resolution/abort, commit form and normal sections restore.
  - [ ] Operation controls remain keyboard reachable and clearly labelled.
- **Skip/defer note:** Low effort, high polish; recommended with `1.2.1`.

#### 1.2.3 Per-block undo/redo and single-block reset in Conflict Studio

- **Priority:** P1 · **User impact:** High · **Growth impact:** Medium · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** `1.2.1` (layout stable for added controls)
- **Current state:** `ConflictEditor.tsx` stores `segments`, `output`, `manual`; accepting a block overwrites resolved lines; the only recovery is "Reset to conflict blocks", which discards every choice and manual edit in the file.
- **Target state:** Users can undo/redo individual block decisions and manual output edits within the current file session without losing unrelated choices. Each conflict block has a small "Reset block" action; Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z work inside the conflict session when focus is in the resolver (not while typing in output editor unless using the editor's own undo). Clearing manual edits does not silently discard them without confirmation if significant.
- **Implement:**
  - Introduce a bounded history stack (e.g., 50 states) in `ConflictEditor.tsx` capturing `{ segments, output, manual }`; push on accept, apply suggestion, batch apply, reset, save? Save can remain outside undo or push if reload; avoid unbounded memory in large files (share unchanged line arrays).
  - Use Immutable-style segment copies or compact diffs; add `Reset block` to block card; add Undo/Redo buttons to output head with disabled states; wire keyboard only when resolver focus is active and not in editable controls; keep existing Alt shortcuts.
  - Preserve history across AI suggestion apply if output changes? At least allow undo after Apply to Output; keep AI preview state.
  - **Tests:** Vitest/unit for reducer logic if extracted; WebView2 flow: accept 2 blocks, undo one, redo, reset one block, edit output, reset file; verify no data written until Save.
- **Acceptance criteria:**
  - [ ] Undo reverses one block decision without disturbing other blocks or manual edits where possible.
  - [ ] Redo restores the decision; history clears when file reloads/closes.
  - [ ] Reset block only affects that block; reset file still resets all after confirmation if manual edits exist.
  - [ ] Save still refuses markers/unresolved blocks as before.
- **Skip/defer note:** Per-block reset alone is a small subset if full history is deferred.

#### 1.2.4 Conflict Studio keyboard, focus and accessibility polish

- **Priority:** P1 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** S–M · **Risk:** Low
- **Depends on:** `1.2.1`, `1.2.3`
- **Current state:** Shortcuts Alt+arrows and Alt+1..4 exist, but active block is a clickable card with `role=button`, focus order through many controls is long, status changes are not announced, and toolbar/guide collide at zoom.
- **Target state:** Consistent focus order (header actions → panes → block list → output), visible focus rings, aria-live status for "conflict X of Y resolved" and save errors, shortcuts work with focus in block list, guide hides automatically if requested, screen-reader labels on badge/icon buttons, and a keyboard-only full resolution flow.
- **Implement:**
  - Audit `ConflictEditor.tsx` controls for `aria-label`, `aria-pressed`, `aria-current`, `aria-live="polite"` summary; ensure active block scrolls into view if navigated by keyboard; prevent Alt shortcuts from firing inside CodeMirror/inputs/selects.
  - Add focus-within styles in CSS; test with keyboard only and WebView2 accessibility snapshot where possible; check color contrast of suggestion/status badges.
  - **Tests:** manual keyboard matrix; automated focus/order test if harness supports; ensure existing shortcuts unchanged.
- **Acceptance criteria:**
  - [ ] A file with multiple conflicts can be fully navigated and resolved using only keyboard.
  - [ ] Status announcements fire on block resolution and save errors.
  - [ ] No shortcut fires while typing in Output or inputs.
  - [ ] Focus ring visible on every interactive control in dark and light themes.
- **Skip/defer note:** Can defer ARIA enhancements but keep shortcut regression tests.

### 1.3 Conflict resolver mechanics parity

**Sub-phase before → after**

| Before | After |
| --- | --- |
| Three independent code panes and an output editor; no row alignment, two-way view, split/join, manual alignment or on-open auto-solve | A true three-way merge editor with aligned rows, two-way/unresolved views, split/join, manual alignment, opt-in automatic unambiguous resolution and specialised non-text views |

#### 1.3.1 Row-aligned three-way source view with synchronized scrolling

- **Priority:** P0 · **User impact:** Very high · **Growth impact:** High · **Effort:** L · **Risk:** Medium
- **Depends on:** `1.2.1`
- **Current state:** `ConflictEditor.tsx` renders three `CodePanel` components with independent scroll; lines are not aligned between Current, Base and Incoming. Backend `get_conflict_file` returns three full strings plus marker segments, not an aligned projection.
- **Target state:** Current, Base and Incoming columns align matching lines across all three columns and highlight the conflict regions; a single vertical scroll keeps columns synchronized (optional horizontal scroll per column); long unchanged regions collapse/fold; plain marker fallback still works if alignment cannot be computed. Use a real diff/merge algorithm, not visual guessing.
- **Implement:**
  - Backend: add a projection in `src-tauri/src/git/conflict.rs` (or a new pure module) that consumes index stages 1/2/3 and returns aligned rows `{ ours?, base?, theirs?, kind, conflictIndex }`, plus conflict block boundaries. Reuse a standard line-diff/merge algorithm available in Rust dependencies or implement a tested LCS/Myers alignment; keep row payload memory bounded. Add IPC `getConflictFile` field `alignedRows` (optional for backward compatibility) and cache per file load.
  - Frontend: new `ThreeWayMergeView` in `ConflictEditor.tsx` (or split component) renders CSS grid rows with synchronized virtualized scroll for large files; preserve syntax language detection; highlight altered spans/words where available; keep current line selection/keyboard navigation working.
  - **Tests:** Rust alignment unit tests for identical/one-side/changed/add-delete/whitespace cases; UI snapshot/scroll sync tests; large-file performance check (e.g. 5k-line conflict) and memory bound; fallback when backend unavailable.
- **Acceptance criteria:**
  - [ ] Same source line appears on the same visual row across columns in conflict and context regions.
  - [ ] Scrolling one source column scrolls all three; horizontal overflow stays contained.
  - [ ] Conflict highlights match block list; clicking block scrolls sources to that region if not already visible.
  - [ ] Marker-only files still open and resolve.
  - [ ] Large file rendering stays responsive (virtualized rows; no full DOM per line).
- **Skip/defer note:** This is the largest Phase 1 UI point; can ship after layout/undo if time is constrained. Do not fake alignment with fixed line numbers.

#### 1.3.2 Two-way mode, hide-resolved and unresolved overview column

- **Priority:** P1 · **User impact:** High · **Growth impact:** Medium · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** `1.3.1` (for aligned rows; can be built against row model)
- **Current state:** Always shows all three source panes and all blocks; no two-way view, no hide-resolved, no overview marker column.
- **Target state:** Toolbar toggle cycles Three-way / Two-way (Current+Incoming with base context available on demand), "Hide resolved regions" toggle removes resolved conflict blocks from the source view (without changing output), and a slim overview column beside the scrollbar marks unresolved conflicts and lets the user click to jump. Keyboard shortcuts for next/previous unresolved block.
- **Implement:**
  - Add view mode state in `ConflictEditor.tsx`; derive visible rows from aligned row model; avoid changing underlying output when hiding rows. Keep active block selection synchronized.
  - Overview column: compute row-height ratio or use scrollbar track markers; click scrolls to block; `Shift+F3`/`Shift+F2` or existing shortcut extension jumps unresolved. Ensure it works with virtualized scroll.
  - **Tests:** UI flow for toggling modes, resolving a block removes marker from overview, hidden resolved rows restore when toggled off, shortcuts work outside inputs.
- **Acceptance criteria:**
  - [ ] Two-way and three-way views switch without losing edits/selections.
  - [ ] Hide-resolved only affects display; Save content is unchanged.
  - [ ] Overview markers reflect unresolved count and scroll/jump correctly.
  - [ ] Next/previous unresolved shortcuts work alongside existing Alt+arrow shortcuts.
- **Skip/defer note:** Two-way toggle is optional if aligned three-way is clear; overview column is high-value for long files.

#### 1.3.3 Split and join conflict blocks

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium (power-user credibility) · **Effort:** L · **Risk:** Medium
- **Depends on:** `1.3.1`
- **Current state:** Conflict blocks are fixed as parsed from marker segments; users cannot split a large block or merge adjacent blocks.
- **Target state:** In a conflict block card, "Split…" opens a mini line chooser to split the block into two logical blocks (using underlying ours/base/theirs lines), and "Join with next/previous" combines adjacent conflict blocks with their intervening context; output and markers update deterministically; undo covers split/join via `1.2.3`.
- **Implement:**
  - Backend or pure frontend transformation on segment model; define exact semantics when base absent/add-add; preserve original per-line slices; block IDs stable for undo/redo and session.
  - UI controls only shown when operation is valid (e.g., adjacent blocks with context); preview before apply if risky; update suggestions per new block (re-run deterministic suggestion heuristics).
  - **Tests:** unit tests for split boundary cases, join with base/without base, nested markers not supported but preserved; UI flow split → resolve halves → save; undo restores original block.
- **Acceptance criteria:**
  - [ ] Split creates two independently resolvable blocks with correct source lines.
  - [ ] Join combines only chosen adjacent blocks and keeps context lines.
  - [ ] Serialization still blocks saving markers; undo/redo works.
  - [ ] Unsupported edge cases (binary, malformed markers) keep Split/Join disabled with explanation.
- **Skip/defer note:** Valuable for complex conflicts; can defer to later without blocking baseline.

#### 1.3.4 Manual line alignment and clear alignments

- **Priority:** P2 · **User impact:** Medium (rare hard conflicts) · **Growth impact:** Medium · **Effort:** L · **Risk:** Medium
- **Depends on:** `1.3.1`
- **Current state:** No way to correct automatic alignment when large moves mislead diff rows.
- **Target state:** Users can select one or more lines in two/three panes and align them to the same visual row (e.g. click "Align selected lines" or shortcut), with a visible alignment marker; "Clear all alignments" restores automatic alignment; alignments persist for the current file session and never alter file content unless chosen through normal accept actions.
- **Implement:**
  - Extend aligned-row model to accept manual alignment anchors (row index/source line IDs) from renderer or backend; deterministic mapping with conflict boundaries preserved. Persist manual alignments in component state while file open; reset on reload with warning if dirty.
  - UI affordances: line selection in source columns (click/shift-click), toolbar action and keyboard shortcut (define original AtlasGit shortcut, document in guide/Prefs); disable in two-way if not applicable or map to available columns.
  - **Tests:** alignment changes row pairing without dropping/duplicating lines; conflict ranges recalculate; clearing restores default; output serialization unchanged; undo support if model stored in history.
- **Acceptance criteria:**
  - [ ] Manual alignment successfully pairs chosen lines and visibly marks them.
  - [ ] Clear restores automatic alignment for the whole file.
  - [ ] Alignment cannot lose lines or change saved output by itself.
  - [ ] Works with undo/redo and file reset.
- **Skip/defer note:** Advanced nicety; safe to defer. Do not implement with ambiguous data-loss edge cases.

#### 1.3.5 Opt-in automatic unambiguous resolution on file open

- **Priority:** P1 · **User impact:** High · **Growth impact:** High (feels smart, less busywork) · **Effort:** M · **Risk:** Medium
- **Depends on:** `1.1.3` not needed; `1.2.3` undo recommended
- **Current state:** Deterministic `suggest_conflict` in `conflict.rs` already flags high-confidence rules and `autoResolveConflicts('safe')` exists, but Conflict Studio requires manual "Apply all suggestions"/"Resolve obvious blocks" and does not run the safe pass on open.
- **Target state:** A preference (default on, with clear description and per-file indicator) lets Conflict Studio pre-apply only high-confidence deterministic resolutions when opening a conflicted file, leaving ambiguous blocks untouched; displays a banner/summary "Auto-resolved 2 of 3 blocks; 1 needs your decision. Undo auto-resolve" with one-click undo; nothing is written to disk or staged until Save & Mark Resolved as before. Users can disable auto-resolve in Preferences. Partial resolution writes remain safe.
- **Implement:**
  - Reuse `suggest_conflict` / `safe` rules; do not auto-resolve medium/low confidence; apply in renderer state on load (`ConflictEditor.tsx`) or backend `getConflictFile` option; record undo snapshot before auto-apply; expose "Auto-resolved X of Y" summary and "Show me" on remaining block.
  - Add preference `autoResolveObviousConflicts` default true? Consider default false for existing users? Recommendation: default true because output isn't written until save and Undo exists; document. Add team policy? no.
  - Add test quantifying categories; UI smoke flows auto-resolved file save and undo; ensure manual edit mode semantics still consistent (auto-resolve counts as choices not manual text; editing output switches to manual as before).
  - **Tests:** unit tests for only-high selection; file with no high confidence unchanged; undo restores unresolved markers in state; save path unchanged for partial/complete; preference off yields old behavior.
- **Acceptance criteria:**
  - [ ] Only high-confidence, unambiguous blocks are pre-resolved.
  - [ ] Banner states count and offers Undo; ambiguous blocks remain highlighted.
  - [ ] No disk/index mutation before Save & Mark Resolved.
  - [ ] Preference off disables behavior; existing tests updated.
- **Skip/defer note:** If trust concerns dominate, default preference off while shipping the capability; still high-value.

#### 1.3.6 Specialised binary, keep-or-delete and add/add conflict views

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** `1.2.2` optional
- **Current state:** Binary conflicts have a dedicated card with Keep Current/Incoming/Base. Text conflict cards use missing-side labels and marker snippets for keep/delete and add/add cases but do not have purpose-built layouts.
- **Target state:** Dedicated compact cards: binary shows file type/size (and image preview if `2.1.1` exists), keep/delete shows "deleted on current / modified on incoming" with clear Keep Existing / Accept Deletion choices; add/add shows both additions side-by-side with Keep Both / Current / Incoming and no fake base marker. All preserve existing safety and explicit save.
- **Implement:**
  - Backend classify conflict shape (`binary`, `keepDelete`, `addAdd`, `text`) with existsBase/ours/theirs, sizes, modes; extend `get_conflict_file`.
  - Frontend cards in `ConflictEditor.tsx`; wire choices to existing `resolve_binary_conflict`/resolve segment paths; keep output editor for text.
  - **Tests:** backend classification fixtures; UI flows for each shape; ensure missing file save creates/deletes correctly and never marks resolved while markers remain.
- **Acceptance criteria:**
  - [ ] Each special conflict type has a clear purpose-built view and explicit choices.
  - [ ] No fake common-ancestor content shown for add/add.
  - [ ] Existing binary resolution tests still pass; new UI states have accessible labels.
- **Skip/defer note:** Binary is already usable; text special cases can wait.

### 1.4 Rebase and history rewrite editor upgrade

**Sub-phase before → after**

| Before | After |
| --- | --- |
| Guided wizard preview and arrow-based interactive plan exist; no drag, autosquash, combined message preview, squash range or interactive cherry-pick | The plan editor feels direct and fast while preserving plain-language guidance, validation and AI recomposition |

#### 1.4.1 Drag-to-reorder commits with keyboard and touch-friendly fallback

- **Priority:** P0 · **User impact:** High · **Growth impact:** High (demo-friendly flagship interaction) · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** none
- **Current state:** `InteractiveRebaseModal` in `CustomModals.tsx` reorders steps via up/down arrow buttons (`move(idx, dir)`). Works but feels slow for long plans.
- **Target state:** Drag handle on each commit row reorders with pointer; a floating row preview/offset shows drop position; auto-scroll near list edges; keyboard alternatives remain: focus a row, Alt+Up/Down (or existing accessible buttons) moves it; screen-reader announcements of new position; invalid actions (e.g., first item cannot squash) still prevented after move; reordering is undoable within modal (Ctrl+Z optional) and never mutates repo until Apply.
- **Implement:**
  - Replace/augment `modal-list` in `CustomModals.tsx` with HTML5 pointer-event drag-and-drop (or library only if already present; avoid new heavy dependency if possible). Use stable SHA ordering; preserve scroll position; add drag handle only; buttons remain for accessibility/small screens.
  - Extract pure `reorderSteps(steps, from, to)` logic into testable helper; keep validation intact; add drag-preview CSS in `styles.css`.
  - **Tests:** Vitest unit for reorder/validation; UI flow drag 3 commits, verify order applied through real rebase (mock or packaged smoke); keyboard-only reorder; ensure arrow buttons still work for users who prefer them.
- **Acceptance criteria:**
  - [ ] Pointer drag reorders commits with clear drop indicator and no accidental text selection.
  - [ ] Keyboard and button reorder still work and focus stays stable.
  - [ ] Invalid first-commit squash/fixup still blocked; no repo changes before Apply.
  - [ ] Long lists autoscroll and remain responsive.
- **Skip/defer note:** Keep arrow buttons; drag can be dropped if you want to stay minimal, but it is a high-visibility improvement.

#### 1.4.2 Autosquash detection and toggle

- **Priority:** P1 · **User impact:** High for iterative developers (fixup/squash workflows) · **Growth impact:** Medium–High · **Effort:** M · **Risk:** Medium
- **Depends on:** `1.4.1` (plan UI)
- **Current state:** `get_interactive_rebase_plan` returns subjects; UI defaults all steps to `pick`; users must manually find `fixup!`/`squash!` commits and set actions/reorder. Backend supports `fixup`/`squash` actions and combined messages.
- **Target state:** Plan offers an **Autosquash** toggle (default on when matching commits exist) that groups commits whose subject starts with `fixup!`, `squash!` or `amend!` with the matching earlier target commit (Git convention; define behavior for unmatched prefix and multiple candidates deterministically). Matching rows visually nest under their target; user can turn toggle off to restore original order/actions; manual changes after toggle respected on Apply; warning if target missing/ambiguous; works with `get_interactive_rebase_plan`/`run_interactive_rebase` without calling `git rebase --autosquash` blindly (use explicit validated plan).
- **Implement:**
  - Add pure Rust or TypeScript helper for grouping (stable, tested); prefer shared/canonical logic in backend returning suggested steps + `autosquashGroups` metadata, while UI can toggle. Need support `amend!`? Git autosquash supports `amend!`; if backend cannot apply amend semantics (replace message/content), map to `fixup` + maybe reword preview? Be honest: implement `fixup!`/`squash!` first, treat `amend!` as fixup with message edit if feasible or document unsupported.
  - UI: toggle, grouped rows with connector, original index indicator, action badges; if user toggles on after edits, re-derive from original subjects/SHAs; if user toggles off, restore pre-toggle snapshot; preserve user-reworded messages where possible.
  - **Tests:** grouping unit cases (near/far target, multiple fixups, unmatched, reordered targets, squash message order); integration real repo with `fixup!` commits applying to rewritten history; toggle off no change; conflicts pause/continue.
- **Acceptance criteria:**
  - [ ] `fixup!` and `squash!` commits auto-group with the right target when toggle on.
  - [ ] Toggle off restores original plan; manual reorder/action edits are preserved or clearly reset with notice.
  - [ ] Unmatched prefixes get an explanation and remain normal commits.
  - [ ] Applied plan matches preview and pauses normally on conflicts.
- **Skip/defer note:** Very useful; `amend!` can be explicitly deferred with copy.

#### 1.4.3 Combined squash-message preview and editor

- **Priority:** P1 · **User impact:** High for clean history workflows · **Growth impact:** Medium–High · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** `1.4.1`, `1.4.2`
- **Current state:** `run_interactive_rebase` combines squashed commit messages (`group_squash_bodies`) and feeds them through the helper, but the plan modal shows only per-step reword text fields; users cannot preview/edit the final combined message before running.
- **Target state:** When a squash run exists, a grouped "Combined message" panel shows the resulting message exactly as Git will use it (base message + squash bodies, honoring reword edits), editable before apply; edits persist until plan changes invalidate the suggestion (warn/re-seed when group membership changes, matching safe behavior); fixup doesn't contribute message; apply sends explicit combined message; preview updates live as actions/reorder change.
- **Implement:**
  - Backend: extend `InteractiveRebaseStep`/plan with optional combined message for squash groups (or group-level `combinedMessage` map keyed by first commit SHA); update `run_interactive_rebase` to use explicit group message when valid, fallback to existing concatenation; validate stale group keys and reject clearly.
  - Frontend: derive preview from original messages (plan response needs bodies; extend `get_interactive_rebase_plan` to return full bodies or fetch on demand) + current reword edits; textarea; re-seed on membership change with toast; persisted only in modal state.
  - **Tests:** Rust integration: squash two commits with custom combined message, assert final commit message exact; membership change invalidates; fixup+reword precedence; UI preview matches applied header.
- **Acceptance criteria:**
  - [ ] Preview shows the exact final message before Apply.
  - [ ] Edited combined message is applied exactly (subject/body/trailers preserved).
  - [ ] Reordering, adding/removing squashed commits or reword edits refreshes preview and warns before discarding manual edits.
  - [ ] Empty message blocked with validation.
- **Skip/defer note:** Best paired with `1.4.2`; high quality-of-life win.

#### 1.4.4 Dedicated squash-range action from commit selection

- **Priority:** P2 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** `1.4.3`
- **Current state:** Multi-selection in `GraphView.tsx` offers compare, cherry-pick, AI restructure and interactive rebase links; no one-click "Squash N commits".
- **Target state:** Selecting a contiguous range of local commits on the current branch opens a compact Squash dialog: preview list, combined message prefilled/editable with live preview, target base warning (root/merge/detached/upstream), conflict explanation, and Apply via the same rebase engine (`pick` oldest + `squash` rest or equivalent `fixup` with explicit combined message). Disabled/explained when selection not contiguous, includes merge commits/root or not on current branch; conflicts pause and use Conflict Studio/Continue.
- **Implement:**
  - Add action to `GraphView.tsx` selection bar/context menu and `actions.ts`; reuse plan builder/executor; ensure `InteractiveRebaseStep` supports explicit combined message from `1.4.3`.
  - Modal state and validations; progress/toast; conflict handling opens Conflict Editor and Continue; undo journal records rebase normally.
  - **Tests:** backend test for squash range (including single commit range); Vitest validation; UI flow on disposable repo; conflict case; root/merge rejection.
- **Acceptance criteria:**
  - [ ] Valid contiguous range can be squashed into one commit with chosen message.
  - [ ] Preview and final message match; original commits become unreachable as expected with undo available.
  - [ ] Invalid ranges are disabled with clear reasons; conflicts pause safely.
  - [ ] Works with selected commit range from graph and history labels if applicable.
- **Skip/defer note:** Convenience wrapper; can skip if interactive plan covers needs.

#### 1.4.5 Interactive multi-commit cherry-pick mode

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `1.4.1`, `1.4.2`/`1.4.3` for shared editor
- **Current state:** `GraphView.tsx` "Cherry-pick N commits" calls `cherryPickAction(chrono)` directly with no plan editor; conflicts pause normally.
- **Target state:** "Cherry-pick selected commits…" opens a plan editor listing selected commits oldest-first (or user order if reorder supported) with actions adjusted for cherry-pick: pick / reword / drop; squash/fixup only if contiguous semantics are supported by the executor (otherwise hide and explain); preview conflicts? optional; apply uses existing cherry-pick or temporary branch/rebase path; conflict pauses use existing Continue/Skip/Abort; no push automatically. Keep one-click "Cherry-pick N commits" fast path available.
- **Implement:**
  - Backend: add plan support for cherry-pick sequence (either loop `git cherry-pick` with reword via `-e`/message file or create temporary branch/rebase plan then reset current? Prefer real `git cherry-pick --no-commit`/commit or `git sequencer`; validate exact behavior for rewording and drop). Simpler safe scope: editable order + pick/reword/drop with per-commit validation and conflict pause; document squash unsupported.
  - Frontend: reuse `InteractiveRebaseModal` layout in cherry-pick mode or new component; graph action; validation; progress; conflict integration.
  - **Tests:** Rust integration for pick/reword/drop order, conflicts pause/continue/skip, detached/current branch guard; UI flow.
- **Acceptance criteria:**
  - [ ] Users can review order, drop commits and reword selected commits before cherry-picking.
  - [ ] Existing one-click cherry-pick path remains.
  - [ ] Conflicts pause and resume via existing operation controls; no automatic push.
  - [ ] Unsupported actions are hidden/disabled with explanation.
- **Skip/defer note:** Nice power feature; can defer beyond Phase 1 if scope is tight.

#### 1.4.6 Rebase-guard and preview refinements

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** wizard/rebase existing code
- **Current state:** Wizard previews conflicts for target merge-tree; `run_interactive_rebase` validates actions/duplicates; root commit reword/drop are rejected; merge commits in range behavior is not surfaced well before running; AI recompose restricts merges.
- **Target state:** Before any rebase plan runs, show explicit blockers/warnings for merge commits in range, detached HEAD, branch checked out in another worktree, dirty working tree, upstream/remote status (force-push reminder), root commit edits, and whether `--rebase-merges` is unsupported. Optionally call `git merge-tree` sequentially for per-step conflict probabilities in plan preview (if cheap/available), and explain fallback when Git < 2.38. Ensure `--rebase-merges` not silently loses merge topology; maybe disable/hide or document.
- **Implement:**
  - Backend validation helper returning `blockers[]` / `warnings[]` for plan; reuse `resolve_commit`, `merge-base`, `merge-tree`, worktree branch lock check (parse `git worktree list --porcelain` matches branch). Extend `run_interactive_rebase` to reject/guard `--rebase-merges` cases consistently or add explicit unsupported message.
  - Frontend show in wizard and interactive modal; block Apply on true blockers; allow confirmation on force-push warning; tests for each condition.
- **Acceptance criteria:**
  - [ ] Merge commits, detached/other-worktree checkout, dirty tree and root-edit limitations are explained before apply.
  - [ ] Per-step preview failures degrade gracefully without blocking preview.
  - [ ] No silent history loss for merge topology; behavior matches Git semantics.
- **Skip/defer note:** Good safety polish; can be trimmed to blockers only.

### 1.5 Phase 1 verification and release gate

#### 1.5.1 Automated coverage for Phase 1

- **Priority:** P0 · **Effort:** M · **Depends on:** all picked Phase 1 points
- **Work:** add/extend Rust tests (`src-tauri/tests/conflict_rebase_flow.rs`, new submodule test file using temp repos + local file remotes, IPC dispatch tests), Vitest pure helper tests (rebase plan grouping/combined message, conflict reducer/undo), UI automation scripts (`tools/doctor` or existing Playwright-over-WebView2 patterns) for Conflict Studio layout, undo, auto-solve, submodule update/push guard, drag reorder, autosquash, squash range, cherry-pick plan. Ensure tests do not depend on network or installed GPG.
- **Acceptance:** new suite passes locally and in CI; no flaky timing sleeps where events can be awaited; test fixtures not committed as user data under `.tmp`.

#### 1.5.2 Documentation, changelog and limitation accuracy

- **Priority:** P0 · **Effort:** S–M · **Depends on:** picked Phase 1 points
- **Work:** update `docs/CAPABILITIES.md`, `docs/REBASE_AND_CONFLICT_UX.md`, `docs/GIT_OPERATIONS.md`, `docs/KNOWN_LIMITATIONS.md`, `CHANGELOG.md`, relevant README bullets. State exactly what is verified vs implemented. Remove obsolete "not runtime-tested" lines only where new tests cover them.
- **Acceptance:** no preference remains advertised without effect; docs names/commands match UI; `npm run check:provenance` passes.

#### 1.5.3 Packaged app smoke and visual evidence

- **Priority:** P0 · **Effort:** S–M · **Depends on:** `1.5.1`, `1.5.2`
- **Work:** rebuild packaged release (`npm run dist:win:exe` or current equivalent), run disposable-repo smoke covering conflict layout at three viewport sizes, auto-solve + undo, split/join/align, drag/autosquash squash-message apply, cherry-pick plan, submodule follow/dirty guard/push guard, cleanup; capture fresh screenshots for release notes/site.
- **Acceptance:** 0 console/page errors in automated flows; no overlap visually; release artifacts updated; notes mention verification scope honestly.

---

## Phase 2 — Everyday UX parity and visible product lift

**Why this phase second:** after trust issues, the biggest gap is how modern the daily review surface feels. GitComet's biggest perceived advantages are diff readability (image/Markdown/Difftastic/marker map/scroll-all-files), deep worktree integration, file explorer, LFS and keyboard/navigation ergonomics. Delivering these lifts screenshots, reviews and daily usefulness without changing AtlasGit's identity. Phase 2 assumes Phase 1 conflict/rebase mechanics exist for some integration points, but most points can start independently.

**Phase 2 before → after**

| Area | Before | After |
| --- | --- | --- |
| Diff inspection | Text-only unified/split diff, basic search/hunk nav, no images/Markdown/closing unchanged/scroll-all-files | Rich review surface: text, image, Markdown/Mermaid previews, collapse unchanged, continuous file stream, marker map, regex search, optional structural diff |
| Worktrees | Functional CRUD/list in sidebar, minimal integration with tabs/history/other worktrees | Branch-to-worktree flow, grouped tabs/sorting/badges, cross-worktree visibility, branch updates and shared fetch/name behavior |
| Files/editor | Save/delete primitives and CodeMirror editor without workspace explorer or file operation history | Explorer tree, file management with undo, documents area, autosave/disk-conflict handling |
| LFS / external tools | Basic LFS commands; no CLI mergetool mode | Integrated LFS status/diffs/locks/push safety; headless mergetool/difftool and setup/uninstall commands |
| Workflow ergonomics | Some missing convenience actions, signature verification always on, no hidden-ref controls, no nav timeline or shortcut sheet | Push-up-to-here, update branch without checkout, signature verification preference, hidden-ref settings, Back/Forward, shortcut cheat sheet |

**Phase 2 exit criteria**

- [ ] Picked items meet acceptance criteria with tests and packaged smoke.
- [ ] Main review screens have polished empty/loading/error states at typical sizes.
- [ ] New settings documented and persisted per profile/layout as appropriate.
- [ ] No new dependency violates licence/provenance rules; third-party notices updated.
- [ ] Performance does not regress noticeably on a medium repo (measure open/scroll/diff time before/after).

### 2.1 Diff reading experience

**Sub-phase before → after:** plain line diff → a complete review canvas for code, images, documents and structured changes.

#### 2.1.1 Image preview for working/committed files and image diffs

- **Priority:** P0 for Phase 2 · **User impact:** High (design/frontend/docs workflows) · **Growth impact:** High (visually impressive demos) · **Effort:** L · **Risk:** Medium
- **Depends on:** none
- **Current state:** `DiffView.tsx` detects binary changes but only offers discard; `getDiff` returns binary metadata; no image viewer. No dedicated image preview in editor.
- **Target state:** Opening PNG/JPEG/GIF/WebP/BMP/ICO/SVG etc. shows image preview with zoom (Fit, 100%, +/- steps), pan, dimensions/size metadata and checkerboard toggle. For diffs with both sides images: default side-by-side old/new linked zoom/pan, with Swipe and Transparency modes (slider; keyboard arrows), on-demand loading. Added/deleted shows one image with label. Missing/oversized/corrupt falls back to clear metadata card. No new binary write path.
- **Implement:**
  - **Backend:** add `getImageBlob`/`getFilePreview` IPC returning bounded bytes/data URL or temp file path safely inside data dir, with MIME detection by extension + magic bytes, size caps and path containment; support `worktree`, `staged` (index blob), `commit`/range revs; reuse `getFileAtRevision` style refs; protect against huge files and SVG script execution (render `<img>` with sanitized/blob URL; strict CSP).
  - **Frontend:** new `ImageViewer` component used by `DiffView.tsx` and `FileEditorView`; CSS for checkerboard, swipe slider, transparency blend; pointer/wheel/touch pan/zoom; keyboard shortcuts; reduced-motion behavior; preserve diff toolbar actions.
  - **Tests:** backend MIME/path/size/rev tests; Vitest view-state calculations; Playwright/WebView2 flows with generated PNG/SVG fixtures; CSP test no inline script from SVG executes; large image cap fallback.
- **Acceptance criteria:**
  - [ ] Image files and image diffs render without leaving the app.
  - [ ] Side-by-side/swipe/transparency and zoom/pan work with keyboard/mouse.
  - [ ] History/working/staged revisions resolve correctly; deleted/added images labelled.
  - [ ] Oversized/invalid/binary fallback is graceful and bounded; SVG cannot run repository scripts.
- **Skip/defer note:** Can ship side-by-side first (`2.1.1`) and swipe/transparency as follow-up if scope is large.

#### 2.1.2 Rendered Markdown preview and Mermaid diagrams

- **Priority:** P1 · **User impact:** High (docs, PR text, changelogs) · **Growth impact:** High · **Effort:** L · **Risk:** Medium
- **Depends on:** none (image embedding can reuse `2.1.1` later)
- **Current state:** `MarkdownView.tsx` renders PR/issue/wiki Markdown with custom parser; `DiffView.tsx` shows raw `.md` diff text; no Mermaid renderer; repository Markdown files open in text editor only.
- **Target state:** Markdown files in diff/preview/editor have Preview | Source toggle (in diff, preview toggle preserves raw diff mode). Renders common Markdown + safe HTML subset + tables + links + images (local relative via safe blob resolver, remote obeying user preference) and `mermaid` fenced blocks as diagrams with zoom/pan/code toggle; syntax highlighting stays in source. Unsafe HTML stripped/sanitized; no remote script loading; CSP unchanged. Mermaid is optional dependency with licence notice; if omitted, show readable code block + "diagram preview unavailable".
- **Implement:**
  - Evaluate a safe Markdown parser/sanitizer and Mermaid bundle (or lazy-loaded chunk) for licence/size; add to `THIRD_PARTY_NOTICES.md` and `package.json`; lazy-load renderer only when preview opened.
  - Backend/helper for relative repo images: resolve path against file directory + revision, serve through safe preview handler or blob map; block path traversal/symlinks.
  - UI: extend `MarkdownView.tsx`/new `DocumentPreview`; integrate into `DiffView.tsx` toolbar and `SubViews` file viewer; preserve scroll/position when toggling source↔preview where practical; raw diff navigation shortcuts disabled/explained in preview.
  - **Tests:** parser/sanitizer unit tests (XSS payloads, relative links/images), Mermaid render smoke, screenshot at viewport, PR/issue Markdown regressions; CSP check.
- **Acceptance criteria:**
  - [ ] Markdown diff/source/preview toggle works for files and commits.
  - [ ] Safe HTML/tables/code/links render; scripts/event handlers stripped; path traversal blocked.
  - [ ] Mermaid code blocks render diagrams with zoom/pan and code fallback; failure shows source, not blank.
  - [ ] Existing PR/issue Markdown rendering remains intact; bundle loads lazily.
- **Skip/defer note:** Mermaid can be a separate later point; Markdown preview core is high value.

#### 2.1.3 Collapse unchanged regions and continuous all-files diff stream

- **Priority:** P1 · **User impact:** High on large commits/PRs · **Growth impact:** Medium–High · **Effort:** M–L · **Risk:** Medium
- **Depends on:** none
- **Current state:** Diffs are per-file with Git hunks only; no "collapse unchanged lines" within a hunk beyond Git default context? (check live code) and no continuous scroll through every file in a commit/comparison.
- **Target state:** Diff toolbar offers Changed lines / Context toggle (expand context around changes, show unchanged between hunks compactly) and "Scroll through all files" mode that renders all files in one virtualized stream with sticky file headers, per-file language/layout/context controls, and section collapse. Clicking file list scrolls to section; staging/line actions work inside stream. Large commits load lazily with cancellation and visible placeholders; per-file error isolation.
- **Implement:**
  - Frontend state/model for diff stream (new store slice or `DiffView` container) with virtualized sections; backend parallel/batched diff fetch with cancellation if needed (existing `getDiff` per file; batch IPC for list). Respect file size/line limits; lazy mount only visible sections ± buffer.
  - Collapse unchanged: derive from hunks/context or fetch full file content for expanded view; avoid extra Git calls per line. Preserve line-number semantics for stage patch generation; line staging only for loaded files.
  - **Tests:** UI flow across multi-file commit; scroll perf benchmark fixture (e.g., 200 files); stage single line in stream; error file doesn't break stream; cancellation on tab switch.
- **Acceptance criteria:**
  - [ ] All files in a commit/range can be reviewed in one scroll view with per-file controls.
  - [ ] Unchanged-region toggle reduces noise without breaking staging/diff line references.
  - [ ] Large commits stay responsive and cancel when navigating away.
  - [ ] Single-file mode remains unchanged and fast.
- **Skip/defer note:** High value; continuous stream can ship after collapse toggle if time.

#### 2.1.4 Enhanced diff search and change overview map

- **Priority:** P1 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** M · **Risk:** Low
- **Depends on:** `2.1.3` optional for multi-file scope
- **Current state:** `DiffView.tsx` search is case-insensitive substring with match count/next/prev; no regex/whole-word/case toggle, no change minimap.
- **Target state:** Search bar with Case, Whole word, Regex toggles; invalid regex explains and searches nothing; match highlights in code; next/prev wraps; search scope single file (or all files in stream later); change overview column beside scrollbar marks added/deleted/conflict positions and click jumps; counts reflect filters.
- **Implement:** pure search matcher utility with tests; UI in `DiffView.tsx`; update row rendering highlight logic to support multiple ranges and current match; overview map derived from hunk line spans and container height, efficient for large files; keyboard shortcuts Ctrl+F inside diff, Enter/F3 next, Shift+Enter previous, Escape close.
- **Acceptance criteria:**
  - [ ] Case/whole-word/regex toggles work and have clear active states.
  - [ ] Invalid regex is non-destructive and explained.
  - [ ] Overview map positions match added/deleted lines and click jumps accurately.
  - [ ] Search still works after hunk staging/diff reload.
- **Skip/defer note:** Overview map can defer; regex/word/case search is quick win.

#### 2.1.5 Diff data-handling hardening (encoding, line endings, missing final newline, binary metadata)

- **Priority:** P1 · **User impact:** Medium (prevents subtle corruption) · **Growth impact:** Medium trust · **Effort:** M · **Risk:** Medium
- **Depends on:** none
- **Current state:** `diffparse.rs` parses unified diffs; line staging builds partial patches; binary files handled minimally; no encoding override UI; line-ending/missing-newline edge cases rely on Git/parser assumptions.
- **Target state:** Reliable display and patch application for CRLF/LF, mixed line endings, missing final newline, TAB characters, non-UTF-8/binary detection, rename/mode changes. Diff view shows metadata cards for binary/mode/rename-only changes; optional per-file encoding display or fallback warning instead of replacement characters; line/hunk actions reject unsafe binary/encoding cases with clear explanation rather than corrupting.
- **Implement:** inspect `diffparse.rs` and `staging.rs` patch builder; add fixture tests for no-newline marker, CRLF, mode-only, symlink, binary, rename; harden parser/error states; show warnings in `DiffView.tsx`; optionally add encoding selector if needed (be careful not to overpromise writing non-UTF-8 without explicit encoding library).
- **Acceptance criteria:**
  - [ ] Stage/discard partial patches preserve unrelated line endings and missing final newline.
  - [ ] Binary/mode/rename-only changes get clear cards and safe actions.
  - [ ] Encoding anomalies don't silently corrupt on save/stage; user sees fallback.
  - [ ] Fixture tests cover all listed edge cases.
- **Skip/defer note:** Important correctness work; splitting edge fixtures is small even if encoding UI is deferred.

#### 2.1.6 Optional structural diff engine (Difftastic-class) — evaluate and integrate

- **Priority:** P2 / stretch · **User impact:** Medium–High for polyglot/large refactors · **Growth impact:** High differentiation · **Effort:** XL · **Risk:** High (dependency size, licence, performance, partial staging limits)
- **Depends on:** `2.1.5` (safe patch boundaries), performance benchmark harness ideally
- **Current state:** Line-based diff only; no syntax-aware changed-token view.
- **Target state:** Optional second diff engine selectable globally and per-view (line engine remains default), showing syntax-aware changed tokens with inline/split layouts, collapsed formatting-only detection where possible, fallback to line diff with clear reason when language/file size unsupported. Partial stage/unstage/discard remains whole-line based and clearly indicated; never pretends token-level patch support. No external runtime binary required unless user chooses an installed tool; in-process library only if licence/size acceptable.
- **Implement:**
  - **Spike first:** evaluate available open-source structural diff libraries/CLIs and licences for compatibility with MIT distribution and Windows/Linux packaging; compare performance/memory and language coverage; record decision in `docs/STRUCTURAL_DIFF_SPIKE.md`. Prefer integrating a maintained crate or optional external executable user installs, not vendoring a competitor's wrapper or any AGPL code.
  - **Backend/worker:** run engine in bounded worker (timeout, memory caps, cancellation, no UI freeze) returning aligned token spans + fallback reason; cache keyed by file/rev/options; expose IPC.
  - **Frontend:** diff engine selector + per-view temporary override; render token highlights; collapsible unchanged; fallback notice; tests for supported/unsupported languages, large files, cancellation, security/path handling.
  - **Docs:** attribution/licence notices, limitations, performance guidance.
- **Acceptance criteria:**
  - [ ] Engine switch works without changing line diff workflows; fallback is explicit.
  - [ ] Token-level patch actions are not offered; line/hunk staging remains correct.
  - [ ] Memory/time limits cancel safely and never block UI.
  - [ ] Licence review documented and notices updated.
- **Skip/defer note:** High-risk stretch; skip if dependency complexity outweighs value. Do not copy another client's integration code.

### 2.2 Worktree integration and safety

#### 2.2.1 "Open in new worktree" from branch/commit context with suggested path

- **Priority:** P0 for Phase 2 · **User impact:** High · **Growth impact:** High (workflow differentiator) · **Effort:** M · **Risk:** Low–Medium
- **Depends on:** none (existing `add_worktree` backend/actions)
- **Current state:** `createWorktreeAction(startPoint?)` opens a generic form; branch context menu has "Create worktree from here" but no suggested path or "branch already checked out → open existing" flow. Placement menu has "Create worktree".
- **Target state:** Right-click any local branch → **Open in new worktree**: dialog pre-fills "Create new branch" vs "Check out existing branch" (existing branch checked by default when invoked on that branch), suggests folder next to current checkout derived from repo/branch with collision suffix, Browse picker, base/start point, validation. If branch already checked out, primary action opens that worktree instead; if folder non-empty, validation explains. On success optionally open new worktree tab and toast.
- **Implement:**
  - Reuse `add_worktree` validation; frontend helper for path suggestion/sanitization on Windows/Linux; branch context menu in `LeftPanel.tsx`/`GraphView.tsx`; empty-folder validation before calling Git; open repo action via store. Handle detached commit creation (`--detach`) with generated branchless worktree name if offered.
  - **Tests:** unit path suggestion; backend existing cases; UI flow create from branch, create new branch, existing-checkout opens existing; collision/non-empty error; no branch deletion.
- **Acceptance criteria:**
  - [ ] Branch menu opens a pre-filled, valid worktree dialog; existing branch checkout path works.
  - [ ] Suggested path handles slashes/spaces/Windows reserved chars and collisions.
  - [ ] Already-checked-out branch routes to open existing worktree instead of failing.
  - [ ] Branch is preserved on creation/cancel.
- **Skip/defer note:** High value, low risk; recommended first Phase 2 worktree point.

#### 2.2.2 Worktree tab grouping, sorting and status badges

- **Priority:** P1 · **User impact:** High for multi-worktree users · **Growth impact:** Medium · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `2.2.1` optional
- **Current state:** `groupWorktreeTabs` preference exists in `defaults.rs`/`Preferences.tsx` but no other code reads it. Tabs are flat `TabState[]` in `store.ts`/`Shell.tsx` TabBar; sidebar has Worktrees section with lock/prune/remove.
- **Target state:** Wire the preference so repository tabs from the same common Git dir group visually, with group header/parent/indented worktrees, worktree icon/branch color, active tab highlight, drag reorder within group (if tab drag exists) and group collapse (optional), worktree sort in sidebar by activity/branch/path, dirty/push/pull/last-opened badges on worktree rows, missing/locked indicators. Flat mode when preference off. Must not break pinned Start/Repositories/Groups tabs or tab restore layout.
- **Implement:**
  - Store: enrich repo tab metadata with commonDir/worktree path/main flag from snapshot; pure helper ordering tabs by first-open group position; update `normalizeTabs`, `restore`, `reorderTabs`, move/close logic; persist group order if feature exists.
  - UI: `TabBar` in `Shell.tsx` renders grouped chips/headers/indents, tooltips with path/branch; LeftPanel Worktrees section sort selector and status fields from snapshot (activity timestamp if stored; dirty state requires status query for non-open worktrees—start with open tabs + on-demand/sidebar summary).
  - **Tests:** pure grouping/order unit tests; restore/reorder/close tab tests; UI screenshot; flat/non-flat preference; no duplicate tabs; worktree missing/locked display.
- **Acceptance criteria:**
  - [ ] Preference on groups tabs from same repository; off restores flat tabs; setting survives restart.
  - [ ] Group/order stable across close/reorder/restore; pinned tabs unaffected.
  - [ ] Sidebar worktree list sorts by chosen order and shows dirty/lock/missing indicators where known.
  - [ ] No longer a dead preference.
- **Skip/defer note:** Start with grouping + sorting; drag across groups can be follow-up.

#### 2.2.3 Show another worktree's uncommitted changes and open it from history

- **Priority:** P1 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** L · **Risk:** Medium
- **Depends on:** `2.2.2` (tab model/metadata)
- **Current state:** Snapshot only covers current repository path; `worktrees` list has path/head/branch/locked/missing but no dirty counts. `GraphView` shows WIP for active repo only.
- **Target state:** Worktree rows/details and optionally a badge in history show uncommitted file count for other worktrees of the same repository (refreshable/cached, bounded timeout); clicking opens that worktree tab focused on its WIP row; no need to switch branch/current checkout. Reading must never write. Show "checking/unavailable" state rather than blocking.
- **Implement:**
  - Backend: on-demand `getWorktreeStatuses(paths[])` running `status --porcelain=v2` with short timeout/parallelism (or snapshot summary endpoint), return changed/staged/conflicted counts + last modified time if cheap; don't run full snapshot for every worktree on every refresh (cache with TTL/invalidation on explicit refresh/after mutations in app).
  - Frontend: LeftPanel/branch sidebar rows show badges; Graph/history worktree row maybe "other worktrees" WIP chip if desired; open path action calls `openRepo(path)`, active tab WIP default; tests.
  - **Tests:** backend counts on temp worktrees, missing path handling, timeout fallback; UI open from badge; no stale counts after refresh mutation; no recursive scan explosion.
- **Acceptance criteria:**
  - [ ] Other worktrees show dirty/conflicted counts without opening them individually.
  - [ ] Clicking jumps to that worktree's WIP view/tab.
  - [ ] Missing/permission-denied/timeout worktrees degrade without blocking snapshot.
  - [ ] Counts refresh appropriately after app edits/fetch/manual refresh.
- **Skip/defer note:** Nice differentiator; can simplify to badge only on sidebar without history row first.

#### 2.2.4 Update/fast-forward a branch that is checked out in another worktree

- **Priority:** P1 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** L · **Risk:** Medium–High
- **Depends on:** `2.2.2`, `2.2.3` for safe target inspection
- **Current state:** Context actions do not update non-current branches; Git refuses updating a branch checked out elsewhere. Worktree list provides branch/path metadata.
- **Target state:** Branch menu offers **Fast-forward to upstream** (using last fetched upstream) and **Fetch and fast-forward** for a local branch. If branch is checked out in another clean worktree, fetch/update in that worktree with Git fast-forward-only merge so files and index move together; if dirty/operation active, stop before changing files with actionable message; if not checked out anywhere, move ref only (normal branch update). Current worktree stays untouched. No-op when already contains upstream; diverged fails with merge/rebase guidance. Show fetched progress and result. Avoid breaking submodule/main cache.
- **Implement:**
  - Backend: identify worktree path/branch via `worktree list --porcelain`; preflight clean/operation/lock; `git fetch <remote> <branch>` scoped (if Fetch & FF) or use refs; update via fast-forward merge in target worktree or `git branch -f`/`git update-ref` with reflog when free; concurrency guard/runner timeouts; handle auth via existing network runner/retry; after success refresh both repos/notify events.
  - Frontend: branch context menu + dialogs/warnings; progress toast; tests with multiple worktrees, dirty target, branch behind/ahead/diverged, no remote/upstream.
  - **Tests:** integration temp repo + bare remote + linked worktree; assert only target files move; dirty refuses; not-checked-out branch updates ref; diverged error; fetch failure leaves unchanged; auth path not needed.
- **Acceptance criteria:**
  - [ ] Clean checked-out target branch fast-forwards in its worktree without switching the active worktree.
  - [ ] Dirty/in-progress target stops before touching files with clear reason.
  - [ ] Unchecked-out branch updates ref safely; diverged branch explains merge/rebase.
  - [ ] Works after fetch and reports no-op/fast-forward clearly.
- **Skip/defer note:** More complex; skip if worktrees are not a core audience yet.

#### 2.2.5 Shared auto-fetch schedule, repository name and settings across linked worktrees

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `2.2.2`
- **Current state:** Auto background fetch likely keyed by repo path; repository settings/name/known repo are per path. Worktrees of one repo fetch independently/duplicate; display names diverge.
- **Target state:** Linked worktrees sharing a common Git dir and same fetch config share one automatic fetch schedule (or at least coordinate to avoid duplicate fetches), one repository display name across worktrees (with optional per-worktree suffix), shared repo settings that belong to the clone (identity/binding defaults maybe). Manual fetch in one resets interval for siblings. Worktree-specific config/remotes that differ keep separate schedules.
- **Implement:** inspect auto-fetch service location (renderer/backend); key schedule by commonDir/canonical fetch config; propagate preference/display name via known_repos fields and UI labels; careful migration of existing per-path settings. Tests scheduling logic with fake timers; backend metadata tests.
- **Acceptance criteria:**
  - [ ] Two clean linked worktrees do not trigger duplicate simultaneous auto-fetches and share interval/reset.
  - [ ] Repository display name/alias applies consistently with a clear way to distinguish worktree paths.
  - [ ] Different remote configs still fetch independently.
  - [ ] Existing single-repo behavior unchanged.
- **Skip/defer note:** QoL for heavy worktree users; can defer.

#### 2.2.6 Safer worktree removal and close guards

- **Priority:** P1 · **User impact:** Medium–High (prevents surprise data loss) · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** none
- **Current state:** `removeWorktreeAction` confirms, retries with force on dirty error; removes worktree keeps branch. No background removal record, no option to delete branch, no close guard for pending removal.
- **Target state:** Removal dialog shows path/branch/dirty state and options: keep branch (default) / delete local branch if fully merged (or explicit confirmation if not); if dirty offer Cancel / Stash changes / Delete worktree anyway with clear warning; while removal/delete runs show progress and keep record if tab closes; force decision only after Git refuses and explicit confirmation; never force-delete branch silently. Optionally add a "Remove worktree" action in branch/worktree menus that opens this dialog.
- **Implement:** Backend: inspect worktree status + branch merged state; removal request with deleteBranch flag only after check; optional stash helper from `1.1.3`; frontend state for in-flight removal (store-level removal map or toast), close guard if leaving app mid-op? At least report result toast after tab close; tests dirty/clean/locked/missing, branch merged/not merged, keep branch default.
- **Acceptance criteria:**
  - [ ] Removal clearly shows state and honors keep branch default.
  - [ ] Delete-branch option only offered when safe or behind extra confirmation; force paths explicit.
  - [ ] Locked/current/main worktree refused with explanation; missing worktree prune offers cleanup.
  - [ ] Removal results surface even if the tab is closed while running (best effort) and tests cover.
- **Skip/defer note:** Branch deletion option can defer; safer dialog is quick win.

### 2.3 File explorer, documents and editor

#### 2.3.1 Repository file explorer with preview

- **Priority:** P1 · **User impact:** High (many users expect file browsing without opening an external editor) · **Growth impact:** High (product completeness) · **Effort:** L · **Risk:** Medium
- **Depends on:** `2.1.1`/`2.1.2` for rich previews (optional)
- **Current state:** Left panel is References/Agent Tideboard tabs; changed files list exists only in right panel; no full repo tree. `getFileAtRevision`, `getFileContent`, save/delete APIs exist; editor view exists.
- **Target state:** A third left rail mode **Files** shows repository working tree tree (folders expand, hidden/ignored toggles, search). Selecting a file previews it in main area (text with syntax, image/Markdown if available, binary metadata) with Edit action; commit/history preview can optionally show tree at revision later. Respect `.gitignore` hidden/ignored controls; never load huge directory tree eagerly; path traversal/symlink protections. No mutation yet beyond opening editor (file ops in 2.3.2).
- **Implement:**
  - Backend: `listWorkspaceFiles` bounded tree (or lazy per-directory `readDir`) using Rust fs with path containment; mark git-ignored via `git check-ignore` batch/`ls-files --others --ignored` or ignore crate; include size/type/symlink/missing; watch/invalidate after mutations manually (F5 / repoChanged); tests.
  - Frontend: left rail mode in `LeftPanel.tsx`/`Shell.tsx` or new component; tree virtualization/search; preview tab/view reuse `DiffView`/`SubViews`; persist expanded state per repo; icon set Lucide consistent.
- **Acceptance criteria:**
  - [ ] Browse repository files/folders without leaving app; hidden/ignored toggles work.
  - [ ] Large folders lazy-load and stay responsive; paths cannot escape repo/symlink root.
  - [ ] Preview handles text/image/Markdown/binary with clear fallback; open editor works.
  - [ ] Tree refreshes after save/create/delete/Git operations.
- **Skip/defer note:** Large feature; can first ship "changed files tree" already present and defer full explorer.

#### 2.3.2 File operations with undo/redo journal

- **Priority:** P1 · **User impact:** High · **Growth impact:** High · **Effort:** L · **Risk:** Medium–High
- **Depends on:** `2.3.1`, existing editor/save backend
- **Current state:** Backend has `createFile`, `saveFileContent`, `deleteFile`; no rename/copy/move/duplicate, no undo outside Git operations (undo journal is Git refs only).
- **Target state:** Explorer context actions: New file, New folder, Rename (F2), Duplicate, Cut/Copy/Paste, Move, Move to trash or delete with confirm; inline rename/new entry validation; collisions ask Keep both/Replace/Skip/Cancel; operations keep Git unstaged and respect `.git`, submodule boundaries, protected roots; session undo/redo for file ops (Ctrl+Z / Ctrl+Shift+Z) with disk-version checks; never delete `.git`, submodule roots, or outside repo; symlink policies explicit. Reuse external file drop optional.
- **Implement:**
  - Backend filesystem service module in Rust with typed requests, path containment, per-item progress/results, operation journal (disk backup/temp for undo of delete? safer: move-to-trash using OS trash where feasible; if no trash implementation on Windows/Linux, keep staged backup directory under app data with explicit expiry or Git-based fallback? Design carefully first—spike). For delete safety, move to app trash/OS recycle bin with restore receipt; never permanently delete without explicit confirm.
  - IPC commands + tests for path edge cases, collisions, symlinks, nested repos, concurrent external changes; UI inline edits/context menu; undo/redo store; update tree/preview after op.
  - **Tests:** Rust temp dirs for all ops/rollbacks/permissions/locked files/traversal; UI flows create/rename/copy/paste/delete/undo/redo; verify `.git`/submodule protected; no data loss on failed paste.
- **Acceptance criteria:**
  - [ ] Create/rename/duplicate/move/copy/paste/trash work on Windows and Linux with clear errors.
  - [ ] Undo/redo restores prior disk state for supported operations; conflicts with external edits are detected and preserved.
  - [ ] Protected paths and path escapes are blocked; no destructive permanent delete without explicit confirmation.
  - [ ] Git status reflects operations as unstaged changes; no auto-stage.
- **Skip/defer note:** High-risk filesystem work; if deferred, ship read-only explorer first.

#### 2.3.3 Documents area: recent/unsaved files and outside-repo viewing

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** `2.1.2` optional, `2.3.2` if editing outside repo
- **Current state:** Files can be opened from repo context/editor; no standalone documents picker or history across windows.
- **Target state:** Bottom-bar Documents button available even without repo: searchable recent/unsaved documents, Open File dialog, Save All for unsaved buffers, path entry (absolute/`~/`), remove recent entry; opens file in owning repo tab if inside one, else standalone viewer/editor with line numbers, syntax, wrap, edit/save/save as and clear unsaved-close confirmation; persisted recent history (bounded, no secrets). Missing files remain removable.
- **Implement:** store recent/unsaved buffers path references; backend read/write safe path handling; UI picker overlay; integrate editor state and close guard; tests for path normalization, missing files, unsaved prompt, repo ownership detection.
- **Acceptance criteria:**
  - [ ] Can open/edit/save a file outside a repo and revisit from recent list.
  - [ ] Unsaved buffers survive navigation and prompt before close; recent list caps and persists.
  - [ ] Missing entries show error without crashing; path input supports absolute/`~/` as designed.
  - [ ] No file content leaves local machine.
- **Skip/defer note:** Convenience feature; safe to defer.

#### 2.3.4 Editor autosave, external-change detection and save options

- **Priority:** P1 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** `2.3.1` optional
- **Current state:** `CodeEditor.tsx`/`FileEditorView` edits in memory and saves explicitly; unknown external disk change handling and autosave settings.
- **Target state:** Optional autosave preference (off by default) with debounce; disk version checked before save — if file changed externally since load, show conflict dialog (Reload / Overwrite / Save As / Cancel) instead of silently clobbering; save error preserves buffer; Save As / Save & Close; line ending and insert-spaces/tab-size prefs respected; unsaved-close guard consistent across tabs/window.
- **Implement:** track loaded disk metadata (mtime/size/hash) per open file; backend read/write compare-and-swap-like check under repo path validation; UI dialog; settings; tests with temp files and concurrent modification; autosave timer cleanup.
- **Acceptance criteria:**
  - [ ] External modification before save triggers explicit choice; overwrite only on user confirmation.
  - [ ] Autosave off by default; when on, saves only clean tracked editor buffers with error toast.
  - [ ] Save errors never close buffer or discard edits; tab close guards unsaved work.
  - [ ] Existing tab size/insert spaces prefs still honored.
- **Skip/defer note:** Disk-conflict protection is important if `2.3.2` lands; autosave optional.

### 2.4 Git LFS depth and filtered files

#### 2.4.1 LFS visibility, pointer cards and content download

- **Priority:** P1 for LFS users · **User impact:** High for game/media/design teams · **Growth impact:** Medium–High · **Effort:** L · **Risk:** Medium
- **Depends on:** `2.1.1` for image LFS preview (optional)
- **Current state:** `advanced.rs::lfs_action` supports list/install/track/untrack/pull/fetch; snapshot includes `lfs.available/installed`; no status chips in file rows, pointer cards, download content or lock support.
- **Target state:** Changed/commit rows show LFS chip (amber if content missing, lock icon if locked); diff shows LFS pointer card with OID/size each side and Download content button when content absent; downloaded content displays real text diff or image preview; install/track hints when `git-lfs` missing; progress/cancel for long LFS transfers via status/events; no LFS commands forced on non-LFS repos.
- **Implement:**
  - Backend: extend `lfsAction`/new `lfsStatus` with `git lfs ls-files --long --json` if supported or parse robustly; detect pointer content from blob text (version/oid/size) without invoking LFS for every file; commands download/fetch/pull/prune/check/lock state; parse `git lfs locks --json` when lockable patterns present; progress output streaming events; timeouts and tool-missing hints.
  - Frontend: file row chip, diff card, row/share menus, Pull/Push menu entries, Preferences/status notifier; loading states; tests.
  - **Tests:** temp repo with fake `git-lfs` script or real if available; pointer detection unit tests; missing tool fallback; download flow mock; progress events; no line/hunk staging on LFS pointers (whole-file only) with explanation.
- **Acceptance criteria:**
  - [ ] LFS files are marked; missing content clearly indicated; download retrieves content via real `git lfs` and refreshes diff.
  - [ ] Pointer-only files explain why line actions are disabled; text/image content shows when present.
  - [ ] Missing `git-lfs` shows install guidance and disables commands cleanly.
  - [ ] Long transfers show progress/cancel without freezing UI.
- **Skip/defer note:** Good if LFS users are target; otherwise defer.

#### 2.4.2 LFS locks, tracking, bulk operations and push safety

- **Priority:** P2 · **User impact:** Medium–High for teams with lockable binaries · **Growth impact:** Medium · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `2.4.1`
- **Current state:** `lfsAction` supports install/track/untrack/pull/fetch only; no lock/unlock/force-unlock, prune/check, push-all objects; skip-hooks commit path may skip LFS pre-push.
- **Target state:** Lock/unlock/force-unlock for lockable files, track file/extension, download all/fetch all refs, push all objects, refresh locks, prune/check via palette; when committing with hooks skipped and pushing, ensure LFS objects upload first if hooks would have done it; clear lock conflict errors; never poll LFS server; no credential prompting outside existing helper.
- **Implement:** extend `lfs_action` actions with validated arguments; parse locks only when `lockable` patterns exist or refresh requested; push flow preflight `git lfs push --all <remote>` when skip-hooks path applies; UI action menus; tests with fake LFS script; docs.
- **Acceptance criteria:**
  - [ ] Lock/unlock/track/untrack/prune/check/push-all are reachable and report real Git LFS output.
  - [ ] Skipping hooks does not silently skip required LFS upload before push.
  - [ ] Lockable files show lock state after refresh; errors are actionable.
  - [ ] No background polling or auth prompts added.
- **Skip/defer note:** Can defer after `2.4.1`.

#### 2.4.3 Readable diffs for filtered/encrypted files (textconv)

- **Priority:** P2 · **User impact:** Medium (niche but painful) · **Growth impact:** Medium differentiation · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `2.1.5`
- **Current state:** No textconv handling; Git diff may show binary/encrypted content.
- **Target state:** For files configured with a Git diff driver and `textconv` that changes output (e.g. git-crypt/transcrypt), show readable diff/preview using Git's configured textconv command under safe process rules; indicate converted view; disable line/hunk actions and blame where lines don't correspond to stored content; no refs/notes/textconv cache writes; safe external command approval for repo-local filters (prevent arbitrary command execution from cloned repo config without consent).
- **Implement:** backend read using Git diff with `--textconv` or direct `git cat-file` + configured textconv commands; security review of commands sourced from repository config vs user global config (trust prompt/policy); frontend read-only banner/card; tests with simple custom textconv script; docs `docs/FILTERED_FILES.md`.
- **Acceptance criteria:**
  - [ ] Textconv files display readable diffs; non-converted/binary fallback safe.
  - [ ] Line/hunk staging and blame disabled with explanation on converted views.
  - [ ] Repo-local conversion commands require explicit trust; no shell injection; timeout applied.
  - [ ] No hidden writes to Git notes/cache.
- **Skip/defer note:** Niche; defer unless encrypted-file users are a target segment.

### 2.5 CLI and external tool integration

#### 2.5.1 Headless `atlasgit mergetool` / `difftool` engine mode

- **Priority:** P1 for developer adoption · **User impact:** Medium–High (CI/script/terminal users) · **Growth impact:** High (integration story) · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `1.3.1`/`1.3.5` for merge engine quality; can start with existing conflict parser
- **Current state:** AtlasGit is GUI-only; `main.rs` only special-cases `--atlas-rebase-helper`; no CLI entry modes.
- **Target state:** `atlasgit mergetool --local <path> --remote <path> --merged <path> [--base <path>] [labels...] [--auto]` performs deterministic safe resolution using the same merge rules, writes the merged file only, and exits 0 if clean/no markers or 1 if markers remain; reads `LOCAL`/`REMOTE`/`MERGED`/`BASE` env fallback. `atlasgit difftool --local/--remote/--path` provides headless diff output first, with an optional focused GUI mode defined by the implementation (start with headless text diff and explicit GUI flag). Relative paths resolve from the directory where the command runs; the command works outside a repository because Git invokes it on temporary files. Refuse a symlink as the output file and reject directories/non-file targets. Base is optional for add/add conflicts. Headless mode works without a display. Reuse in-process Rust merge code, not competitor code; design an original merge resolver or extend existing `suggest_conflict`/segment logic for arbitrary three files.
- **Implement:** CLI parser in `main.rs`/new `cli.rs` before Tauri init; merge engine module in Rust tests with KDiff3-style args optional later; atomic write preserving permissions; no repo requirement; exit codes/stdout/stderr contract documented; unit/integration tests with real files.
- **Acceptance criteria:**
  - [ ] Headless auto merge resolves unambiguous conflicts, preserves ambiguous markers and exits 0/1 correctly.
  - [ ] Env fallback and explicit args work; paths with spaces handled; errors are clear non-zero.
  - [ ] Output written atomically, preserves permissions, refuses symlink target.
  - [ ] Works outside a Git repo and without GUI; no shell execution.
- **Skip/defer note:** High growth if timed with CLI docs/packages; can defer.

#### 2.5.2 `setup` / `uninstall` Git config commands

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** `2.5.1`
- **Current state:** No CLI setup; users configure external tools manually in Preferences.
- **Target state:** `atlasgit setup [--global|--local] [--dry-run]` configures Git `merge.tool`, `mergetool.atlasgit.*`, `diff.tool`, `difftool.atlasgit.*`, prompt false, trustExitCode; optionally GUI/headless variants; backs up overwritten shared generic keys and is idempotent. `atlasgit uninstall` restores backups only if values unchanged since setup, otherwise preserves user edits and removes only AtlasGit keys. No shell strings; use `git config` command arguments with proper quoting.
- **Implement:** config CLI in Rust; backup keys under `atlasgit.backup.*`; print commands in dry-run; round-trip tests using temp HOME/GIT_CONFIG_GLOBAL; docs README section.
- **Acceptance criteria:**
  - [ ] Setup/uninstall are idempotent; dry-run makes no changes; local vs global scopes work.
  - [ ] Existing user values are restored on uninstall only when unmodified; edited values preserved.
  - [ ] Absolute executable path quoting handles spaces; tests on Windows/Linux semantics.
- **Skip/defer note:** Optional convenience after `2.5.1`; can skip.

#### 2.5.3 Conflict preferences: marker style, diff algorithm, marker size

- **Priority:** P2 · **User impact:** Low–Medium · **Growth impact:** Low–Medium · **Effort:** S–M · **Risk:** Low–Medium
- **Depends on:** `1.3.x`
- **Current state:** AtlasGit relies on Git defaults; no Preferences controls for conflict marker style/algorithm/marker size, and headless auto mode hardcodes parsing assumptions.
- **Target state:** Preferences under merge/conflict allow `merge.conflictStyle` (merge/diff3/zdiff3), marker size (for display/headless), and diff algorithm choices where Git supports, with clear explanation and validation; changed settings apply to new operations only; parser handles variable marker size and diff3/zdiff3 markers (`|||||||` base; zdiff3 reconstructed similarly). Headless `--auto` options can override for one run if `2.5.1` exists.
- **Implement:** preference keys persisted; backend config read/write or per-command `-c` options where safe (prefer per-command overrides for repo-specific? Document); extend parser to variable marker length validation; tests for 7+ marker lengths, diff3/zdiff3 fixtures; UI rows.
- **Acceptance criteria:**
  - [ ] Marker style and size affect new merges/conflict parsing predictably.
  - [ ] zdiff3/diff3 base extraction remains accurate; malformed markers don't crash.
  - [ ] Preferences explain scope and are saved per profile.
  - [ ] Invalid marker size/choice rejected.
- **Skip/defer note:** Can defer; not needed for core usability.

### 2.6 Workflow conveniences and navigation

#### 2.6.1 Push selected commit ("Push up to here")

- **Priority:** P1 · **User impact:** Medium–High (partial branch publishing) · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** `1.1.4` for submodule guard consistency
- **Current state:** Push pushes branch tip only; no partial history publish; no ancestry guard against dropping remote commits.
- **Target state:** Commit context menu **Push up to here** (or Push commits up to selected) pushes selected commit and ancestors on current branch to its upstream/remote branch while leaving newer local commits unpushed; refuses if remote has commits not in selected target (would require force/unrelated) and explains; handles first push/upstream missing via dialog; records normal push tags/force constraints; submodule guard applies; no push if selected commit not ancestor of HEAD.
- **Implement:** backend `push_branch` accept target SHA (`git push remote <sha>:refs/heads/<remoteBranch>` with ancestry checks: remote tip must be ancestor of target, target must be ancestor of HEAD; use `merge-base --is-ancestor`); update preview/upstream; tests with bare remote and local newer commits/rejected cases; UI menu on commit and details.
- **Acceptance criteria:**
  - [ ] Only selected commit + ancestors are published; newer local commits remain local.
  - [ ] Remote-ahead/diverged target refused before push; unrelated/not-ancestor disabled.
  - [ ] Works with upstream or opens destination/upstream setup dialog; submodule guard runs.
  - [ ] UI clearly states what will be pushed before/after.
- **Skip/defer note:** Nice growth feature for PR/stacked work; can defer.

#### 2.6.2 Pull from another remote branch and update-branch actions in UI

- **Priority:** P1 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Depends on:** `2.2.4` for branch checked out elsewhere edge cases
- **Current state:** Pull in `RepoWorkspace`/actions uses upstream or explicit remote/branch only via API; no searchable "Pull from remote branch" picker or branch "Pull into current"/"Update branch" consolidated UI. Backend `pull_branch` already accepts remote/branch with mode.
- **Target state:** Pull menu offers searchable fetched remote branches to merge/rebase/ff into current without checking out source; local branch context menu offers "Fetch and fast-forward branch" and "Pull into current branch" using existing backend semantics; warnings for dirty worktree/conflicts; progress/cancel where feasible; branch action respects checked-out worktree restriction.
- **Implement:** frontend picker/dialog over fetched remote branches; invoke existing `pull_branch`/fetch + update ref backend; add cancel if network runner supports abort (may require runner cancellation API); tests list filtering, mode propagation, dirty/conflict, no upstream; docs.
- **Acceptance criteria:**
  - [ ] Pull-from-branch picker lists fetched remote branches and integrates in selected mode into current branch.
  - [ ] Branch pull/fetch/update actions produce real Git changes with clear warnings.
  - [ ] No accidental prune/fetch-all side effects; modes preserved.
  - [ ] Errors surface with actionable hints.
- **Skip/defer note:** Coordinate with `2.2.4`; picker can ship independently.

#### 2.6.3 Commit signature verification preference and executable status

- **Priority:** P1 · **User impact:** Medium · **Growth impact:** Medium (security/enterprise) · **Effort:** M · **Risk:** Low–Medium
- **Current state:** `graph.rs` asks Git for `%G?` on every history/log fetch and always displays signature badges; no opt-in toggle or executable discovery for gpg/ssh-keygen; potential slowdown on large histories.
- **Target state:** Preference to verify signatures (default off or on? Keep current always-on may surprise; recommend default on to preserve behavior? Document change carefully. Could default on but allow off; optimize only visible commits later). When on, show Verified/Untrusted/Expired/Bad/Revoked badges with tooltips; when off, omit `%G?` cost and badges. Add diagnostics in Preferences showing found/missing GPG/SSH tools and configured signing key; tests toggling behavior. If changing default from always-on to off, explain migration; maybe default on for parity with current app.
- **Implement:** backend `getGraph` option `verifySignatures` / preference read; compute `%G?` only when enabled (or keep field empty when off); add CLI availability probes with timeouts (modeled on existing tool detection in services/agents.rs); frontend Preferences row/status; tests `parse_commit_log` with/without signature field, profile persistence, large-log option.
- **Acceptance criteria:**
  - [ ] Turning verification off avoids signature work and hides badges; turning on restores correct badges.
  - [ ] Invalid/bad/expired/revoked signatures map to clear labels; unsigned commits show none.
  - [ ] Preferences shows signer tools availability and handling when missing.
  - [ ] No slowdown regression when off; docs updated.
- **Skip/defer note:** For current always-on behavior, just adding opt-out + diagnostics is enough; don't overbuild.

#### 2.6.4 Hidden tool/bookkeeping refs settings

- **Priority:** P2 · **User impact:** Medium for agent-heavy repos · **Growth impact:** Medium · **Effort:** M · **Risk:** Medium
- **Current state:** Graph hides only stashes/tags/branches via UI filters; refs like `refs/pull`, `refs/notes`, agent checkpoint namespaces may clutter log when viewing all refs (check current graph query semantics).
- **Target state:** Settings for hidden ref namespaces (default list for known agent/tool prefixes, custom namespace add/remove) with validation `refs/...`, applied to graph/history all-ref walk; branches/remotes/tags unaffected; document what each hidden namespace is; changes apply to open repositories and refresh; no data deleted.
- **Implement:** backend graph all-refs option filters refs in Rust via `for-each-ref`/`git log --exclude` or post-filter with careful reachability (hidden ref should not start walk but reachable from shown refs remains visible; align Git `--exclude` semantics); persist profile prefs; UI under Preferences Display & Graph; tests with artificial refs.
- **Acceptance criteria:**
  - [ ] Hidden namespaces do not add commits/walk rows by themselves; commits reachable from visible branch still appear.
  - [ ] Custom namespace validation and removal works; defaults documented.
  - [ ] Toggle refreshes open repository graph without restarting.
  - [ ] No refs deleted in repository.
- **Skip/defer note:** Defer unless agent-tool users request it.

#### 2.6.5 Back/Forward navigation timeline and Go-to-commit

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium UX polish · **Effort:** M–L · **Risk:** Medium
- **Current state:** Tabs switch views; no unified back/forward history; command palette/go-to commit may not exist.
- **Target state:** Back/Forward buttons + Alt+Left/Right (when not editing) navigate visited repository tabs, views, selected commits/files/diff positions within a per-window timeline (bounded, e.g., 64 entries); Go-to-commit dialog accepts SHA (4+), branch, tag, revision expressions and selects commit in history, widening filters if needed or explaining hidden commit; tab/repo close removes visits; history menu on long-press/right-click optional.
- **Implement:** navigation store slice in `store.ts` recording deliberate selections (not every scroll), restore view/selection; integrate `GraphView`/`DiffView`/tabs; backend resolve commit validation; tests for timeline branches/truncation, go-to resolution, not stealing input keys; UI buttons in title/status bar.
- **Acceptance criteria:**
  - [ ] Back/Forward traverses repo/view/commit/diff visits and restores selection; forward clears on new visit.
  - [ ] Go-to resolves SHAs/branches/tags/revisions and surfaces helpful error for unknown.
  - [ ] No shortcut conflicts while typing; timeline bounded per window; closed tabs removed.
  - [ ] Keyboard and mouse paths both work.
- **Skip/defer note:** Nice polish; can defer to Phase 3.

#### 2.6.6 Searchable keyboard shortcut cheat sheet and keyboard flow audit

- **Priority:** P2 · **User impact:** Medium (power users) · **Growth impact:** Medium (perceived polish) · **Effort:** S–M · **Risk:** Low
- **Current state:** Preferences Shortcuts page lists bindings; no in-app searchable cheat sheet overlay; shortcut coverage may not include all new actions. Command palette exists.
- **Target state:** Ctrl+/ or command palette opens searchable cheat sheet grouped by context (global/repo/diff/conflict/rebase/terminal), showing active platform keys, conflict-free display, filter by action/key; updates with custom shortcuts; add missing shortcuts for new layout/diff/conflict flows; Escape closes and restores focus.
- **Implement:** generate from shortcut config source of truth in renderer; overlay component; tests for search/grouping; docs update in README/guide; accessible roles.
- **Acceptance criteria:**
  - [ ] Cheat sheet opens from keyboard/palette and filters by action or key.
  - [ ] Displays current effective bindings, platform-aware.
  - [ ] Escape returns focus; no keyboard traps; new Phase 1/2 shortcuts included.
  - [ ] Any conflicts between shortcuts are listed/tested.
- **Skip/defer note:** Small polish item; worth including if time.

### 2.7 Phase 2 verification and release gate

#### 2.7.1 Automated + visual verification for Phase 2

- **Priority:** P1 · **Effort:** M–L · **Depends on:** picked Phase 2 points
- **Work:** add backend tests for image preview security/size/path, LFS fake-tool flows, worktree target updates, file ops/undo, CLI mergetool/difftool; Vitest tests for search/markdown/worktree grouping; Playwright/WebView2 flows for image diff, Markdown/Mermaid, scroll-all-files, explorer, worktree creation/grouping, shortcuts; screenshot captures at 1366/1600 widths. Keep tests deterministic and offline.
- **Acceptance:** new suite green in CI; packaged app smoke with disposable repo and generated media/Markdown/LFS fixtures; no console errors; performance snapshots recorded for large diff stream.

#### 2.7.2 Documentation, README and site screenshot refresh

- **Priority:** P1 · **Effort:** S–M · **Depends on:** picked Phase 2 points
- **Work:** update `README.md` feature bullets, `docs/CAPABILITIES.md`, new docs pages for diff features, worktrees, file explorer, LFS, CLI setup/mergetool; update `CHANGELOG.md`; capturing fresh screenshots for release/site after UI polish (coordinate with website repo not this repo). Note verification limits honestly.
- **Acceptance:** docs links valid; `check:provenance` passes; release notes describe user-visible change not internal file lists.

---

## Phase 3 — Scale, platform, ecosystem and new bets

**Why this phase third:** Phase 3 items are larger, depend on external resources or expand markets. Some are blocked (macOS hardware/funding) or long bets. They are still listed at point level so they can be selected individually when the product is ready.

**Phase 3 before → after**

| Area | Before | After |
| --- | --- | --- |
| Performance story | Small footprint claim, no large-repo evidence | Reproducible benchmark suite and published results; optimizations guided by data |
| Platform/distribution | Windows x64 + Linux x64 CI packages | Signed Windows builds, ARM64 builds, package-manager distribution, optional macOS if funded, local crash reports |
| Advanced Git/format | Basic Git Flow/LFS; no bare conversion/annex/filtered diffs; single-window | Bare browsing/conversion, deeper Git Flow, optional annex/filtered support, multi-window workspaces |
| Growth/ecosystem | Strong free integrations/AI; new bets not started | Deeper PR review, Gitea/Forgejo, team conflict playbooks, Agent Tideboard profiles, unique differentiators (`rerere`, `bisect run`, semantic staging, rebase test gate) |

**Phase 3 exit criteria**

- [ ] Picked items are measured/verified with clear go/no-go criteria.
- [ ] No feature claims faster performance or broader platform support without reproducible evidence.
- [ ] External dependencies (signing, macOS hardware, Mermaid/Difftastic-like libraries) have documented licence/security review.
- [ ] Brand/provenance rules preserved; no blocked or funded-only work silently shipped.

### 3.1 Performance, scale and evidence

#### 3.1.1 Reproducible large-repository benchmark harness and report

- **Priority:** P0 for Phase 3 · **User impact:** High (large monorepos) · **Growth impact:** Very high (proof for website/store/reviews) · **Effort:** L · **Risk:** Medium
- **Depends on:** none; measure before optimizing `3.1.2`
- **Current state:** AtlasGit has no large-repo benchmark; comparison cites only ~28–30 MB `atlasgit.exe` working set excluding WebView2, while GitComet publishes a Chromium benchmark.
- **Target state:** Repeatable benchmark script + doc measuring cold/warm repo open to usable history/status, first page ready, full history load, status refresh, diff open, memory (total process tree incl. WebView2 helpers), CPU/battery idle, on clearly stated hardware/repo/version with warm/cold cache definitions. Run on a very large public repo (or synthetic/permitted repo if Chromium too large for available hardware) and several medium repos; publish methodology in `docs/PERFORMANCE_BENCHMARK.md` and link from README/site. Baseline recorded before Phase 3 optimization; no marketing "fastest" claim without repeated evidence.
- **Implement:** Node/Rust orchestration script using app env flags/isolated data dir and Windows/Linux process-tree memory sampling; deterministic readiness event (consider adding `repoReady` timing log/subcommand mode); fixture repo preparation script; JSON + Markdown report generation; CI nightly optional on sized runner; tests for timing harness logic; document limitations (WebView2 helpers, disk cache).
- **Acceptance criteria:**
  - [ ] One command reproduces report with commit/version/hardware/repo metadata.
  - [ ] Metrics include time to interactive/status/history first page and total memory; raw runs saved.
  - [ ] Cold vs warm and multiple repeats reported with median/range; not cherry-picked.
  - [ ] README/docs link report; claims match data.
- **Skip/defer note:** Essential before any performance marketing claim; can run on a suitable local repo first.

#### 3.1.2 Performance optimizations guided by benchmark

- **Priority:** P1 · **User impact:** High on large repos · **Growth impact:** High if benchmark proves gap · **Effort:** L–XL · **Risk:** Medium–High
- **Depends on:** `3.1.1`
- **Current state:** Tauri/React + system Git CLI; graph virtualization exists; snapshot probes parallel; large repo path may be slow due full Git processes, renderer DOM, diff parsing, or repeated status calls.
- **Target state:** Address measured bottlenecks only: e.g., split snapshot refresh fast path vs full probes, background history paging, backend diff parsing/streaming, worker/chunked parsing, cancelable operations, lazy tab restore, graph edge batching, memory cache limits. Define per-iteration targets from baseline, verify improvements with same harness and no correctness regressions.
- **Implement:** profile first (Rust profiling/event timing, WebView2 performance/DevTools or tracing), rank hot paths; implement incremental improvements in small PRs; add benchmarks/regression guards for parser/snapshot operations; document results in benchmark report.
- **Acceptance criteria:**
  - [ ] Each optimization has before/after numbers from `3.1.1` and correctness tests.
  - [ ] Large repo opens/refreshes within agreed target; UI remains responsive during background work.
  - [ ] No increase in incorrect status/diff output or memory leak over repeated actions.
  - [ ] Benchmark report updated after release candidate.
- **Skip/defer note:** Do not optimize speculatively without `3.1.1`; skip if benchmark shows acceptable performance.

#### 3.1.3 Long-session stability, memory and battery profiling

- **Priority:** P2 · **User impact:** Medium–High · **Growth impact:** Medium · **Effort:** M–L · **Risk:** Medium
- **Depends on:** `3.1.1`
- **Current state:** Some GC/timer cleanup exists; no long-running multi-day profile documented.
- **Target state:** Stress test repeated repos/tabs/diffs/terminals/AI panels for 8h; fix leaks/timer/listener leaks, unbounded caches, terminal buffer growth; document idle CPU wakeups; add regression tests for cleanup where possible.
- **Acceptance criteria:** memory plateaus over scripted stress; idle CPU below agreed threshold; no orphan child Git/terminal processes; findings documented.

### 3.2 Platform, packaging and crash safety

#### 3.2.1 Windows installer signing and additional Windows distribution

- **Priority:** P1 (requires budget/certificate) · **User impact:** High (fewer SmartScreen warnings) · **Growth impact:** High (trust/install conversion) · **Effort:** M–L + cost · **Risk:** Medium
- **Depends on:** external certificate availability; budget decision
- **Current state:** NSIS `.exe`/MSI built locally/CI with SHA-256 checksums; signing not documented. No portable zip/winget/Scoop/Chocolatey. GitComet has signed installer/portable/Microsoft Store.
- **Target state:** If certificate funded: Authenticode-sign app executables/installers in release workflow, timestamp, verify signatures in CI/release docs. Add portable zip (optionally) and package manifests (winget/Scoop/Chocolatey) where maintainable. Update download docs/checksums. Do not claim signed if unsigned.
- **Acceptance:** signed artifacts verify with `signtool verify`; release workflow reproducible and secret handling least-privilege; package manifests install/uninstall true latest release; cost decision recorded.
- **Skip/defer note:** Certificate costs money; easy to skip until revenue/sponsorship supports it. Portable zip is low-cost subset.

#### 3.2.2 Windows ARM64 and Linux ARM64 builds

- **Priority:** P2 · **User impact:** Medium (ARM laptop/device users) · **Growth impact:** Medium · **Effort:** L · **Risk:** High (toolchains/WebView2/Rust cross-compile/test hardware)
- **Depends on:** available ARM CI runners; GitComet supports both
- **Current state:** x64 only; `dist:linux:arm64` local script exists but not in release matrix; docs mark ARM64 not provided.
- **Target state:** If runners available, build/test Windows ARM64 and Linux ARM64 packages (or at least gate with clear experimental label) and add to release matrix/docs; run smoke tests on native/emulated environment; no unsupported silent artifacts.
- **Acceptance:** CI builds real ARM64 packages; installs/runs smoke test on appropriate OS; checksums/release notes include architecture; README requirement matrix updated.
- **Skip/defer note:** Only if audience demands; Linux ARM64 CI first may be easier.

#### 3.2.3 macOS build and signing (conditional)

- **Priority:** P3 / blocked · **User impact:** High for Mac users · **Growth impact:** Very high market expansion · **Effort:** XL + hardware/signing cost · **Risk:** High
- **Depends on:** Mac hardware + Apple Developer signing/notarization + CI environment and maintainer capacity
- **Current state:** Explicitly not available; no MacBook/Apple hardware or signing budget; code has macOS config/scripts retained but untested.
- **Target state:** Only when funding/hardware exists: native build, WebKitGTK-equivalent WKWebView/Tauri macOS runtime tests, CI, code signing/notarization, DMG, Homebrew cask, docs/limitations update. Keep README honest until then. Consider community-maintained builds only if provenance/security review and branding rules allow; never fake release.
- **Acceptance (when unblocked):** signed/notarized DMG passes Gatekeeper; core smoke flows on Intel + Apple silicon; CI/release job reproducible; docs updated.
- **Skip/defer note:** Default skip until sponsored/hardware funded. Do not spend implementation time before prerequisite is met.

#### 3.2.4 Local-first crash capture and next-launch report

- **Priority:** P2 · **User impact:** Medium–High (trust after crash) · **Growth impact:** Medium · **Effort:** M–L · **Risk:** Medium
- **Current state:** Logger + error boundary + diagnostics export; no panic/crash record or next-launch report prompt like GitComet documents.
- **Target state:** Capture Rust panic and fatal crash evidence locally (bounded crash logs, no telemetry); on next launch, if a crash occurred, show a reviewable report with timestamp/version/OS/backtrace excerpt; user can copy/open a prefilled GitHub issue (optional, explicit) or dismiss; never auto-upload. Keep logs under data dir with rotation; clear old files.
- **Implement:** Rust panic hook writing crash JSON/text safely; platform crash evidence capture if feasible (Windows event log optional or panic-only first); startup scanner; UI dialog; privacy review; tests for panic hook output/file writing (child process test) and startup scan; docs.
- **Acceptance:** crash files written locally; next launch prompts with review; no network until explicit open issue/copy; dismiss clears incident; no secrets in report (redact env/paths if configured? paths may be needed; warn user to review).
- **Skip/defer note:** Nice trust feature; can defer.

### 3.3 Advanced Git workflows and formats

#### 3.3.1 Bare repository browsing and safe conversion

- **Priority:** P2 · **User impact:** Medium (CI/server/admin users) · **Growth impact:** Medium · **Effort:** L · **Risk:** High (conversion safety)
- **Depends on:** none
- **Current state:** Snapshot detects `bare` and can read refs/history somewhat, but file browsing/actions and conversion are not documented; UI assumes working tree in places.
- **Target state:** Open bare repo: history, reflog, committed file tree/blob view, fetch/push, branch/tag/remote/upstream, linked worktree management, clear "bare" badge and disabled working-tree actions with reasons. Safe conversion wizard for genuine bare repo: preview HEAD/path, refuse when branch checked out elsewhere/busy/unsafe layout, stage copy beside original, move Git metadata to `.git` and checkout files, preserve backup/recovery journal; recovery on interruption. No destructive conversion without explicit confirmation. Disable bare setting repair for misconfigured existing checkout with safe config fix.
- **Implement:** backend mode capability matrix; repository/file read APIs by revision for bare; conversion engine with temp staging/recovery journal and tests on temp repos; UI disable states/badges; docs `BARE_REPOS.md`.
- **Acceptance:** bare history/files readable; unavailable actions clearly disabled; conversion succeeds on clean bare fixture, refuses unsafe cases, resumes after simulated interruption; original retained on failure; tests.
- **Skip/defer note:** Niche; skip unless admin/bare users are target.

#### 3.3.2 Git Flow depth: presets, hook/filter lifecycle, conflict preview, Undo Finish, `.gitflow` trust

- **Priority:** P2 · **User impact:** Medium (teams using Git Flow) · **Growth impact:** Medium–High differentiation · **Effort:** XL · **Risk:** High
- **Depends on:** existing `gitflow.rs` and tests
- **Current state:** `gitflow.rs` implements config/init/start/finish/abort with pending step file; docs mark not runtime-tested; no presets/git-flow-next AVH compatibility, conflict/risk preview, update/integrate, hooks/filters, `.gitflow` file trust, Undo Finish, worktree branch start. GitComet documents a deep implementation.
- **Target state:** Decide scope in a dedicated spec (`docs/GIT_FLOW_SPEC.md`) before coding. Minimum viable depth: presets (classic/GitHub/GitLab), finish conflict/risk preview via temporary merge-tree checks, update-instead-of-finish option, hook support (`pre-flow-*`/`post-flow-*`), finish Undo for local-only unpushed steps, `.gitflow` file import/export with trust for path keys, branch start in managed worktree optional. Interoperate with git-flow AVH/next keys and Sourcetree; never copy their code. Full parity may be split into sub-points after spec.
- **Acceptance:** spec lists supported commands exactly; tests cover config round-trip/happy path/conflicts/abort/undo guard; real temp repo integration tests; docs honest about limitations; no surprise destructive pushes.
- **Skip/defer note:** Large effort; likely skip/defer unless Git Flow is a target audience. Do not claim deep support before this.

#### 3.3.3 git-annex support

- **Priority:** P3 · **User impact:** Low niche (research/data archives) · **Growth impact:** Low–Medium differentiation · **Effort:** XL · **Risk:** Medium–High
- **Depends on:** none; `git annex` installed by user
- **Current state:** Not supported.
- **Target state:** If pursued: show annexed files and presence (from Git/annex branch without invoking annex often), diff cards with key/size, get/drop/copy/move commands, special remote management, adjusted branch handling; disable line/blame actions; never let annex commit implicitly. Must run only on user command, detect tool missing, no shell.
- **Implement:** dedicated spec + backend tool wrapper/parsers + UI; fake tool tests; docs. Optional (`optionally enabled`).
- **Skip/defer note:** Strong candidate to skip unless target users need it.

#### 3.3.4 Multi-window workbench and per-window themes

- **Priority:** P2 · **User impact:** Medium–High for power users/multi-monitor · **Growth impact:** Medium · **Effort:** XL · **Risk:** High
- **Depends on:** tab model/session refactor (`2.2.2` helpful)
- **Current state:** Single-window tabbed app with persisted tabs; Tauri multi-window not used for repositories; repo groups/workspaces server-shared; theme/font global profile.
- **Target state:** Open additional repository windows, move repo tab between windows or restore saved workspaces (group of open repos/layout), per-window theme override and layout persistence; shared backend services/sessions safe across windows; commands/events routed by window; no duplicate fetch storms; close/restore semantics clear. This is a large architectural change; write ADR/spec first.
- **Acceptance:** ADR + tests for multiwindow session/state isolation; no duplicated event handling; tabs move without losing drafts; theme per window persists; crash/close safety. Likely split into 3.3.4.x after spec.
- **Skip/defer note:** High complexity; defer until core UX stabilized.

### 3.4 Growth: forge review, teams, agents and new capabilities

#### 3.4.1 Pull/merge request review upgrades (stacked PRs, merge queue, viewed files, saved filters)

- **Priority:** P1 for growth · **User impact:** High for teams · **Growth impact:** High (competitive with GitComet Pro while staying free) · **Effort:** XL · **Risk:** High (provider API differences)
- **Depends on:** existing integrations in `services/providers.rs`, `PullRequestsPages.tsx`, `GithubSecurityPanel.tsx`, etc.
- **Current state:** Already broad provider coverage, PR list/detail/create, inline suggestions, reviews, checks, merge; gaps relative to best-in-class review: per-file viewed state synced where forge supports, stacked PR base handling, merge queue/auto-merge per provider, saved filters, richer review-request inbox, post-merge branch/worktree cleanup.
- **Target state:** Split into provider-specific sub-points after API audit:
  - 3.4.1.1 Viewed-file state sync + "only changed since last review" tracking (provider capabilities permitting; local fallback).
  - 3.4.1.2 Stacked PR base/merge workflow where provider supports (GitHub/GitLab etc.) with clear unsupported fallback.
  - 3.4.1.3 Auto-merge/merge-queue controls surfaced per provider capability.
  - 3.4.1.4 Saved filters/search, review inbox across repositories/accounts, quick approve/request changes/comment draft flow.
  - 3.4.1.5 Post-merge cleanup: delete remote/local branch, remove linked worktree, switch to base branch (with confirmation).
- **Acceptance:** each sub-point has provider capability matrix, mock-server tests, UI flow, error handling, no token leaks; no feature shown if provider API unsupported; docs updated in `PROVIDER_FEATURE_GAPS.md`.
- **Skip/defer note:** Already strong free breadth; prioritize sub-points based on user feedback. Keep all free.

#### 3.4.2 Gitea / Forgejo / Codeberg provider support

- **Priority:** P2 · **User impact:** Medium · **Growth impact:** Medium (self-hosted/open-source communities) · **Effort:** L · **Risk:** Medium
- **Depends on:** provider adapter pattern; API docs
- **Current state:** GitHub/GitLab/Bitbucket/Azure/Jira/Trello supported; no Gitea/Forgejo.
- **Target state:** Token sign-in + test connection, repo list, pull requests (list/detail/create/review/comment/merge where API permits), issues (list/create/update) with provider capability flags; self-hosted base URL validation, HTTPS enforcement, encrypted tokens, askpass support for Git HTTPS; mock-server tests; docs.
- **Acceptance:** provider adapters pass mock HTTP flows; unsupported actions return explicit errors; token never logged; UI shows capability-aware controls; live verification documented as pending or performed.
- **Skip/defer note:** Depends on target audience; can defer.

#### 3.4.3 Team Server: shared conflict playbooks, policies and team workflows

- **Priority:** P2 · **User impact:** Medium–High for teams · **Growth impact:** High differentiation (neither product currently combines team server with local conflict guidance) · **Effort:** L–XL · **Risk:** Medium
- **Depends on:** existing `server/`, `services/team.rs`, conflict engine
- **Current state:** Team Server has orgs/roles/teams/shared repo groups/Radar/presence/audit/analytics/directory/SSO/AI policies. No shared merge conflict rules or repo onboarding profiles.
- **Target state:** Team admins publish conflict-resolution guidance/branch naming/commit conventions/submodule rules/setup checklists; desktop optionally syncs them and merges into local suggestion reasons or warnings (clearly labelled team policy, overridable unless org policy says hard); no code/content uploaded; audit when policies change/pushed; SSO/RBAC reuse. Also local-only conflict playbooks without server.
- **Implement:** server schema/API/UI + desktop client + policy evaluation in conflict UI/rebase warnings; tests with mock/team server; docs; privacy review.
- **Acceptance:** admin can create/publish playbook; desktop shows rules at conflict/rebase without auto-mutating; disabled/offline falls back gracefully; audit logs; no source code leaves client.
- **Skip/defer note:** Growth bet aligning with Team Server audience; requires clear UX so it doesn't feel intrusive.

#### 3.4.4 Agent Tideboard worktree profiles and optional agent review reports

- **Priority:** P1/P2 for growth · **User impact:** High for AI-agent users · **Growth impact:** High differentiation vs GitComet Pro agents · **Effort:** L–XL · **Risk:** Medium–High
- **Depends on:** existing `services/agents.rs`, `Portable PTY`, conflict/rebase completion
- **Current state:** Agent Tideboard creates worktrees/branches, setup scripts, PTY terminal, replay buffer, start/stop/restart/remove, push/PR helpers. No reusable profiles, no submodule/bootstrap checks, no multi-agent review report.
- **Target state (split after spec):**
  - 3.4.4.1 Reusable worktree profiles: label, base branch, agent command, setup scripts, env file copy list, submodule init, health check command, cleanup rules; choose profile when starting run; audit secrets not printed/logged; share via Team Server optional.
  - 3.4.4.2 Runner diagnostics: preflight checks (tool installed, branch clean, disk space, setup failure capture) with retry/continue options; terminal scrollback safe bounds.
  - 3.4.4.3 Multi-agent review report: run 2+ configured agent CLIs or AI providers against a branch/PR diff in isolated worktrees, collect outputs, present combined findings tied to files/lines with explicit "no auto-post/merge" and cost notice; user reviews/edits before posting as PR review. Works with BYOK/local; no mandatory cloud.
  - 3.4.4.4 Worktree + submodule bootstrap recipe integration with `1.1.1`/`1.1.3`.
- **Acceptance:** profiles stored locally, no hidden network, paths contained; profile setup scripts run only in the run's PTY terminal after the user starts the run and are documented as user-authored shell scripts; tests with fake agent/script; UI flows; review report posts nothing automatically; docs/privacy clear.
- **Skip/defer note:** Choose `3.4.4.1` first if pursuing; review reports depend on product appetite and cost transparency.

#### 3.4.5 New capabilities neither compares fully supports (category bets)

Pick individually only after Phase 2; each needs a short design note and clear user story.

- **3.4.5.1 `git rerere` manager** — Priority P2 · Effort M · Risk Medium. Surface recorded reuse resolutions, enable/disable per repo, show when Git auto-reused a recorded resolution, allow forget/clear with confirmation, explain why merge result may already be partially resolved. Backend wraps Git config/rerere status and files without mutating user content unexpectedly; tests with scripted conflicting rebase + rerere.
- **3.4.5.2 Automated `git bisect run` dashboard** — Priority P2 · Effort M · Risk Medium. Extend existing manual bisect with optional test/build command, live output/progress, cancel/reset cleanup, first-bad-commit summary and link in graph. Commands run in repo with user confirmation, timeout/cancel, no shell injection beyond user-authored command semantics; tests with deterministic script.
- **3.4.5.3 Pre-apply rebase simulation and quality gate** — Priority P2/P3 · Effort XL · Risk High. In Revise-on-Top, offer simulate on temporary refs/worktree, show resulting commit/tree changes and optionally run a user-configured verify command per commit or at tip before Apply; cancel cleans temp worktree/refs. Requires careful safety/performance; depends on `3.1.1` tooling and `1.4.x`. Tests with temp repos and conflict/rollback.
- **3.4.5.4 Token-level semantic staging** — Priority P3 · Effort XL · Risk High. Depends on structural diff (`2.1.6`); allow choosing syntax tokens/changed blocks and automatically include required containing lines in real Git patch with clear preview; reject unsupported languages/files; extensive tests for line-ending/newline integrity. Only pursue if structural diff is solid; do not expose fake token patches that corrupt files.
- **3.4.5.5 Cross-file AI merge consistency review** — Priority P2 · Effort L · Risk Medium. After resolving conflicts across multiple files, optional Atlas AI/static check tool analyses merged output for obvious inconsistency (tests/build command or AI review with send confirmation) before Continue; never auto-fixes/writes; local-only summary and usage ledger apply. Tests with mock provider/server; no source leakage without confirmation.
- **3.4.5.6 Shared local/team conflict playbooks** — overlaps `3.4.3`; keep under Team Server so one implementation.

### 3.5 Phase 3 verification and go/no-go gates

- **3.5.1 Performance report published and reviewed** (`3.1.1`–`3.1.2`): reproducible results, README/site claims updated only with evidence.
- **3.5.2 Platform release matrix updated and smoke-tested** (`3.2.x`): each new artifact installed on real/emulated target, signed where claimed, release notes and download page updated.
- **3.5.3 External dependency/security review** (`2.1.6`, `2.1.2` Mermaid, `3.3.x`, CLI): licences added to `THIRD_PARTY_NOTICES.md`, `npm audit`/`cargo audit` reviewed, no AGPL code incorporated into MIT build without explicit compatible decision (AGPL code cannot simply be mixed into MIT distribution; prefer permissive dependencies or user-installed optional tools).
- **3.5.4 Docs, changelog and provenance** updated for all shipped Phase 3 points; limitations truthful.

---

## 4. Cross-phase dependency map (quick view)

| Work item | Hard dependencies | Soft dependencies |
| --- | --- | --- |
| 1.1.1 Submodule auto refresh | none | 1.1.2, 1.1.3 |
| 1.1.2 Pointer following | 1.1.1 | 1.1.3 |
| 1.1.3 Dirty-submodule choices | 1.1.1 | — |
| 1.1.4 Push guard | 1.1.1, 1.1.3 | 2.6.1 |
| 1.1.5 Submodule details/diff | none | 1.3.1 (diff card styling) |
| 1.1.6 Parent record from submodule | 1.1.1, 1.1.4 | — |
| 1.2.1 Guide overflow | none | all conflict UI points |
| 1.2.2 Right rail operation mode | none | 1.2.1 |
| 1.2.3 Decision undo/redo | 1.2.1 | 1.3.3, 1.3.4 |
| 1.2.4 Keyboard/a11y | 1.2.1, 1.2.3 | 1.3.2 |
| 1.3.1 Aligned three-way rows | 1.2.1 | 1.3.2–1.3.4 |
| 1.3.2 Two-way/overview | 1.3.1 | 1.2.4 |
| 1.3.3 Split/join | 1.3.1 | 1.2.3 |
| 1.3.4 Manual alignment | 1.3.1 | 1.2.3 |
| 1.3.5 Auto-solve on open | 1.2.3 (recommended) | — |
| 1.3.6 Specialised conflict views | none | 2.1.1 for image binary |
| 1.4.1 Drag reorder | none | 1.4.2–1.4.6 |
| 1.4.2 Autosquash | 1.4.1 | 1.4.3 |
| 1.4.3 Combined squash message | 1.4.1, 1.4.2 | 1.4.4 |
| 1.4.4 Squash range | 1.4.3 | — |
| 1.4.5 Interactive cherry-pick | 1.4.1 | 1.4.2/1.4.3 optional |
| 1.4.6 Rebase guard refinements | triggers | — |
| 2.1.1 Image diff | none | 2.1.6, 1.3.6 |
| 2.1.2 Markdown/Mermaid | none | 2.1.1 for images |
| 2.1.3 Collapse/stream | none | 2.1.4 |
| 2.1.4 Search/marker map | 2.1.3 optional | — |
| 2.1.5 Diff hardening | none | 2.1.6, 2.4.3 |
| 2.1.6 Structural diff | 2.1.5 | benchmark 3.1.1 |
| 2.2.1 Open in new worktree | none | 2.2.2 |
| 2.2.2 Tab grouping/sort/badges | none | 2.2.3, 2.2.5 |
| 2.2.3 Other worktree status | 2.2.2 | 2.2.6 |
| 2.2.4 Update branch elsewhere | 2.2.2, 2.2.3 | 2.6.2 |
| 2.2.5 Shared fetch/name | 2.2.2 | — |
| 2.2.6 Safer removal | none | 1.1.3 optional |
| 2.3.1 Explorer | none | 2.1.2, 2.3.2 |
| 2.3.2 File ops + undo | 2.3.1 | 2.3.4 |
| 2.3.3 Documents | 2.3.1 optional | 2.3.4 |
| 2.3.4 Editor save safety | 2.3.1 optional | 2.3.2/2.3.3 |
| 2.4.1 LFS visibility | none | 2.1.1 |
| 2.4.2 LFS locks/push | 2.4.1 | — |
| 2.4.3 Filtered textconv | 2.1.5 | — |
| 2.5.1 Headless mergetool | 1.3.1/1.3.5 (quality) | 2.5.2 |
| 2.5.2 Setup/uninstall | 2.5.1 | — |
| 2.5.3 Conflict prefs | 1.3.x | 2.5.1 |
| 2.6.1 Push up to here | 1.1.4 | — |
| 2.6.2 Pull/update branch UI | 2.2.4 | — |
| 2.6.3 Signature verification pref | none | — |
| 2.6.4 Hidden refs | none | — |
| 2.6.5 Back/Forward + go-to | none | — |
| 2.6.6 Shortcut cheat sheet | new shortcuts from 1.x/2.x | — |
| 3.1.1 Benchmark harness | none | 3.1.2, 3.1.3, 2.1.6 |
| 3.1.2 Performance work | 3.1.1 | — |
| 3.1.3 Long-session profiling | 3.1.1 | — |
| 3.2.1 Signing/packages | budget/cert | — |
| 3.2.2 ARM64 builds | runners/hardware | — |
| 3.2.3 macOS | hardware + funding | — |
| 3.2.4 Crash reports | none | — |
| 3.3.1 Bare repos | none | — |
| 3.3.2 Git Flow depth | spec | — |
| 3.3.3 git-annex | spec | — |
| 3.3.4 Multi-window | ADR + refactor | 2.2.2 |
| 3.4.1 PR review upgrades | provider APIs | 3.4.5.1? no |
| 3.4.2 Gitea/Forgejo | provider adapter pattern | — |
| 3.4.3 Team conflict playbooks | Team Server | conflict/rebase points |
| 3.4.4 Agent Tideboard profiles/reports | agents service | 1.1.x, 3.4.3 optional |
| 3.4.5 New bets | individual specs | noted per point |

---

## 5. Effort and priority summary

| Bucket | Items | Notes |
| --- | --- | --- |
| **P0 — do first** | 1.1.1, 1.1.2, 1.1.3, 1.2.1, 1.2.2, 1.3.1, 1.3.5, 1.4.1, 1.5.1–1.5.3 | Trust/safety + flagship conflict/rebase foundation. 1.1.2 and 1.3.1 are the largest here. |
| **P1 — high value** | 1.1.4, 1.1.5, 1.2.3, 1.2.4, 1.3.2, 1.4.2, 1.4.3, 2.1.1, 2.1.2, 2.1.3, 2.1.4, 2.1.5, 2.2.1–2.2.6, 2.3.1, 2.3.2, 2.3.4, 2.4.1, 2.5.1, 2.6.1–2.6.3, 3.1.1, 3.4.1, 3.4.4.1 | Bulk of visible product lift and growth. Select sub-points rather than all at once. |
| **P2 — later/nice** | 1.1.6, 1.3.3, 1.3.4, 1.3.6, 1.4.4–1.4.6, 2.1.6, 2.2.5, 2.2.6 subset, 2.3.3, 2.4.2, 2.4.3, 2.5.2, 2.5.3, 2.6.4–2.6.6, 3.1.3, 3.2.2, 3.2.4, 3.3.1, 3.3.2, 3.3.4, 3.4.2, 3.4.3, 3.4.4.2–3.4.4.4, 3.4.5.1/3.4.5.2/3.4.5.5 | Specialised or higher-risk; revisit after user feedback. |
| **P3 / blocked / skip by default** | 3.2.1 (budget), 3.2.3 (hardware/funding), 3.3.3 (annex), 3.4.5.3/3.4.5.4 (research-heavy) | Mark Skip/Defer unless strategy changes. |

**Quick-start recommendation:** If you want a fast, high-trust first release, start with **1.1.1 + 1.1.3 + 1.1.5 + 1.2.1 + 1.2.2 + 1.2.3 + 1.3.5 + 1.4.1 + 1.4.2 + 1.4.3**. That fixes the misleading submodule preference, fixes the visible Conflict Studio defect, adds decision undo/auto-solve and gives rebase the drag/autosquash/message-preview polish users notice first.

---

## 6. Per-point selection sheet

Mark one column per item before starting a phase. IDs are stable; unmarked items remain available later.

### Phase 1 selection

| ID | Item | Pick | Defer | Skip |
| --- | --- | --- | --- | --- |
| 1.1.1 | Wire submodule auto-refresh | [ ] | [ ] | [ ] |
| 1.1.2 | Automatic pointer following with opt-out | [ ] | [ ] | [ ] |
| 1.1.3 | Dirty-submodule guard & choices | [ ] | [ ] | [ ] |
| 1.1.4 | Push guard for unpublished submodule commits | [ ] | [ ] | [ ] |
| 1.1.5 | Submodule details & pointer diff card | [ ] | [ ] | [ ] |
| 1.1.6 | Record submodule commit in parent | [ ] | [ ] | [ ] |
| 1.2.1 | Fix Conflict Studio guide overflow/responsive layout | [ ] | [ ] | [ ] |
| 1.2.2 | Declutter right rail during active operation | [ ] | [ ] | [ ] |
| 1.2.3 | Per-block undo/redo and reset | [ ] | [ ] | [ ] |
| 1.2.4 | Conflict Studio keyboard/focus/a11y polish | [ ] | [ ] | [ ] |
| 1.3.1 | Aligned three-way source rows & synced scroll | [ ] | [ ] | [ ] |
| 1.3.2 | Two-way mode, hide-resolved, overview column | [ ] | [ ] | [ ] |
| 1.3.3 | Split/join conflict blocks | [ ] | [ ] | [ ] |
| 1.3.4 | Manual line alignment | [ ] | [ ] | [ ] |
| 1.3.5 | Opt-in auto-solve on file open | [ ] | [ ] | [ ] |
| 1.3.6 | Specialised binary/keep-delete/add-add views | [ ] | [ ] | [ ] |
| 1.4.1 | Drag reorder commits + keyboard fallback | [ ] | [ ] | [ ] |
| 1.4.2 | Autosquash detection/toggle | [ ] | [ ] | [ ] |
| 1.4.3 | Combined squash-message preview/editor | [ ] | [ ] | [ ] |
| 1.4.4 | Dedicated squash-range action | [ ] | [ ] | [ ] |
| 1.4.5 | Interactive multi-commit cherry-pick | [ ] | [ ] | [ ] |
| 1.4.6 | Rebase guard and preview refinements | [ ] | [ ] | [ ] |
| 1.5.1 | Phase 1 automated coverage | [ ] | [ ] | [ ] |
| 1.5.2 | Phase 1 docs/changelog/limitations | [ ] | [ ] | [ ] |
| 1.5.3 | Phase 1 packaged smoke/evidence | [ ] | [ ] | [ ] |

### Phase 2 selection

| ID | Item | Pick | Defer | Skip |
| --- | --- | --- | --- | --- |
| 2.1.1 | Image preview and image diff | [ ] | [ ] | [ ] |
| 2.1.2 | Rendered Markdown + Mermaid previews | [ ] | [ ] | [ ] |
| 2.1.3 | Collapse unchanged + all-files diff stream | [ ] | [ ] | [ ] |
| 2.1.4 | Enhanced diff search + change overview | [ ] | [ ] | [ ] |
| 2.1.5 | Diff data/encoding/line-ending hardening | [ ] | [ ] | [ ] |
| 2.1.6 | Optional structural diff engine | [ ] | [ ] | [ ] |
| 2.2.1 | Open in new worktree from branch dialog | [ ] | [ ] | [ ] |
| 2.2.2 | Worktree tab grouping/sorting/badges | [ ] | [ ] | [ ] |
| 2.2.3 | Other worktree dirty status in history/sidebar | [ ] | [ ] | [ ] |
| 2.2.4 | Update branch checked out elsewhere | [ ] | [ ] | [ ] |
| 2.2.5 | Shared fetch schedule/name/settings | [ ] | [ ] | [ ] |
| 2.2.6 | Safer worktree removal + optional branch delete | [ ] | [ ] | [ ] |
| 2.3.1 | Repository file explorer + preview | [ ] | [ ] | [ ] |
| 2.3.2 | File operations with undo/redo | [ ] | [ ] | [ ] |
| 2.3.3 | Documents: recent/unsaved/outside repo | [ ] | [ ] | [ ] |
| 2.3.4 | Editor autosave/external-change detection | [ ] | [ ] | [ ] |
| 2.4.1 | LFS visibility/pointer cards/download | [ ] | [ ] | [ ] |
| 2.4.2 | LFS locks/track/batch/push safety | [ ] | [ ] | [ ] |
| 2.4.3 | Filtered/encrypted textconv diffs | [ ] | [ ] | [ ] |
| 2.5.1 | Headless mergetool/difftool CLI mode | [ ] | [ ] | [ ] |
| 2.5.2 | setup/uninstall Git config commands | [ ] | [ ] | [ ] |
| 2.5.3 | Conflict marker style/algorithm preferences | [ ] | [ ] | [ ] |
| 2.6.1 | Push up to here | [ ] | [ ] | [ ] |
| 2.6.2 | Pull-from-branch picker + branch update actions | [ ] | [ ] | [ ] |
| 2.6.3 | Signature verification preference + tool status | [ ] | [ ] | [ ] |
| 2.6.4 | Hidden tool refs settings | [ ] | [ ] | [ ] |
| 2.6.5 | Back/Forward timeline + go-to-commit | [ ] | [ ] | [ ] |
| 2.6.6 | Searchable shortcut cheat sheet | [ ] | [ ] | [ ] |
| 2.7.1 | Phase 2 automated/visual verification | [ ] | [ ] | [ ] |
| 2.7.2 | Phase 2 docs/README/site refresh | [ ] | [ ] | [ ] |

### Phase 3 selection

| ID | Item | Pick | Defer | Skip |
| --- | --- | --- | --- | --- |
| 3.1.1 | Large-repo benchmark harness + report | [ ] | [ ] | [ ] |
| 3.1.2 | Performance optimizations from benchmark | [ ] | [ ] | [ ] |
| 3.1.3 | Long-session memory/battery profiling | [ ] | [ ] | [ ] |
| 3.2.1 | Windows signing + extra distribution | [ ] | [ ] | [ ] |
| 3.2.2 | Windows/Linux ARM64 builds | [ ] | [ ] | [ ] |
| 3.2.3 | macOS build/signing (blocked until funded) | [ ] | [ ] | [ ] |
| 3.2.4 | Local-first crash capture/next-launch report | [ ] | [ ] | [ ] |
| 3.3.1 | Bare repository browsing/conversion | [ ] | [ ] | [ ] |
| 3.3.2 | Git Flow depth | [ ] | [ ] | [ ] |
| 3.3.3 | git-annex support | [ ] | [ ] | [ ] |
| 3.3.4 | Multi-window workbench/per-window themes | [ ] | [ ] | [ ] |
| 3.4.1 | PR review upgrades | [ ] | [ ] | [ ] |
| 3.4.2 | Gitea/Forgejo/Codeberg support | [ ] | [ ] | [ ] |
| 3.4.3 | Team conflict playbooks/policies | [ ] | [ ] | [ ] |
| 3.4.4 | Agent Tideboard profiles/reports | [ ] | [ ] | [ ] |
| 3.4.5.1 | git rerere manager | [ ] | [ ] | [ ] |
| 3.4.5.2 | Automated git bisect run | [ ] | [ ] | [ ] |
| 3.4.5.3 | Pre-apply rebase simulation gate | [ ] | [ ] | [ ] |
| 3.4.5.4 | Token-level semantic staging | [ ] | [ ] | [ ] |
| 3.4.5.5 | Cross-file AI merge consistency review | [ ] | [ ] | [ ] |
| 3.5.1–3.5.4 | Phase 3 gates (benchmark/platform/deps/docs) | [ ] | [ ] | [ ] |

---

## 7. Explicitly deferred by default (unless product direction changes)

| Item | Why deferred by default | Revisit trigger |
| --- | --- | --- |
| macOS release | No Mac hardware/Apple signing budget | Sponsorship funds hardware + signing, or a trusted maintainer with hardware joins |
| git-annex | Niche audience, large surface | Clear user demand from research/data-archive teams |
| Gitea/Forgejo | Provider work has maintenance cost; current broad coverage is a strength | User requests or self-hosted community push |
| Multi-window workbench | High architectural complexity; single window still works | Power-user demand after Phase 2 |
| Token-level semantic staging | Depends on structural diff maturity; risk of corrupt patches | Structural diff engine shipped and stable |
| Full Git Flow parity | Large, tricky state machine; current basic flow is not runtime-verified | Teams explicitly request Git Flow workflows and sponsor/test them |
| Complete exact competitor UI/labels/assets | Provenance and originality rules forbid copying | Never — implement equivalent behavior in AtlasGit's own design |

---

## 8. Decision log

Update this table after reviewing the selection sheets; it becomes the input for the next "Start phase" request.

| Item ID | Decision (Pick/Defer/Skip) | Note / date |
| --- | --- | --- |
| 1.1.1 | | |
| 1.1.2 | | |
| 1.2.1 | | |
| 1.2.2 | | |
| 1.3.1 | | |
| 1.4.1 | | |
| 2.1.1 | | |
| 3.1.1 | | |
| (add more rows as decisions are made) | | |
