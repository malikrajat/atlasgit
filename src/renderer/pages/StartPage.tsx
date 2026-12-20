import {
  ArrowRight, Boxes, Download, FolderGit2, FolderOpen, GitCommitHorizontal, GitPullRequest, Pencil, Plus, Radar, Settings, Sparkles,
  Trash2, Users, Zap,
} from 'lucide-react';
import { useApp } from '../store';
import { BrandMark } from '../components/Shell';
import { RepoActionCenter } from '../components/RepoActionCenter';
import { t } from '../i18n';

async function refreshRepoAndWorkspaceState(): Promise<void> {
  const [workspaces, knownRepos] = await Promise.all([window.atlas.repos.listWorkspaces(), window.atlas.repos.list(), window.atlas.repos.refresh([])]);
  useApp.setState({ workspaces, knownRepos });
}

export function openWorkspaceForm(existing?: { id: string; name: string; description?: string; color: string; repoPaths?: string[] }): void {
  const s = useApp.getState();
  const created = s.openForm({
    title: existing ? 'Edit Repo Group' : 'Create Repo Group', submitLabel: existing ? 'Save group' : 'Create group', size: 'sm',
    description: 'Group local repositories so you can filter Radar and run fetch/pull across them. Repositories stay on disk; only the grouping is stored.',
    fields: [
      { name: 'name', label: 'Group name', value: existing?.name ?? '', placeholder: 'Platform Team', required: true },
      { name: 'description', label: 'Description (optional)', value: existing?.description ?? '', placeholder: 'What belongs in this repo group?' },
      { name: 'color', label: 'Color', type: 'select', value: existing?.color ?? '#4f9cff', options: ['#4f9cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee', '#facc15'].map((c) => ({ label: c, value: c })) },
    ],
    onSubmit: async (v) => {
      const now = Date.now();
      await window.atlas.repos.saveWorkspace({
        id: existing?.id ?? '', name: String(v.name), description: String(v.description), color: String(v.color),
        repoPaths: existing?.repoPaths ?? [], createdAt: now, updatedAt: now,
      });
      await refreshRepoAndWorkspaceState();
    },
  }).catch(() => null);
  void created;
}

