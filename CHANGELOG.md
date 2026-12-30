# Changelog

All notable changes to atlasgit are documented in this file. The in-app
**About → Release history** section renders the same release entries.

## v2.2.0 - 2026-12-30
**A complete daily Git menu: status, diff, switch, restore, reset, revert, rebase, cherry-pick, cherry, tags, releases, blame, reflog, config, aliases, shortlog, show, bisect and garbage collection**

- Added a top-level **Git** menu with icons and matching Command Palette entries for status, working/staged/compare diffs, switch, restore, reset, revert, cherry-pick, git cherry, rebase and interactive rebase, tag and release, show, blame, reflog, shortlog, bisect, config, aliases and `git gc`.
- Added real Git engine commands for `git status`, `git restore` (working tree, index or both from a chosen commit), `git show`, `git shortlog`, `git cherry`, release-note generation, single-tag push and config removal, with the same behavior in the Rust/Tauri backend and the TypeScript fallback engine.
- Added a **Create Release** workflow from the selected commit, tag, or HEAD: it suggests the next semantic tag, generates Markdown notes since the previous tag, creates an annotated local tag, and can push that tag and publish a release through a connected GitHub/GitLab integration.
- Added a **Git Config & Aliases** manager for local and global scopes with search, add, edit, remove, and quick switching between config keys and aliases, plus contextual restore/release shortcuts in file, commit and tag menus.

## v2.1.0 — 2026-12-29
**Smarter repository sorting, readable error pop-ups, footer status ribbon, tooltips, SSH alias resolution, automatic dirty-branch choices and Conflict Studio 2.0**

- Repository listings now default to modified repositories first and clean repositories last, ordered within each status by newest working-tree modification time with a synchronized Last modified column.
- Git errors and rejected pushes/commits now open a readable, scrollable pop-up with a friendly title, concise summary, actionable fix hint, complete raw output and Copy details instead of a narrow toast.
- Moved the branch/changes/Radar/Atlas AI/Support/version ribbon and panel toggles to a true footer, kept repository and branch names on one ellipsized toolbar line, moved the hide-left-panel toggle to the footer, and added global tooltips to every icon-only button.
- Open in browser now resolves SSH host aliases from the user OpenSSH config (including Include files) as well as common provider-prefixed aliases, so aliases such as `my-work` open the real `github.com` or self-hosted hostname.
- Switching or creating branches with uncommitted changes now offers Bring changes / Leave changes / Discard all changes, automatically stashing, switching and restoring linked changes when returning to a branch without blocking on manual Git commands.
- Rebuilt the conflict editor into a guided Conflict Studio with Current/Base/Incoming panes, absolute line numbers and ranges, result preview, recommendations, one-click and batch choices, keyboard shortcuts, drag-and-drop resolution, manual full-file editing and binary conflict cards.

## v2.0.0 — 2026-12-26
**Major release: GitHub & Bitbucket workspace, remote repository browser, folder import, repinned navigation and Sponsor support**

