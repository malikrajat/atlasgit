import { useState } from 'react';
import {
  BookOpen,
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Heart,
  Info,
  Layers,
  Radar,
  Settings,
  Shield,
  Sparkles,
  Users,
  Zap,
  RefreshCw,
  Mail,
  Briefcase,
  MessageSquare,
  Send,
  Copy,
} from 'lucide-react';
import { useApp } from '../store';
import type { TabState } from '../../shared/types';
import { BrandMark } from '../components/Shell';
import { Modal } from '../components/ui';
import { t } from '../i18n';
import { CHANGELOG } from '../changelog';
import thirdPartyNotices from '../../../THIRD_PARTY_NOTICES.md?raw';

function normalizeUrl(raw: string | undefined): string {
  const v = (raw || '').trim();
  if (!v) return '';
  if (/^https?:\/\//i.test(v)) return v;
  if (/^mailto:/i.test(v)) return v;
  return `https://${v}`;
}

function isEmail(raw: string | undefined): boolean {
  const v = (raw || '').trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

export function AboutPage({ tab }: { tab: TabState }) {
  const s = useApp();
  const boot = s.bootInfo;
  const prefs = s.prefs;
  const isAbout = tab.kind === 'about' || /about/i.test(tab.title ?? '');
  const [contactOpen, setContactOpen] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', subject: '', message: '' });
  const [copied, setCopied] = useState(false);

  const devName = (prefs.developerName || 'Rajat Malik').trim();
  const devRole = (prefs.developerRole || 'Full-Stack & Desktop App Developer').trim();
  const devGitHub = normalizeUrl(prefs.developerGitHub || 'https://github.com/malikrajat');
  const devWebsite = normalizeUrl(prefs.developerWebsite);
  const devHire = normalizeUrl(prefs.developerHireUrl);
  const devContactUrl = normalizeUrl(prefs.developerContactUrl);
  const devEmail = (prefs.developerEmail || '').trim();

  const openUrl = (url: string): void => {
    if (!url) return;
    void window.atlas.app.openExternalUrl(url).catch((err: unknown) => {
      s.toast('error', 'Could not open link', (err as { message?: string }).message ?? String(err));
    });
  };

  const initials = devName.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? '').join('') || 'RM';

  const hireMe = (): void => {
    const subject = encodeURIComponent(`Hiring inquiry for ${devName} (AtlasGit)`);
    const body = encodeURIComponent(`Hi ${devName},\n\nI found AtlasGit and would like to discuss working together.\n\nProject / role:\nTimeline:\nBudget (optional):\n\nThanks,\n`);
    if (devHire) openUrl(devHire);
    else if (isEmail(devEmail)) openUrl(`mailto:${devEmail}?subject=${subject}&body=${body}`);
    else if (devContactUrl) openUrl(devContactUrl);
    else if (devWebsite) openUrl(devWebsite);
    else if (isEmail(devEmail)) openUrl(`mailto:${devEmail}?subject=${subject}`);
    else if (devGitHub) openUrl(devGitHub);
    else {
      setContactOpen(true);
      s.toast('info', 'Contact links not configured', 'Set a website, email or hire URL in Preferences ▸ About.');
    }
  };

  const composedSubject = (): string => form.subject.trim() || `AtlasGit inquiry from ${form.name.trim() || 'a user'}`;
  const composedBody = (): string => {
    const bits = [form.message.trim()];
    if (form.name.trim() || form.email.trim()) {
      bits.push('', `— ${form.name.trim()}${form.email.trim() ? ` <${form.email.trim()}>` : ''}`);
    }
    return bits.join('\n');
  };

  const sendViaEmail = (): void => {
    if (!isEmail(devEmail)) return;
    openUrl(`mailto:${devEmail}?subject=${encodeURIComponent(composedSubject())}&body=${encodeURIComponent(composedBody())}`);
  };

  const sendViaContactPage = (): void => {
    if (!devContactUrl) return;
    try {
      const u = new URL(devContactUrl);
      u.searchParams.set('subject', composedSubject());
      u.searchParams.set('message', composedBody());
      if (form.name.trim()) u.searchParams.set('name', form.name.trim());
      if (form.email.trim()) u.searchParams.set('email', form.email.trim());
      openUrl(u.toString());
    } catch {
      openUrl(devContactUrl);
    }
  };

  const copyQuery = async (): Promise<void> => {
    const text = `To: ${devName}${devEmail ? ` <${devEmail}>` : ''}\nSubject: ${composedSubject()}\n\n${composedBody()}`;
    await window.atlas.app.clipboardWrite(text);
    setCopied(true);
    s.toast('success', t('Copy message'), 'Message copied to the clipboard.');
  };

  const rows: [string, string][] = [
    ['Version', `v${boot?.appVersion ?? CHANGELOG[0].version} — open source (MIT, semantic versioning)`],
    [t('Platform'), `${boot?.platform ?? 'unknown'} · Tauri 2 · ${navigator.userAgent.includes('Edg/') ? 'WebView2' : 'WebView'}`],
    ['Git executable', boot?.gitPath ?? 'git'],
    ['Git version', boot?.gitVersion || 'Not detected — configure the Git executable in Preferences ▸ General'],
    ['Active profile', s.profiles.find((p) => p.id === s.activeProfileId)?.name ?? '—'],
    ['User data folder', boot?.dataDir ?? '—'],
    ['Logs folder', boot?.logsDir ?? '—'],
  ];
  const capabilities = [
    ['Real Git engine', 'Every operation runs the Git executable with argument-array process spawning (no shell). Graphs, diffs, status, blame, conflicts and rewrites are parsed from real Git output.', <GitCommitHorizontal size={16} key="i" />],
    ['Repository management', 'Open, clone over HTTPS/SSH, initialize with templates/LFS, recent repositories, bookmarks, aliases, bare repos, nested repos, worktrees and submodules.', <FolderGit2 size={16} key="i" />],
    ['Lane map history view', 'Multi-lane SVG lane map with merge lines, stash/WIP nodes, branch, remote and tag labels, virtualization, lazy loading, search, filters, branch isolation and column controls.', <GitBranch size={16} key="i" />],
    ['Staging & commits', 'File, hunk and line-level staging/unstaging, discarding, in-app editor, amend, co-authors, sign-off, GPG signing verification, hooks and undo/redo for supported operations.', <Layers size={16} key="i" />],
    ['Advanced Git', 'Interactive rebase planner, multi-commit cherry-pick, revert, reset modes, stash workflows, tags, bisect, reflog, git notes, patches, Gitflow, hooks and LFS helpers.', <GitMerge size={16} key="i" />],
    ['Diff & conflict tools', 'Unified and side-by-side diffs, syntax highlighting, word-level changes, blame, file history, file version viewer and a three-pane conflict editor with merged output, binary handling and AI suggestions that require approval.', <FileText size={16} key="i" />],
    ['Integrations', 'GitHub and GitLab browser sign-in (OAuth Device Flow / PKCE public clients) with automatic background token renewal for API calls and HTTPS push/pull, plus PAT/token sign-in for GitHub Enterprise, Bitbucket Cloud/Data Center, Azure DevOps Services/Server, Jira Cloud/Data Center and Trello — no embedded client secrets, no vendor account.', <Zap size={16} key="i" />],
    ['Smooth one-click updates', 'Checks GitHub Releases (semantic versioning) on startup and periodically. Shows a release-notes popup when a newer version exists; one click downloads the platform installer with progress, requires SHA-256 checksum + size + package-header verification (unverified downloads are discarded and re-hashed before launch), then installs and restarts. Update repository and automatic checks are configurable in Preferences ▸ General.', <RefreshCw size={16} key="i" />],
    ['Languages & accessibility', 'Built-in English, German and French with extensible JSON language files. Add any language from Preferences ▸ Language by importing a file or dropping it in the locales folder; missing keys fall back to English.', <Sparkles size={16} key="i" />],
    ['Radar, Repo Groups & Agent Tideboard', 'Personal and Team Radar, local and server-shared repo groups, multi-repo fetch/pull, and Agent Tideboard agent runs in dedicated worktrees with independent PTY terminals.', <Radar size={16} key="i" />],
    ['Atlas AI (BYOK)', '36 built-in presets (OpenAI, Anthropic, Gemini, DeepSeek, OpenCode Go/Console, Qwen, Kimi, GLM, MiniMax, OpenRouter, Groq, Azure, local Ollama/LM Studio/vLLM) plus user-defined presets and custom protocols. The Atlas AI panel guides the whole Git lifecycle with a project brief, standup summary, repository chat, pre-push review and plain-English Git plans that run only after approval. Also commit messages, commit planning, commit restructuring, single/multi-commit, branch and file explanations, pre-commit review, branch-name suggestions, .gitignore generation, conflict suggestions, PR/stash text, reviews and changelogs with per-feature provider routing, usage limits and privacy controls.', <Sparkles size={16} key="i" />],
    ['Optional Team Server', 'Self-hosted Node/SQLite backend for organizations, RBAC, shared repo groups, Team Radar, OIDC/SAML SSO, AI policies, audit logs, analytics and the internal software directory.', <Users size={16} key="i" />],
  ];

  return (
    <div className="page">
      <div className="page-inner">
        <div className="page-header">
          <div className="ph-icon"><BrandMark size={28} /></div>
          <div>
            <h1>{isAbout ? t('About AtlasGit') : t('Release Notes')}</h1>
            <p>AtlasGit is an independent, open-source visual Git desktop workbench built with Rust, Tauri and React. Every screen, style, icon and sentence in this application is original AtlasGit work released under the MIT License; bundled open-source libraries remain under their own licenses and are listed under Third-party notices below. Product names and trademarks mentioned in integrations belong to their respective owners and are used only to identify interoperability. No account, login, subscription, trial or plan gate exists anywhere in the application.</p>
          </div>
          <div className="page-actions">
            <button className="btn" disabled={s.updateState.phase === 'checking'} onClick={() => void s.checkForUpdates({ manual: true })}><RefreshCw size={14} /> {s.updateState.phase === 'checking' ? t('Checking…') : t('Check for updates')}</button>
            {s.updateInfo?.available && s.updateDismissed && <button className="btn primary" onClick={() => { useApp.setState({ updateDismissed: false, updateState: { phase: 'available' } }); }}><Download size={14} /> Update to v{s.updateInfo.latestVersion}</button>}
            <button className="btn" onClick={() => s.setPreferencesOpen(true, 'Logs & Support')}><FileText size={14} /> {t('Diagnostics')}</button>
            <button className="btn primary" onClick={() => s.setPreferencesOpen(true, 'General')}><Settings size={14} /> {t('Preferences')}</button>
          </div>
        </div>

        <div className="card sponsor-banner u-mb-16">
          <div className="row u-gap-12 u-ai-flex-start u-wrap-wrap">
            <span className="sponsor-heart lg"><Heart size={22} fill="currentColor" /></span>
            <div className="grow u-min-w-260">
              <h3 className="u-m-0 u-fs-16">AtlasGit is free for everyone — maintained by one independent developer</h3>
              <p className="u-fs-12-5 u-color-text-2 u-lh-1-6 u-mt-6 u-mb-8">
                There is no subscription, trial, account or paywall anywhere in AtlasGit. Every feature, fix, installer and update is written by hand and shared freely. If AtlasGit saves you time at work, please consider sponsoring its maintenance — your support helps keep the Windows and Linux builds coming and goes toward a Mac build machine so macOS can be supported too.
              </p>
              <div className="row wrap u-gap-8">
                <button className="btn sponsor-btn" onClick={() => openUrl('https://github.com/sponsors/malikrajat')}><Heart size={14} /> Sponsor on GitHub</button>
                <button className="mini-btn" title="https://github.com/sponsors/malikrajat" onClick={() => { void window.atlas.app.clipboardWrite('https://github.com/sponsors/malikrajat').then(() => s.toast('success', 'Sponsor link copied', 'https://github.com/sponsors/malikrajat')); }}><Copy size={12} /> Copy sponsor link</button>
              </div>
              <div className="field-hint u-mt-8">Not able to sponsor right now? Starring the repository, sharing AtlasGit with a teammate or reporting a bug also helps a lot. Thank you for being here.</div>
            </div>
          </div>
        </div>

        <div className="card u-mb-16">
          <div className="row u-gap-14 u-ai-flex-start u-wrap-wrap">
            <div className="avatar lg u-w-52 u-h-52 u-fs-18">{initials}</div>
            <div className="grow u-min-w-260">
              <div className="row u-gap-8 u-ai-center">
                <h3 className="u-m-0 u-fs-17">{t('Built by {name}', { name: devName })}</h3>
                <span className="badge blue">{t('Developer')}</span>
              </div>
              <div className="u-color-text-2 u-fs-12-5 u-mt-4">{devRole}</div>
              <div className="u-color-text-3 u-fs-12-5 u-lh-1-55 u-mt-6">
                {t('About the developer')}: builds open-source developer tools with Rust, Tauri, React and TypeScript. Available for freelance projects, consulting, desktop app development and custom Git/DevOps tooling.
              </div>
              <div className="row u-gap-8 u-mt-10 u-wrap-wrap">
                <button className="btn primary sm" onClick={hireMe}><Briefcase size={13} /> {t('Hire me')}</button>
                <button className="btn sm" onClick={() => { setCopied(false); setContactOpen(true); }}><MessageSquare size={13} /> {t('Send a query')}</button>
                {devWebsite && <button className="btn sm" onClick={() => openUrl(devWebsite)}><ExternalLink size={13} /> {t('Website')}</button>}
                {devGitHub && <button className="btn sm" onClick={() => openUrl(devGitHub)}><ExternalLink size={13} /> {t('GitHub Profile')}</button>}
                <button className="btn sm" onClick={() => openUrl('https://github.com/sponsors/malikrajat')}><Heart size={13} /> Sponsor</button>
                {isEmail(devEmail) && <button className="btn sm" onClick={() => openUrl(`mailto:${devEmail}`)}><Mail size={13} /> {devEmail}</button>}
              </div>
              {devWebsite && <div className="field-hint u-mt-6">{t('Website')}: <span className="u-select-text">{devWebsite}</span></div>}
              {!devWebsite && !devEmail && !devHire && !devContactUrl && (
                <div className="field-hint u-mt-6">
                  {t('Developer profile not configured')} — add website, email, hire and contact links in Preferences ▸ About.
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="two-col">
          <div className="card">
            <h3><Info size={15} /> Installation & environment</h3>
            <div className="kv-grid u-grid-cols-150-1fr">
              {rows.map(([k, v]) => <div key={k} className="u-d-contents"><div className="kv-label">{k}</div><div className="u-fs-12-5 u-color-text-2 u-ow-anywhere u-select-text">{v}</div></div>)}
            </div>
            <div className="row u-mt-12">
              <button className="mini-btn" onClick={() => { void window.atlas.app.openPath(boot?.dataDir ?? ''); }}><Download size={12} /> Open data folder</button>
              <button className="mini-btn" onClick={() => { void window.atlas.app.openExternalUrl('https://git-scm.com/docs'); }}><BookOpen size={12} /> Git documentation</button>
            </div>
          </div>
          <div className="card">
            <h3><Shield size={15} /> Privacy & security</h3>
            <div className="stack sm u-fs-12-5 u-color-text-2 u-lh-1-55">
              <div><b>No accounts.</b> Nothing in AtlasGit requires an account, login or vendor service. Integrations and AI use credentials you provide.</div>
              <div><b>Secrets encrypted.</b> Provider tokens, AI API keys and team session tokens are encrypted at rest in the Rust backend — Windows DPAPI on Windows, and XChaCha20-Poly1305 authenticated encryption with a user-only key file on Linux builds (macOS is not available) — and are never returned to the renderer or written to exports.</div>
              <div><b>Verified updates only.</b> Updates must pass size, package-header and SHA-256 checksum verification before they can run; unverified downloads are discarded.</div>
              <div><b>Automatic garbage collection.</b> Background maintenance prunes old logs, temp/update files, idle session buffers, orphaned worktrees and database rows, and safely packs idle Git repositories to reduce disk and RAM usage.</div>
              <div><b>No AtlasGit telemetry.</b> No analytics or tracking. Update checks contact GitHub Releases and can be disabled in Preferences ▸ General; AI requests go only to the provider you configure, after your confirmation when enabled, and integration or team-server traffic goes only to services you configure.</div>
              <div><b>Exported data.</b> Settings export intentionally excludes all credentials and secrets. Diagnostics contain logs and version info that you choose to export manually.</div>
              <div><b>Repository safety.</b> Destructive actions ask for confirmation, undoing supported operations automatically stashes uncommitted work as a safety backup, and AI never mutates a repository without approval.</div>
              <div><b>macOS / MacBook builds.</b> Not available — the independent developer does not own a MacBook and is not able to generate macOS builds or releases in any case. See the project README for details; support via <span className="u-select-text">github.com/sponsors/malikrajat</span>.</div>
            </div>
          </div>
        </div>
        <div className="card u-mt-16">
          <details>
            <summary className="u-cursor-pointer u-fs-13"><b>{t('Third-party notices & licenses')}</b></summary>
            <p className="field-hint u-mt-8">{t('Bundled open-source dependencies remain under their own licenses. The full notice file is also available as THIRD_PARTY_NOTICES.md in the source repository.')}</p>
            <pre className="u-fs-11-5 u-lh-1-5 u-mt-8 u-p-12 u-bg-bg-panel u-radius-8 u-ow-anywhere" style={{ whiteSpace: 'pre-wrap', maxHeight: 420, overflow: 'auto' }}>{thirdPartyNotices}</pre>
          </details>
        </div>

        <h2 className="u-fs-18 u-m-22-0-10">What is included</h2>
        <div className="feature-note u-grid-cols-repeat-2-1fr u-mt-0">
          {capabilities.map(([title, desc, icon]) => (
            <div key={String(title)} className="feature-tile u-cursor-default">
              <span className="ft-title">{icon}{title}</span>
              <span className="ft-desc u-lh-1-55">{desc}</span>
            </div>
          ))}
        </div>
        <h2 className="u-fs-18 u-m-22-0-10">{t('Release history')}</h2>
        <div className="changelog-list">
          <div className="card changelog-entry changelog-entry--current">
            <div className="changelog-head">
              <span className="badge blue">v{CHANGELOG[0].version}</span>
              <span className="changelog-title">{CHANGELOG[0].title}</span>
              <span className="badge green">{t('Latest')}</span>
              <span className="changelog-date">{CHANGELOG[0].date}</span>
            </div>
            <ul className="changelog-highlights">
              {CHANGELOG[0].highlights.map((item) => <li key={item}>{item}</li>)}
            </ul>
          </div>
          {CHANGELOG.slice(1).map((release) => (
            <details key={release.version} className="card changelog-entry">
              <summary className="changelog-head">
                <span className="badge">v{release.version}</span>
                <span className="changelog-title">{release.title}</span>
                <span className="changelog-date">{release.date}</span>
              </summary>
              <ul className="changelog-highlights">
                {release.highlights.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </details>
          ))}
        </div>
        <div className="notice u-mt-16">
          <Info size={15} />
          <span>Documentation lives in the <code>docs/</code> folder of the project: architecture, independent design, capabilities, Git operations, integrations, AI features, UI component inventory, testing strategy, known limitations and the security audit. Feature status is tracked in the test suites and documentation.</span>
        </div>
      </div>

      {contactOpen && (
        <Modal title={t('Send a message')} icon={<Mail size={19} color="var(--accent)" />} onClose={() => setContactOpen(false)} size="md"
          footer={<>
            <span className="dim u-fs-11-5 u-mr-auto">{t('Contact')}: {devName}{devEmail ? ` · ${devEmail}` : ''}</span>
            <button className="btn" onClick={() => setContactOpen(false)}>{t('Close')}</button>
            <button className="btn" onClick={() => void copyQuery()}><Copy size={13} /> {copied ? '✓' : t('Copy message')}</button>
            {devContactUrl && <button className="btn" onClick={sendViaContactPage}><ExternalLink size={13} /> {t('Open contact page')}</button>}
            {isEmail(devEmail) && <button className="btn primary" onClick={sendViaEmail}><Send size={13} /> {t('Open in email app')}</button>}
            {!isEmail(devEmail) && !devContactUrl && devWebsite && <button className="btn primary" onClick={() => openUrl(devWebsite)}><ExternalLink size={13} /> {t('Website')}</button>}
          </>}>
          <div className="field-grid">
            <div className="field"><label>{t('Your name')}</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t('Your name')} /></div>
            <div className="field"><label>{t('Your email')}</label><input className="input" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="you@example.com" /></div>
            <div className="field span2"><label>{t('Subject')}</label><input className="input" value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Project inquiry / feedback / bug report" /></div>
            <div className="field span2"><label>{t('Message')}</label><textarea className="textarea" rows={6} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} placeholder="Tell me about your project, question or feedback…" /></div>
          </div>
          {!isEmail(devEmail) && !devContactUrl && (
            <div className="notice"><Info size={15} /><span>The developer has not configured an email or contact page yet. You can copy the message and send it via GitHub, or configure contact links in Preferences ▸ About.</span></div>
          )}
          <div className="row u-gap-8 u-wrap-wrap">
            {devGitHub && <button className="mini-btn" onClick={() => openUrl(devGitHub)}><ExternalLink size={12} /> {t('GitHub Profile')}</button>}
            {devWebsite && <button className="mini-btn" onClick={() => openUrl(devWebsite)}><ExternalLink size={12} /> {t('Website')}</button>}
          </div>
        </Modal>
      )}
    </div>
  );
}
