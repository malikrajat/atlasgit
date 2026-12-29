# AtlasGit vs GitComet — Deep Feature, Workflow & UI Comparison

**Research date:** 2026-12-27

**Products compared**

- **AtlasGit 2.0.0** — this repository; MIT; Windows and Linux x64; every feature ships in one build with no account or paid tier.
- **GitComet Open Source 0.4.0** — AutoExplore Oy; AGPL-3.0-only; Linux, macOS and Windows on x86-64 and ARM64; free edition.
- **GitComet Pro 1.1.0** — separate paid client from AutoExplore Oy; €4 per user per month billed annually (€48/year, or €5 billed monthly), excluding VAT; up to five computers on a Personal licence. It includes the open-source feature set plus forge review, coding-agent history and optional AI.

**How this was checked**

- Read both READMEs, the AtlasGit capability and limitation documents, and the AtlasGit Rust/React source for worktrees, submodules, rebase and conflicts.
- Read GitComet's README, website pages (features, merge tool, compare, Pro), repository docs (`appearance-and-push.md`, `git-flow.md`, `difftastic.md`, `file-management.md`, `pull.md`, `git-annex.md`, `git-lfs.md`, `filtered-files.md`, `bare-repositories.md`, `automatic-fetch.md`, `hidden-refs.md`, `markdown-previews.md`, `commit-signatures.md`, `themes.md`, `shortcuts.md`) and the relevant source packages (`gitcomet-conflict-resolver`, interactive rebase view, worktree/submodule UI code) from the `dev` branch.
- Compared published screenshots of both apps: the packaged AtlasGit build captures kept with the project and GitComet's public screenshots on gitcomet.dev.

**Related files**

- **Implementation priorities:** [docs/PRIORITY_ROADMAP.md](PRIORITY_ROADMAP.md) converts this comparison into phased, selectable work packages (`1.1.1`, `1.2.1`, etc.).

**Caveats**

- This is a document and source review, not a timed side-by-side test on the same machine or repository. GitComet's Chromium benchmark is GitComet's own published measurement; AtlasGit has no equivalent large-repository benchmark yet.
- "Not supported" in the tables means not found in the product's public documentation, feature pages or source paths reviewed as of the research date. It does not mean a hidden or unadvertised command can never do it.
- GitComet Open Source and GitComet Pro are shown in separate columns so the free-to-free and free-to-paid comparisons stay honest.
- The two products are independent. Product names belong to their owners and are used here only to identify what is being compared.

---

## 1. Executive summary

### 1.1 Short answer

| Question | Answer |
| --- | --- |
| Does AtlasGit support worktrees? | **Yes.** Create, list, open, lock/unlock, remove, prune, and dedicated Agent Tideboard worktrees. GitComet's worktree support is deeper and more automatic. |
| Does AtlasGit support submodules? | **Yes, at a basic level.** List/status, add, init/update/sync, deinit and open. GitComet has much deeper submodule safety, automatic pointer following and push protection. AtlasGit's "Refresh submodules automatically" preference is stored but not wired to Git actions in the code reviewed. |
| Does GitComet have features AtlasGit does not? | **Yes.** Performance proof on huge repositories, Difftastic structural diffs, image diffs, rendered Markdown/Mermaid previews, rich manual three-way conflict editing, headless/drop-in mergetool mode, deeper worktree/submodule workflows, full Git LFS, git-annex, filtered-file diffs, safe bare-repository conversion, macOS/ARM64 builds, and (in Pro) forge review and coding-agent history. |
| Does AtlasGit have features GitComet does not? | **Yes.** One free MIT build with no Pro split, native bring-your-own-key AI across the whole Git lifecycle (including conflict suggestions and AI-assisted commit recomposition), wider free forge/issue-tracker integrations and Team Server, Agent Tideboard with real PTY terminals, a general undo/redo journal, bisect/notes, plain-language rebase previews with conflict prediction, and per-block explained conflict suggestions. |
| Which is better for rebase and conflicts? | **GitComet has the stronger low-level editor:** drag-reorder rebase with autosquash and message preview, and a KDiff3-class merge editor with aligned three-way rows, manual alignment, split/join, session undo, auto-solve on open and a real CLI/mergetool mode. **AtlasGit is stronger at explanation, guidance and AI assistance:** plain-language rebase wizard, conflict warning before rebase, per-block confidence/reason suggestions, batch resolve, and AI advice that always requires approval. |
| Is GitComet's UI better presented? | **Yes for the core Git workspace.** GitComet's UI is cleaner, calmer and more diff-first, with stronger visual hierarchy and more consistent spacing. AtlasGit is richer and more configurable, but its screens are denser and the checked Conflict Studio capture has visible crowding/overlap problems. |

### 1.2 Where AtlasGit is stronger

- **No paid edition:** MIT, all features free, no account, no Pro client, no licence key. GitComet splits pull-request review, coding-agent integration and AI into the paid Pro app.
- **AI depth and openness:** 36 built-in presets plus custom presets, OpenAI-compatible/Anthropic/Azure/Ollama protocols, per-feature routing, local usage limits, secret redaction, send confirmation, conflict suggestions, commit planning, repository chat, plain-English command plans, and AI commit recomposition through real interactive rebase. GitComet Pro offers optional AI for commit messages, explanations, change notes and PR descriptions, but not the same breadth of Git workflow planning or conflict AI.
- **Broader free collaboration surface:** GitHub Hub, GitHub/GitLab/Bitbucket/Azure DevOps pull-request and issue flows, Jira and Trello, Radar, shared Repo Groups, and an optional self-hosted Team Server with organizations, roles, SSO, audit and AI policy. GitComet Pro focuses on pull-request review and forge connections (its Explore view lists pull requests, issues and CI runs); deeper issue/work-item workflows, Jira/Trello and a self-hosted team server are AtlasGit strengths rather than documented GitComet features.
- **Agent Tideboard:** coding-agent runs in dedicated worktrees with real PTY terminals, worktree setup scripts, replay buffers, start/stop/restart/remove, push/PR helpers and worktree cleanup. GitComet Pro shows Claude Code, Codex, OpenCode and Copilot sessions in history and can resume them, and runs agent review jobs in worktrees, but does not document a free multi-agent PTY worktree dashboard.
- **Explained conflict help:** confidence-labelled deterministic suggestions with written reasons, `Apply all suggestions`, safe partial auto-resolution, per-file navigation, binary choices, and optional AI suggestions shown for review before any write.
- **Plain-language rebase:** "Revise on Top" wizard, commit-list preview, `git merge-tree` conflict prediction before touching the working tree, fast-forward/already-up-to-date guidance, an explicit `edit` pause action, and an undo/redo journal with safety snapshots.
- **Extra local Git tools:** bisect (good/bad/skip/reset), notes, patch create/apply, automatic garbage collection, reflog, tag fast-forward/merge/rebase/revert, multi-account provider tokens for HTTPS Git auth, and English/German/French UI with importable language files.
- **Permissive licence:** MIT is easier to embed, fork or redistribute in commercial and closed-source contexts than AGPL-3.0-only.

### 1.3 Where GitComet is stronger

- **Performance engineering and proof:** Rust with a GPU-rendered GPUI interface and direct repository reading through gitoxide, plus a published Chromium benchmark (1,792,921 commits, 497,305 tracked entries, median 1.73 s to ready, 2.54 GiB RSS on Linux). AtlasGit uses a system Git CLI plus a WebView2/React shell and has no comparable large-repository benchmark yet.
- **Diff reading experience:** Difftastic structural diff, inline/split layouts, scroll-all-files mode, configurable scroll sync, collapse-unchanged mode, marker map, regex search, image diff with side-by-side/swipe/transparency/zoom, rendered Markdown with HTML and Mermaid diagrams, syntax/textconv handling, and six-placeable diff panels or a separate diff window.
- **Conflict resolver mechanics:** auto-resolves unambiguous blocks on open, aligned three-way rows, two-way toggle, manual line alignment (KDiff3-style), split/join conflicts, per-session undo, unresolved-jump shortcuts, overview marker column, special binary/keep-delete/add-add views, configurable marker style/conflict algorithm, headless `--auto` mode, `gitcomet setup/uninstall` as a drop-in `git mergetool`/`git difftool`, and a published 212-case merge parity corpus.
- **Interactive rebase mechanics:** drag-to-reorder, autosquash grouping of `fixup!`/`squash!` commits, live squash-message preview, interactive multi-commit cherry-pick, dedicated squash-range flow, edit-commit-message in place, and a polished drag preview. AtlasGit uses arrow buttons for reordering, has no autosquash, and has no combined squash-message preview.
- **Worktree integration:** "Open in new worktree" from a branch with suggested path, grouped tabs for one repository's worktrees, worktree sorting, seeing another worktree's uncommitted changes from the log, fast-forwarding a branch checked out in another worktree, shared repository naming/settings and shared automatic-fetch schedule.
- **Submodule integration:** submodule tabs grouped with their parent, pointer-change summaries and inner diffs, automatic move to the recorded commit after checkout/pull/merge/reset/stash, guarded updates with stash/branch choices when a submodule has local work, push-time protection against publishing unpushed submodule commits, optional parent recording when committing inside a submodule, trust confirmation for submodule commands and discard guarding.
- **More Git/file formats:** full Git LFS UI (status, downloads, locks, tracking, transfer progress, push safety), git-annex support, readable textconv diffs for git-crypt/transcrypt-style files, bare-repository browsing and conversion, repository file explorer with copy/move/rename/trash and undo, Documents area, and configurable commit-signature verification for GPG/X.509/SSH.
- **Platform and distribution:** Windows x64/ARM64 signed installer and portable build, Microsoft Store, macOS Apple Silicon/Intel notarized DMG and Homebrew, Linux x64/ARM64 with apt, AUR, Gentoo GURU, Nix, Homebrew cask, AppImage, DEB and RPM, Wayland/X11/WSLg. AtlasGit currently ships Windows x64 and Linux x64 only; macOS is not available.
- **UI polish and focus:** cleaner visual hierarchy, diff-first layout, less chrome per screen, clearer spacing, multi-window workspaces with per-workspace themes, and a searchable keyboard-shortcut cheat sheet.