- Added a full GitHub Hub with Notifications inbox, Organizations/teams/roles/audit/SSO-SCIM views, Gists, Sponsors, Copilot billing/seats and Marketplace/GitHub Apps management.
- Added a remote repository browser for GitHub, GitLab, Bitbucket and Azure DevOps: explore code, branches, tags, releases, commits, README, contributors, insights, wiki, discussions, projects, Actions/CI, packages, security alerts and repository administration without cloning.
- Expanded Pull Requests and Issues with advanced filters and saved searches, pagination and sorting, full PR diffs with inline review comments, threads, pending reviews, reactions, timeline, checks and merge queue, metadata pickers (teams, labels, milestones, projects, linked issues), issue sub-tasks/dependencies, Markdown composer/viewer and offline export/import snapshots.
- Added Bitbucket Cloud and Bitbucket Data Center workspace panels for pipelines, downloads, access keys, branch restrictions, pull-request tasks and default reviewers, plus provider write auditing and an offline write queue that retries when connectivity returns.
- Added Import Folder: recursively scan a master folder for real Git repositories, review and bulk-import selected projects, and optionally create or assign a repo group without opening tabs.
- Added a dedicated Repo Groups page and pinned navigation: Start stays pinned first, Repositories and Repo Groups are pinned by default, optional single reusable repository tab mode, Close Repository Tabs and an all-tabs switcher configurable on the Start page and in Preferences.
- Refreshed the Start page and visuals with a new hero/goal layout, theme preview cards (Midnight, Daylight, Custom), font family presets, a 12–20 px reading-size control, a blue/amber brand palette and a 14 px default font.
- Added Sponsor support throughout: Sponsor buttons in the title bar, Help menu, command palette, Start page card, About page and Preferences, copy-link actions, README badges and Sponsor section, `.github/FUNDING.yml`, sponsor notes in release metadata/docs and a GitHub Hub Sponsors viewer.
- Added provider activity auditing and offline queue management in Preferences ▸ Integrations, with expanded Rust mock-server coverage for GitHub Actions/CI, remote repositories, security/collaboration and Bitbucket Cloud/Data Center.

## v1.17.0 — 2026-12-25
**Repository-scoped pull requests and easier PR creation**

- Opening Pull Requests from inside a repository now shows a repository-scoped list auto-detected from the local Git remote, with an All repositories link and an All Pull Requests entry in the left panel for the common view.
- The common Pull Requests view can aggregate open pull requests across all connected hosting integrations (or filter to one provider or repository), keeps Open as the default so merged PRs stay hidden, and links repository-scoped views to the general list.
- Create Pull Request now pre-fills the integration, repository, source branch and repository default target branch; branch fields are pickers populated from the selected local checkout so long branch names with slashes do not need to be typed or pasted.
- Added repository menu and command palette shortcuts for opening pull requests for the current repository and all pull requests, plus unit tests for remote URL to repository mapping.
- Create Pull Request now loads GitHub-style repository metadata and offers multi-select reviewers, assignees and labels, a milestone picker, Projects (v2 and classic), and a linked issue (Development) field; metadata is applied to the new pull request automatically.

## v1.16.0 — 2026-12-22
**Steady References list on hover**

- Fixed the References list flicker: hovering a local branch or remote row no longer changes its height or shifts the rows below up and down.
- Hover actions (Pin and open remote link) now stay in reserved row space and ahead/behind badges remain visible, so branch names no longer reflow when the pointer moves across the list.

## v1.15.0 — 2026-12-20
**Atlas AI, fresh studio palette and a clearer lane map**

- Renamed the built-in assistant to **Atlas AI** across the toolbar, command palette, settings, help text and documentation.
- Refreshed the default studio palette: jade-teal accent with warm amber highlights, updated brand-mark colours and graph nodes in the lane map.
- Renamed the agent-worktree feature to **Agent Tideboard** (each isolated worktree task is an agent run; New Agent Run, agent run started/removed, Worktrees & Runs counters) so the feature has a distinct AtlasGit identity.
- Reorganized navigation wording around References and Agent Tideboard, Logs & Support, Worktree setup commands, Unstash and the Ctrl+Alt+L left-panel shortcut.
- Rewrote the About page, README, trademark notes, contributor guide and this changelog in AtlasGit's own voice.
- Added `THIRD_PARTY_NOTICES.md` with bundled open-source license texts and a Third-party notices reader in the app.
- Added `npm run check:provenance` (repository originality, copy-accuracy and privacy-claim guard) to CI and release builds.
- Refreshed the website gallery, metadata and downloadable release checksums.

## v1.14.0 — 2026-12-20
**Studio refresh: new layout, clearer language and fresh visuals**

