import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check as CheckIcon,
  ChevronDown,
  ChevronUp,
  CircleDot,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  FilePlus2,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitFork,
  GitMerge,
  GitPullRequest,
  Info,
  Layers,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import { GITIGNORE_TEMPLATES, LICENSE_TEMPLATES, PROVIDER_META } from '../../shared/defaults';
import { repoWebLink, repoWebLinkFromRemotes } from '../../shared/repoUrl';
import { findLocalRepoForFullName, matchProviderRepository, prScopeFromLink, providerMatchesLink, selectHostingProvider } from '../../shared/prScope';
import type {
  AgentKind, AiComposerGroup, AiRestructureGroup, FileDiff, GitflowBranchType, GitflowConfig, GitflowStatus,
  GraphCommit, InteractiveRebaseStep, ProviderConfig, ProviderRepository, PullRequestIssueOption, PullRequestOptions,
  PullRequestProjectFieldValue, PullRequestProjectOption, PullRequestUserOption, RebasePreview, RepoSnapshot,
} from '../../shared/types';
import { DEFAULT_GITFLOW } from '../../shared/defaults';
import { activeRepo, createBranchInRepoAction, ensureAiReady, confirmAiSend, requireRepo } from '../actions';
import { Modal, Field, Check, Spinner } from './ui';
import { FolderImportModal } from './FolderImportModal';
import { GitConfigModal } from './GitConfigModal';
import { MarkdownComposer } from './MarkdownComposer';

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.trim().split('\n').slice(0, 6).join('\n')}` : ''}`;
  }
  return String(err);
}

function joinPath(dir: string, name: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : dir.includes('\\') ? '\\' : '/';
  return `${dir.replace(/[\\/]+$/, '')}${sep}${name}`;
}

function repoNameFromUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const part = clean.split(/[\\/:]/).filter(Boolean).pop() ?? 'repository';
  return part.replace(/[^A-Za-z0-9._-]+/g, '-');
}

export function CustomModalHost() {
  const modal = useApp((s) => s.customModal);
  if (!modal) return null;
  switch (modal.name) {
    case 'info': return <InfoModal data={modal.data ?? {}} />;
    case 'ai-result': return <AiResultModal data={modal.data ?? {}} />;
    case 'clone': return <CloneModal data={modal.data ?? {}} />;
    case 'init': return <InitModal />;
    case 'rebase': return <RebaseModal data={modal.data ?? {}} />;
    case 'composer': return <ComposerModal data={modal.data ?? {}} />;
    case 'new-agent': return <NewAgentModal />;
    case 'pr-create': return <PrCreateModal data={modal.data ?? {}} />;
    case 'pr-manage': return <PrManageModal data={modal.data ?? {}} />;
    case 'issue-create': return <IssueCreateModal data={modal.data ?? {}} />;
    case 'issue-edit': return <IssueEditModal data={modal.data ?? {}} />;
    case 'issue-manage': return <IssueManageModal data={modal.data ?? {}} />;
    case 'gitflow': return <GitflowModal />;
    case 'submodule-add': return <SubmoduleAddModal />;
    case 'provider-repos': return <ProviderReposModal data={modal.data ?? {}} />;
    case 'folder-import': return <FolderImportModal data={modal.data ?? {}} />;
    case 'git-config': return <GitConfigModal data={modal.data ?? {}} />;
    default: return null;
  }
}

function InfoModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const title = String(data.title ?? 'Information');
  const text = String(data.text ?? '');
  return (
    <Modal title={title} icon={<Info size={19} color="var(--accent)" />} onClose={() => s.closeCustomModal()} size="lg"
      footer={<>
        <button className="btn" onClick={() => s.closeCustomModal()}>Close</button>
        <button className="btn primary" onClick={async () => { await window.atlas.app.clipboardWrite(text); s.toast('success', 'Copied to clipboard'); }}><Copy size={13} /> Copy</button>
      </>}>
      <pre className="u-m-0 u-ws-pre-wrap u-wb-break-word u-font-mono u-fs-12 u-lh-1-6 u-bg-bg-input u-border-1-solid-border u-radius-8 u-p-12 u-select-text u-max-h-56vh u-ov-auto">{text || '(no output)'}</pre>
    </Modal>
  );
}

function AiResultModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const title = String(data.title ?? 'AI result');
  const text = String(data.text ?? '');
  const [edited, setEdited] = useState(text);
  const applyGitignore = async (): Promise<void> => {
    const repoPath = String(data.repoPath ?? '');
    if (!repoPath) return;
    const ok = await s.confirmDialog({
      title: 'Apply .gitignore suggestion?', confirmLabel: 'Write .gitignore',
      message: 'Writes the text above to .gitignore in the repository root. You can edit or revert it afterwards; nothing is staged or committed.',
      details: [repoPath],
      onConfirm: async () => {},
    });
    if (!ok) return;
    try {
      let exists = true;
      try { await window.atlas.git.invoke(repoPath, 'getFileContent', { path: '.gitignore' }); } catch { exists = false; }
      if (exists) await window.atlas.git.invoke(repoPath, 'saveFileContent', { path: '.gitignore', content: edited });
      else await window.atlas.git.invoke(repoPath, 'createFile', { path: '.gitignore', content: edited });
      s.toast('success', '.gitignore written', 'Review it in the working changes list and commit when ready.');
      s.closeCustomModal();
    } catch (err) {
      s.toast('error', 'Could not write .gitignore', (err as { message?: string }).message ?? String(err));
    }
  };
  return (
    <Modal title={title} icon={<Sparkles size={19} color="var(--accent)" />} onClose={() => s.closeCustomModal()} size="lg"
      footer={<>
        <div className="mf-spacer" />
        <span className="dim u-fs-11-5 u-mr-auto">AI output is advisory. Nothing was changed in your repository.</span>
        {data.feature === 'gitignore' && typeof data.repoPath === 'string' && <button className="btn" onClick={() => void applyGitignore()}><FilePlus2 size={13} /> Apply to .gitignore</button>}
        <button className="btn" onClick={() => s.closeCustomModal()}>Close</button>
        <button className="btn primary" onClick={async () => { await window.atlas.app.clipboardWrite(edited); s.toast('success', 'Copied AI output'); }}><Copy size={13} /> Copy</button>
      </>}>
      <div className="notice info"><Info size={15} /><span>{String(data.info ?? 'Review this response before using it. AtlasGit never applies AI suggestions to your repository automatically.')}</span></div>
      <textarea className="textarea u-min-h-300 u-font-ui u-lh-1-6 u-fs-13" value={edited} onChange={(e) => setEdited(e.target.value)} />
    </Modal>
  );
}

