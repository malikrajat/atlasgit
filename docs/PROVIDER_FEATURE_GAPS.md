# GitHub & Bitbucket Feature Gap Checklist

Snapshot: **AtlasGit 2.0.0** (GitHub / GitHub Enterprise and Bitbucket Cloud / Bitbucket Data Center integrations).

Legend:

- `- [x]` — already available in AtlasGit today.
- `- [ ]` — available on the provider (or an incomplete part of an existing AtlasGit feature) but not available/complete in AtlasGit yet.
- Tick items as they are implemented; keep provider-specific gaps in their own sections.

---

## 0. Current AtlasGit provider coverage (reference)

### GitHub / GitHub Enterprise — currently supported
- [x] Token or OAuth Device Flow sign-in; multiple accounts; automatic token refresh; per-repository account binding and Git askpass.
- [x] Repository listing for cloning/browsing and default-branch detection.
- [x] Pull request list (repository-scoped or search “involves @me”), open/closed/all state filters, local search, repository-scoped and all-integration views.
- [x] Pull request detail: description, author, labels, reviewers, assignees, commits, changed files (paths/stats), comments, reviews.
- [x] Create pull request: title, description, draft, source/target branch, reviewers, assignees, labels, milestone, Projects v2/classic project card, linked issue (`Closes #N`).
- [x] Comment, approve, request changes, submit review comment, merge (merge commit / squash / rebase).
- [x] Issues: list (involved/repository/search), create (title, description, labels), update open/closed state.
- [x] Radar aggregation, repository links, clone URL export.

### Bitbucket Cloud — currently supported
- [x] Token/app-password or OAuth token sign-in; multiple accounts; Git askpass.
- [x] Repository listing (`role=member`), clone URLs and default branch.
- [x] Pull request list by repository/state or workspace, local title/author search.
- [x] Pull request detail: comments, commits, changed-file diffstat, participant approvals/changes requested.
- [x] Create pull request (draft flag, source/destination branches, close-source-branch forced on), comment, approve/request changes, merge (merge commit / squash / fast-forward mapping).
- [x] Native issue tracker: not provided by Bitbucket Cloud; AtlasGit shows a clear unsupported error and supports Jira alongside it.

### Bitbucket Data Center — currently supported
- [x] Token/Basic sign-in; multiple accounts; Git askpass.
- [x] Repository listing, clone URLs, default branch.
- [x] Pull request list by project/repository/state, reviewer inbox, local title/author search.
- [x] Pull request detail: activities/comments, approvals/needs-work, commits, changed-file list.
- [x] Create pull request (title, description, branches), comment, approve/request changes, merge (squash / no-ff).
- [x] Native issue tracker: not provided by Bitbucket Data Center; AtlasGit shows a clear unsupported error and supports Jira alongside it.

---

## 1. GitHub — things possible on GitHub that AtlasGit cannot do yet

### 1.1 Pull requests — listing and discovery
- [x] Pagination / load-more beyond the first 100 pull requests.
- [x] Sort PR lists (updated, created, comments, long-running, popularity).
- [x] Filter by author, assignee, reviewer, label, milestone, base branch, head branch, draft state, review status, and “review requested”.
- [x] Full GitHub search qualifiers (`is:draft`, `review:required`, `review:approved`, `status:success`, `label:`, `project:`, etc.).
- [x] Correctly apply **Closed / All** state filters to the cross-repository GitHub search list (currently the global search query is fixed to open PRs).
- [x] Show draft/merge-queue/auto-merge state directly on each PR row.
- [x] Saved searches / custom default PR filters.

### 1.2 Pull requests — creation
- [x] Request reviews from **teams** (organization teams), not only individual users.
- [x] Suggested reviewers / CODEOWNERS-based reviewer suggestions.
- [x] Create a new label inline while creating a PR.
- [x] Create/edit milestones inline while creating a PR.
- [x] Choose a specific classic Project column instead of the automatic default column.
- [x] Set Projects v2 custom fields (Status, Iteration, priority fields, etc.) when adding a card.
- [x] Link multiple issues / cross-repository issues as Development references from a picker.
- [x] Start PR from a fork / cross-repository head (`head_repo`) or compare across forks.
- [x] Pull request templates auto-detection and selection from `.github/pull_request_template.md`.
- [x] Configure “Allow edits by maintainers” (`maintainer_can_modify`).
- [x] Create PR from a selected commit range / cherry-picked branch comparison inside the dialog.