---

## 2. How to read the feature matrix

| Symbol | Meaning |
| --- | --- |
| ✅ | Supported in the product / edition shown. |
| ◐ | Partial, limited, manual-only, or backend-only without a complete UI flow. |
| ❌ | Not supported, or not found in the documentation/source reviewed. |

**Status categories**

- **Both ✅** — both products have the capability; notes explain which is stronger.
- **AtlasGit only 🟦** — available in AtlasGit, not in GitComet Open Source or Pro.
- **GitComet only 🟨** — available in GitComet Open Source; AtlasGit does not have it.
- **GitComet Pro only 🟪** — paid GitComet capability; not in AtlasGit (free) or GitComet Open Source.
- **Split edition** — available in AtlasGit and only in a paid GitComet edition.
- **Neither 🆕** — not found in either product; listed as a product-opportunity category in section 9.

---

## 3. Feature matrix

### 3.1 Platform, distribution and licensing

| Feature | AtlasGit | GitComet OSS | GitComet Pro | Support status | Notes / winner |
| --- | --- | --- | --- | --- | --- |
| Licence | MIT | AGPL-3.0-only | Separate commercial licence | Both (different terms) | AtlasGit is permissive; GitComet is copyleft. |
| Price for the full workflow | Free, all features | Free OSS feature set | €4/user/month annual (€48/year; €5 monthly), VAT excluded | AtlasGit only 🟦 | AtlasGit has no paid tier or feature gate. |
| No account required | ✅ | ✅ | ❌ licence account/activation required | Both in OSS; Pro differs | AtlasGit never requires an AtlasGit account. |
| Windows x64 | ✅ NSIS `.exe` + MSI | ✅ signed installer/portable, Microsoft Store | ✅ separate Pro client | Both ✅ | GitComet adds signing, ARM64 and Store distribution. |
| Windows ARM64 | ❌ | ✅ | ✅ | GitComet only 🟨 | Not in AtlasGit's release matrix. |
| macOS (Intel + Apple Silicon) | ❌ | ✅ notarized DMG, Homebrew cask | ✅ | GitComet only 🟨 | AtlasGit has no Mac build; documented openly in README. |
| Linux x64 | ✅ DEB, RPM, AppImage (CI-built) | ✅ apt, AUR, GURU, Nix, Homebrew, AppImage, DEB, RPM | ✅ | Both ✅ | GitComet supports more distributions and ARM64. |
| Linux ARM64 | ❌ | ✅ | ✅ | GitComet only 🟨 | AtlasGit has a local ARM64 build script but no release target. |
| Wayland / X11 / WSLg | ❌ not documented | ✅ | ✅ | GitComet only 🟨 | GitComet explicitly supports all three. |
| Code signing / notarization | ❌ not documented | ✅ Windows signed, macOS notarized | ✅ | GitComet only 🟨 | AtlasGit publishes SHA-256 checksums and verifies its updater, but installer signing is not documented. |
| Runtime | Rust + Tauri 2, React 19, system WebView2, system `git` CLI, no bundled Node/Chromium | Rust + GPUI GPU UI, gitoxide + Git subprocesses | Same as OSS | Both ✅ | AtlasGit is small; GitComet is engineered for GPU-rendered scale. |
| Large-repository benchmark evidence | ❌ none published; `atlasgit.exe` working set ~28–30 MB excluding WebView2 | ✅ Chromium: 1.79M commits, 497k entries, 1.73 s median, 2.54 GiB RSS | ✅ | GitComet only 🟨 | Not a same-test comparison; GitComet has the stronger published evidence. |
| Local-first / offline core Git | ✅ | ✅ | ✅ with valid local licence; review needs forge connection | Both ✅ | AtlasGit cites zero in-app telemetry; GitComet keeps crash/session diagnostics local. |
| Background automatic fetch | ✅ optional, off by default | ✅ configurable interval 5–1,440 min, per-tab marks, worktree-shared schedules | ✅ | Both ✅ | GitComet's implementation is more detailed. |
| UI languages | English, German, French + JSON import/export | English (no localisation options found in docs) | English | AtlasGit only 🟦 | AtlasGit has a localisation system; GitComet docs do not advertise one. |
| Multi-window / workspace layout | ◐ tabs, repo groups, single-window workbench | ✅ saved workspaces, multiple windows, move tabs between windows, per-workspace themes | ✅ | GitComet only 🟨 | AtlasGit has tabs and Repo Groups, not multi-window workspace management. |

### 3.2 Core Git operations

