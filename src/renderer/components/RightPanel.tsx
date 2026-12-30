import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  FileDiff,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  History,
  Info,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Trash2,
  X,
  Undo2,
  MessageSquare,
  SkipForward,
  ListTree,
  Rows3,
  UserRound,
  Upload,
} from 'lucide-react';
import { t } from '../i18n';
import { errText, useApp, shortSha } from '../store';
import type { ChangedFileStat, CommitDetails, FileChange, RepoSnapshot, TabSelection } from '../../shared/types';
import { formatDate, statusColor, statusLetter, parseCoAuthors } from '../utils/format';
import { unpushedState, type UnpushedState } from '../utils/sync';
import {
  abortOperationAction,
  autoResolveConflictsAction,
  composeCommitsAction,
  confirmAiSend,
  continueOperationAction,
  createPatchAction,
  ensureAiReady,
  explainAction,
  explainFileAction,
  generateCommitMessageAction,
  preCommitReviewAction,
  pushActiveRepo,
  restorePathsAction,
  skipOperationAction,
} from '../actions';
import { Avatar, Check, Field, Spinner } from './ui';
import type { ContextItem } from './ContextMenu';

interface TreeDir<T> { name: string; path: string; dirs: Map<string, TreeDir<T>>; files: T[] }
function buildFileTree<T extends { path: string }>(files: T[]): TreeDir<T> {
  const root: TreeDir<T> = { name: '', path: '', dirs: new Map(), files: [] };
  for (const f of files) {
    const parts = f.path.split('/');
    let node = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const name = parts[i];
      const dirPath = node.path ? `${node.path}/${name}` : name;
      let child = node.dirs.get(name);
      if (!child) { child = { name, path: dirPath, dirs: new Map(), files: [] }; node.dirs.set(name, child); }
      node = child;
    }
    node.files.push(f);
  }
  return root;
}
function countTreeFiles<T>(node: TreeDir<T>): number {
  let n = node.files.length;
  for (const d of node.dirs.values()) n += countTreeFiles(d);
  return n;
}

function signatureLabel(sig?: string): { text: string; cls: string } | null {
  if (!sig || sig === 'N') return null;
  const map: Record<string, [string, string]> = {
    G: ['Good signature', 'success-text'], B: ['BAD signature', 'danger-text'], U: ['Good signature, unknown validity', 'warning-text'],
    X: ['Good signature, expired key', 'warning-text'], Y: ['Good signature, expired signature', 'warning-text'], R: ['Good signature, revoked key', 'danger-text'],
    E: ['Signature key missing', 'danger-text'],
  };
  const hit = map[sig];
  return hit ? { text: hit[0], cls: hit[1] } : { text: `Signature status ${sig}`, cls: 'warning-text' };
}

function unpushedDetail(snap: RepoSnapshot, state: UnpushedState): string {
  if (state.ahead > 0) return `${state.ahead} commit${state.ahead === 1 ? '' : 's'} ahead of ${snap.head.upstream ?? 'upstream'}.`;
  if (state.gone) return `Upstream branch for ${snap.head.branch ?? 'this branch'} is gone — push to recreate it.`;
  return `Branch ${snap.head.branch ?? 'this branch'} has not been pushed to ${snap.remotes[0]?.name ?? 'remote'} yet.`;
}

