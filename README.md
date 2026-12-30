# <img alt="AtlasGit logo" src="assets/atlasgit-logo.svg" width="26" /> AtlasGit

[![Build Status](https://github.com/malikrajat/atlasgit/actions/workflows/ci.yml/badge.svg)](https://github.com/malikrajat/atlasgit/actions/workflows/ci.yml)
[![Website](https://img.shields.io/badge/Website-atlesgit.rajatmalik.dev-0A66C2?logo=googlechrome&logoColor=white)](https://atlesgit.rajatmalik.dev/)
[![license](https://img.shields.io/github/license/malikrajat/atlasgit.svg)](LICENSE)
[![latest](https://img.shields.io/github/v/release/malikrajat/atlasgit.svg)](https://github.com/malikrajat/atlasgit/releases/latest)
[![downloads](https://img.shields.io/github/downloads/malikrajat/atlasgit/total)](https://github.com/malikrajat/atlasgit/releases)
[![Sponsor](https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-ea4aaa?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/malikrajat)

**Free, open-source visual Git workbench**

AtlasGit is built for developers who want the hard parts of Git to feel clear: a real Git CLI engine, a mapped multi-lane history, a guided three-way Conflict Studio, interactive rebase with plain-language previews, and optional bring-your-own-key AI that advises but never changes your repository by itself. It is local-first, account-free, MIT licensed, and ships every feature in one build — no Pro tier, subscription or paywall.

Available for Windows and Linux on x64. macOS and ARM64 builds are not available yet — see [Download](#download) and [Requirements](#requirements).

[Documentation](docs/CAPABILITIES.md) · [Features](https://atlesgit.rajatmalik.dev/features) · [Screenshots](https://atlesgit.rajatmalik.dev/screenshots) · [Compare with GitComet](docs/COMPARISON_GITCOMET.md)

![AtlasGit repository view with a multi-lane history map, branch labels, working changes and commit details](https://atlesgit.rajatmalik.dev/assets/img/screenshots/lane-map.webp)

### Download

Download the latest installers from [GitHub Releases](https://github.com/malikrajat/atlasgit/releases), or see the [download page](https://atlesgit.rajatmalik.dev/download) for platforms and SHA-256 checksums.

<details>
<summary>Windows</summary>

Windows 10/11 x64. Download the NSIS setup `.exe` or the `.msi` from [GitHub Releases](https://github.com/malikrajat/atlasgit/releases/latest). The NSIS installer uses a current-user install and includes the WebView2 bootstrapper when the runtime is missing.

</details>

<details>
<summary>Linux</summary>

Linux x64. `.deb`, `.rpm` and `.AppImage` packages are built by the release workflow and attached to [GitHub Releases](https://github.com/malikrajat/atlasgit/releases/latest).

The CI baseline is Ubuntu 22.04 with WebKitGTK 4.1; older distros that only ship WebKitGTK 4.0 are not supported. Runtime helpers: `xdg-open` (xdg-utils), optional `notify-send`, optional `x-terminal-emulator`, and system Git 2.38+.

</details>

<details>
<summary>macOS and ARM64 (not available)</summary>

macOS builds and releases are **not available**. The independent developer does not own a MacBook or any Apple machine and cannot afford the required hardware or Apple Developer signing/notarization, so no macOS `.dmg`/`.app` is produced, tested or supported. ARM64 builds are not in the release matrix. A future macOS release needs sponsorship for a Mac build machine and signing/notarization: **https://github.com/sponsors/malikrajat**.

</details>

### Requirements

- **Runtime:** local Git **2.38 or newer** (conflict prediction uses `git merge-tree --write-tree`). Older Git shows a clear message instead of silently skipping the check.
- **Windows:** Windows 10/11 x64 with the WebView2 runtime (installed by the bootstrapper if missing).
- **Linux:** x64 with WebKitGTK 4.1 (Ubuntu 22.04 baseline), `xdg-open`, optional `notify-send` and `x-terminal-emulator`, and system Git 2.38+.
- **Not provided:** macOS builds and ARM64 builds (Windows ARM64 and Linux ARM64).
- **Building from source:** Node.js 22+, Rust 1.89+ (stable), Git and the platform prerequisites listed in [docs/BUILD_DISTRIBUTABLES.md](docs/BUILD_DISTRIBUTABLES.md).

### Why AtlasGit

Most Git clients make the easy operations easy and leave rebase, merge conflicts, worktrees and submodules to the terminal. AtlasGit starts from the other side: the operations developers usually have to look up — and often get wrong — should be explained in plain language, previewed before they run, and recoverable where Git allows it.

The app is one independent desktop workbench: no Electron, Node.js or Chromium runtime is bundled, no AtlasGit account or vendor cloud is involved, and core Git works offline. Backend services use Rust, SQLite and the OS WebView2 runtime.

### Editions

AtlasGit has one edition: **Open Source**, with the whole product included. There is no separate Pro client, paid licence key, feature gate or trial timer.

#### Open Source — everything included

- **Price:** free forever
- **Usage:** free for personal and commercial use under the MIT License
- **Privacy:** no AtlasGit account, no vendor cloud and no analytics SDK in the app. Core Git works offline. Update checks contact GitHub Releases (enabled by default and configurable in Preferences); optional background fetch is off by default.
- **Includes:**
  - Full local-first desktop workflow
  - Multi-lane history map, staging, commits, branches, remotes, fetch/pull/push, force-with-lease and tags
  - Three-pane **Conflict Studio** with per-block choices, explained suggestions, safe auto-resolution, binary handling and approval-only AI
  - **Revise on Top** rebase wizard with conflict prediction, interactive rebase plan, AI recomposition and an undo/redo journal
  - Worktrees and submodules, Agent Tideboard runs with real PTY terminals, built-in terminal and in-app editor
  - **Atlas AI (BYOK):** 36 provider presets, custom presets, per-feature routing, daily limits, secret redaction, repository chat, plain-English Git plans that run only after approval
  - Integrations: GitHub/GitHub Enterprise, GitLab, Bitbucket Cloud/Data Center, Azure DevOps, Jira and Trello
  - Radar, Repo Groups, and an optional self-hosted Team Server with organizations, SSO, audit and AI policy
  - Git LFS helpers, hooks editor, patches, bisect, notes, reflog, stash workflows, Gitflow and automatic garbage collection

A feature-by-feature comparison with GitComet — including rebase, conflict, worktree and submodule deep dives — is in [docs/COMPARISON_GITCOMET.md](docs/COMPARISON_GITCOMET.md).

### What is inside

- **Git command menu** — a top-level **Git** menu and Command Palette entries for daily commands: status, working/staged/compare diffs, switch, restore, reset (soft/mixed/hard), revert, rebase and interactive rebase, cherry-pick, git cherry, tags, local or hosted releases, blame, reflog, shortlog, show, bisect, config, aliases and garbage collection. Release creation suggests the next semantic tag, generates notes from the previous tag and can push the tag and publish through GitHub or GitLab.
- **Conflict Studio** — a three-pane Current / Base / Incoming view with editable Output, per-block Keep current / Take incoming / Keep both / Use base choices, deterministic suggestions with confidence and plain-language reasons, Apply all suggestions, batch resolution, safe partial auto-resolve, binary conflict choices, per-file navigation and keyboard shortcuts. Optional Atlas AI suggestions are shown for review and always require explicit approval before anything is written.
- **History rewriting and recovery** — the plain-language **Revise on Top** wizard with a live commit list and `git merge-tree` conflict prediction; interactive rebase plan with pick/reword/edit/squash/fixup/drop and validation; AI commit recomposition; multi-commit cherry-pick/revert/reset, drop commit, undo/redo journal with safety snapshots, stash workflows, tags, bisect, reflog, notes, patches, worktrees, submodules, Git LFS, hooks and Gitflow.
- **Lane map** — a virtualized multi-lane SVG view of real history with merge lines, working-tree and stash nodes, branch/remote/tag labels, search, filters, branch isolation (solo), remote hiding, multi-commit selection bar for compare, cherry-pick, summaries and restructuring, resizable columns and lazy loading.
- **Working tree & diffs** — path/tree file lists, file/hunk/line staging and discarding, unified and side-by-side diffs with syntax highlighting, word-level changes, word wrap, diff search, hunk navigation, blame, file history, an in-app editor and commit planning (amend, co-authors, sign-off, GPG signing, hooks bypass, allow-empty).
- **Atlas AI (BYOK)** — 36 built-in provider presets plus custom presets, OpenAI-compatible / Anthropic / Azure OpenAI / Ollama protocols, per-feature provider routing, daily limits, secret redaction and explicit confirmation before send. Covers commit messages, commit planning, restructuring, explanations, reviews, changelogs, `.gitignore`, branch names, PR/stash text, conflict suggestions, repository chat, project briefs, standup summaries and reviewable plain-English Git plans that run only after approval.
- **Worktrees and submodules** — create, list, open, lock/unlock, remove and prune worktrees; list submodule status, add, initialize/update, sync, deinitialize and open submodules; clone with submodule initialization. Agent Tideboard gives every agent run its own worktree.
- **Agent Tideboard** - dedicated Git worktrees with independent PTY terminals, worktree setup scripts, replay buffers, environment metadata, start/stop/restart/remove, push/PR helpers and stale-run cleanup. Common coding-agent CLIs are detected on `PATH`, and a custom command is supported.
- **Radar, Repo Groups & Team Server** — a personal/team work queue for pull requests, issues and local working-copy status; local and server-shared Repo Groups; multi-repository fetch/pull; and an optional self-hosted Node/Fastify + SQLite backend with organizations, roles, teams, SSO (OIDC/SAML), AI policies, audit logs, analytics and an internal directory.
- **Integrations** — GitHub/GitHub Enterprise, GitLab.com/Self-Managed, Bitbucket Cloud/Data Center, Azure DevOps Services/Server, Jira Cloud/Data Center and Trello, with GitHub Hub, remote repository browser, pull requests, issues, Actions/CI, security views and workspace panels. Use your own tokens or public OAuth clients; HTTPS Git operations can use connected tokens through an askpass helper without exposing secrets on command lines.
- **Local-first storage** — SQLite for local settings, profiles, known repositories and usage data; Windows DPAPI (or XChaCha20-Poly1305 with a user-only key file on Linux) for secrets; no account, trial, paywall or vendor cloud. Core Git workflows work offline. Update checks contact GitHub Releases and are configurable in Preferences; optional background fetch is off by default.
- **Desktop UX** — Start page with Action Center repo scanning, tabbed workbench, command palette, Agent Tideboard, resizable/collapsible panels, dark/light/custom themes, UI zoom, English/German/French UI with importable language files, Windows notifications and in-app chimes.

### Build from source

On Linux, install the platform prerequisites first; see [docs/BUILD_DISTRIBUTABLES.md](docs/BUILD_DISTRIBUTABLES.md).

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

### Contributing

Developer setup, coding rules, tests and the originality guard live in [CONTRIBUTING.md](CONTRIBUTING.md). Read it before opening a pull request; run `npm run check:provenance` before every push or release.

### Signed commits and signature badges

AtlasGit can create signed commits with `git commit -S` using your configured Git signing key: enable **Sign commit with GPG (-S)** per commit or set the default in Preferences ▸ Signing. History and commit details show Git's signature status (good, bad, untrusted, expired, revoked or missing key). The history log reads `%G?`; install and configure `gpg`/`ssh-keygen` in Git as usual.

### Themes, languages and notifications

Dark, light and custom themes, font-family presets, reading-size and UI zoom controls; English, German and French interface with importable/exportable JSON language files; native Windows notifications and in-app chimes with configurable placement and toggles.

### External editor, diff and merge tools

AtlasGit can hand a file, comparison or conflict to the external editor, terminal, diff tool or merge tool configured in **Preferences ▸ Tools & Agents**. Use placeholders such as `%f` (old/HEAD version) and `%o` (working file) in the diff command, or `%f` / `{file}` in the merge command. If no external merge command is set, configure Git's own merge tool separately.

### Design & independence

AtlasGit is an independent project. Its name, wordmark, application icon, interface layout, copy, colour system and source code are original work released under the MIT License. It is not affiliated with, sponsored by or endorsed by any other Git client, hosting provider, issue tracker or AI vendor. Bundled open-source dependencies remain under their own licenses and are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md); third-party product names are trademarks of their respective owners and are used only to identify interoperability.

- The application icon family is generated from `scripts/gen-icon.py`; in-app interface icons use the open-source Lucide set (ISC).
- Git is a trademark of Software Freedom Conservancy, Inc., corporate home of the Git Project. AtlasGit is an independent client that works with Git repositories; it is not the Git software and is not endorsed by the Git Project.
- See [TRADEMARKS.md](TRADEMARKS.md), [docs/INDEPENDENT_DESIGN.md](docs/INDEPENDENT_DESIGN.md) and [CONTRIBUTING.md](CONTRIBUTING.md) for the naming, asset and contribution rules.

### Security highlights

- Strict Content Security Policy (`csp` + `devCsp`); no remote scripts; `connect-src` limited to Tauri IPC (`freezePrototype` disabled for xterm.js compatibility).
- Git commands are spawned with argument arrays and never a shell; external URLs/paths open through structured OS calls (`ShellExecuteW` on Windows).
- Tokens are never passed on command lines or logged; Git askpass requires an exact host match; GPG passphrases travel over stdin.
- AI, integration, Team Server and SSO endpoints require `https://` (loopback `http://` only for local development).
- Secrets are encrypted at rest: Windows DPAPI; Linux XChaCha20-Poly1305 with a user-only (`0600`) key file and `0600` database. Settings exports omit secrets.
- Update downloads require a matching SHA-256 checksum, are size/package-header checked and re-hashed before installation.
- Repository path resolution blocks symlink escapes and worktree paths resolve against the repository; Git and helper commands have timeouts.
- Team Server uses same-origin CORS by default, security headers, owner-only role elevation, JWT revocation on logout, single-use SSO state with replay rejection, URL validation and optional registration lock (`ATLAS_DISABLE_REGISTRATION=1`).

Read the full report, residual risks and deployment checklist in [docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md) and [SECURITY.md](SECURITY.md).

### Automatic garbage collection

In addition to Git's opportunistic `git gc --auto`, AtlasGit runs its own automatic garbage collection in the Rust backend:

- Prunes old AI usage rows, stale undo entries, orphaned profile/provider data and orphaned key-value entries; WAL-checkpoints and vacuums SQLite when worthwhile.
- Drops old stopped agent/terminal session records and clears idle replay buffers.
- Removes unreferenced worktree directories, interrupted update `.part` files, old installers/restart scripts and stale diff temp files.
- Bounds diagnostic logs (5 MB rotation) and trims oversized entries.
- Runs `git gc --auto` and `git worktree prune` on idle known repositories (skipping repositories with an operation in progress or lock files).

Defaults: enabled, every **6 hours** (plus shortly after startup when due), retention **30 days**, Git packing enabled. Configure it in **Preferences ▸ General ▸ Garbage collection & storage** or run it on demand from the command palette (**“Run Garbage Collection & Cleanup Now”**). Details: [docs/GARBAGE_COLLECTION.md](docs/GARBAGE_COLLECTION.md).

### Documentation

- [docs/CAPABILITIES.md](docs/CAPABILITIES.md) — what AtlasGit does, feature by feature
- [docs/COMPARISON_GITCOMET.md](docs/COMPARISON_GITCOMET.md) — deep feature and UI comparison with GitComet
- [docs/PRIORITY_ROADMAP.md](docs/PRIORITY_ROADMAP.md) — phased, selectable implementation priorities with nested work packages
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

### Sponsor

**AtlasGit is free and MIT-licensed — no account, no subscription, no trial, no paywall.** It is written and maintained by one independent developer (Rajat Malik) on a limited budget, mostly in the evenings and weekends around a full-time job. Every feature, bug fix, security update, installer and release note is crafted by hand and given away to everyone.

If AtlasGit makes your work a little easier, or helps your team ship with confidence, please consider sponsoring its maintenance. It is completely optional — the app will always remain free — but it makes a real difference:

- It buys dedicated maintenance time for fixes, reviews and new features.
- It pays for Windows and Linux build and release infrastructure.
- It goes toward a Mac build machine and Apple signing/notarization so macOS builds and releases can finally be tested and supported.
- It keeps AtlasGit independent, with no ads, no tracking and no vendor strings attached.

[![Sponsor AtlasGit on GitHub Sponsors](https://img.shields.io/badge/%E2%9D%A4%20Sponsor%20AtlasGit%20on%20GitHub-ea4aaa?style=for-the-badge&logo=githubsponsors&logoColor=white)](https://github.com/sponsors/malikrajat)

**Sponsor link:** https://github.com/sponsors/malikrajat

The same Sponsor button appears in the software itself — in the title bar, on the Start page and on the About page — so you can support the project without leaving the app. You can also help at no cost by starring the repository, sharing AtlasGit with a teammate, reporting bugs with clear steps, or contributing documentation and fixes. Thank you for being part of this journey.

GitHub also shows a **Sponsor** button on the repository thanks to [`.github/FUNDING.yml`](.github/FUNDING.yml).

### Star History

[![Star History Chart](https://api.star-history.com/svg?repos=malikrajat/atlasgit&type=Date)](https://star-history.com/#malikrajat/atlasgit&Date)

### License

MIT — see [LICENSE](LICENSE). The MIT License covers original AtlasGit source code, documentation, interface copy and assets only. Third-party product names and trademarks (including Git, GitHub, GitLab, Bitbucket, Azure DevOps, Jira and Trello) remain the property of their owners and are used only for identification and interoperability; no third-party copyrighted material is licensed under MIT. Open-source dependencies remain under their own licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Run `npm run check:provenance` to run the repository originality and copy-accuracy guard.

## Other Libraries

### UI Components

| Library                            | Description                                                                                     | npm Link                                                                                                                          |
| ---------------------------------- | ----------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **@codewithrajat/rm-ng-drop**      | Angular 22 file drop, file preview and searchable dropdown with signals and zone-less rendering | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-drop.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-drop)     |
| **rm-range-slider**                | Lightweight two-thumb range slider with tooltips and color customization                        | [![npm](https://img.shields.io/npm/v/rm-range-slider.svg)](https://www.npmjs.com/package/rm-range-slider)                         |
| **rm-ng-range-slider**             | Angular-specific version of the dual range slider                                               | [![npm](https://img.shields.io/npm/v/rm-ng-range-slider.svg)](https://www.npmjs.com/package/rm-ng-range-slider)                   |
| **rm-carousel**                    | Simple, responsive carousel component                                                           | [![npm](https://img.shields.io/npm/v/rm-carousel.svg)](https://www.npmjs.com/package/rm-carousel)                                 |
| **rm-image-slider**                | Minimal image slider with smooth transitions                                                    | [![npm](https://img.shields.io/npm/v/rm-image-slider.svg)](https://www.npmjs.com/package/rm-image-slider)                         |
| **rm-ng-star-rating**              | Configurable Angular star rating component with readonly mode                                   | [![npm](https://img.shields.io/npm/v/rm-ng-star-rating.svg)](https://www.npmjs.com/package/rm-ng-star-rating)                     |
| **@codewithrajat/rm-ng-typeahead** | Angular autocomplete/typeahead component with search suggestions and keyboard navigation        | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-typeahead.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-typeahead) |
| **@codewithrajat/rm-ng-editor**    | Rich text editor component for Angular applications with customizable toolbar support           | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-editor.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-editor) |
| **@codewithrajat/universal-document-viewer**    | Rich text editor component for Angular applications with customizable toolbar support           | [![npm](https://img.shields.io/npm/v/@codewithrajat/universal-document-viewer.svg)](https://www.npmjs.com/package/@codewithrajat/universal-document-viewer) |
| **@codewithrajat/universal-player** | Framework-agnostic universal media player for video, audio, images and embeds. One headless TypeScript core, one `<universal-player>` web component and adapters for React, Vue, Angular, Svelte 4 and Svelte 5. Automatic engine selection across native, HLS, DASH, YouTube, Vimeo, generic embed and chunked playback. **Zero runtime dependencies, tree-shakeable, ESM-only** — built-in captions, quality, chapters, playlists, surveys, theming, i18n, keyboard shortcuts and WCAG 2.2 AA-oriented markup. |  [![npm](https://img.shields.io/badge/npm-1.0.0-blue?logo=npm)](https://www.npmjs.com/package/@codewithrajat/universal-player) |

---

### Monitoring & Diagnostics

| Library                        | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Link                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| **@codewithrajat/rm-logvault** | Offline-first browser error tracking, logging and one-file diagnostics export. Redacts PII before writing, stores in IndexedDB, uploads only to your own endpoint. **Zero dependencies, tree-shakeable, framework-agnostic** — React, Vue, Angular, axios and TanStack Query adapters included.| [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-logvault.svg)](https://www.npmjs.com/package/@codewithrajat/rm-logvault) |
| **@codewithrajat/tracepulse**  | Zero-dependency API request monitoring, timing and performance observability. Instruments `fetch()` and XHR automatically, measures queue, time-to-response, response-body and UI-render phases, classifies warning/critical thresholds and prints colour-coded console reports or self-contained HTML/JSON exports — no backend, agent or account. **Zero dependencies, tree-shakeable, framework-agnostic** — React, Angular, Vue, Svelte, Node and edge-runtime recipes included. | [![npm](https://img.shields.io/badge/npm-1.0.0-blue?logo=npm)](https://www.npmjs.com/package/@codewithrajat/tracepulse)         |
| **@codewithrajat/runtime-debug-panel** | Framework-independent runtime diagnostics overlay for browser JavaScript. A Lit/Web Components floating panel in Shadow DOM with an Overview tab (this tab's JavaScript heap, event-loop-derived CPU estimate, origin storage, fourteen-day local trends) and a TracePulse tab listing live request timings from the optional `@codewithrajat/tracepulse` peer. Powered by a headless runtime core: lifecycle controller, strictly serial sampling engine, collector registry, bounded frozen snapshot store and capability detection. **Explicit ESM subpath exports, tree-shakeable, no backend, agent or account.** | [![npm](https://img.shields.io/npm/v/@codewithrajat/runtime-debug-panel.svg)](https://www.npmjs.com/package/@codewithrajat/runtime-debug-panel) |

---

### PDF & Export Libraries

| Library                                | Description                                                                        | npm Link                                                                                                                                        |
| -------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| **rm-ng-export-to-csv**                | Export JSON data to CSV with zero dependencies                                     | [![npm](https://img.shields.io/npm/v/rm-ng-export-to-csv.svg)](https://www.npmjs.com/package/rm-ng-export-to-csv)                               |
| **@codewithrajat/rm-ng-pdf-export**    | Image-based PDF export tool for Angular applications                               | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-pdf-export.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-pdf-export)       |
| **@codewithrajat/rm-ng-structure-pdf** | Generate structured PDFs for reports, invoices, or documents                       | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-structure-pdf.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-structure-pdf) |
| **@codewithrajat/rm-ng-pdf-viewer**    | Angular PDF viewer component with zoom, navigation, and document rendering support | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-pdf-viewer.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-pdf-viewer)       |

---

### Chrome Extension

| Library                | Description                                                          | Link                                                                                                                                    |
| ---------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **quickocr**           | Chrome extension that extracts text from images using OCR technology | [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/quickocr/releases)           |
| **readLoude**          | Chrome extension that reads web pages aloud, e.g. articles           | [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/readLoude/releases)          |
| **ai-assistant-reply** | AI Chrome extension to auto-generate replies on LinkedIn posts       | [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/ai-assistant-reply/releases) |

---

### VS Code Extension

| Library                   | Description                                                                                         | Link                                                                                                                                                                                                                                                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **dead-css-cleaner**      | VS Code extension for identifying and cleaning unused CSS styles                                    | [![Install](https://img.shields.io/badge/Install-VS_Code-007ACC?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=RajatMalik.dead-css-cleaner) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/dead-css-cleaner/releases)           |
| **file-coverage-insight** | VS Code extension for automatically generated component file coverage on open                       | [![Install](https://img.shields.io/badge/Install-VS_Code-007ACC?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=RajatMalik.file-coverage-insight) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/file-coverage-insight/releases) |
| **npmDepScript**          | Run npm scripts and review outdated, deprecated and vulnerable dependencies without leaving VS Code | [![Install](https://img.shields.io/badge/Install-VS_Code-007ACC?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=RajatMalik.npm-dep-script) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/npmDepScript)                          |
| **CommitWriter** | Generate AI commit messages from your staged Git diff in VS Code — OpenAI, Claude, Gemini, DeepSeek, OpenRouter, Ollama, LM Studio, llama.cpp, vLLM or OpenCode. Keys stay in the OS keychain. Never commits. | [![Install](https://img.shields.io/badge/Install-VS_Code-007ACC?logo=visualstudiocode&logoColor=white)](https://marketplace.visualstudio.com/items?itemName=RajatMalik.commitwriter) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/CommitWriter) |

---

### JetBrains Plugin

| Library | Description | Link |
| --- | --- | --- |
| **Commit Generator** | AI commit messages from the files you check in the Commit panel. Works in all JetBrains IDEs with OpenAI, Claude, Gemini, DeepSeek, Ollama and more. Keys stay in the OS keychain. Never commits. | [![Install](https://img.shields.io/badge/Install-JetBrains-000000?logo=jetbrains&logoColor=white)](https://plugins.jetbrains.com/plugin/36380-commit-generator) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/commit-generator) |

---

### Desktop Applications - All Platforms

| Library       | Description                                                                       | Link                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **deepwork**  | Cross-platform productivity application for focus sessions and deep work tracking | [![Website](https://img.shields.io/badge/Website-deepwork.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://deepwork.rajatmalik.dev/) [![Web App](https://img.shields.io/badge/Web_App-app.deepwork.rajatmalik.dev-success?logo=googlechrome&logoColor=white)](https://app.deepwork.rajatmalik.dev/) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/deepwork/releases) |
| **JsSandbox** | Free, open-source desktop JavaScript playground that runs your code as you type. Node.js, sandboxed browser and hybrid runtimes, TypeScript/JSX, in-app npm and optional bring-your-own-key AI. No account, no telemetry. | [![Website](https://img.shields.io/badge/Website-jsandbox.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://jsandbox.rajatmalik.dev/) [![Download](https://img.shields.io/badge/Download-Windows-success?logo=windows&logoColor=white)](https://jsandbox.rajatmalik.dev/download.html) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/JsSandbox) |
| **Snapleaf** | Local-first screenshot studio for Windows 10/11. Press PrtSc, capture a rectangle, circle or freehand lasso, annotate inline or in a full studio editor, then copy, save or share via a local QR link. No account, no telemetry, MIT licensed. | [![Website](https://img.shields.io/badge/Website-snapleaf.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://snapleaf.rajatmalik.dev/) [![Download](https://img.shields.io/badge/Download-Windows_x64-success?logo=windows&logoColor=white)](https://github.com/malikrajat/snapleaf/releases/latest) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/snapleaf) |
| **AtlasGit** | Free, open-source, local-first visual Git workbench built with Rust, Tauri 2 and React 19. Multi-lane history map, three-pane Conflict Studio, interactive rebase, Gitflow and optional bring-your-own-key AI. No account needed. Windows and Linux, MIT licensed. | [![Website](https://img.shields.io/badge/Website-atlesgit.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://atlesgit.rajatmalik.dev/) [![Download](https://img.shields.io/badge/Download-Windows_%7C_Linux-success?logo=github&logoColor=white)](https://github.com/malikrajat/atlasgit/releases/latest) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/atlasgit) |
| **Kestrel** | Swift, lightweight file manager for Windows 11 and Linux, pairing File Explorer’s file-management power with Finder-style browsing. Seven views, tabs, Quick Look, tags, Smart Folders and fast indexed search. | [![Website](https://img.shields.io/badge/Website-kestrel.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://kestrel.rajatmalik.dev/) [![Download](https://img.shields.io/badge/Download-Windows_%7C_Linux-success?logo=github&logoColor=white)](https://github.com/malikrajat/kestrel/releases/latest) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/kestrel) |
| **HabitPilot** | Local-first health and habit tracking with consent-gated AI — Tauri v2 desktop app + React/PWA, on-device webcam chew counting, deterministic analytics, and a Fastify AI gateway | [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/HabitPilot-main/releases) |
---

### Device Detection

| Library                    | Description                                    | npm Link                                                                                                                |
| -------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **rm-ng-device-detection** | Detect device type, OS, and browser in Angular | [![npm](https://img.shields.io/npm/v/rm-ng-device-detection.svg)](https://www.npmjs.com/package/rm-ng-device-detection) |

---

### Notifications

| Library                                  | Description                                                                                      | npm Link                                                                                                                                            |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **rm-pushnotify**                        | Lightweight push-style toast notification utility                                                | [![npm](https://img.shields.io/npm/v/rm-pushnotify.svg)](https://www.npmjs.com/package/rm-pushnotify)                                               |
| **@codewithrajat/rm-toast-notification** | Cross-platform toast and desktop notification library for web, Angular, and desktop applications | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-toast-notification.svg)](https://www.npmjs.com/package/@codewithrajat/rm-toast-notification) |

---

### Layout & Dynamic Rendering

| Library                  | Description                                                                                 | Link                                                                                                                             |
| ------------------------ | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| **@codewithrajat/rm-ng-dynamic-layout** | Dynamic layout rendering engine for Angular applications using JSON-driven UI configuration | [![npm](https://img.shields.io/npm/v/@codewithrajat/rm-ng-dynamic-layout.svg)](https://www.npmjs.com/package/@codewithrajat/rm-ng-dynamic-layout) |

---

### Developer Tools & Extensions

| Library                        | Description                                                     | npm Link                                                                                                                        |
| ------------------------------ | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **rm-colorful-console-logger** | Structured and colorized console logging utility for developers | [![npm](https://img.shields.io/npm/v/rm-colorful-console-logger.svg)](https://www.npmjs.com/package/rm-colorful-console-logger) |

---

### Meta & Personal Branding

| Library         | Description                                                      | npm Link                                                                                          |
| --------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| **about-rajat** | Developer portfolio package for branding and quick personal info | [![npm](https://img.shields.io/npm/v/about-rajat.svg)](https://www.npmjs.com/package/about-rajat) |


---

### Websites & Live Products

| Website | Description | Link |
| --- | --- | --- |
| **rajatmalik.dev** | Personal portfolio and engineering site: role fit, skills, 15+ years of experience, 30+ open-source libraries and tools, talks, selected product work and 150+ technical articles. Hand-written HTML and CSS with **no framework and no build step**, published from GitHub Pages with structured data and plain-text profiles for search engines and AI assistants. | [![Website](https://img.shields.io/badge/Website-rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://rajatmalik.dev/) |
| **dailymilk.rajatmalik.dev** | **DailyMilk** — free, installable dairy operations PWA for milk delivery businesses. Tracks milkmen, daily milk entries, milk rates and price lists, purchases and customer payments, then turns them into CSV and PDF reports, with full JSON database export/import and offline support. Built with an **Angular signals** dashboard and Firebase auth/storage; installable on Android, iOS, Windows, macOS and Linux. | [![Website](https://img.shields.io/badge/Website-dailymilk.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://dailymilk.rajatmalik.dev/) |
| **rent.rajatmalik.dev** | **Rents Collections** — a calm, secure workspace for landlords and property managers to keep tenancies, rent schedules and payment reminders in one place instead of scattered across spreadsheets and notes. Responsive React interface with a dark, focused UI. | [![Website](https://img.shields.io/badge/Website-rent.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://rent.rajatmalik.dev/) |
| **metapurge.rajatmalik.dev** | **Remove image metadata** — a calm, private workspace where you drop a photo, see every field it carries (GPS coordinates, camera serial, timestamps, software tags, XMP/IPTC blocks, embedded thumbnails) and strip the ones you choose. Everything runs in the browser: no upload, no account, no server, and JPEG, PNG, WebP, GIF, TIFF, SVG and ICO are rewritten without recompressing a single pixel. Dark, responsive, keyboard-friendly UI with per-field control and a verified result. | [![Website](https://img.shields.io/badge/Website-metapurge.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://metapurge.rajatmalik.dev/) |
| **deepwork.rajatmalik.dev** | **Product site for DeepWork** — the page that explains a free, local-first focus timer, task board and habit tracker, and hands you the download. Angular 22, prerendered at build time into one static `index.html`, so every word reads with JavaScript off and for crawlers that never run it; no router, no lazy loading, no animation library, no component styles. Eight written guides and four legal documents ship as plain static files, every screenshot is a production build of the real app, the visitor count is a first-party beacon, and a 500-assertion audit drives the built page at ten widths. | [![Website](https://img.shields.io/badge/Website-deepwork.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://deepwork.rajatmalik.dev/) |
| **DeepWork** | **Free, open-source, offline-first focus timer, task board and habit tracker** — a Tauri 2 desktop app for Windows, macOS and Linux plus an installable Angular 22 PWA, with SQLite on disk through `tauri-plugin-sql` (localStorage in the browser), fourteen screens covering the Pomodoro timer, Eisenhower matrix, Jira-style task board, day planner, habits, journal, standing reminders and Time by Task, and analysis that is deterministic arithmetic and rules rather than AI; no account, no backend, no telemetry in the desktop build, MIT licensed. Ships five CI-built installers, 1,514 Vitest cases across 106 spec files, 127 Playwright flows, a 90% coverage gate on the logic layer and 17 written feature specs. | [![Web App](https://img.shields.io/badge/Web%20App-app.deepwork.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://app.deepwork.rajatmalik.dev/) |
| **canvas.rajatmalik.dev** | **Canvas Studio** — "Your words, art-directed." | [![Website](https://img.shields.io/badge/Website-canvas.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://canvas.rajatmalik.dev/) |
| **checkrolefit.rajatmalik.dev** | **Role Fit Analyzer** — privacy-first, frontend-only web app that scores a resume against one job posting (0–100, with matched, partial and missing requirements) and builds a truthful, job-specific LaTeX PDF in the browser. No account, no upload server. | [![Website](https://img.shields.io/badge/Website-checkrolefit.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://checkrolefit.rajatmalik.dev/) |
| **jsandbox.rajatmalik.dev** | **JsSandbox** — free, open-source desktop JavaScript playground that runs your code as you type, with a download page for the Windows installer. | [![Website](https://img.shields.io/badge/Website-jsandbox.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://jsandbox.rajatmalik.dev/) |
| **snapleaf.rajatmalik.dev** | **Snapleaf** — free, local-first screenshot studio for Windows 10/11 with inline and studio annotation, auto-numbered steps, pixelate redaction and QR sharing. No account, no telemetry, MIT licensed. | [![Website](https://img.shields.io/badge/Website-snapleaf.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://snapleaf.rajatmalik.dev/) |
| **atlesgit.rajatmalik.dev** | **AtlasGit** — official site with downloads and documentation for the local-first visual Git workbench, with an interactive Conflict Studio demo and real app screenshots. Static HTML, CSS and vanilla JavaScript. | [![Website](https://img.shields.io/badge/Website-atlesgit.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://atlesgit.rajatmalik.dev/) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/atlesgit-web) |
| **kestrel.rajatmalik.dev** | **Kestrel** — product site for the private, offline file manager for Windows 11 and Linux, showing its seven views, Finder-style flow, power tools and performance figures. | [![Website](https://img.shields.io/badge/Website-kestrel.rajatmalik.dev-blue?logo=googlechrome&logoColor=white)](https://kestrel.rajatmalik.dev/) [![GitHub](https://img.shields.io/badge/GitHub-Repository-blue?logo=github)](https://github.com/malikrajat/kestrel-web) |

---


### All Packages

Browse all my packages:

- [npm: @codewithrajat](https://www.npmjs.com/~codewithrajat)
- [npm: rajatmalik](https://www.npmjs.com/~rajatmalik)
- [GitHub: @malikrajat](https://github.com/malikrajat?tab=repositories)

---

## Author

**Rajat Malik**

Full-Stack Developer and Frontend Architect at Siemens with 14+ years building scalable enterprise platforms, specializing in micro-frontends, AI-native development, React, and Angular.
Author of 10+ open-source libraries and 100+ technical articles, driving innovation through developer-friendly tools, performance optimization, and AI-assisted workflows.

### GET IN TOUCH

- Portfolio:  [rajatmalik.dev](https://rajatmalik.dev)
- Email:      [support@rajatmalik.dev](mailto:support@rajatmalik.dev)
- LinkedIn:   [errajatmalik](https://linkedin.com/in/errajatmalik)
- GitHub:     [@malikrajat](https://github.com/malikrajat)
- npm:        [rajatmalik](https://www.npmjs.com/~rajatmalik)

### SOCIAL PRESENCE

- Threads:    [rajatmalik](https://www.threads.net/@er.rajatmalik)
- Twitter/X:  [rajatmalik](https://x.com/er_rajatmalik)
- BlueSky:    [rajatmalik](http://devrajat.bsky.social)

### CONTENT & WRITING

- Medium:    [rajatmalik](https://medium.com/@codewithrajat)
- Dev.to:    [rajatmalik](https://dev.to/codewithrajat)
- Substack:   [rajatmalik](https://codewithrajat.substack.com)
- Hashnode:   [rajatmalik](https://hashnode.com/@codeswithrajat)

---

<p align="center">
  Made with dedication by <a href="https://rajatmalik.dev">Rajat Malik</a>
</p>