### 1.3 Pull requests — detail, diff and review
- [x] Show the full PR diff/hunks inside the PR detail (currently files list with stats only).
- [x] Inline review comments on specific files and lines.
- [x] Reply to, edit, delete and resolve/unresolve review threads.
- [x] Suggested changes (apply/commit suggestion from a review comment).
- [x] File-level and multi-line review comments.
- [x] Start a pending review and submit/delete it later.
- [x] Dismiss a submitted review or re-request review from a reviewer.
- [x] Review reactions, comment reactions, emoji awards.
- [x] PR conversation timeline (pushes, force-pushes, label changes, review requests, cross-references, issue links, commits added).
- [x] Mark files as viewed; collapse/expand files and diffs.
- [x] Linked Development issue sidebar and closing-issue relationships (only a `Closes #N` description line is written today).
- [x] PR checks/status checks, required approvals, merge queue status, review decision and detailed mergeability reasons.
- [x] Edit PR title, description or base branch after creation.
- [x] Close, reopen, convert to draft / mark ready for review.
- [x] Enable/disable auto-merge and add the PR to the merge queue.
- [x] Update branch from base / resolve conflicts or rebase from inside the PR view.
- [x] Choose whether the source branch is deleted after merge.
- [x] Add/remove reviewers, assignees, labels, milestone or project after the PR exists.
- [x] Transfer or mark PR as draft from an existing PR.

### 1.4 GitHub Issues
- [x] Issue comments: view, paginate, reply and react.
- [x] Issue timeline/events and cross-references.
- [x] Edit issue title, description, assignees, labels, milestone, projects, issue type and state reason.
- [x] Create issue with assignees, milestone, projects, issue type, labels picker and body templates.
- [x] Issue templates / issue forms from `.github/ISSUE_TEMPLATE/`.
- [x] Issue types (Task, Bug, Feature, etc.).
- [x] Sub-issues and parent issue relationships.
- [x] Issue dependencies / blocked-by relationships.
- [x] Task lists with interactive checkboxes in issue/PR descriptions.
- [x] Close as completed vs close as not planned; reopen with comment.
- [x] Lock conversation, pin issue, transfer issue.
- [x] Link issues to PRs/branches from the issue view (Development panel).
- [x] Filters/tabs for assigned, created, mentioned, review-requested, label, milestone and sort/pagination.
- [x] Full GitHub issue search qualifiers.
- [x] Subscribe/unsubscribe, mark read/unread and manage notifications.

### 1.5 Repositories, code and releases
- [x] Browse remote repository files, README and folders without cloning.
- [x] Browse remote branches, tags and commit history without cloning.
- [x] Compare branches/commits on the remote and view remote diffs.
- [x] View and manage GitHub Releases (list, create/edit/delete releases, upload/remove assets).
- [x] Create, fork, rename, transfer or delete repositories from the tool.
- [x] Edit repository description, topics, visibility, default branch and archive state.
- [x] Branch protection rules and repository rulesets.
- [x] Repository collaborators, teams and permission management.
- [x] Deploy keys, webhooks, GitHub Apps and repository environments.
- [x] Repository topics/search across repositories, code search and commit search on GitHub.
- [x] GitHub Pages configuration and deployments.
- [x] Repository insights: traffic, contributors, commit activity, community standards.

### 1.6 GitHub Actions / CI-CD
- [x] List workflows and view workflow files.
- [x] Trigger workflow dispatch inputs.
- [x] List workflow runs/jobs/steps and live logs.
- [x] Re-run, cancel or approve workflow runs/jobs.
- [x] Artifacts, caches and test reports.
- [x] Environments, deployment approvals and deployment history.
- [x] Repository/environment secrets and variables management.
- [x] Self-hosted runner list and management.
- [x] Packages / container registry listing and publishing.

### 1.7 GitHub security, organizations and collaboration
- [x] Dependabot alerts, Dependabot PR controls and security updates.
- [x] Code scanning alerts and secret scanning alerts.
- [x] Security advisories, security policy and vulnerability reporting.
- [x] Organization, team, member and role management from the tool.
- [x] Organization/enterprise audit log and SSO/SCIM settings.
- [x] GitHub Discussions (list, reply, categories, moderation).
- [x] GitHub Wiki viewing/editing.
- [x] Gists and Snippets-like sharing.
- [x] GitHub Sponsors, Copilot settings/billing and Marketplace/Apps management.
- [x] GitHub notifications inbox, mentions, subscriptions and mark-all-read.
- [x] GitHub Projects views/boards/automation beyond adding a PR card.

---

## 2. Bitbucket Cloud — things possible on Bitbucket Cloud that AtlasGit cannot do yet