- Introduced the top context ribbon, compact action-pill toolbar, rounded tab chips and the jade/amber palette.
- Rewrote hints, placeholders and help copy across settings, dialogs and AI tools in plain, consistent language.
- Restructured history columns as Refs, Lanes, Summary, Created by, When and Hash with rounded-square nodes and a dashed working-tree node.
- Reorganized the toolbar into History, Branch, Working tree, Sync and Terminal groups.
- Updated the website gallery with fresh captures of the refreshed interface.

## v1.13.0 — 2026-12-20
**Stability, terminal & diff fixes, startup performance & repository browser links**

**Stability fixes**
- Fixed the terminal panel crash (`Cannot assign to read only property 'toString' of object '#<Object>'`) when opening the terminal or restoring a session with the panel open: `freezePrototype` is disabled because freezing `Object.prototype` conflicts with xterm.js initialization. Strict CSP remains enabled.
- Fixed `Stage All Changes` / large staging operations failing with `os error 206` in repositories with thousands of changed paths by batching `git add` / `git reset` path arguments below the Windows command-line limit.
- Fixed the Team & Organization tab showing the generic title "Tab" instead of its name.
- Fixed the New Agent Run dialog keeping the Start button disabled for the Custom command agent after a custom command was entered.
- Fixed custom agent run startup so the custom command is validated inside the dialog with a clear enabled/disabled state.
- Hardened repository selection, dialog confirmations, context menus and tab handling with additional regression coverage across menus, settings, terminal, AI providers, conflict resolution and agent runs.

**Diff viewer & file list fixes**
- Fixed the "Prism is not defined" crash when opening unstaged, staged or commit file diffs; Prism grammars now register explicitly in dependency order in both development and packaged builds, restoring syntax highlighting for TypeScript/TSX, JavaScript/JSX, CSS, Markdown, JSON, YAML/INI/TOML and other supported languages.
- Fixed hover flicker in unstaged/staged file lists: the Stage/Unstage action now overlays the row with a smooth fade instead of changing row height or file-path width, so rows and truncated paths no longer jump while moving the mouse.
- Added a regression guard ensuring every release entry keeps meaningful, non-empty changelog highlights.

**Startup & performance**
- Restored repository tabs no longer all refresh at startup or steal the active tab: only the selected repository loads immediately, background tabs load lazily when activated, and background opens never switch the active tab.
- Parallelized startup metadata loading and deferred the full known-repository scan until the Start page Action Center is opened, reducing startup I/O and CPU work.
- Additional performance optimizations across lane map rendering, status refresh, repository scanning and terminal lifecycle keep the UI responsive in large repositories.
- Improved background task scheduling, reduced unnecessary re-renders and tuned panel resizing/refresh behavior for smoother day-to-day navigation.
- General UI/UX polish across tooltips, empty states, dialogs, menus and keyboard navigation with clearer feedback for long-running Git operations.

**Repository browser links**
- Added one-click "Open on GitHub / GitLab / Bitbucket / Azure DevOps / self-hosted host" browser links from the repository menu, toolbar, branch/remote/tab context menus, Repository Management, Action Center and Command Palette.
- Added safe remote URL parsing for HTTPS, SSH, SCP-style and Azure DevOps remotes (stripping credentials, query strings and `.git` suffixes, ignoring local paths) with unit tests.

## v1.12.0 — 2026-12-20
**Security hardening & automatic garbage collection**

