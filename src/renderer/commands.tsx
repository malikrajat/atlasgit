import type { ReactNode } from 'react';
import {
  Activity, Archive, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpToLine, Boxes, Check, CircleDot, Cloud, Command, Download, ExternalLink, FileCode2, FileDiff, FilePlus2,
  FolderGit2, FolderOpen, FolderSearch, GitBranch, GitCommitHorizontal, GitCompare, GitCompareArrows, GitFork, GitMerge, GitPullRequest, Heart, History, Info, Layers, ListTree, Logs, Plus, RefreshCw,
  Radar, Rocket, RotateCcw, Search, Settings, Settings2, SlidersHorizontal, Sparkles, SquareTerminal, Tag, Terminal, Trash2, Users, X, Zap,
} from 'lucide-react';
import { useApp } from './store';
import { t } from './i18n';
import { DEFAULT_SHORTCUTS } from '../shared/defaults';
import { repoWebLinkFromRemotes } from '../shared/repoUrl';
import { openRepoWebLink } from './utils/repoBrowser';
import { openSponsorLink } from './utils/sponsor';
import {
  activeRepo,
  addRemoteAction,
  applyPatchAction,
  autoResolveConflictsAction,
  blameFileAction,
  bisectFlow,
  cherryAction,
  cherryPickPickerAction,
  changelogAction,
  compareRefsAction,
  composeCommitsAction,
  continueOperationAction,
  createBranchAction,
  createReleaseAction,
  createPatchAction,
  createTagAction,
  createWorktreeAction,
  dropCommitAction,
  explainAction,
  fetchActiveRepo,
  generateGitignoreAction,
  gitConfigAction,
  gitStatusAction,
  openDiffAction,
  openCopilotTab,
  openInteractiveRebase,
  openPullRequestsForRepo,
  openRebaseWizard,
  openTerminalTab,
  preCommitReviewAction,
  prePushReviewAction,
  repoBriefAction,
  standupSummaryAction,
  pullActiveRepo,
  pushActiveRepo,
  redoActive,
  reflogAction,
  refreshActiveRepo,
  resetToAction,
  restorePathsAction,
  revertCommitPickerAction,
  runMaintenanceAction,
  shortlogAction,
  showCommitAction,
  showRepoInfoAction,
  skipOperationAction,
  abortOperationAction,
  stashApplyAction,
  stashPushAction,
  stashWithAiMessageAction,
  suggestBranchNameAction,
  switchBranchAction,
  undoActive,
} from './actions';

export interface CommandDef {
  id: string;
  title: string;
  category: string;
  keywords?: string;
  icon: ReactNode;
  requiresRepo?: boolean;
  run: () => void | Promise<void>;
}

function focusComposer(): void {
  const el = document.querySelector('.composer-summary') as HTMLInputElement | null;
  if (el) { el.focus(); return; }
  useApp.getState().toast('info', 'Open a repository first', 'The commit planner lives in the right panel of a repository tab.');
}

function selectedCommitSha(): string | undefined {
  const s = useApp.getState();
  const selection = s.selections[s.activeTabId];
  return selection?.kind === 'commit' ? selection.sha : undefined;
}