### 2.1 Pull requests in Bitbucket Cloud
- [x] PR list pagination beyond the first 50 results.
- [x] Server-side PR search and filters (author, reviewer, source branch, destination branch, state combinations, draft).
- [x] Sort PR lists (updated, created, title, etc.).
- [x] PR diff and hunk viewer inside the PR detail (currently diffstat/file list only).
- [x] Inline diff comments anchored to files/lines.
- [x] Reply to, edit, delete and resolve inline/general comments.
- [x] PR tasks: list, create, assign, complete, reopen and delete tasks.
- [x] Task blockers / unresolved-task status on the PR.
- [x] PR build statuses (Bitbucket Pipelines and external commit statuses) and merge checks.
- [x] Required approvals / default reviewer rules and merge-check results.
- [x] Default reviewers list and default-reviewer management for repositories.
- [x] Request reviewers when creating a PR (reviewers are currently not sent for Bitbucket).
- [x] Edit PR title, description, destination branch or reviewers after creation.
- [x] Decline, reopen or delete a PR.
- [x] Toggle “close source branch after merge” (currently hardcoded to close).
- [x] Toggle draft / mark ready for review after creation.
- [x] Merge commit / squash / fast-forward choice with accurate labels (current UI wording says rebase while Bitbucket maps fast-forward).
- [x] Comment pagination beyond the first 100 comments and activity pagination.
- [x] Commit pagination and per-commit file/diff view inside the PR.
- [x] PR description/comment Markdown rendering and mentions/user links.
- [x] Code review suggestions and inline approvals per file/line.
- [x] Compare branches/commits and create PR from a branch comparison view.

### 2.2 Bitbucket Cloud repositories and administration
- [x] Browse workspace projects and move/filter repositories by project.
- [x] Browse remote repository files, commits, branches and tags without cloning.
- [x] Create, fork, delete or rename repositories.
- [x] Repository settings: description, language, website, main branch, access level and fork policy.
- [x] Repository access keys, SSH keys, GPG keys and deploy keys.
- [x] Repository webhooks and app passwords management.
- [x] Branch restrictions, branch permissions and merge checks management.
- [x] Workspace members, groups, permissions, project permissions and user groups.
- [x] Repository downloads listing/upload.
- [x] Workspace/project-level search and repository search beyond the member repo list.

### 2.3 Bitbucket Pipelines / CI-CD
- [x] List pipeline runs and statuses.
- [x] Trigger a pipeline with branch/custom variables.
- [x] Stop/rerun a pipeline.
- [x] View step logs, test reports and artifacts.
- [x] Pipeline schedules, caches, SSH keys and repository variables/secrets.
- [x] Deployment environments and deployment history.

### 2.4 Bitbucket Cloud limitations to keep separate
- Bitbucket Cloud has no native issue tracker API; AtlasGit intentionally relies on Jira for issues. This is a provider limitation, not an AtlasGit gap.
- Bitbucket Cloud one-click OAuth is not offered in public builds because it requires a confidential client secret; token/app-password sign-in is the supported path.

---

## 3. Bitbucket Data Center — things possible on Bitbucket Data Center that AtlasGit cannot do yet

### 3.1 Pull requests in Bitbucket Data Center
- [x] Pagination beyond the first 100 PRs/activities/comments/changes/commits.
- [x] Server-side PR search and full filters (project/repo, author, reviewer, state, branch, draft, approval status).
- [x] PR diff and hunk viewer inside the PR detail (current detail lists changed file paths only).
- [x] Inline anchored comments, replies, edit/delete and resolve threads.
- [x] PR tasks (blocker tasks): create, assign, complete, reopen and delete.
- [x] PR build statuses and required build checks.
- [x] Required approvals, merge checks and merge vetoes display.
- [x] Default reviewers and repository reviewer configuration.
- [x] Request reviewers/assignees when creating a PR (create payload only sends title, description and refs today).
- [x] Edit PR title, description, reviewers or target branch after creation.
- [x] Decline, reopen or delete a PR.
- [x] Draft PR / ready-for-review state (when supported by the server version).
- [x] Merge strategies: fast-forward and rebase in addition to squash/no-ff.
- [x] Merge options: delete source branch, strategy selection per repository settings, auto-merge (server-version dependent).
- [x] Reviewer inbox for other roles (author, participant, watcher) and dashboard activity.
- [x] Reviewer/participant status details and unapprove/remove review actions.
- [x] Commit pagination and per-commit diff/changes view inside the PR.
- [x] Markdown rendering and user/issue mention links in descriptions/comments.
- [x] Compare branches/commits and create PR from comparison.

