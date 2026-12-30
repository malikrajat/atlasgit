# AtlasGit Capabilities

AtlasGit is an independent, account-free visual Git desktop client built with Rust, Tauri 2 and React 19. This page summarizes what the application does. Verification limits and pending live-service checks are listed in [KNOWN_LIMITATIONS.md](KNOWN_LIMITATIONS.md).

## Repositories, repo groups & tabs

- Open local repositories with native folder selection, recent-repository tracking, bookmarks, display aliases, bare-repository detection and nested-repository discovery.
- Clone over HTTPS/SSH with optional shallow clone, partial-clone filters, sparse checkout and submodule initialization.
- Initialize repositories with default-branch choice plus `.gitignore` and license templates, and optional Git LFS setup.
- **Repo Groups**: local groupings of repositories (name, description, color) that filter the Action Center and Radar and enable multi-repository fetch/pull. Shared repo groups can be stored on the optional Team Server.
- Repository Management view with a sortable, searchable table, bulk operations, repository info, garbage collection, `git fsck`, per-repository account binding and one-click web links (GitHub, GitLab, Bitbucket, Azure DevOps, self-hosted hosts).

## Lane map & history

- Multi-lane topological SVG lane map rendered from real `git log` output, with merge edges, WIP and stash nodes, local/remote branch and tag labels, virtualization, lazy loading and resizable columns.
- Search and filters, branch isolation ("Isolate in graph"), hide tags/stashes/branches, multi-select commit ranges, commit details with rename-aware file stats, reflog, blame and file history.
- Top-level **Git** menu with icons for `git status`, working/staged/compare diffs, `git switch`, `git restore`, `git reset`, `git revert`, `git rebase`, `git cherry-pick`, `git cherry`, tags, releases, `git blame`, `git reflog`, `git shortlog`, `git show`, `git bisect`, `git config`, aliases and `git gc`.
- Command palette (Ctrl+P) covering navigation, Git actions and preferences, with customizable keyboard shortcuts.

## Staging, diffs & conflicts

- Path/tree file lists with staged/unstaged state; stage, unstage, discard files, hunks and individual lines using real `git apply` partial patches.
- Unified and side-by-side diff viewer with syntax highlighting, word-level change highlighting, word wrap, hunk staging, blame, file version viewer, external diff/merge tools and in-app file editing.
- Commit form with summary/description, amend, co-authors, sign-off, GPG signing, hooks bypass and staged-only options.
- Three-pane merge conflict editor (current / base / incoming and merged output), deterministic suggestions, batch resolution, binary conflict choices, in-app guidance and optional AI suggestions that require explicit approval before writing.

## Branching, history rewriting & workflows

- Branch create/rename/delete/checkout/switch, upstream configuration, remote add/rename/remove/edit, fetch, pull, push (including force-push and per-repository results), remote branch deletion and prune.
- Merge, rebase, cherry-pick (single and multi-commit), revert, reset modes, abort/continue/skip for in-progress operations.
- "Revise on Top" rebase wizard with a plain-language preview and conflict heads-up, plus an interactive rebase plan editor and AI-assisted commit recomposition (reword/fixup groups with validated plans).
- Undo/redo journal for supported local history operations with a safety stash on hard undo.
- Stash workflows (push with options, apply, pop, drop, branch), tags (lightweight/annotated from any commit, delete, push), release creation from a commit or tag with generated notes and optional GitHub/GitLab publishing, bisect, notes, worktrees, submodules, Git LFS actions, hooks management, patch create/apply and Gitflow (init, start, finish, abort).
- Local/global Git config and alias manager, file restore from any commit or the index, and reflog inspection with inspect, diff, checkout, reset and copy actions.

## Radar

- **Radar** is AtlasGit's cross-repository work queue: pull requests, issues and working-copy status in one view.
- Personal mode works offline with local repositories and your own provider tokens; tabs group all items, pull requests, issues, WIPs and postponed items, with pinning and postponing persisted locally.
- Search, provider/repo-group/status filters, refresh, direct open in browser, branch creation from an issue and new issue / pull request actions.
- Team mode pulls items shared by organization members from the optional self-hosted AtlasGit Team Server.

