import { useEffect, useMemo, useState } from 'react';
import {
  Cloud, ExternalLink, FolderGit2, FolderOpen, FolderSearch, GitBranch, Layers, Pencil, Plus, RefreshCw, Trash2, Users, X,
} from 'lucide-react';
import { useApp } from '../store';
import type { KnownRepo, SharedWorkspace, TabState, Workspace } from '../../shared/types';
import { analyzeRepo } from '../utils/repoActions';
import { repoChangedAt, repoStatus } from '../utils/repoTable';
import { EmptyState, Spinner } from '../components/ui';
import { openWorkspaceForm } from './StartPage';

function normPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function errMsg(err: unknown): string {
  const e = err as { message?: string; stderr?: string };
  return `${e?.message ?? String(err)}${e?.stderr ? `\n${e.stderr.split('\n').slice(0, 3).join('\n')}` : ''}`;
}

async function reloadGroups(): Promise<void> {
  const [knownRepos, workspaces] = await Promise.all([window.atlas.repos.list(), window.atlas.repos.listWorkspaces()]);
  useApp.setState({ knownRepos, workspaces });
}

export function RepoGroupsPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const [shared, setShared] = useState<SharedWorkspace[]>([]);
  const [sharedLoading, setSharedLoading] = useState(false);
  const teamConnected = Boolean(s.bootInfo?.teamConnected);
  const focusId = typeof tab.data?.workspaceId === 'string' ? tab.data.workspaceId : '';

  useEffect(() => { void s.refreshKnownRepos(); }, []);
  useEffect(() => {
    if (!focusId) return;
    const el = document.getElementById(`repo-group-${focusId}`);
    if (el) window.setTimeout(() => el.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 80);
  }, [focusId]);
  useEffect(() => {
    if (!teamConnected) { setShared([]); return; }
    setSharedLoading(true);
    void window.atlas.team.invoke('listSharedWorkspaces', {} as never)
      .then((list) => setShared(Array.isArray(list) ? list : []))
      .catch(() => setShared([]))
      .finally(() => setSharedLoading(false));
  }, [teamConnected]);

  const reposFor = useMemo(() => {
    const cache = new Map<string, KnownRepo[]>();
    return (ws: Workspace): KnownRepo[] => {
      const hit = cache.get(ws.id);
      if (hit) return hit;
      const keys = new Set(ws.repoPaths.map(normPath));
      const rows = s.knownRepos
        .filter((r) => r.workspaceId === ws.id || keys.has(normPath(r.path)))
        .sort((a, b) => repoStatus(a).rank - repoStatus(b).rank
          || repoChangedAt(b) - repoChangedAt(a)
          || (a.alias || a.name).localeCompare(b.alias || b.name));
      cache.set(ws.id, rows);
      return rows;
    };
  }, [s.knownRepos]);

  const unassigned = s.knownRepos.filter((r) => !r.workspaceId).length;

  const removeFromGroup = async (ws: Workspace, repo: KnownRepo): Promise<void> => {
    const ok = await s.confirmDialog({
      title: `Remove “${repo.alias || repo.name}” from “${ws.name}”?`,
      confirmLabel: 'Remove from group',
      message: 'The repository stays in AtlasGit and on disk. It simply leaves this repo group; you can assign it again later.',
      onConfirm: async () => {
        try {
          await window.atlas.repos.update({ path: repo.path, workspaceId: null });
          await reloadGroups();
        } catch (err) {
          s.toast('error', 'Could not remove repository from group', errMsg(err));
          throw err;
        }
      },
    });
    void ok;
  };

  const deleteGroup = async (ws: Workspace): Promise<void> => {
    const ok = await s.confirmDialog({
      title: `Delete repo group “${ws.name}”?`, danger: true, confirmLabel: 'Delete repo group',
      message: 'Only the grouping is deleted. Repository files and the repositories themselves stay in AtlasGit and become unassigned.',
      onConfirm: async () => {
        try {
          await window.atlas.repos.deleteWorkspace(ws.id);
          await reloadGroups();
          s.toast('success', 'Repo group deleted', `“${ws.name}” was removed. Repositories were kept.`);
        } catch (err) {
          s.toast('error', 'Could not delete repo group', errMsg(err));
          throw err;
        }
      },
    });
    void ok;
  };

  const openGroupInRepos = (ws: Workspace): void => {
    s.newTab('repo-management', { title: `Group · ${ws.name}`, data: { workspaceId: ws.id } });
  };

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><Layers size={24} /></div>
          <div>
            <h1>Repo Groups</h1>
            <p>Organize your projects into repo groups, see every repository inside each group at a glance, and import a whole master folder straight into a group. Repositories stay on disk — only the grouping is stored.</p>
          </div>
          <div className="page-actions">
            <button className="btn" onClick={() => void s.refreshKnownRepos()}><RefreshCw size={14} /> Refresh</button>
            <button className="btn" onClick={() => s.openCustomModal('folder-import')}><FolderSearch size={14} /> Import Folder</button>
            <button className="btn" onClick={() => s.newTab('repo-management')}><FolderGit2 size={14} /> Repositories &amp; Groups</button>
            <button className="btn primary" onClick={() => openWorkspaceForm()}><Plus size={15} /> New Repo Group</button>
          </div>
        </div>

        <div className="rg-summary">
          <div className="rg-stat"><span className="rg-stat-value">{s.workspaces.length}</span><span className="rg-stat-label"><Layers size={12} /> Repo groups</span></div>
          <div className="rg-stat"><span className="rg-stat-value">{s.knownRepos.length}</span><span className="rg-stat-label"><FolderGit2 size={12} /> Repositories managed</span></div>
          <div className="rg-stat"><span className="rg-stat-value">{unassigned}</span><span className="rg-stat-label">Not in a group yet</span></div>
          <div className="rg-stat rg-stat-hint">
            <span className="rg-stat-label"><FolderSearch size={12} /> Tip</span>
            <span className="dim u-fs-11-5">Pick a master folder with <b>Import Folder</b> to add 30–40 projects at once and assign them to a group in one step.</span>
          </div>
        </div>

        {s.workspaces.length === 0 ? (
          <div className="card u-mt-14">
            <EmptyState
              icon={<Layers size={22} />}
              title="No repo groups yet"
              actions={<>
                <button className="btn primary sm" onClick={() => openWorkspaceForm()}><Plus size={13} /> New Repo Group</button>
                <button className="btn sm" onClick={() => s.openCustomModal('folder-import')}><FolderSearch size={13} /> Import a folder into a group</button>
              </>}
            >
              Repo groups gather related repositories so you can filter the Action Center and Radar, run multi-repository fetch/pull, and keep your freelancing or open-source projects organized. You can create an empty group now or let <b>Import Folder</b> create one for you.
            </EmptyState>
          </div>
        ) : (
          <div className="rg-grid">
            {s.workspaces.map((ws) => {
              const repos = reposFor(ws);
              return (
                <section key={ws.id} id={`repo-group-${ws.id}`} className={`card repo-group-card ${focusId === ws.id ? 'focused' : ''}`}>
                  <div className="rgc-head">
                    <span className="rgc-dot" style={{ background: ws.color }} />
                    <div className="grow u-min-w-0">
                      <div className="rgc-title">
                        <span className="ellipsis">{ws.name}</span>
                        <span className="badge">{repos.length} repositor{repos.length === 1 ? 'y' : 'ies'}</span>
                      </div>
                      {ws.description && <div className="rgc-desc">{ws.description}</div>}
                    </div>
                    <div className="rgc-actions">
                      <button className="mini-btn" title="Open this group in the Repositories page to filter, fetch or pull its repositories" onClick={() => openGroupInRepos(ws)}><FolderGit2 size={12} /> Open in Repositories</button>
                      <button className="mini-btn" title="Choose a folder and import every Git repository inside it into this group" onClick={() => s.openCustomModal('folder-import', { groupId: ws.id })}><FolderSearch size={12} /> Import folder</button>
                      <button className="icon-btn sm" title="Edit repo group" onClick={() => openWorkspaceForm(ws)}><Pencil size={13} /></button>
                      <button className="icon-btn sm" title="Delete repo group (keeps repositories)" onClick={() => void deleteGroup(ws)}><Trash2 size={13} /></button>
                    </div>
                  </div>
                  {repos.length === 0 ? (
                    <div className="rgc-empty">
                      <span>No repositories in this group yet. Assign repositories from the Repositories page, or use <b>Import folder</b> to add every Git repository inside a folder straight into this group.</span>
                      <div className="row wrap u-gap-6 u-mt-8">
                        <button className="mini-btn accent" onClick={() => s.openCustomModal('folder-import', { groupId: ws.id })}><FolderSearch size={12} /> Import folder into this group</button>
                        <button className="mini-btn" onClick={() => openGroupInRepos(ws)}><FolderGit2 size={12} /> Assign from Repositories</button>
                      </div>
                    </div>
                  ) : (
                    <div className="rgc-repos">
                      {repos.map((r) => {
                        const status = repoStatus(r);
                        const insight = analyzeRepo(r);
                        return (
                          <div key={r.path} className="rgc-repo">
                            <FolderGit2 size={13} color="var(--accent)" className="u-flex-none" />
                            <button
                              className="rgc-repo-name"
                              title={r.missing ? `Path missing: ${r.path}` : r.path}
                              disabled={r.missing}
                              onClick={() => void s.openRepo(r.path)}
                            >
                              {r.alias || r.name}
                            </button>
                            {r.bookmark && <span className="badge">bookmarked</span>}
                            {r.currentBranch && <span className="badge"><GitBranch size={10} /> {r.currentBranch}</span>}
                            <span className={`badge ${status.tone}`}>{status.label}</span>
                            {(r.ahead ?? 0) > 0 && <span className="badge green">↑{r.ahead}</span>}
                            {(r.behind ?? 0) > 0 && <span className="badge amber">↓{r.behind}</span>}
                            <span className="rgc-repo-path" title={insight.summary || r.path}>{r.path}</span>
                            <button className="icon-btn xs" title="Open repository" disabled={r.missing} onClick={() => void s.openRepo(r.path)}><FolderOpen size={13} /></button>
                            <button className="icon-btn xs" title="Remove from this repo group (keeps the repository)" onClick={() => void removeFromGroup(ws, r)}><X size={12} /></button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {teamConnected && (
          <div className="card u-mt-16">
            <div className="row between u-mb-8">
              <h3 className="u-m-0"><Cloud size={14} /> Shared repo groups <span className="badge purple">Team Server</span></h3>
              <button className="mini-btn" onClick={() => s.newTab('repo-management')}><ExternalLink size={12} /> Manage shared repo groups</button>
            </div>
            {sharedLoading ? (
              <div className="field-hint row u-gap-6"><Spinner size={12} /> Loading shared repo groups…</div>
            ) : shared.length === 0 ? (
              <div className="field-hint">No shared repo groups on your team server yet. Create or edit them from <button className="link-btn" onClick={() => s.newTab('repo-management')}>Repositories &amp; Groups</button>.</div>
            ) : (
              <div className="integration-grid">
                {shared.map((ws) => (
                  <div key={ws.id} className="integration-card">
                    <div className="ic-head">
                      <span className="color-dot color-dot-d11" style={{ background: ws.color || 'var(--accent)' }} />
                      <div className="grow"><div className="ic-name">{ws.name}</div><div className="ic-meta">{ws.repos.length} repositories</div></div>
                    </div>
                    {ws.description && <div className="ic-desc">{ws.description}</div>}
                    {ws.repos.length > 0 && <div className="row wrap u-gap-4">{ws.repos.map((r, i) => <span key={i} className="chip mono u-fs-10-5"><GitBranch size={10} /> {r.name}{r.defaultBranch ? `:${r.defaultBranch}` : ''}</span>)}</div>}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {!teamConnected && (
          <div className="notice u-mt-16">
            <Users size={15} />
            <span>Repo groups are stored locally and work offline. Shared repo groups live on the optional self-hosted AtlasGit Team Server — connect it from <button className="link-btn" onClick={() => s.newTab('team')}>Team &amp; Organization</button> when you need them.</span>
          </div>
        )}
      </div>
    </div>
  );
}