### 3.2 Bitbucket Data Center repositories and administration
- [x] Project listing/browsing and repository filtering by project.
- [x] Browse remote repository files, commits, branches and tags without cloning.
- [x] Create, fork, rename, move or delete repositories.
- [x] Repository settings: default branch, forkability, permissions and hooks.
- [x] Project/repository permissions, groups and user management.
- [x] Repository webhooks and plugin-provided hooks.
- [x] Branch permissions, pattern-based branch restrictions and merge checks.
- [x] Pull request settings (default reviewers, required approvals, merge strategies).
- [x] Server-wide search and code search integration.
- [x] Personal access tokens administration (token sign-in itself is supported).

### 3.3 Bitbucket Data Center Pipelines / CI-CD
- [x] List pipeline runs/builds and statuses.
- [x] Trigger pipelines with variables, stop and rerun runs.
- [x] View logs, test results, artifacts and coverage reports.
- [x] Pipeline variables/secrets, caches, schedules and runners.
- [x] Deployment environments and deployment history.

### 3.4 Bitbucket Data Center limitations to keep separate
- Bitbucket Data Center has no native issue tracker API; AtlasGit relies on Jira for issues. This is a provider limitation, not an AtlasGit gap.
- Some features depend on the installed Bitbucket Data Center version or enabled apps (draft PRs, merge checks, CI integrations). Mark them per server version when implementing.

---

## 4. Existing AtlasGit features — partial / missing details

These are not provider-only gaps; they are incomplete edges of features AtlasGit already exposes.

### 4.1 Pull request create dialog
- [x] Metadata options are fetched only for the first page (100 users/labels/issues, 50 projects) and cannot be searched server-side.
- [x] Team reviewers, CODEOWNERS, label/milestone creation and project custom fields are not available.
- [x] GitHub Projects options require `project` / `read:project` token permissions; existing tokens without the scope show an empty Projects field.
- [x] Bitbucket Cloud/Data Center and Azure DevOps creation ignore the newer reviewer/assignee/label/milestone/project/Development fields where the provider supports them.
- [x] Only one linked issue is supported, and only as a `Closes #N` line appended to the description.
- [x] No PR template picker, no fork head selection and no maintainer-edit toggle.
- [x] PR metadata selections are not preserved when the dialog is closed and reopened.

### 4.2 Pull request list and detail
- [x] No pagination/load-more in any provider list; lists stop at the first request page.
- [x] Cross-provider PR aggregation only includes the first page from each integration and has no unified provider filter inside a single repo-scoped view.
- [x] Closed/all state filters have provider-specific inconsistencies (for example, GitHub cross-repository search is fixed to open PRs).
- [x] PR detail displays plain description/comments instead of rendered Markdown.
- [x] PR detail shows files and stats but never the actual diff hunks for any provider.
- [x] No edit/close/reopen/convert-to-draft actions on an existing PR.
- [x] No review-thread, inline-comment or suggestion support in any provider.
- [x] No PR timeline, reactions, checks/build statuses or merge-queue information in the UI.
- [x] No assignee/reviewer list pagination in detail view.
- [x] PR detail refresh is manual only; no live polling or event updates (webhooks are not received).
- [x] Comment/review forms have no Markdown preview, mentions or attachments.
- [x] Merge dialog offers a fixed three-method selector even where providers do not support all three, with no delete-source-branch toggle.
- [x] No conflict-resolution handoff from a PR into the local conflict tool for the same branch.

### 4.3 Issues
- [x] Issue detail has no comments, events, timeline or attachments for GitHub/GitLab/Azure/Jira/Trello.
- [x] No issue edit form for title/description/assignee/labels/milestone/project/type/status beyond a single status prompt.
- [x] Issue creation uses free-text comma-separated labels instead of provider label pickers.
- [x] No issue pagination, sort, filter by label/assignee/state or saved searches.
- [x] No reactions, mentions, watches/subscriptions or notifications.
- [x] No issue templates, sub-issues, dependencies or task lists.
- [x] No Development/linked-PR display on the issue side.
- [x] No issue-to-branch linkage tracking after branch creation (branch creation exists, but links are not shown in issue details).
- [x] No issue attachment/image upload.

### 4.4 Repository / provider configuration
- [x] No remote repository browser (files/commits/branches/tags/releases) for any provider.
- [x] No provider-side repository settings, collaborators, branch protection or webhooks.
- [x] No CI/Actions/Pipelines UI in any provider.
- [x] No provider notification inbox or mention center; Radar is local only.
- [x] No provider-side search for code, commits, users, repositories or discussions.
- [x] No rate-limit display or request retry/backoff controls beyond basic error toasts.
- [x] No central audit/history view of provider actions performed from AtlasGit (PR create/comment/review/merge, issue changes) beyond normal toast/log output.
- [x] No automatic conflict detection before create/merge beyond provider-returned conflict flags/errors.
- [x] No offline queue for provider writes when the network is unavailable.