// ---------- Clone ----------
function CloneModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const providers = s.providers.filter((p) => PROVIDER_META[p.kind]?.category === 'hosting');
  const [tab, setTab] = useState<string>('url');
  const [dest, setDest] = useState(String(data.dest ?? ''));
  const [url, setUrl] = useState(String(data.url ?? ''));
  const [branch, setBranch] = useState('');
  const [shallow, setShallow] = useState(false);
  const [depth, setDepth] = useState(1);
  const [sparse, setSparse] = useState(false);
  const [sparsePatterns, setSparsePatterns] = useState('');
  const [filter, setFilter] = useState('');
  const [recurseSubmodules, setRecurseSubmodules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [repos, setRepos] = useState<ProviderRepository[]>([]);
  const [repoQuery, setRepoQuery] = useState('');
  const [repoLoading, setRepoLoading] = useState(false);

  useEffect(() => {
    if (tab === 'url') return;
    let cancelled = false;
    setRepoLoading(true); setError(''); setRepos([]);
    window.atlas.providers.invoke('listRepositories', { id: tab })
      .then((list) => { if (!cancelled) setRepos(list); })
      .catch((err) => { if (!cancelled) setError(errMsg(err)); })
      .finally(() => { if (!cancelled) setRepoLoading(false); });
    return () => { cancelled = true; };
  }, [tab]);

  const doClone = async (cloneUrl: string, nameHint?: string): Promise<void> => {
    if (!cloneUrl.trim()) { setError('Enter a repository URL.'); return; }
    if (!dest.trim()) { setError('Choose a destination folder.'); return; }
    const name = nameHint || repoNameFromUrl(cloneUrl);
    const targetPath = joinPath(dest.trim(), name);
    setBusy(true); setError('');
    try {
      const res = await window.atlas.git.invoke('', 'clone', {
        url: cloneUrl.trim(), targetPath, shallow, depth: shallow ? Math.max(1, depth) : undefined,
        sparse, sparsePatterns: sparse ? sparsePatterns.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean) : undefined,
        branch: branch.trim() || undefined,
        filter: filter || undefined,
        recurseSubmodules,
      });
      s.closeCustomModal();
      s.toast('success', 'Clone complete', `${res.snapshot.name} → ${res.path}`);
      await s.openRepo(res.path);
    } catch (err) {
      setError(errMsg(err));
    } finally { setBusy(false); }
  };

  const browse = async (): Promise<void> => {
    const p = await window.atlas.app.selectFolder({ title: 'Choose destination folder for clone', defaultPath: dest || undefined });
    if (p) setDest(p);
  };

  const filtered = repos.filter((r) => !repoQuery.trim() || `${r.fullName} ${r.description ?? ''}`.toLowerCase().includes(repoQuery.trim().toLowerCase()));
  const targetPreview = dest && url ? joinPath(dest, repoNameFromUrl(url)) : '';

  return (
    <Modal title="Clone a Repository" icon={<Download size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="xl"
      footer={<>
        <div className="mf-spacer" />
        {busy && <span className="dim"><Spinner size={12} /> Cloning repository… this may take a while</span>}
        <button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button>
        {tab === 'url' && <button className="btn primary" disabled={busy} onClick={() => void doClone(url)}><Download size={14} /> {busy ? 'Cloning…' : 'Clone the repo'}</button>}
      </>}>
      <div className="modal-split u-m-4-0-4">
        <div className="modal-split-side">
          <button className={tab === 'url' ? 'active' : ''} onClick={() => { setTab('url'); setError(''); }}><Cloud size={15} /> Clone with URL</button>
          {providers.map((p) => (
            <button key={p.id} className={tab === p.id ? 'active' : ''} onClick={() => { setTab(p.id); setError(''); }}>
              <GitBranch size={15} /> {p.label}
            </button>
          ))}
          {providers.length === 0 && <div className="dropdown-hint">Connect GitHub, GitLab, Bitbucket or Azure DevOps in Preferences ▸ Integrations to browse repositories here.</div>}
        </div>
        <div className="modal-split-main">
          {tab === 'url' ? (
            <>
              <div className="row"><b className="u-fs-15">Clone a Repo</b></div>
              {error && <div className="modal-error">{error}</div>}
              <Field label="Where to clone to" hint={targetPreview ? `Repository will be cloned into: ${targetPreview}` : 'Choose the parent folder. The repository folder name is derived from the URL.'}>
                <div className="row">
                  <input className="input" value={dest} onChange={(e) => setDest(e.target.value)} placeholder="C:\Users\you\source\repos" />
                  <button className="btn" type="button" onClick={() => void browse()}>Browse</button>
                </div>
              </Field>
              <Field label="URL" hint="HTTPS or SSH URL. Private repositories use your configured Git Credential Manager or SSH agent.">
                <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://github.com/owner/repository.git" autoFocus />
              </Field>
              <div className="row wrap u-gap-16">
                <Check label="Shallow Clone" checked={shallow} onChange={setShallow} />
                {shallow && <label className="row u-gap-6 u-fs-12">Depth <input className="input sm u-w-80" type="number" min={1} max={100000} value={depth} onChange={(e) => setDepth(Number(e.target.value) || 1)} /></label>}
                <Check label="Sparse Checkout" checked={sparse} onChange={setSparse} />
                <Check label="Initialize Submodules" checked={recurseSubmodules} onChange={setRecurseSubmodules} />
              </div>
              <Field label="Partial clone (optional)" hint="Blobless/treeless clones fetch file contents lazily. Older servers may ignore the filter and perform a full clone.">
                <select className="select u-max-w-320" value={filter} onChange={(e) => setFilter(e.target.value)}>
                  <option value="">Full clone (all objects)</option>
                  <option value="blob:none">Blobless (--filter=blob:none) — fastest, fetches file contents on demand</option>
                  <option value="tree:0">Treeless (--filter=tree:0) — smallest, more on-demand fetches</option>
                  <option value="blob:limit=1m">Blob limit 1 MB (--filter=blob:limit=1m)</option>
                </select>
              </Field>
              <div className="notice u-fs-11-5"><Info size={13} /><span>Partial and shallow clones have less history locally. Run <code>git fetch --unshallow</code> or a normal fetch later to download more history. Sparse patterns can be edited with <code>git sparse-checkout</code>.</span></div>
              {sparse && (
                <Field label="Sparse checkout patterns" hint="One directory/pattern per line (cone mode). Example: src, docs">
                  <textarea className="textarea" rows={2} value={sparsePatterns} onChange={(e) => setSparsePatterns(e.target.value)} placeholder="src&#10;docs" />
                </Field>
              )}
              <Field label="Branch (optional)" hint="Leave empty to use the remote's default branch.">
                <input className="input u-max-w-280" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" />
              </Field>
            </>
          ) : (
            <>
              <div className="row"><b className="u-fs-15">{providers.find((p) => p.id === tab)?.label} repositories</b><span className="grow" /><button className="mini-btn" onClick={() => { setRepoLoading(true); window.atlas.providers.invoke('listRepositories', { id: tab }).then(setRepos).catch((e) => setError(errMsg(e))).finally(() => setRepoLoading(false)); }}><RefreshCw size={12} /> Refresh</button></div>
              {error && <div className="modal-error">{error}</div>}
              <div className="commit-search u-w-100pct"><Search size={13} color="var(--text-4)" /><input value={repoQuery} onChange={(e) => setRepoQuery(e.target.value)} placeholder="Search repositories…" className="u-w-100pct" /></div>
              {repoLoading && <div className="row"><Spinner size={14} /> Loading repositories from provider…</div>}
              {!repoLoading && !error && filtered.length === 0 && <div className="left-empty">No repositories returned. Check the integration's token permissions and base URL.</div>}
              <div className="modal-list u-max-h-44vh u-ov-auto">
                {filtered.map((r) => (
                  <div key={r.id} className="provider-repo-row">
                    <div className="prr-main">
                      <div className="prr-name">{r.fullName} {r.private && <span className="badge amber">private</span>}</div>
                      <div className="prr-sub">{r.description || r.cloneUrl}</div>
                    </div>
                    <button className="mini-btn" title="Copy clone URL" onClick={async () => { await window.atlas.app.clipboardWrite(r.cloneUrl); s.toast('success', 'Copied clone URL', r.cloneUrl); }}><Copy size={12} /></button>
                    <button className="mini-btn" onClick={() => { setTab('url'); setUrl(r.cloneUrl); setBranch(''); }}>Use URL</button>
                    <button className="mini-btn accent" disabled={busy || !dest} onClick={() => void doClone(r.cloneUrl, r.name)} title={dest ? `Clone into ${joinPath(dest, r.name)}` : 'Select a destination folder on the URL tab first'}><Download size={12} /> Clone</button>
                  </div>
                ))}
              </div>
              {!dest && <div className="notice warn"><AlertTriangle size={14} /><span>Choose a destination folder on the <button className="link-btn" onClick={() => setTab('url')}>Clone with URL</button> tab before cloning from a provider.</span></div>}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

// ---------- Init ----------
function InitModal() {
  const s = useApp();
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  const [branch, setBranch] = useState(s.prefs.defaultBranch || 'main');
  const [gitignore, setGitignore] = useState('');
  const [license, setLicense] = useState('');
  const [readme, setReadme] = useState(true);
  const [lfs, setLfs] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fullPath = parent && name.trim() ? joinPath(parent, name.trim()) : '';
  const submit = async (): Promise<void> => {
    if (!name.trim()) { setError('Repository name is required.'); return; }
    if (!parent.trim()) { setError('Choose a folder to initialize the repository in.'); return; }
    setBusy(true); setError('');
    try {
      const snap = await s.initRepo({ path: fullPath, defaultBranch: branch.trim() || 'main', readme, gitignoreTemplate: gitignore || undefined, licenseTemplate: license || undefined, lfs });
      if (snap) s.closeCustomModal();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Initialize a Repository" icon={<Plus size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => void submit()}>{busy ? <Spinner size={13} /> : <GitBranch size={14} />} {busy ? 'Creating…' : 'Create Repository'}</button></>}>
      {error && <div className="modal-error">{error}</div>}
      <div className="field-grid">
        <Field label="Name *"><input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="my-project" /></Field>
        <Field label="Initialize in *">
          <div className="row"><input className="input" value={parent} onChange={(e) => setParent(e.target.value)} placeholder="C:\Users\you\source\repos" /><button className="btn" onClick={async () => { const p = await window.atlas.app.selectFolder({ title: 'Choose parent folder', defaultPath: parent || undefined }); if (p) setParent(p); }}>Browse</button></div>
        </Field>
        <Field label="Full path" className="span2"><input className="input u-color-text-3" value={fullPath || '(choose a name and folder)'} readOnly /></Field>
        <Field label="Initial branch name" hint="Branch name passed to git init -b."><input className="input" value={branch} onChange={(e) => setBranch(e.target.value)} /></Field>
        <Field label="gitignore Template (optional)"><select className="select" value={gitignore} onChange={(e) => setGitignore(e.target.value)}><option value="">None</option>{Object.keys(GITIGNORE_TEMPLATES).map((k) => <option key={k} value={k}>{k}</option>)}</select></Field>
        <Field label="License (optional)"><select className="select" value={license} onChange={(e) => setLicense(e.target.value)}><option value="">None</option>{Object.keys(LICENSE_TEMPLATES).map((k) => <option key={k} value={k}>{k}</option>)}</select></Field>
        <div className="stack sm u-pt-22">
          <Check label="Create an initial README.md and initial commit if identity is configured" checked={readme} onChange={setReadme} />
          <Check label="Initialize with Git LFS (git lfs install --local)" checked={lfs} onChange={setLfs} />
        </div>
      </div>
      <div className="notice"><Info size={14} /><span>AtlasGit runs <code>git init -b {branch || 'main'}</code> in the folder above. If you selected README, .gitignore or a license and Git has an author identity, it creates an initial commit.</span></div>
    </Modal>
  );
}

const REBASE_ACTIONS: { value: InteractiveRebaseStep['action']; label: string; hint: string }[] = [
  { value: 'pick', label: 'Keep commit (pick)', hint: 'Replay this commit as-is.' },
  { value: 'reword', label: 'Keep, edit message (reword)', hint: 'Replay the changes and give the commit a new message.' },
  { value: 'edit', label: 'Pause here to edit files (edit)', hint: 'Stop after this commit so you can change files, then continue.' },
  { value: 'squash', label: 'Combine with previous — keep both messages (squash)', hint: 'Merge this commit into the one before it and combine their messages.' },
  { value: 'fixup', label: 'Fold into previous — drop this message (fixup)', hint: 'Merge this commit into the one before it, keeping only the earlier message.' },
  { value: 'drop', label: 'Remove this commit (drop)', hint: 'Leave this commit out of the revised branch.' },
];

// ---------- Rebase (guided preview + interactive plan) ----------
function RebaseModal({ data }: { data: Record<string, unknown> }) {
  const isPlan = data.mode === 'plan';
  return isPlan ? <InteractiveRebaseModal data={data} /> : <RebaseWizardModal data={data} />;
}

function RebaseWizardModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const a = requireRepo();
  const currentBranch = a?.snap.head.branch ?? '';
  const otherBranches = useMemo<{ name: string; remote?: string }[]>(() => {
    if (!a) return [];
    const locals = a.snap.branches.filter((b) => !b.isRemote && !b.isCurrent).map((b) => ({ name: b.name }));
    const remotes = a.snap.branches.filter((b) => b.isRemote).map((b) => ({ name: b.name, remote: b.remote }));
    return [...locals, ...remotes];
  }, [a?.snap.branches]);
  const initialTarget = useMemo(() => {
    const requested = String(data.target ?? '').trim();
    if (requested) return requested;
    const names = otherBranches.map((b) => b.name);
    for (const preferred of ['main', 'master', 'develop']) {
      if (names.includes(preferred) && preferred !== currentBranch) return preferred;
    }
    return otherBranches[0]?.name ?? '';
  }, [data.target, otherBranches, currentBranch]);
  const [target, setTarget] = useState(initialTarget);
  const [preview, setPreview] = useState<RebasePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [interactive, setInteractive] = useState(false);

  useEffect(() => {
    if (!a) return;
    if (!target) { setPreview(null); setLoading(false); return; }
    let cancelled = false;
    setLoading(true); setError(''); setPreview(null);
    window.atlas.git.invoke(a.repoPath, 'getRebasePreview', { target })
      .then((res) => { if (!cancelled) setPreview(res); })
      .catch((err) => { if (!cancelled) { setError(errMsg(err)); setPreview(null); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [target, a?.repoPath]);

  if (!a) return null;

  const detached = preview ? !preview.currentBranch : a.snap.head.type !== 'branch';
  const canRun = Boolean(preview && target && !preview.alreadyUpToDate && !detached && !loading && !busy);
  const showInteractive = Boolean(preview && preview.totalSteps > 0 && !preview.alreadyUpToDate && !preview.fastForward);

  const start = async (): Promise<void> => {
    if (!preview || !canRun) return;
    if (interactive && showInteractive) {
      s.openCustomModal('rebase', {
        mode: 'plan', upstream: preview.planUpstream, onto: preview.targetSha, targetLabel: target,
      });
      return;
    }
    setBusy('run'); setError('');
    try {
      const snap = await s.git(a.repoPath, 'rebase', { onto: preview.targetSha }, { silent: true });
      s.closeCustomModal();
      if (snap.operation.kind === 'rebase') {
        const first = snap.operation.conflicts[0];
        if (first) s.openConflict(a.repoPath, first);
        s.toast('warning', 'Revise paused — resolve the conflicts', `${snap.operation.conflicts.length} conflicted file(s). Compare Current, Base and Incoming in the Merge Tool, then click Continue or Abort. Nothing is lost if you abort.`);
      } else {
        s.toast('success', 'Branch revised on top of ' + target, `${preview.currentBranch} now contains the same changes in a straight line over ${target}.`);
      }
    } catch (err) {
      setError(errMsg(err));
    } finally { setBusy(''); }
  };

  return (
    <Modal title="Revise on Top of Another Branch" icon={<GitMerge size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="xl"
      footer={<>
        <span className="dim u-fs-11-5 u-mr-auto">This rewrites the commit history of <b>{(preview?.currentBranch ?? currentBranch) || 'the current branch'}</b> only. The target branch is not changed.</span>
        <button className="btn" disabled={Boolean(busy)} onClick={() => s.closeCustomModal()}>Cancel</button>
        <button className="btn primary" disabled={!canRun} onClick={() => void start()}>
          {busy ? <Spinner size={13} /> : interactive && showInteractive ? <SlidersHorizontal size={14} /> : <Play size={14} />}
          {busy ? 'Revising…' : interactive && showInteractive ? 'Review Commits & Revise' : 'Revise on Top'}
        </button>
      </>}>
      <div className="notice info">
        <Info size={15} />
        <span>
          Think of this as moving your work to start from a newer starting point: your commits from <b>{currentBranch || 'the current branch'}</b> are replayed
          on top of <b>{target || 'the target branch'}</b>. Your changes stay the same, but the branch history becomes a clean straight line.
        </span>
      </div>
      {error && <div className="modal-error u-ws-pre-wrap">{error}</div>}
      <Field label="Put my commits on top of" hint="Choose the branch whose latest version should become the new base of your branch.">
        <select className="select" value={target} onChange={(e) => setTarget(e.target.value)} disabled={Boolean(busy)}>
          {!target && <option value="">Choose a branch…</option>}
          {target && !otherBranches.some((b) => b.name === target) && <option value={target}>{target}</option>}
          {otherBranches.filter((b) => !b.remote).length > 0 && (
            <optgroup label="Local branches">
              {otherBranches.filter((b) => !b.remote).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            </optgroup>
          )}
          {otherBranches.filter((b) => b.remote).length > 0 && (
            <optgroup label="Remote-tracking branches">
              {otherBranches.filter((b) => b.remote).map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
            </optgroup>
          )}
        </select>
      </Field>
      {otherBranches.length === 0 && (
        <div className="notice warn"><AlertTriangle size={15} /><span>There is no other branch to put your work on top of. Create another branch first, then come back to this wizard.</span></div>
      )}
      {detached && (
        <div className="notice warn"><AlertTriangle size={15} /><span>HEAD is detached. Check out the branch you want to revise, then run this wizard again.</span></div>
      )}
      {loading && <div className="row u-p-6-2"><Spinner size={14} /> Checking what will be replayed…</div>}
      {preview && !loading && (
        <div className="stack sm">
          {preview.alreadyUpToDate ? (
            <div className="notice"><Info size={15} /><span><b>Nothing to move.</b> {preview.currentBranch ?? 'Your branch'} already contains {target} — no history needs to change.</span></div>
          ) : preview.fastForward ? (
            <div className="notice info"><Info size={15} /><span><b>Fast-forward:</b> your branch has no local-only commits, so it can simply move forward to <b>{target}</b>.</span></div>
          ) : (
            <>
              <div className="row wrap u-gap-6">
                <span className="badge blue"><GitBranch size={11} /> {preview.currentBranch ?? 'current'}</span>
                <span className="dim">→ on top of →</span>
                <span className="badge green"><GitBranch size={11} /> {target}</span>
                <span className="badge">{preview.totalSteps}{preview.truncated ? '+' : ''} commit{preview.totalSteps === 1 ? '' : 's'} to replay</span>
              </div>
              {preview.conflictCheck === 'checked' && preview.predictedConflicts.length > 0 && (
                <div className="notice warn">
                  <AlertTriangle size={15} />
                  <span>
                    <b>Heads-up: these files may conflict:</b> {preview.predictedConflicts.join(', ')}.{' '}
                    You can still continue — if conflicts happen, the Merge Tool opens with Current, Base and Incoming side by side, plain-language suggestions, and Abort is always available.
                  </span>
                </div>
              )}
              {preview.conflictCheck === 'checked' && preview.predictedConflicts.length === 0 && (
                <div className="notice u-bc-color-mix-in-srgb-success-35pct-border">
                  <CheckIcon size={15} color="var(--success)" />
                  <span>No overlapping changes predicted between your commits and <b>{target}</b>. (Git will still pause safely if any conflict appears.)</span>
                </div>
              )}
              {preview.warnings.map((w, i) => (
                <div key={i} className="notice warn"><AlertTriangle size={14} /><span>{w}</span></div>
              ))}
              <div className="mli-sub u-mt-2">Commits that will be replayed, oldest first:</div>
              <div className="modal-list u-max-h-28vh u-ov-auto u-border-1-solid-border u-radius-8 u-p-4">
                {preview.steps.map((st, i) => (
                  <div key={st.sha} className="modal-list-item u-p-5-7">
                    <span className="dim mono u-fs-10-5 u-w-22">{i + 1}</span>
                    <span className="mono dim u-fs-11">{shortSha(st.sha)}</span>
                    <div className="mli-main">
                      <span className="u-fs-12-5">{st.subject || '(no commit message)'}</span>
                      <div className="mli-sub">{st.author}{st.date ? ` · ${new Date(st.date).toLocaleDateString()}` : ''}</div>
                    </div>
                  </div>
                ))}
              </div>
              {showInteractive && (
                <label className="checkbox u-ai-flex-start u-mt-2">
                  <input type="checkbox" checked={interactive} onChange={(e) => setInteractive(e.target.checked)} />
                  <span>
                    <b>Step through every commit before the plan runs (interactive mode)</b>
                    <span className="field-hint u-d-block">Open a preview where you can reorder commits, squash them together, reword messages, pause to edit files, or remove a commit before anything changes.</span>
                  </span>
                </label>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function InteractiveRebaseModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const a = requireRepo();
  const upstream = String(data.upstream ?? '');
  const onto = String(data.onto ?? '').trim();
  const targetLabel = String(data.targetLabel ?? '').trim();
  const [steps, setSteps] = useState<InteractiveRebaseStep[]>([]);
  const [orig, setOrig] = useState<Record<string, { subject: string; author: string; date: string }>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!a) { setLoading(false); setError('No active repository.'); return; }
    if (!upstream) { setLoading(false); setError('No starting commit was selected for the rebase.'); return; }
    let cancelled = false;
    setLoading(true); setError('');
    window.atlas.git.invoke(a.repoPath, 'getInteractiveRebasePlan', { upstream, ...(onto ? { onto } : {}) })
      .then((plan) => {
        if (cancelled) return;
        setSteps(plan.steps.map((st) => ({ sha: st.sha, action: 'pick' as const })));
        const map: Record<string, { subject: string; author: string; date: string }> = {};
        for (const st of plan.steps) map[st.sha] = { subject: st.subject, author: st.author, date: st.date };
        setOrig(map);
      })
      .catch((err) => { if (!cancelled) setError(errMsg(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [upstream, onto, a?.repoPath]);

  const move = (idx: number, dir: -1 | 1): void => {
    const to = idx + dir;
    if (to < 0 || to >= steps.length) return;
    setSteps((cur) => { const next = [...cur]; [next[idx], next[to]] = [next[to], next[idx]]; return next; });
  };
  const update = (idx: number, patch: Partial<InteractiveRebaseStep>): void => setSteps((cur) => cur.map((st, i) => (i === idx ? { ...st, ...patch } : st)));

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const st of steps) c[st.action] = (c[st.action] ?? 0) + 1;
    return c;
  }, [steps]);
  const keptCount = steps.filter((x) => x.action !== 'drop').length;

  const run = async (): Promise<void> => {
    if (!a) return;
    if (!steps.length) { setError('There are no commits in this plan.'); return; }
    if (steps.every((st) => st.action === 'drop')) { setError('At least one commit must be kept. Use Abort/Cancel if you want to discard the whole operation.'); return; }
    if (steps[0].action === 'squash' || steps[0].action === 'fixup') {
      setError('The first commit cannot be combined with a previous commit. Choose Keep for the first commit, or move another commit above it.');
      return;
    }
    const missingMsg = steps.find((st) => st.action === 'reword' && !String(st.message ?? '').trim() && !orig[st.sha]?.subject);
    if (missingMsg) { setError('Reworded commits need a message. Enter a new message or change the action back to Keep.'); return; }
    setBusy(true); setError('');
    try {
      const res = await s.git(a.repoPath, 'runInteractiveRebase', { upstream, ...(onto ? { onto } : {}), steps }, { silent: true });
      s.closeCustomModal();
      if (res.operation.kind === 'rebase') {
        const first = res.operation.conflicts[0];
        if (first) s.openConflict(a.repoPath, first);
        s.toast('warning', 'Revise paused — resolve the conflicts', 'Compare Current, Base and Incoming in the Merge Tool (or Continue after an edit stop), then click Continue rebase or Abort.');
      } else {
        s.toast('success', 'Revision complete', `${keptCount} commit${keptCount === 1 ? '' : 's'} kept in the new order.`);
      }
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  return (
    <Modal title="Review Commits Before Revising" icon={<SlidersHorizontal size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="xl"
      footer={<>
        <span className="dim u-fs-11-5 u-mr-auto">
          Commits are applied from top to bottom. Reordering or removing changes commit hashes; you can Abort or Undo if needed.
        </span>
        <button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button>
        <button className="btn primary" disabled={busy || loading || steps.length === 0} onClick={() => void run()}>
          {busy ? <Spinner size={13} /> : <Play size={14} />} {busy ? 'Revising…' : 'Apply Revision'}
        </button>
      </>}>
      {a && (
        <div className="modal-desc">
          {onto
            ? <>These commits from <b>{a.snap.head.branch ?? 'the current branch'}</b> will be replayed on top of <b>{targetLabel || shortSha(onto)}</b>.</>
            : <>Commits after <code className="chip mono">{upstream.length > 12 ? shortSha(upstream) : upstream}</code> on <b>{a.snap.head.branch ?? 'HEAD'}</b> will be replayed in the order below.</>}
          {' '}Use the arrows to reorder, pick an action for each commit, and optionally write a new message for a reworded commit.
        </div>
      )}
      {loading && <div className="row"><Spinner size={15} /> Loading commits…</div>}
      {error && <div className="modal-error u-ws-pre-wrap">{error}</div>}
      {!loading && steps.length > 0 && (
        <div className="row wrap u-gap-6 u-mb-6">
          <span className="badge">{steps.length} commit{steps.length === 1 ? '' : 's'}</span>
          {counts.pick > 0 && <span className="badge blue">{counts.pick} kept</span>}
          {counts.reword > 0 && <span className="badge blue">{counts.reword} reworded</span>}
          {counts.edit > 0 && <span className="badge amber">{counts.edit} pause</span>}
          {(counts.squash ?? 0) + (counts.fixup ?? 0) > 0 && <span className="badge purple">{(counts.squash ?? 0) + (counts.fixup ?? 0)} combined</span>}
          {counts.drop > 0 && <span className="badge red">{counts.drop} removed</span>}
        </div>
      )}
      {!loading && (
        <div className="modal-list u-max-h-50vh u-ov-auto">
          {steps.length === 0 && <div className="left-empty">No commits are available after the selected base commit.</div>}
          {steps.map((st, i) => {
            const meta = orig[st.sha];
            const actionMeta = REBASE_ACTIONS.find((x) => x.value === st.action);
            const combineInvalid = i === 0 && (st.action === 'squash' || st.action === 'fixup');
            return (
              <div key={st.sha} className="modal-list-item" style={{ alignItems: 'flex-start', opacity: st.action === 'drop' ? 0.62 : 1, flexWrap: 'wrap' }}>
                <div className="row u-fd-column u-gap-2 u-mt-2">
                  <button className="icon-btn xs" title="Move earlier (applied sooner)" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={13} /></button>
                  <button className="icon-btn xs" title="Move later (applied after next commit)" disabled={i === steps.length - 1} onClick={() => move(i, 1)}><ArrowDown size={13} /></button>
                </div>
                <div className="mli-main u-min-w-220">
                  <div className="row u-gap-7">
                    <span className="dim mono u-fs-10-5">{i + 1}</span>
                    <span className="mono dim u-fs-11">{shortSha(st.sha)}</span>
                    <b className="u-fs-12-5">{meta?.subject ?? shortSha(st.sha)}</b>
                    {st.action === 'drop' && <span className="badge red">will be removed</span>}
                  </div>
                  <div className="mli-sub">{meta?.author} · {meta?.date ? new Date(meta.date).toLocaleString() : ''}</div>
                  {st.action === 'reword' && (
                    <textarea className="textarea u-mt-6 u-min-h-58 u-fs-12" rows={2} placeholder={`New commit message (summary + optional body). Leave empty to keep: ${meta?.subject ?? 'original message'}`} value={st.message ?? ''} onChange={(e) => update(i, { message: e.target.value })} />
                  )}
                  {actionMeta && (
                    <div className="mli-sub" style={{ color: combineInvalid ? 'var(--danger)' : 'var(--text-3)' }}>
                      {combineInvalid ? 'Cannot combine the first commit with a previous one — choose Keep or reorder.' : actionMeta.hint}
                    </div>
                  )}
                </div>
                <select className="select u-w-290 u-flex-none u-p-5-24-5-8 u-fs-11-5" value={st.action} onChange={(e) => update(i, { action: e.target.value as InteractiveRebaseStep['action'] })}>
                  {REBASE_ACTIONS.map((opt) => {
                    const disabled = i === 0 && (opt.value === 'squash' || opt.value === 'fixup');
                    return <option key={opt.value} value={opt.value} disabled={disabled}>{opt.label}</option>;
                  })}
                </select>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

// ---------- AI composer ----------
function ComposerModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const repoPath = String(data.repoPath ?? '');
  const recompose = data.mode === 'recompose';
  const initial = (Array.isArray(data.groups) ? data.groups : []) as (AiComposerGroup | AiRestructureGroup)[];
  type Draft = { title: string; message: string; description?: string; files: string[]; shas: string[]; include: boolean };
  const [groups, setGroups] = useState<Draft[]>(initial.map((g) => ({
    title: g.title, message: g.message, description: g.description,
    files: 'files' in g ? [...g.files] : [], shas: 'shas' in g ? [...g.shas] : [], include: true,
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(0);
  const move = (i: number, dir: -1 | 1): void => {
    setGroups((cur) => {
      const j = i + dir;
      if (j < 0 || j >= cur.length) return cur;
      const next = [...cur];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  };
  const apply = async (): Promise<void> => {
    setError('');
    if (recompose) {
      if (!groups.length) { setError('There are no recompose groups to apply.'); return; }
      if (groups.some((g) => !g.message.trim())) { setError('Every commit group needs a commit message.'); return; }
      setBusy(true);
      try {
        const res = await window.atlas.ai.invoke('recomposeApply', {
          repoPath, shas: Array.isArray(data.shas) ? data.shas as string[] : [],
          groups: groups.map((g) => ({ title: g.title, message: g.message.trim(), description: g.description?.trim() || undefined, shas: g.shas })),
        });
        await s.refreshRepo(repoPath);
        window.dispatchEvent(new CustomEvent('atlas:clear-commit-selection'));
        s.closeCustomModal();
        if (res.paused) s.toast('warning', 'Restructure paused with conflicts', 'Resolve conflicts in the Merge Tool, stage resolved files, then use Continue or Abort on the in-progress rebase.');
        else s.toast('success', `History rewritten into ${groups.length} commit${groups.length === 1 ? '' : 's'}`, 'Git replayed the approved plan; combined commits preserve other authors as co-authors.');
      } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
      return;
    }
    const chosen = groups.filter((g) => g.include && g.files.length > 0);
    if (!chosen.length) { setError('Select at least one commit group.'); return; }
    setBusy(true); setError(''); setDone(0);
    try {
      for (const g of chosen) {
        if (!g.message.trim()) throw new Error('Every selected group needs a commit message.');
        await window.atlas.ai.invoke('applyComposerBucket', { repoPath, files: g.files, message: g.message.trim(), description: g.description?.trim() || undefined });
        setDone((n) => n + 1);
      }
      await s.refreshRepo(repoPath);
      s.closeCustomModal();
      s.toast('success', `Created ${chosen.length} commit${chosen.length > 1 ? 's' : ''}`, 'AI planned the groups; you approved and AtlasGit created each commit with Git.');
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };
  return (
    <Modal title={recompose ? 'Restructure commits with AI' : 'Plan commits with AI'} icon={<Sparkles size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<>
        <span className="dim u-fs-11-5 u-mr-auto">{recompose ? 'Your branch is unchanged until you approve. Commits are replayed with Git; AI never edits code.' : 'Commits are only created after you approve this plan.'}</span>
        <button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button>
        <button className="btn primary" disabled={busy || (!recompose && groups.every((g) => !g.include))} onClick={() => void apply()}>{busy ? <Spinner size={13} /> : recompose ? <Sparkles size={14} /> : <GitCommitHorizontal size={14} />} {busy ? (recompose ? 'Rewriting history?' : `Committing ${done + 1} of ${groups.filter((g) => g.include).length}?`) : recompose ? `Approve & Rewrite ${groups.length} Commit${groups.length === 1 ? '' : 's'}` : `Approve & Create ${groups.filter((g) => g.include).length} Commit${groups.filter((g) => g.include).length === 1 ? '' : 's'}`}</button>
      </>}>
      <div className="notice info"><Sparkles size={15} /><span>{recompose ? 'AI proposed a cleaner structure for the selected commits (order, groups/squashes and messages). Review and edit; reorder groups with the arrows. When you approve, Git interactive rebase replays this plan; authors from combined commits are added as co-authors. This rewrites history and is never pushed automatically.' : 'AI proposed these logical commit groups from your working changes. Edit messages, uncheck groups to skip them, then approve. Each group stages its files and runs a real git commit.'}</span></div>
      {error && <div className="modal-error u-ws-pre-wrap">{error}</div>}
      <div className="modal-list u-max-h-54vh u-ov-auto">
        {groups.map((g, i) => (
          <div key={i} className="modal-list-item" style={{ alignItems: 'flex-start', flexDirection: 'column', opacity: g.include ? 1 : 0.55 }}>
            <div className="row u-w-100pct u-gap-6">
              {recompose && <div className="row u-fd-column u-gap-2">
                <button className="icon-btn xs" title="Move earlier (applied sooner)" disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUp size={12} /></button>
                <button className="icon-btn xs" title="Move later" disabled={busy || i === groups.length - 1} onClick={() => move(i, 1)}><ArrowDown size={12} /></button>
              </div>}
              {!recompose && <Check label={<b>{g.title}</b>} checked={g.include} onChange={(v) => setGroups((cur) => cur.map((x, xi) => xi === i ? { ...x, include: v } : x))} />}
              {recompose && <b className="u-fs-12-5">{g.title}</b>}
              <span className="grow" />
              {recompose ? <span className="badge blue">{g.shas.length} commit{g.shas.length === 1 ? '' : 's'}</span> : <span className="badge">{g.files.length} file{g.files.length === 1 ? '' : 's'}</span>}
            </div>
            {recompose && <Field label="Group label"><input className="input" value={g.title} onChange={(e) => setGroups((cur) => cur.map((x, xi) => xi === i ? { ...x, title: e.target.value } : x))} /></Field>}
            <Field label="Commit summary"><input className="input" value={g.message} onChange={(e) => setGroups((cur) => cur.map((x, xi) => xi === i ? { ...x, message: e.target.value } : x))} /></Field>
            <Field label="Description (optional)"><textarea className="textarea u-min-h-44" rows={2} value={g.description ?? ''} onChange={(e) => setGroups((cur) => cur.map((x, xi) => xi === i ? { ...x, description: e.target.value } : x))} /></Field>
            {recompose && <div className="row wrap u-gap-4">{g.shas.map((sha) => <span key={sha} className="chip mono u-fs-10-5" title={sha}>{shortSha(sha)}</span>)}</div>}
            {!recompose && <div className="row wrap u-gap-4">{g.files.map((f) => <span key={f} className="chip mono u-fs-10-5">{f}</span>)}</div>}
          </div>
        ))}
      </div>
    </Modal>
  );
}

// ---------- New Agent Run ----------
function NewAgentModal() {
  const s = useApp();
  const a = requireRepo();
  const detections = s.agentDetections;
  const defaultAgent = (s.prefs.defaultCodingAgent || 'claude') as AgentKind;
  const [branch, setBranch] = useState(`${a?.snap.head.branch ?? 'main'}-1`);
  const [base, setBase] = useState(a?.snap.head.branch ?? s.prefs.defaultBranch ?? 'main');
  const [agent, setAgent] = useState<AgentKind>(defaultAgent);
  const [customCmd, setCustomCmd] = useState(s.prefs.customCodingAgentCommand);
  const [setup, setSetup] = useState(s.prefs.setupCommands.join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const selected = detections.find((d) => d.kind === agent);
  const selectedMissing = agent !== 'custom' && Boolean(selected && !selected.installed);
  const localBranches = a?.snap.branches.filter((b) => !b.isRemote) ?? [];

  useEffect(() => { if (!detections.length) void s.refreshAgents(); }, []);

  const start = async (): Promise<void> => {
    if (!a) return;
    if (!branch.trim()) { setError('Branch name is required.'); return; }
    const det = detections.find((d) => d.kind === agent);
    if (agent !== 'custom' && det && !det.installed) { setError(`${det.label} is not installed. ${det.installHint}`); return; }
    if (agent === 'custom' && !customCmd.trim()) { setError('Enter a custom coding agent command.'); return; }
    setBusy(true); setError('');
    try {
      const sess = await window.atlas.agents.invoke('createSession', {
        repoPath: a.repoPath, branch: branch.trim(), baseBranch: base, agentKind: agent,
        customCommand: agent === 'custom' ? customCmd.trim() : undefined,
        setupCommands: setup.split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
      });
      s.updateAgentSession(sess);
      s.setLeftMode('agents'); s.updateLayout({ leftCollapsed: false });
      s.setTerminal(true, sess.id);
      s.closeCustomModal();
      s.toast('success', 'Agent run started', `${sess.agentLabel} on ${sess.branch} in its own worktree`);
      void s.refreshAgents();
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  return (
    <Modal title="New Agent Run" icon={<Zap size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="md"
      footer={<>
        <div className="mf-spacer" />
        <button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button>
        <button className="btn primary" disabled={busy || !a || selectedMissing || (agent === 'custom' && !customCmd.trim())} onClick={() => void start()}>{busy ? <Spinner size={13} /> : <Play size={14} />} {busy ? 'Preparing worktree…' : 'Start run'}</button>
      </>}>
      {!a && <div className="notice error"><AlertTriangle size={14} /><span>Open a repository first.</span></div>}
      {error && <div className="modal-error">{error}</div>}
      <Field label="Branch name" hint="A new local branch is created for this agent run in a dedicated worktree.">
        <input className="input" autoFocus value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="feature/agent-task" />
      </Field>
      <Field label="Base branch">
        <select className="select" value={base} onChange={(e) => setBase(e.target.value)}>
          {!localBranches.some((b) => b.name === base) && <option value={base}>{base}</option>}
          {localBranches.map((b) => <option key={b.ref} value={b.name}>{b.name}{b.isCurrent ? ' (current)' : ''}</option>)}
        </select>
      </Field>
      <Field label="Coding agent">
        <select className="select" value={agent} onChange={(e) => { setAgent(e.target.value as AgentKind); setError(''); }}>
          {detections.map((d) => <option key={d.kind} value={d.kind}>{d.label}{d.installed ? (d.version ? ` — ${d.version.slice(0, 36)}` : ' — detected') : ' — not installed'}</option>)}
        </select>
      </Field>
      {selected && selectedMissing && (
        <div className="notice warn">
          <AlertTriangle size={15} />
          <span><b>{selected.label}</b> was not found on PATH. {selected.installHint} Install it, or choose another detected agent. <button className="link-btn" onClick={() => { s.closeCustomModal(); s.setPreferencesOpen(true, 'Tools & Agents'); }}>Tools & Agents settings</button></span>
        </div>
      )}
      {agent !== 'custom' && selected?.installed && <div className="field-hint u-mt-neg-5"><CheckIcon size={11} /> Detected at <code>{selected.executable}</code>{selected.version ? ` · ${selected.version}` : ''}</div>}
      {agent === 'custom' && (
        <Field label="Custom agent command" hint="Full command line executed inside the run terminal, e.g. my-agent --stdio">
          <input className="input" value={customCmd} onChange={(e) => setCustomCmd(e.target.value)} placeholder="my-agent --interactive" />
        </Field>
      )}
      <Field label="Worktree setup commands" hint="One shell command per line. Run in the new worktree before the agent starts (dependencies, env copies, builds). Empty lines are ignored. Saved in Preferences ▸ Tools & Agents.">
        <textarea className="textarea" rows={3} value={setup} onChange={(e) => setSetup(e.target.value)} placeholder="npm install&#10;copy .env.example .env" />
      </Field>
      <div className="notice"><Info size={14} /><span>AtlasGit creates a real Git worktree, starts the agent in an independent PTY terminal and keeps the terminal alive while you switch tabs. No PTY input is sent automatically.</span></div>
    </Modal>
  );
}

void SlidersHorizontal;

const EMPTY_PR_OPTIONS: PullRequestOptions = {
  users: [], labels: [], milestones: [], projects: [], issues: [],
  teams: [], suggestedReviewers: [], templates: [], projectsError: null,
};

interface PrCreateDraftState {
  title: string;
  description: string;
  source: string;
  target: string;
  reviewers: string[];
  teamReviewers: string[];
  assignees: string[];
  labels: string[];
  milestone: string;
  projects: string[];
  linkedIssues: string[];
  draft: boolean;
  maintainerCanModify: boolean;
  headRepo: string;
  selectedTemplate: string;
  previousTemplateBody: string;
  projectColumns: Record<string, string>;
  projectFieldValues: Record<string, string>;
  preparedBranch: string;
  newBranchName: string;
}

const PR_CREATE_DRAFTS = new Map<string, PrCreateDraftState>();

interface PickOption { value: string; label: string; hint?: string; color?: string }

function MultiPick({ options, value, onChange, placeholder, emptyHint, loading = false, remoteSearch }: {
  options: PickOption[];
  value: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  emptyHint?: string;
  loading?: boolean;
  remoteSearch?: (query: string, page?: number) => Promise<PickOption[]>;
}) {
  const [query, setQuery] = useState('');
  const [remoteResults, setRemoteResults] = useState<PickOption[]>([]);
  const [remoteBusy, setRemoteBusy] = useState(false);
  const [remoteError, setRemoteError] = useState('');
  const [remotePage, setRemotePage] = useState(1);
  const [remoteHasMore, setRemoteHasMore] = useState(false);
  const mergedOptions = useMemo(() => {
    const map = new Map<string, PickOption>();
    for (const o of [...options, ...remoteResults]) {
      if (!o.value) continue;
      if (!map.has(o.value)) map.set(o.value, o);
    }
    return [...map.values()];
  }, [options, remoteResults]);
  if (loading) return <div className="row dim u-fs-12"><Spinner size={12} /> Loading choices…</div>;
  const canRemote = Boolean(remoteSearch);
  if (options.length === 0 && !canRemote) {
    return (
      <>
        <input
          className="input"
          value={value.join(', ')}
          onChange={(e) => onChange(e.target.value.split(',').map((x) => x.trim()).filter(Boolean))}
          placeholder={placeholder ?? 'Comma-separated values'}
        />
        {emptyHint && <div className="field-hint">{emptyHint}</div>}
      </>
    );
  }
  const runRemote = async (page = 1): Promise<void> => {
    if (!remoteSearch) return;
    setRemoteBusy(true); setRemoteError('');
    try {
      const results = await remoteSearch(query.trim(), page);
      setRemoteResults((prev) => (page > 1 ? [...prev, ...results] : results));
      setRemotePage(page);
      setRemoteHasMore(results.length >= 50);
    } catch (err) {
      setRemoteError(errMsg(err));
    } finally { setRemoteBusy(false); }
  };
  const needle = query.trim().toLowerCase();
  const shown = mergedOptions.filter((o) => !needle || `${o.label} ${o.hint ?? ''} ${o.value}`.toLowerCase().includes(needle));
  const toggle = (v: string): void => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div className="pr-pick">
      {(mergedOptions.length > 6 || canRemote) && (
        <div className="row u-gap-4">
          <input
            className="input sm u-flex-1" value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={canRemote ? 'Filter or search provider choices…' : 'Filter choices…'}
            onKeyDown={(e) => { if (e.key === 'Enter' && canRemote) { e.preventDefault(); void runRemote(); } }}
          />
          {canRemote && (
            <button type="button" className="mini-btn" disabled={remoteBusy} onClick={() => void runRemote()} title="Search choices on the provider">
              {remoteBusy ? <Spinner size={11} /> : <Search size={11} />} Search provider
            </button>
          )}
        </div>
      )}
      {remoteError && <div className="field-error">{remoteError}</div>}
      {canRemote && remoteResults.length > 0 && (
        <div className="row u-gap-4 u-mt-4">
          <span className="field-hint grow">Loaded {remoteResults.length} provider result(s) (up to page {remotePage}).</span>
          {remoteHasMore && (
            <button type="button" className="mini-btn" disabled={remoteBusy} onClick={() => void runRemote(remotePage + 1)} title="Load the next provider page for this search">
              {remoteBusy ? <Spinner size={11} /> : <Search size={11} />} Load more results
            </button>
          )}
        </div>
      )}
      <div className="pr-pick-list">
        {shown.length === 0 && <div className="field-hint">{canRemote && query.trim() ? 'Press Search provider to search the server, or adjust the filter.' : 'No matching choices.'}</div>}
        {shown.map((o) => (
          <label key={o.value} className="checkbox pr-pick-row" title={o.hint || o.label}>
            <input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)} />
            {o.color && <span className="pr-label-dot" style={{ background: o.color.startsWith('#') ? o.color : `#${o.color}` }} />}
            <span className="u-flex-1">{o.label}</span>
          </label>
        ))}
      </div>
      {value.length > 0 && (
        <div className="row wrap u-gap-4 u-mt-4">
          {value.map((v) => (
            <button key={v} type="button" className="chip" title="Remove selection" onClick={() => toggle(v)}>{v} <X size={10} /></button>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- PR create ----------
function PrCreateModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const active = activeRepo();
  const hostingProviders = useMemo(() => s.providers.filter((p) => PROVIDER_META[p.kind]?.category === 'hosting'), [s.providers]);
  const initialRepoPath = String(data.repoPath ?? '') || active?.repoPath || s.knownRepos.find((r) => !r.missing)?.path || '';
  const initialStoredSnap = initialRepoPath ? s.repoStates[initialRepoPath] : undefined;
  const initialSnap = initialStoredSnap ?? (active && active.repoPath === initialRepoPath ? active.snap : null);
  const initialKnown = s.knownRepos.find((r) => r.path.toLowerCase() === initialRepoPath.toLowerCase());
  const initialLink = (initialSnap?.remotes?.length ? repoWebLinkFromRemotes(initialSnap.remotes) : null) ?? repoWebLink(initialKnown?.remoteUrl);
  const initialScope = prScopeFromLink(initialLink);
  const explicitProviderId = String(data.providerId ?? '');
  const explicitRepoName = String(data.repoFullName ?? '');
  const initialProvider = selectHostingProvider(hostingProviders, { explicitId: explicitProviderId, link: initialLink });
  const initialProviderId = initialProvider?.id ?? '';
  const initialRepoFull = explicitRepoName || (initialScope && providerMatchesLink(initialProvider, initialLink) ? initialScope.repoFullName : '');

  const [providerId, setProviderId] = useState(initialProviderId);
  const [repos, setRepos] = useState<ProviderRepository[]>([]);
  const [repoFull, setRepoFull] = useState(initialRepoFull);
  const [localRepo, setLocalRepo] = useState(initialRepoPath);
  const [localSnap, setLocalSnap] = useState<RepoSnapshot | null>(initialSnap);
  const [source, setSource] = useState(String(data.sourceBranch ?? '') || initialSnap?.head.branch || '');
  const [target, setTarget] = useState(String(data.targetBranch ?? ''));
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [reviewers, setReviewers] = useState<string[]>([]);
  const [teamReviewers, setTeamReviewers] = useState<string[]>([]);
  const [assignees, setAssignees] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [milestone, setMilestone] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  const [linkedIssues, setLinkedIssues] = useState<string[]>([]);
  const [prOptions, setPrOptions] = useState<PullRequestOptions>(EMPTY_PR_OPTIONS);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState('');
  const [draft, setDraft] = useState(false);
  const [maintainerCanModify, setMaintainerCanModify] = useState(true);
  const [headRepo, setHeadRepo] = useState('');
  const [newLabelName, setNewLabelName] = useState('');
  const [newLabelColor, setNewLabelColor] = useState('7c3aed');
  const [labelBusy, setLabelBusy] = useState('');
  const [labelError, setLabelError] = useState('');
  const [milestoneFormOpen, setMilestoneFormOpen] = useState(false);
  const [milestoneEditing, setMilestoneEditing] = useState<number | null>(null);
  const [milestoneTitle, setMilestoneTitle] = useState('');
  const [milestoneDescription, setMilestoneDescription] = useState('');
  const [milestoneDueOn, setMilestoneDueOn] = useState('');
  const [milestoneState, setMilestoneState] = useState('open');
  const [milestoneBusy, setMilestoneBusy] = useState('');
  const [milestoneError, setMilestoneError] = useState('');
  const [projectColumns, setProjectColumns] = useState<Record<string, string>>({});
  const [projectFieldValues, setProjectFieldValues] = useState<Record<string, string>>({});
  const [issueQuery, setIssueQuery] = useState('');
  const [issueSearching, setIssueSearching] = useState(false);
  const [issueResults, setIssueResults] = useState<PullRequestIssueOption[]>([]);
  const [milestoneQuery, setMilestoneQuery] = useState('');
  const [milestoneSearching, setMilestoneSearching] = useState(false);
  const [manualIssueRef, setManualIssueRef] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState('');
  const [previousTemplateBody, setPreviousTemplateBody] = useState('');
  const [compareBase, setCompareBase] = useState('');
  const [compareHead, setCompareHead] = useState('');
  const [comparison, setComparison] = useState<{ commits: GraphCommit[]; files: FileDiff[] } | null>(null);
  const [selectedCommits, setSelectedCommits] = useState<string[]>([]);
  const [compareLoading, setCompareLoading] = useState(false);
  const [compareError, setCompareError] = useState('');
  const [newBranchName, setNewBranchName] = useState('');
  const [prepareBusy, setPrepareBusy] = useState('');
  const [prepareError, setPrepareError] = useState('');
  const [preparedBranch, setPreparedBranch] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [aiBusy, setAiBusy] = useState('');
  const providerTouched = useRef(false);
  const repoTouched = useRef(false);
  const targetTouched = useRef(Boolean(String(data.targetBranch ?? '')));
  const optionsRepoRef = useRef('');
  const draftKey = providerId && repoFull ? `${providerId}:${repoFull.toLowerCase()}` : '';
  const draftKeyRef = useRef('');
  const skipDraftSaveRef = useRef('');
  const draftReadyRef = useRef(false);

  const storedSnap = localRepo ? s.repoStates[localRepo] : undefined;
  const knownLocal = s.knownRepos.find((r) => r.path.toLowerCase() === localRepo.toLowerCase());
  const localLink = useMemo(
    () => (localSnap?.remotes?.length ? repoWebLinkFromRemotes(localSnap.remotes) : null) ?? repoWebLink(knownLocal?.remoteUrl),
    [localSnap, knownLocal?.remoteUrl],
  );
  const localScope = useMemo(() => prScopeFromLink(localLink), [localLink]);

  useEffect(() => {
    if (storedSnap) { setLocalSnap(storedSnap); return; }
    if (!localRepo) { setLocalSnap(null); return; }
    let cancelled = false;
    setLocalSnap(null);
    window.atlas.git.invoke(localRepo, 'getState', undefined)
      .then((snap) => { if (!cancelled) setLocalSnap(snap); })
      .catch(() => { if (!cancelled) setLocalSnap(null); });
    return () => { cancelled = true; };
  }, [localRepo, storedSnap]);

  useEffect(() => {
    if (providerTouched.current) return;
    const best = selectHostingProvider(hostingProviders, { explicitId: explicitProviderId, link: localLink });
    if (best && best.id !== providerId) setProviderId(best.id);
  }, [hostingProviders, localLink, explicitProviderId, providerId]);

  useEffect(() => {
    if (repoTouched.current || explicitRepoName) return;
    const provider = hostingProviders.find((p) => p.id === providerId);
    if (!localScope || !providerMatchesLink(provider, localLink)) return;
    setRepoFull((cur) => (cur.toLowerCase() === localScope.repoFullName.toLowerCase() ? cur : localScope.repoFullName));
  }, [explicitRepoName, hostingProviders, localLink, localScope, providerId]);

  useEffect(() => {
    if (!providerId) return;
    let cancelled = false;
    setLoading(true); setError(''); setRepos([]);
    window.atlas.providers.invoke('listRepositories', { id: providerId })
      .then((list) => {
        if (cancelled) return;
        setRepos(list);
        const provider = hostingProviders.find((p) => p.id === providerId);
        const remoteFits = providerMatchesLink(provider, localLink);
        const wanted = repoTouched.current ? repoFull : (repoFull || (remoteFits && localScope?.repoFullName ? localScope.repoFullName : ''));
        const found = matchProviderRepository(list, wanted);
        if (found) setRepoFull(found.fullName);
        else if (wanted) setRepoFull(wanted);
        else if (list.length) setRepoFull((cur) => cur || list[0].fullName);
      })
      .catch((err) => { if (!cancelled) { setRepos([]); setError(errMsg(err)); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [providerId]);

  useEffect(() => {
    const previous = optionsRepoRef.current;
    optionsRepoRef.current = repoFull;
    if (previous && previous !== repoFull) {
      setReviewers([]); setTeamReviewers([]); setAssignees([]); setLabels([]); setMilestone(''); setProjects([]); setLinkedIssues([]);
      setProjectColumns({}); setProjectFieldValues({}); setIssueResults([]); setIssueQuery('');
      setSelectedTemplate(''); setPreviousTemplateBody(''); setMilestoneFormOpen(false);
      setComparison(null); setSelectedCommits([]); setPreparedBranch('');
    }
    if (!providerId || !repoFull) {
      setPrOptions(EMPTY_PR_OPTIONS); setOptionsError(''); setOptionsLoading(false);
      return;
    }
    let cancelled = false;
    setOptionsLoading(true); setOptionsError('');
    window.atlas.providers.invoke('getPullRequestOptions', { id: providerId, repoFullName: repoFull })
      .then((opts) => {
        if (cancelled) return;
        setPrOptions({
          users: Array.isArray(opts?.users) ? opts.users : [],
          labels: Array.isArray(opts?.labels) ? opts.labels : [],
          milestones: Array.isArray(opts?.milestones) ? opts.milestones : [],
          projects: Array.isArray(opts?.projects) ? opts.projects : [],
          issues: Array.isArray(opts?.issues) ? opts.issues : [],
          teams: Array.isArray(opts?.teams) ? opts.teams : [],
          suggestedReviewers: Array.isArray(opts?.suggestedReviewers) ? opts.suggestedReviewers : [],
          templates: Array.isArray(opts?.templates) ? opts.templates : [],
          issueTypes: Array.isArray(opts?.issueTypes) ? opts.issueTypes : [],
          projectsError: typeof opts?.projectsError === 'string' && opts.projectsError ? opts.projectsError : null,
        });
      })
      .catch((err) => { if (!cancelled) { setPrOptions(EMPTY_PR_OPTIONS); setOptionsError(errMsg(err)); } })
      .finally(() => { if (!cancelled) setOptionsLoading(false); });
    return () => { cancelled = true; };
  }, [providerId, repoFull]);

  // Preserve PR metadata selections when the dialog is closed and reopened.
  useEffect(() => {
    if (!draftKey) return;
    if (draftKeyRef.current === draftKey) return;
    draftKeyRef.current = draftKey;
    const saved = PR_CREATE_DRAFTS.get(draftKey);
    if (!saved) { draftReadyRef.current = true; return; }
    skipDraftSaveRef.current = draftKey;
    setTitle(saved.title);
    setDescription(saved.description);
    setSource(saved.source);
    setTarget(saved.target);
    setReviewers(saved.reviewers);
    setTeamReviewers(saved.teamReviewers);
    setAssignees(saved.assignees);
    setLabels(saved.labels);
    setMilestone(saved.milestone);
    setProjects(saved.projects);
    setLinkedIssues(saved.linkedIssues);
    setDraft(saved.draft);
    setMaintainerCanModify(saved.maintainerCanModify);
    setHeadRepo(saved.headRepo);
    setSelectedTemplate(saved.selectedTemplate);
    setPreviousTemplateBody(saved.previousTemplateBody);
    setProjectColumns(saved.projectColumns);
    setProjectFieldValues(saved.projectFieldValues);
    setPreparedBranch(saved.preparedBranch);
    setNewBranchName(saved.newBranchName);
    draftReadyRef.current = true;
  }, [draftKey]);

  useEffect(() => {
    if (!draftKey || draftKeyRef.current !== draftKey || !draftReadyRef.current) return;
    if (skipDraftSaveRef.current === draftKey) { skipDraftSaveRef.current = ''; return; }
    PR_CREATE_DRAFTS.set(draftKey, {
      title, description, source, target, reviewers, teamReviewers, assignees, labels, milestone, projects,
      linkedIssues, draft, maintainerCanModify, headRepo, selectedTemplate, previousTemplateBody,
      projectColumns, projectFieldValues, preparedBranch, newBranchName,
    });
  }, [draftKey, title, description, source, target, reviewers, teamReviewers, assignees, labels, milestone, projects,
    linkedIssues, draft, maintainerCanModify, headRepo, selectedTemplate, previousTemplateBody, projectColumns,
    projectFieldValues, preparedBranch, newBranchName]);

  const suggestedReviewers = useMemo(() => prOptions.suggestedReviewers ?? [], [prOptions.suggestedReviewers]);

  const userOptions = useMemo<PickOption[]>(() => {
    const map = new Map<string, PickOption>();
    for (const u of prOptions.users) {
      map.set(u.login, {
        value: u.login,
        label: u.name && u.name !== u.login ? `${u.login} · ${u.name}` : u.login,
        hint: u.name ?? u.login,
      });
    }
    for (const s of suggestedReviewers) {
      if (!s.login || map.has(s.login)) continue;
      map.set(s.login, {
        value: s.login,
        label: `${s.login} · CODEOWNERS`,
        hint: s.pattern ? `CODEOWNERS: ${s.pattern}` : 'Suggested by CODEOWNERS',
      });
    }
    return [...map.values()];
  }, [prOptions.users, suggestedReviewers]);

  const teamOptions = useMemo<PickOption[]>(() => {
    const map = new Map<string, PickOption>();
    for (const t of prOptions.teams ?? []) {
      map.set(t.slug, {
        value: t.slug,
        label: t.name && t.name !== t.slug ? `${t.name} (${t.slug})` : t.slug,
        hint: t.description ?? (t.org ? `${t.org}/${t.slug}` : t.slug),
      });
    }
    for (const s of suggestedReviewers) {
      if (!s.team || map.has(s.team)) continue;
      map.set(s.team, {
        value: s.team,
        label: `${s.teamOwner ? `${s.teamOwner}/` : ''}${s.team} · CODEOWNERS`,
        hint: s.pattern ? `CODEOWNERS: ${s.pattern}` : 'Suggested team',
      });
    }
    return [...map.values()];
  }, [prOptions.teams, suggestedReviewers]);

  const labelOptions = useMemo<PickOption[]>(() => prOptions.labels.map((l) => ({
    value: l.name, label: l.name, hint: l.description ?? l.name, color: l.color,
  })), [prOptions.labels]);

  const projectOptions = useMemo<PickOption[]>(() => prOptions.projects.map((p) => ({
    value: p.id,
    label: p.name,
    hint: p.kind === 'v2'
      ? `GitHub Projects (v2)${p.fields?.length ? ` · ${p.fields.length} field(s)` : ''}`
      : `Classic project${p.columns?.length ? ` · ${p.columns.length} column(s)` : ''}`,
  })), [prOptions.projects]);

  const issueOptions = useMemo<PickOption[]>(() => {
    const map = new Map<string, PickOption>();
    const add = (item: PullRequestIssueOption): void => {
      const repo = item.repoFullName || repoFull;
      const sameRepo = !repo || repo.toLowerCase() === repoFull.toLowerCase();
      const value = sameRepo ? `#${item.number}` : `${repo}#${item.number}`;
      if (map.has(value)) return;
      map.set(value, { value, label: `#${item.number} ${item.title}`, hint: sameRepo ? repoFull : repo });
    };
    for (const item of prOptions.issues) add(item);
    for (const item of issueResults) add(item);
    return [...map.values()];
  }, [prOptions.issues, issueResults, repoFull]);

  const searchOptionItems = async (kind: string, query: string, page = 1): Promise<Record<string, unknown>[]> => {
    if (!providerId || !repoFull) return [];
    const res = await window.atlas.providers.invoke('searchPullRequestOptions', {
      id: providerId, repoFullName: repoFull, kind, query, page, perPage: 50,
    });
    return res.items;
  };

  const remoteUsers = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchOptionItems('users', query, page);
    return items.map((raw) => {
      const u = raw as unknown as PullRequestUserOption;
      const login = u.login || '';
      return { value: login, label: u.name && u.name !== login ? `${login} — ${u.name}` : login, hint: u.name ?? login };
    }).filter((o) => o.value);
  };

  const remoteTeams = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchOptionItems('teams', query, page);
    return items.map((raw) => {
      const t = raw as { slug?: string; name?: string; description?: string; org?: string };
      const slug = t.slug || '';
      return { value: slug, label: t.name && t.name !== slug ? `${t.name} (${slug})` : slug, hint: t.description ?? (t.org ? `${t.org}/${slug}` : slug) };
    }).filter((o) => o.value);
  };

  const remoteLabels = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchOptionItems('labels', query, page);
    return items.map((raw) => {
      const l = raw as { name?: string; color?: string; description?: string };
      const name = l.name || '';
      return { value: name, label: name, hint: l.description ?? name, color: l.color };
    }).filter((o) => o.value);
  };

  const remoteProjects = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchOptionItems('projects', query, page);
    const found = items as unknown as PullRequestProjectOption[];
    setPrOptions((prev) => {
      const map = new Map<string, PullRequestProjectOption>();
      for (const p of prev.projects ?? []) map.set(p.id, p);
      for (const p of found) if (p?.id) map.set(p.id, p);
      return { ...prev, projects: [...map.values()] };
    });
    return found.map((p) => ({
      value: p.id, label: p.name,
      hint: p.kind === 'v2' ? `GitHub Projects (v2)${p.fields?.length ? ` — ${p.fields.length} field(s)` : ''}` : `Classic project${p.columns?.length ? ` — ${p.columns.length} column(s)` : ''}`,
    }));
  };

  const searchMilestonesOnProvider = async (): Promise<void> => {
    setMilestoneSearching(true);
    try {
      const items = await searchOptionItems('milestones', milestoneQuery.trim());
      setPrOptions((prev) => {
        const map = new Map<number, PullRequestOptions['milestones'][number]>();
        for (const m of prev.milestones ?? []) map.set(m.number, m);
        for (const raw of items) {
          const m = raw as { number?: number; title?: string; state?: string; description?: string };
          if (!m.number || !m.title) continue;
          map.set(m.number, { ...(map.get(m.number) ?? { title: m.title }), ...m, number: m.number, title: m.title });
        }
        return { ...prev, milestones: [...map.values()].sort((a, b) => a.title.localeCompare(b.title)) };
      });
      s.toast('success', 'Milestones searched', `${items.length} milestone(s) loaded from provider`);
    } catch (err) {
      s.toast('error', 'Milestone search failed', errMsg(err));
    } finally { setMilestoneSearching(false); }
  };

  const localBranchNames = useMemo(() => {
    if (!localSnap) return [] as string[];
    const current = localSnap.head.branch;
    const locals = localSnap.branches.filter((b) => !b.isRemote).map((b) => b.name);
    const ordered = [current, ...locals].filter(Boolean) as string[];
    return [...new Set(ordered)];
  }, [localSnap]);

  const remoteBranchNames = useMemo(() => {
    if (!localSnap) return [] as string[];
    const names = localSnap.branches.filter((b) => b.isRemote).map((b) => b.remoteBranch || b.name.split('/').slice(1).join('/') || b.name);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
  }, [localSnap]);

  const selectedRepo = repos.find((r) => r.fullName.toLowerCase() === repoFull.toLowerCase());

  const computeDefaultTarget = useCallback((src: string): string => {
    const pool = [...localBranchNames, ...remoteBranchNames];
    const preferred = [selectedRepo?.defaultBranch, s.prefs.defaultBranch, 'main', 'master', 'develop', 'trunk'].filter(Boolean) as string[];
    for (const name of preferred) {
      if (name === src) continue;
      if (name === selectedRepo?.defaultBranch || pool.includes(name)) return name;
    }
    return pool.find((name) => name !== src) ?? '';
  }, [selectedRepo?.defaultBranch, s.prefs.defaultBranch, localBranchNames, remoteBranchNames]);

  useEffect(() => {
    if (source) return;
    const fallback = localSnap?.head.branch || localBranchNames[0] || remoteBranchNames[0] || '';
    if (fallback) setSource(fallback);
  }, [source, localSnap?.head.branch, localBranchNames, remoteBranchNames]);

  useEffect(() => {
    if (!targetTouched.current && selectedRepo?.defaultBranch && selectedRepo.defaultBranch !== source) {
      if (target !== selectedRepo.defaultBranch) setTarget(selectedRepo.defaultBranch);
      return;
    }
    if (target && target !== source) return;
    const next = computeDefaultTarget(source);
    if (next !== target && next !== source) setTarget(next);
  }, [target, source, selectedRepo?.defaultBranch, computeDefaultTarget]);

  const remoteBranchSet = useMemo(() => new Set(remoteBranchNames), [remoteBranchNames]);
  const isLocalOnlyBranch = useCallback((branch: string): boolean => (
    localBranchNames.includes(branch) && !remoteBranchSet.has(branch) && branch !== selectedRepo?.defaultBranch
  ), [localBranchNames, remoteBranchSet, selectedRepo?.defaultBranch]);
  const sourceLocalOnly = Boolean(source) && isLocalOnlyBranch(source);
  const targetLocalOnly = Boolean(target) && isLocalOnlyBranch(target);

  const sourceOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const name of [source, ...localBranchNames, ...remoteBranchNames]) {
      if (name && !seen.has(name)) { seen.add(name); out.push(name); }
    }
    return out;
  }, [source, localBranchNames, remoteBranchNames]);

  const targetOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const remoteKnown = remoteBranchNames.length > 0 || Boolean(selectedRepo?.defaultBranch);
    const pool = remoteKnown
      ? [target, selectedRepo?.defaultBranch, ...remoteBranchNames]
      : [target, selectedRepo?.defaultBranch, ...remoteBranchNames, ...localBranchNames];
    for (const name of pool) {
      if (name && !seen.has(name)) { seen.add(name); out.push(name); }
    }
    return out;
  }, [target, selectedRepo?.defaultBranch, remoteBranchNames, localBranchNames]);

  const checkoutOptions = useMemo(() => {
    const list = s.knownRepos.filter((r) => !r.missing).map((r) => ({ path: r.path, label: `${r.alias || r.name} — ${r.path}` }));
    if (localRepo && !list.some((x) => x.path.toLowerCase() === localRepo.toLowerCase())) {
      list.unshift({ path: localRepo, label: `${localRepo.split(/[\\/]/).filter(Boolean).pop() ?? localRepo} — ${localRepo}` });
    }
    return list;
  }, [s.knownRepos, localRepo]);

  const onProviderChange = (id: string): void => {
    providerTouched.current = true;
    repoTouched.current = false;
    targetTouched.current = false;
    setProviderId(id);
    setRepoFull('');
    setTarget('');
    setRepos([]);
    setReviewers([]); setTeamReviewers([]); setAssignees([]); setLabels([]); setMilestone(''); setProjects([]); setLinkedIssues([]);
    setProjectColumns({}); setProjectFieldValues({}); setIssueResults([]); setIssueQuery('');
    setSelectedTemplate(''); setPreviousTemplateBody(''); setMilestoneFormOpen(false);
    setComparison(null); setSelectedCommits([]); setPreparedBranch('');
  };

  const onRepoChange = (fullName: string): void => {
    repoTouched.current = true;
    targetTouched.current = false;
    setRepoFull(fullName);
    setTarget('');
    const match = findLocalRepoForFullName(s.knownRepos.filter((r) => !r.missing), fullName, s.repoStates);
    if (match && match.path.toLowerCase() !== localRepo.toLowerCase()) setLocalRepo(match.path);
  };

  const onLocalRepoChange = (path: string): void => {
    const prevCurrent = localSnap?.head.branch ?? '';
    targetTouched.current = false;
    setLocalRepo(path);
    setLocalSnap((path ? s.repoStates[path] : undefined) ?? null);
    if (source && source === prevCurrent) setSource('');
    setTarget('');
  };

  const changeSource = (value: string): void => {
    setSource(value);
    if (value === target) {
      targetTouched.current = false;
      const next = computeDefaultTarget(value);
      if (next !== value) setTarget(next);
    }
  };

  const changeTarget = (value: string): void => {
    targetTouched.current = true;
    setTarget(value);
  };

  const createLabelInline = async (): Promise<void> => {
    const name = newLabelName.trim();
    if (!providerId || !repoFull || !name) return;
    if ((prOptions.labels ?? []).some((l) => l.name.toLowerCase() === name.toLowerCase())) {
      setLabels((prev) => (prev.includes(name) ? prev : [...prev, name]));
      setNewLabelName('');
      return;
    }
    setLabelBusy('create'); setLabelError('');
    try {
      const created = await window.atlas.providers.invoke('createLabel', {
        id: providerId, repoFullName: repoFull, name, color: newLabelColor.trim() || undefined,
      });
      setPrOptions((prev) => ({
        ...prev,
        labels: [...(prev.labels ?? []).filter((l) => l.name.toLowerCase() !== created.name.toLowerCase()), created],
      }));
      setLabels((prev) => (prev.includes(created.name) ? prev : [...prev, created.name]));
      setNewLabelName('');
      s.toast('success', 'Label created', created.name);
    } catch (err) {
      setLabelError(errMsg(err));
    } finally { setLabelBusy(''); }
  };

  const openNewMilestone = (): void => {
    setMilestoneEditing(null); setMilestoneTitle(''); setMilestoneDescription('');
    setMilestoneDueOn(''); setMilestoneState('open'); setMilestoneError(''); setMilestoneFormOpen(true);
  };

  const openEditMilestone = (): void => {
    const current = (prOptions.milestones ?? []).find((m) => String(m.number) === milestone);
    if (!current) return;
    setMilestoneEditing(current.number); setMilestoneTitle(current.title);
    setMilestoneDescription(current.description ?? ''); setMilestoneDueOn((current.dueOn ?? '').slice(0, 10));
    setMilestoneState(current.state === 'closed' ? 'closed' : 'open'); setMilestoneError(''); setMilestoneFormOpen(true);
  };

  const saveMilestoneInline = async (): Promise<void> => {
    if (!providerId || !repoFull) return;
    if (!milestoneTitle.trim()) { setMilestoneError('Enter a milestone title.'); return; }
    setMilestoneBusy('save'); setMilestoneError('');
    try {
      const saved = await window.atlas.providers.invoke('saveMilestone', {
        id: providerId, repoFullName: repoFull, number: milestoneEditing ?? undefined,
        title: milestoneTitle.trim(), description: milestoneDescription.trim() || undefined,
        dueOn: milestoneDueOn.trim() || undefined, state: milestoneState,
      });
      setPrOptions((prev) => {
        const others = (prev.milestones ?? []).filter((m) => m.number !== saved.number);
        const next = [...others, saved].sort((a, b) => a.title.localeCompare(b.title));
        return { ...prev, milestones: next };
      });
      setMilestone(String(saved.number));
      setMilestoneFormOpen(false);
      s.toast('success', milestoneEditing ? 'Milestone updated' : 'Milestone created', saved.title);
    } catch (err) {
      setMilestoneError(errMsg(err));
    } finally { setMilestoneBusy(''); }
  };

  const searchIssuesForPicker = async (): Promise<void> => {
    if (!providerId || !repoFull) return;
    setIssueSearching(true);
    try {
      const res = await window.atlas.providers.invoke('searchPullRequestIssues', {
        id: providerId, repoFullName: repoFull, query: issueQuery.trim(),
      });
      setIssueResults((prev) => {
        const map = new Map<string, PullRequestIssueOption>();
        for (const item of [...res, ...prev]) map.set(`${item.repoFullName ?? ''}#${item.number}`, item);
        return [...map.values()];
      });
    } catch (err) {
      s.toast('error', 'Issue search failed', errMsg(err));
    } finally { setIssueSearching(false); }
  };

  const addManualIssueRef = (): void => {
    const raw = manualIssueRef.trim();
    if (!raw) return;
    let ref = raw;
    if (/^\d+$/.test(raw)) ref = `#${raw}`;
    else if (/^#\d+$/.test(raw)) ref = raw;
    else if (/^[^#\s]+\/[^#\s]+#\d+$/.test(raw)) ref = raw;
    else {
      s.toast('warning', 'Invalid issue reference', 'Use #123 or owner/repo#123.');
      return;
    }
    setLinkedIssues((prev) => (prev.includes(ref) ? prev : [...prev, ref]));
    setManualIssueRef('');
  };

  const onTemplateChange = async (path: string): Promise<void> => {
    if (!path) { setSelectedTemplate(''); return; }
    const template = (prOptions.templates ?? []).find((t) => t.path === path);
    if (!template) return;
    if (description.trim() && description !== previousTemplateBody) {
      const ok = await s.confirmDialog({
        title: 'Replace description with template?',
        message: `Applying “${template.name}” replaces the current description text.`,
        confirmLabel: 'Use template',
        onConfirm: async () => {},
      }).catch(() => false);
      if (!ok) return;
    }
    setSelectedTemplate(path);
    setDescription(template.body);
    setPreviousTemplateBody(template.body);
  };

  const runCompare = async (): Promise<void> => {
    if (!localRepo) { setCompareError('Choose a local checkout first.'); return; }
    const from = compareBase.trim() || target.trim();
    const to = compareHead.trim() || source.trim();
    if (!from || !to) { setCompareError('Set source and target branches (or explicit compare refs).'); return; }
    setCompareLoading(true); setCompareError(''); setPrepareError('');
    try {
      const res = await window.atlas.git.invoke(localRepo, 'compareRefs', { from, to });
      const commits = Array.isArray(res.commits) ? res.commits : [];
      const files = Array.isArray(res.files) ? res.files : [];
      setComparison({ commits, files });
      setSelectedCommits(commits.map((c) => c.sha));
      const suggested = `pr/${(source || 'changes').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'changes'}`;
      setNewBranchName((prev) => prev || suggested);
    } catch (err) {
      setComparison(null); setCompareError(errMsg(err));
    } finally { setCompareLoading(false); }
  };

  const prepareBranch = async (): Promise<void> => {
    if (!localRepo) { setPrepareError('Choose a local checkout first.'); return; }
    if (!comparison || comparison.commits.length === 0) { setPrepareError('Compare a range with commits first.'); return; }
    const branch = newBranchName.trim();
    if (!branch) { setPrepareError('Enter a new branch name.'); return; }
    const from = compareBase.trim() || target.trim();
    if (!from) { setPrepareError('Set a compare base / target branch.'); return; }
    const chosen = new Set(selectedCommits);
    const shas = [...comparison.commits].filter((c) => chosen.has(c.sha)).map((c) => c.sha).reverse();
    if (!shas.length) { setPrepareError('Select at least one commit to cherry-pick.'); return; }
    setPrepareBusy('prepare'); setPrepareError('');
    try {
      const created = await createBranchInRepoAction(localRepo, branch, from, true);
      if (!created) return;
      let snap: RepoSnapshot;
      try {
        snap = await window.atlas.git.invoke(localRepo, 'cherryPick', { shas });
      } catch (err) {
        throw new Error(`Cherry-pick failed: ${errMsg(err)}`);
      }
      if (snap.operation && snap.operation.kind) {
        throw new Error(`Cherry-pick paused (${snap.operation.kind}) with conflicts. Resolve them in the repository before creating the PR.`);
      }
      const remoteName = localSnap?.remotes?.[0]?.name || 'origin';
      const pushed = await window.atlas.git.invoke(localRepo, 'push', { remote: remoteName, branch, remoteBranch: branch, setUpstream: true });
      setLocalSnap(pushed);
      setSource(branch);
      setHeadRepo('');
      setPreparedBranch(branch);
      setComparison(null);
      setSelectedCommits([]);
      s.toast('success', 'PR branch prepared', `${shas.length} commit(s) cherry-picked onto ${branch} and pushed.`);
    } catch (err) {
      setPrepareError(errMsg(err));
    } finally { setPrepareBusy(''); }
  };

  const aiGenerate = async (kind: 'title' | 'body'): Promise<void> => {
    if (!localRepo) { s.toast('info', 'Choose a local repository', 'Select a local checkout of this repository to give the AI real commit/diff context.'); return; }
    if (!source.trim() || !target.trim()) { s.toast('warning', 'Branch names required', 'Enter the source and target branch names first.'); return; }
    if (!(await ensureAiReady())) return;
    if (!(await confirmAiSend(`Send commits and diff for ${source} → ${target} from ${localRepo} to your AI provider to generate the PR ${kind === 'title' ? 'title' : 'description'}?`, kind === 'title' ? 'pr-title' : 'pr-description'))) return;
    setAiBusy(kind);
    try {
      const res = await window.atlas.ai.invoke('generate', { feature: kind === 'title' ? 'pr-title' : 'pr-description', repoPath: localRepo, payload: { sourceBranch: source.trim(), targetBranch: target.trim() } });
      if (kind === 'title') setTitle(res.text.split('\n')[0].replace(/^["'#]+|["']+$/g, '').trim().slice(0, 140));
      else setDescription(res.text);
      s.toast('success', `PR ${kind} generated`, 'Review and edit it before creating the pull request.');
    } catch (err) { s.toast('error', `AI PR ${kind} failed`, errMsg(err)); } finally { setAiBusy(''); }
  };

  const submit = async (): Promise<void> => {
    if (!providerId) { setError('Connect a hosting integration first in Preferences ▸ Integrations.'); return; }
    if (!repoFull) { setError('Select a repository.'); return; }
    if (!title.trim() || !source.trim() || !target.trim()) { setError('Repository, source branch, target branch and title are required.'); return; }
    if (source.trim() === target.trim()) { setError('Source and target branches must be different. Choose another target branch.'); return; }
    const linkedRefs: { repoFullName: string; number: number }[] = [];
    for (const rawRef of linkedIssues) {
      const ref = rawRef.trim();
      if (!ref) continue;
      let repoPart = repoFull;
      let numberPart = ref.replace(/^#/, '');
      const hash = ref.lastIndexOf('#');
      if (hash > 0) {
        repoPart = ref.slice(0, hash).trim();
        numberPart = ref.slice(hash + 1).trim();
      }
      const numValue = Number(numberPart);
      if (!Number.isInteger(numValue) || numValue <= 0) { setError(`Enter a valid issue reference (for example #42 or owner/repo#7): ${ref}`); return; }
      if (!linkedRefs.some((x) => x.number === numValue && x.repoFullName.toLowerCase() === repoPart.toLowerCase())) {
        linkedRefs.push({ repoFullName: repoPart, number: numValue });
      }
    }
    const firstSameRepoIssue = linkedRefs.find((x) => x.repoFullName.toLowerCase() === repoFull.toLowerCase());
    const projectSelections = projects.map((id) => {
      const option = prOptions.projects.find((p) => p.id === id);
      if (option?.kind === 'classic') {
        const columnId = projectColumns[id] || option.columnId || option.columns?.[0]?.id;
        return { id, kind: option.kind, columnId };
      }
      const fieldValues: PullRequestProjectFieldValue[] = [];
      for (const field of option?.fields ?? []) {
        const raw = projectFieldValues[`${id}:${field.id}`];
        if (raw === undefined || raw === '') continue;
        const dataType = (field.dataType ?? '').toUpperCase();
        if (field.options && field.options.length > 0) {
          fieldValues.push({ fieldId: field.id, type: field.dataType, optionId: raw });
        } else if (field.iterations && field.iterations.length > 0) {
          fieldValues.push({ fieldId: field.id, type: field.dataType, iterationId: raw });
        } else if (dataType === 'NUMBER') {
          const numeric = Number(raw);
          if (Number.isFinite(numeric)) fieldValues.push({ fieldId: field.id, type: field.dataType, number: numeric });
        } else if (dataType === 'DATE') {
          fieldValues.push({ fieldId: field.id, type: field.dataType, date: raw });
        } else {
          fieldValues.push({ fieldId: field.id, type: field.dataType, text: raw });
        }
      }
      return { id, kind: option?.kind ?? 'v2', fieldValues };
    });
    setBusy('create'); setError('');
    try {
      if (localRepo && source.trim() && target.trim()) {
        try {
          const preview = await window.atlas.git.invoke(localRepo, 'previewMerge', { base: target.trim(), head: source.trim() });
          const conflicts: string[] = Array.isArray((preview as { conflicts?: unknown })?.conflicts) ? ((preview as { conflicts: unknown[] }).conflicts).map(String) : [];
          if ((preview as { clean?: boolean })?.clean === false && conflicts.length > 0) {
            setError(`Merge conflicts detected between "${source.trim()}" and "${target.trim()}" in ${conflicts.slice(0, 8).join(', ')}${conflicts.length > 8 ? ` (+${conflicts.length - 8} more)` : ''}. Resolve them locally before creating the pull request.`);
            return;
          }
        } catch { /* merge preview unavailable for older Git or missing local refs; provider validation still applies */ }
      }
      const pr = await window.atlas.providers.invoke('createPullRequest', { id: providerId, input: {
        repoFullName: repoFull, title: title.trim(), description, sourceBranch: source.trim(), targetBranch: target.trim(),
        draft, reviewers, teamReviewers, assignees, labels,
        milestone: milestone ? Number(milestone) : undefined,
        projects: projectSelections,
        linkedIssues: linkedRefs,
        linkedIssue: firstSameRepoIssue?.number ?? null,
        headRepo: headRepo.trim() || undefined,
        maintainerCanModify,
        templatePath: selectedTemplate || undefined,
      } });
      if (draftKey) PR_CREATE_DRAFTS.delete(draftKey);
      s.closeCustomModal();
      s.toast('success', 'Pull request created', `#${pr.number} ${pr.title}`);
      window.dispatchEvent(new CustomEvent('atlas:pr-created', { detail: { providerId, repoFullName: repoFull, number: pr.number } }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  if (hostingProviders.length === 0) {
    return (
      <Modal title="Create Pull Request" icon={<GitPullRequest size={19} color="var(--accent)" />} onClose={() => s.closeCustomModal()} size="md" footer={<button className="btn primary" onClick={() => { s.closeCustomModal(); s.setPreferencesOpen(true, 'Integrations'); }}>Open Integrations</button>}>
        <div className="empty-state u-p-16">
          <div className="es-icon"><GitPullRequest size={22} /></div>
          <h3>Connect a hosting provider</h3>
          <p>Pull requests are created through GitHub, GitLab, Bitbucket or Azure DevOps using your own access token. No AtlasGit account is required.</p>
        </div>
      </Modal>
    );
  }

  const currentProvider = hostingProviders.find((p) => p.id === providerId);
  const matchingScope = localScope && providerMatchesLink(currentProvider, localLink) ? localScope : null;
  const localName = localRepo.split(/[\\/]/).filter(Boolean).pop() ?? 'local checkout';

  return (
    <Modal title="Create Pull Request" icon={<GitPullRequest size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={Boolean(busy)} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={Boolean(busy)} onClick={() => void submit()}>{busy ? <Spinner size={13} /> : <GitPullRequest size={14} />} {busy ? 'Creating…' : 'Create Pull Request'}</button></>}>
      {error && <div className="modal-error">{error}</div>}
      {matchingScope && (
        <div className="notice u-fs-11-5"><Info size={13} /><span>Detected repository <b>{matchingScope.repoFullName}</b> from your local remote. Branch choices come from <b>{localName}</b>; push the source branch first if it is not on the remote yet.</span></div>
      )}
      <div className="field-grid">
        <Field label="Integration">
          <select className="select" value={providerId} onChange={(e) => onProviderChange(e.target.value)}>
            {hostingProviders.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Field label="Repository">
          {loading ? <div className="row"><Spinner size={13} /> Loading repositories…</div> : (
            <select className="select" value={repoFull} onChange={(e) => onRepoChange(e.target.value)}>
              {!repos.some((r) => r.fullName === repoFull) && repoFull && <option value={repoFull}>{repoFull}</option>}
              {!repoFull && <option value="">Select repository…</option>}
              {repos.map((r) => <option key={r.id || r.fullName} value={r.fullName}>{r.fullName}</option>)}
            </select>
          )}
        </Field>
                <div className="span2">
          <Field label="Local checkout (branch choices & AI)" hint="Branches below come from this checkout. Also used when generating the title or description with AI.">
            <select className="select" value={localRepo} onChange={(e) => onLocalRepoChange(e.target.value)}>
              <option value="">(none — type branches manually; AI disabled)</option>
              {checkoutOptions.map((p) => <option key={p.path} value={p.path}>{p.label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Head repository / fork (optional)" hint="For cross-repository PRs enter forkOwner/repo. Head is sent as forkOwner:branch with head_repo set.">
          <input className="input" value={headRepo} onChange={(e) => setHeadRepo(e.target.value)} placeholder="forkOwner/repo" />
        </Field>
        <Field label="Source branch (head)" hint={headRepo.trim() ? 'Branch in the fork/head repository. Type or pick a local branch name.' : matchingScope ? 'Preselected from your local checkout. Push it first if it is not on the remote yet.' : 'Choose the branch with your changes.'}>
          {sourceOptions.length > 0 && !headRepo.trim() ? (
            <select className="select" value={source} onChange={(e) => changeSource(e.target.value)}>
              {!source && <option value="">Select source branch…</option>}
              {sourceOptions.map((b) => <option key={b} value={b}>{b}{b === localSnap?.head.branch ? ' (current)' : ''}{isLocalOnlyBranch(b) ? ' (local only — push first)' : ''}</option>)}
            </select>
          ) : (
            <>
              <input className="input" list="pr-source-branch-options" value={source} onChange={(e) => changeSource(e.target.value)} placeholder="feature/my-change" />
              <datalist id="pr-source-branch-options">
                {sourceOptions.map((b) => <option key={b} value={b} />)}
              </datalist>
            </>
          )}
          {sourceLocalOnly && !headRepo.trim() && source !== preparedBranch && <div className="field-hint u-color-warning">This branch exists only in your local checkout. Push it to GitHub before creating the PR.</div>}
          {headRepo.trim() && <div className="field-hint">Head sent as <code>{headRepo.trim().split('/')[0] || 'fork'}:{source || 'branch'}</code> with <code>head_repo={headRepo.trim()}</code>.</div>}
        </Field>
        <Field label="Target branch (base)" hint="Defaults to the repository default branch when available; pick another base branch if needed.">
          {targetOptions.length > 0 ? (
            <select className="select" value={target} onChange={(e) => changeTarget(e.target.value)}>
              {!target && <option value="">Select target branch…</option>}
              {targetOptions.map((b) => <option key={b} value={b}>{b}{b === source ? ' (same as source)' : ''}{isLocalOnlyBranch(b) ? ' (local only — push first)' : ''}</option>)}
            </select>
          ) : (
            <input className="input" value={target} onChange={(e) => changeTarget(e.target.value)} placeholder="main" />
          )}
          {targetLocalOnly && <div className="field-hint u-color-warning">This target branch exists only in your local checkout. Choose a branch that exists on the remote.</div>}
        </Field>
        <div className="span2">
          <Field label="Title" hint="Use AI to draft from real commits and diff in a local checkout of this repository.">
            <div className="row">
              <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Short, descriptive pull request title" />
              <button className="btn sm" disabled={aiBusy !== ''} onClick={() => void aiGenerate('title')}>{aiBusy === 'title' ? <Spinner size={12} /> : <Sparkles size={13} />} AI title</button>
            </div>
          </Field>
        </div>
        <div className="span2">
          <Field label="Description">
            <textarea className="textarea" rows={6} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What does this PR change and how was it tested?" />
          </Field>
          <div className="row u-mt-neg-6">
            <span className="field-hint grow">AI fills editable fields; nothing is sent to the provider until you confirm.</span>
            <button className="mini-btn accent" disabled={aiBusy !== ''} onClick={() => void aiGenerate('body')}>{aiBusy === 'body' ? <Spinner size={12} /> : <Sparkles size={12} />} AI description</button>
          </div>
        </div>
        {(prOptions.templates ?? []).length > 0 && (
          <div className="span2">
            <Field label="Pull request template" hint={`Detected ${(prOptions.templates ?? []).length} template(s) in the repository. Choosing one fills the description; edits are preserved unless you pick another template.`}>
              <select className="select" value={selectedTemplate} onChange={(e) => void onTemplateChange(e.target.value)}>
                <option value="">No template</option>
                {(prOptions.templates ?? []).map((t) => <option key={t.path} value={t.path}>{t.name} — {t.path}</option>)}
              </select>
            </Field>
          </div>
        )}
        {localRepo && (
          <div className="span2 pr-compare-box">
            <div className="row wrap u-gap-6">
              <b>Compare commits / prepare PR branch</b>
              <span className="field-hint grow">Compare a commit range in {localName}, pick commits to cherry-pick onto a new branch, push it, and use that branch as the PR source.</span>
            </div>
            <div className="row wrap u-gap-6 u-mt-6">
              <input className="input sm u-flex-1" value={compareBase} onChange={(e) => setCompareBase(e.target.value)} placeholder={`Base ref (default ${target || 'target branch'})`} />
              <input className="input sm u-flex-1" value={compareHead} onChange={(e) => setCompareHead(e.target.value)} placeholder={`Head ref (default ${source || 'source branch'})`} />
              <button type="button" className="btn sm" disabled={compareLoading} onClick={() => void runCompare()}>
                {compareLoading ? <Spinner size={12} /> : <GitCommitHorizontal size={12} />} Compare
              </button>
            </div>
            {compareError && <div className="field-error">{compareError}</div>}
            {comparison && (
              <div className="pr-compare-results">
                <div className="row wrap u-gap-6 u-mt-6">
                  <span className="badge blue">{comparison.commits.length} commit(s)</span>
                  <span className="badge">{comparison.files.length} file(s)</span>
                  <button type="button" className="mini-btn" onClick={() => setSelectedCommits(comparison.commits.map((c) => c.sha))}>Select all</button>
                  <button type="button" className="mini-btn" onClick={() => setSelectedCommits([])}>Clear</button>
                </div>
                <div className="pr-commit-list">
                  {comparison.commits.length === 0 && <div className="field-hint">No commits in this range.</div>}
                  {comparison.commits.map((c) => (
                    <label key={c.sha} className="checkbox pr-pick-row" title={`${c.authorName} — ${c.subject}`}>
                      <input type="checkbox" checked={selectedCommits.includes(c.sha)} onChange={() => setSelectedCommits((prev) => (prev.includes(c.sha) ? prev.filter((x) => x !== c.sha) : [...prev, c.sha]))} />
                      <span className="mono u-fs-11">{shortSha(c.sha)}</span>
                      <span className="u-flex-1 ellipsis">{c.subject}</span>
                      <span className="dim u-fs-11">{c.authorName}</span>
                    </label>
                  ))}
                </div>
                {comparison.commits.length > 0 && (
                  <div className="row wrap u-gap-6 u-mt-6">
                    <input className="input sm u-flex-1" value={newBranchName} onChange={(e) => setNewBranchName(e.target.value)} placeholder="New PR branch name (e.g. pr/feature-x)" />
                    <button type="button" className="btn sm" disabled={prepareBusy !== '' || selectedCommits.length === 0} onClick={() => void prepareBranch()}>
                      {prepareBusy ? <Spinner size={12} /> : <GitBranch size={12} />} {prepareBusy ? 'Preparing…' : 'Cherry-pick & push branch'}
                    </button>
                  </div>
                )}
                {prepareError && <div className="field-error">{prepareError}</div>}
                {preparedBranch && <div className="field-hint u-color-success">Prepared branch <b>{preparedBranch}</b> and selected it as the source branch.</div>}
              </div>
            )}
          </div>
        )}
        {optionsLoading && (
          <div className="span2 row dim u-fs-11-5"><Spinner size={12} /> Loading reviewers, teams, assignees, labels, milestones, templates, projects and issues from {currentProvider?.label ?? 'provider'}…</div>
        )}
        {optionsError && (
          <div className="span2 notice warn u-fs-11-5"><AlertTriangle size={13} /><span>Could not load repository options: {optionsError}. Reviewers, assignees and labels can still be entered manually.</span></div>
        )}
        <Field label="Reviewers" hint={userOptions.length || teamOptions.length ? 'Choose users and/or teams to request reviews from.' : 'No collaborator or team list available; enter comma-separated usernames.'}>
          <MultiPick options={userOptions} value={reviewers} onChange={setReviewers} loading={optionsLoading} placeholder="alice, bob" remoteSearch={remoteUsers} />
          {teamOptions.length > 0 && (
            <div className="u-mt-6">
              <div className="field-hint">Teams</div>
              <MultiPick options={teamOptions} value={teamReviewers} onChange={setTeamReviewers} loading={optionsLoading} placeholder="team-slug" remoteSearch={remoteTeams} />
            </div>
          )}
          {suggestedReviewers.length > 0 && (
            <div className="u-mt-6">
              <div className="field-hint">Suggested reviewers from CODEOWNERS</div>
              <div className="row wrap u-gap-4 u-mt-4">
                {suggestedReviewers.slice(0, 12).map((sug, idx) => {
                  const label = sug.login ? `@${sug.login}` : sug.team ? `@${sug.teamOwner ? `${sug.teamOwner}/` : ''}${sug.team}` : sug.email ?? '';
                  if (!label) return null;
                  const selected = sug.login ? reviewers.includes(sug.login) : sug.team ? teamReviewers.includes(sug.team) : false;
                  return (
                    <button
                      key={`${label}-${idx}`} type="button" className={`mini-btn ${selected ? 'accent' : ''}`}
                      title={sug.pattern ? `CODEOWNERS: ${sug.pattern}` : 'Suggested reviewer'}
                      onClick={() => {
                        if (sug.login) setReviewers((prev) => (prev.includes(sug.login!) ? prev.filter((x) => x !== sug.login) : [...prev, sug.login!]));
                        else if (sug.team) setTeamReviewers((prev) => (prev.includes(sug.team!) ? prev.filter((x) => x !== sug.team) : [...prev, sug.team!]));
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </Field>
        <Field label="Assignees" hint={userOptions.length ? 'Choose users responsible for this pull request.' : 'No assignable-user list available; enter comma-separated usernames.'}>
          <MultiPick options={userOptions} value={assignees} onChange={setAssignees} loading={optionsLoading} placeholder="alice, bob" remoteSearch={remoteUsers} />
        </Field>
        <Field label="Labels" hint={prOptions.labels.length ? 'Pick labels to apply to this pull request.' : 'No labels loaded; enter comma-separated label names.'}>
          <MultiPick options={labelOptions} value={labels} onChange={setLabels} loading={optionsLoading} placeholder="bug, frontend" remoteSearch={remoteLabels} />
          <div className="row wrap u-gap-4 u-mt-4">
            <input className="input sm u-flex-1" value={newLabelName} onChange={(e) => setNewLabelName(e.target.value)} placeholder="New label name" />
            <input className="input sm" style={{ width: 88 }} value={newLabelColor} onChange={(e) => setNewLabelColor(e.target.value)} placeholder="color" title="Label color hex (e.g. 7c3aed)" />
            <button type="button" className="mini-btn" disabled={!newLabelName.trim() || labelBusy !== ''} onClick={() => void createLabelInline()}>
              {labelBusy ? <Spinner size={11} /> : <Plus size={11} />} Create label
            </button>
          </div>
          {labelError && <div className="field-error">{labelError}</div>}
        </Field>
        <Field label="Milestone" hint={prOptions.milestones.length ? 'Attach an open milestone or create/edit one inline.' : 'No open milestones available; create one inline.'}>
          <div className="row u-gap-4">
            {optionsLoading ? <div className="row dim u-fs-12"><Spinner size={12} /> Loading milestones…</div> : (
              <select className="select u-flex-1" value={milestone} onChange={(e) => setMilestone(e.target.value)} disabled={prOptions.milestones.length === 0}>
                <option value="">{prOptions.milestones.length ? 'No milestone' : 'No open milestones'}</option>
                {prOptions.milestones.map((m) => <option key={m.number} value={String(m.number)}>{m.title}</option>)}
              </select>
            )}
            <button type="button" className="mini-btn" onClick={openNewMilestone} title="Create a new milestone inline"><Plus size={11} /> New</button>
            <button type="button" className="mini-btn" disabled={!milestone} onClick={openEditMilestone} title="Edit selected milestone">Edit</button>
          </div>
          <div className="row wrap u-gap-4 u-mt-4">
            <input className="input sm u-flex-1" value={milestoneQuery} onChange={(e) => setMilestoneQuery(e.target.value)} placeholder="Search milestones on provider…" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchMilestonesOnProvider(); } }} />
            <button type="button" className="mini-btn" disabled={milestoneSearching || !providerId || !repoFull} onClick={() => void searchMilestonesOnProvider()}>
              {milestoneSearching ? <Spinner size={11} /> : <Search size={11} />} Search milestones
            </button>
          </div>
          {milestoneFormOpen && (
            <div className="pr-inline-card u-mt-6">
              <div className="row wrap u-gap-4">
                <input className="input sm u-flex-1" value={milestoneTitle} onChange={(e) => setMilestoneTitle(e.target.value)} placeholder="Milestone title" />
                <input className="input sm" type="date" value={milestoneDueOn} onChange={(e) => setMilestoneDueOn(e.target.value)} title="Due date (optional)" />
                {milestoneEditing !== null && (
                  <select className="select sm" value={milestoneState} onChange={(e) => setMilestoneState(e.target.value)} title="Milestone state">
                    <option value="open">Open</option>
                    <option value="closed">Closed</option>
                  </select>
                )}
              </div>
              <input className="input sm u-mt-4" value={milestoneDescription} onChange={(e) => setMilestoneDescription(e.target.value)} placeholder="Description (optional)" />
              <div className="row u-gap-4 u-mt-4">
                <button type="button" className="btn primary sm" disabled={milestoneBusy !== '' || !milestoneTitle.trim()} onClick={() => void saveMilestoneInline()}>
                  {milestoneBusy ? <Spinner size={11} /> : null} {milestoneEditing !== null ? 'Save milestone' : 'Create milestone'}
                </button>
                <button type="button" className="btn sm" onClick={() => setMilestoneFormOpen(false)}>Cancel</button>
              </div>
              {milestoneError && <div className="field-error">{milestoneError}</div>}
            </div>
          )}
        </Field>
        <Field label="Projects" hint={projectOptions.length ? 'Add the pull request to selected projects, choose classic columns and set Projects v2 fields.' : 'No accessible projects found; check the token project permissions.'}>
          {prOptions.projectsError && (
            <div className="field-hint u-color-warning u-mb-4"><AlertTriangle size={11} /> Projects unavailable: {prOptions.projectsError}. GitHub Projects v2 requires token scopes such as <code>project</code> / <code>read:project</code>.</div>
          )}
          {optionsLoading ? <div className="row dim u-fs-12"><Spinner size={12} /> Loading projects…</div> : projectOptions.length > 0 ? (
            <MultiPick options={projectOptions} value={projects} onChange={setProjects} placeholder="Select projects…" remoteSearch={remoteProjects} />
          ) : (
            <input className="input" disabled placeholder="No accessible projects" />
          )}
          {projects.map((id) => {
            const proj = prOptions.projects.find((p) => p.id === id);
            if (!proj) return null;
            if (proj.kind === 'classic') {
              return (
                <div key={id} className="pr-inline-card u-mt-6">
                  <div className="field-hint">Target column for <b>{proj.name}</b></div>
                  <select
                    className="select sm u-mt-4"
                    value={projectColumns[id] ?? proj.columnId ?? proj.columns?.[0]?.id ?? ''}
                    onChange={(e) => setProjectColumns((prev) => ({ ...prev, [id]: e.target.value }))}
                  >
                    {(proj.columns ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </div>
              );
            }
            return (
              <div key={id} className="pr-inline-card u-mt-6">
                <div className="field-hint">Projects v2 fields for <b>{proj.name}</b> (leave unchanged to skip)</div>
                {(proj.fields ?? []).length === 0 && <div className="field-hint">No accessible custom fields.</div>}
                {(proj.fields ?? []).map((field) => {
                  const key = `${id}:${field.id}`;
                  const value = projectFieldValues[key] ?? '';
                  const setValue = (v: string): void => setProjectFieldValues((prev) => ({ ...prev, [key]: v }));
                  if (field.options && field.options.length > 0) {
                    return (
                      <select key={key} className="select sm u-mt-4" value={value} onChange={(e) => setValue(e.target.value)}>
                        <option value="">{field.name}: unchanged</option>
                        {field.options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
                      </select>
                    );
                  }
                  if (field.iterations && field.iterations.length > 0) {
                    return (
                      <select key={key} className="select sm u-mt-4" value={value} onChange={(e) => setValue(e.target.value)}>
                        <option value="">{field.name}: unchanged</option>
                        {field.iterations.map((it) => <option key={it.id} value={it.id}>{it.title || it.startDate || it.id}</option>)}
                      </select>
                    );
                  }
                  const dataType = (field.dataType ?? '').toUpperCase();
                  if (dataType === 'DATE') {
                    return <input key={key} className="input sm u-mt-4" type="date" value={value} onChange={(e) => setValue(e.target.value)} title={field.name} />;
                  }
                  if (dataType === 'NUMBER') {
                    return <input key={key} className="input sm u-mt-4" type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder={`${field.name} (optional)`} />;
                  }
                  return <input key={key} className="input sm u-mt-4" value={value} onChange={(e) => setValue(e.target.value)} placeholder={`${field.name} (optional)`} />;
                })}
              </div>
            );
          })}
        </Field>
        <Field label="Linked issues (Development)" hint="Pick one or more issues, including cross-repository references like owner/repo#123. Adds “Closes …” lines to the description.">
          <MultiPick options={issueOptions} value={linkedIssues} onChange={setLinkedIssues} placeholder="#5, owner/repo#12" />
          <div className="row wrap u-gap-4 u-mt-4">
            <input
              className="input sm u-flex-1" value={issueQuery} onChange={(e) => setIssueQuery(e.target.value)}
              placeholder="Search issues across repositories…" onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void searchIssuesForPicker(); } }}
            />
            <button type="button" className="mini-btn" disabled={issueSearching} onClick={() => void searchIssuesForPicker()}>
              {issueSearching ? <Spinner size={11} /> : <Search size={11} />} Search issues
            </button>
          </div>
          <div className="row wrap u-gap-4 u-mt-4">
            <input
              className="input sm u-flex-1" value={manualIssueRef} onChange={(e) => setManualIssueRef(e.target.value)}
              placeholder="Or add reference: #42 or owner/repo#7"
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addManualIssueRef(); } }}
            />
            <button type="button" className="mini-btn" disabled={!manualIssueRef.trim()} onClick={addManualIssueRef}><Plus size={11} /> Add reference</button>
          </div>
        </Field>
        <div className="span2 u-d-flex u-gap-12 u-wrap-wrap">
          <Check label="Create as draft pull request" checked={draft} onChange={setDraft} />
          <Check label="Allow edits by maintainers (maintainer_can_modify)" checked={maintainerCanModify} onChange={setMaintainerCanModify} />
        </div>
      </div>
    </Modal>
  );
}

function PrManageModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const providerId = String(data.providerId ?? '');
  const repoFullName = String(data.repoFullName ?? '');
  const number = Number(data.number ?? 0);
  const initialReviewers = useMemo(() => (Array.isArray(data.requestedReviewers) ? data.requestedReviewers : Array.isArray(data.reviewers) ? data.reviewers : []).map(String), [data]);
  const initialTeams = useMemo(() => (Array.isArray(data.requestedTeams) ? data.requestedTeams : []).map(String), [data]);
  const initialAssignees = useMemo(() => (Array.isArray(data.assignees) ? data.assignees : []).map(String), [data]);
  const initialLabels = useMemo(() => (Array.isArray(data.labels) ? data.labels : []).map(String), [data]);
  const initialMilestoneTitle = String(data.milestone ?? '');
  const initialProjects = useMemo<{ id: string; name?: string; kind?: 'classic' | 'v2'; columnId?: string }[]>(() => {
    if (!Array.isArray(data.projects)) return [];
    return data.projects.map((item) => {
      if (typeof item === 'string') return { id: item };
      const rec = item as Record<string, unknown>;
      return {
        id: String(rec.id ?? ''), name: typeof rec.name === 'string' ? rec.name : undefined,
        kind: rec.kind === 'classic' ? 'classic' as const : 'v2' as const,
        columnId: typeof rec.columnId === 'string' ? rec.columnId : undefined,
      };
    }).filter((p) => p.id);
  }, [data]);
  const [options, setOptions] = useState<PullRequestOptions>(EMPTY_PR_OPTIONS);
  const [optionsLoading, setOptionsLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [reviewers, setReviewers] = useState<string[]>(initialReviewers);
  const [teamReviewers, setTeamReviewers] = useState<string[]>(initialTeams);
  const [assignees, setAssignees] = useState<string[]>(initialAssignees);
  const [labels, setLabels] = useState<string[]>(initialLabels);
  const [milestone, setMilestone] = useState('');
  const [projects, setProjects] = useState<string[]>(() => initialProjects.map((p) => p.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [milestoneQuery, setMilestoneQuery] = useState('');
  const [milestoneSearchBusy, setMilestoneSearchBusy] = useState(false);
  const [milestoneSearchError, setMilestoneSearchError] = useState('');

  useEffect(() => {
    if (!providerId || !repoFullName) { setOptionsLoading(false); return; }
    let cancelled = false;
    setOptionsLoading(true); setOptionsError('');
    window.atlas.providers.invoke('getPullRequestOptions', { id: providerId, repoFullName })
      .then((opts) => {
        if (cancelled) return;
        const next: PullRequestOptions = {
          users: Array.isArray(opts?.users) ? opts.users : [],
          labels: Array.isArray(opts?.labels) ? opts.labels : [],
          milestones: Array.isArray(opts?.milestones) ? opts.milestones : [],
          projects: Array.isArray(opts?.projects) ? opts.projects : [],
          issues: Array.isArray(opts?.issues) ? opts.issues : [],
          teams: Array.isArray(opts?.teams) ? opts.teams : [],
          suggestedReviewers: Array.isArray(opts?.suggestedReviewers) ? opts.suggestedReviewers : [],
          templates: Array.isArray(opts?.templates) ? opts.templates : [],
        };
        setOptions(next);
        const match = next.milestones.find((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase());
        if (match) setMilestone(String(match.number));
      })
      .catch((err) => { if (!cancelled) setOptionsError(errMsg(err)); })
      .finally(() => { if (!cancelled) setOptionsLoading(false); });
    return () => { cancelled = true; };
  }, [providerId, repoFullName, initialMilestoneTitle]);

  const userOptions = useMemo<PickOption[]>(() => options.users.map((u) => ({
    value: u.login, label: u.name && u.name !== u.login ? `${u.login} · ${u.name}` : u.login, hint: u.name ?? u.login,
  })), [options.users]);
  const teamOptions = useMemo<PickOption[]>(() => (options.teams ?? []).map((t) => ({
    value: t.slug, label: t.name && t.name !== t.slug ? `${t.name} (${t.slug})` : t.slug, hint: t.description ?? t.slug,
  })), [options.teams]);
  const labelOptions = useMemo<PickOption[]>(() => options.labels.map((l) => ({
    value: l.name, label: l.name, hint: l.description ?? l.name, color: l.color,
  })), [options.labels]);
  const projectOptions = useMemo<PickOption[]>(() => {
    const map = new Map<string, PickOption>();
    for (const p of options.projects) {
      map.set(p.id, { value: p.id, label: p.name, hint: p.kind === 'v2' ? 'GitHub Projects (v2)' : 'Classic project' });
    }
    for (const p of initialProjects) {
      if (map.has(p.id)) continue;
      map.set(p.id, { value: p.id, label: p.name ?? p.id, hint: 'Current project' });
    }
    return [...map.values()];
  }, [options.projects, initialProjects]);

  const searchManageOptions = async (kind: string, query: string, page = 1): Promise<Record<string, unknown>[]> => {
    if (!providerId || !repoFullName) return [];
    const res = await window.atlas.providers.invoke('searchPullRequestOptions', {
      id: providerId, repoFullName, kind, query, page, perPage: 50,
    });
    return res.items;
  };
  const remoteManageUsers = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchManageOptions('users', query, page);
    return items.map((raw) => {
      const u = raw as unknown as PullRequestUserOption;
      const login = u.login || '';
      return { value: login, label: u.name && u.name !== login ? `${login} (${u.name})` : login, hint: u.name ?? login };
    }).filter((o) => o.value);
  };
  const remoteManageTeams = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchManageOptions('teams', query, page);
    return items.map((raw) => {
      const t = raw as { slug?: string; name?: string; description?: string; org?: string };
      const slug = t.slug || '';
      return { value: slug, label: t.name && t.name !== slug ? `${t.name} (${slug})` : slug, hint: t.description ?? (t.org ? `${t.org}/${slug}` : slug) };
    }).filter((o) => o.value);
  };
  const remoteManageLabels = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchManageOptions('labels', query, page);
    return items.map((raw) => {
      const l = raw as { name?: string; color?: string; description?: string };
      const name = l.name || '';
      return { value: name, label: name, hint: l.description ?? name, color: l.color };
    }).filter((o) => o.value);
  };
  const remoteManageProjects = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchManageOptions('projects', query, page);
    const found = items as unknown as PullRequestProjectOption[];
    if (found.length) {
      setOptions((prev) => {
        const map = new Map<string, PullRequestProjectOption>();
        for (const p of prev.projects ?? []) map.set(p.id, p);
        for (const p of found) if (p?.id) map.set(p.id, p);
        return { ...prev, projects: [...map.values()] };
      });
    }
    return found.filter((p) => p?.id).map((p) => ({
      value: p.id, label: p.name,
      hint: p.kind === 'v2' ? `GitHub Projects (v2)${p.fields?.length ? ` - ${p.fields.length} field(s)` : ''}` : `Classic project${p.columns?.length ? ` - ${p.columns.length} column(s)` : ''}`,
    }));
  };
  const searchManageMilestones = async (): Promise<void> => {
    if (!providerId || !repoFullName) return;
    setMilestoneSearchBusy(true); setMilestoneSearchError('');
    try {
      const items = await searchManageOptions('milestones', milestoneQuery.trim(), 1);
      const loaded = items as unknown as { number?: number; title?: string; state?: string; description?: string }[];
      setOptions((prev) => {
        const map = new Map<number, PullRequestOptions['milestones'][number]>();
        for (const m of prev.milestones ?? []) map.set(m.number, m);
        for (const m of loaded) {
          if (!m.number || !m.title) continue;
          map.set(m.number, { ...(map.get(m.number) ?? { title: m.title }), ...m, number: m.number, title: m.title });
        }
        return { ...prev, milestones: [...map.values()].sort((a, b) => a.title.localeCompare(b.title)) };
      });
      s.toast('success', 'Milestones searched', `${loaded.length} milestone(s) loaded from provider`);
    } catch (err) {
      setMilestoneSearchError(errMsg(err));
    } finally { setMilestoneSearchBusy(false); }
  };
  const manageRemote = Boolean(providerId && repoFullName);

  const save = async (): Promise<void> => {
    if (!providerId || !repoFullName || !number) return;
    setBusy(true); setError('');
    try {
      const diff = (a: string[], b: string[]): { added: string[]; removed: string[] } => ({
        added: b.filter((x) => !a.includes(x)),
        removed: a.filter((x) => !b.includes(x)),
      });
      const rev = diff(initialReviewers, reviewers);
      const team = diff(initialTeams, teamReviewers);
      if (rev.added.length || team.added.length) {
        await window.atlas.providers.invoke('requestPullRequestReviewers', { id: providerId, repoFullName, number, reviewers: rev.added, teamReviewers: team.added });
      }
      if (rev.removed.length || team.removed.length) {
        await window.atlas.providers.invoke('removePullRequestReviewers', { id: providerId, repoFullName, number, reviewers: rev.removed, teamReviewers: team.removed });
      }
      const asg = diff(initialAssignees, assignees);
      if (asg.added.length) await window.atlas.providers.invoke('addPullRequestAssignees', { id: providerId, repoFullName, number, assignees: asg.added });
      if (asg.removed.length) await window.atlas.providers.invoke('removePullRequestAssignees', { id: providerId, repoFullName, number, assignees: asg.removed });
      const lbl = diff(initialLabels, labels);
      if (lbl.added.length) await window.atlas.providers.invoke('addPullRequestLabels', { id: providerId, repoFullName, number, labels: lbl.added });
      if (lbl.removed.length) await window.atlas.providers.invoke('removePullRequestLabels', { id: providerId, repoFullName, number, labels: lbl.removed });
      const initialMilestone = options.milestones.find((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase());
      if ((initialMilestone ? String(initialMilestone.number) : '') !== milestone) {
        await window.atlas.providers.invoke('setPullRequestMilestone', { id: providerId, repoFullName, number, milestone: milestone ? Number(milestone) : null });
      }
      const initialProjectIds = initialProjects.map((p) => p.id);
      const projDiff = diff(initialProjectIds, projects);
      if (projDiff.removed.length) {
        const selections = projDiff.removed.map((id) => {
          const current = initialProjects.find((p) => p.id === id);
          const option = options.projects.find((p) => p.id === id);
          return { id, kind: current?.kind ?? option?.kind ?? 'v2', columnId: current?.columnId ?? option?.columnId };
        });
        await window.atlas.providers.invoke('removePullRequestProjects', { id: providerId, repoFullName, number, projects: selections });
      }
      if (projDiff.added.length) {
        const selections = projDiff.added.map((id) => {
          const option = options.projects.find((p) => p.id === id);
          return { id, kind: option?.kind, columnId: option?.kind === 'classic' ? (option.columnId ?? option.columns?.[0]?.id) : undefined };
        });
        await window.atlas.providers.invoke('addPullRequestProjects', { id: providerId, repoFullName, number, projects: selections });
      }
      s.closeCustomModal();
      s.toast('success', 'Pull request updated', `#${number} metadata saved`);
      window.dispatchEvent(new CustomEvent('atlas:pr-updated', { detail: { providerId, repoFullName, number } }));
    } catch (err) {
      setError(errMsg(err));
    } finally { setBusy(false); }
  };

  return (
    <Modal title={`Manage PR #${number} metadata`} icon={<GitPullRequest size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={busy || optionsLoading} onClick={() => void save()}>{busy ? <Spinner size={13} /> : <CheckIcon size={14} />} {busy ? 'Saving…' : 'Save changes'}</button></>}>
      {error && <div className="modal-error">{error}</div>}
      {optionsError && <div className="notice warn"><AlertTriangle size={14} /><span>Could not load options: {optionsError}. Existing values can still be removed.</span></div>}
      <div className="field-grid">
        <Field label="Requested reviewers" hint="Add or remove individual reviewers after creation. Search loads provider pages on demand.">
          <MultiPick options={userOptions} value={reviewers} onChange={setReviewers} loading={optionsLoading} placeholder="alice, bob" remoteSearch={manageRemote ? remoteManageUsers : undefined} />
        </Field>
        <Field label="Requested teams" hint="Add or remove organization teams.">
          <MultiPick options={teamOptions} value={teamReviewers} onChange={setTeamReviewers} loading={optionsLoading} placeholder="team-slug" remoteSearch={manageRemote ? remoteManageTeams : undefined} />
        </Field>
        <Field label="Assignees" hint="Search provider users or pick from the loaded list.">
          <MultiPick options={userOptions} value={assignees} onChange={setAssignees} loading={optionsLoading} placeholder="alice, bob" remoteSearch={manageRemote ? remoteManageUsers : undefined} />
        </Field>
        <Field label="Labels" hint="Search provider labels or pick from the loaded list.">
          <MultiPick options={labelOptions} value={labels} onChange={setLabels} loading={optionsLoading} placeholder="bug, frontend" remoteSearch={manageRemote ? remoteManageLabels : undefined} />
        </Field>
        <Field label="Milestone">
          <div className="row u-gap-4 u-mb-4">
            <input className="input sm u-flex-1" value={milestoneQuery} onChange={(e) => setMilestoneQuery(e.target.value)} placeholder="Search milestones on provider" disabled={!manageRemote} />
            <button type="button" className="mini-btn" disabled={!manageRemote || milestoneSearchBusy} onClick={() => void searchManageMilestones()}>
              {milestoneSearchBusy ? <Spinner size={11} /> : <Search size={11} />} Search
            </button>
          </div>
          {milestoneSearchError && <div className="field-error u-mb-4">{milestoneSearchError}</div>}
          <select className="select" value={milestone} onChange={(e) => setMilestone(e.target.value)} disabled={optionsLoading}>
            <option value="">No milestone</option>
            {options.milestones.map((m) => <option key={m.number} value={String(m.number)}>{m.title}</option>)}
            {initialMilestoneTitle && !options.milestones.some((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase()) && <option value="">{initialMilestoneTitle} (current)</option>}
          </select>
        </Field>
        <Field label="Projects (add/remove)" hint="Toggles membership in accessible projects. Search paginates provider results.">
          <MultiPick options={projectOptions} value={projects} onChange={setProjects} loading={optionsLoading} placeholder="Select projects." remoteSearch={manageRemote ? remoteManageProjects : undefined} />
        </Field>
      </div>
    </Modal>
  );
}

void GitMerge;

function isIssueProvider(p: ProviderConfig): boolean {
  return ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'azure-devops', 'azure-devops-server', 'jira', 'jira-datacenter', 'trello'].includes(p.kind);
}

// ---------- Issue create ----------
function IssueCreateModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const providers = s.providers.filter(isIssueProvider);
  const [providerId, setProviderId] = useState(String(data.providerId ?? providers[0]?.id ?? ''));
  const [project, setProject] = useState(String(data.project ?? ''));
  const [options, setOptions] = useState<PullRequestOptions>(EMPTY_PR_OPTIONS);
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsError, setOptionsError] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [assignees, setAssignees] = useState<string[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [milestone, setMilestone] = useState('');
  const [projects, setProjects] = useState<string[]>([]);
  const [issueTypeId, setIssueTypeId] = useState('');
  const [templatePath, setTemplatePath] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const prov = providers.find((p) => p.id === providerId);
  const projectHint = prov?.kind === 'jira' || prov?.kind === 'jira-datacenter' ? 'Jira project key, e.g. ATLAS' : prov?.kind === 'trello' ? 'Trello board id (optionally id:Board Name)' : prov?.kind.startsWith('azure') ? 'Azure DevOps project name' : prov?.kind.startsWith('bitbucket') ? 'Not supported — Bitbucket has no issue API' : 'Repository full name, e.g. owner/repo';
  const optionsSupported = Boolean(prov && project.trim());

  useEffect(() => {
    if (!optionsSupported || !providerId || !project.trim()) {
      setOptions(EMPTY_PR_OPTIONS); setOptionsLoading(false); setOptionsError('');
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setOptionsLoading(true); setOptionsError('');
      window.atlas.providers.invoke('getIssueOptions', { id: providerId, repoFullName: project.trim() })
        .then((opts) => {
          if (cancelled) return;
          setOptions({
            users: Array.isArray(opts?.users) ? opts.users : [],
            labels: Array.isArray(opts?.labels) ? opts.labels : [],
            milestones: Array.isArray(opts?.milestones) ? opts.milestones : [],
            projects: Array.isArray(opts?.projects) ? opts.projects : [],
            issues: Array.isArray(opts?.issues) ? opts.issues : [],
            teams: Array.isArray(opts?.teams) ? opts.teams : [],
            suggestedReviewers: Array.isArray(opts?.suggestedReviewers) ? opts.suggestedReviewers : [],
            templates: Array.isArray(opts?.templates) ? opts.templates : [],
            issueTypes: Array.isArray(opts?.issueTypes) ? opts.issueTypes : [],
          });
        })
        .catch((err) => { if (!cancelled) { setOptions(EMPTY_PR_OPTIONS); setOptionsError(errMsg(err)); } })
        .finally(() => { if (!cancelled) setOptionsLoading(false); });
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [providerId, project, optionsSupported]);

  const userOptions = useMemo<PickOption[]>(() => options.users.map((u) => ({
    value: u.login, label: u.name && u.name !== u.login ? `${u.login} · ${u.name}` : u.login, hint: u.name ?? u.login,
  })), [options.users]);
  const labelOptions = useMemo<PickOption[]>(() => options.labels.map((l) => ({
    value: l.name, label: l.name, hint: l.description ?? l.name, color: l.color,
  })), [options.labels]);
  const projectOptions = useMemo<PickOption[]>(() => options.projects.map((p) => ({
    value: p.id, label: p.name, hint: p.kind === 'v2' ? 'GitHub Projects (v2)' : 'Classic project',
  })), [options.projects]);
  const templates = options.templates ?? [];

  const canRemoteIssueSearch = Boolean(prov && ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'azure-devops', 'azure-devops-server'].includes(prov.kind));
  const searchIssueOptionItems = async (kind: string, query: string, page = 1): Promise<Record<string, unknown>[]> => {
    if (!providerId || !project.trim()) return [];
    const res = await window.atlas.providers.invoke('searchPullRequestOptions', {
      id: providerId, repoFullName: project.trim(), kind, query, page, perPage: 50,
    });
    return res.items ?? [];
  };
  const remoteIssueUsers = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchIssueOptionItems('users', query, page);
    return items.map((raw) => {
      const u = raw as unknown as PullRequestUserOption;
      const login = u.login || '';
      return { value: login, label: u.name && u.name !== login ? `${login} (${u.name})` : login, hint: u.name ?? login };
    }).filter((o) => o.value);
  };
  const remoteIssueLabels = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchIssueOptionItems('labels', query, page);
    return items.map((raw) => {
      const l = raw as { name?: string; color?: string; description?: string };
      const name = l.name || '';
      return { value: name, label: name, hint: l.description ?? name, color: l.color };
    }).filter((o) => o.value);
  };
  const remoteIssueProjects = async (query: string, page = 1): Promise<PickOption[]> => {
    const items = await searchIssueOptionItems('projects', query, page);
    const found = items as unknown as PullRequestProjectOption[];
    if (found.length) {
      setOptions((prev) => {
        const map = new Map<string, PullRequestProjectOption>();
        for (const p of prev.projects ?? []) map.set(p.id, p);
        for (const p of found) if (p?.id) map.set(p.id, p);
        return { ...prev, projects: [...map.values()] };
      });
    }
    return found.filter((p) => p?.id).map((p) => ({
      value: p.id, label: p.name,
      hint: p.kind === 'v2' ? 'GitHub Projects (v2)' : 'Classic project',
    }));
  };
  const remoteIssueMilestones = async (query: string): Promise<void> => {
    if (!providerId || !project.trim()) return;
    try {
      const items = await searchIssueOptionItems('milestones', query);
      setOptions((prev) => {
        const map = new Map<number, PullRequestOptions['milestones'][number]>();
        for (const m of prev.milestones ?? []) map.set(m.number, m);
        for (const raw of items) {
          const m = raw as { number?: number; title?: string; state?: string; description?: string };
          if (!m.number || !m.title) continue;
          map.set(m.number, { ...(map.get(m.number) ?? { title: m.title }), ...m, number: m.number, title: m.title });
        }
        return { ...prev, milestones: [...map.values()].sort((a, b) => a.title.localeCompare(b.title)) };
      });
      s.toast('success', 'Milestones loaded', `${items.length} milestone(s) from provider`);
    } catch (err) { s.toast('error', 'Milestone search failed', errMsg(err)); }
  };

  const applyTemplate = (path: string): void => {
    setTemplatePath(path);
    const tpl = templates.find((t) => t.path === path);
    if (!tpl) return;
    setDescription(tpl.body);
    if (tpl.title) setTitle(tpl.title);
    if (tpl.labels && tpl.labels.length) {
      setLabels((prev) => [...new Set([...prev, ...tpl.labels!])]);
    }
  };

  const submit = async (): Promise<void> => {
    if (!providerId) { setError('Connect an issue provider first.'); return; }
    if (!title.trim()) { setError('Title is required.'); return; }
    if (!project.trim()) { setError('Project / repository is required.'); return; }
    setBusy(true); setError('');
    try {
      const isJira = prov?.kind === 'jira' || prov?.kind === 'jira-datacenter';
      const isTrello = prov?.kind === 'trello';
      const projectSelections = projects.map((id) => {
        const option = options.projects.find((p) => p.id === id);
        return { id, kind: option?.kind, columnId: option?.kind === 'classic' ? (option.columnId ?? option.columns?.[0]?.id) : undefined };
      });
      const selectedType = (options.issueTypes ?? []).find((t) => t.id === issueTypeId);
      const issue = await window.atlas.providers.invoke('createIssue', { id: providerId, input: {
        repoFullName: !isJira && !isTrello ? project.trim() : undefined,
        projectKey: isJira || isTrello ? project.trim() : undefined,
        title: title.trim(), description, labels, assignees,
        milestone: milestone ? Number(milestone) : undefined,
        projects: projectSelections.length ? projectSelections : undefined,
        issueTypeId: issueTypeId || undefined,
        issueTypeName: selectedType?.name,
        templatePath: templatePath || undefined,
      } });
      s.closeCustomModal();
      s.toast('success', 'Issue created', `${issue.key} ${issue.title}`);
      window.dispatchEvent(new CustomEvent('atlas:issue-created', { detail: { providerId, project: project.trim() } }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  if (providers.length === 0) {
    return (
      <Modal title="Create Issue" icon={<CircleDot size={19} color="var(--accent)" />} onClose={() => s.closeCustomModal()} footer={<button className="btn primary" onClick={() => { s.closeCustomModal(); s.setPreferencesOpen(true, 'Integrations'); }}>Open Integrations</button>}>
        <div className="empty-state u-p-16"><div className="es-icon"><CircleDot size={22} /></div><h3>Connect an issue tracker</h3><p>Connect Jira, Trello, GitHub, GitLab or Azure DevOps with your own token in Preferences ▸ Integrations.</p></div>
      </Modal>
    );
  }
  return (
    <Modal title="Create Issue" icon={<CircleDot size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => void submit()}>{busy ? <Spinner size={13} /> : <CircleDot size={14} />} {busy ? 'Creating…' : 'Create Issue'}</button></>}>
      {error && <div className="modal-error">{error}</div>}
      {optionsError && <div className="notice warn"><AlertTriangle size={14} /><span>Could not load issue options: {optionsError}. You can still enter values manually.</span></div>}
      <div className="field-grid">
        <Field label="Integration">
          <select className="select" value={providerId} onChange={(e) => { setProviderId(e.target.value); setOptions(EMPTY_PR_OPTIONS); setAssignees([]); setLabels([]); setMilestone(''); setProjects([]); setIssueTypeId(''); setTemplatePath(''); }}>
            {providers.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </Field>
        <Field label={prov?.kind === 'jira' || prov?.kind === 'jira-datacenter' ? 'Project key' : prov?.kind === 'trello' ? 'Board' : 'Repository / project'} hint={projectHint}>
          <input className="input" value={project} onChange={(e) => setProject(e.target.value)} placeholder={projectHint} />
        </Field>
        {templates.length > 0 && (
          <div className="span2">
            <Field label="Issue template / form" hint={`Detected ${templates.length} template(s) in .github/ISSUE_TEMPLATE. Selecting one fills the title/description/labels.`}>
              <select className="select" value={templatePath} onChange={(e) => applyTemplate(e.target.value)}>
                <option value="">Blank issue</option>
                {templates.map((t) => <option key={t.path} value={t.path}>{t.name}</option>)}
              </select>
            </Field>
          </div>
        )}
        <div className="span2">
          <Field label="Title"><input className="input" autoFocus value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        </div>
        <div className="span2">
          <Field label="Description" hint="Markdown supported; preview, mentions and URL attachments are available.">
            <MarkdownComposer
              value={description} onChange={setDescription} rows={7}
              providerId={providerId} repoFullName={project.trim()}
              mentions={[...assignees]}
              placeholder="Describe the issue…"
            />
          </Field>
        </div>
        {(optionsLoading) && <div className="span2 row dim u-fs-11-5"><Spinner size={12} /> Loading assignees, labels, milestones, issue types, projects and templates…</div>}
        <Field label="Assignees">
          <MultiPick options={userOptions} value={assignees} onChange={setAssignees} loading={optionsLoading} placeholder="alice, bob" remoteSearch={canRemoteIssueSearch ? remoteIssueUsers : undefined} />
        </Field>
        <Field label="Labels" hint={labelOptions.length ? 'Pick provider labels.' : 'No provider label list available; enter comma-separated labels.'}>
          <MultiPick options={labelOptions} value={labels} onChange={setLabels} loading={optionsLoading} placeholder="bug, frontend" remoteSearch={(prov?.kind.startsWith('github') || prov?.kind.startsWith('gitlab')) ? remoteIssueLabels : undefined} />
        </Field>
        <Field label="Milestone">
          <div className="row u-gap-4 u-mb-4">
            <button type="button" className="mini-btn" disabled={!canRemoteIssueSearch || optionsLoading} onClick={() => void remoteIssueMilestones('')} title="Load milestones from the provider">
              <Search size={11} /> Search milestones
            </button>
          </div>
          <select className="select" value={milestone} onChange={(e) => setMilestone(e.target.value)} disabled={optionsLoading}>
            <option value="">No milestone</option>
            {options.milestones.map((m) => <option key={m.number} value={String(m.number)}>{m.title}</option>)}
          </select>
        </Field>
        <Field label="Issue type" hint={(options.issueTypes ?? []).length ? 'Choose an organization issue type (Bug, Feature, Task…).' : 'No issue types available for this repository/org.'}>
          <select className="select" value={issueTypeId} onChange={(e) => setIssueTypeId(e.target.value)} disabled={optionsLoading || !(options.issueTypes ?? []).length}>
            <option value="">{((options.issueTypes ?? []).length ? 'No issue type' : 'No issue types')}</option>
            {(options.issueTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Projects" hint="Add the issue to selected classic or Projects v2 boards.">
          <MultiPick options={projectOptions} value={projects} onChange={setProjects} loading={optionsLoading} placeholder="Select projects." remoteSearch={prov?.kind.startsWith('github') ? remoteIssueProjects : undefined} />
        </Field>
        <div className="span2">
          {options.issueTypes && options.issueTypes.length === 0 && <div className="field-hint">Issue types require organization-level issue types to be enabled; labels and milestones work without them.</div>}
        </div>
      </div>
    </Modal>
  );
}

function IssueManageModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const providerId = String(data.providerId ?? '');
  const project = String(data.project ?? '');
  const issueNumber = Number(data.issueNumber ?? 0);
  const issueKey = String(data.issueKey ?? `#${issueNumber}`);
  const initialAssignees = useMemo(() => (Array.isArray(data.assignees) ? data.assignees : data.assignee ? [data.assignee] : []).map(String), [data]);
  const initialLabels = useMemo(() => (Array.isArray(data.labels) ? data.labels : []).map(String), [data]);
  const initialMilestoneTitle = String(data.milestone ?? '');
  const initialProjectIds = useMemo(() => (Array.isArray(data.projects) ? data.projects : []).map((p) => (typeof p === 'string' ? p : String((p as Record<string, unknown>).id ?? ''))).filter(Boolean), [data]);
  const initialTypeId = data.issueTypeId ? String(data.issueTypeId) : '';
  const [options, setOptions] = useState<PullRequestOptions>(EMPTY_PR_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [assignees, setAssignees] = useState<string[]>(initialAssignees);
  const [labels, setLabels] = useState<string[]>(initialLabels);
  const [milestone, setMilestone] = useState('');
  const [projects, setProjects] = useState<string[]>(initialProjectIds);
  const [issueTypeId, setIssueTypeId] = useState(initialTypeId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!providerId || !project) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true); setOptionsError('');
    window.atlas.providers.invoke('getIssueOptions', { id: providerId, repoFullName: project })
      .then((opts) => {
        if (cancelled) return;
        const next: PullRequestOptions = {
          users: Array.isArray(opts?.users) ? opts.users : [],
          labels: Array.isArray(opts?.labels) ? opts.labels : [],
          milestones: Array.isArray(opts?.milestones) ? opts.milestones : [],
          projects: Array.isArray(opts?.projects) ? opts.projects : [],
          issues: Array.isArray(opts?.issues) ? opts.issues : [],
          teams: Array.isArray(opts?.teams) ? opts.teams : [],
          suggestedReviewers: Array.isArray(opts?.suggestedReviewers) ? opts.suggestedReviewers : [],
          templates: Array.isArray(opts?.templates) ? opts.templates : [],
          issueTypes: Array.isArray(opts?.issueTypes) ? opts.issueTypes : [],
        };
        setOptions(next);
        const match = next.milestones.find((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase());
        if (match) setMilestone(String(match.number));
      })
      .catch((err) => { if (!cancelled) setOptionsError(errMsg(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [providerId, project, initialMilestoneTitle]);

  const userOptions = useMemo<PickOption[]>(() => options.users.map((u) => ({
    value: u.login, label: u.name && u.name !== u.login ? `${u.login} · ${u.name}` : u.login, hint: u.name ?? u.login,
  })), [options.users]);
  const labelOptions = useMemo<PickOption[]>(() => options.labels.map((l) => ({
    value: l.name, label: l.name, hint: l.description ?? l.name, color: l.color,
  })), [options.labels]);
  const projectOptions = useMemo<PickOption[]>(() => options.projects.map((p) => ({
    value: p.id, label: p.name, hint: p.kind === 'v2' ? 'GitHub Projects (v2)' : 'Classic project',
  })), [options.projects]);

  const save = async (): Promise<void> => {
    if (!providerId || !project || !issueNumber) return;
    setBusy(true); setError('');
    try {
      const prevMilestone = options.milestones.find((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase());
      const baseArgs = { id: providerId, project, repoFullName: project, issueKey, issueNumber };
      await window.atlas.providers.invoke('updateIssue', {
        ...baseArgs, assignees, labels,
        milestone: milestone ? Number(milestone) : (prevMilestone ? null : undefined),
        issueTypeId: issueTypeId || null,
      });
      const addedProjects = projects.filter((id) => !initialProjectIds.includes(id));
      const removedProjects = initialProjectIds.filter((id) => !projects.includes(id));
      if (addedProjects.length) {
        await window.atlas.providers.invoke('addIssueProjects', { ...baseArgs, projects: addedProjects.map((id) => {
          const option = options.projects.find((p) => p.id === id);
          return { id, kind: option?.kind, columnId: option?.kind === 'classic' ? (option.columnId ?? option.columns?.[0]?.id) : undefined };
        }) });
      }
      if (removedProjects.length) {
        await window.atlas.providers.invoke('removeIssueProjects', { ...baseArgs, projects: removedProjects.map((id) => {
          const option = options.projects.find((p) => p.id === id);
          return { id, kind: option?.kind, columnId: option?.columnId };
        }) });
      }
      s.closeCustomModal();
      s.toast('success', 'Issue updated', `${issueKey} metadata saved`);
      window.dispatchEvent(new CustomEvent('atlas:issue-updated', { detail: { providerId, project, issueNumber } }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Manage issue ${issueKey} metadata`} icon={<CircleDot size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="md"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={busy || loading} onClick={() => void save()}>{busy ? <Spinner size={13} /> : <CheckIcon size={14} />} {busy ? 'Saving…' : 'Save changes'}</button></>}>
      {error && <div className="modal-error">{error}</div>}
      {optionsError && <div className="notice warn"><AlertTriangle size={14} /><span>Could not load options: {optionsError}</span></div>}
      <Field label="Assignees">
        <MultiPick options={userOptions} value={assignees} onChange={setAssignees} loading={loading} placeholder="alice, bob" />
      </Field>
      <Field label="Labels">
        <MultiPick options={labelOptions} value={labels} onChange={setLabels} loading={loading} placeholder="bug, frontend" />
      </Field>
      <Field label="Milestone">
        <select className="select" value={milestone} onChange={(e) => setMilestone(e.target.value)} disabled={loading}>
          <option value="">No milestone</option>
          {options.milestones.map((m) => <option key={m.number} value={String(m.number)}>{m.title}</option>)}
        </select>
      </Field>
      <Field label="Issue type" hint={(options.issueTypes ?? []).length ? 'Change the issue type.' : 'No issue types available.'}>
        <select className="select" value={issueTypeId} onChange={(e) => setIssueTypeId(e.target.value)} disabled={loading || !(options.issueTypes ?? []).length}>
          <option value="">No issue type</option>
          {(options.issueTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </Field>
      <Field label="Projects (add/remove)" hint="Toggles membership in accessible projects.">
        {projectOptions.length ? <MultiPick options={projectOptions} value={projects} onChange={setProjects} loading={loading} placeholder="Select projects…" /> : <input className="input" disabled placeholder="No accessible projects" />}
      </Field>
    </Modal>
  );
}

// ---------- Issue edit (full form) ----------
function IssueEditModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const providerId = String(data.providerId ?? '');
  const project = String(data.project ?? '');
  const provider = s.providers.find((p) => p.id === providerId);
  const issueNumber = Number(data.issueNumber ?? 0);
  const issueKey = String(data.issueKey ?? `#${issueNumber}`);
  const issueId = String(data.issueId ?? issueKey);
  const initialAssignees = useMemo(() => (Array.isArray(data.assignees) ? data.assignees : []).map(String), [data]);
  const initialLabels = useMemo(() => (Array.isArray(data.labels) ? data.labels : []).map(String), [data]);
  const initialMilestoneTitle = String(data.milestone ?? '');
  const initialProjectIds = useMemo(() => (Array.isArray(data.projects) ? data.projects : [])
    .map((p) => (typeof p === 'string' ? p : String((p as Record<string, unknown>).id ?? ''))).filter(Boolean), [data]);
  const initialTypeId = data.issueTypeId ? String(data.issueTypeId) : '';
  const initialStatus = String(data.status ?? '');
  const [title, setTitle] = useState(String(data.title ?? ''));
  const [description, setDescription] = useState(String(data.description ?? ''));
  const [status, setStatus] = useState(initialStatus);
  const [assignees, setAssignees] = useState<string[]>(initialAssignees);
  const [labels, setLabels] = useState<string[]>(initialLabels);
  const [milestone, setMilestone] = useState('');
  const [milestoneQuery, setMilestoneQuery] = useState('');
  const [projects, setProjects] = useState<string[]>(initialProjectIds);
  const [issueTypeId, setIssueTypeId] = useState(initialTypeId);
  const [options, setOptions] = useState<PullRequestOptions>(EMPTY_PR_OPTIONS);
  const [loading, setLoading] = useState(true);
  const [optionsError, setOptionsError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!providerId || !project) { setLoading(false); return; }
    let cancelled = false;
    setLoading(true); setOptionsError('');
    window.atlas.providers.invoke('getIssueOptions', { id: providerId, repoFullName: project })
      .then((opts) => {
        if (cancelled) return;
        const next: PullRequestOptions = {
          users: Array.isArray(opts?.users) ? opts.users : [],
          labels: Array.isArray(opts?.labels) ? opts.labels : [],
          milestones: Array.isArray(opts?.milestones) ? opts.milestones : [],
          projects: Array.isArray(opts?.projects) ? opts.projects : [],
          issues: Array.isArray(opts?.issues) ? opts.issues : [],
          teams: Array.isArray(opts?.teams) ? opts.teams : [],
          suggestedReviewers: Array.isArray(opts?.suggestedReviewers) ? opts.suggestedReviewers : [],
          templates: Array.isArray(opts?.templates) ? opts.templates : [],
          issueTypes: Array.isArray(opts?.issueTypes) ? opts.issueTypes : [],
        };
        setOptions(next);
        const match = next.milestones.find((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase());
        if (match) setMilestone(String(match.number));
      })
      .catch((err) => { if (!cancelled) setOptionsError(errMsg(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [providerId, project, initialMilestoneTitle]);

  const userOptions = useMemo<PickOption[]>(() => options.users.map((u) => ({
    value: u.login, label: u.name && u.name !== u.login ? `${u.login} (${u.name})` : u.login, hint: u.name ?? u.login,
  })), [options.users]);
  const labelOptions = useMemo<PickOption[]>(() => options.labels.map((l) => ({
    value: l.name, label: l.name, hint: l.description ?? l.name, color: l.color,
  })), [options.labels]);
  const projectOptions = useMemo<PickOption[]>(() => options.projects.map((p) => ({
    value: p.id, label: p.name, hint: p.kind === 'v2' ? 'GitHub Projects (v2)' : 'Classic project',
  })), [options.projects]);
  const canRemote = Boolean(providerId && project && provider && (provider.kind.startsWith('github') || provider.kind.startsWith('gitlab') || provider.kind.startsWith('azure')));
  const searchOptionItems = async (kind: string, query: string, page = 1): Promise<Record<string, unknown>[]> => {
    const res = await window.atlas.providers.invoke('searchPullRequestOptions', {
      id: providerId, repoFullName: project, kind, query, page, perPage: 50,
    });
    return res.items ?? [];
  };
  const remoteUsers = async (query: string, page = 1): Promise<PickOption[]> => (await searchOptionItems('users', query, page)).map((raw) => {
    const u = raw as unknown as PullRequestUserOption;
    const login = u.login || '';
    return { value: login, label: u.name && u.name !== login ? `${login} (${u.name})` : login, hint: u.name ?? login };
  }).filter((o) => o.value);
  const remoteLabels = async (query: string, page = 1): Promise<PickOption[]> => (await searchOptionItems('labels', query, page)).map((raw) => {
    const l = raw as { name?: string; color?: string; description?: string };
    const name = l.name || '';
    return { value: name, label: name, hint: l.description ?? name, color: l.color };
  }).filter((o) => o.value);
  const remoteProjects = async (query: string, page = 1): Promise<PickOption[]> => {
    const found = (await searchOptionItems('projects', query, page)) as unknown as PullRequestProjectOption[];
    if (found.length) {
      setOptions((prev) => {
        const map = new Map<string, PullRequestProjectOption>();
        for (const p of prev.projects ?? []) map.set(p.id, p);
        for (const p of found) if (p?.id) map.set(p.id, p);
        return { ...prev, projects: [...map.values()] };
      });
    }
    return found.filter((p) => p?.id).map((p) => ({ value: p.id, label: p.name, hint: p.kind === 'v2' ? 'GitHub Projects (v2)' : 'Classic project' }));
  };
  const searchMilestones = async (): Promise<void> => {
    if (!canRemote) return;
    try {
      const items = await searchOptionItems('milestones', milestoneQuery.trim(), 1);
      const loaded = items as unknown as { number?: number; title?: string; state?: string; description?: string }[];
      setOptions((prev) => {
        const map = new Map<number, PullRequestOptions['milestones'][number]>();
        for (const m of prev.milestones ?? []) map.set(m.number, m);
        for (const m of loaded) if (m.number && m.title) map.set(m.number, { ...(map.get(m.number) ?? { title: m.title }), ...m, number: m.number, title: m.title });
        return { ...prev, milestones: [...map.values()].sort((a, b) => a.title.localeCompare(b.title)) };
      });
    } catch (err) { setOptionsError(errMsg(err)); }
  };

  const save = async (): Promise<void> => {
    if (!providerId || !project) return;
    if (!title.trim()) { setError('Title is required.'); return; }
    setBusy(true); setError('');
    try {
      const baseArgs = { id: providerId, project, repoFullName: project, issueKey, issueNumber };
      const prevMilestone = options.milestones.find((m) => m.title.toLowerCase() === initialMilestoneTitle.toLowerCase());
      await window.atlas.providers.invoke('updateIssue', {
        ...baseArgs, title: title.trim(), description, assignees, labels,
        milestone: milestone ? Number(milestone) : (prevMilestone ? null : undefined),
        issueTypeId: issueTypeId || null,
      });
      if (status.trim() && status.trim() !== initialStatus.trim()) {
        await window.atlas.providers.invoke('updateIssueStatus', {
          id: providerId, issueKey, status: status.trim(), project: project || undefined,
        });
      }
      const addedProjects = projects.filter((id) => !initialProjectIds.includes(id));
      const removedProjects = initialProjectIds.filter((id) => !projects.includes(id));
      if (addedProjects.length) {
        await window.atlas.providers.invoke('addIssueProjects', { ...baseArgs, projects: addedProjects.map((id) => {
          const option = options.projects.find((p) => p.id === id);
          return { id, kind: option?.kind, columnId: option?.kind === 'classic' ? (option.columnId ?? option.columns?.[0]?.id) : undefined };
        }) });
      }
      if (removedProjects.length) {
        await window.atlas.providers.invoke('removeIssueProjects', { ...baseArgs, projects: removedProjects.map((id) => {
          const option = options.projects.find((p) => p.id === id);
          return { id, kind: option?.kind, columnId: option?.columnId };
        }) });
      }
      s.closeCustomModal();
      s.toast('success', 'Issue updated', `${issueKey} saved`);
      window.dispatchEvent(new CustomEvent('atlas:issue-updated', { detail: { providerId, project, issueNumber } }));
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };

  const attachmentIssueKey = provider?.kind === 'trello' ? issueId : issueKey;
  const mentions = [...new Set([...options.users.map((u) => u.login), ...initialAssignees, ...assignees])].filter(Boolean);
  const statusHint = provider?.kind.startsWith('github') ? 'Use "closed" to close or "open" to reopen.' : provider?.kind.startsWith('gitlab') ? 'Use "closed" to close or "open" to reopen.' : provider?.kind.startsWith('azure') ? 'Target work item state, e.g. Active, Resolved, Closed.' : provider?.kind.startsWith('jira') ? 'Target status or transition name, e.g. In Progress, Done.' : provider?.kind === 'trello' ? 'Target list name or list id.' : 'Target status.';

  return (
    <Modal title={`Edit issue ${issueKey}`} icon={<CircleDot size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={busy} onClick={() => void save()}>{busy ? <Spinner size={13} /> : <CheckIcon size={14} />} {busy ? 'Saving.' : 'Save issue'}</button></>}>
      {error && <div className="modal-error">{error}</div>}
      {optionsError && <div className="notice warn"><AlertTriangle size={14} /><span>Could not load provider options: {optionsError}. You can still edit title, description and status.</span></div>}
      <div className="field-grid">
        <div className="span2">
          <Field label="Title"><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        </div>
        <div className="span2">
          <Field label="Description" hint="Markdown supported with preview, task-list toggles, mentions and attachment upload/URLs.">
            <MarkdownComposer
              value={description} onChange={setDescription} rows={7}
              providerId={providerId} repoFullName={project} issueKey={attachmentIssueKey}
              mentions={mentions} placeholder="Describe the issue."
            />
          </Field>
        </div>
        <Field label="Status / state" hint={statusHint}>
          <input className="input" value={status} onChange={(e) => setStatus(e.target.value)} placeholder={initialStatus || 'Status'} />
        </Field>
        <Field label="Assignees">
          <MultiPick options={userOptions} value={assignees} onChange={setAssignees} loading={loading} placeholder="alice, bob" remoteSearch={canRemote ? remoteUsers : undefined} />
        </Field>
        <Field label="Labels" hint={labelOptions.length ? 'Pick provider labels.' : 'No provider label list; comma-separated labels still work.'}>
          <MultiPick options={labelOptions} value={labels} onChange={setLabels} loading={loading} placeholder="bug, frontend" remoteSearch={(provider?.kind.startsWith('github') || provider?.kind.startsWith('gitlab')) ? remoteLabels : undefined} />
        </Field>
        <Field label="Milestone">
          {canRemote && (
            <div className="row u-gap-4 u-mb-4">
              <input className="input sm u-flex-1" value={milestoneQuery} onChange={(e) => setMilestoneQuery(e.target.value)} placeholder="Search milestones on provider" />
              <button type="button" className="mini-btn" onClick={() => void searchMilestones()}><Search size={11} /> Search</button>
            </div>
          )}
          <select className="select" value={milestone} onChange={(e) => setMilestone(e.target.value)} disabled={loading}>
            <option value="">No milestone</option>
            {options.milestones.map((m) => <option key={m.number} value={String(m.number)}>{m.title}</option>)}
          </select>
        </Field>
        <Field label="Issue type" hint={(options.issueTypes ?? []).length ? 'Change the work item / issue type.' : 'No issue types available for this provider.'}>
          <select className="select" value={issueTypeId} onChange={(e) => setIssueTypeId(e.target.value)} disabled={loading || !(options.issueTypes ?? []).length}>
            <option value="">No issue type</option>
            {(options.issueTypes ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </Field>
        <Field label="Projects (add/remove)" hint="GitHub Projects / classic project membership.">
          <MultiPick options={projectOptions} value={projects} onChange={setProjects} loading={loading} placeholder="Select projects." remoteSearch={provider?.kind.startsWith('github') ? remoteProjects : undefined} />
        </Field>
      </div>
    </Modal>
  );
}

// ---------- Gitflow ----------
function GitflowModal() {
  const s = useApp();
  const a = requireRepo();
  const [status, setStatus] = useState<GitflowStatus | null>(null);
  const [cfg, setCfg] = useState<GitflowConfig>({ ...DEFAULT_GITFLOW });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [feature, setFeature] = useState('');
  const [release, setRelease] = useState('');
  const [hotfix, setHotfix] = useState('');
  const [finishSel, setFinishSel] = useState<Record<string, string>>({ feature: '', release: '', hotfix: '' });
  const [editCfg, setEditCfg] = useState(false);

  const reload = async (): Promise<void> => {
    if (!a) { setLoading(false); return; }
    try {
      const st = await window.atlas.git.invoke(a.repoPath, 'getGitflow', undefined);
      setStatus(st); setCfg(st.config);
    } catch (err) { setError(errMsg(err)); } finally { setLoading(false); }
  };
  useEffect(() => { void reload(); }, []);

  const run = async (label: string, fn: () => Promise<void>): Promise<void> => {
    if (!a) return;
    setBusy(label); setError('');
    try { await fn(); await reload(); } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const setC = <K extends keyof GitflowConfig>(k: K, v: GitflowConfig[K]): void => setCfg((c) => ({ ...c, [k]: v }));

  const start = (type: GitflowBranchType, name: string): Promise<void> => run(`start-${type}`, async () => {
    if (!a || !name.trim()) throw new Error('Enter a name for the new branch.');
    const snap = await s.git(a.repoPath, 'startGitflow', { type, name: name.trim() }, { silent: true });
    s.toast('success', `Gitflow ${type} started`, `${snap.head.branch}`);
    if (type === 'feature') setFeature(''); else if (type === 'release') setRelease(''); else setHotfix('');
  });
  const finish = (type: GitflowBranchType): Promise<void> => run(`finish-${type}`, async () => {
    const name = finishSel[type];
    if (!a || !name) throw new Error(`Select a ${type} branch to finish.`);
    const snap = await s.git(a.repoPath, 'finishGitflow', { type, name }, { silent: true });
    if (snap.operation.kind) s.toast('warning', 'Gitflow paused with conflicts', 'Resolve conflicts, then use Continue or Abort in the Gitflow panel or right panel.');
    else s.toast('success', `Gitflow ${type} finished`, name);
  });

  const cfgFields = (
    <div className="field-grid">
      <Field label="Main branch"><input className="input" value={cfg.main} onChange={(e) => setC('main', e.target.value)} /></Field>
      <Field label="Develop branch"><input className="input" value={cfg.develop} onChange={(e) => setC('develop', e.target.value)} /></Field>
      <Field label="Feature prefix"><input className="input" value={cfg.featurePrefix} onChange={(e) => setC('featurePrefix', e.target.value)} /></Field>
      <Field label="Release prefix"><input className="input" value={cfg.releasePrefix} onChange={(e) => setC('releasePrefix', e.target.value)} /></Field>
      <Field label="Hotfix prefix"><input className="input" value={cfg.hotfixPrefix} onChange={(e) => setC('hotfixPrefix', e.target.value)} /></Field>
      <Field label="Version tag prefix"><input className="input" value={cfg.versionTagPrefix} onChange={(e) => setC('versionTagPrefix', e.target.value)} /></Field>
      <Field label="Tag message template" hint="Use {version} as a placeholder."><input className="input" value={cfg.tagMessage} onChange={(e) => setC('tagMessage', e.target.value)} /></Field>
      <div className="stack sm u-pt-20">
        <Check label="Rebase feature onto develop before finishing" checked={cfg.rebaseFeatureOnDevelop} onChange={(v) => setC('rebaseFeatureOnDevelop', v)} />
        <Check label="Keep submodules current" checked={cfg.keepSubmodulesUpToDate} onChange={(v) => setC('keepSubmodulesUpToDate', v)} />
      </div>
    </div>
  );

  return (
    <Modal title="Gitflow" icon={<GitFork size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="lg"
      footer={<><div className="mf-spacer" /><button className="btn" disabled={Boolean(busy)} onClick={() => s.closeCustomModal()}>Close</button></>}>
      {!a && <div className="notice error"><AlertTriangle size={14} /><span>Open a repository first.</span></div>}
      {error && <div className="modal-error">{error}</div>}
      {loading && <div className="row"><Spinner size={15} /> Reading Gitflow state…</div>}
      {!loading && status && a && (
        <>
          <div className="notice info"><GitFork size={15} /><span>Main: <b>{status.config.main}</b> · Develop: <b>{status.config.develop}</b> · Features <code>{status.config.featurePrefix}*</code> · Releases <code>{status.config.releasePrefix}*</code> · Hotfixes <code>{status.config.hotfixPrefix}*</code> · Tags <code>{status.config.versionTagPrefix}{'{version}'}</code></span></div>
          {!status.initialized ? (
            <>
              <div className="notice warn"><AlertTriangle size={15} /><span>Gitflow is not initialized for this repository. Configure branches and prefixes, then initialize (creates the develop branch from main).</span></div>
              {cfgFields}
              <div className="row"><button className="btn primary" disabled={Boolean(busy)} onClick={() => void run('init', async () => { await s.git(a.repoPath, 'initGitflow', { config: cfg }, { silent: true }); s.toast('success', 'Gitflow initialized'); })}>{busy === 'init' ? <Spinner size={13} /> : <Play size={14} />} Initialize Gitflow</button></div>
            </>
          ) : (
            <>
              {status.pending && (
                <div className="operation-card u-m-0">
                  <div className="op-title"><AlertTriangle size={15} color="var(--warning)" /> Pending Gitflow finish: {status.pending.type} “{status.pending.branch}”</div>
                  <div className="op-desc">Step: {status.pending.step}{status.pending.inProgress ? ' (waiting for a conflict resolution or merge completion)' : ''}. Resolve any conflicts in the conflict editor, stage the files, then continue. Aborting stops the Gitflow operation; the feature branch is kept.</div>
                  <div className="op-actions">
                    <button className="btn primary sm" disabled={Boolean(busy)} onClick={() => void finish(status.pending!.type)}><Play size={13} /> Continue Gitflow finish</button>
                    <button className="btn danger-outline sm" disabled={Boolean(busy)} onClick={() => void run('abort', async () => { const snap = await s.git(a.repoPath, 'abortGitflow', undefined, { silent: true }); s.toast('info', 'Gitflow aborted', `Current branch: ${snap.head.branch ?? 'detached'}`); })}><X size={13} /> Abort Gitflow</button>
                  </div>
                </div>
              )}
              <div className="two-col u-grid-cols-1fr-1fr">
                {([
                  ['feature', 'Feature', status.branches.features, feature, setFeature, 'login-form'],
                  ['release', 'Release', status.branches.releases, release, setRelease, '1.2.0'],
                  ['hotfix', 'Hotfix', status.branches.hotfixes, hotfix, setHotfix, '1.2.1'],
                ] as [GitflowBranchType, string, string[], string, (v: string) => void, string][]).map(([type, label, branches, val, setVal, ph]) => (
                  <div key={type} className="card u-m-0">
                    <h3><GitBranch size={14} /> {label}</h3>
                    <div className="row u-mb-10">
                      <input className="input sm" value={val} onChange={(e) => setVal(e.target.value)} placeholder={`${type === 'feature' ? status.config.featurePrefix : type === 'release' ? status.config.releasePrefix : status.config.hotfixPrefix}${ph}`} />
                      <button className="btn primary sm" disabled={Boolean(busy) || !val.trim()} onClick={() => void start(type, val)}>{busy === `start-${type}` ? <Spinner size={12} /> : <Plus size={13} />} Start</button>
                    </div>
                    <div className="field-hint u-mb-6">{type === 'feature' ? `Starts from ${status.config.develop}.` : type === 'release' ? `Starts from ${status.config.develop}; finishes into ${status.config.main}, tags, back-merges to ${status.config.develop}.` : `Starts from ${status.config.main}; finishes into ${status.config.main}, tags, back-merges to ${status.config.develop}.`}</div>
                    <div className="row">
                      <select className="select sm" value={finishSel[type]} onChange={(e) => setFinishSel((cur) => ({ ...cur, [type]: e.target.value }))}>
                        <option value="">{branches.length ? `Select ${type} to finish…` : `No open ${type} branches`}</option>
                        {branches.map((b) => <option key={b} value={b}>{status.config[type === 'feature' ? 'featurePrefix' : type === 'release' ? 'releasePrefix' : 'hotfixPrefix']}{b}</option>)}
                      </select>
                      <button className="btn sm" disabled={Boolean(busy) || !finishSel[type]} onClick={() => void finish(type)}>{busy === `finish-${type}` ? <Spinner size={12} /> : <GitMerge size={13} />} Finish</button>
                    </div>
                  </div>
                ))}
              </div>
              <div>
                <button className="link-btn" onClick={() => setEditCfg((v) => !v)}>{editCfg ? 'Hide' : 'Edit'} Gitflow configuration {editCfg ? <ChevronUp size={13} /> : <ChevronDown size={13} />}</button>
                {editCfg && (
                  <div className="u-mt-10">
                    {cfgFields}
                    <div className="row u-mt-10"><button className="btn primary sm" disabled={Boolean(busy)} onClick={() => void run('save', async () => { await window.atlas.git.invoke(a.repoPath, 'saveGitflow', { config: cfg }); s.toast('success', 'Gitflow configuration saved'); })}>Save configuration</button><button className="btn sm" onClick={() => setCfg(status.config)}>Revert</button></div>
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </Modal>
  );
}

// ---------- Submodule ----------
function SubmoduleAddModal() {
  const s = useApp();
  const a = requireRepo();
  const [url, setUrl] = useState('');
  const [path, setPath] = useState('');
  const [branch, setBranch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async (): Promise<void> => {
    if (!a) return;
    if (!url.trim() || !path.trim()) { setError('URL and path are required.'); return; }
    setBusy(true); setError('');
    try {
      await s.git(a.repoPath, 'submoduleAction', { action: 'add', url: url.trim(), path: path.trim(), branch: branch.trim() || undefined });
      s.closeCustomModal(); s.toast('success', 'Submodule added', path.trim());
    } catch (err) { setError(errMsg(err)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Add Submodule" icon={<Layers size={19} color="var(--accent)" />} onClose={() => { if (!busy) s.closeCustomModal(); }} size="sm"
      footer={<><button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button><button className="btn primary" disabled={busy || !a} onClick={() => void submit()}>{busy ? <Spinner size={13} /> : <Plus size={14} />} Add submodule</button></>}>
      {error && <div className="modal-error">{error}</div>}
      <Field label="Repository URL" hint="HTTPS, SSH or a local path. For local paths, Git's file transport is enabled only for that explicit path."><input className="input" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://host/org/library.git" /></Field>
      <Field label="Path in repository"><input className="input" value={path} onChange={(e) => setPath(e.target.value)} placeholder="libs/library" /></Field>
      <Field label="Track branch (optional)"><input className="input" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="main" /></Field>
    </Modal>
  );
}

// ---------- Provider repositories browser ----------
function ProviderReposModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const providerId = String(data.providerId ?? '');
  const provider = s.providers.find((p) => p.id === providerId);
  const [repos, setRepos] = useState<ProviderRepository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const load = (): void => {
    setLoading(true); setError('');
    window.atlas.providers.invoke('listRepositories', { id: providerId }).then(setRepos).catch((err) => setError(errMsg(err))).finally(() => setLoading(false));
  };
  useEffect(load, [providerId]);
  const shown = repos.filter((r) => !query.trim() || `${r.fullName} ${r.description ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Modal title={`${provider?.label ?? 'Provider'} repositories`} icon={<FolderGit2 size={19} color="var(--accent)" />} onClose={() => s.closeCustomModal()} size="lg"
      footer={<><span className="dim u-fs-11-5 u-mr-auto">{repos.length} repositories accessible with this token</span><button className="btn" onClick={load}><RefreshCw size={13} /> Refresh</button><button className="btn primary" onClick={() => s.closeCustomModal()}>Close</button></>}>
      {error && <div className="modal-error">{error}</div>}
      <div className="commit-search u-w-100pct"><Search size={13} color="var(--text-4)" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter repositories…" className="u-w-100pct" /></div>
      {loading && <div className="row"><Spinner size={15} /> Loading repositories…</div>}
      {!loading && !error && shown.length === 0 && <div className="left-empty">No repositories found.</div>}
      <div className="modal-list u-max-h-50vh u-ov-auto">
        {shown.map((r) => (
          <div key={r.id} className="provider-repo-row">
            <div className="prr-main">
              <div className="prr-name">{r.fullName} {r.private && <span className="badge amber">private</span>} {r.defaultBranch && <span className="badge">default: {r.defaultBranch}</span>}</div>
              <div className="prr-sub">{r.description || r.cloneUrl}</div>
            </div>
            <button className="mini-btn" title="Open in browser" onClick={() => void window.atlas.app.openExternalUrl(r.webUrl)}><ExternalLink size={12} /></button>
            <button className="mini-btn" title="Copy clone URL" onClick={async () => { await window.atlas.app.clipboardWrite(r.cloneUrl); s.toast('success', 'Copied clone URL', r.cloneUrl); }}><Copy size={12} /></button>
            <button className="mini-btn accent" onClick={() => { s.openCustomModal('clone', { url: r.cloneUrl }); }}><Download size={12} /> Clone…</button>
          </div>
        ))}
      </div>
    </Modal>
  );
}
