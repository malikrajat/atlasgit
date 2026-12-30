# Git Operations (Rust engine)

All Git mutations execute real `git` processes launched with argument arrays (never a shell) from `src-tauri/src/git/runner.rs`. Repository paths are canonicalized; safe repository-relative paths are enforced for file operations; timeouts and non-interactive prompts (`GIT_TERMINAL_PROMPT=0`) are set; failures surface Git stderr. The typed dispatch table lives in `src-tauri/src/git/engine.rs`.

## Command coverage

| Area | Commands (IPC keys) | Rust module | Verification |
|---|---|---|---|
| Snapshot / discovery | `getState`, `refreshKnownRepos`, `init`, `clone` | `repository.rs`, `engine.rs` | `cargo test` snapshot/stage/commit; Tauri UI opened real repo, initialized/restore layout; clone/init UI wired |
| Daily commands | `getState`, `getStatus`, `getDiff`, `checkout`/`switch`, `restore`, `reset`, `revert`, `rebase`, `cherryPick`, `cherry`, `createTag`, `pushTag`, `gitShow`, `getReleaseNotes`, `getReflog`, `getBlame`, `shortlog`, `bisect`, `getConfig`, `setConfig`, `unsetConfig`, `runMaintenance` | `advanced.rs`, `diff.rs`, `stash_tags.rs`, `engine.rs` | Git menu and Command Palette actions; integration/unit coverage for status, restore, show, shortlog, cherry, release notes and config unset |
| Graph & commits | `getGraph`, `getCommitDetails`, `getFileAtRevision`, `getBlame`, `getFileHistory`, `getReflog`, `compareRefs` | `graph.rs`, `diff.rs` | graph/decoration/details covered by `cargo test`; UI graph + commit details + tree view verified in Tauri (screenshots 71/64) |
| Diffs | `getDiff` for worktree/staged/untracked/commit/commit-to-worktree/range/stash, `getFileContent`, `readEditorFile`, `writeEditorFile`, `saveFileContent` | `diff.rs`, `diffparse.rs`, `staging.rs` | unified parser/partial patch tested in `cargo test`; worktree diff tested |
| Staging & index | `stage`, `unstage`, `stageAll`, `unstageAll`, `stageHunk`, `discardHunk`, `discardFiles`, `discardAll` | `staging.rs` | path stage/unstage covered by Rust test; partial patch builder tested; hunk/discard use real `git apply --cached/--reverse` |
| Commits | `commit` (summary/description/amend/allow-empty/signoff/sign/no-verify/co-authors) | `staging.rs` + `engine.rs` mutate wrapper | Rust `create_commit` test; Tauri conflict merge committed; commit form wiring present |
| Branches | `createBranch`, `deleteBranch`, `renameBranch`, `pinBranch`, `checkout`, `setUpstream` | `branching.rs` | create/checkout used in conflict test; Tauri UI branch creation verified in flow test |
| Merge/rebase/history edit | `merge`, `rebase`, `cherryPick`, `revert`, `reset`, `abortOperation`, `continueOperation`, `skipOperation`, `getInteractiveRebasePlan`, `runInteractiveRebase` | `branching.rs`, `rebase.rs` | real merge conflict + resolve + continue tested in Rust; interactive rebase path (self-executable `--atlas-rebase-helper seq|msg` editor queue + reword/fixup/pick plan) exercised end-to-end by `ai_features` Rust test and the release UI recompose flow, including continue-after-conflict wiring in `continue_operation` |
| Stash & tags | `stashPush`, `stashApply`, `stashDrop`, `stashBranch`, `createTag`, `deleteTag`, `pushTags` | `stash_tags.rs` | implemented using real Git; `stashPush` with AI-drafted message + include-untracked verified in release UI (`git stash list` shows approved message, tree clean, untracked file captured); stash graph rows verified; apply/drop/branch and tag flows still manual-matrix pending |
| Remotes & sync | `addRemote`, `removeRemote`, `renameRemote`, `setRemoteUrl`, `fetch`, `pull`, `push`, `deleteRemoteBranch`, `pruneRemotes` | `branching.rs` | real Git commands/error surfaces; network flows require user remote credentials (not live-tested) |
| Advanced Git | `bisect`, `getBisectState`, `addNote`, `getNote`, `removeNote`, `addWorktree`, `removeWorktree`, `pruneWorktrees`, `lockWorktree`, `submoduleAction`, `lfsAction`, `getHooks`, `createHook`, `getConfig`, `setConfig`, `createPatch`, `applyPatch` | `advanced.rs` | ported with argument validation; worktree add/remove (incl. dirty-worktree refusal then force removal, branch preserved) exercised by `agent_sessions` test and release UI agent lifecycle; bisect/LFS/submodule/hook/notes/patch paths not yet runtime-tested |
| Gitflow | `getGitflow`, `saveGitflow`, `initGitflow`, `startGitflow`, `finishGitflow`, `abortGitflow` | `gitflow.rs` | config/start/finish state machine ported with pending step file under `.git/atlasgit-gitflow.json`; not runtime-tested |
| Conflicts | `getConflictFile`, `getConflictFileAtPath`, `resolveConflict`, `resolveBinaryConflict` | `conflict.rs` | conflict marker parser/resolver unit-tested; full merge conflict resolve via Rust backend + UI verified (manual incoming + AI suggestion + merge continue) |
| Undo / redo | `undo`, `redo`, `getUndoState` | `undo.rs` | ref-snapshot undo journal with safety stash on hard undo; mutation wrapper stores pending undo on conflicts/in-progress; not yet UI-tested in Rust |
| Files & tools | `createFile`, `deleteFile`, `createPatch`, `applyPatch`, `openInExternal` | `staging.rs`, `advanced.rs`, `engine.rs` | editor/file operations wired; external tools require user configuration |