**Strict security hardening**
- Enabled a strict Content Security Policy (`csp` + `devCsp`, `freezePrototype`) and removed a dead renderer fetch to the team server.
- Replaced `cmd.exe /c start` URL opening with validated `ShellExecuteW` / structured OS calls (no shell injection on Windows).
- Git askpass now requires an exact host match, preventing token leakage to redirected or look-alike hosts.
- Updates now require a matching SHA-256 checksum (missing/mismatched checksums are discarded), are re-hashed before installation, stay confined to the updates folder, and escape `%` in restart scripts.
- HTTPS is required for AI provider, integration, Team Server and SSO endpoints (localhost `http://` only for local development).
- Non-Windows credential vault upgraded from base64 to XChaCha20-Poly1305 authenticated encryption with a `0600` key file; SQLite files are `0600` on Unix; legacy base64 values migrate transparently.
- Repository path resolution now blocks symlink escapes; worktree relative paths resolve against the repository; Git/helper commands honor timeouts and are killed when exceeded.
- GPG passphrase is sent over stdin instead of process arguments; diagnostic logs rotate at 5 MB and clamp oversized fields.
- Profile deletion removes associated provider/AI configs and encrypted credentials.
- Team Server: same-origin CORS by default (`ATLAS_CORS_ORIGINS` allowlist opt-in), security headers, owner-only role elevation and self-role change guard, JWT revocation via `token_version` on logout, single-use SSO callback/ACS replay protection, SSO rate limits and URL validation, expired SSO state cleanup, `ATLAS_DISABLE_REGISTRATION=1`, `ATLAS_SERVER_SECRET` minimum length.
- CI/release workflows use least-privilege permissions and `persist-credentials: false`; `esbuild` dev dependency updated (`npm audit` 0 vulnerabilities).
- docs: new `README.md`, `SECURITY.md`, `docs/SECURITY_AUDIT.md`; macOS/MacBook release note and GitHub Sponsors link (https://github.com/sponsors/malikrajat) documented in README, build docs, limitations and the in-app About page.

**Automatic garbage collection**
- New Rust background garbage collection service (plus manual trigger in Preferences ▸ General and command palette) that prunes and vacuums the SQLite database, drops stale stopped agent/terminal sessions, clears idle replay buffers, removes orphaned worktree directories, stale update/temp files and old logs, and runs safe `git gc --auto` + `git worktree prune` on idle known repositories.
- New preferences: `autoGarbageCollection`, `autoGcIntervalHours` (1–168, default 6), `autoGcGitRepositories`, `autoGcRetentionDays` (1–365, default 30); IPC actions `runGarbageCollection` / `getGarbageCollectionStatus`; event `gcStatus`. Details in `docs/GARBAGE_COLLECTION.md`.

## v1.11.0 — 2026-12-19
**Window maximize fix**
- Fixed the native Maximize button jumping to full screen and immediately restoring the default window size; the window now stays maximized and restores correctly.
- Maximized, minimized and full-screen windows are no longer repositioned by the monitor-fit check.

## v1.10.0 — 2026-12-19
**Release history & polish**
- Added complete in-app release history on About / Release Notes so every version from 1.0.0 onward has visible highlights.
- Added repository `CHANGELOG.md` as a single source of release notes.
- Improved navigation and readability across release notes, settings and repository panels.
- Performance and stability pass: faster startup transitions, reduced background wakeups and general bug fixes.

## v1.9.0 — 2026-12-19
**GitHub sign-in, AI review tools & platform performance**
- GitHub browser sign-in (OAuth Device Flow) with automatic token renewal and encrypted credential storage.
- Connected GitHub tokens now authenticate HTTPS clone, fetch, pull, push, prune and remote branch deletion via a per-command askpass helper (never exposed in command lines or logs).
- New AI tools: pre-commit staged review, branch-name suggestion, file explanation and .gitignore generation.
- Verified update flow: automatic startup/periodic checks, one-click download with progress/cancel/retry, size/PE/SHA-256 verification and silent install/restart.
- Performance and architecture pass: lazy-loaded heavy views, visibility-aware background timers, faster graph/terminal cleanup, utility-CSS migration and native desktop polish; UI and bug fixes across the board.

## v1.8.0 — 2026-12-19
**Navigation, commands & UI polish**
- Reworked command palette and menu navigation for quicker access to Git, AI and repository actions.
- Improved localization coverage and clearer labels, tooltips and empty states across the app.
- Synced repository state and tab behavior for smoother switching between repositories.
- Performance tuning and general bug fixes.

## v1.7.0 — 2026-12-18
**Packaging, updates & upgrade safety**
- Cross-platform CI and release workflow for Windows (NSIS/MSI), macOS (Universal DMG) and Linux (AppImage/DEB/RPM) with generated SHA-256 checksums.
- Upgrade safety: pre-upgrade database snapshot and migration that preserves profiles, preferences, AI providers and encrypted tokens.
- Refined update dialog with clearer release notes, retry/cancel handling and verification messages.
- Improved stability of background services and error reporting; UI and performance fixes.

## v1.6.0 — 2026-12-18
**Repository UI & performance polish**
- Refined resizable repository layout with left panel, center graph, right panel and collapsible Atlas AI side panel.
- Smoother lane map scrolling with batched rendering and virtualized nodes/edges.
- Better terminal lifecycle cleanup and timer/listener disposal to reduce memory use and flicker.
- Improved accessibility focus styles, reduced-motion support and consistent empty/loading/error states.

## v1.5.0 — 2026-12-18
**AI commit planning, presets & provider routing**
- AI commit planner and recompose review flow with grouped changes and editable plans.
- Single-commit, multi-commit, branch and working-changes explanations plus review assistance and changelog generation.
- 36 built-in AI provider presets across 7 categories plus custom presets and custom protocols.
- Per-feature provider routing, usage limits, confirmation before sending and privacy controls; navigation and UI polish.

## v1.4.0 — 2026-12-18
**Atlas AI lifecycle panel**
- New Atlas AI side panel with Lifecycle, Ask AI and Do it tabs.
- Project brief, standup summary, per-repository chat and plain-English Git plans that run only after approval.
- Atlas AI-drafted commit messages hand off to the commit planner; pre-push review and changelog actions built in.
- Added toolbar, status bar, repository menu, push menu and command palette entry points; performance and bug fixes.

## v1.3.0 — 2026-12-18
**Conflict studio & rebase workflow**
- "Revise on Top" wizard with live rebase preview, conflict prediction and optional step-by-step editing.
- Conflict Guide with per-block suggestions, Apply all, bulk keep-current/incoming/both/base actions and binary-file guidance.
- Plain-language operation card with Resolve conflicts / Continue / Skip / Abort and Resolve obvious blocks.
- Plain interactive terminal tabs, notification positions, Radar summary, partial clone/submodule options, tag/commit/branch actions and diff word wrap.
- Global panic guard, actionable Git error hints and UI safety nets; general navigation and UI improvements.

## v1.2.0 — 2026-12-18
**AI explanations & stability improvements**
- AI explanations for single commits, commit ranges, branches and working changes, plus review and changelog generation.
- AI provider catalog with encrypted API keys, per-feature prompts and request confirmation.
- Smarter update checks with semantic version comparison and release-notes popup groundwork.
- Improved navigation, dialog polish, rendering smoothness and bug fixes.

## v1.1.0 — 2026-12-18
**Localization, notifications & developer profile**
- Built-in English, German and French localization with importable/exportable JSON language files.
- Developer card on About with Hire me, contact form, email/website/GitHub links configurable in Preferences.
- Native Windows notifications plus optional in-app chimes for operations, AI results and conflicts.
- Semantic version bumping, improved one-click update flow and status-bar version display.
- UI polish, navigation refinements and bug fixes.

## v1.0.0 — 2026-12-18
**Initial release**
- First Rust/Tauri 2 release: real Git CLI engine with argument-array spawning, virtualized multi-lane lane map and native performance.
- File/hunk/line staging, unified and side-by-side diffs, three-pane conflict editor, rebase/revise tools and undo/redo journal.
- Bring-your-own-key AI catalog, commit planner, explanations, reviews and conflict suggestions.
- Agents/worktrees with PTY sessions, integrations (GitHub, GitLab, Bitbucket, Azure DevOps, Jira, Trello), Radar and optional self-hosted team server client.
- Profiles, themes, command palette, advanced Git operations, SQLite storage with DPAPI-encrypted secrets and NSIS packaging; consistent UI and core bug fixes.