| Feature | AtlasGit | GitComet OSS | GitComet Pro | Support status | Notes / winner |
| --- | --- | --- | --- | --- | --- |
| Clone (HTTPS/SSH) | ✅ plus shallow, partial filters, sparse checkout, initialize submodules | ✅ live progress, cancel, in-app credential/SSH prompts | ✅ | Both ✅ | GitComet has richer progress/cancel and auth prompts; AtlasGit has more clone options. |
| Init repository | ✅ default branch, `.gitignore`/licence templates, LFS option | ✅ opens/initialises repositories | ✅ | Both ✅ | AtlasGit adds templates. |
| Import multiple local repositories | ✅ Import Folder scan + bulk import + repo groups | ◐ open/pin recent repositories | ✅ projects | AtlasGit only 🟦 | AtlasGit's folder import and Repo Groups are broader. |
| Bare repository support | ◐ detects bare, snapshot/history possible, no documented browse/convert workflow | ✅ full history/files/fetch/push/worktree actions, safe conversion with recovery journal | ✅ | GitComet only 🟨 | GitComet's bare workflow is substantially more complete. |
| Fetch / pull / push | ✅ pull modes: ff, ff-only, rebase, merge; push branch, tags, force-with-lease, force; prune | ✅ branch-scoped pull, pull from another remote branch, fetch-all/prune, push branch or partial branch, push with tags, force-with-lease, live progress/cancel | ✅ | Both ✅ | GitComet adds branch updates without checkout, pull-other-branch, push-up-to-here and stronger progress/cancel. |
| Branch create/checkout/rename/delete | ✅ plus pin branches and remote delete | ✅ plus compare, merge, squash, rebase, prune merged, branch picker | ✅ | Both ✅ | AtlasGit adds pinning; GitComet adds more branch actions. |
| Multiple accounts / Git HTTPS auth | ✅ multiple provider accounts, OAuth refresh, per-repo account binding, askpass helper | ✅ OS keychain, credential helpers, auth prompts; multiple forge accounts in Pro | ✅ multiple forge accounts | Both; AtlasGit broader in free | AtlasGit links provider accounts to Git auth in the free build. |
| Tags | ✅ lightweight/annotated, sign, delete, push; fast-forward/merge/rebase/revert from tag | ✅ lightweight/annotated, push tags, delete, tag actions | ✅ | Both ✅ | Comparable; AtlasGit adds several tag-based actions. |
| Stashes | ✅ push (message, untracked, keep index, staged-only), apply, pop, drop, branch; AI message | ✅ whole change or selected files/hunks/lines, apply, pop, drop, branch | ✅ | Both ✅ | GitComet supports granular partial stashes; AtlasGit supports AI message drafting. |
| Patches | ✅ create/apply patch | ✅ export one commit or series, copy changes as text, apply to index/worktree | ✅ | Both ✅ | GitComet's series export is more developed. |
| Blame | ✅ file/rev blame with commit info | ✅ recency heat shading, staged/unstaged markers, jump to introducing commit, disabled where unsupported | ✅ | Both ✅ | GitComet's presentation is richer. |
| File history | ✅ `git log --follow` style file history | ✅ paged/cancelled file-history tab | ✅ | Both ✅ | GitComet has stronger pagination/caching. |
| Reflog | ✅ | ✅ | ✅ | Both ✅ | Both expose reflog; GitComet also has history navigation/undo-like flows. |
| Bisect | ✅ good/bad/skip/reset | ❌ not advertised | ❌ | AtlasGit only 🟦 | GitComet docs do not describe bisect. |
| Git notes | ✅ add/get/remove | ❌ not advertised (notes refs can be hidden in log) | ❌ | AtlasGit only 🟦 | AtlasGit exposes notes in commit details. |
| Reset soft/mixed/hard | ✅ | ✅ safe reset dialog | ✅ | Both ✅ | Comparable. |
| Revert (including merge mainline) | ✅ | ✅ | ✅ | Both ✅ | Comparable. |
| Rebase plain and interactive | ✅ plain + wizard + interactive plan | ✅ regular/interactive, drag editor | ✅ | Both ✅ | See deep dive 1. |
| Cherry-pick | ✅ single and multi-commit (non-interactive) | ✅ single + interactive multi-commit cherry-pick | ✅ | Both ✅ | GitComet's interactive cherry-pick is more flexible. |
| Squash commit range | ◐ via interactive plan or AI recompose | ✅ dedicated squash with live message preview | ✅ | GitComet only 🟨 | AtlasGit has no standalone "squash range" UI. |
| Apply selected files from another branch | ❌ not documented | ✅ "Apply changes" from another branch to working tree | ✅ | GitComet only 🟨 | Borrow selected files without merging commits. |
| Drop commit | ✅ replays remaining commits | ✅ drop action in interactive rebase | ✅ | Both ✅ | AtlasGit rejects root/unrelated commits with explanation. |
| Update branch checked out elsewhere | ❌ not documented | ✅ fast-forward branch in its worktree without switching | ✅ | GitComet only 🟨 | Requires worktree-aware branch ownership checks. |
| Push up to a chosen commit | ❌ not documented | ✅ publishes commit + ancestors, leaves newer commits local | ✅ | GitComet only 🟨 | Useful for partial branch publishing. |
| Undo / redo Git operations | ✅ undo/redo journal with safety snapshots | ◐ Git Flow Undo, conflict-session undo, file-operation undo; no general Git undo journal documented | ✅ | AtlasGit only 🟦 | AtlasGit covers local mutations more broadly. |
| Commit signing and verification | ✅ GPG `-S`, signoff, amend, co-authors, skip hooks; signature status shown from `%G?` | ✅ GPG/X.509/SSH verification badges (opt-in), amend, commit & push, skip hooks | ✅ | Both ✅ | GitComet supports more signature types and gives verifier-executable diagnostics; AtlasGit adds signoff/co-authors. |
| Hook management | ✅ list/create hook files in UI, skip hooks per commit | ✅ respects hooks; skip hooks; Git Flow hook/filter execution and trust | ✅ | Both ✅ | Different strengths: AtlasGit edits hooks; GitComet documents Git Flow hook/filter lifecycles. |
| Git Flow | ◐ init/start/finish/abort with pending state; not runtime-verified in current docs | ✅ AVH/next/Sourcetree compatibility, presets, risk/conflict preview, update/integrate, hooks/filters, `.gitflow` trust, Undo Finish, worktree support | ✅ | GitComet only for depth 🟨 | GitComet's Git Flow implementation is in a different class. |
| External diff / merge / editor tools | ✅ configure commands in Preferences ▸ Tools & Agents | ✅ Git-config external tools, temp-copy comparison | ✅ | Both ✅ | AtlasGit uses its own preferences; GitComet follows Git configuration. |
| Real `git mergetool` / `git difftool` drop-in | ❌ no CLI setup mode | ✅ setup/uninstall, GUI + headless auto mode, KDiff3/Meld-compatible args | ✅ | GitComet only 🟨 | See deep dive 2. |
| Git LFS | ◐ list/install/track/untrack/pull/fetch actions | ✅ status chips, pointer cards, download content, lock/unlock/force unlock, track, push/prune/check, transfer progress, missing-tool hints | ✅ | GitComet only for depth 🟨 | AtlasGit's actions are basic; GitComet integrates LFS into diffs and push safety. |
| git-annex | ❌ | ✅ full content commands, special remotes, adjusted branches, trust, unused cleanup | ✅ | GitComet only 🟨 | Not present in AtlasGit. |
| git-crypt / transcrypt / textconv files | ❌ not documented | ✅ textconv diffs/previews, safety checks for external commands | ✅ | GitComet only 🟨 | GitComet renders encrypted file diffs readably and disables line actions where unsafe. |
| File password-protected/credential vault | ✅ Windows DPAPI, Linux XChaCha20-Poly1305 key file | ✅ OS keychain for forge tokens | ✅ OS keychain | Both ✅ | Different platforms and threat models; both keep tokens out of logs. |
| Hooks/CI status integration in Gitea/Forgejo etc. | ❌ | ◐ remotes/links; forge API flows not in OSS | ✅ PR review on Gitea/Forgejo/Codeberg | Split edition | GitComet Pro covers more small forges; AtlasGit covers GitHub/GitLab/Bitbucket/Azure + Jira/Trello in the free app. |

### 3.3 Diff, staging, editor and review surface

| Feature | AtlasGit | GitComet OSS | GitComet Pro | Support status | Notes / winner |
| --- | --- | --- | --- | --- | --- |
| Unified/inline diff | ✅ | ✅ | ✅ | Both ✅ | Both support switching views. |
| Side-by-side diff | ✅ | ✅ | ✅ | Both ✅ | GitComet adds per-file layout/context and scroll sync controls. |
| Syntax highlighting | ✅ Prism, common languages | ✅ tree-sitter languages, configurable italic comments | ✅ | Both ✅ | GitComet's syntax engine is more extensive. |
| Word-level changes | ✅ `diffWords` highlighting | ✅ token/word highlighting | ✅ | Both ✅ | Comparable; GitComet adds structural tokens via Difftastic. |
| File / hunk / line staging | ✅ checkboxes for lines, hunk buttons, file buttons, real `git apply` patches | ✅ right-click/gutter file, hunk, line or selection, partial patches, collision/revalidation guards | ✅ | Both ✅ | Both strong; GitComet's selection workflow is faster and more keyboard-friendly. |
| Discard file/hunk | ✅ with confirmations | ✅ hunk/file/selection, guarded worktree/submodule handling | ✅ | Both ✅ | GitComet covers submodule and file-edge safety more deeply. |
| Stage file containing conflict markers | ✅ blocked in editor/right panel | ✅ explicit warning before staging | ✅ | Both ✅ | Comparable safety. |
| Difftastic structural diff | ❌ | ✅ in-process Difftastic with fallback and partial line actions | ✅ | GitComet only 🟨 | Major diff differentiator. |
| Scroll all files in one view | ❌ | ✅ | ✅ | GitComet only 🟨 | GitComet's diff stream avoids opening files one by one. |
| Collapse unchanged lines / changed-lines-only | ◐ hunk folding via Git hunks; no changed-only view found | ✅ | ✅ | GitComet only 🟨 | GitComet explicitly folds unchanged regions. |
| Diff search | ✅ simple case-insensitive substring, next/prev | ✅ case/whole-word/regex toggles, result navigation | ✅ | Both ✅ | GitComet's search is richer. |
| Change marker map / minimap | ❌ | ✅ overview column with click-to-jump | ✅ | GitComet only 🟨 | Helps on long files. |
| Image preview / image diff | ❌ binary diff only | ✅ side-by-side, swipe, transparency, zoom/pan, checkerboard, pixel sampling, GIF/WebP pause | ✅ | GitComet only 🟨 | One of GitComet's most visible advantages. |
| Rendered Markdown in diffs/files | ◐ Markdown composer/viewer for PR/issue text | ✅ Markdown preview in diffs/docs with HTML, tables, images, collapsible details | ✅ | GitComet only for diff viewing 🟨 | AtlasGit has Markdown UI for provider text, not rendered diffs. |
| Mermaid diagram previews | ❌ | ✅ `.mmd`/`.mermaid` and Mermaid code blocks, zoom/pan/collapse | ✅ | GitComet only 🟨 | Not present in AtlasGit. |
| In-app text editor | ✅ CodeMirror 6, syntax for common files, tab/space prefs | ✅ syntax highlight, optional autosave, conflict-on-disk check, Save As | ✅ | Both ✅ | GitComet's editor is more integrated with file operations and recovery. |
| File explorer / file management | ◐ create/read/save/delete via Git engine; no folder tree explorer or rename/copy/move UI | ✅ tree explorer, new file/folder, cut/copy/paste, duplicate, rename, move, trash/permanent delete, undo/redo, external drops | ✅ | GitComet only 🟨 | Major GitComet usability advantage outside Git operations. |
| Open Documents outside a repository | ❌ | ✅ Documents button, recent/unsaved files, open arbitrary path | ✅ | GitComet only 🟨 | GitComet acts as a small text viewer/editor too. |
| External editor/diff/merge launch | ✅ configured commands | ✅ follows Git-configured tools with temporary copies | ✅ | Both ✅ | Different setup models. |
| Blame at revision | ✅ | ✅ plus recency shading and dirty-line markers | ✅ | Both ✅ | GitComet presentation is stronger; AtlasGit covers core need. |
| Line-ending/encoding awareness | ◐ presumably handled by Git/editor; no dedicated controls found | ✅ encoding/line-ending overrides per path, binary detection, missing-final-newline handling | ✅ | GitComet only 🟨 | GitComet's low-level diff handling is more complete. |
| Diff placement / dedicated diff window | ◐ diff shown in center tab area | ✅ above/below/beside graph, either edge, separate window, per-workspace memory | ✅ | GitComet only 🟨 | Useful on multi-monitor setups. |

### 3.4 History, repository views and workflow