## Conflict-resolution design (difficulty: very easy UI flow)

1. Conflict state is detected from real index status (`U` states / `git diff --name-only --diff-filter=U`) and operation files (`MERGE_HEAD`, `REBASE_HEAD`, etc.).
2. The right panel lists conflicted files with status badge and one-click **Resolve**; a banner shows merge/rebase progress, Continue, Skip, Abort.
3. The Conflict Editor reads `git show :1:path` (base), `:2:path` (current/ours), `:3:path` (incoming/theirs), and the working file, then parses standard 2-way and diff3 markers into segments.
4. One click on a conflict block’s **Current / Incoming / Both / Base** button fills that block’s resolved lines in the merged output. Prev/Next navigate multiple blocks; **Reset to conflict blocks** restores quick accepts after manual edits; manual output edits disable quick accepts to avoid overwriting user text.
5. **Save & Mark Resolved** refuses to stage while conflict markers remain or unresolved blocks exist without manual edits; on success it writes the working file and runs `git add -- path`.
6. **Suggest resolution with AI** sends stages to the configured provider only after confirmation and redaction, shows a suggestion panel; nothing is written until **Apply to Output** and then **Save & Mark Resolved**.
7. When all conflicts are resolved and staged, **Continue merge/rebase** runs the real Git continuation and completes the operation. Binary conflicts offer explicit “Keep Current Version / Keep Incoming Version” choices.

## AI recompose via interactive rebase

The AI Commit Planner for existing commits (`ai.invoke('recomposePreview')` / `recomposeApply`) builds on the generic interactive-rebase engine (`git/rebase.rs`):

1. The backend validates the selection (checked-out local branch, clean working tree, contiguous first-parent range, no merge commits up to HEAD, no root commit) and sends commits + diffs to the AI provider.
2. `recomposePreview` returns validated groups; any selected commit omitted by the model is kept as its own group with its original message.
3. After the user reviews/edits/reorders the plan, `recomposeApply` re-validates every commit is covered exactly once and runs `run_interactive_rebase` with `reword <first-sha>` + `fixup <remaining-sha>` per group and `pick` for newer commits; co-authors from combined commits get `Co-authored-by` trailers.
4. `GIT_SEQUENCE_EDITOR`/`GIT_EDITOR` are pointed at the app binary in helper mode (`--atlas-rebase-helper seq|msg <plan> <file>`), which writes the todo list and feeds each queued message to Git. If the replay conflicts, the rebase stays paused as a normal in-progress operation and `recomposeApply` returns `paused: true`; `continueOperation` keeps the helper editor env wired while the plan file exists so remaining reword messages still apply. The plan file is removed when the rebase completes or aborts.

## Tested evidence

- `cargo test --manifest-path src-tauri/Cargo.toml`: **12/12 test functions passing** across `rust_core.rs` (6), `provider_adapters.rs` (3), `ai_features.rs` (2) and `agent_sessions.rs` (1), plus two harness-less helper binaries (`rebase_helper`, `fake_agent`). See `docs/TESTING_STRATEGY.md` for the per-test breakdown.
- Release UI flows verified through `tools/tauri-ai-flow.mjs` (screenshots `80-*`–`89-*`) and the earlier conflict/provider flows (`70-*`–`77-*`).
- Tauri UI conflict session: merge with 2 conflicted files; manual quick-accept wrote `const value = "incoming";` for `conflict.txt`; AI suggestion wrote `const merged = true;` for `ai.txt` after explicit Apply; Continue merge produced merge commit `828d500` with clean working tree.
