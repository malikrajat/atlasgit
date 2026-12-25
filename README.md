# AtlasGit

AtlasGit is an independent, open-source (MIT), account-free visual Git desktop workbench built with **Rust + Tauri 2** and **React 19**. It pairs a real Git CLI engine (argument-array process spawning, no shell) with a multi-lane lane map of history, staging and diff tools, a three-pane Conflict Studio, interactive rebase and Gitflow workflows, bring-your-own-key **Atlas AI**, integrations (GitHub, GitLab, Bitbucket, Azure DevOps, Jira, Trello), **Radar** (a cross-repository work queue), **Repo Groups**, isolated **Agent Tideboard** runs in worktrees, and an optional self-hosted **Team Server**.

No Electron, Node.js or Chromium runtime is bundled with the desktop app. Backend services use Rust, SQLite and the OS WebView2 runtime.

## Design & independence

AtlasGit is an independent project. Its name, wordmark, application icon, interface layout, copy, colour system and source code are original work released under the MIT License. It is not affiliated with, sponsored by or endorsed by any other Git client, hosting provider, issue tracker or AI vendor. Bundled open-source dependencies remain under their own licenses and are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); third-party product names are trademarks of their respective owners and are used only to identify interoperability.

- The application icon family is generated from `scripts/gen-icon.py`; in-app interface icons use the open-source Lucide set (ISC).
- Git is a trademark of Software Freedom Conservancy, Inc., corporate home of the Git Project. AtlasGit is an independent client that works with Git repositories; it is not the Git software and is not endorsed by the Git Project.
- See [TRADEMARKS.md](TRADEMARKS.md), [docs/INDEPENDENT_DESIGN.md](docs/INDEPENDENT_DESIGN.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for the naming, asset and contribution rules.

## Quick start

```bash
npm ci
npm run dev            # Tauri dev (Vite renderer + Rust backend)
npm run typecheck      # TypeScript check
npm run build:renderer # Vite production build
npm test               # cargo test --manifest-path src-tauri/Cargo.toml
npm run check:provenance
npm run dist:win       # Windows NSIS installer + MSI
npm run dist:linux     # Linux .deb + .rpm + .AppImage
```

Requirements: Node.js 22+, Rust stable, Git, and the platform prerequisites listed in [docs/BUILD_DISTRIBUTABLES.md](docs/BUILD_DISTRIBUTABLES.md).

## What is inside

- **Lane map** — a virtualized multi-lane SVG view of real history with merge lines, working-tree and stash nodes, branch/remote/tag labels, search, filters, branch isolation and a multi-commit selection bar for compare, cherry-pick, summaries and restructuring.
- **Working tree & diffs** — path/tree file lists, file/hunk/line staging and discarding, unified and side-by-side diffs with syntax highlighting, word-level changes, blame, file history, an in-app editor and commit planning (amend, co-authors, sign-off, GPG signing, hooks).
- **Conflict Studio** — a three-pane Current / Base / Incoming view with merged output, per-block quick accepts, manual editing, deterministic suggestions, binary conflict choices and optional Atlas AI suggestions that always require approval before writing.
- **History rewriting** — interactive rebase planner, the plain-language *Revise on Top* wizard with conflict prediction, multi-commit cherry-pick/revert/reset, undo/redo journal with safety snapshots, stash workflows, tags, bisect, reflog, notes, patches, worktrees, submodules, Git LFS, hooks and Gitflow.
- **Atlas AI (BYOK)** — 36 built-in provider presets plus custom presets, per-feature provider routing, daily limits, secret redaction and explicit confirmation before send. Atlas AI covers commit messages, commit planning, restructuring, explanations, reviews, changelogs, `.gitignore` and branch-name suggestions, PR and stash text, Conflict Studio suggestions, repository chat, project briefs, standup summaries and reviewable plain-English Git plans that run only after approval.
- **Agent Tideboard** - dedicated Git worktrees with independent PTY terminals (ConPTY via `portable-pty`), setup commands, replay buffers, start/stop/restart/remove, push/PR helpers and cleanup. Each worktree task is an agent run. Common agent CLIs are detected on `PATH`, and a custom command is supported.
- **Radar, Repo Groups & Team Server** — a personal/team work queue for pull requests, issues and local working-copy status; local and server-shared Repo Groups; multi-repository fetch/pull; and an optional self-hosted Node/Fastify + SQLite backend with organizations, roles, teams, SSO (OIDC/SAML), AI policies, audit logs, analytics and an internal directory.
- **Integrations** — GitHub, GitHub Enterprise, GitLab.com/Self-Managed, Bitbucket Cloud/Data Center, Azure DevOps Services/Server, Jira Cloud/Data Center and Trello, using your own tokens or public OAuth clients. HTTPS Git operations can use connected tokens through an askpass helper without exposing secrets on command lines.
- **Local-first storage** — SQLite for local settings, profiles, known repositories and usage data; Windows DPAPI (or XChaCha20-Poly1305 with a user-only key file on Linux) for secrets; no account, trial, paywall or vendor cloud. Core Git workflows work offline. Update checks contact GitHub Releases and are configurable in Preferences; optional background fetch is off by default.

## Releases and the macOS note

- **Windows:** NSIS setup `.exe` and `.msi` installers are packaged locally.
- **Linux:** `.deb`, `.rpm` and `.AppImage` packages are built by the CI release workflow.
- **macOS (Apple Silicon + Intel): not available.** The maintainer does not own a MacBook or any Apple machine and cannot afford the required hardware or Apple Developer signing/notarization, so no macOS `.dmg`/`.app` build or release is produced, tested or supported.

> **Why is there no macOS release?** AtlasGit is maintained by a single independent developer on a limited budget. If you would like to support the project or help fund a Mac build machine and signing/notarization, you can sponsor development on GitHub Sponsors: **https://github.com/sponsors/malikrajat**.

The same note appears in [docs/BUILD_DISTRIBUTABLES.md](docs/BUILD_DISTRIBUTABLES.md) and in the in-app About page.

## Security highlights

- Strict Content Security Policy (`csp` + `devCsp`); no remote scripts; `connect-src` limited to Tauri IPC (`freezePrototype` disabled for xterm.js compatibility).
- Git commands are spawned with argument arrays and never a shell; external URLs/paths open through structured OS calls (`ShellExecuteW` on Windows).
- Tokens are never passed on command lines or logged; Git askpass requires an exact host match; GPG passphrases travel over stdin.
- AI, integration, Team Server and SSO endpoints require `https://` (loopback `http://` only for local development).
- Secrets are encrypted at rest: Windows DPAPI; Linux XChaCha20-Poly1305 with a user-only (`0600`) key file and `0600` database. Settings exports omit secrets.
- Update downloads require a matching SHA-256 checksum, are size/package-header checked and re-hashed before installation.
- Repository path resolution blocks symlink escapes and worktree paths resolve against the repository; Git and helper commands have timeouts.
- Team Server uses same-origin CORS by default, security headers, owner-only role elevation, JWT revocation on logout, single-use SSO state with replay rejection, URL validation and optional registration lock (`ATLAS_DISABLE_REGISTRATION=1`).

Read the full report, residual risks and deployment checklist in [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) and [SECURITY.md](SECURITY.md).

## Automatic garbage collection

In addition to Git's opportunistic `git gc --auto`, AtlasGit runs its own automatic garbage collection in the Rust backend:

- Prunes old AI usage rows, stale undo entries, orphaned profile/provider data and orphaned key-value entries; WAL-checkpoints and vacuums SQLite when worthwhile.
- Drops old stopped agent/terminal session records and clears idle replay buffers.
- Removes unreferenced worktree directories, interrupted update `.part` files, old installers/restart scripts and stale diff temp files.
- Bounds diagnostic logs (5 MB rotation) and trims oversized entries.
- Runs `git gc --auto` and `git worktree prune` on idle known repositories (skipping repositories with an operation in progress or lock files).

Defaults: enabled, every **6 hours** (plus shortly after startup when due), retention **30 days**, Git packing enabled. Configure it in **Preferences ▸ General ▸ Garbage collection & storage** or run it on demand from the command palette (**“Run Garbage Collection & Cleanup Now”**). Details: [docs/GARBAGE_COLLECTION.md](docs/GARBAGE_COLLECTION.md).

## Documentation

- [docs/CAPABILITIES.md](docs/CAPABILITIES.md) — what AtlasGit does, feature by feature
- [docs/INDEPENDENT_DESIGN.md](docs/INDEPENDENT_DESIGN.md) — authorship, design principles and asset provenance
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — runtime, backend modules and data model
- [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) — security review, fixes and residual risks
- [docs/GARBAGE_COLLECTION.md](docs/GARBAGE_COLLECTION.md) — automatic cleanup design and controls
- [docs/BUILD_DISTRIBUTABLES.md](docs/BUILD_DISTRIBUTABLES.md) — build and packaging instructions (incl. macOS note)
- [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md) — verification limits and residual risks
- [docs/GIT_OPERATIONS.md](docs/GIT_OPERATIONS.md) — Git command coverage
- [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) — providers, OAuth and token handling
- [docs/PROVIDER_FEATURE_GAPS.md](docs/PROVIDER_FEATURE_GAPS.md) — GitHub and Bitbucket feature-gap checklist compared with AtlasGit
- [docs/AI_FEATURES.md](docs/AI_FEATURES.md) — Atlas AI features and privacy controls
- [docs/TESTING_STRATEGY.md](docs/TESTING_STRATEGY.md) — test coverage
- [docs/LOCALIZATION_AND_NOTIFICATIONS.md](docs/LOCALIZATION_AND_NOTIFICATIONS.md) — languages and notifications
- [docs/REBASE_AND_CONFLICT_UX.md](docs/REBASE_AND_CONFLICT_UX.md) — rebase and conflict workflows
- [CHANGELOG.md](CHANGELOG.md) — release history

## Sponsor

AtlasGit is free and MIT-licensed. If it helps you or your company, please consider sponsoring development (and the Mac build machine fund): **https://github.com/sponsors/malikrajat**.

## License

MIT — see [LICENSE](LICENSE). The MIT License covers original AtlasGit source code, documentation, interface copy and assets only. Third-party product names and trademarks (including Git, GitHub, GitLab, Bitbucket, Azure DevOps, Jira and Trello) remain the property of their owners and are used only for identification and interoperability; no third-party copyrighted material is licensed under MIT. Open-source dependencies remain under their own licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Run `npm run check:provenance` to run the repository originality and copy-accuracy guard.