| Feature | AtlasGit | GitComet OSS | GitComet Pro | Support status | Notes / winner |
| --- | --- | --- | --- | --- | --- |
| Commit graph | ✅ multi-lane SVG, virtualization, WIP/stash nodes, branch isolation, multi-select | ✅ GPU-drawn canvas, dashed unpushed lanes, branch focus, hidden refs, selection chain highlight | ✅ | Both ✅ | AtlasGit's SVG map is information-rich; GitComet's is tuned and drawn natively for scale. |
| Commit search/filter | ✅ substring search over subject/body/author/SHA/decorations, branch isolate, hide tags/stashes/branches/remotes | ✅ whole-history search with case/whole-word/regex, focus branches/remotes, hide remote, author/file filters, hidden-ref namespaces, custom namespaces | ✅ | GitComet only 🟨 | Both cover the basics; GitComet has more search toggles and history filters. |
| Compare revisions | ✅ branch/tag/commit range, commit-to-worktree, compare branch | ✅ compare anything, working-tree compare updates live, merge-base compare | ✅ | Both ✅ | GitComet's comparison UX is slightly broader. |
| Commit details | ✅ metadata, rename-aware stats, file tree/list, notes, signature, AI actions | ✅ badges, refs, author/committer identity, file stats, signature badge, GitHub-style links | ✅ | Both ✅ | AtlasGit layers AI and issue notes; GitComet has cleaner/native detail cards. |
| Jump to commit | ◐ graph/search | ✅ Go to SHA/branch/tag/revision dialog | ✅ | GitComet only 🟨 | Small convenience feature. |
| Embedded terminal | ✅ xterm.js panel, plain shells + per-repo tabs, configurable shell/font | ✅ embedded terminal panel | ✅ | Both ✅ | Comparable; GitComet has terminal-focused shortcuts and close guards. |
| Command palette | ✅ Ctrl+P, navigation/Git/AI/preferences commands, customizable shortcuts | ✅ Ctrl+P, 100+ commands, shortcut hint per command | ✅ | Both ✅ | Both strong; GitComet exposes more per-command shortcut hints. |
| Keyboard shortcut cheat sheet | ◐ preferences Shortcuts page | ✅ searchable Ctrl+/ cheat sheet with full matrix | ✅ | GitComet only 🟨 | GitComet's shortcut documentation is more complete. |
| Back/forward navigation | ◐ command palette/tab switching; no unified history stack found | ✅ Back/Forward timeline per window across repos/views/diff positions | ✅ | GitComet only 🟨 | Strong navigation advantage. |
| Bookmarks/pinned branches | ✅ pin local branches, pin pages | ◐ pinned/recent repositories, session restore | ✅ | AtlasGit only 🟦 | AtlasGit has branch pinning. |
| Saved repo groups/projects | ✅ local/team-shared Repo Groups, multi-repo fetch/pull | ✅ workspaces/projects, repo display names, per-project identity in Pro | ✅ | Both ✅ | AtlasGit adds team-shared groups; GitComet adds per-workspace windows/themes. |
| Action Center / repo scanning | ✅ scans known repos for dirty/ahead/behind/conflicts | ◐ Home with recent/pinned repositories and tracking marks | ✅ | AtlasGit only 🟦 | Cross-repository dashboard is an AtlasGit feature. |
| Automatic garbage collection | ✅ DB/VACUUM, session/buffer cleanup, orphan worktree/temp/log cleanup, `git gc --auto`, `git worktree prune` | ❌ no user-facing GC scheduler found | ❌ | AtlasGit only 🟦 | Nice maintenance feature. |
| Crash handling | ◐ logger/error boundary/diagnostics export | ✅ native crash capture, next-launch report, OS event-log evidence, latest-session.log | ✅ | GitComet only 🟨 | GitComet's crash reporting UX is more mature. |
| Auto-update | ✅ signed/checksum-verified GitHub Releases flow, restart script | ❌ not documented; package managers/store handle updates | ✅ account/licence service, separate app | AtlasGit only 🟦 | AtlasGit has in-app update with SHA-256 verification. |
| Hidden/tool refs filtering | ◐ hide tags/stashes/branches; no ref-namespace settings found | ✅ per-namespace hidden tool refs (agent checkpoints, `refs/pull`, etc.) with custom namespaces | ✅ | GitComet only 🟨 | Important on repositories used by coding agents. |

### 3.5 Saved-edge/diff and UI polish rows at a glance

| Dimension | AtlasGit | GitComet | Better presentation |
| --- | --- | --- | --- |
| First screen | Action Center + feature tiles + repo list; brand-heavy, informative | Clean Home with recent/pinned repos, workspace windows, quick open | GitComet (calmer, faster to act) |
| Repo workspace | Top ribbon, toolbar, left references, center graph/tabs, right commit form, AI side panel | Slim action bar, sidebar branches/files, graph + diff canvas, staged/commit column | GitComet (less crowded) |
| Diff-first feel | Diff is one tab/center view; graph/right panel dominate | Diff can fill, sit beside, stack, or open in its own window | GitComet |
| Conflict screen | Guide, three panes, suggestions, output editor, right operation card + commit form | Three aligned panes + output, compact controls, overview | GitComet for layout; AtlasGit for explanation cards |
| Rebase screen | Guided modal with plain-language preview and arrow-based plan | Drag-and-drop plan rows with inline actions/shortcuts | GitComet for direct manipulation |
| Visual defects | Checked Conflict Studio capture shows overlapping/crowded guide text and a packed right rail | No comparable overlap seen in published captures | GitComet |
| Density vs discoverability | High density; many actions visible and labelled | Lower density; shortcuts/palette carry depth | Trade-off; AtlasGit more discoverable, GitComet more readable |
| Theming | Dark/light/custom, font presets, zoom | Built-in/premium themes, JSON themes, per-workspace themes, UI+editor fonts, ligatures | GitComet (theme schema/workspace scope) |
| Multi-window | Single-window tabs/groups | Multi-window workspaces, move tabs, per-window theme | GitComet |
| Keyboard-first | Command palette, customizable shortcuts, many action buttons | Full shortcut matrix, F6 focus cycling, cheat sheet, Alt+I/S diff, Shift+F2/F3 conflicts, image shortcuts | GitComet |

### 3.6 AI, agents, integrations and collaboration

| Feature | AtlasGit | GitComet OSS | GitComet Pro | Support status | Notes / winner |
| --- | --- | --- | --- | --- | --- |
| Built-in AI provider setup | ✅ 36 presets, 7 categories, custom presets, 4 protocols | ❌ | ✅ own Anthropic/OpenAI-compatible key or local model; CLI agents | Split edition (AtlasGit free vs GitComet Pro) | AtlasGit offers more providers, routing and protocol control in the free app. |
| AI commit messages | ✅ from staged diff, editable | ❌ | ✅ | Split edition | GitComet Pro has optional AI; AtlasGit includes it free. |
| AI commit planning / grouping | ✅ group working changes into commits, review/edit, apply groups | ❌ | ❌ not documented | AtlasGit only 🟦 | AtlasGit can stage/commit groups after approval. |
| AI history recomposition | ✅ groups/reorders/rewrites selected commits via real rebase, preserves omitted commits, co-authors | ❌ | ❌ not documented | AtlasGit only 🟦 | Unique AtlasGit workflow. |
| AI conflict resolution | ✅ suggestion panel, explicit Apply to Output, never auto-writes | ❌ | ❌ not documented | AtlasGit only 🟦 | AtlasGit's differentiator for conflicts. |
| AI explanations/reviews/changelog/PR text | ✅ commits, ranges, branch, files, working diff, staged review, pre-push, changelog, PR/stash text | ❌ | ✅ explanations, change notes, commit messages, PR descriptions | Split edition | AtlasGit covers more Git lifecycle stages; GitComet Pro covers review/commit/PR text. |
| Repository chat & plain-English Git plans | ✅ repo-aware chat, project brief, standup, whitelisted plans requiring approval | ❌ | ❌ not documented | AtlasGit only 🟦 | AtlasGit's Atlas AI panel. |
| Per-feature provider routing | ✅ commit/explain/conflict/PR/stash/copilot/custom | ❌ | ❌ not documented | AtlasGit only 🟦 | Major cost/privacy control. |
| Secret redaction, daily limits, local usage ledger | ✅ | N/A | ✅ AI sends disclosed before sending; details in Pro docs | AtlasGit broader | AtlasGit adds regex redaction, send confirmation, local limits/ledger, team AI policy. |
| Coding-agent visibility in history | ◐ Agent Tideboard tracks runs/worktrees; not committed-prompt history | ❌ | ✅ Claude Code, Codex, OpenCode, Copilot sessions shown in history and resumable | GitComet Pro only 🟪 | Different model: AtlasGit runs agents; Pro surfaces sessions. |
| Agent worktrees + terminals | ✅ PTY terminals, setup scripts, replay buffers, start/stop/restart/remove, push/PR helpers | ❌ | ◐ review agents run in worktrees, no documented PTY tideboard | AtlasGit only 🟦 | Strong AtlasGit feature. |
| Agent review reports on PRs | ❌ | ❌ | ✅ coding agents review PR and manager model combines findings tied to lines | GitComet Pro only 🟪 | Novel GitComet Pro feature. |
| GitHub forge integration | ✅ GitHub + Enterprise: repos, PRs, issues, reviews, comments, merge, Actions/CI, security, wiki, discussions, gists, sponsors, org/admin views, remote browser | ◐ remote links only | ✅ GitHub/GitHub Enterprise PR review, approvals, checks, merge queue, stacked PRs; Explore lists issues/CI runs | AtlasGit much broader in free | GitComet Pro review UX is more focused; AtlasGit covers more GitHub surface in the free build. |
| GitLab / Bitbucket / Azure DevOps | ✅ all three + self-hosted variants; PRs/issues/work items, pipelines/access panels for Bitbucket | ◐ remote links only | ✅ PR review on all three, self-hosted included; Explore lists issues/CI runs | AtlasGit broader; GitComet Pro more review-centric | AtlasGit adds Bitbucket admin panels, Azure work items, etc. |
| Forge issue / work-item management | ✅ create/update GitHub, GitLab, Azure work items, Jira issues, Trello cards; link to branches/PRs | ❌ | ◐ Explore lists issues; management/actions not documented as the Pro focus | AtlasGit only for depth 🟦 | GitComet Pro surfaces issues in Explore; AtlasGit has dedicated Issue pages and trackers. |
| Gitea / Forgejo / Codeberg | ❌ | ◐ plain remote links | ✅ PR review | GitComet Pro only 🟪 | Missing from AtlasGit. |
| Jira / Trello issue trackers | ✅ Jira Cloud/DC, Trello boards/cards | ❌ | ❌ | AtlasGit only 🟦 | Broad integration advantage. |
| Pull-request review UX across forges (inline comments, threads, approvals, merge) | ✅ full PR pages with diffs, inline suggestions, reviews, checks, merge | ❌ | ✅ review inbox, per-file viewed state, drafts, approve/request changes, merge queue, auto-merge, stacked PRs | AtlasGit free; GitComet Pro paid | AtlasGit broader cross-forge; GitComet Pro more polished PR-centric workflow. |
| Offline provider queue / write audit | ✅ | N/A | ❌ not documented | AtlasGit only 🟦 | AtlasGit retries writes later and audits provider writes. |
| Radar cross-repo work queue | ✅ personal + team, PRs/issues/WIP/postponed | ❌ | ◐ PR review inbox in Pro | AtlasGit only 🟦 | Unique free AtlasGit feature. |
| Optional self-hosted Team Server | ✅ orgs, roles, teams, shared groups, presence/overlap, audit, analytics, repository directory, OIDC/SAML SSO, AI policy | ❌ | ❌ only account/licence service; Organization licence has team management/SSO per docs | AtlasGit only 🟦 | AtlasGit gives teams a self-hosted backend; GitComet Pro SSO is tied to its licence service. |

