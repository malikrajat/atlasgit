import {
  ArrowRight, Boxes, Check, ChevronDown, Copy, Download, FolderGit2, FolderOpen, FolderSearch, GitCommitHorizontal, GitPullRequest,
  Heart, Layers, LayoutGrid, Pencil, Pin, Plus, Radar, Settings, Sparkles, SquareStack, Target, Trash2, Users, Zap,
} from 'lucide-react';
import { useApp } from '../store';
import { BrandMark } from '../components/Shell';
import { RepoActionCenter } from '../components/RepoActionCenter';
import { t } from '../i18n';
import { openSponsorLink, SPONSOR_URL } from '../utils/sponsor';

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
      { name: 'color', label: 'Color', type: 'select', value: existing?.color ?? '#6f8cff', options: ['#6f8cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee', '#facc15'].map((c) => ({ label: c, value: c })) },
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
  const prefs = s.prefs;
  const sponsor = (): void => openSponsorLink((message) => s.toast('error', 'Could not open GitHub Sponsors', message));

  const tiles: { title: string; desc: string; icon: React.ReactNode; onClick: () => void }[] = [
    { title: 'Radar', desc: 'Pull requests, issues and local WIPs across repositories in one calm dashboard.', icon: <Radar size={17} />, onClick: () => s.newTab('radar') },
    { title: 'Pull Requests & Issues', desc: 'GitHub, GitLab, Bitbucket, Azure DevOps, Jira and Trello using your own tokens.', icon: <GitPullRequest size={17} />, onClick: () => s.newTab('pull-requests') },
    { title: 'Agent Tideboard', desc: 'Dedicated Git worktrees and independent terminals for coding-agent runs.', icon: <Boxes size={17} />, onClick: () => { const tab = s.tabs.find((x) => x.kind === 'repo'); if (tab) { s.activateTab(tab.id); s.setLeftMode('agents'); s.updateLayout({ leftCollapsed: false }); } else s.toast('info', 'Open a repository first', 'Agent Tideboard runs are created from an open repository.'); } },
    { title: 'Atlas AI', desc: 'Briefs, reviews, commit messages and plain-English Git plans with your own API key.', icon: <Sparkles size={17} />, onClick: () => s.setPreferencesOpen(true, 'AI') },
    { title: 'Repositories & Groups', desc: 'Bookmarks, aliases, repo groups and multi-repository fetch or pull in one place.', icon: <FolderGit2 size={17} />, onClick: () => s.newTab('repo-management') },
    { title: 'Team Server', desc: 'Optional self-hosted backend for shared repo groups, Team Radar, SSO and audit logs.', icon: <Users size={17} />, onClick: () => s.newTab('team') },
    { title: 'Preferences', desc: 'Themes, reading size, Git executable, SSH keys, profiles, shortcuts and integrations.', icon: <Settings size={17} />, onClick: () => s.setPreferencesOpen(true, 'General') },
    { title: 'About AtlasGit', desc: 'Open-source, account-free desktop Git client. Version, licence and diagnostics.', icon: <BrandMark size={18} />, onClick: () => s.newTab('release-notes', { title: 'About AtlasGit' }) },
  ];

  return (
    <div className="page start-page">
      <div className="page-inner">
        <section className="start-hero-panel" aria-labelledby="start-welcome-title">
          <div className="start-hero-copy">
            <span className="start-eyebrow"><Sparkles size={14} /> Your calm Git workspace</span>
            <h1 id="start-welcome-title">Welcome to AtlasGit</h1>
            <p>Open a project, see what changed and follow one clear next step. Everything stays local on your machine — no account, no clutter.</p>
            <div className="start-hero-actions">
              <button className="btn primary lg" onClick={() => void s.openRepoDialog()}><FolderOpen size={17} /> {t('Open a Repository')}</button>
              <button className="btn lg" onClick={() => s.openCustomModal('clone')}><Download size={16} /> {t('Clone a Repository')}</button>
              <button className="btn lg" onClick={() => s.openCustomModal('folder-import')}><FolderSearch size={16} /> Import Folder</button>
            </div>
          </div>
          <div className="start-goal-card">
            <div className="sgc-head">
              <span className="sgc-icon"><Target size={19} /></span>
              <div>
                <span className="sgc-kicker">Your goal</span>
                <h2>A clean tree, in sync with remote</h2>
              </div>
            </div>
            <ol className="start-flow">
              <li><span className="sf-num">1</span><span className="sf-text"><b>Open</b><small>Choose a local repository</small></span></li>
              <li><span className="sf-num">2</span><span className="sf-text"><b>Review &amp; commit</b><small>Stage changes and write a clear message</small></span></li>
              <li><span className="sf-num">3</span><span className="sf-text"><b>Sync</b><small>Pull newer work, then push yours</small></span></li>
            </ol>
          </div>
        </section>

        <RepoActionCenter />

        <section className="start-card start-getting-started" aria-labelledby="start-getting-started-title">
          <div className="start-section-head">
            <div>
              <span className="section-kicker">Step one</span>
              <h2 id="start-getting-started-title">Get started</h2>
            </div>
            <span className="field-hint">Pick the path that fits your project. Each one adds the repository to Today's Focus automatically.</span>
          </div>
          <div className="start-actions start-actions-4">
            <button className="start-action" onClick={() => void s.openRepoDialog()}>
              <span className="sa-icon accent"><FolderOpen size={19} /></span>
              <span className="sa-title">{t('Open a Repository')}</span>
              <span className="sa-desc">{t('Open an existing local Git repository')}</span>
            </button>
            <button className="start-action" onClick={() => s.openCustomModal('clone')}>
              <span className="sa-icon green"><Download size={19} /></span>
              <span className="sa-title">{t('Clone a Repository')}</span>
              <span className="sa-desc">{t('Clone from GitHub, GitLab, Bitbucket or any Git URL')}</span>
            </button>
            <button className="start-action" onClick={() => s.openCustomModal('init')}>
              <span className="sa-icon amber"><Plus size={19} /></span>
              <span className="sa-title">{t('Initialize a Repository')}</span>
              <span className="sa-desc">{t('Create a new Git repository with templates')}</span>
            </button>
            <button className="start-action" onClick={() => s.openCustomModal('folder-import')}>
              <span className="sa-icon purple"><FolderSearch size={19} /></span>
              <span className="sa-title">Import Folder</span>
              <span className="sa-desc">Scan a master folder and import every Git repository inside at once</span>
            </button>
          </div>
          <div className="notice info u-m-0">
            <Zap size={15} />
            <span>Every repository you open, clone or import appears in Today's Focus above. Status is read from local Git only — nothing is uploaded or fetched from remotes during a scan.</span>
          </div>
        </section>

        <div className="start-hero">
          <div className="start-side stack">
            <div className="start-card">
              <div className="row between u-mb-10">
                <div>
                  <span className="section-kicker">Stay organised</span>
                  <h2 className="u-m-0">Repo Groups</h2>
                </div>
                <div className="row u-gap-6">
                  <button className="mini-btn" title="Open the Repo Groups page" onClick={() => s.newTab('repo-groups')}><Layers size={13} /> Open page</button>
                  <button className="mini-btn accent" onClick={() => openWorkspaceForm()}><Plus size={13} /> New</button>
                </div>
              </div>
              {s.workspaces.length === 0 && <div className="field-hint u-mb-8">Repo groups let you filter Today's Focus and Radar, and fetch or pull several repositories at once. Import a folder into a group to set one up quickly.</div>}
              {s.workspaces.map((ws) => (
                <div key={ws.id} className="ws-card">
                  <span className="color-dot" style={{ background: ws.color }} />
                  <div className="wsc-main"><div className="wsc-name">{ws.name}</div><div className="wsc-sub">{ws.repoPaths.length} repos{ws.description ? ` · ${ws.description}` : ''}</div></div>
                  <button className="icon-btn sm" title="Open repo group in Repositories" onClick={() => s.newTab('repo-management', { title: `Group · ${ws.name}`, data: { workspaceId: ws.id } })}><ArrowRight size={14} /></button>
                  <button className="icon-btn sm" title="Edit repo group" onClick={() => openWorkspaceForm(ws)}><Pencil size={13} /></button>
                  <button className="icon-btn sm" title="Delete repo group (keeps repositories)" onClick={async () => { const ok = await s.confirmDialog({ title: `Delete repo group "${ws.name}"?`, danger: true, confirmLabel: 'Delete repo group', message: 'The repo group is removed. Repositories and files on disk are not affected.', onConfirm: async () => { await window.atlas.repos.deleteWorkspace(ws.id); await refreshRepoAndWorkspaceState(); } }); void ok; }}><Trash2 size={13} /></button>
                </div>
              ))}
              <div className="row wrap u-gap-10 u-mt-8">
                <button className="link-btn" onClick={() => s.newTab('repo-groups')}>Open Repo Groups page <ArrowRight size={12} /></button>
                <button className="link-btn" onClick={() => s.newTab('repo-management')}>Manage repositories &amp; groups <ArrowRight size={12} /></button>
              </div>
            </div>

            <div className="start-card sponsor-card">
              <div className="row u-gap-10 u-mb-8">
                <span className="sponsor-heart"><Heart size={17} fill="currentColor" /></span>
                <div>
                  <span className="section-kicker">Community</span>
                  <h2 className="u-m-0">Support AtlasGit</h2>
                </div>
              </div>
              <p className="sponsor-copy">
                AtlasGit is free and open source, with no account, trial or paywall. It is built and maintained by one independent developer in the hours around a full-time job.
                If it saves you time at work, please consider sponsoring its maintenance so Windows, Linux and eventually macOS builds can keep coming.
              </p>
              <div className="row wrap u-gap-8">
                <button className="btn sponsor-btn" onClick={sponsor}><Heart size={14} /> Sponsor on GitHub</button>
                <button className="mini-btn" title={SPONSOR_URL} onClick={() => { void window.atlas.app.clipboardWrite(SPONSOR_URL).then(() => s.toast('success', 'Sponsor link copied', SPONSOR_URL)); }}><Copy size={12} /> Copy link</button>
              </div>
              <div className="field-hint u-mt-8">Thank you for using AtlasGit — and for helping it stay free for everyone.</div>
            </div>
          </div>

          <div className="start-card privacy-card">
            <div className="start-section-head compact">
              <div>
                <span className="section-kicker">Local first</span>
                <h2 className="u-m-0"><BrandMark size={18} /> Private by design</h2>
              </div>
            </div>
            <div className="privacy-points">
              <div><span className="pp-icon accent"><GitCommitHorizontal size={16} /></span><span><b>Real Git only.</b> Every graph edge, diff, blame line and operation comes from the Git executable on your machine.</span></div>
              <div><span className="pp-icon green"><Zap size={16} /></span><span><b>No paywalls.</b> Private repos, AI, Radar, worktrees, Gitflow and integrations are not gated by a plan or account.</span></div>
              <div><span className="pp-icon purple"><Sparkles size={16} /></span><span><b>Bring your own AI key.</b> Use an OpenAI-compatible, Anthropic-compatible or local Ollama model. Secrets stay encrypted on this PC.</span></div>
              <div><span className="pp-icon amber"><Users size={16} /></span><span><b>Optional team backend.</b> Shared groups, Team Radar, SSO and audit logs use the self-hosted server — never a mandatory login.</span></div>
            </div>
          </div>
        </div>

        <details className="start-card startup-prefs start-layout-preferences">
          <summary className="slp-summary">
            <span className="slp-icon"><Pin size={17} /></span>
            <span className="slp-text">
              <b>Workspace layout</b>
              <small>Choose startup pages and whether repositories reuse one tab. Changes apply immediately and are remembered for this profile.</small>
            </span>
            <span className="slp-badge"><Check size={12} /> Start stays pinned first</span>
            <ChevronDown size={17} className="slp-chevron" />
          </summary>
          <div className="startup-pref-grid">
            <label className={`startup-pref ${prefs.startPageDefault !== false ? 'active' : ''}`}>
              <input type="checkbox" checked={prefs.startPageDefault !== false} onChange={(e) => void s.setPrefs({ startPageDefault: e.target.checked })} />
              <span className="sp-icon"><LayoutGrid size={17} /></span>
              <span className="sp-main">
                <span className="sp-title">Start page <span className="badge blue">default</span></span>
                <span className="sp-desc">Open Start as the active tab on launch. It always stays pinned first and can never be closed.</span>
              </span>
            </label>
            <label className={`startup-pref ${prefs.pinRepositoriesPage !== false ? 'active' : ''}`}>
              <input type="checkbox" checked={prefs.pinRepositoriesPage !== false} onChange={(e) => void s.setPrefs({ pinRepositoriesPage: e.target.checked })} />
              <span className="sp-icon"><FolderGit2 size={17} /></span>
              <span className="sp-main">
                <span className="sp-title">Repositories &amp; Groups</span>
                <span className="sp-desc">Keep the managed repositories page open as a pinned tab so you can filter and open projects from there.</span>
              </span>
            </label>
            <label className={`startup-pref ${prefs.pinRepoGroupsPage !== false ? 'active' : ''}`}>
              <input type="checkbox" checked={prefs.pinRepoGroupsPage !== false} onChange={(e) => void s.setPrefs({ pinRepoGroupsPage: e.target.checked })} />
              <span className="sp-icon"><Layers size={17} /></span>
              <span className="sp-main">
                <span className="sp-title">Repo Groups</span>
                <span className="sp-desc">Keep the Repo Groups page open as a pinned tab for quick access to every group you maintain.</span>
              </span>
            </label>
            <label className={`startup-pref ${prefs.reuseRepoTab ? 'active' : ''}`}>
              <input type="checkbox" checked={Boolean(prefs.reuseRepoTab)} onChange={(e) => void s.setPrefs({ reuseRepoTab: e.target.checked })} />
              <span className="sp-icon"><SquareStack size={17} /></span>
              <span className="sp-main">
                <span className="sp-title">Single repository tab</span>
                <span className="sp-desc">Open repositories in one reusable tab instead of adding a new tab for each project, so tabs stay readable on a laptop screen.</span>
              </span>
            </label>
          </div>
        </details>

        <section className="feature-section" aria-labelledby="start-explore-title">
          <div className="start-section-head">
            <div>
              <span className="section-kicker">When you need more</span>
              <h2 id="start-explore-title">Explore AtlasGit</h2>
            </div>
            <span className="field-hint">Every tool is optional and local-first. Open one when it helps with the task in front of you.</span>
          </div>
          <div className="feature-note">
            {tiles.map((tile) => (
              <button key={tile.title} className="feature-tile" onClick={tile.onClick}>
                <span className="ft-icon">{tile.icon}</span>
                <span className="ft-title">{tile.title}</span>
                <span className="ft-desc">{tile.desc}</span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