## Integrations

- Hosting: GitHub, GitHub Enterprise Server, GitLab.com, GitLab Self-Managed, Bitbucket Cloud, Bitbucket Data Center, Azure DevOps Services and Azure DevOps Server — repository browsing, pull/merge requests (list, details, create, review, comment, merge), issues where supported, and avatars.
- Issue trackers: Jira Cloud, Jira Data Center and Trello (boards/lists/cards, create and link items), plus GitHub/GitLab issues.
- Authentication uses your own personal access tokens, app passwords or OAuth apps (GitHub Device Flow, GitLab Authorization Code + PKCE with public client IDs); optional OAuth tokens are stored encrypted and refreshed automatically. HTTPS Git push/pull/clone/fetch can use connected provider tokens through an askpass helper without exposing secrets on command lines. Details: [INTEGRATIONS.md](INTEGRATIONS.md).

## AI features (BYOK)

- Bring-your-own-key AI with 36 built-in provider presets (OpenAI-compatible gateways, Anthropic, Azure OpenAI, local Ollama, and many hosted/aggregator presets), custom presets, per-feature provider routing, daily request/token limits, secret redaction and explicit confirmation before send.
- Atlas AI panel with Lifecycle tasks (project brief, standup summary, pre-push review, commit drafting, PR preparation, changelog), repository-aware chat and plain-English Git plans that execute only after approval.
- Commit message and commit-planning assistance, recompose planning, single/multi-commit/branch/file explanations, pre-commit review, branch-name suggestions, `.gitignore` generation, conflict suggestions, PR/stash text, reviews and changelogs.
- Details and privacy controls: [AI_FEATURES.md](AI_FEATURES.md).

## Agent Tideboard & terminal

- Coding-agent runs in dedicated Git worktrees with independent PTY terminals (ConPTY via `portable-pty`), replay buffers, setup commands, environment metadata, start/stop/restart/remove, push/PR helpers and stale-run cleanup.
- Built-in terminal panel with plain shells and per-repository tabs (xterm.js), configurable shell and font size.
- Detects common coding-agent CLIs and supports a custom command.

## Optional Team Server

- Self-hosted Node/Fastify + SQLite backend (`server/`) for organizations, members, roles (owner/admin/member/viewer), teams, shared repo groups, Team Radar items, activity presence and overlap detection, audit logs, analytics, internal software directory, OIDC/SAML SSO, AI policies and per-member AI usage reporting.
- The desktop client is fully usable without it; there is no mandatory login, paid plan or vendor cloud account anywhere in atlasgit.

## Desktop UX

- Start page with Action Center (scans known repositories for uncommitted changes, ahead/behind state and conflicts), quick actions, repo group management and feature tiles.
- Tabbed repository view (repositories, Radar, Pull Requests, Issues, Repository Management, Team & Organization, Release Notes/About, Preferences), persisted layout and restorable tabs, resizable/collapsible panels, zoom and notification controls.
- Dark, light and custom themes; English, German and French UI with importable/exportable JSON language files; native Windows notifications and in-app chimes.
- Preferences covering General, Profiles, SSH, Integrations, AI, Tools & Agents, Editor & In-App Terminal, Display & Graph, Notifications, Signing, GitFlow/Hooks/LFS, Shortcuts, Language, Team Server, Logs & Support and About.
- Automatic garbage collection (database pruning/VACUUM, stale session cleanup, orphan worktree/update/temp cleanup, log rotation, safe `git gc --auto`), configurable schedule and manual run.
- Signed/checksum-verified GitHub Releases updater with progress, cancellation and restart.

## Platforms & security

- Windows installers (NSIS `.exe`, MSI) and Linux packages (`.deb`, `.rpm`, `.AppImage`) are built by CI. macOS builds are not available (see README).
- Strict CSP, shell-free process spawning, argument-array Git invocation, path containment checks, DPAPI (Windows) or XChaCha20-Poly1305 with user-only key files (Linux) credential encryption, HTTPS enforcement for AI/integration/team endpoints, verified updates and least-privilege CI. Details: [SECURITY_AUDIT.md](SECURITY_AUDIT.md) and [SECURITY.md](../SECURITY.md).