export function RightPanel({ repoPath, snap, tabId }: { repoPath: string; snap: RepoSnapshot; tabId: string }) {
  const s = useApp();
  const selection: TabSelection = s.selections[tabId] ?? { kind: 'wip' };
  const view = s.views[tabId];
  const revision = s.revisions[repoPath] ?? 0;

  // ---------- Commit details ----------
  const selectedSha = selection.kind === 'commit' || selection.kind === 'stash' ? selection.sha : null;
  const [details, setDetails] = useState<CommitDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState('');
  const [showAllFiles, setShowAllFiles] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!selectedSha) { setDetails(null); setDetailError(''); return; }
    setDetailLoading(true); setDetailError('');
    window.atlas.git.invoke(repoPath, 'getCommitDetails', { sha: selectedSha })
      .then((d) => { if (!cancelled) setDetails(d); })
      .catch((err) => { if (!cancelled) setDetailError((err as { message?: string }).message ?? String(err)); })
      .finally(() => { if (!cancelled) setDetailLoading(false); });
    return () => { cancelled = true; };
  }, [repoPath, selectedSha, revision]);

  // ---------- WIP file sections ----------
  const conflicted = useMemo(() => snap.files.filter((f) => f.conflicted), [snap.files]);
  const unstaged = useMemo(() => snap.files.filter((f) => !f.conflicted && f.unstaged), [snap.files]);
  const staged = useMemo(() => snap.files.filter((f) => !f.conflicted && f.staged), [snap.files]);
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [fileView, setFileView] = useState<'path' | 'tree'>('path');
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(new Set());

  // ---------- Composer ----------
  const [summary, setSummary] = useState('');
  const [description, setDescription] = useState('');
  const [amend, setAmend] = useState(false);
  const [optOpen, setOptOpen] = useState(false);
  const [sign, setSign] = useState(Boolean(s.prefs.signCommitsDefault));
  const [signoff, setSignoff] = useState(false);
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [noVerify, setNoVerify] = useState(false);
  const [coAuthors, setCoAuthors] = useState('');
  const [busy, setBusy] = useState('');
  const summaryRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setSummary(''); setDescription(''); setAmend(false); setCoAuthors(''); setOptOpen(false); setNoVerify(false); setAllowEmpty(false); setSignoff(false);
    setSign(Boolean(s.prefs.signCommitsDefault));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repoPath]);

  // Atlas AI can draft a commit message and fill the commit form.
  useEffect(() => {
    const onDraft = (e: Event): void => {
      const d = (e as CustomEvent<{ repoPath?: string; summary?: string; body?: string }>).detail;
      if (!d || (d.repoPath && d.repoPath.toLowerCase() !== repoPath.toLowerCase())) return;
      const st = useApp.getState();
      if (st.rightCollapsed) st.updateLayout({ rightCollapsed: false });
      setSummary(String(d.summary ?? '').slice(0, 200));
      setDescription(String(d.body ?? ''));
      setAmend(false);
      window.setTimeout(() => { summaryRef.current?.focus(); summaryRef.current?.select(); }, 80);
    };
    window.addEventListener('atlas:commit-draft', onDraft);
    return () => window.removeEventListener('atlas:commit-draft', onDraft);
  }, [repoPath]);

  const toast = s.toast;
  const HOSTING_ACCOUNT_KINDS = ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'bitbucket', 'bitbucket-datacenter', 'azure-devops', 'azure-devops-server'];
  const gitAccounts = s.providers.filter((p) => HOSTING_ACCOUNT_KINDS.includes(p.kind));
  const knownRepo = s.knownRepos.find((r) => r.path.toLowerCase() === repoPath.toLowerCase() || r.path.replace(/\\/g, '/').toLowerCase() === repoPath.replace(/\\/g, '/').toLowerCase());
  const boundAccountId = knownRepo?.gitAccountId ?? '';
  const boundAccount = gitAccounts.find((p) => p.id === boundAccountId);
  const setGitAccount = async (accountId: string): Promise<void> => {
    try {
      const list = await window.atlas.repos.update({ path: knownRepo?.path ?? repoPath, gitAccountId: accountId || null });
      useApp.setState({ knownRepos: list });
      toast('success', accountId ? 'Git account bound' : 'Git account set to auto-detect', accountId ? (gitAccounts.find((p) => p.id === accountId)?.label ?? '') : 'Uses repository owner and default account.');
    } catch (err) {
      toast('error', 'Could not update repository account', (err as { message?: string }).message ?? String(err));
    }
  };
  const copy = async (text: string, label: string): Promise<void> => {
    await window.atlas.app.clipboardWrite(text);
    toast('success', 'Copied', `${label}: ${text.length > 80 ? `${text.slice(0, 80)}…` : text}`);
  };

  const reloadDetails = useCallback(async (): Promise<void> => {
    if (!selectedSha) return;
    try { setDetails(await window.atlas.git.invoke(repoPath, 'getCommitDetails', { sha: selectedSha })); } catch { /* ignore */ }
  }, [repoPath, selectedSha]);

  const doCommit = async (pushAfter = false): Promise<void> => {
    const message = summary.trim();
    if (!message) { toast('warning', 'Commit summary required', 'Write a short summary of the change.'); return; }
    setBusy(pushAfter ? 'commit-push' : 'commit');
    let res: { sha: string; snapshot: RepoSnapshot };
    try {
      const parsedCo = parseCoAuthors(coAuthors);
      res = await s.git(repoPath, 'commit', {
        message, description: description.trim() || undefined, amend, allowEmpty, signoff, sign, noVerify,
        coAuthors: parsedCo.length ? parsedCo : undefined,
      }, { silent: true });
    } catch (err) {
      const e = errText(err);
      s.notify('error', t('Commit failed'), e.message + (e.detail ? `\n${e.detail}` : ''));
      setBusy('');
      return;
    }
    const commitLabel = `${shortSha(res.sha)} ${message.split('\n')[0]}`;
    const wasAmend = amend;
    setSummary(''); setDescription(''); setAmend(false); setCoAuthors('');
    setAllowEmpty(false); setNoVerify(false); setSignoff(false);
    s.selectCommit(repoPath, res.sha);
    try {
      if (pushAfter) {
        let outcome: { ok: boolean; remote?: string; branch?: string; error?: string };
        try {
          outcome = await pushActiveRepo({ repoPath, silent: true });
        } catch (err) {
          outcome = { ok: false, error: (err as { message?: string }).message ?? String(err) };
        }
        if (outcome.ok) {
          s.notify('success', t('Committed & pushed'), `${commitLabel} → ${outcome.remote}/${outcome.branch}`);
        } else {
          s.notify('error', 'Committed locally, but push failed', `${commitLabel}\n${outcome.error ?? t('Push failed')}`);
        }
      } else {
        const unpushed = unpushedState(res.snapshot);
        if (unpushed) {
          s.notify('warning', t('Committed locally — not pushed yet'), `${commitLabel}\n${unpushedDetail(res.snapshot, unpushed)}`, {
            actionLabel: t('Push now'), actionId: `push:${repoPath}`,
          });
        } else {
          s.notify('success', wasAmend ? t('Commit amended') : t('Commit created'), commitLabel);
        }
      }
    } finally {
      setBusy('');
    }
  };

  const toggleAmend = async (checked: boolean): Promise<void> => {
    setAmend(checked);
    if (checked && !summary.trim() && snap.head.sha) {
      try {
        const d = await window.atlas.git.invoke(repoPath, 'getCommitDetails', { sha: snap.head.sha });
        setSummary(d.subject);
        setDescription(d.body);
      } catch { /* ignore */ }
    }
  };

  const draftWithAi = async (): Promise<void> => {
    setBusy('ai-msg');
    try { await generateCommitMessageAction(repoPath, (sum, body) => { setSummary(sum); setDescription(body); }); } finally { setBusy(''); }
  };

  // ---------- File actions ----------
  const openFile = (f: FileChange, scope: 'unstaged' | 'staged' | 'conflicted'): void => {
    if (scope === 'conflicted') { s.openConflict(repoPath, f.path); return; }
    if (scope === 'staged') { s.openDiff(repoPath, { type: 'staged', path: f.path }, { file: f.path }); return; }
    s.openDiff(repoPath, f.kind === 'untracked' ? { type: 'untracked', path: f.path } : { type: 'worktree', path: f.path }, { file: f.path });
  };

  const stagePaths = async (paths: string[]): Promise<void> => {
    try { await s.git(repoPath, 'stage', { paths }); } catch { /* shown */ }
  };
  const unstagePaths = async (paths: string[]): Promise<void> => {
    try { await s.git(repoPath, 'unstage', { paths }); } catch { /* shown */ }
  };
  const discardFile = async (f: FileChange): Promise<void> => {
    const untracked = f.kind === 'untracked';
    const ok = await s.confirmDialog({
      title: untracked ? `Delete untracked file "${f.path}"?` : `Discard changes in ${f.path}?`, danger: true, confirmLabel: untracked ? 'Delete file' : 'Discard changes',
      message: untracked ? 'The file is not tracked by Git. Deleting it permanently removes it from disk.' : 'Uncommitted changes to this file (including any staged changes) are permanently discarded. This cannot be undone by Git.',
      details: [untracked ? 'Use Stash first if you want to keep it.' : 'Staged and unstaged edits in this file are both reset to HEAD.'],
      onConfirm: async () => { await s.git(repoPath, 'discardFiles', { paths: [f.path], includeUntracked: untracked }); },
    }).catch(() => false);
    void ok;
  };
  const discardEverything = async (): Promise<void> => {
    const ok = await s.confirmDialog({
      title: 'Discard all changes?', danger: true, confirmLabel: 'Discard all',
      message: `Permanently discard all ${snap.files.length} uncommitted change(s), including untracked files? This cannot be undone by Git.`,
      details: ['Staged changes are unstaged and reset. Untracked files are deleted from disk.'], onConfirm: async () => { await s.git(repoPath, 'discardAll', undefined); toast('success', 'All changes discarded'); },
    }); void ok;
  };
  const ignoreFile = async (pattern: string): Promise<void> => {
    try {
      let content = '';
      try { content = (await window.atlas.git.invoke(repoPath, 'getFileContent', { path: '.gitignore' })).content; } catch { content = ''; }
      const lines = content.split(/\r?\n/);
      if (lines.includes(pattern)) { toast('info', 'Already ignored', pattern); return; }
      const next = `${content}${content && !content.endsWith('\n') ? '\n' : ''}${pattern}\n`;
      if (content || snap.files.some((f) => f.path === '.gitignore') || true) {
        let exists = true;
        if (!content) { try { await window.atlas.git.invoke(repoPath, 'getFileContent', { path: '.gitignore' }); } catch { exists = false; } }
        if (exists) await window.atlas.git.invoke(repoPath, 'saveFileContent', { path: '.gitignore', content: next });
        else await window.atlas.git.invoke(repoPath, 'createFile', { path: '.gitignore', content: next });
      }
      await s.refreshRepo(repoPath);
      toast('success', 'Added to .gitignore', pattern);
    } catch (err) { toast('error', 'Could not update .gitignore', (err as { message?: string }).message ?? String(err)); }
  };
  const stashFile = async (f: FileChange): Promise<void> => {
    try { await s.git(repoPath, 'stashPush', { message: `WIP: ${f.path}`, includeUntracked: f.kind === 'untracked', paths: [f.path] }); toast('success', 'File stashed', f.path); } catch { /* shown */ }
  };
  const openExternal = async (tool: 'editor' | 'diff' | 'merge' | 'default' | 'folder', f: FileChange, rev?: string): Promise<void> => {
    try {
      const msg = await window.atlas.git.invoke(repoPath, 'openInExternal', { tool, path: repoPath, file: f.path, rev });
      if (tool === 'default' && msg) toast('info', 'Opened', msg);
    } catch (err) { toast('error', 'External tool unavailable', (err as { message?: string }).message ?? String(err)); }
  };

  const fileMenu = (f: FileChange, scope: 'unstaged' | 'staged' | 'conflicted'): ContextItem[] => {
    const commonTail: ContextItem[] = [
      { separator: true },
      { label: t('Summarize this file with AI'), icon: <Sparkles size={13} />, onClick: () => void explainFileAction(f.path, selection.kind === 'commit' ? selection.sha : undefined) },
      { label: t('File history'), icon: <History size={13} />, onClick: () => s.openHistory(repoPath, f.path) },
      { label: t('File blame'), icon: <Search size={13} />, onClick: () => s.openBlame(repoPath, f.path) },
      { separator: true },
      { label: 'Open in external diff tool', icon: <FileDiff size={13} />, onClick: () => void openExternal('diff', f, selection.kind === 'commit' ? selection.sha : undefined) },
      { label: 'Open in external editor', icon: <Pencil size={13} />, onClick: () => void openExternal('editor', f) },
      { label: 'Open in default program', icon: <FileText size={13} />, onClick: () => void openExternal('default', f) },
      { label: 'Show in folder', icon: <FolderOpen size={13} />, onClick: () => void openExternal('folder', f) },
      { separator: true },
      { label: 'Create patch from file changes…', icon: <FileDiff size={13} />, onClick: () => void createPatchAction(f.path) },
      { label: 'Copy file path', icon: <Copy size={13} />, onClick: () => void copy(f.path, 'File path') },
    ];
    if (scope === 'conflicted') {
      return [
        { label: 'Open conflict editor', icon: <GitMerge size={13} />, onClick: () => s.openConflict(repoPath, f.path) },
        { label: 'Open in external merge tool', icon: <SquareTerminal size={13} />, onClick: () => void openExternal('merge', f) },
        { label: 'Show in folder', icon: <FolderOpen size={13} />, onClick: () => void openExternal('folder', f) },
        { label: 'Copy file path', icon: <Copy size={13} />, onClick: () => void copy(f.path, 'File path') },
      ];
    }
    if (scope === 'unstaged') {
      return [
        { label: 'Stage file', icon: <Plus size={13} />, onClick: () => void stagePaths([f.path]) },
        { label: 'Discard changes…', icon: <Undo2 size={13} />, danger: true, onClick: () => void discardFile(f) },
        ...(f.kind !== 'untracked' ? [{ label: 'Restore file from HEAD… (git restore)', icon: <RotateCcw size={13} />, danger: true, onClick: () => void restorePathsAction([f.path], 'HEAD') }] : []),
        { label: 'Ignore file (add to .gitignore)', icon: <FilePlus2 size={13} />, onClick: () => void ignoreFile(f.path) },
        ...(f.path.includes('.') ? [{ label: `Ignore extension (*.${f.path.split('.').pop()})`, icon: <FilePlus2 size={13} />, onClick: () => void ignoreFile(`*.${f.path.split('.').pop()}`) }] : []),
        { label: 'Stash file', icon: <Archive size={13} />, onClick: () => void stashFile(f) },
        ...commonTail,
        { separator: true },
        { label: 'Edit file', icon: <Pencil size={13} />, onClick: () => s.openFileEditor(repoPath, f.path) },
        { label: 'Delete file…', icon: <Trash2 size={13} />, danger: true, onClick: async () => { const ok = await s.confirmDialog({ title: `Delete ${f.path}?`, danger: true, confirmLabel: 'Delete file', message: 'Deletes the file from the working directory. If it is tracked, the deletion appears as an uncommitted change.', onConfirm: async () => { await s.git(repoPath, 'deleteFile', { path: f.path }); } }); void ok; } },
      ];
    }
    return [
      { label: t('Unstage file'), icon: <ArrowDown size={13} />, onClick: () => void unstagePaths([f.path]) },
      { label: t('Open staged diff'), icon: <FileDiff size={13} />, onClick: () => openFile(f, 'staged') },
      { label: 'Restore file from HEAD… (git restore)', icon: <RotateCcw size={13} />, danger: true, onClick: () => void restorePathsAction([f.path], 'HEAD') },
      ...commonTail,
    ];
  };

  function renderTree<T extends { path: string }>(files: T[], renderFile: (f: T, depth: number) => ReactNode): ReactNode {
    const root = buildFileTree(files);
    const out: ReactNode[] = [];
    const walk = (node: TreeDir<T>, depth: number): void => {
      for (const dir of [...node.dirs.values()].sort((a, b) => a.name.localeCompare(b.name))) {
        const collapsed = collapsedFolders.has(dir.path);
        out.push(
          <div
            key={`dir:${dir.path}`}
            className="file-row tree-folder"
            style={{ paddingLeft: 7 + depth * 14 }}
            onClick={() => setCollapsedFolders((prev) => {
              const next = new Set(prev);
              if (next.has(dir.path)) next.delete(dir.path); else next.add(dir.path);
              return next;
            })}
            title={dir.path}
          >
            {collapsed ? <ChevronRight size={12} className="u-flex-none u-color-text-4" /> : <ChevronDown size={12} className="u-flex-none u-color-text-4" />}
            {collapsed ? <Folder size={13} color="var(--warning)" className="u-flex-none" /> : <FolderOpen size={13} color="var(--warning)" className="u-flex-none" />}
            <span className="fr-path"><span className="fr-path-inner">{dir.name}</span></span>
            <span className="fr-stat u-color-text-4">{countTreeFiles(dir)}</span>
          </div>,
        );
        if (!collapsed) walk(dir, depth + 1);
      }
      for (const f of [...node.files].sort((a, b) => a.path.localeCompare(b.path))) out.push(renderFile(f, depth));
    };
    walk(root, 0);
    return out;
  }

  const renderFileRow = (f: FileChange, scope: 'unstaged' | 'staged' | 'conflicted', depth = 0): ReactNode => {
    const activeDiff = view?.kind === 'diff' && view.file === f.path;
    return (
      <div
        key={`${scope}:${f.path}:${f.origPath ?? ''}`}
        className={`file-row ${scope === 'conflicted' ? 'conflict-row' : ''} ${activeDiff ? 'selected' : ''}`}
        style={depth ? { paddingLeft: 7 + depth * 14 } : undefined}
        onClick={() => openFile(f, scope)}
        onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); s.showContext(e.clientX, e.clientY, fileMenu(f, scope)); }}
        title={f.origPath ? `${f.origPath} -> ${f.path}` : f.path}
      >
        <span className="fr-status" style={{ color: scope === 'conflicted' ? 'var(--warning)' : statusColor(f.kind) }}>
          {scope === 'conflicted' ? '!' : statusLetter(scope === 'staged' ? f.indexStatus : f.worktreeStatus) || statusLetter(f.indexStatus) || 'M'}
        </span>
        <span className="fr-path"><span className="fr-path-inner">{fileView === 'tree' && depth > 0 ? f.path.slice(f.path.lastIndexOf('/') + 1) : f.path}</span></span>
        {f.origPath && <span className="fr-orig">← {f.origPath}</span>}
        <span className="fr-action">
          {scope === 'unstaged' && <button className="mini-btn accent" title="Stage file" onClick={(e) => { e.stopPropagation(); void stagePaths([f.path]); }}><Plus size={11} /> Stage File</button>}
          {scope === 'staged' && <button className="mini-btn" title="Unstage file" onClick={(e) => { e.stopPropagation(); void unstagePaths([f.path]); }}><ArrowDown size={11} /> Unstage</button>}
          {scope === 'conflicted' && <button className="mini-btn accent" title="Resolve conflict" onClick={(e) => { e.stopPropagation(); s.openConflict(repoPath, f.path); }}><GitMerge size={11} /> Resolve</button>}
        </span>
      </div>
    );
  };

  const renderFileSection = (scope: 'unstaged' | 'staged' | 'conflicted', files: FileChange[]): ReactNode => {
    if (!files.length && scope !== 'conflicted') return null;
    const key = scope;
    const collapsed = Boolean(collapsedSections[key]);
    const title = scope === 'conflicted' ? 'Conflicted Files' : scope === 'unstaged' ? 'Unstaged Files' : 'Staged Files';
    const icon = scope === 'conflicted' ? <AlertTriangle size={14} color="var(--warning)" /> : scope === 'unstaged' ? <FileCode2 size={14} color="var(--accent)" /> : <CheckCircle2 size={14} color="var(--success)" />;
    return (
      <div>
        <div className="rp-section-head">
          <button title="Expand or collapse section" className="rp-toggle" onClick={() => setCollapsedSections((c) => ({ ...c, [key]: !c[key] }))}>{collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>
          {icon}
          <span>{title}</span><span className="rp-count">({files.length})</span>
          <span className="rp-spacer" />
          {scope === 'unstaged' && files.length > 0 && <button className="mini-btn success" onClick={async () => { try { await s.git(repoPath, 'stageAll', undefined); } catch { /* shown */ } }}>Stage All Changes</button>}
          {scope === 'staged' && files.length > 0 && <button className="mini-btn danger" onClick={async () => { try { await s.git(repoPath, 'unstageAll', {}); } catch { /* shown */ } }}>Unstage All Changes</button>}
          {scope === 'conflicted' && files.length > 0 && <button className="mini-btn" title="Safely resolve blocks that have an obvious answer (identical sides, whitespace only, or only one side changed). You review the rest." onClick={() => void autoResolveConflictsAction('safe')}><Info size={11} /> Resolve obvious blocks</button>}
          {scope === 'conflicted' && files.length > 0 && <button className="mini-btn accent" title="Stage conflicted files whose markers were already removed. Files that still contain conflict markers stay open for review." onClick={async () => {
            let unresolvedPaths: string[] = [];
            let resolvedCount = 0;
            for (const f of files) {
              try {
                const cf = await window.atlas.git.invoke(repoPath, 'getConflictFile', { path: f.path });
                if (cf.binary || cf.hasMarkers) { unresolvedPaths.push(f.path); continue; }
                await s.git(repoPath, 'resolveConflict', { path: f.path, content: cf.workingText, markResolved: true }, { silent: true });
                resolvedCount += 1;
              } catch { unresolvedPaths.push(f.path); }
            }
            if (resolvedCount > 0) toast('success', `Marked ${resolvedCount} file(s) resolved`, 'Files without remaining conflict markers are staged.');
            if (unresolvedPaths.length > 0) {
              toast('warning', `${unresolvedPaths.length} file(s) still need resolution`, 'They still contain conflict markers or are binary conflicts. Use Resolve obvious blocks or open the Merge Tool.');
              s.openConflict(repoPath, unresolvedPaths[0]);
            }
          }}>Mark All Resolved</button>}
        </div>
        {!collapsed && (
          <div className="file-list">
            {!files.length && scope === 'conflicted' && <div className="left-empty">No conflicted files.</div>}
            {fileView === 'tree' ? renderTree(files, (f, depth) => renderFileRow(f, scope, depth)) : files.map((f) => renderFileRow(f, scope))}
          </div>
        )}
      </div>
    );
  };

  // ---------- Commit-responding UI ----------
  const curBranch = snap.head.branch ?? (snap.head.type === 'detached' ? 'detached HEAD' : 'unborn');
  const op = snap.operation;

  const continueOp = async (): Promise<void> => {
    if (!op.kind || op.kind === 'bisect') return;
    setBusy('continue');
    try {
      const done = await continueOperationAction(repoPath, op.kind);
      if (done) s.selectWip(repoPath);
    } finally { setBusy(''); }
  };
  const skipOp = async (): Promise<void> => {
    if (!op.kind || op.kind === 'bisect') return;
    setBusy('skip');
    try { await skipOperationAction(repoPath, op.kind); } finally { setBusy(''); }
  };
  const abortOp = async (): Promise<void> => {
    if (!op.kind) return;
    await abortOperationAction(repoPath, op.kind);
  };

  const opTitle = op.kind === 'merge' ? 'Merge in progress'
    : op.kind === 'rebase' ? 'Revising branch (rebase) in progress'
      : op.kind === 'cherry-pick' ? 'Cherry-pick in progress'
        : op.kind === 'revert' ? 'Revert in progress'
          : 'Bisect in progress';
  const opExplanation = (() => {
    if (!op.kind) return '';
    if (op.kind === 'rebase') {
      const branch = op.rebaseHeadName ?? 'your branch';
      const onto = op.rebaseOnto ? shortSha(op.rebaseOnto) : 'the target branch';
      const step = op.rebaseStep && op.rebaseTotal ? ` Step ${op.rebaseStep} of ${op.rebaseTotal}.` : '';
      return `Replaying the commits of ${branch} on top of ${onto}.${step}`;
    }
    if (op.kind === 'merge') return op.mergeHead ? `Merging incoming commit ${shortSha(op.mergeHead)} into ${snap.head.branch ?? 'the current branch'}.` : (op.message ?? 'Merge is waiting for you.');
    if (op.kind === 'cherry-pick') return op.cherryPickHead ? `Applying cherry-picked commit ${shortSha(op.cherryPickHead)}.` : (op.message ?? 'Cherry-pick is waiting for you.');
    if (op.kind === 'revert') return op.revertHead ? `Creating a revert of commit ${shortSha(op.revertHead)}.` : (op.message ?? 'Revert is waiting for you.');
    if (op.kind === 'bisect') return op.message ?? 'Bisect is in progress. Mark commits good/bad or reset bisect from the Command Palette.';
    return op.message ?? `${op.kind} is waiting for you.`;
  })();
  const conflictCountNow = op.conflicts.length;
  const firstConflict = conflictCountNow > 0 ? op.conflicts[0] : null;

  const operationCard = op.kind ? (
    <div className={`operation-card ${op.kind}`}>
      <div className="op-title"><AlertTriangle size={15} color="var(--warning)" /> {opTitle}</div>
      <div className="op-desc">
        {opExplanation}{' '}
        {conflictCountNow > 0
          ? `${conflictCountNow} conflicted file${conflictCountNow > 1 ? 's' : ''} must be resolved and staged first.`
          : (op.kind === 'bisect' ? 'Use the Command Palette to mark the current commit good or bad.' : 'No unresolved conflicts — continue when you are ready.')}
      </div>
      <div className="op-actions">
        {firstConflict && <button className="btn accent-outline sm" disabled={busy !== ''} onClick={() => s.openConflict(repoPath, firstConflict)}><GitMerge size={13} /> Resolve conflicts ({conflictCountNow})</button>}
        {op.kind !== 'bisect' && <button className="btn primary sm" disabled={conflictCountNow > 0 || busy !== ''} onClick={() => void continueOp()} title={conflictCountNow > 0 ? 'Resolve and stage all conflicted files first' : `Finish the ${op.kind}`}><Play size={13} /> {busy === 'continue' ? 'Continuing…' : `Continue ${op.kind}`}</button>}
        {op.canSkip && op.kind !== 'bisect' && <button className="btn sm" disabled={busy !== ''} onClick={() => void skipOp()} title={op.kind === 'rebase' ? 'Skip the commit currently being applied' : `Skip the current ${op.kind} step`}><SkipForward size={13} /> {op.kind === 'rebase' ? 'Skip commit' : 'Skip'}</button>}
        <button className="btn danger-outline sm" disabled={busy !== ''} onClick={() => void abortOp()} title="Stop and restore the repository to before this operation started"><X size={13} /> {op.kind === 'bisect' ? 'Reset bisect' : op.kind === 'rebase' ? 'Abort rebase' : `Abort ${op.kind}`}</button>
      </div>
    </div>
  ) : null;

  const unpushed = unpushedState(snap);
  const pushing = busy === 'push' || busy === 'commit-push';
  const pushNow = async (): Promise<void> => {
    setBusy('push');
    try { await pushActiveRepo({ repoPath }); } finally { setBusy(''); }
  };
  const unpushedBanner = unpushed && !op.kind ? (
    <div className="unpushed-banner" role="status" title={unpushedDetail(snap, unpushed)}>
      <Upload size={13} />
      <span className="unpushed-text">
        <b>
          {unpushed.ahead > 0
            ? t(unpushed.ahead === 1 ? '{n} commit not pushed' : '{n} commits not pushed', { n: unpushed.ahead })
            : unpushed.gone
              ? t('Upstream branch is gone — push to recreate it')
              : t('Branch not pushed yet')}
        </b>
      </span>
      <button className="mini-btn accent" disabled={busy !== ''} onClick={() => void pushNow()} title={`Push ${curBranch} to remote`}>
        {pushing ? <Spinner size={11} /> : <Upload size={11} />} {pushing ? t('Pushing…') : t('Push now')}
      </button>
    </div>
  ) : null;

  // ---------- Header + content ----------
  if (selection.kind === 'commit' || selection.kind === 'stash') {
    const renderCommitFile = (f: ChangedFileStat, depth = 0): ReactNode => (
      <div
        key={f.path}
        className={`file-row ${view?.kind === 'diff' && view.file === f.path ? 'selected' : ''}`}
        style={depth ? { paddingLeft: 7 + depth * 14 } : undefined}
        title={`${f.origPath ? `${f.origPath} -> ` : ''}${f.path}`}
        onClick={() => s.openDiff(repoPath, { type: 'commit', sha: details!.sha, path: f.path }, { file: f.path, label: `Commit ${shortSha(details!.sha)}` })}
        onContextMenu={(e) => {
          e.preventDefault();
          const sha = details!.sha;
          s.showContext(e.clientX, e.clientY, [
            { label: 'View diff for this file', icon: <FileDiff size={13} />, onClick: () => s.openDiff(repoPath, { type: 'commit', sha, path: f.path }, { file: f.path }) },
            { label: 'Summarize this file with AI', icon: <Sparkles size={13} />, onClick: () => void explainFileAction(f.path, sha) },
            { label: 'File history', icon: <History size={13} />, onClick: () => s.openHistory(repoPath, f.path) },
            { label: 'File blame at this commit', icon: <Search size={13} />, onClick: () => s.openBlame(repoPath, f.path, sha) },
            { label: 'Restore to working directory...', icon: <RotateCcw size={13} />, danger: true, onClick: async () => {
              const ok = await s.confirmDialog({ title: `Restore ${f.path} from ${shortSha(sha)}?`, danger: true, confirmLabel: 'Restore file', message: 'Overwrites the working-directory copy of this file with the version from this commit. Uncommitted changes to this file are lost.', onConfirm: async () => {
                const content = (await window.atlas.git.invoke(repoPath, 'getFileAtRevision', { rev: sha, path: f.path })).content;
                await window.atlas.git.invoke(repoPath, 'saveFileContent', { path: f.path, content });
                await s.refreshRepo(repoPath);
                toast('success', 'File restored', `${f.path} from ${shortSha(sha)}`);
              } });
              void ok;
            } },
            { separator: true },
            { label: 'Copy file path', icon: <Copy size={13} />, onClick: () => void copy(f.path, 'File path') },
          ]);
        }}
      >
        <span className="fr-status" style={{ color: statusColor(f.kind) }}>{statusLetter(f.indexStatus) || 'M'}</span>
        <span className="fr-path"><span className="fr-path-inner">{fileView === 'tree' && depth > 0 ? f.path.slice(f.path.lastIndexOf('/') + 1) : f.path}</span></span>
        {f.additions > 0 && <span className="fr-stat"><span className="add">+{f.additions}</span>{f.deletions > 0 && <span className="del">-{f.deletions}</span>}</span>}
      </div>
    );
    const sig = signatureLabel(details?.signature);
    return (
      <div className="right-panel" style={{ width: s.rightWidth }}>
        <div className="rp-top">
          <button className="icon-btn sm" title="Back to working changes" onClick={() => s.selectWip(repoPath)}><ChevronRight size={15} className="u-transform-rotate-180deg" /></button>
          <div className="rp-title">
            {selection.kind === 'stash' ? <><Archive size={14} color="var(--purple)" /> stash@{'{'}{selection.index}{'}'}</> : <>commit: <b className="mono">{shortSha(selection.sha)}</b></>}
          </div>
          <button className="mini-btn accent" title="Summarize this commit with AI" onClick={() => void explainAction('explain-commit', { sha: selection.sha }, `Summarize commit ${shortSha(selection.sha)}`)}><Sparkles size={12} /> Summarize commit</button>
          <button className="icon-btn sm" title="Copy commit SHA" onClick={() => void copy(selection.sha, 'Commit SHA')}><Copy size={14} /></button>
        </div>
        {unpushedBanner}
        {operationCard}
        <div className="rp-scroll">
          {snap.files.length > 0 && (
            <div className="rp-banner"><Info size={14} /><span>{snap.files.length} file change{snap.files.length > 1 ? 's' : ''} in working directory</span><button className="mini-btn accent" onClick={() => s.selectWip(repoPath)}>View Changes</button></div>
          )}
          {selection.kind === 'stash' && (() => {
            const st = snap.stashes.find((x) => x.sha === selection.sha);
            return (
              <div className="stack sm u-m-8-10-0 u-border-1-solid-color-mix-in-srgb-purple-40pct-border u-bg-color-mix-in-srgb-purple-10pct-transparent u-radius-8 u-p-10">
                <div className="row"><Archive size={15} color="var(--purple)" /><b className="u-fs-12-5">{st?.message ?? 'Stashed changes'}</b></div>
                <div className="row wrap">
                  <button className="mini-btn accent" onClick={async () => { try { const r = await s.git(repoPath, 'stashApply', { index: selection.index, pop: false }); toast('success', 'Stash applied'); s.selectWip(repoPath); void r; } catch { /* shown */ } }}><Play size={11} /> Apply</button>
                  <button className="mini-btn success" onClick={async () => { try { await s.git(repoPath, 'stashApply', { index: selection.index, pop: true }); toast('success', 'Stash restored'); s.selectWip(repoPath); } catch { /* shown */ } }}><Archive size={11} /> Unstash</button>
                  <button className="mini-btn" onClick={async () => { const v = await s.openForm({ title: 'Create branch from stash', submitLabel: 'Create & apply', size: 'sm', fields: [{ name: 'branch', label: 'New branch name', required: true, placeholder: 'feature/from-stash' }], onSubmit: async (val) => { await s.git(repoPath, 'stashBranch', { index: selection.index, branch: String(val.branch) }); toast('success', 'Branch created from stash'); } }).catch(() => null); void v; }}><GitBranch size={11} /> Branch…</button>
                  <button className="mini-btn danger" onClick={async () => { const ok = await s.confirmDialog({ title: `Drop stash@{${selection.index}}?`, danger: true, confirmLabel: 'Drop stash', message: 'The stash entry is removed from the stash list. Apply it first if you need the changes.', onConfirm: async () => { await s.git(repoPath, 'stashDrop', { index: selection.index }); s.selectWip(repoPath); } }); void ok; }}><Trash2 size={11} /> Drop</button>
                </div>
              </div>
            );
          })()}
          {detailLoading && !details && <div className="rp-banner"><Spinner size={13} /> Loading commit details…</div>}
          {detailError && <div className="notice error u-m-10"><AlertTriangle size={14} /><span>{detailError}</span></div>}
          {details && (
            <div className="commit-detail">
              <div className="commit-msg-box">
                <div className="cm-subject">{details.subject}</div>
                {details.body && <div className="cm-body">{details.body}</div>}
              </div>
              <div className="commit-meta">
                <Avatar name={details.authorName} size="lg" />
                <div className="cm-who">
                  <div className="cm-name">{details.authorName} <span className="dim u-fw-400">&lt;{details.authorEmail}&gt;</span></div>
                  <div className="cm-date">authored {formatDate(details.authorDate, s.prefs.dateTimeFormat)}</div>
                  {details.committerName && details.committerEmail !== details.authorEmail && <div className="cm-date">committed by {details.committerName} · {formatDate(details.committerDate, s.prefs.dateTimeFormat)}</div>}
                </div>
                {sig && <span className={`badge ${sig.cls.includes('success') ? 'green' : sig.cls.includes('danger') ? 'red' : 'amber'}`}><ShieldCheck size={12} /> {sig.text}</span>}
              </div>
              <div className="commit-parents">
                <span>parent{details.parents.length !== 1 ? 's' : ''}:</span>
                {details.parents.length === 0 && <span className="chip">root commit</span>}
                {details.parents.map((p) => (
                  <button key={p} className="chip mono u-color-accent" onClick={() => s.selectCommit(repoPath, p)} title="Select parent commit">{shortSha(p)}</button>
                ))}
              </div>
              <div className="commit-stats">
                {details.stats.additions > 0 && <span className="add">+{details.stats.additions} added</span>}
                {details.stats.deletions > 0 && <span className="del">-{details.stats.deletions} deleted</span>}
                <span>{details.stats.filesChanged} file{details.stats.filesChanged !== 1 ? 's' : ''} changed</span>
              </div>
              <div className="commit-actions">
                <button className="mini-btn" onClick={() => s.openDiff(repoPath, { type: 'commit', sha: details.sha }, { label: `Commit ${shortSha(details.sha)}` })}><FileDiff size={12} /> View full diff</button>
                <button className="mini-btn" onClick={() => void explainAction('code-review', { sha: details.sha }, `AI review of ${shortSha(details.sha)}`)}><Sparkles size={12} /> AI review</button>
                <button className="mini-btn" onClick={async () => {
                  if (!(await ensureAiReady())) return;
                  if (!(await confirmAiSend('Send this commit range to your AI provider to draft a changelog entry?', 'changelog'))) return;
                  try {
                    const res = await window.atlas.ai.invoke('generate', { feature: 'changelog', repoPath, payload: { from: `${details.sha}^`, to: details.sha } });
                    s.openCustomModal('ai-result', { title: 'AI changelog entry', text: res.text });
                  } catch (err) {
                    toast('error', 'AI changelog failed', (err as { message?: string }).message ?? String(err));
                  }
                }}><FileText size={12} /> AI changelog</button>
                <button className="mini-btn" onClick={async () => { const cur = details.notes ?? ''; const v = await s.openForm({ title: 'Git note', submitLabel: 'Save note', size: 'md', fields: [{ name: 'note', label: `Note for ${shortSha(details.sha)} (stored with git notes)`, type: 'textarea', rows: 5, value: cur, placeholder: 'Add context that is not part of the commit message…' }], onSubmit: async (val) => { const text = String(val.note).trim(); if (!text) { if (cur) { await s.git(repoPath, 'removeNote', { sha: details.sha }); toast('success', 'Note removed'); } return; } await s.git(repoPath, 'addNote', { sha: details.sha, message: text, overwrite: true }); toast('success', 'Note saved'); await reloadDetails(); } }).catch(() => null); void v; }}><MessageSquare size={12} /> {details.notes ? 'Edit note' : 'Add note'}</button>
                <button className="mini-btn" onClick={() => s.openHistory(repoPath, details.files[0]?.path ?? '')} disabled={!details.files.length} title={details.files.length ? 'History of the first changed file' : 'No files'}><History size={12} /> File history</button>
              </div>
              {details.notes && <div className="notes-box"><b className="u-fs-11 u-color-text-3">GIT NOTE</b><div className="u-mt-4">{details.notes}</div></div>}
              <div className="rp-divider" />
              <div className="rp-section-head u-p-8-0-4">
                <span>Files changed</span><span className="rp-count">({details.files.length})</span><span className="rp-spacer" />
                <div className="segmented">
                  <button className={fileView === 'path' ? 'active' : ''} onClick={() => setFileView('path')}><Rows3 size={12} /> Path</button>
                  <button className={fileView === 'tree' ? 'active' : ''} onClick={() => setFileView('tree')}><ListTree size={12} /> Tree</button>
                </div>
                <label className="checkbox u-fs-11"><input type="checkbox" checked={showAllFiles} onChange={(e) => setShowAllFiles(e.target.checked)} /> View all files</label>
              </div>
              <div className="file-list u-p-0">
                {fileView === 'tree'
                  ? renderTree(showAllFiles ? details.files : details.files.slice(0, 200), (f, depth) => renderCommitFile(f, depth))
                  : (showAllFiles ? details.files : details.files.slice(0, 200)).map((f) => renderCommitFile(f))}
                {!showAllFiles && details.files.length > 200 && <div className="left-empty">Showing first 200 of {details.files.length} files. Enable “View all files” to render everything.</div>}
                {details.files.length === 0 && <div className="left-empty">No file changes in this commit.</div>}
              </div>
            </div>
          )}
          {detailLoading && details && <div className="u-text-center u-p-8"><Spinner size={13} /></div>}
        </div>
      </div>
    );
  }

  // WIP mode
  const stageable = snap.files.some((f) => f.staged || f.conflicted);
  const canCommit = Boolean(summary.trim()) && (stageable || amend || allowEmpty) && !busy;
  const canPushBranch = snap.head.type === 'branch' && Boolean(snap.head.branch) && snap.remotes.length > 0;
  const commitPushBlocked = amend
    ? 'Amending rewrites history — commit, then push separately (a force push may be needed).'
    : !canPushBranch
      ? (snap.head.type === 'branch' && snap.head.branch ? 'Add a remote to use Commit & Push.' : 'Check out a local branch to use Commit & Push.')
      : '';
  const canCommitPush = canCommit && !amend && canPushBranch;
  const inOp = Boolean(op.kind);
  return (
    <div className="right-panel" style={{ width: s.rightWidth }}>
      <div className="rp-top">
        <button className="icon-btn sm" title="Discard all changes" disabled={snap.files.length === 0} onClick={() => void discardEverything()}><Trash2 size={15} /></button>
        <div className="rp-title">
          <b>{snap.files.length} file change{snap.files.length === 1 ? '' : 's'} on</b> <span className="badge blue"><GitBranch size={11} /> {curBranch}</span>
        </div>
        <button className="icon-btn sm" title="Refresh repository" onClick={() => void s.refreshRepo(repoPath)}><RefreshCw size={14} /></button>
        <button className="icon-btn sm" title={t('Summarize uncommitted changes with AI')} disabled={!snap.files.length} onClick={() => void explainAction('explain-working', {}, 'Summarize uncommitted changes')}><Sparkles size={12} /></button>
        <button className="mini-btn accent" title={t('Review staged changes with AI')} disabled={snap.files.length === 0} onClick={() => void preCommitReviewAction()}><Sparkles size={12} /></button>
      </div>
      {unpushedBanner}
      {operationCard}
      <div className="rp-scroll">
        <div className="rp-subbar u-pt-6">
          <div className="segmented">
            <button className={fileView === 'path' ? 'active' : ''} onClick={() => setFileView('path')}><Rows3 size={12} /> Path</button>
            <button className={fileView === 'tree' ? 'active' : ''} onClick={() => setFileView('tree')}><ListTree size={12} /> Tree</button>
          </div>
          <span className="rp-spacer" />
          <button className="link-btn" onClick={() => setCollapsedSections({})}>Expand All</button>
        </div>
        {conflicted.length > 0 && renderFileSection('conflicted', conflicted)}
        {renderFileSection('unstaged', unstaged)}
        {renderFileSection('staged', staged)}
        {snap.files.length === 0 && (
          <div className="clean-state">
            <CheckCircle2 size={24} color="var(--success)" />
            <strong>Working directory clean</strong>
            <span>No staged or unstaged changes. Edit a file in your editor and save it to see changes here.</span>
          </div>
        )}
        <div className="rp-divider" />
        <div className="composer">
          <div className="composer-head">
            <span className="composer-tab active"><GitCommitHorizontal size={13} /> {t('Commit')}</span>
            <span className="rp-spacer u-flex-1" />
            <button className="composer-tab" title={t('Stash Changes')} onClick={() => s.openForm({
              title: t('Stash Changes'), submitLabel: t('Stash'), size: 'sm',
              fields: [
                { name: 'message', label: t('Commit summary'), placeholder: 'WIP on ' + curBranch, value: '' },
                { name: 'includeUntracked', label: t('Include untracked files'), type: 'checkbox', value: true },
                { name: 'keepIndex', label: t('Keep staged changes in the index'), type: 'checkbox', value: false },
                { name: 'stagedOnly', label: t('Stash staged changes only (--staged)'), type: 'checkbox', value: false },
              ],
              onSubmit: async (v) => { await s.git(repoPath, 'stashPush', { message: String(v.message), includeUntracked: Boolean(v.includeUntracked), keepIndex: Boolean(v.keepIndex), stagedOnly: Boolean(v.stagedOnly) }); toast('success', 'Changes stashed'); },
            }).catch(() => null)}><Archive size={13} /></button>
          </div>
          <div className="row u-gap-6 u-ai-center" title="Account used for HTTPS push/pull authentication and optional commit author identity in this repository">
            <UserRound size={13} color="var(--text-3)" />
            <span className="u-fs-11-5 u-color-text-3 u-ws-nowrap">Git account</span>
            <select className="select sm u-flex-1 u-min-w-0" value={boundAccountId} onChange={(e) => void setGitAccount(e.target.value)}>
              <option value="">Auto-detect (owner / default)</option>
              {gitAccounts.map((p) => (
                <option key={p.id} value={p.id}>{p.label}{p.username ? ` ? @${p.username}` : ''}{p.isDefault ? ' (default)' : ''}</option>
              ))}
            </select>
          </div>
          {boundAccount ? (
            <div className="field-hint u-m-0">Commits & HTTPS auth use {boundAccount.label}{boundAccount.username ? ` (@${boundAccount.username})` : ''}{boundAccount.authorEmail ? ` <${boundAccount.authorEmail}>` : ''}.</div>
          ) : gitAccounts.length > 0 ? (
            <div className="field-hint u-m-0">Auto-detects the matching provider account for this remote, then its default account.</div>
          ) : (
            <div className="field-hint u-m-0">Connect hosting accounts in Preferences &gt; Integrations to route push/pull tokens per repository.</div>
          )}
          <label className="checkbox">
            <input type="checkbox" checked={amend} onChange={(e) => void toggleAmend(e.target.checked)} />
            <span>{t('Amend previous commit')}</span>
          </label>
          <div className="composer-input-wrap">
            <input
              ref={summaryRef}
              className="composer-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              onKeyDown={(e) => {
                if (!((e.ctrlKey || e.metaKey) && e.key === 'Enter' && canCommit && !inOp)) return;
                if (e.shiftKey) {
                  if (!canCommitPush) return;
                  e.preventDefault();
                  void doCommit(true);
                } else {
                  e.preventDefault();
                  void doCommit(false);
                }
              }}
              placeholder={t('Commit summary')}
              maxLength={200}
              aria-label={t('Commit summary')}
            />
            <span className="composer-count" style={{ color: summary.length > 72 ? 'var(--warning)' : undefined }}>{summary.length}</span>
            <button className={`composer-ai-btn ${busy === 'ai-msg' ? 'disabled' : ''}`} title={t('Commit message ready')} disabled={busy === 'ai-msg'} onClick={() => void draftWithAi()}>
              {busy === 'ai-msg' ? <Spinner size={12} /> : <Sparkles size={13} />}
            </button>
            <textarea className="composer-desc" value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t('Description')} rows={2} aria-label={t('Description')} />
          </div>
          <button className="row u-gap-5 u-color-text-3 u-fs-12 u-p-0-2 u-text-left" onClick={() => setOptOpen((v) => !v)}>
            {optOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {t('Commit options')}
          </button>
          {optOpen && (
            <div className="composer-options">
              <div className="co-title">{t('Commit options')}</div>
              <Check label={t('Sign commit with GPG (-S)')} checked={sign} onChange={setSign} />
              <Check label={t('Add Signed-off-by trailer')} checked={signoff} onChange={setSignoff} />
              <Check label={t('Allow empty commit')} checked={allowEmpty} onChange={setAllowEmpty} />
              <Check label={t('Skip Git hooks (--no-verify)')} checked={noVerify} onChange={setNoVerify} />
              <Field label={t('Co-authors')} hint="One per line or separated by ';' — format: Name <email@example.com>. Added as Co-authored-by trailers.">
                <textarea className="textarea u-min-h-46" rows={2} value={coAuthors} onChange={(e) => setCoAuthors(e.target.value)} placeholder="Ada Lovelace <ada@example.com>" />
              </Field>
            </div>
          )}
          <div className="row u-gap-6">
            <button className="mini-btn u-flex-1 u-jc-center u-p-6-8" disabled={busy === 'compose'} onClick={() => void composeCommitsAction()}><Sparkles size={12} /> {busy === 'compose' ? t('Composing…') : t('Plan commits with AI')}</button>
            <button className="mini-btn accent u-flex-1 u-jc-center u-p-6-8" disabled={!stageable || busy === 'review'} title={t('Review staged changes with AI')} onClick={() => { setBusy('review'); void preCommitReviewAction().finally(() => setBusy('')); }}><Sparkles size={12} /> {t('Review staged with AI')}</button>
          </div>
          {inOp && op.kind !== 'bisect' ? (
            <div className="composer-actions">
              <button className="btn primary" disabled={op.conflicts.length > 0 || busy !== ''} onClick={() => void continueOp()} title={op.conflicts.length ? 'Resolve all conflicted files in the Merge Tool first' : `Finish the ${op.kind}`}><Play size={14} /> {op.conflicts.length ? `No Changes to ${op.kind === 'merge' ? 'Merge' : 'Commit'}` : `Continue ${op.kind}`}</button>
              {op.canSkip && <button className="btn sm" disabled={busy !== ''} onClick={() => void skipOp()} title={op.kind === 'rebase' ? 'Skip the commit currently being applied' : 'Skip this step'}><SkipForward size={14} /> Skip</button>}
              <button className="btn danger-outline" disabled={busy !== ''} onClick={() => void abortOp()} title="Stop and restore the repository to before this operation started"><X size={14} /> Abort {op.kind === 'merge' ? 'Merge' : op.kind === 'rebase' ? 'Rebase' : op.kind}</button>
            </div>
          ) : (
            <div className="composer-actions">
              <button className="btn primary" disabled={!canCommit} onClick={() => void doCommit(false)} title="Commit staged changes locally (Ctrl+Enter) — does not push">
                {busy === 'commit' ? <Spinner size={13} /> : <GitCommitHorizontal size={14} />}
                {amend ? t('Amend Commit') : t('Commit')}
              </button>
              <button className="btn commit-push" disabled={!canCommitPush} onClick={() => void doCommit(true)} title={commitPushBlocked || 'Commit staged changes and push the current branch (Ctrl+Shift+Enter)'}>
                {busy === 'commit-push' ? <Spinner size={13} /> : <Upload size={14} />}
                {t('Commit & Push')}
              </button>
            </div>
          )}
          {!stageable && !amend && !inOp && <div className="field-hint u-text-center">{snap.files.length ? 'Stage changes to enable the Commit button.' : 'Nothing to commit — working tree is clean.'}</div>}
          {inOp && op.conflicts.length > 0 && <div className="field-hint u-color-warning">Resolve every conflicted file and mark it resolved before continuing.</div>}
        </div>
      </div>
    </div>
  );
}