---

## 4. Deep dive — Interactive rebase and history rewriting

### 4.1 AtlasGit: plain-language guidance around real Git

AtlasGit's rebase flow has two layers:

1. **Revise on Top wizard** (`RebaseWizardModal` in `CustomModals.tsx`, backend `get_rebase_preview`):
   - Choose a local/remote branch or tag to replay the current branch onto.
   - Live preview lists current branch, target, oldest-first commits to replay, author and date.
   - Detects `alreadyUpToDate`, `fastForward`, unrelated histories, detached HEAD and no-commit repositories with friendly messages.
   - Runs `git merge-tree --write-tree --name-only <target> <HEAD>` (Git 2.38+) to predict conflicted files before touching the working tree.
   - Offers an optional "Step through every commit before the plan runs (interactive mode)" path that carries the selected target as `onto`.
   - After a conflict during real rebase, opens the first conflicted file and guides Continue/Skip/Abort from the operation card.

2. **Interactive plan editor** (`InteractiveRebaseModal`):
   - Actions: `pick`, `reword`, `edit` (pause to edit files), `squash`, `fixup`, `drop`, each with plain-language explanation.
   - Reorder with up/down arrow buttons.
   - Reword text field per commit.
   - Validation blocks empty plans, all-drop plans, invalid first-commit squash/fixup, and missing reword messages.
   - Executes real `git rebase -i` through an `--atlas-rebase-helper` mode in the app executable; conflict pauses remain normal in-progress rebases that reuse Conflict Studio and continue/skip/abort.
   - Separate "Edit commit message" action rewires that commit's descendants; root commit rewording is rejected with an explanation.
   - "Drop commit" replays remaining commits and refuses root/unrelated commits safely.

3. **AI recomposition**:
   - Select a contiguous range of commits on the current branch (clean tree, no merges to HEAD, no root commit) and ask Atlas AI for a regrouping/reword plan.
   - Backend validates every commit is covered exactly once; omitted commits are kept unchanged; review UI lets you edit messages/order.
   - Apply maps groups to `reword` + `fixup` steps, adds `Co-authored-by` for other authors, and pauses normally on conflicts.

**AtlasGit limitations here:** no drag-and-drop reordering, no autosquash of `fixup!`/`squash!` messages, no combined squash-message preview before running, no standalone squash-range UI, and no interactive multi-commit cherry-pick. The wizard is modal rather than living in the graph.

### 4.2 GitComet: a tactile history editor

GitComet's model is more direct-manipulation in the graph:

- Right-click a commit → **Rebase** offers regular or interactive rebase.
- **Drag commits to reorder** the plan, with a floating drag preview.
- Actions: pick, reword, squash, fixup, drop (also exposed with shortcuts in the plan/list).
- **Autosquash**: groups `fixup!`, `squash!` and `amend!` subjects with their targets (modes include neighbor/top/bottom behavior in the UI code), matching Git's autosquash convention.
- Clicking a reword row opens an editor; the plan tracks squash-run message edits and clears stale edits if membership changes.
- **Squash range** from selected commits with a **live combined message preview** before committing.
- **Interactive cherry-pick**: select multiple commits and run the same commit editor in cherry-pick mode.
- Edit a commit message with the pencil in commit details ("Update commit"), with confirmation when the commit is already on upstream.
- Reset soft/mixed/hard, abort in-progress merge/rebase/cherry-pick, and regular merge/no-ff/squash branch actions.
- Git Flow commands add risk/conflict previews before running, including per-commit conflict identification for rebase steps.

**GitComet limitations here:** no documented plain-language wizard with `merge-tree`-style pre-rebase prediction for ordinary rebase, no explicit `edit` pause action listed among the documented rebase actions, no AI recomposition, and no general undo/redo journal for arbitrary rebase operations (Git Flow has its own Undo Finish).

### 4.3 Side-by-side

| Rebase / rewrite capability | AtlasGit | GitComet OSS | Better |
| --- | --- | --- | --- |
| Guided plain-language wizard | ✅ | ❌ | AtlasGit |
| Pre-rebase conflict prediction | ✅ for target rebase (`merge-tree`) | ◐ conflict previews in Git Flow dialogs; not documented for ordinary rebase | AtlasGit for ordinary rebase; GitComet for Git Flow |
| Up-to-date / fast-forward / unrelated-history guidance | ✅ | ✅ standard Git errors/previews | AtlasGit (explicit guidance) |
| Reorder commits | ◐ arrow buttons | ✅ drag-and-drop | GitComet |
| Action set | pick, reword, edit, squash, fixup, drop | pick, reword, squash, fixup, drop | AtlasGit has explicit edit pause; otherwise tie |
| Autosquash | ❌ | ✅ | GitComet |
| Combined squash message preview | ❌ | ✅ | GitComet |
| Reword editor / edit commit message | ✅ + root rejection | ✅ + upstream confirmation | Tie |
| Validation of plans | ✅ | ✅ | Tie |
| Interactive cherry-pick | ❌ non-interactive multi-select only | ✅ | GitComet |
| Dedicated squash range | ❌ | ✅ | GitComet |
| AI recomposition | ✅ | ❌ | AtlasGit |
| Conflict pause → resolver → continue | ✅ | ✅ | Tie |
| Undo/redo safety | ✅ general undo journal + safety stash | ◐ Git Flow Undo; conflict/file undo | AtlasGit |
| Keyboard-first conflict-free editing | ◐ buttons/shortcuts | ✅ drag + shortcuts + cheat sheet | GitComet |

### 4.4 Verdict

GitComet wins if you want the best **mechanical** interactive rebase: dragging commits, autosquash, squash-message preview and cherry-pick in one fluid surface. AtlasGit wins if you want **explanation and safety before and during** rewriting: plain-language preview, conflict prediction, explicit edit stops, AI planning, and a general undo journal. For AtlasGit, adding drag reorder + autosquash + squash preview would close most of the gap quickly.

---

## 5. Deep dive — Three-way merge and conflict resolution

### 5.1 How AtlasGit handles a conflict