export const COMMANDS: CommandDef[] = [
  // Application
  { id: 'app.openRepo', title: t('Open Repo…'), category: 'Repository', icon: <FolderOpen size={15} />, run: () => useApp.getState().openRepoDialog() },
  { id: 'app.cloneRepo', title: t('Clone Repo…'), category: 'Repository', icon: <Download size={15} />, run: () => useApp.getState().openCustomModal('clone') },
  { id: 'app.initRepo', title: t('Init Repo…'), category: 'Repository', icon: <Plus size={15} />, run: () => useApp.getState().openCustomModal('init') },
  { id: 'app.importFolder', title: 'Import Repositories from Folder…', category: 'Repository', keywords: 'bulk master folder scan import repos projects', icon: <FolderSearch size={15} />, run: () => useApp.getState().openCustomModal('folder-import') },
  { id: 'app.newTab', title: t('New Tab'), category: 'Application', icon: <Plus size={15} />, run: () => useApp.getState().newTab('start') },
  { id: 'app.closeTab', title: t('Close Tab'), category: 'Application', icon: <Command size={15} />, run: () => useApp.getState().closeTab(useApp.getState().activeTabId) },
  { id: 'app.closeRepoTabs', title: 'Close All Repository Tabs', category: 'Application', keywords: 'tabs tidy clean close repos', icon: <X size={15} />, run: () => useApp.getState().closeRepoTabs() },
  { id: 'app.sponsor', title: 'Sponsor AtlasGit on GitHub…', category: 'Application', keywords: 'donate support sponsor heart', icon: <Heart size={15} />, run: () => openSponsorLink((message) => useApp.getState().toast('error', 'Could not open GitHub Sponsors', message)) },
  { id: 'app.reopenTab', title: t('Reopen Closed Tab'), category: 'Application', icon: <Command size={15} />, run: () => useApp.getState().reopenClosedTab() },
  { id: 'app.preferences', title: `${t('Preferences')}…`, category: 'Application', icon: <Settings size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'General') },
  { id: 'app.toggleLeftPanel', title: 'Toggle Left Panel', category: 'View', icon: <ListTree size={15} />, run: () => { const s = useApp.getState(); s.updateLayout({ leftCollapsed: !s.leftCollapsed }); } },
  { id: 'view.toggleRightPanel', title: 'Toggle Right Panel (Commit / Changes Panel)', category: 'View', icon: <FileDiff size={15} />, run: () => { const s = useApp.getState(); s.updateLayout({ rightCollapsed: !s.rightCollapsed }); } },
  { id: 'view.terminal', title: 'Toggle Terminal Panel', category: 'View', icon: <SquareTerminal size={15} />, run: () => { const s = useApp.getState(); s.setTerminal(!s.terminalOpen); } },
  { id: 'app.refresh', title: 'Refresh Active Repository', category: 'Repository', keywords: 'reload f5 status graph', icon: <Activity size={15} />, requiresRepo: true, run: () => refreshActiveRepo() },
  { id: 'app.findCommit', title: 'Search Commits in Graph', category: 'View', keywords: 'find commit ctrl f', icon: <Search size={15} />, requiresRepo: true, run: () => { window.dispatchEvent(new CustomEvent('atlas:focus-commit-search')); } },
  { id: 'app.zoomIn', title: 'Increase Zoom', category: 'View', icon: <Search size={15} />, run: () => useApp.getState().setZoom(useApp.getState().zoom + 10) },
  { id: 'app.zoomOut', title: 'Decrease Zoom', category: 'View', icon: <Search size={15} />, run: () => useApp.getState().setZoom(useApp.getState().zoom - 10) },
  { id: 'app.zoomReset', title: 'Reset Zoom to 100%', category: 'View', icon: <Search size={15} />, run: () => useApp.getState().setZoom(100) },

  // Navigation
  { id: 'nav.back', title: 'Go Back', category: 'Navigate', keywords: 'back previous history return', icon: <ArrowLeft size={15} />, run: () => useApp.getState().goBack() },
  { id: 'nav.forward', title: 'Go Forward', category: 'Navigate', keywords: 'forward next history', icon: <ArrowRight size={15} />, run: () => useApp.getState().goForward() },
  { id: 'view.radar', title: 'Open Radar', category: 'Navigate', icon: <Radar size={15} />, run: () => useApp.getState().newTab('radar') },
  { id: 'view.repoManagement', title: 'Open Repository Management', category: 'Navigate', keywords: 'repo groups repos repositories', icon: <FolderGit2 size={15} />, run: () => useApp.getState().newTab('repo-management') },
  { id: 'view.repoGroups', title: 'Open Repo Groups', category: 'Navigate', keywords: 'repo groups manage repositories', icon: <Layers size={15} />, run: () => useApp.getState().newTab('repo-groups') },
  { id: 'view.remoteRepositories', title: 'Open GitHub Remote Repositories', category: 'Navigate', keywords: 'github remote repos browse code releases pages insights collaborators rulesets webhooks search without clone', icon: <Cloud size={15} />, run: () => useApp.getState().newTab('remote-repo') },
  { id: 'view.githubHub', title: 'Open GitHub Hub', category: 'Navigate', keywords: 'github notifications inbox mentions organizations teams roles audit sso scim gists sponsors copilot marketplace apps', icon: <Users size={15} />, run: () => useApp.getState().newTab('github-hub') },
  { id: 'nav.pullRequestsRepo', title: 'Open Pull Requests for This Repository', category: 'Navigate', keywords: 'pr review merge current repo', icon: <GitPullRequest size={15} />, requiresRepo: true, run: () => openPullRequestsForRepo() },
  { id: 'nav.pullRequests', title: 'Open All Pull Requests', category: 'Navigate', keywords: 'pr review merge open all repositories integrations', icon: <GitPullRequest size={15} />, run: () => useApp.getState().newTab('pull-requests', { title: 'All Pull Requests', data: { scoped: false } }) },
  { id: 'nav.issues', title: 'Open Issues', category: 'Navigate', icon: <CircleDot size={15} />, run: () => useApp.getState().newTab('issues') },
  { id: 'nav.team', title: 'Open Team & Organization', category: 'Navigate', keywords: 'server sso audit analytics policies', icon: <Users size={15} />, run: () => useApp.getState().newTab('team') },
  { id: 'nav.agents', title: 'Show Agent Tideboard in Left Panel', category: 'Navigate', icon: <Boxes size={15} />, requiresRepo: true, run: () => { const s = useApp.getState(); s.setLeftMode('agents'); s.updateLayout({ leftCollapsed: false }); } },
  { id: 'nav.listPanel', title: 'Show References in Left Panel', category: 'Navigate', icon: <ListTree size={15} />, requiresRepo: true, run: () => { const s = useApp.getState(); s.setLeftMode('list'); s.updateLayout({ leftCollapsed: false }); } },

  // Git operations
  { id: 'git.fetch', title: 'Fetch all remotes', category: 'Git', keywords: 'download remote', icon: <Download size={15} />, requiresRepo: true, run: () => fetchActiveRepo() },
  { id: 'git.pull', title: 'Pull (Default Mode)', category: 'Git', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: () => pullActiveRepo('ff') },
  { id: 'git.pullRebase', title: 'Pull with Rebase', category: 'Git', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: () => pullActiveRepo('rebase') },
  { id: 'git.pullFfOnly', title: 'Pull (Fast-forward Only)', category: 'Git', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: () => pullActiveRepo('ff-only') },
  { id: 'git.push', title: 'Push Current Branch', category: 'Git', icon: <ArrowUpToLine size={15} />, requiresRepo: true, run: async () => { await pushActiveRepo(); } },
  { id: 'git.forcePushLease', title: 'Force Push with Lease', category: 'Git', icon: <ArrowUpToLine size={15} />, requiresRepo: true, run: async () => { await pushActiveRepo({ force: 'lease' }); } },
  { id: 'git.branch', title: 'Create Branch…', category: 'Git', icon: <GitBranch size={15} />, requiresRepo: true, run: () => { const a = activeRepo(); if (a) void createBranchAction(a.snap.head.sha); } },
  { id: 'git.stash', title: 'Stash Changes…', category: 'Git', icon: <Archive size={15} />, requiresRepo: true, run: () => stashPushAction() },
  { id: 'git.stashAi', title: 'Stash Changes with AI Message…', category: 'Git', keywords: 'stash ai draft message wip', icon: <Sparkles size={15} />, requiresRepo: true, run: () => stashWithAiMessageAction() },
  { id: 'git.pop', title: 'Restore Latest Stash', category: 'Git', icon: <Archive size={15} />, requiresRepo: true, run: () => stashApplyAction(0, true) },
  { id: 'git.undo', title: 'Undo Last Git Operation', category: 'Git', icon: <Command size={15} />, requiresRepo: true, run: () => undoActive() },
  { id: 'git.redo', title: 'Redo Git Operation', category: 'Git', icon: <Command size={15} />, requiresRepo: true, run: () => redoActive() },
  { id: 'git.focusComposer', title: 'Focus Commit Message Field', category: 'Git', icon: <GitCommitHorizontal size={15} />, requiresRepo: true, run: () => focusComposer() },
  { id: 'git.createTag', title: 'Create Tag…', category: 'Git', icon: <Tag size={15} />, requiresRepo: true, run: () => { const a = activeRepo(); if (a) void createTagAction(a.snap.head.sha); } },
  { id: 'git.status', title: 'Git Status (git status)', category: 'Git', keywords: 'status working tree branch ahead behind clean', icon: <Activity size={15} />, requiresRepo: true, run: () => gitStatusAction() },
  { id: 'git.diffWorking', title: 'View Working Tree Diff (git diff)', category: 'Git', keywords: 'diff working unstaged changes', icon: <FileDiff size={15} />, requiresRepo: true, run: () => openDiffAction('worktree') },
  { id: 'git.diffStaged', title: 'View Staged Diff (git diff --cached)', category: 'Git', keywords: 'diff staged index cached changes', icon: <FileDiff size={15} />, requiresRepo: true, run: () => openDiffAction('staged') },
  { id: 'git.compareRefs', title: 'Compare Refs / Branches (git diff)…', category: 'Git', keywords: 'diff compare branch tag range', icon: <GitCompareArrows size={15} />, requiresRepo: true, run: () => compareRefsAction() },
  { id: 'git.switch', title: 'Switch Branch (git switch)…', category: 'Git', keywords: 'switch checkout branch change move', icon: <GitBranch size={15} />, requiresRepo: true, run: () => switchBranchAction() },
  { id: 'git.restore', title: 'Restore Files (git restore)…', category: 'Git', keywords: 'restore discard revert file unstage overwrite from commit', icon: <RotateCcw size={15} />, requiresRepo: true, run: () => restorePathsAction() },
  { id: 'git.reset', title: 'Reset Current Branch (git reset)…', category: 'Git', keywords: 'reset soft mixed hard move branch undo commit', icon: <GitCommitHorizontal size={15} />, requiresRepo: true, run: () => resetToAction() },
  { id: 'git.revert', title: 'Revert a Commit (git revert)…', category: 'Git', keywords: 'revert inverse undo commit new commit', icon: <RotateCcw size={15} />, requiresRepo: true, run: () => revertCommitPickerAction() },
  { id: 'git.cherryPick', title: 'Cherry-pick Commits (git cherry-pick)…', category: 'Git', keywords: 'cherry pick copy apply commits another branch', icon: <GitCommitHorizontal size={15} />, requiresRepo: true, run: () => cherryPickPickerAction() },
  { id: 'git.cherry', title: 'Git Cherry — Find Unapplied Commits…', category: 'Advanced Git', keywords: 'cherry patch identity compare equivalent commits', icon: <GitCompare size={15} />, requiresRepo: true, run: () => cherryAction() },
  { id: 'git.createRelease', title: 'Create Release (Tag + Notes)…', category: 'Git', keywords: 'release tag notes publish github gitlab changelog', icon: <Rocket size={15} />, requiresRepo: true, run: () => createReleaseAction(selectedCommitSha()) },
  { id: 'git.show', title: 'Show Commit (git show)…', category: 'Git', keywords: 'show inspect patch metadata commit details', icon: <Info size={15} />, requiresRepo: true, run: () => showCommitAction() },
  { id: 'git.shortlog', title: 'Shortlog — Contributors by Commit Count…', category: 'Git', keywords: 'shortlog contributors authors commits summary', icon: <Users size={15} />, requiresRepo: true, run: () => shortlogAction() },
  { id: 'git.blame', title: 'Blame File (git blame)…', category: 'Git', keywords: 'blame annotate lines author file', icon: <Search size={15} />, requiresRepo: true, run: () => blameFileAction() },
  { id: 'git.reflog', title: 'Reflog — Recent HEAD Movements…', category: 'Advanced Git', keywords: 'reflog reset recover lost commits head history', icon: <History size={15} />, requiresRepo: true, run: () => reflogAction() },
  { id: 'git.config', title: 'Git Config (Local / Global)…', category: 'Git', keywords: 'config settings user name email core editor local global', icon: <Settings2 size={15} />, requiresRepo: true, run: () => gitConfigAction('config') },
  { id: 'git.aliases', title: 'Git Aliases…', category: 'Git', keywords: 'alias shortcut command config', icon: <SquareTerminal size={15} />, requiresRepo: true, run: () => gitConfigAction('aliases') },
  { id: 'git.createWorktree', title: 'Create Worktree…', category: 'Git', icon: <Layers size={15} />, requiresRepo: true, run: () => createWorktreeAction() },
  { id: 'git.interactiveRebase', title: 'Review & Revise Recent Commits (Interactive Rebase)…', category: 'Advanced Git', keywords: 'rebase reword squash reorder history edit', icon: <SlidersHorizontal size={15} />, requiresRepo: true, run: () => openInteractiveRebase('HEAD~1') },
  { id: 'git.rebaseWizard', title: 'Revise Current Branch on Top of Another Branch (Rebase)…', category: 'Advanced Git', keywords: 'rebase onto put on top move commits', icon: <GitMerge size={15} />, requiresRepo: true, run: () => openRebaseWizard() },
  { id: 'git.autoResolveConflicts', title: 'Auto-Resolve Obvious Merge Conflicts…', category: 'Advanced Git', keywords: 'conflict merge resolve merge tool', icon: <Layers size={15} />, requiresRepo: true, run: () => autoResolveConflictsAction('safe') },
  { id: 'git.continueOperation', title: 'Continue In-Progress Operation (Merge / Rebase / Revert)', category: 'Advanced Git', keywords: 'continue rebase merge cherry-pick revert', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: async () => { const a = activeRepo(); if (!a) return; if (!a.snap.operation.kind) { useApp.getState().toast('info', 'Nothing to continue', 'There is no merge, rebase, cherry-pick or revert in progress.'); return; } await continueOperationAction(a.repoPath, a.snap.operation.kind); } },
  { id: 'git.skipOperation', title: 'Skip Current Operation Step', category: 'Advanced Git', keywords: 'skip rebase cherry-pick revert', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: async () => { const a = activeRepo(); if (!a) return; await skipOperationAction(a.repoPath, a.snap.operation.kind); } },
  { id: 'git.abortOperation', title: 'Abort In-Progress Operation…', category: 'Advanced Git', keywords: 'abort merge rebase cherry-pick revert cancel', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: async () => { const a = activeRepo(); if (!a) return; if (!a.snap.operation.kind) { useApp.getState().toast('info', 'Nothing to abort', 'There is no operation in progress.'); return; } await abortOperationAction(a.repoPath, a.snap.operation.kind); } },
  { id: 'git.dropSelectedCommit', title: 'Drop Selected Commit…', category: 'Advanced Git', keywords: 'remove delete commit drop', icon: <ArrowDownToLine size={15} />, requiresRepo: true, run: async () => { const st = useApp.getState(); const sel = st.selections[st.activeTabId]; const a = activeRepo(); if (!a) return; if (sel?.kind !== 'commit') { st.toast('info', 'Select a commit first', 'Click a commit in the graph, then run Drop Selected Commit.'); return; } await dropCommitAction(sel.sha); } },
  { id: 'git.gitflow', title: 'Gitflow Workflows…', category: 'Advanced Git', icon: <GitFork size={15} />, requiresRepo: true, run: () => useApp.getState().openCustomModal('gitflow') },
  { id: 'git.bisect', title: 'Git Bisect…', category: 'Advanced Git', icon: <Search size={15} />, requiresRepo: true, run: () => bisectFlow() },
  { id: 'git.addRemote', title: 'Add Remote…', category: 'Git', icon: <Cloud size={15} />, requiresRepo: true, run: () => addRemoteAction() },
  { id: 'git.addSubmodule', title: 'Add Submodule…', category: 'Advanced Git', icon: <Layers size={15} />, requiresRepo: true, run: () => useApp.getState().openCustomModal('submodule-add') },
  { id: 'git.applyPatch', title: 'Apply Patch from File…', category: 'Advanced Git', icon: <FileCode2 size={15} />, requiresRepo: true, run: () => applyPatchAction() },
  { id: 'git.createPatch', title: 'Create Patch from HEAD Commit…', category: 'Advanced Git', icon: <FileDiff size={15} />, requiresRepo: true, run: () => { const a = activeRepo(); if (a?.snap.head.sha) void createPatchAction(a.snap.head.sha); } },
  { id: 'git.repoInfo', title: 'Repository Info (Path, Git Version, Config, Remotes)…', category: 'Repository', keywords: 'info metadata git dir object format', icon: <Info size={15} />, requiresRepo: true, run: () => showRepoInfoAction() },
  { id: 'git.gc', title: 'Run Git Maintenance (git gc)…', category: 'Repository', keywords: 'maintenance optimize pack gc cleanup', icon: <RefreshCw size={15} />, requiresRepo: true, run: () => runMaintenanceAction('gc') },
  { id: 'git.fsck', title: 'Check Repository Integrity (git fsck)…', category: 'Repository', keywords: 'fsck verify corrupt objects', icon: <RefreshCw size={15} />, requiresRepo: true, run: () => runMaintenanceAction('fsck') },
  { id: 'git.newAgent', title: 'New Agent Run…', category: 'Agents', icon: <SquareTerminal size={15} />, requiresRepo: true, run: () => useApp.getState().openCustomModal('new-agent') },
  { id: 'git.newTerminal', title: 'New Terminal in Current Repository', category: 'Agents', keywords: 'shell powershell bash cmd terminal', icon: <SquareTerminal size={15} />, requiresRepo: true, run: () => openTerminalTab() },
  { id: 'ai.copilot', title: 'Open Atlas AI (Lifecycle Assistant)', category: 'AI', keywords: 'copilot assistant panel open lifecycle', icon: <Sparkles size={15} />, requiresRepo: true, run: () => openCopilotTab('guide') },
  { id: 'ai.ask', title: 'Atlas AI: Ask a Question…', category: 'AI', keywords: 'ask chat question assistant repository', icon: <Sparkles size={15} />, requiresRepo: true, run: () => openCopilotTab('ask') },
  { id: 'ai.do', title: 'Atlas AI: Do a Git Task in Plain English…', category: 'AI', keywords: 'do it plan command natural language task agent', icon: <Sparkles size={15} />, requiresRepo: true, run: () => openCopilotTab('do') },
  { id: 'ai.brief', title: 'AI: Project Brief (What Needs Attention?)', category: 'AI', keywords: 'brief status next steps overview where am i copilot', icon: <Sparkles size={15} />, requiresRepo: true, run: () => repoBriefAction() },
  { id: 'ai.standup', title: 'AI: Standup Summary…', category: 'AI', keywords: 'standup status update daily summary report', icon: <Sparkles size={15} />, requiresRepo: true, run: () => standupSummaryAction() },
  { id: 'ai.explainWorking', title: 'AI: Summarize Uncommitted Changes', category: 'AI', keywords: 'explain uncommitted diff working wip', icon: <Sparkles size={15} />, requiresRepo: true, run: () => explainAction('explain-working', {}, 'Summarize uncommitted changes') },
  { id: 'ai.prePush', title: 'AI: Review Changes Before Push', category: 'AI', keywords: 'pre-push review branch diff push copilot', icon: <Sparkles size={15} />, requiresRepo: true, run: () => prePushReviewAction() },
  { id: 'ai.changelog', title: 'AI: Generate Changelog / Release Notes…', category: 'AI', keywords: 'changelog release notes tag range history', icon: <Sparkles size={15} />, requiresRepo: true, run: () => changelogAction() },
  { id: 'git.composeAi', title: 'Plan Commits with AI…', category: 'AI', icon: <Sparkles size={15} />, requiresRepo: true, run: () => composeCommitsAction() },
  { id: 'git.preCommitReviewAi', title: 'Review Staged Changes with AI (Pre-commit Review)', category: 'AI', keywords: 'review staged pre-commit ai check bugs', icon: <Sparkles size={15} />, requiresRepo: true, run: () => preCommitReviewAction() },
  { id: 'git.suggestBranchNameAi', title: 'Suggest Branch Name with AI…', category: 'AI', keywords: 'branch name ai naming create', icon: <Sparkles size={15} />, requiresRepo: true, run: () => suggestBranchNameAction() },
  { id: 'git.generateGitignoreAi', title: 'Generate .gitignore with AI…', category: 'AI', keywords: 'gitignore ignore ai setup', icon: <Sparkles size={15} />, requiresRepo: true, run: () => generateGitignoreAction() },
  { id: 'app.checkUpdates', title: t('Check for Updates…'), category: 'Application', keywords: 'update upgrade release github version', icon: <Download size={15} />, run: () => useApp.getState().checkForUpdates({ manual: true }) },
  { id: 'app.runGc', title: 'Run Garbage Collection & Cleanup Now', category: 'Application', keywords: 'garbage gc cleanup memory ram disk vacuum logs temp sessions worktrees optimize', icon: <Trash2 size={15} />, run: async () => {
    const s = useApp.getState();
    try {
      const res = await window.atlas.app.runGarbageCollection();
      const mb = (res.totalFreedBytes / (1024 * 1024)).toFixed(2);
      s.toast('success', 'Garbage collection complete', `Freed ${mb} MB · ${res.agents.sessionsRemoved} stale sessions removed · ${res.worktrees.dirsRemoved} worktree folders removed · Git repos checked: ${res.git.reposChecked} (${res.git.reposFailed} failed)`);
    } catch (err) {
      s.toast('error', 'Garbage collection failed', (err as { message?: string }).message ?? String(err));
    }
  } },
  { id: 'git.newPr', title: 'Create Pull Request…', category: 'Integrations', icon: <GitPullRequest size={15} />, run: () => useApp.getState().openCustomModal('pr-create') },
  { id: 'git.newIssue', title: 'Create Issue…', category: 'Integrations', icon: <CircleDot size={15} />, run: () => useApp.getState().openCustomModal('issue-create') },
  { id: 'git.openInBrowser', title: 'Open Repository in Browser (GitHub / GitLab / Remote)', category: 'Repository', keywords: 'github gitlab bitbucket azure browser web remote url page homepage link', icon: <ExternalLink size={15} />, requiresRepo: true, run: () => { const a = activeRepo(); if (!a) return; void openRepoWebLink(repoWebLinkFromRemotes(a.snap.remotes), a.snap.name); } },
  { id: 'git.openExternalEditor', title: 'Open Repository in External Editor', category: 'Repository', icon: <FileCode2 size={15} />, requiresRepo: true, run: async () => { const a = activeRepo(); if (!a) return; try { await window.atlas.git.invoke(a.repoPath, 'openInExternal', { tool: 'editor', path: a.repoPath, file: '.' }); } catch (err) { useApp.getState().toast('error', 'External editor unavailable', (err as { message?: string }).message ?? String(err)); } } },
  { id: 'git.openExternalTerminal', title: 'Open Repository in External Terminal', category: 'Repository', icon: <Terminal size={15} />, requiresRepo: true, run: async () => { const a = activeRepo(); if (!a) return; try { await window.atlas.git.invoke(a.repoPath, 'openInExternal', { tool: 'terminal', path: a.repoPath, file: '.' }); } catch (err) { useApp.getState().toast('error', 'External terminal unavailable', (err as { message?: string }).message ?? String(err)); } } },

  // Pull requests & issues (keyboard-first management)
  { id: 'pr.refresh', title: 'Pull Requests: Refresh list and details', category: 'Pull Requests', keywords: 'reload sync provider', icon: <RefreshCw size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'refresh' } })) },
  { id: 'pr.focusSearch', title: 'Pull Requests: Focus search', category: 'Pull Requests', keywords: 'filter find', icon: <Search size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'focusSearch' } })) },
  { id: 'pr.toggleFilters', title: 'Pull Requests: Toggle advanced filters', category: 'Pull Requests', keywords: 'filter panel', icon: <SlidersHorizontal size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'toggleFilters' } })) },
  { id: 'pr.clearFilters', title: 'Pull Requests: Clear filters and search', category: 'Pull Requests', keywords: 'reset', icon: <X size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'clearFilters' } })) },
  { id: 'pr.refreshSelected', title: 'Pull Requests: Refresh selected details', category: 'Pull Requests', keywords: 'reload current', icon: <RefreshCw size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'refreshSelected' } })) },
  { id: 'pr.approveSelected', title: 'Pull Requests: Approve selected pull request', category: 'Pull Requests', keywords: 'review approve', icon: <Check size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'approveSelected' } })) },
  { id: 'pr.requestChangesSelected', title: 'Pull Requests: Request changes on selected pull request', category: 'Pull Requests', keywords: 'review changes', icon: <GitPullRequest size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'requestChangesSelected' } })) },
  { id: 'pr.mergeSelected', title: 'Pull Requests: Merge selected pull request', category: 'Pull Requests', keywords: 'merge provider', icon: <GitMerge size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'mergeSelected' } })) },
  { id: 'pr.export', title: 'Pull Requests: Export loaded PRs for offline review', category: 'Pull Requests', keywords: 'json report clipboard', icon: <Download size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'exportPrs' } })) },
  { id: 'pr.import', title: 'Pull Requests: Import offline PR export', category: 'Pull Requests', keywords: 'json offline report', icon: <FilePlus2 size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:pr-command', { detail: { command: 'importPrs' } })) },
  { id: 'issue.refresh', title: 'Issues: Refresh list and details', category: 'Issues', keywords: 'reload sync provider', icon: <RefreshCw size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'refresh' } })) },
  { id: 'issue.focusSearch', title: 'Issues: Focus search', category: 'Issues', keywords: 'filter find', icon: <Search size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'focusSearch' } })) },
  { id: 'issue.toggleFilters', title: 'Issues: Toggle advanced filters', category: 'Issues', keywords: 'filter panel', icon: <SlidersHorizontal size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'toggleFilters' } })) },
  { id: 'issue.clearFilters', title: 'Issues: Clear filters and search', category: 'Issues', keywords: 'reset', icon: <X size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'clearFilters' } })) },
  { id: 'issue.refreshSelected', title: 'Issues: Refresh selected issue', category: 'Issues', keywords: 'reload current', icon: <RefreshCw size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'refreshSelected' } })) },
  { id: 'issue.closeSelected', title: 'Issues: Close selected issue as completed', category: 'Issues', keywords: 'resolve done', icon: <Check size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'closeSelected' } })) },
  { id: 'issue.reopenSelected', title: 'Issues: Reopen selected issue', category: 'Issues', keywords: 'open', icon: <CircleDot size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'reopenSelected' } })) },
  { id: 'issue.updateStatusSelected', title: 'Issues: Update selected issue status', category: 'Issues', keywords: 'state transition', icon: <GitMerge size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'updateStatusSelected' } })) },
  { id: 'issue.export', title: 'Issues: Export loaded issues for offline review', category: 'Issues', keywords: 'json report clipboard', icon: <Download size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'exportIssues' } })) },
  { id: 'issue.import', title: 'Issues: Import offline issue export', category: 'Issues', keywords: 'json offline report', icon: <FilePlus2 size={15} />, run: () => window.dispatchEvent(new CustomEvent('atlas:issue-command', { detail: { command: 'importIssues' } })) },

  // Preferences
  { id: 'prefs.general', title: 'Preferences: General', category: 'Preferences', icon: <Settings size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'General') },
  { id: 'prefs.profiles', title: 'Preferences: Profiles', category: 'Preferences', icon: <Users size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Profiles') },
  { id: 'prefs.ssh', title: 'Preferences: SSH & Credentials', category: 'Preferences', icon: <KeyRoundIcon />, run: () => useApp.getState().setPreferencesOpen(true, 'SSH') },
  { id: 'prefs.integrations', title: 'Preferences: Integrations', category: 'Preferences', icon: <Zap size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Integrations') },
  { id: 'prefs.ai', title: 'Preferences: AI Providers, Instructions & Usage', category: 'Preferences', icon: <Sparkles size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'AI') },
  { id: 'prefs.external', title: 'Preferences: Tools & Coding Agents', category: 'Preferences', icon: <SquareTerminal size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Tools & Agents') },
  { id: 'prefs.ui', title: 'Preferences: Appearance, Themes & Graph', category: 'Preferences', icon: <SlidersHorizontal size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Display & Graph') },
  { id: 'prefs.signing', title: 'Preferences: Signing (GPG)', category: 'Preferences', icon: <ShieldIcon />, run: () => useApp.getState().setPreferencesOpen(true, 'Signing') },
  { id: 'prefs.shortcuts', title: 'Preferences: Shortcut reference', category: 'Preferences', icon: <Command size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Shortcuts') },
  { id: 'prefs.team', title: 'Preferences: Team Server', category: 'Preferences', icon: <Users size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Team Server') },
  { id: 'prefs.logs', title: 'Preferences: Logs & Support', category: 'Preferences', icon: <Logs size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'Logs & Support') },
  { id: 'prefs.about', title: 'Preferences: About AtlasGit', category: 'Preferences', icon: <FilePlus2 size={15} />, run: () => useApp.getState().setPreferencesOpen(true, 'About') },
];

function KeyRoundIcon() { return <Cloud size={15} />; }
function ShieldIcon() { return <GitCommitHorizontal size={15} />; }

export function shortcutFor(id: string): string {
  const prefs = useApp.getState().prefs;
  return prefs.shortcuts?.[id] ?? DEFAULT_SHORTCUTS[id] ?? '';
}

export function shortcutLabel(keys: string): string {
  return keys.replace(/Comma/g, ',').replace(/Ctrl\+/g, 'Ctrl+').replace(/Shift\+/g, 'Shift+');
}

export async function runCommand(cmd: CommandDef): Promise<void> {
  const s = useApp.getState();
  if (cmd.requiresRepo && !activeRepo()) {
    s.toast('info', 'Open a repository first', `${cmd.title} needs an active repository tab.`);
    return;
  }
  try {
    await cmd.run();
  } catch (err) {
    s.toast('error', `${cmd.title} failed`, (err as { message?: string }).message ?? String(err));
  }
}
