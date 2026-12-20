# Automatic Garbage Collection

AtlasGit runs its own background garbage collection in the Rust backend (`src-tauri/src/services/gc.rs`) **in addition to** Git's opportunistic `git gc --auto`. Git's automatic GC only triggers when its internal thresholds are hit on repository operations, so idle or heavily used repositories can keep stale packs/loose objects, orphaned worktrees, old logs, temp downloads, idle session buffers and aged database rows indefinitely. This service fills that gap for lower disk usage, a smaller SQLite database and less RAM, while staying conservative about user data.

## Schedule and controls

- **Default:** enabled, runs shortly after startup (20 s delay) and then every **6 hours** (configurable 1–168 hours). A lightweight scheduler thread wakes every 30 s and only starts a run when the interval has elapsed since the last recorded run.
- **Preferences ▸ General ▸ Garbage collection & storage:**
  - `autoGarbageCollection` (default `true`) — master switch.
  - `autoGcIntervalHours` (default `6`, range 1–168) — background interval.
  - `autoGcGitRepositories` (default `true`) — also run Git GC/worktree prune on known repos.
  - `autoGcRetentionDays` (default `30`, range 1–365) — age threshold for stale sessions/worktree dirs/old installers/undo rows.
- **On demand:** Preferences button **Run garbage collection now**, or command palette **“Run Garbage Collection & Cleanup Now”**.
- **IPC (Rust):** `app.runGarbageCollection({ includeGit? })` and `app.getGarbageCollectionStatus()`. Backend actions: `runGarbageCollection`, `getGarbageCollectionStatus` in `dispatch.rs`. A run emits a `gcStatus` event and stores the summary in `kv` key `gc:lastRun`.
- **Concurrency:** an atomic guard prevents overlapping runs; a second trigger returns “Garbage collection is already running.”
- **Logging:** summary written via `logger.info("gc", ...)`; per-repository Git failures logged as warnings with up to 10 entries in the summary.

## What is cleaned

### 1. SQLite database (`Store::gc_database`)
- `ai_usage` rows older than `max(retentionDays, 180)` days.
- `undo_entries` rows where `undone = 1` and older than 7 days, or any entry older than `retentionDays`.
- Orphaned `preferences` rows whose profile no longer exists.
- Orphaned `provider_configs` and `ai_providers` whose `profileId` no longer exists, plus their encrypted credential rows (`provider:<id>`, `provider:<id>:refresh`, `provider:<id>:client-secret`, `ai:<id>`).
- Orphaned `kv` entries: `sessionLayout:<pid>`, `team:serverUrl:<pid>`, `team:token:<pid>` for deleted profiles; `undoPending:<repo>` / `pinned:<repo>` for repositories that are neither in `known_repos` nor existing on disk.
- Orphaned `team:token:<pid>` credential rows for deleted profiles.
- `PRAGMA wal_checkpoint(TRUNCATE)` and `PRAGMA optimize` on every run; `VACUUM` when `freelist_count > 64` or free pages exceed 15% of the database, followed by a WAL checkpoint. Summary reports before/after database bytes and freed bytes.

### 2. Agent / terminal sessions (`AgentService::gc`)
- Removes **non-running** session records older than `retentionDays` (no live child process, status not `starting`/`running`); the persisted `agentSessions` registry is rewritten so removed sessions no longer reload.
- Clears and shrinks replay buffers of non-running sessions idle for 24 h+ (frees RAM; running sessions and their output are never touched). Renderer-side xterm scrollback is independent.

### 3. Worktree directories (`cleanup_orphan_worktree_dirs`)
- Removes directories directly under `<dataDir>/worktrees` that are:
  - not referenced by any active session worktree path,
  - older than `retentionDays`,
  - real directories (symlinks and files are skipped), and
  - confirmed to be direct children of the canonical worktrees root.
- Registered Git worktrees themselves are not deleted here; stale admin entries for missing folders are pruned by `git worktree prune` in the Git pass. The main repository is never touched.