- **Detection and operation state:** snapshot reads index conflicts and `MERGE_HEAD`/`REBASE_HEAD`/`CHERRY_PICK_HEAD`/`REVERT_HEAD`; right panel shows Conflicts (N), operation card with Continue/Skip/Abort and plain-language explanations.
- **Conflict Studio layout:** Current (A), Base (B), Incoming (C) panes from `git show :1/:2/:3`, plus an editable Output pane. Labels include branch names, short SHA and subject, with rebase-specific direction wording ("target being rebased onto" vs "your commit on <branch>").
- **Block controls:** Keep current / Take incoming / Keep both / Use base per conflict block; batch apply to all remaining; per-block reset; Reset to conflict blocks; reload; manual output editor; Alt+Left/Right block navigation; Alt+1…4 accept choices.
- **Suggestions:** deterministic rules assign `high` (identical sides, one side unchanged from base, whitespace-only difference), `medium` (line-subsequence superset, add/add keep-both review) or `low` (delete/modify or divergent edits) with a written reason. "Apply suggestion" and "Apply all suggestions" are explicit; nothing is written until Save & Mark Resolved.
- **Safe bulk resolution:** "Resolve obvious blocks" calls `autoResolveConflicts('safe')`, applying only high-confidence choices; files with remaining blocks are written partially with markers intact and left unstaged; files with no remaining blocks are staged. Ours/theirs/both bulk strategies exist in the backend.
- **AI suggestion:** sends stages to the configured provider after confirmation/redaction; output is shown in a preview; requires Apply to Output and Save & Mark Resolved.
- **File handling:** conflicted-file navigation (1/N), missing-side labels, binary conflict view with Keep Current / Keep Incoming / Use Base, Save vs Save & Mark Resolved, blocks saving while markers/unresolved blocks remain; after all resolved, Continue operation becomes available.