export function StartPage() {
  const s = useApp();

  const tiles: { title: string; desc: string; icon: React.ReactNode; onClick: () => void }[] = [
    { title: 'Radar', desc: 'Pull requests, issues and local WIPs across repositories in one dashboard.', icon: <Radar size={16} />, onClick: () => s.newTab('radar') },
    { title: 'Pull Requests & Issues', desc: 'GitHub, GitLab, Bitbucket, Azure DevOps, Jira and Trello using your own tokens.', icon: <GitPullRequest size={16} />, onClick: () => s.newTab('pull-requests') },
    { title: 'Agent Tideboard', desc: 'Dedicated Git worktrees and independent PTY terminals for coding-agent runs.', icon: <Boxes size={16} />, onClick: () => { const tab = s.tabs.find((x) => x.kind === 'repo'); if (tab) { s.activateTab(tab.id); s.setLeftMode('agents'); s.updateLayout({ leftCollapsed: false }); } else s.toast('info', 'Open a repository first', 'Agent Tideboard runs are created from an open repository.'); } },
    { title: 'Atlas AI', desc: 'Lifecycle assistant: briefs, standups, repo chat, plain-English Git plans, reviews, commits, PRs and changelogs with your own key.', icon: <Sparkles size={16} />, onClick: () => s.setPreferencesOpen(true, 'AI') },
    { title: 'Repo Groups & Repositories', desc: 'Bookmarks, aliases, repo groups and multi-repository fetch/pull.', icon: <FolderGit2 size={16} />, onClick: () => s.newTab('repo-management') },
    { title: 'Team Server', desc: 'Optional self-hosted backend for shared repo groups, Team Radar, SSO and audit logs.', icon: <Users size={16} />, onClick: () => s.newTab('team') },
    { title: 'Preferences', desc: 'Themes, fonts, Git executable, SSH keys, GPG, profiles, shortcuts and integrations.', icon: <Settings size={16} />, onClick: () => s.setPreferencesOpen(true, 'General') },
    { title: 'About AtlasGit', desc: 'Open-source, account-free desktop Git client. Version and diagnostics.', icon: <BrandMark size={17} />, onClick: () => s.newTab('release-notes', { title: 'About AtlasGit' }) },
  ];

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><BrandMark size={26} /></div>
          <div>
            <h1>Welcome to AtlasGit</h1>
            <p>Your home for every local repository. The Action Center below scans all known repositories and tells you exactly where to commit, push, pull or resolve conflicts — no need to open tabs one by one.</p>
          </div>
          <div className="page-actions">
            <button className="btn primary" onClick={() => void s.openRepoDialog()}><FolderOpen size={15} /> {t('Open a Repository')}</button>
            <button className="btn" onClick={() => s.openCustomModal('clone')}><Download size={15} /> Clone</button>
            <button className="btn" onClick={() => s.openCustomModal('init')}><Plus size={15} /> Initialize</button>
          </div>
        </div>

        <RepoActionCenter />

        <div className="start-hero u-mt-18">
          <div className="start-card">
            <h2>Get started</h2>
            <div className="start-actions">
              <button className="start-action" onClick={() => void s.openRepoDialog()}>
                <span className="sa-title"><FolderOpen size={16} color="var(--accent)" /> {t('Open a Repository')}</span>
                <span className="sa-desc">{t('Open an existing local Git repository')}</span>
              </button>
              <button className="start-action" onClick={() => s.openCustomModal('clone')}>
                <span className="sa-title"><Download size={16} color="var(--success)" /> {t('Clone a Repository')}</span>
                <span className="sa-desc">{t('Clone from GitHub, GitLab, Bitbucket or any Git URL')}</span>
              </button>
              <button className="start-action" onClick={() => s.openCustomModal('init')}>
                <span className="sa-title"><Plus size={16} color="var(--warning)" /> {t('Initialize a Repository')}</span>
                <span className="sa-desc">{t('Create a new Git repository with templates')}</span>
              </button>
            </div>
            <div className="notice info u-m-0">
              <Zap size={14} />
              <span>Every repository you open or clone is added to the Action Center automatically. Status is read from local Git only, so scanning 100+ repositories does not call any remote server.</span>
            </div>
          </div>

          <div className="start-side stack">
            <div className="start-card">
              <div className="row between u-mb-10"><h2 className="u-m-0">Repo Groups</h2><button className="mini-btn accent" onClick={() => openWorkspaceForm()}><Plus size={12} /> New</button></div>
              {s.workspaces.length === 0 && <div className="field-hint u-mb-8">Repo groups let you filter the Action Center and Radar, and fetch or pull several repositories at once.</div>}
              {s.workspaces.map((ws) => (
                <div key={ws.id} className="ws-card">
                  <span className="color-dot" style={{ background: ws.color }} />
                  <div className="wsc-main"><div className="wsc-name">{ws.name}</div><div className="wsc-sub">{ws.repoPaths.length} repos{ws.description ? ` · ${ws.description}` : ''}</div></div>
                  <button className="icon-btn sm" title="Open repo group" onClick={() => s.newTab('repo-management', { title: `Group · ${ws.name}`, data: { workspaceId: ws.id } })}><ArrowRight size={14} /></button>
                  <button className="icon-btn sm" title="Edit repo group" onClick={() => openWorkspaceForm(ws)}><Pencil size={13} /></button>
                  <button className="icon-btn sm" title="Delete repo group (keeps repositories)" onClick={async () => { const ok = await s.confirmDialog({ title: `Delete repo group "${ws.name}"?`, danger: true, confirmLabel: 'Delete repo group', message: 'The repo group is removed. Repositories and files on disk are not affected.', onConfirm: async () => { await window.atlas.repos.deleteWorkspace(ws.id); await refreshRepoAndWorkspaceState(); } }); void ok; }}><Trash2 size={13} /></button>
                </div>
              ))}
              {s.workspaces.length > 0 && <button className="link-btn" onClick={() => s.newTab('repo-management')}>Manage repositories & shared repo groups <ArrowRight size={12} /></button>}
            </div>
            <div className="start-card">
              <h2><BrandMark size={15} /> Private by design</h2>
              <div className="stack sm u-fs-12 u-color-text-2 u-lh-1-55">
                <div className="row u-ai-flex-start u-gap-7"><GitCommitHorizontal size={14} color="var(--accent)" className="u-mt-2 u-flex-none" /><span><b>Real Git only.</b> Every graph edge, diff, blame line and operation comes from the Git executable on your machine.</span></div>
                <div className="row u-ai-flex-start u-gap-7"><Zap size={14} color="var(--warning)" className="u-mt-2 u-flex-none" /><span><b>No paywalls.</b> Private repos, AI, Radar, worktrees, Gitflow and integrations are not gated by a plan or account.</span></div>
                <div className="row u-ai-flex-start u-gap-7"><Sparkles size={14} color="var(--purple)" className="u-mt-2 u-flex-none" /><span><b>BYOK AI.</b> Bring your own OpenAI-compatible, Anthropic-compatible or local Ollama model. Secrets use Windows DPAPI encryption.</span></div>
                <div className="row u-ai-flex-start u-gap-7"><Users size={14} color="var(--success)" className="u-mt-2 u-flex-none" /><span><b>Optional team backend.</b> Shared repo groups, Team Radar, SSO, audit logs and org policies use the included self-hosted server — never a mandatory login.</span></div>
              </div>
            </div>
          </div>
        </div>

        <div className="feature-note">
          {tiles.map((tile) => (
            <button key={tile.title} className="feature-tile" onClick={tile.onClick}>
              <span className="ft-title">{tile.icon}{tile.title}</span>
              <span className="ft-desc">{tile.desc}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