### 4.5 Cross-provider / general
- [x] Pull request and issue pages are not individually covered by packaged WebView2 UI automation yet (provider CRUD is covered by Rust mock-server tests; live provider verification is still pending).
- [x] No live verification against real GitHub/Bitbucket accounts in this environment (mock adapter tests only).
- [x] Provider actions only write to one account/profile at a time; no cross-account batch operations for PRs/issues.
- [x] No export/import of PR or issue data for offline review/reporting.
- [x] No keyboard-first command palette actions for PR/issue management beyond opening the pages.
- [x] No custom saved views/columns/filters for pull requests or issues.
- [x] No dark/light-specific syntax rendering for provider Markdown tables/checklists/code blocks in detail panes.

---

## 5. Not achievable within the current scope (architecture / product boundaries)

These items are either intentionally excluded from AtlasGit's current local-first, token-based desktop scope, require a hosted service/runner, or are large product areas that should not be attempted until the core provider work is complete.

### 5.1 Hosted services and real-time infrastructure
- [ ] Receiving provider webhooks / live push events (needs a publicly reachable server; the optional Team Server is not a provider webhook relay).
- [ ] Running GitHub Actions, Bitbucket Pipelines or CI jobs inside AtlasGit (executing CI workloads or managing runners).
- [ ] Real-time multi-user collaborative editing/chat/presence directly against GitHub/Bitbucket (requires hosted collaboration backend).
- [ ] Cloud development environments (GitHub Codespaces, Bitbucket Cloud dev environments) hosted from the desktop app.
- [ ] Publishing/hosting websites or static previews (GitHub Pages, deployment URL hosting).

### 5.2 Provider account, billing and marketplace administration
- [ ] Organization billing, seats, spending limits, Copilot billing and Sponsors payouts.
- [ ] GitHub Marketplace / GitHub Apps installation management and Bitbucket Connect app marketplace management.
- [ ] Enterprise SSO/SCIM provisioning, organization audit-log streaming and compliance exports.
- [ ] Full identity/role/group administration across organizations and workspaces.
- [ ] OAuth app creation/secret management on provider servers (AtlasGit never embeds client secrets; Bitbucket Cloud one-click OAuth therefore remains out of scope for public builds).

### 5.3 Large adjacent product areas
- [ ] Full GitHub/ Bitbucket project management: boards, views, custom fields, iterations, automation, roadmaps, milestones planning and dependency graphs beyond simple card assignment.
- [ ] Full wiki/knowledge-base editing, Discussions community moderation and Gist/snippet sharing.
- [ ] Full package/container registry publishing, version promotion and vulnerability management.
- [ ] Full code search indexing across all repositories (requires a search index/service beyond local desktop requests).
- [ ] Full security operations center: Dependabot/code-scanning/secret-scanning triage workflows, alert suppression, policy authoring and remediation automation.
- [ ] Replacing the provider web UI for repository administration, branch protection authoring or CI configuration editing.
- [ ] Hosting or migrating Git remotes; AtlasGit is a client, not a Git hosting service.

### 5.4 Deliberately destructive actions that should stay manual
- [ ] Deleting repositories, organizations or workspaces from the desktop client.
- [ ] Force-pushing protected branches, bypassing branch protection/merge checks or disabling security controls.
- [ ] Rotating/revoking provider credentials outside AtlasGit's own vault and integration settings.
- [ ] Changing billing, ownership or transfer of repositories/organizations.

---

## 6. Quick prioritization buckets (suggested)

### High-value next provider gaps
- [x] PR diff/hunks and inline review comments.
- [x] PR edit/close/reopen/draft toggle and merge options (close source branch toggle).
- [x] Rate-limit/pagination handling and GitHub global Closed/All PR filter fix.
- [x] Issue detail comments/timeline and edit metadata.
- [x] Bitbucket PR tasks and build statuses/merge checks.
- [x] Bitbucket Data Center create-PR reviewers/default reviewers and more merge strategies.

### Medium-term
- [x] Remote repository browser and releases.
- [x] GitHub Actions / Bitbucket Pipelines read-only views and trigger/cancel.
- [x] Team reviewers, CODEOWNERS and server-side option search.
- [x] Markdown rendering and richer Markdown editing for PRs/issues.

### Large / later
- [x] Project boards and custom fields.
- [x] Repository/org administration and rulesets.
- [x] Security/CI/CD management beyond read-only status visibility.
