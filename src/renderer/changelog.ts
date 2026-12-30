export interface ChangelogRelease {
  version: string;
  date: string;
  title: string;
  highlights: string[];
}

/**
 * In-app release history shown on the About / Release Notes page.
 * Keep this in sync with the repository CHANGELOG.md; every released version
 * must keep at least one visible highlight so no version renders empty.
 */
export const CHANGELOG: ChangelogRelease[] = [
  {
    version: '2.2.0',
    date: '2026-12-30',
    title: 'A complete daily Git menu: status, diff, switch, restore, reset, revert, rebase, cherry-pick, cherry, tags, releases, blame, reflog, config, aliases, shortlog, show, bisect and garbage collection',
    highlights: [
      'Added a top-level Git menu with icons and matching Command Palette entries for status, working/staged/compare diffs, switch, restore, reset, revert, cherry-pick, git cherry, rebase and interactive rebase, tag and release, show, blame, reflog, shortlog, bisect, config, aliases and git gc.',
      'Added real Git engine commands for git status, git restore (working tree, index or both from a chosen commit), git show, git shortlog, git cherry, release-note generation, single-tag push and config removal in both the Rust/Tauri backend and the TypeScript fallback engine.',
      'Added a Create Release workflow from the selected commit, tag or HEAD that suggests the next semantic tag, generates Markdown notes since the previous tag, creates an annotated local tag, and can push it and publish a release through a connected GitHub/GitLab integration.',
      'Added a Git Config & Aliases manager for local and global scopes with search, add, edit, remove and quick switching between config keys and aliases, plus contextual restore and release shortcuts in file, commit and tag menus.',
    ],
  },
  {
    version: '2.1.0',
    date: '2026-12-29',
    title: 'Smarter repository sorting, readable error pop-ups, footer status ribbon, tooltips, SSH alias resolution, automatic dirty-branch choices and Conflict Studio 2.0',
    highlights: [
      'Repository listings now default to modified repositories first and clean repositories last, ordered within each status by newest working-tree modification time with a synchronized Last modified column.',
      'Git errors and rejected pushes/commits now open a readable, scrollable pop-up with a friendly title, concise summary, actionable fix hint, complete raw output and Copy details instead of a narrow toast.',
      'Moved the branch/changes/Radar/Atlas AI/Support/version ribbon and panel toggles to a true footer, kept repository and branch names on one ellipsized toolbar line, moved the hide-left-panel toggle to the footer, and added global tooltips to every icon-only button.',
      'Open in browser now resolves SSH host aliases from the user OpenSSH config (including Include files) as well as common provider-prefixed aliases, so aliases such as my-work open the real github.com or self-hosted hostname.',
      'Switching or creating branches with uncommitted changes now offers Bring changes / Leave changes / Discard all changes, automatically stashing, switching and restoring linked changes when returning to a branch without blocking on manual Git commands.',
      'Rebuilt the conflict editor into a guided Conflict Studio with Current/Base/Incoming panes, absolute line numbers and ranges, result preview, recommendations, one-click and batch choices, keyboard shortcuts, drag-and-drop resolution, manual full-file editing and binary conflict cards.',
    ],
  },
  {
    version: '2.0.0',
    date: '2026-12-26',
    title: 'Major release: GitHub & Bitbucket workspace, remote repository browser, folder import, repinned navigation and Sponsor support',
    highlights: [
      'Added a full GitHub Hub with Notifications inbox, Organizations/teams/roles/audit/SSO-SCIM views, Gists, Sponsors, Copilot billing/seats and Marketplace/GitHub Apps management.',
      'Added a remote repository browser for GitHub, GitLab, Bitbucket and Azure DevOps: explore code, branches, tags, releases, commits, README, contributors, insights, wiki, discussions, projects, Actions/CI, packages, security alerts and repository administration without cloning.',
      'Expanded Pull Requests and Issues with advanced filters and saved searches, pagination and sorting, full PR diffs with inline review comments, threads, pending reviews, reactions, timeline, checks and merge queue, metadata pickers (teams, labels, milestones, projects, linked issues), issue sub-tasks/dependencies, Markdown composer/viewer and offline export/import snapshots.',
      'Added Bitbucket Cloud and Bitbucket Data Center workspace panels for pipelines, downloads, access keys, branch restrictions, pull-request tasks and default reviewers, plus provider write auditing and an offline write queue that retries when connectivity returns.',
      'Added Import Folder: recursively scan a master folder for real Git repositories, review and bulk-import selected projects, and optionally create or assign a repo group without opening tabs.',
      'Added a dedicated Repo Groups page and pinned navigation: Start stays pinned first, Repositories and Repo Groups are pinned by default, optional single reusable repository tab mode, Close Repository Tabs and an all-tabs switcher configurable on the Start page and in Preferences.',
      'Refreshed the Start page and visuals with a new hero/goal layout, theme preview cards (Midnight, Daylight, Custom), font family presets, a 12–20 px reading-size control, a blue/amber brand palette and a 14 px default font.',
      'Added Sponsor support throughout: Sponsor buttons in the title bar, Help menu, command palette, Start page card, About page and Preferences, copy-link actions, README badges and Sponsor section, .github/FUNDING.yml, sponsor notes in release metadata/docs and a GitHub Hub Sponsors viewer.',
      'Added provider activity auditing and offline queue management in Preferences ▸ Integrations, with expanded Rust mock-server coverage for GitHub Actions/CI, remote repositories, security/collaboration and Bitbucket Cloud/Data Center.',
    ],
  },
  {
    version: '1.17.0',
    date: '2026-12-25',
    title: 'Repository-scoped pull requests and easier PR creation',
    highlights: [
      'Opening Pull Requests from inside a repository now shows a repository-scoped list auto-detected from the local Git remote, with an All repositories link and an All Pull Requests entry in the left panel for the common view.',
      'The common Pull Requests view can aggregate open pull requests across all connected hosting integrations (or filter to one provider or repository), keeps Open as the default so merged PRs stay hidden, and links repository-scoped views to the general list.',
      'Create Pull Request now pre-fills the integration, repository, source branch and repository default target branch; branch fields are pickers populated from the selected local checkout so long branch names with slashes do not need to be typed or pasted.',
      'Added repository menu and command palette shortcuts for opening pull requests for the current repository and all pull requests, plus unit tests for remote URL to repository mapping.',
      'Create Pull Request now loads GitHub-style repository metadata and offers multi-select reviewers, assignees and labels, a milestone picker, Projects (v2 and classic), and a linked issue (Development) field; metadata is applied to the new pull request automatically.',
    ],
  },
  {
    version: '1.16.0',
    date: '2026-12-22',
    title: 'Steady References list on hover',
    highlights: [
      'Fixed the References list flicker: hovering a local branch or remote row no longer changes its height or shifts the rows below up and down.',
      'Hover actions (Pin and open remote link) now stay in reserved row space and ahead/behind badges remain visible, so branch names no longer reflow when the pointer moves across the list.',
    ],
  },
  {
    version: '1.15.0',
    date: '2026-12-20',
    title: 'Atlas AI, fresh studio palette and a clearer lane map',
    highlights: [
      'Renamed the built-in assistant to Atlas AI across the toolbar, command palette, settings, help text and documentation.',
      'Refreshed the default look: jade-teal accent with warm amber highlights, updated brand mark palette, grouped toolbar, rounded-square lane map nodes and sentence-case list headers (Refs, Lanes, Summary, Created by, When, Hash).',
      'Renamed the agent-worktree feature to Agent Tideboard (each isolated worktree task is an agent run; New Agent Run, agent run started/removed, Worktrees & Runs counters) so the feature has a distinct AtlasGit identity.',
      'Clarified navigation wording: References and Agent Tideboard in the left panel, Logs & Support in settings, Worktree setup commands, Unstash, and Ctrl+Alt+L for toggling the left panel.',
      'Rewrote the About page, README, trademark notes and contributor guide in AtlasGit\'s own voice.',
      'Added THIRD_PARTY_NOTICES.md with bundled open-source license texts and a Third-party notices reader in the app.',
      'Added the repository originality and copy-accuracy guard (npm run check:provenance) and wired it into CI and release builds.',
      'macOS builds remain unavailable; Windows installers are packaged locally and Linux packages are produced by the release workflow.',
    ],
  },
  {
    version: '1.14.0',
    date: '2026-12-20',
    title: 'Studio refresh: new layout, clearer language and fresh visuals',
    highlights: [
      'Introduced the top context ribbon, compact action-pill toolbar, rounded tab chips and the jade/amber palette.',
      'Rewrote hints, placeholders and help copy across settings, dialogs and AI tools in plain, consistent language.',
      'Restructured the history list into Refs, Lanes, Summary, Created by, When and Hash columns with rounded-square nodes and a dashed working-tree node.',
      'Reorganized the toolbar into History, Branch, Working tree, Sync and Terminal groups.',
      'Updated the website gallery with fresh captures of the refreshed interface.',
    ],
  },
  {
    version: '1.13.0',
    date: '2026-12-20',
    title: 'Stability, terminal & diff fixes, startup performance & repository browser links',
    highlights: [
      'Fixed the terminal panel crash ("Cannot assign to read only property \'toString\'") when opening the terminal or restoring a session with it open by disabling prototype freezing, which conflicted with xterm.js initialization; strict CSP remains enabled.',
      'Fixed Stage All Changes and other large staging/unstaging operations failing with "os error 206" in repositories with thousands of changed paths by batching Git path arguments below the Windows command-line limit.',
      'Fixed the Team & Organization tab showing the generic title "Tab", and fixed the New Agent Run dialog keeping Start disabled for the Custom command agent after a command is entered.',
      'Fixed the "Prism is not defined" crash when opening file diffs; syntax highlighting now initializes reliably in development and packaged builds across TypeScript/JavaScript, CSS, Markdown, JSON, YAML/TOML, Python, Rust, Go and other languages.',
      'Fixed unstaged/staged file row hover flicker by overlaying the Stage/Unstage action with a smooth fade, keeping row heights and file paths completely stable.',
      'Restored repository tabs now load lazily without stealing focus, while only the active repository refreshes at startup; startup checks run in parallel and the Start page Action Center scans on demand.',
      'Additional performance optimizations across lane map rendering, status refresh, repository scanning and terminal lifecycle, plus UI/UX polish for dialogs, menus, tooltips, empty states and keyboard navigation.',
      'Added one-click browser links for repository web pages from the title bar, repository menu, context menus, Repository Management, Action Center and Command Palette, with safe remote URL parsing and tests.',
      'Expanded regression coverage across menus, settings, diff/editor views, terminal controls, AI providers, conflict resolution and agent runs.',
    ],
  },
  {
    version: '1.12.0',
    date: '2026-12-20',
    title: 'Security hardening & automatic garbage collection',
    highlights: [
      'Strict security audit and fixes: strict Content Security Policy, shell-free URL opening, exact-host Git askpass matching, mandatory verified update checksums, HTTPS enforcement, symlink-safe repo paths, command timeouts and encrypted credential storage.',
      'Automatic garbage collection in the Rust backend: prunes and vacuums the local database, clears stale sessions and idle buffers, removes orphaned worktrees/temp/update files, bounds logs and safely runs git gc --auto on idle repositories.',
      'New Preferences ▸ General garbage collection controls and command-palette "Run Garbage Collection & Cleanup Now" action.',
      'Team Server hardening: same-origin CORS default, security headers, owner-only role elevation, token revocation on logout and single-use SSO replay protection.',
      'macOS builds/releases are not available (the independent developer does not own a MacBook / cannot generate them); sponsor support: github.com/sponsors/malikrajat.',
    ],
  },
  {
    version: '1.11.0',
    date: '2026-12-19',
    title: 'Window maximize fix',
    highlights: [
      'Fixed the native Maximize button so it keeps the window maximized instead of jumping to full screen and reverting to the default window size.',
      'Maximized, minimized and full-screen windows are no longer repositioned by the monitor-fit check.',
    ],
  },
  {
    version: '1.10.0',
    date: '2026-12-19',
    title: 'Release history & polish',
    highlights: [
      'Added complete in-app release history on About / Release Notes so every version from 1.0.0 onward has visible highlights.',
      'Added repository CHANGELOG.md as a single source of release notes.',
      'Improved navigation and readability across release notes, settings and repository panels.',
      'Performance and stability pass: faster startup transitions, reduced background wakeups and general bug fixes.',
    ],
  },
  {
    version: '1.9.0',
    date: '2026-12-19',
    title: 'GitHub sign-in, AI review tools & platform performance',
    highlights: [
      'GitHub browser sign-in (OAuth Device Flow) with automatic token renewal and encrypted credential storage.',
      'Connected GitHub tokens now authenticate HTTPS clone, fetch, pull, push, prune and remote branch deletion via a per-command askpass helper (never exposed in command lines or logs).',
      'New AI tools: pre-commit staged review, branch-name suggestion, file explanation and .gitignore generation.',
      'Verified update flow: automatic startup/periodic checks, one-click download with progress/cancel/retry, size/PE/SHA-256 verification and silent install/restart.',
      'Performance and architecture pass: lazy-loaded heavy views, visibility-aware background timers, faster graph/terminal cleanup, utility-CSS migration and native desktop polish; UI and bug fixes across the board.',
    ],
  },
  {
    version: '1.8.0',
    date: '2026-12-19',
    title: 'Navigation, commands & UI polish',
    highlights: [
      'Reworked command palette and menu navigation for quicker access to Git, AI and repository actions.',
      'Improved localization coverage and clearer labels, tooltips and empty states across the app.',
      'Synced repository state and tab behavior for smoother switching between repositories.',
      'Performance tuning and general bug fixes.',
    ],
  },
  {
    version: '1.7.0',
    date: '2026-12-18',
    title: 'Packaging, updates & upgrade safety',
    highlights: [
      'Cross-platform CI and release workflow for Windows (NSIS/MSI), macOS (Universal DMG) and Linux (AppImage/DEB/RPM) with generated SHA-256 checksums.',
      'Upgrade safety: pre-upgrade database snapshot and migration that preserves profiles, preferences, AI providers and encrypted tokens.',
      'Refined update dialog with clearer release notes, retry/cancel handling and verification messages.',
      'Improved stability of background services and error reporting; UI and performance fixes.',
    ],
  },
  {
    version: '1.6.0',
    date: '2026-12-18',
    title: 'Repository UI & performance polish',
    highlights: [
      'Refined resizable repository layout with left panel, center graph, right panel and collapsible Atlas AI side panel.',
      'Smoother lane map scrolling with batched rendering and virtualized nodes/edges.',
      'Better terminal lifecycle cleanup and timer/listener disposal to reduce memory use and flicker.',
      'Improved accessibility focus styles, reduced-motion support and consistent empty/loading/error states.',
    ],
  },
  {
    version: '1.5.0',
    date: '2026-12-18',
    title: 'AI commit planning, presets & provider routing',
    highlights: [
      'AI commit planner and recompose review flow with grouped changes and editable plans.',
      'Single-commit, multi-commit, branch and working-changes explanations plus review assistance and changelog generation.',
      '36 built-in AI provider presets across 7 categories plus custom presets and custom protocols.',
      'Per-feature provider routing, usage limits, confirmation before sending and privacy controls; navigation and UI polish.',
    ],
  },
  {
    version: '1.4.0',
    date: '2026-12-18',
    title: 'Atlas AI lifecycle panel',
    highlights: [
      'New Atlas AI side panel with Lifecycle, Ask AI and Do it tabs.',
      'Project brief, standup summary, per-repository chat and plain-English Git plans that run only after approval.',
      'Atlas AI-drafted commit messages hand off to the commit planner; pre-push review and changelog actions built in.',
      'Added toolbar, status bar, repository menu, push menu and command palette entry points; performance and bug fixes.',
    ],
  },
  {
    version: '1.3.0',
    date: '2026-12-18',
    title: 'Conflict studio & rebase workflow',
    highlights: [
      'Revise on Top wizard with live rebase preview, conflict prediction and optional step-by-step editing.',
      'Conflict Guide with per-block suggestions, Apply all, bulk keep-current/incoming/both/base actions and binary-file guidance.',
      'Plain-language operation card with Resolve conflicts / Continue / Skip / Abort and Resolve obvious blocks.',
      'Plain interactive terminal tabs, notification positions, Radar summary, partial clone/submodule options, tag/commit/branch actions and diff word wrap.',
      'Global panic guard, actionable Git error hints and UI safety nets; general navigation and UI improvements.',
    ],
  },
  {
    version: '1.2.0',
    date: '2026-12-18',
    title: 'AI explanations & stability improvements',
    highlights: [
      'AI explanations for single commits, commit ranges, branches and working changes, plus review and changelog generation.',
      'AI provider catalog with encrypted API keys, per-feature prompts and request confirmation.',
      'Smarter update checks with semantic version comparison and release-notes popup groundwork.',
      'Improved navigation, dialog polish, rendering smoothness and bug fixes.',
    ],
  },
  {
    version: '1.1.0',
    date: '2026-12-18',
    title: 'Localization, notifications & developer profile',
    highlights: [
      'Built-in English, German and French localization with importable/exportable JSON language files.',
      'Developer card on About with Hire me, contact form, email/website/GitHub links configurable in Preferences.',
      'Native Windows notifications plus optional in-app chimes for operations, AI results and conflicts.',
      'Semantic version bumping, improved one-click update flow and status-bar version display.',
      'UI polish, navigation refinements and bug fixes.',
    ],
  },
  {
    version: '1.0.0',
    date: '2026-12-18',
    title: 'Initial release',
    highlights: [
      'First Rust/Tauri 2 release: real Git CLI engine with argument-array spawning, virtualized multi-lane lane map and native performance.',
      'File/hunk/line staging, unified and side-by-side diffs, three-pane conflict editor, rebase/revise tools and undo/redo journal.',
      'Bring-your-own-key AI catalog, commit planner, explanations, reviews and conflict suggestions.',
      'Agents/worktrees with PTY sessions, integrations (GitHub, GitLab, Bitbucket, Azure DevOps, Jira, Trello), Radar and optional self-hosted team server client.',
      'Profiles, themes, command palette, advanced Git operations, SQLite storage with DPAPI-encrypted secrets and NSIS packaging; consistent UI and core bug fixes.',
    ],
  },
];