### 4. Update and temp files (`cleanup_stale_updates`, `cleanup_stale_temp_files`)
- `<dataDir>/updates`: interrupted `.part`/`.tmp` downloads and leftover `install-update.cmd` scripts older than 1 hour; downloaded installers/packages older than `retentionDays`. Unknown files and symlinks are skipped. The verified update path is re-checked before install, and a currently downloading `.part` is fresh (<1 hour), so active downloads are not disturbed.
- OS temp directory: only regular files with prefix `atlasgit-diff-` older than 24 hours (scratch diff files for external diff tools).

### 5. Logs (`Logger::gc_logs` + rotation)
- On-disk log capped at 5 MB; on write it rotates to `atlasgit.log.1` (removing older rotated file). GC deletes the rotated backup and trims an oversized active log to its most recent half at a line boundary. In-memory ring remains bounded at 1500 entries; log message/detail lengths are clamped.

### 6. Git repositories (`GcService::git_gc`)
- For each known repository path that exists and validates as Git (`validate_repo`):
  - Skips if a merge/cherry-pick/revert/bisect/rebase/sequencer is in progress, or if `index.lock` / `gc.pid` exists.
  - Runs `git gc --auto --quiet` with a 120 s timeout (honored by the Git runner, kills on timeout).
  - If `.git/worktrees` (or common dir worktrees) exists, runs `git worktree prune` with a 30 s timeout.
- Never runs while AtlasGit's own merge/rebase state markers exist; does not force-prune unreachable objects (`--prune=now` is not used), so Git's normal safety window for unreachable objects is preserved.
- Failures are counted/logged; one repository failing never aborts cleanup of the others.

## Summary payload

`runGarbageCollection`/`gc:lastRun` returns:

```json
{
  "trigger": "auto | manual | test",
  "at": 1766...,
  "durationMs": 123,
  "retentionDays": 30,
  "includeGit": true,
  "database": { "aiUsageDeleted": 0, "undoEntriesDeleted": 2, "orphanKvDeleted": 1, "credentialsDeleted": 0, "vacuumed": true, "dbBytesBefore": 123456, "dbBytesAfter": 100000, "freedBytes": 23456 },
  "agents": { "sessionsRemoved": 0, "buffersCleared": 1, "bufferBytesFreed": 51200 },
  "worktrees": { "dirsRemoved": 0, "bytesFreed": 0 },
  "files": { "updateFilesRemoved": 1, "updateBytesFreed": 4096, "tempFilesRemoved": 0, "tempBytesFreed": 0, "logFilesRemoved": 0, "logBytesFreed": 0 },
  "git": { "enabled": true, "reposChecked": 3, "reposCleaned": 3, "reposSkipped": 1, "reposFailed": 0, "failures": [] },
  "totalFreedBytes": 78752
}
```

## Verification

Unit/integration tests inside `src-tauri/src/services/gc.rs` (run with `cargo test --lib`):

- `stale_updates_and_temp_files_are_removed_only_when_old` — deletes stale `.exe`, `.part`, `.cmd` and `atlasgit-diff-*` files, preserves unmanaged and fresh files.
- `orphan_worktree_dirs_respect_active_sessions_and_keep_root` — removes unreferenced old dirs, keeps active session dirs, files and fresh dirs.
- `service_prunes_database_sessions_and_runs_git_gc` — creates a real Git repository, registers it, inserts aged AI usage/undo rows and a stale persisted session, runs the service and asserts counts, `git gc` success, persisted `gc:lastRun`, interval respect, and stale session removal.

Manual check in the app: Preferences ▸ General ▸ **Run garbage collection now** and command palette entry; a toast reports freed MB, rows, sessions, worktree folders and Git repo counts.

## Safety rules

- Never deletes repository source files, user profiles, preferences, credentials of live profiles, active sessions, or running process buffers.
- Only deletes files/directories under app-managed folders (`<dataDir>/updates`, `<dataDir>/worktrees`, logs) or `atlasgit-diff-*` files in the temp directory; skips symlinks.
- Git GC respects in-progress operations and lock files, uses `--auto` with Git's own thresholds/safety, and is time-limited.
- All cleanup errors are best-effort and never crash the app; nothing runs while the app is closed.