**AtlasGit limitations here:** panes are independent code panels rather than row-aligned three-way views; no two-way toggle; no manual line alignment; no split/join conflict chunks; no per-decision undo history (reset reverts the whole file's choices); no headless/CLI mergetool mode; PDF/image conflict previews are not supported (binary choice only); suggestions do not automatically apply when the file opens (the user clicks Resolve obvious blocks / Apply all).

### 5.2 How GitComet handles a conflict

- **On open auto-solve:** applies conservative rules automatically where the answer is unambiguous (identical sides, only one side changed relative to base, whitespace-only, and splitting larger regions into clean sub-chunks); reports what was auto-solved.
- **Layout:** aligned Base/Local/Remote columns (same line across all three) plus editable merged output; a two-way view is one toggle away; an overview column shows unresolved work.
- **Controls:** A/B/C/D choices for base/ours/theirs/both; apply a choice globally; per-decision undo within the session; Shift+F2/F3 jump through unresolved blocks.
- **Advanced editing:** select aligned lines and press Ctrl+Y to align lines manually (KDiff3-style), Ctrl+Shift+Y clears alignments; split a conflict into two; join adjacent conflicts; hide/show resolved rows.
- **Special conflict types:** dedicated binary, keep-or-delete and add/add views.
- **Output and write safety:** Save & Mark Resolved flow with reload detection, session state preserved across file switches, blockers if writes/deletes fail, and close guards around unsaved conflict edits.
- **Configuration and CLI:** conflict marker style (`merge`, `diff3`, `zdiff3`), Myers/histogram algorithm, marker size; `gitcomet setup` registers GUI and headless `git mergetool`/`git difftool`; headless `--auto` resolves what is safe and exits 0/1; KDiff3/Meld invocation compatibility; `gitcomet uninstall` restores user config.
- **Validation:** merge engine tested against 212 cases largely ported from libgit2's merge corpus, plus Git merge-suite parity CI and end-to-end mergetool/difftool tests.

**GitComet limitations here:** no AI conflict suggestion or natural-language per-block confidence/reason; no direct integration with forge PR checks inside the conflict flow; auto-solve is deliberately conservative, so genuinely divergent edits still need manual work.

### 5.3 Conflict matrix

| Conflict capability | AtlasGit | GitComet OSS | Better |
| --- | --- | --- | --- |
| Three sources from index stages | ✅ | ✅ | Tie |
| Editable merged output | ✅ | ✅ | Tie |
| Row-aligned three-way columns | ❌ independent panes | ✅ | GitComet |
| Two-way view toggle | ❌ | ✅ | GitComet |
| Per-block current/incoming/both/base | ✅ | ✅ | Tie |
| Apply choice to all blocks | ✅ | ✅ | Tie |
| Auto-resolve on open | ❌ explicit action | ✅ conservative rules on open | GitComet |
| Per-block explanation + confidence | ✅ | ◐ summary/trace labels | AtlasGit |
| Apply all deterministic suggestions | ✅ | ◐ automatic on open | Tie/different |
| Safe partial file resolution | ✅ | ✅ | Tie |
| Conflict overview / map | ❌ | ✅ | GitComet |
| Jump to unresolved blocks | ✅ Alt+arrows; file nav | ✅ Shift+F2/F3 + overview | GitComet |
| Session undo of a single choice | ❌ reset all | ✅ | GitComet |
| Manual line alignment | ❌ | ✅ KDiff3-style | GitComet |
| Split/join conflict blocks | ❌ | ✅ | GitComet |
| Binary conflict handling | ✅ current/incoming/base | ✅ dedicated binary view | Tie |
| Keep-or-delete / add-add specialised views | ◐ text output + missing-side labels | ✅ dedicated views | GitComet |
| Markers remain guard | ✅ | ✅ | Tie |
| External merge tool launch | ✅ | ✅ via Git config/temp copies | Tie |
| Drop-in `git mergetool`/`difftool` + headless | ❌ | ✅ | GitComet |
| Marker style / diff algorithm settings | ❌ | ✅ | GitComet |
| AI merge suggestion with approval | ✅ | ❌ | AtlasGit |
| Merge test corpus evidence | ◐ targeted Rust tests | ✅ 212-case corpus + Git parity CI | GitComet |
| Per-file navigation | ✅ | ✅ | Tie |
| Operation Continue/Skip/Abort | ✅ | ✅ | Tie |

### 5.4 Verdict

GitComet's merge tool is the more capable **editor** and the better tool for power users and CI/scripts: aligned rows, manual alignment, split/join, undo, auto-solve and a real mergetool CLI. AtlasGit's Conflict Studio is the more **explanatory coach**: it tells you why a resolution is suggested, lets AI advise, and keeps every write behind explicit approval. If the product goal is "make hard conflicts easy for everyday developers", AtlasGit already has the friendlier narrative; it needs GitComet-level alignment, undo and split/join mechanics to be best-in-class.

---

## 6. Deep dive — Worktrees

### 6.1 Direct answer for AtlasGit

**Yes, AtlasGit supports Git worktrees.** In the code reviewed (`src-tauri/src/git/advanced.rs`, `repository.rs`, `LeftPanel.tsx`, `actions.ts`, `services/agents.rs`, `services/gc.rs`):

- Lists worktrees from `git worktree list --porcelain` with path, HEAD, branch or detached state, locked state/reason, bare flag, missing-folder detection and `isMain`.
- Creates a worktree to a chosen directory with a new branch, an existing local branch, or detached HEAD/start point; validates branch names and resolves relative paths against the repository root.
- Opens a worktree in a repository tab; worktrees appear in the References sidebar and in the dedicated Agent Tideboard view.
- Removes a worktree (refuses main worktree, keeps the branch, prompts before force-removing dirty worktrees) and runs prune afterward; explicit "Prune stale worktrees"; lock/unlock with optional reason.
- Agent Tideboard creates a real worktree per agent run with branch/base metadata, PTY terminal, setup scripts, replay buffer, restart/stop/remove, push/PR helpers; removal keeps branch; GC prunes orphaned worktree directories under the app worktrees root and runs `git worktree prune` on idle repos.
- Repository info exposes worktree count and whether the current checkout is a linked worktree.

**Gaps in AtlasGit's worktree integration (code/docs reviewed):**

- No automatic branch-to-worktree creation dialog from the branch context menu with suggested folder names like GitComet's "Open in new worktree" (AtlasGit can create from branch/tag/commit via "Create worktree from here" and a separate Create Worktree form).
- No grouped worktree tab UI, worktree sorting, or cross-worktree activity marks in the graph. A `groupWorktreeTabs` preference exists in `defaults.rs`/`Preferences.tsx` but no other code reads it.
- No showing another worktree's uncommitted changes inside the current repository's history.
- No fast-forwarding/updating a branch checked out in a different worktree while leaving the current checkout alone.
- No shared repository display name/settings across linked worktrees, and no shared auto-fetch schedule per common Git directory.
- Removal flow is simpler than GitComet's close guard/removal records and options to delete the branch alongside the worktree.

### 6.2 Direct answer for GitComet

GitComet also supports worktrees, and its documentation/source shows a deeper integration:

- Open a branch in a new worktree from the branch context menu; create a new branch or check out an existing one; path suggestion follows branch name; open existing checkout if already checked out.
- Worktree tabs grouped by repository with parent/child outline, group headers, drag reordering, worktree sort by activity/branch/folder, collapsed/narrow-sidebar states, missing-folder warnings.
- Worktree rows show current branch, uncommitted changes, push/pull marks, last activity; opened worktree scrolls the log to uncommitted changes or HEAD.
- View another worktree's uncommitted changes directly in the log; lane coloring follows worktrees; in-progress removal shows a spinner.
- Update/fast-forward a branch checked out in another worktree in that worktree; automatic fetch shared across linked worktrees with a common Git dir; repository display name and settings shared across worktrees.
- Remove keeps the branch unless you choose to delete it; dirty removals are guarded; removal records survive tab close; close/quit guards show running removals; force offers.
- Git Flow can start a type in a configured worktree path and manage removing the managed worktree on finish.

### 6.3 Worktree matrix

| Worktree capability | AtlasGit | GitComet OSS | Better |
| --- | --- | --- | --- |
| List worktrees with branch/HEAD/detached/missing/locked | ✅ | ✅ | Both |
| Create from branch/commit context | ✅ (from commit/tag context + form) | ✅ branch menu + suggested path + existing-branch shortcut | GitComet |
| New branch in new worktree | ✅ | ✅ | Tie |
| Open worktree in app tab | ✅ | ✅ grouped tabs | GitComet |
| Group/sort worktree tabs | ❌ preference unwired | ✅ | GitComet |
| Show other worktree's dirty changes in history | ❌ | ✅ | GitComet |
| Update branch checked out elsewhere | ❌ | ✅ fast-forward in target worktree | GitComet |
| Remove keeps branch by default | ✅ always keeps; delete separately | ✅ optional delete in dialog | Both |
| Force/dirty removal confirmation | ✅ | ✅ plus close guards and recovery records | GitComet |
| Lock/unlock/prune | ✅ explicit lock/unlock/prune | ◐ prune/lock not documented; removal guards stronger | AtlasGit |
| Agent run worktrees with PTY/setup scripts | ✅ free Agent Tideboard | ◐ Pro review agents use worktrees; no documented PTY dashboard | AtlasGit |
| GC orphan worktree cleanup | ✅ | ❌ not documented | AtlasGit |
| Shared fetch schedule across worktrees | ❌ | ✅ | GitComet |
| Shared repo name/settings | ❌ (per-path repos) | ✅ | GitComet |

---

## 7. Deep dive — Submodules

### 7.1 Direct answer for AtlasGit

**Yes, AtlasGit has basic Git submodule support**, but it is much less complete than GitComet's.

What exists in the code reviewed:

- Snapshot reads `.gitmodules` config (`path`, `url`, `branch`) and runs `git submodule status --recursive`, exposing `sha`, status (`up-to-date`, `different-commit`, `not-initialized`, conflict flag) in the repository snapshot.
- Left sidebar Submodules section lists each submodule, lets you open an initialized submodule as a repository path, and offers context actions:
  - Update / initialize submodule (`git submodule update --init [--recursive]`)
  - Sync submodule URLs (`git submodule sync [--recursive]`)
  - Deinitialize submodule (`git submodule deinit -f`)
  - Add Submodule modal (`git submodule add [-b branch] -- url path`, validates URL/path/branch)
- Clone dialog has "Initialize Submodules" (`--recurse-submodules`). Gitflow config includes a "Keep submodules current" boolean, stored in Git config.
- Files inside a submodule that are changed show up as normal single-file changes (gitlink entries); there is no submodule-specific diff summary in the documented code reviewed.

**Important gap found in source review (2026-12-27):**

- The preference **"Refresh submodules automatically"** (`keepSubmodulesUpToDate` in `defaults.rs` and `Preferences.tsx`) says it updates linked submodules after supported Git actions such as checkouts and Gitflow steps, but the only non-UI references are Gitflow config read/save in `gitflow.rs` and the modal checkbox. No code path issues `submodule update` from that preference. In practice, submodule updates are manual via the Submodule context menu.
- No automatic following of moved submodule pointer commits after checkout/pull/merge/reset/stash.
- No guard against overwriting uncommitted work in a submodule when updating/deinitializing/removing.
- No push-time check that a referenced submodule commit exists on its remote.
- No optional "record submodule commit in parent" flow when committing inside a submodule tab.
- No trust prompt before submodule commands; no discard-pointer guard; no inner diffs for submodule changes; no grouped submodule tabs.
- Status parsing is basic (handles common status flags; nested/edge statuses follow `git submodule status --recursive` output).

### 7.2 GitComet submodules in depth

From GitComet's docs and source, submodules are treated as first-class objects:

- Sidebar section with state/recorded commit/checked-out commit/branch or Detached and details/Open/Load/Use recorded actions; tabs with hexagon initials grouped with their parent worktree, including nested submodule grouping.
- Pointer-change summary and inline diff of submodule content; submodule status shown on changed-file rows.
- **Following moved pointers:** after checkout, pull, merge, hard reset, stash apply/pop/branch, each first-level submodule whose recorded commit moved is checked out to the new commit when it matched the old one; dirty submodules stay put with a notice; can be turned off; skipped if `submodule.recurse=true`.
- **Discard/update safety:** discarding a submodule row restores its pointer/checkout; if work could be lost, prompts "Stash and check out", "Branch and check out" (saves detached commit as `gitcomet/kept-<sha>`), or "Leave checkout as is"; "Update to recorded commit" has the same guarded choices.
- **Commit flow:** committing with dirty first-level submodules asks to shelve their changes or leave them; committing inside a submodule tab can optionally also record the submodule pointer in the parent with a parent message and only that path staged (`git commit --only`); Commit & Push pushes submodule first so the parent never points at an unpublished commit; stopped submodule push offers Keep local / Pull with merge / Pull with rebase.
- **Push protection:** before pushing, GitComet checks whether commits the push would publish include submodule commits missing from the submodule remote; prompt offers "Push `<submodule>` first" or "Push anyway". Works for branch push, push up to here, first push, force push, tags, Git Flow push and another worktree's branch.
- **Trust:** submodule commands ask for trust before running; `push.recurseSubmodules=only` is detected and blocked with guidance.
- **Nested submodules:** first-level automatic handling; deeper ones left to Git (some nested operations apply).

### 7.3 Submodule matrix

| Submodule capability | AtlasGit | GitComet OSS | Better |
| --- | --- | --- | --- |
| Discover/list/status | ✅ config + recursive status | ✅ sidebar details + status badges | GitComet (richer UI) |
| Add submodule | ✅ modal with URL/path/branch | ✅ prompt with trust | Both |
| Init/update/sync | ✅ manual actions, recursive option | ✅ manual + automatic pointer follow | GitComet |
| Deinit/remove | ✅ deinit only (keeps `.gitmodules`) | ✅ guarded remove flow | GitComet |
| Open submodule as repo/tab | ✅ as separate repo path | ✅ grouped submodule tab | GitComet |
| Submodule pointer diff summary/inner diff | ❌ | ✅ | GitComet |
| Auto follow moved pointers after Git actions | ❌ (preference stored but not wired) | ✅ with opt-out | GitComet |
| Dirty-submodule safe update/discard | ❌ | ✅ stash/branch/leave choices | GitComet |
| Push protection for unpublished submodule commits | ❌ | ✅ push-first prompt | GitComet |
| Record submodule commit in parent from submodule tab | ❌ | ✅ optional parent commit | GitComet |
| Commit & Push ordering / recovery | ❌ | ✅ push submodule first + pull/rebase retry | GitComet |
| Trust confirmation for submodule commands | ❌ | ✅ | GitComet |
| Nested submodules | ◐ recursive update option | ◐ first-level automatic, deeper via Git | Tie-ish |
| Clone with submodules initialized | ✅ clone option | ◐ standard Git via clone? not advertised | AtlasGit |

**Bottom line:** AtlasGit answers "does it support submodules?" with a qualified **yes, basic management**, but the automatic-refresh preference is currently a gap between UI copy and implementation. GitComet's submodule workflow is substantially safer and more automatic.

---

## 8. UI and presentation review — is GitComet's UI better than ours?

### 8.1 Direct answer

**Yes — for the core Git screens, GitComet presents a cleaner and more polished product.** GitComet feels like a focused native instrument: less chrome, calmer visual hierarchy, a diff-first workspace and consistent typography. AtlasGit feels like a broad control room: more information, more actions and more integrations on screen at once, which is valuable, but it also looks busier and has visible layout problems in at least the checked Conflict Studio capture.

This is not a knock on AtlasGit's ambition or breadth. AtlasGit's Conflict Studio is conceptually friendlier and its data-rich graph is attractive. The gap is mainly **visual discipline and finish**, not feature count.

### 8.2 What GitComet does better visually

- **Diff-first composition:** the diff can occupy the main canvas, sit beside the graph, stack above/below, or move to its own window. The reader's eye lands on code changes first.
- **Restrained chrome:** a slim action bar with a few grouped controls, uncluttered tabs, and collapsible side areas. Fewer competing accent colours per screen.
- **Consistent hierarchy:** clear section headers, consistent row heights and spacing, clean pill badges, and predictable icon sizing.
- **Better dense-code presentation:** aligned three-way conflict columns, line-aligned compare panes, marker map, syntax/word highlighting, image and Markdown previews, and dedicated diff toolbar controls.
- **Keyboard affordances:** a searchable shortcut cheat sheet, F6 focus cycling, visible shortcut hints in menus and context menus.
- **Workspace model:** multiple native windows, each with its own workspace theme, makes side-by-side work with different repositories feel intentional.
- **Themes:** polished built-in theme set plus documented JSON theme bundles and per-workspace overrides.

### 8.3 What AtlasGit does better visually / experientially

- **Breadth in one window:** Lane map, commit details, AI panel, Radar, Pull Requests, Issues, Agent Tideboard and integrations are all in one tabbed workspace; GitComet pushes paid review/agents into a separate Pro app.
- **Explanatory surfaces:** conflict guide text, per-block suggestion cards with confidence and reason, operation cards with plain-language status, and the Revise-on-Top preview make hard operations more approachable for less experienced Git users.
- **Lane map character:** the multi-lane SVG graph with coloured labels, working-tree/stash nodes and selection bar is visually distinctive and very legible when the layout has room.
- **Custom branding and multi-language UI:** the iconography, jade/amber palette, theme cards and localized labels give the app its own identity.
- **Agent Tideboard:** a clear worktree/agent run card list with explicit Review/Terminal/Restart/Stop/Remove actions.

### 8.4 Visible problems to fix in AtlasGit (from the checked screenshots)

1. **Conflict Studio guide bar overflow:** in the 1600×900 Conflict Studio capture, the three-step guide text runs together across columns and overlaps the workspace below; step 2 and step 3 are hard to parse. Shorten the copy, give each step a true column box with wrapping and min-height, or make the guide a collapsible side/top sheet.
2. **Right rail overload during an operation:** the operation card, conflicted-files list, commit form, AI buttons and duplicate abort controls all compete in a narrow column. Hide or collapse the commit form while an operation is in progress; keep one primary Abort/Continue group near the operation card.
3. **Nested borders and badges:** the Conflict Studio screen stacks bordered panels, coloured badges, bordered buttons and notice boxes inside one another. Reduce outline count, use spacing/typography for grouping, and reserve strong colour for the active decision.
4. **Typography:** several secondary labels and buttons sit at 11–12 px with tight line-height; at 1600×900 this looks cramped. Consider a slightly larger default UI scale or fewer simultaneous labels per row.
5. **Toolbar/ribbon density:** the top ribbon, toolbar, tab strip and status badges consume a lot of vertical space before content begins. Compact secondary routes into menus/command palette, or make the ribbon adaptive.
6. **Diff workspace maturity:** the diff view is functional but visually behind GitComet's diff-first layout, theme/markdown/image previews and conflict row alignment. Fixing the conflict layout and adding image/Markdown previews would deliver the biggest perceived-quality jump.

### 8.5 Scorecard

| UI criterion | AtlasGit | GitComet | Winner |
| --- | --- | --- | --- |
| Visual calm / hierarchy | 6.5/10 | 9/10 | GitComet |
| Information density / discoverability | 9/10 | 7.5/10 | AtlasGit |
| Diff readability | 7/10 | 9.5/10 | GitComet |
| Conflict screen clarity | 6.5/10 (good content, cramped layout) | 9/10 | GitComet |
| Rebase editor feel | 7/10 (clear, verbose, button reorder) | 9/10 (direct manipulation) | GitComet |
| Graph presentation | 8.5/10 | 9/10 | Slight GitComet |
| Integrations/one-window breadth | 9.5/10 | 7/10 OSS / 8.5 Pro | AtlasGit |
| Keyboard-first flow | 7/10 | 9.5/10 | GitComet |
| Theming / workspaces | 7.5/10 | 9/10 | GitComet |
| Overall core-Git presentation | 7/10 | 9/10 | GitComet |

---

## 9. Neither supports yet — new feature opportunities 🆕

These items were not found in either product's documented feature set. They are candidates that could differentiate AtlasGit rather than merely catch up.

| Opportunity | Why it matters | Suggested AtlasGit angle |
| --- | --- | --- |
| Token-level semantic staging | Both only stage whole lines/hunks (GitComet explicitly notes token-level patch actions are unsupported; AtlasGit stages lines/hunks). | Let users select syntax tokens/changed spans from a Difftastic-like structural diff and build a real Git patch for the containing lines, with conflict checks. |
| `git rerere` manager | Neither documents first-class conflict-reuse controls. | Show recorded resolutions, replay/apply/forget them, and surface when rerere resolved a block silently. |
| Automated `git bisect run` with live status | AtlasGit has manual bisect; GitComet does not advertise bisect at all. | Add a test command field, live good/bad log, cancel/cleanup, and mark first bad commit in the graph. |
| Pre-apply rebase quality gate | Both preview conflicts/lists, but neither documents running tests/builds or hook simulations against the planned rewritten history before rewriting. | In the Revise-on-Top wizard, offer "simulate on temporary branch in background worktree", show per-commit diff checks and optional test command result before Apply. |
| Cross-file AI merge consistency review | AtlasGit AI suggests per-file conflict output; GitComet has no AI conflict help documented. | After resolving multiple conflicted files, run an optional consistency check across the merged result (tests, references, duplicate symbols) before Continue. |
| Shared team conflict playbooks | AtlasGit has Team Server; GitComet Pro has forge review; neither combines team merge policies with local conflict guidance. | Let teams publish plain-language conflict-resolution rules/glossary via the self-hosted Team Server and apply them as suggestions. |
| Worktree + submodule bootstrap recipes | GitComet auto-updates existing submodules; AtlasGit has agent setup scripts; neither documents one combined "prepare this worktree for work" recipe with submodules, env files and dependency install shared by agent and manual worktrees. | Turn Agent Tideboard's setup scripts into reusable worktree profiles, including submodule initialization and health checks. |

---

## 10. Recommended roadmap for AtlasGit (prioritized from this comparison)

### P0 — close the trust/polish gaps

1. **Fix Conflict Studio layout overflow** at 1440–1920 px widths; simplify the guide and right rail; hide commit form during active operations.
2. **Wire `keepSubmodulesUpToDate`** to real checkout/pull/merge/Gitflow completion paths, or remove the misleading preference until implemented. Add dirty-submodule guards and push-time unpushed-submodule check.
3. **Rebase polish:** drag-and-drop reorder, autosquash toggle for `fixup!`/`squash!`, combined squash-message preview, keyboard shortcuts, and add `--rebase-merges` awareness/limitations messaging.
4. **Conflict polish:** row-aligned three-way view, two-way toggle, per-decision undo, split/join chunks, keyboard jump among unresolved blocks; keep the existing explanations and AI.

### P1 — high-value differentiators / parity

5. **Image diff/preview + Markdown/Mermaid preview + scroll-all-files diff stream + marker map + regex diff search.** These visibly lift perceived quality.
6. **Worktree integration:** branch → "Open in new worktree" with suggested path, real tab grouping (wire `groupWorktreeTabs`), show other worktrees' dirty state, update branch checked out elsewhere, shared auto-fetch schedule.
7. **Optional Difftastic engine** with fallback, or a comparable structural diff for common languages.
8. **Headless/CLI mergetool & difftool mode** (`atlasgit mergetool --auto`, setup/uninstall) so CI and external scripts can use AtlasGit's merge engine.
9. **Git LFS depth:** lock/unlock, pointer cards, download content, push safety.

### P2 — breadth differentiators

10. Filtered-file textconv diffs (git-crypt/transcrypt), bare-repo conversion workflow, git-annex exploration, repository file explorer with undo, workspace/multi-window support, crash report flow, per-namespace hidden refs, and optional merge-driver/marker-style settings.
11. Open-source/benchmark transparency: publish a reproducible large-repository benchmark (load time + memory) so AtlasGit's performance story is evidence-based like GitComet's.

---

## 11. Sources checked

### AtlasGit (this repository)

- `README.md`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`
- `docs/CAPABILITIES.md`, `docs/KNOWN_LIMITATIONS.md`, `docs/REBASE_AND_CONFLICT_UX.md`, `docs/GIT_OPERATIONS.md`, `docs/AI_FEATURES.md`, `docs/INTEGRATIONS.md`, `docs/GARBAGE_COLLECTION.md`, `docs/BUILD_DISTRIBUTABLES.md`, `docs/ARCHITECTURE.md`
- Source: `src-tauri/src/git/{advanced,rebase,conflict,repository,graph,branching,staging}.rs`, `src-tauri/src/services/{agents,gc}.rs`, `src/renderer/components/{ConflictEditor,CustomModals,GraphView,LeftPanel,RightPanel,DiffView,Preferences}.tsx`, `src/renderer/actions.ts`, `src/renderer/components/Shell.tsx`
- Captures in `.tmp/screenshots/` (not shipped; local verification artifacts)

### GitComet

- Repository: https://github.com/Auto-Explore/GitComet (`dev` branch, checked 2026-12-27)
- README: https://github.com/Auto-Explore/GitComet/blob/dev/README.md
- Website: https://gitcomet.dev/ — features (`/features/`), merge tool (`/merge-tool/`), compare and benchmark (`/compare/`), Pro (`/pro/`)
- Docs: `appearance-and-push.md`, `git-flow.md`, `difftastic.md`, `file-management.md`, `pull.md`, `automatic-fetch.md`, `bare-repositories.md`, `hidden-refs.md`, `markdown-previews.md`, `filtered-files.md`, `git-lfs.md`, `git-annex.md`, `commit-signatures.md`, `themes.md`, `shortcuts.md`, `repository-settings.md`, `git-activity.md`, `architecture.md`
- Source paths reviewed: `crates/gitcomet-conflict-resolver/src/*`, `crates/gitcomet-ui-gpui/src/view/panes/main/interactive_rebase.rs`, worktree/submodule views and context menus, interactive rebase core helpers referenced from those files
- Public screenshots from gitcomet.dev (`/img/...`, `/assets/...`)
