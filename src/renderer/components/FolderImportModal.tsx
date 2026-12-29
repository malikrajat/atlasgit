import { useMemo, useState } from 'react';
import {
  AlertTriangle, CheckCircle2, FolderGit2, FolderOpen, FolderSearch, Layers, RefreshCw, Search, X,
} from 'lucide-react';
import { useApp } from '../store';
import type { FolderImportResult, FolderScanResult } from '../../shared/types';
import { Modal, Spinner } from './ui';

type Phase = 'idle' | 'scanning' | 'ready' | 'importing' | 'done' | 'error';

const GROUP_COLORS = ['#6f8cff', '#4f9cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee', '#facc15'];

function errMsg(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.split('\n').slice(0, 3).join('\n')}` : ''}`;
  }
  return String(err);
}

function baseName(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() ?? 'Imported repositories';
}

/**
 * Bulk import workflow: pick one "master" folder, scan it for real Git
 * repositories (plain folders are skipped), choose which ones to import and
 * optionally place them into a new or existing repo group. Repositories are
 * added to the known-repo list without opening a tab for each one.
 */
export function FolderImportModal({ data }: { data?: Record<string, unknown> }) {
  const s = useApp();
  const initialGroup = typeof data?.groupId === 'string' ? data.groupId : '';
  const [phase, setPhase] = useState<Phase>('idle');
  const [root, setRoot] = useState('');
  const [depth, setDepth] = useState(6);
  const [scan, setScan] = useState<FolderScanResult | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [groupSel, setGroupSel] = useState(initialGroup);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupColor, setNewGroupColor] = useState(GROUP_COLORS[0]);
  const [result, setResult] = useState<FolderImportResult | null>(null);
  const busy = phase === 'scanning' || phase === 'importing';

  const scanFolder = async (folder: string, nextDepth: number): Promise<void> => {
    setPhase('scanning'); setError(''); setResult(null);
    try {
      const res = await window.atlas.repos.scanFolder(folder, { maxDepth: nextDepth });
      setScan(res); setRoot(res.root); setDepth(res.maxDepth);
      setSelected(new Set(res.repos.filter((r) => !r.known).map((r) => r.path)));
      setQuery('');
      setPhase('ready');
    } catch (err) {
      setError(errMsg(err));
      setPhase('error');
    }
  };

  const chooseFolder = async (): Promise<void> => {
    const picked = await window.atlas.app.selectFolder({ title: 'Choose a master folder to scan for Git repositories' });
    if (!picked) {
      if (!root) s.closeCustomModal();
      return;
    }
    setNewGroupName(baseName(picked));
    void scanFolder(picked, depth);
  };

  const allRepos = useMemo(() => scan?.repos ?? [], [scan]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allRepos;
    return allRepos.filter((r) => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q));
  }, [allRepos, query]);
  const selectedVisible = filtered.filter((r) => selected.has(r.path)).length;
  const allVisibleSelected = filtered.length > 0 && selectedVisible === filtered.length;
  const knownSelected = allRepos.filter((r) => r.known && selected.has(r.path)).length;

  const toggle = (path: string, on: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(path); else next.delete(path);
      return next;
    });
  };
  const toggleAllVisible = (on: boolean): void => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of filtered) {
        if (on) next.add(r.path); else next.delete(r.path);
      }
      return next;
    });
  };

  const runImport = async (): Promise<void> => {
    const paths = [...selected];
    if (!paths.length || phase === 'importing') return;
    setPhase('importing'); setError('');
    try {
      const res = await window.atlas.repos.importRepos({
        paths,
        workspaceId: groupSel && groupSel !== '__new__' ? groupSel : null,
        newWorkspaceName: groupSel === '__new__' ? (newGroupName.trim() || baseName(root || 'Imported repositories')) : undefined,
        newWorkspaceColor: groupSel === '__new__' ? newGroupColor : undefined,
      });
      useApp.setState({ knownRepos: res.knownRepos, workspaces: res.workspaces });
      setResult(res);
      setPhase('done');
      if (res.imported.length > 0) {
        s.toast(
          'success',
          `Imported ${res.imported.length} repositor${res.imported.length === 1 ? 'y' : 'ies'}`,
          res.workspace ? `Added to repo group “${res.workspace.name}”.` : 'They are now available in Repositories & Groups.',
        );
      } else {
        s.toast('warning', 'No repositories were imported', res.skipped[0]?.reason ?? 'The selected folders could not be read as Git repositories.');
      }
    } catch (err) {
      setError(errMsg(err));
      setPhase('ready');
    }
  };

  const footer = phase === 'idle' || phase === 'error' ? (
    <>
      <span className="dim u-fs-12 u-mr-auto">Nothing is imported until you review the scanned list.</span>
      <button className="btn" onClick={() => s.closeCustomModal()}>Cancel</button>
      <button className="btn primary" onClick={() => void chooseFolder()}><FolderSearch size={14} /> Choose master folder…</button>
    </>
  ) : phase === 'scanning' ? (
    <>
      <span className="dim u-fs-12 u-mr-auto"><Spinner size={12} /> Scanning folders for Git repositories…</span>
      <button className="btn" onClick={() => s.closeCustomModal()}>Cancel</button>
    </>
  ) : phase === 'importing' ? (
    <>
      <span className="dim u-fs-12 u-mr-auto"><Spinner size={12} /> Adding repositories to AtlasGit…</span>
    </>
  ) : phase === 'done' ? (
    <>
      <span className="dim u-fs-12 u-mr-auto">You can reopen imported repositories any time from Repositories &amp; Groups.</span>
      <button className="btn" onClick={() => s.closeCustomModal()}>Close</button>
      <button className={`btn ${result?.workspace ? '' : 'primary'}`} onClick={() => { s.closeCustomModal(); s.newTab('repo-management'); }}>
        <FolderOpen size={14} /> Open Repositories
      </button>
      {result?.workspace && (
        <button className="btn primary" onClick={() => { s.closeCustomModal(); s.newTab('repo-groups'); }}>
          <Layers size={14} /> Open Repo Groups
        </button>
      )}
    </>
  ) : (
    <>
      <span className="dim u-fs-12 u-mr-auto">{selected.size} selected{knownSelected > 0 ? ` · ${knownSelected} already in AtlasGit` : ''}</span>
      <button className="btn" disabled={busy} onClick={() => s.closeCustomModal()}>Cancel</button>
      <button className="btn primary" disabled={selected.size === 0 || busy} onClick={() => void runImport()}>
        <FolderGit2 size={14} /> Import {selected.size || ''} repositor{selected.size === 1 ? 'y' : 'ies'}
      </button>
    </>
  );

  return (
    <Modal
      title="Import repositories from a folder"
      icon={<FolderSearch size={19} color="var(--accent)" />}
      onClose={() => s.closeCustomModal()}
      size="lg"
      footer={footer}
    >
      {phase === 'idle' && (
        <div className="folder-import">
          <div className="notice info">
            <FolderSearch size={15} />
            <span>Pick a master folder such as <code>D:\Projects</code> or <code>~/code</code>. AtlasGit looks inside it and lists only folders that are real Git repositories — folders without Git are ignored.</span>
          </div>
          <div className="fi-benefits">
            <div><b>One by one is no longer needed.</b> Import all 30–40 projects at once instead of opening each repository separately.</div>
            <div><b>Only Git repositories are picked.</b> Generated/dependency folders such as <code>node_modules</code>, <code>target</code>, <code>dist</code> and hidden folders are skipped.</div>
            <div><b>Optional repo group.</b> Put every imported repository into a new or existing repo group so you can filter and manage them together.</div>
            <div><b>No tab clutter.</b> Repositories are added to the managed list without opening 30 tabs; open only the one you need.</div>
          </div>
          <div className="row u-mt-6">
            <button className="btn primary" onClick={() => void chooseFolder()}><FolderSearch size={15} /> Choose master folder…</button>
          </div>
        </div>
      )}

      {phase === 'error' && (
        <div className="notice error">
          <AlertTriangle size={15} />
          <span><b>Could not scan the folder.</b> {error || 'Choose another folder and try again.'}</span>
        </div>
      )}

      {phase === 'scanning' && (
        <div className="fi-busy">
          <Spinner size={22} />
          <div>
            <div className="u-fw-600">Scanning for Git repositories…</div>
            <div className="field-hint u-mt-3">Looking for <code>.git</code> folders up to {depth} levels deep. Folders without Git are skipped.</div>
          </div>
        </div>
      )}

      {phase === 'importing' && (
        <div className="fi-busy">
          <Spinner size={22} />
          <div>
            <div className="u-fw-600">Importing {selected.size} repositor{selected.size === 1 ? 'y' : 'ies'}…</div>
            <div className="field-hint u-mt-3">Reading each repository’s current branch and status locally with Git. No repository is modified.</div>
          </div>
        </div>
      )}

      {phase === 'ready' && scan && (
        <div className="folder-import">
          <div className="fi-root-row">
            <span className="fi-root-icon"><FolderOpen size={15} /></span>
            <div className="grow u-min-w-0">
              <div className="fi-root-label">Master folder</div>
              <div className="fi-root-path" title={root}>{root}</div>
            </div>
            <button className="mini-btn" disabled={busy} onClick={() => void chooseFolder()}><RefreshCw size={12} /> Change folder</button>
          </div>

          <div className="fi-summary">
            <div className="row wrap u-gap-8 u-ai-center">
              <span className="badge blue"><FolderGit2 size={11} /> {allRepos.length} Git repositor{allRepos.length === 1 ? 'y' : 'ies'} found</span>
              <span className="dim u-fs-11-5">{scan.foldersScanned} folders scanned · non-Git folders skipped</span>
              <span className="grow" />
              <label className="fi-depth">
                <span>Scan depth</span>
                <select
                  className="select fi-depth-select"
                  value={depth}
                  disabled={busy}
                  onChange={(e) => { const next = Number(e.target.value); setDepth(next); if (root) void scanFolder(root, next); }}
                  aria-label="How many folder levels to scan"
                >
                  {[2, 3, 4, 6, 8, 10].map((d) => <option key={d} value={d}>{d} levels</option>)}
                </select>
              </label>
            </div>
            {scan.truncated && (
              <div className="notice warning u-mt-8">
                <AlertTriangle size={14} />
                <span>The scan stopped early to stay responsive. Choose a narrower folder or lower the scan depth.</span>
              </div>
            )}
            <div className="field-hint u-mt-6">
              Only folders containing a Git repository are listed. Folders without Git are ignored automatically.
            </div>
          </div>

          {allRepos.length === 0 ? (
            <div className="fi-empty">
              <FolderGit2 size={26} color="var(--text-4)" />
              <b>No Git repositories found in this folder</b>
              <span>Try a parent folder, increase the scan depth, or choose a different master folder. Plain folders are skipped on purpose.</span>
              <div className="row u-mt-4">
                <button className="btn sm" onClick={() => void chooseFolder()}><FolderSearch size={13} /> Choose another folder</button>
                <button className="btn sm" onClick={() => { setDepth(10); void scanFolder(root, 10); }}><RefreshCw size={13} /> Scan deeper</button>
              </div>
            </div>
          ) : (
            <>
              <div className="fi-toolbar">
                <div className="commit-search fi-search">
                  <Search size={13} color="var(--text-4)" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by repository name or path…" />
                  {query && <button className="icon-btn xs" title="Clear filter" onClick={() => setQuery('')}><X size={12} /></button>}
                </div>
                <button className="mini-btn" disabled={filtered.length === 0} onClick={() => toggleAllVisible(!allVisibleSelected)}>
                  {allVisibleSelected ? 'Clear shown' : 'Select all shown'}
                </button>
              </div>

              <div className="fi-list">
                {filtered.map((r) => (
                  <label key={r.path} className={`fi-row ${selected.has(r.path) ? 'selected' : ''}`} title={r.path}>
                    <input type="checkbox" checked={selected.has(r.path)} onChange={(e) => toggle(r.path, e.target.checked)} />
                    <FolderGit2 size={15} color="var(--accent)" className="u-flex-none" />
                    <span className="fi-row-main">
                      <span className="fi-row-name">{r.name}{r.known && <span className="badge">already in AtlasGit</span>}</span>
                      <span className="fi-row-path">{r.path}</span>
                    </span>
                  </label>
                ))}
                {filtered.length === 0 && <div className="field-hint u-p-10">No repositories match “{query}”.</div>}
              </div>

              <div className="fi-group-box">
                <label className="u-fs-12 u-fw-600" htmlFor="fi-group-select">Add imported repositories to</label>
                <select id="fi-group-select" className="select fi-group-select" value={groupSel} onChange={(e) => setGroupSel(e.target.value)}>
                  <option value="">No repo group — import only</option>
                  {s.workspaces.map((w) => <option key={w.id} value={w.id}>Repo group: {w.name} ({w.repoPaths.length})</option>)}
                  <option value="__new__">Create a new repo group…</option>
                </select>
                {groupSel === '__new__' && (
                  <div className="row wrap u-gap-6 u-mt-6">
                    <input className="input fi-group-name" value={newGroupName} onChange={(e) => setNewGroupName(e.target.value)} placeholder="New repo group name" />
                    <select className="select fi-color-select" value={newGroupColor} onChange={(e) => setNewGroupColor(e.target.value)} aria-label="Repo group color">
                      {GROUP_COLORS.map((c) => <option key={c} value={c}>{c}</option>)}
                    </select>
                  </div>
                )}
                <div className="field-hint u-mt-5">Already-added repositories stay in AtlasGit; checking them here refreshes their status and adds them to the chosen group.</div>
              </div>
            </>
          )}
        </div>
      )}

      {phase === 'done' && result && (
        <div className="fi-done">
          <div className="fi-done-head">
            <span className={`fi-done-icon ${result.imported.length ? 'ok' : 'warn'}`}>
              {result.imported.length ? <CheckCircle2 size={26} /> : <AlertTriangle size={26} />}
            </span>
            <div>
              <div className="u-fs-15 u-fw-600">
                {result.imported.length ? `Imported ${result.imported.length} repositor${result.imported.length === 1 ? 'y' : 'ies'}` : 'No repositories were imported'}
              </div>
              <div className="field-hint u-mt-3">
                {result.workspace
                  ? `All imported repositories were added to the repo group “${result.workspace.name}”.`
                  : 'Imported repositories are now listed under Repositories & Groups. Open them only when you need them — no tabs were opened for you.'}
              </div>
            </div>
          </div>
          {result.imported.length > 0 && (
            <div className="fi-done-list">
              {result.imported.map((p) => (
                <div key={p} className="fi-done-row"><FolderGit2 size={13} color="var(--accent)" /><span className="ellipsis" title={p}>{baseName(p)}</span><span className="fi-done-path" title={p}>{p}</span></div>
              ))}
            </div>
          )}
          {result.skipped.length > 0 && (
            <div className="notice warning u-mt-8">
              <AlertTriangle size={14} />
              <span>{result.skipped.length} folder{result.skipped.length === 1 ? ' was' : 's were'} skipped: {result.skipped.slice(0, 3).map((x) => baseName(x.path)).join(', ')}{result.skipped.length > 3 ? '…' : ''}.</span>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
