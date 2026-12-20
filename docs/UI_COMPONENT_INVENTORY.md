# UI Component Inventory

The renderer is an original React 19 + TypeScript + Vite application under `src/renderer/`. Under the Rust/Tauri runtime it is installed by `src/renderer/tauriApi.ts`, which exposes the same typed `window.atlas` API as the earlier bridge. Styling is a single design-token stylesheet (`src/renderer/styles.css`) with dark, light, and custom-accent themes.

## Shell & overlays

| Component | File | Purpose / backend |
|---|---|---|
| App root | `App.tsx` | Bootstrap, theme, event subscriptions, global shortcuts, tab routing for Start/Radar/Repo/PRs/Issues/Repo Management/Team/About, auto-fetch timer, overlays. |
| Title bar / menus | `components/Shell.tsx` | Original brand mark, File/Edit/View/Help dropdown menus, clipboard commands, zoom, navigation. |
| Tab bar | `components/Shell.tsx` | Multi-repo/page tabs, profiles switcher, drag reorder, close/reopen tabs, team server/log indicators. |
| Status bar | `components/Shell.tsx` | Active repo/branch/change summary, panel toggles, zoom, release/About link. |
| Context menu host | `components/ContextMenu.tsx` | Generic right-click menus with icons, shortcuts, separators, danger states. |
| Dialog host + toasts | `components/DialogHost.tsx` | Form & confirm dialogs (validation, async submit, error surface), toast stack. |
| Command palette | `components/CommandPalette.tsx` | Ctrl+P command search/run with recent commands, categories, shortcut hints. |
| Custom modals | `components/CustomModals.tsx` | Clone, init, interactive rebase planner, AI commit planner / recompose plan review (group ordering, editable summary/description, commit chips), new agent run, create PR/issue, Gitflow workflows, submodule add, provider repo browser, info/error result, AI result dialogs. |
| Preferences overlay | `components/Preferences.tsx` | Full-height preferences with searchable setting index; 14 sections: General, Profiles, SSH & Credentials, Integrations, Atlas AI (36-preset provider catalog dialog with category tabs/search, custom/future provider preset builder, per-feature provider routing, instructions, privacy, usage table), Tools & Agent CLIs, Display & Graph, Notifications, Signing, GitFlow/Hooks/LFS, Keyboard Shortcuts (conflict detection/live validation), Team Server, Logs & Support, About. |

## Repository view

| Component | File | Purpose / backend |
|---|---|---|
| Repository view | `components/RepoWorkspace.tsx` | Left panel + center + right panel (+ optional Atlas AI side panel) resizable layout, toolbar (Undo/Redo/Pull/Push/Branch/Stash/Pop/Terminal + Copilot button), menu entries for AI brief/standup/changelog/pre-push review, progress/task strip, terminal dock. |
| Atlas AI | `components/AiCopilot.tsx` | Collapsible right-side panel with three tabs: Lifecycle (repo context strip + Plan/Branch/Changes/Review/Commit/Deliver stages of one-click AI actions + inline result card), Ask AI (per-repo chat thread using `copilot-chat`), Do it (plain-English Git plan preview with per-step cards, validation/danger badges, approve-and-run executor). Opens from toolbar, status bar, repo menu and Command Palette; provider status/setup note in header. |
| Left panel | `components/LeftPanel.tsx` | References / Agent Tideboard modes; local/remote branches with filter/solo/hide/pin/context actions (including "Summarize branch with AI"), stashes, worktrees, tags, submodules, repositories/repo groups, integration quick links; Agent Tideboard run cards with Review (opens worktree), Terminal, Restart, Stop, Push, PR, Remove (worktree cleanup with force confirmation). |
| Lane map | `components/GraphView.tsx` | Virtualized graph with lane routing/layout from `shared/graph.ts`, WIP + stash rows (stash snapshot commits are display-only and excluded from multi-selection), ref chips, decorations, author/date/SHA columns, search, filters/solo/hide, column resize/reorder, lazy load, context menus; Shift+click range and Ctrl/Cmd+click multi-selection with a selection bar for "Summarize with AI", "Restructure with AI", compare, cherry-pick and copy SHAs. |
| Diff view | `components/DiffView.tsx` | Unified and side-by-side diff rendering, syntax highlighting via CodeMirror/Prism, per-hunk and per-line stage/unstage/discard controls, file list search/navigation, external diff/open actions, binary/rename/untracked handling. |
| Conflict editor | `components/ConflictEditor.tsx` | 3-pane current/base/incoming view, per-conflict block cards with Current/Incoming/Both/Base quick accepts, merged output editor, manual-edit mode, reset, AI auto-resolve suggestion review, Save / Save & Mark Resolved, Continue operation, external merge tool, binary conflict chooser. |
| Commit details / changes | `components/RightPanel.tsx` | WIP staged/unstaged/conflicted file lists with Path/Tree toggle, file/hunk actions, stage all/unstage all/mark resolved, commit planner (summary, description, AI draft, amend, GPG sign, signoff, allow empty, no-verify, co-authors, AI compose; accepts Atlas AI-drafted messages via `atlas:commit-draft`), commit details (author/date/parents/stats/notes/signature, files Path/Tree, restore file, AI summary/review/changelog). |
| Sub views | `components/SubViews.tsx` | Blame view with per-line commit metadata, file history, in-app file editor with save/close. |
| File editor | `components/CodeEditor.tsx` | CodeMirror 6 editor with language detection, dirty tracking, Ctrl+S save through Git engine. |
| Terminal panel | `components/TerminalPanel.tsx` | xterm.js terminal, fit addon, per-session tabs, stop/restart/close, persisted height, links to start an agent run. |

## Pages

| Page | File | Purpose |
|---|---|---|
| Start | `pages/StartPage.tsx` | Welcome, Action Center repository scan, quick actions (open, clone, init), repo groups and feature tiles. |
| Radar | `pages/RadarPage.tsx` | Personal/team Radar, pins/postponed items, repo group filter, PR/issue/repo activity cards, provider selectors. |
| Pull Requests & Issues | `pages/PullRequestsPages.tsx` | Provider-backed PR list/detail (files, commits, comments, reviews, merge, comment), issue list/create/status update, issue-tracker selection. |
| Repo Library | `pages/RepoManagementPage.tsx` | Known repos table with branch/status/alias/bookmark/repo-group assignment/removal, repo-group CRUD with color and repo membership. |
| Team & Organization | `pages/TeamPage.tsx` | Connect/register/login/logout, SSO sign-in (OIDC/SAML), members/roles/teams, shared repo groups, policies, audit logs, analytics, directory, SSO config, org/profile settings. |
| About / Release Notes | `pages/AboutPage.tsx`, `changelog.ts` | Version, license, runtime info, feature highlights, collapsible release history for every version (v1.0.0 through current) backed by `CHANGELOG.md`. |

## Shared UI primitives

`components/ui.tsx`: `Avatar`, `Badge`, `Check`, `EmptyState`, `Field`, `Spinner`, layout/status helpers. Interface labels and the jade/amber studio theme are original AtlasGit work; the Lucide icon set is used under ISC and the application icon is generated by `scripts/gen-icon.py`. See `docs/INDEPENDENT_DESIGN.md`.
