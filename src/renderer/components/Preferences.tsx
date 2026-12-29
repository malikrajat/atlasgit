import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  BookOpen,
  Check,
  Code2,
  Command,
  Copy,
  Download,
  ExternalLink,
  FileText,
  FolderGit2,
  FolderOpen,
  GitFork,
  Globe,
  Heart,
  Info,
  KeyRound,
  Minus,
  Palette,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Radar,
  Search,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  SquareTerminal,
  Trash2,
  Upload,
  UserRound,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { useApp, shortSha } from '../store';
import type { DialogField } from '../store';
import {
  AGENT_LABELS,
  DEFAULT_SHORTCUTS,
  PROVIDER_META,
} from '../../shared/defaults';
import type {
  AiPolicy, AiProviderConfig, AiProviderKind, AiProviderPreset, AppPreferences, GcStatus, GitflowConfig, HookInfo, Profile, ProviderConfig,
  ProviderKind,
} from '../../shared/types';
import { DEFAULT_GITFLOW } from '../../shared/defaults';
import { formatDate, relativeTime } from '../utils/format';
import { COMMANDS, shortcutLabel } from '../commands';
import { Field, Spinner } from '../components/ui';
import { BrandMark, } from '../components/Shell';
import { showInfoModal } from '../actions';
import { openSponsorLink } from '../utils/sponsor';
import { ProviderActivityPanel } from './ProviderActivityPanel';
import { englishTemplate, t } from '../i18n';

function errMsg(err: unknown): string {
  const e = err as { message?: string; stderr?: string };
  return `${e?.message ?? String(err)}${e?.stderr ? `\n${e.stderr.trim().split('\n').slice(0, 6).join('\n')}` : ''}`;
}

function parseExtraHeaderMap(raw: string): Record<string, string> | undefined {
  if (!raw.trim()) return undefined;
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a JSON object like {"Header": "value"}');
  return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).map(([k, v]) => [k, String(v)]));
}

function shouldAutoFetchModels(url: string): boolean {
  const trimmed = url.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const host = new URL(trimmed).hostname.toLowerCase();
    if (!host || host.includes('your-provider') || host.includes('your-resource')) return false;
    if (host === 'example.com' || host.endsWith('.example') || host.endsWith('.example.com')) return false;
    return true;
  } catch {
    return false;
  }
}

type CatId = 'General' | 'Profiles' | 'SSH' | 'Integrations' | 'AI' | 'Tools & Agents' | 'Editor & Terminal' | 'Notifications' | 'Language' | 'Display & Graph' | 'Signing' | 'GitFlow & Hooks' | 'Shortcuts' | 'Team Server' | 'Logs & Support' | 'About';

const CATEGORIES: { id: CatId; label: string; icon: ReactNode; group: string }[] = [
  { id: 'General', label: 'General', icon: <Settings size={16} />, group: 'App' },
  { id: 'Profiles', label: 'Profiles', icon: <UserRound size={16} />, group: 'App' },
  { id: 'SSH', label: 'SSH & Credentials', icon: <KeyRound size={16} />, group: 'App' },
  { id: 'Language', label: 'Language', icon: <Globe size={16} />, group: 'App' },
  { id: 'Integrations', label: 'Integrations', icon: <Zap size={16} />, group: 'Connections' },
  { id: 'AI', label: 'AI', icon: <Sparkles size={16} />, group: 'Connections' },
  { id: 'Tools & Agents', label: 'Tools & Agents', icon: <SquareTerminal size={16} />, group: 'Connections' },
  { id: 'Editor & Terminal', label: 'Editor & Terminal', icon: <Code2 size={16} />, group: 'Connections' },
  { id: 'Display & Graph', label: 'Display & Graph', icon: <Palette size={16} />, group: 'Interface' },
  { id: 'Notifications', label: 'Notifications', icon: <Bell size={16} />, group: 'Interface' },
  { id: 'Signing', label: 'Signing', icon: <ShieldCheck size={16} />, group: 'Repository' },
  { id: 'GitFlow & Hooks', label: 'GitFlow & Hooks', icon: <GitFork size={16} />, group: 'Repository' },
  { id: 'Shortcuts', label: 'Shortcuts', icon: <Command size={16} />, group: 'Repository' },
  { id: 'Team Server', label: 'Team Server', icon: <Server size={16} />, group: 'Team & Admin' },
  { id: 'Logs & Support', label: 'Logs & Support', icon: <FileText size={16} />, group: 'Team & Admin' },
  { id: 'About', label: 'About', icon: <Info size={16} />, group: 'Team & Admin' },
];

// Searchable setting index: selecting a result opens its category and scrolls/highlights the row.
const SETTING_INDEX: { category: CatId; label: string; keywords?: string }[] = [
  { category: 'General', label: 'Background fetch cadence', keywords: 'remote refresh interval minutes fetch' },
  { category: 'General', label: 'Trim deleted remote refs', keywords: 'prune stale remote tracking' },
  { category: 'General', label: 'Refresh submodules automatically' },
  { category: 'General', label: 'Initial branch for new repos', keywords: 'main master init' },
  { category: 'General', label: 'Remove merge backup files (.orig)' },
  { category: 'General', label: 'Reopen tabs on launch', keywords: 'restore tabs session startup' },
  { category: 'General', label: 'Git binary path', keywords: 'git executable path version' },
  { category: 'General', label: 'Windows long path support', keywords: 'core.longpaths' },
  { category: 'General', label: 'Line-ending conversion', keywords: 'core.autocrlf endings' },
  { category: 'General', label: 'Detailed activity logging' },
  { category: 'General', label: 'Teammate overlap alerts' },
  { category: 'General', label: 'Back up / restore settings' },
  { category: 'General', label: 'Clear local cache' },
  { category: 'Profiles', label: 'My Profiles', keywords: 'switch create profile avatar' },
  { category: 'Profiles', label: 'Profile Git identity', keywords: 'author name email gpg ssh' },
  { category: 'SSH', label: 'SSH Private Key' },
  { category: 'SSH', label: 'SSH Public Key' },
  { category: 'SSH', label: 'Use running SSH agent' },
  { category: 'SSH', label: 'Use Git Credential Manager for HTTPS', keywords: 'credentials authentication https gcm' },
  { category: 'SSH', label: 'Create Ed25519 SSH key', keywords: 'ssh-keygen generate key' },
  { category: 'Integrations', label: 'Hosting Integrations', keywords: 'github gitlab bitbucket azure devops pull request' },
  { category: 'Integrations', label: 'Issue Tracker Integrations', keywords: 'jira trello github issues gitlab azure' },
  { category: 'AI', label: 'Enable Atlas AI', keywords: 'byok api key provider ollama openai anthropic' },
  { category: 'AI', label: 'AI Providers', keywords: 'openai anthropic ollama local model api key' },
  { category: 'AI', label: 'Profile-wide AI rules', keywords: 'prompt custom instructions presets' },
  { category: 'AI', label: 'Feature Instructions', keywords: 'commit explain conflict pr custom prompt' },
  { category: 'AI', label: 'Atlas AI provider routing', keywords: 'copilot chat brief standup do it plan repository assistant' },
  { category: 'AI', label: 'AI Privacy & Limits', keywords: 'redact secrets confirm daily request token limit' },
  { category: 'AI', label: 'AI Usage', keywords: 'tokens requests tracking credits' },
  { category: 'Tools & Agents', label: 'External Editor', keywords: 'vscode code editor' },
  { category: 'Editor & Terminal', label: 'Editor Tab Size', keywords: 'indent spaces' },
  { category: 'Editor & Terminal', label: 'Insert Spaces in Editor', keywords: 'tabs indentation' },
  { category: 'Editor & Terminal', label: 'Terminal Font Size', keywords: 'terminal font' },
  { category: 'Editor & Terminal', label: 'Terminal Shell', keywords: 'powershell bash cmd shell terminal' },
  { category: 'Notifications', label: 'Notification Position', keywords: 'toast corner placement' },
  { category: 'Display & Graph', label: 'Show Radar summary in the context ribbon', keywords: 'status bar radar ribbon' },
  { category: 'Tools & Agents', label: 'External Terminal', keywords: 'shell terminal' },
  { category: 'Tools & Agents', label: 'External Diff Tool', keywords: 'diff merge tool' },
  { category: 'Tools & Agents', label: 'Agent CLIs', keywords: 'claude codex copilot gemini opencode agent setup commands' },
  { category: 'Notifications', label: 'Desktop notification toasts' },
  { category: 'Display & Graph', label: 'Theme', keywords: 'dark light custom mode' },
  { category: 'Display & Graph', label: 'Fonts', keywords: 'font family size mono UI' },
  { category: 'Display & Graph', label: 'Date/Time Formats', keywords: 'date format locale' },
  { category: 'Display & Graph', label: 'Graph Layout & Columns', keywords: 'commits compact first parent author date sha' },
  { category: 'Display & Graph', label: 'Toolbar button captions' },
  { category: 'Signing', label: 'GPG Program' },
  { category: 'Signing', label: 'Signing Key', keywords: 'gpg key' },
  { category: 'Signing', label: 'GPG-sign new commits' },
  { category: 'Signing', label: 'Create signing key', keywords: 'gpg generate key' },
  { category: 'GitFlow & Hooks', label: 'Gitflow Configuration', keywords: 'develop feature release hotfix prefix' },
  { category: 'GitFlow & Hooks', label: 'Git Hooks', keywords: 'pre-commit hooksPath' },
  { category: 'GitFlow & Hooks', label: 'Git LFS', keywords: 'lfs large file storage track' },
  { category: 'Shortcuts', label: 'Shortcut reference', keywords: 'keybindings hotkeys conflicts' },
  { category: 'Team Server', label: 'Team Server', keywords: 'self-hosted shared repo groups' },
  { category: 'Logs & Support', label: 'Activity Logs', keywords: 'error logs' },
  { category: 'Logs & Support', label: 'Crash Reporting & Telemetry', keywords: 'consent privacy' },
  { category: 'Logs & Support', label: 'Export Diagnostics', keywords: 'support bundle' },
  { category: 'About', label: 'About AtlasGit', keywords: 'version license open source' },
];

interface PrefCtx {
  prefs: AppPreferences;
  save: (patch: Partial<AppPreferences>, msg?: string) => Promise<void>;
  flash: string | null;
}
const PrefContext = createContext<PrefCtx | null>(null);
function usePrefCtx(): PrefCtx {
  const ctx = useContext(PrefContext);
  if (!ctx) throw new Error('Preference context missing');
  return ctx;
}

function PrefRow({ label, hint, children, setting }: { label: string; hint?: ReactNode; children: ReactNode; setting?: string }) {
  const { flash } = usePrefCtx();
  const key = setting ?? label;
  return (
    <div className={`pref-row ${flash === key ? 'flash' : ''}`} data-setting={key}>
      <div className="pr-label">{label}</div>
      <div className="pr-control">{children}{hint && <div className="pr-hint">{hint}</div>}</div>
    </div>
  );
}

function TextPref({ value, onCommit, placeholder, type, mono, disabled, width }: { value: string; onCommit: (v: string) => void | Promise<void>; placeholder?: string; type?: string; mono?: boolean; disabled?: boolean; width?: number }) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  return (
    <input
      className="input" type={type ?? 'text'} value={local} disabled={disabled} placeholder={placeholder}
      style={{ maxWidth: width ?? 440, fontFamily: mono ? 'var(--font-mono)' : undefined, width: width }}
      onChange={(e) => setLocal(e.target.value)}
      onBlur={() => { if (local !== value) void onCommit(local); }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.currentTarget.blur(); } }}
    />
  );
}

function AreaPref({ value, onCommit, rows = 3, placeholder, mono, disabled }: { value: string; onCommit: (v: string) => void | Promise<void>; rows?: number; placeholder?: string; mono?: boolean; disabled?: boolean }) {
  const [local, setLocal] = useState(value);
  useEffect(() => setLocal(value), [value]);
  return <textarea className="textarea" rows={rows} value={local} disabled={disabled} placeholder={placeholder} style={{ fontFamily: mono ? 'var(--font-mono)' : undefined, fontSize: mono ? 12 : undefined }} onChange={(e) => setLocal(e.target.value)} onBlur={() => { if (local !== value) void onCommit(local); }} />;
}

function NumPref({ value, onCommit, min, max }: { value: number; onCommit: (v: number) => void; min?: number; max?: number }) {
  const [local, setLocal] = useState(String(value));
  useEffect(() => setLocal(String(value)), [value]);
  const commit = (): void => { const n = Number(local); if (Number.isFinite(n)) onCommit(Math.min(max ?? Number.MAX_SAFE_INTEGER, Math.max(min ?? 0, n))); else setLocal(String(value)); };
  return <input className="input u-max-w-140" type="number" value={local} min={min} max={max} onChange={(e) => setLocal(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />;
}

function CheckPref({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label?: string; disabled?: boolean }) {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label ?? ''}</span>
    </label>
  );
}

function SelectPref({ value, onChange, options, disabled, width }: { value: string; onChange: (v: string) => void; options: { label: string; value: string }[]; disabled?: boolean; width?: number }) {
  return (
    <select className="select" value={value} disabled={disabled} style={{ maxWidth: width ?? 440 }} onChange={(e) => onChange(e.target.value)}>
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <div className="pref-group"><h3>{title}</h3>{children}</div>;
}

const UI_FONT_PRESETS: { label: string; value: string }[] = [
  { label: 'Segoe UI', value: '"Segoe UI Variable Text", "Inter", "Segoe UI", system-ui, -apple-system, "Ubuntu", Cantarell, sans-serif' },
  { label: 'System UI', value: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", sans-serif' },
  { label: 'Calibri', value: 'Calibri, "Segoe UI", system-ui, sans-serif' },
  { label: 'Verdana', value: 'Verdana, "Segoe UI", system-ui, sans-serif' },
  { label: 'Georgia', value: 'Georgia, "Times New Roman", serif' },
];

function FontSizePref({ value, onCommit }: { value: number; onCommit: (v: number) => void | Promise<void> }) {
  const clamp = (n: number): number => Math.max(12, Math.min(20, n));
  return (
    <div className="font-size-pref">
      <div className="fs-control">
        <button title="Decrease reading size" type="button" className="fs-step" disabled={value <= 12} onClick={() => void onCommit(clamp(value - 1))} aria-label="Decrease reading size"><Minus size={15} /></button>
        <span className="fs-value">{value}<small>px</small></span>
        <button title="Increase reading size" type="button" className="fs-step" disabled={value >= 20} onClick={() => void onCommit(clamp(value + 1))} aria-label="Increase reading size"><Plus size={15} /></button>
      </div>
      <div className="fs-presets" role="group" aria-label="Reading size presets">
        {([
          [13, 'Compact'],
          [14, 'Comfortable'],
          [15, 'Large'],
          [16, 'Extra large'],
        ] as [number, string][]).map(([size, label]) => (
          <button key={size} type="button" className={`fs-preset ${value === size ? 'active' : ''}`} onClick={() => void onCommit(size)}>
            <b>{size}</b><span>{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function ThemePreview({ bg, panel, accent }: { bg: string; panel: string; accent: string }) {
  return (
    <span className="theme-preview" style={{ background: bg }} aria-hidden="true">
      <span className="tp-side" style={{ background: panel }} />
      <span className="tp-main">
        <span className="tp-bar" style={{ background: accent }} />
        <span className="tp-line" style={{ background: panel }} />
        <span className="tp-line short" style={{ background: panel }} />
      </span>
    </span>
  );
}

export function Preferences() {
  const s = useApp();
  const [query, setQuery] = useState('');
  const [flash, setFlash] = useState<string | null>(null);
  const section = s.preferencesSection as CatId;
  const contentRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const flashTimersRef = useRef<number[]>([]);
  useEffect(() => () => {
    for (const t of flashTimersRef.current) window.clearTimeout(t);
    flashTimersRef.current = [];
  }, []);

  const save = useCallback(async (patch: Partial<AppPreferences>, msg?: string): Promise<void> => {
    try { await s.setPrefs(patch); if (msg) s.toast('success', msg); } catch { /* toast shown */ }
  }, [s]);

  const ctx: PrefCtx = useMemo(() => ({ prefs: s.prefs, save, flash }), [s.prefs, save, flash]);

  const openSection = (cat: CatId, highlight?: string): void => {
    s.setPreferencesOpen(true, cat);
    contentRef.current?.scrollTo({ top: 0 });
    if (highlight) {
      for (const t of flashTimersRef.current) window.clearTimeout(t);
      flashTimersRef.current = [];
      setFlash(highlight);
      flashTimersRef.current.push(window.setTimeout(() => {
        const el = document.querySelector(`[data-setting="${CSS.escape(highlight)}"]`);
        el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }, 80));
      flashTimersRef.current.push(window.setTimeout(() => setFlash(null), 2300));
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !s.dialog && !s.customModal) s.setPreferencesOpen(false);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); searchRef.current?.focus(); searchRef.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.dialog, s.customModal, s]);

  useEffect(() => { if (section === 'Logs & Support') void s.refreshLogs(); if (section === 'AI' || section === 'Integrations' || section === 'Tools & Agents') { void s.refreshAiProviders(); void s.refreshProviders(); void s.refreshAgents(); } }, [section]);

  const q = query.trim().toLowerCase();
  const results = q ? SETTING_INDEX.filter((x) => `${x.label} ${x.category} ${x.keywords ?? ''}`.toLowerCase().includes(q)) : [];
  const visibleCats = q ? CATEGORIES.filter((c) => results.some((r) => r.category === c.id) || c.label.toLowerCase().includes(q)) : CATEGORIES;
  let lastGroup = '';
  const activeProfile = s.profiles.find((p) => p.id === s.activeProfileId);

  return (
    <div className="pref-overlay">
      <div className="pref-top"><span className="pt-brand"><BrandMark size={15} /> AtlasGit Preferences</span><span className="dim">Saves immediately · Ctrl+F to filter · Esc to dismiss</span></div>
      <div className="pref-body">
        <aside className="pref-side">
          <button className="pref-exit" onClick={() => s.setPreferencesOpen(false)}><ArrowLeft size={17} /> Exit Preferences</button>
          <div className="pref-search"><Search size={14} color="var(--text-4)" /><input ref={searchRef} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter preferences" onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) { openSection(results[0].category, results[0].label); setQuery(''); } if (e.key === 'Escape' && query) { e.stopPropagation(); setQuery(''); } }} />{query && <button title="Clear search" className="icon-btn xs" onClick={() => setQuery('')}><X size={13} /></button>}</div>
          <div className="pref-profile-card"><span className="avatar" style={{ background: activeProfile?.avatarColor ?? 'var(--accent)' }}>{activeProfile?.initials ?? 'DP'}</span><div className="ppc-main"><div className="ppc-name">{activeProfile?.name ?? 'Default Profile'}</div><div className="ppc-sub">{activeProfile?.authorName ? `${activeProfile.authorName}${activeProfile.authorEmail ? ` · ${activeProfile.authorEmail}` : ''}` : 'No Git identity configured'}</div></div></div>
          <div className="pref-nav">
            {q ? (
              <>
                <div className="pref-nav-section">Matching settings ({results.length})</div>
                {results.length === 0 && <div className="left-empty">No settings match “{query}”. Try words like “dark mode”, “commit message”, “SSH”, “proxy” or “graph”.</div>}
                {results.map((r, i) => <button key={`${r.category}:${r.label}:${i}`} className="pref-search-result" onClick={() => { openSection(r.category, r.label); setQuery(''); }}><Search size={12} />{r.label}<span className="psr-cat">{r.category}</span></button>)}
              </>
            ) : (
              visibleCats.map((c) => {
                const showGroup = c.group !== lastGroup; lastGroup = c.group;
                return (
                  <div key={c.id}>
                    {showGroup && <div className="pref-nav-section">{c.group}</div>}
                    <button className={`pref-nav-item ${section === c.id ? 'active' : ''}`} onClick={() => openSection(c.id)}>{c.icon}{t(c.label)}{c.id === 'Integrations' && s.providers.filter((p) => p.connected).length > 0 && <span className="pni-count">{s.providers.filter((p) => p.connected).length} {t('Connected')}</span>}{c.id === 'AI' && s.prefs.ai.enabled && <span className="pni-count">{t('Configured')}</span>}{c.id === 'Profiles' && <span className="pni-count">{s.profiles.length}</span>}{c.id === 'Language' && <span className="pni-count">{s.prefs.language || 'en'}</span>}</button>
                  </div>
                );
              })
            )}
          </div>
        </aside>
        <main className="pref-main" ref={contentRef}>
          <PrefContext.Provider value={ctx}>
            <div className="pref-content">
              {section === 'General' && <GeneralSection />}
              {section === 'Profiles' && <ProfilesSection />}
              {section === 'SSH' && <SshSection />}
              {section === 'Integrations' && <IntegrationsSection />}
              {section === 'AI' && <AiSection />}
              {section === 'Tools & Agents' && <ExternalToolsSection />}
              {section === 'Editor & Terminal' && <EditorTerminalSection />}
              {section === 'Notifications' && <NotificationsSection />}
              {section === 'Language' && <LanguageSection />}
              {section === 'Display & Graph' && <UiSection />}
              {section === 'Signing' && <SigningSection />}
              {section === 'GitFlow & Hooks' && <GitExtrasSection />}
              {section === 'Shortcuts' && <ShortcutsSection />}
              {section === 'Team Server' && <TeamServerSection />}
              {section === 'Logs & Support' && <LogsSection />}
              {section === 'About' && <AboutSection />}
            </div>
          </PrefContext.Provider>
        </main>
      </div>
    </div>
  );
}

function bootInfoVersion(): string {
  return useApp.getState().bootInfo?.appVersion ?? '2.1.0';
}

// ======================= General =======================
function GeneralSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const [gitTest, setGitTest] = useState<{ ok?: boolean; text?: string }>({});
  const [gcBusy, setGcBusy] = useState(false);
  const [gcStatus, setGcStatus] = useState<GcStatus | null>(null);
  useEffect(() => {
    let cancelled = false;
    window.atlas.app.getGarbageCollectionStatus().then((st) => { if (!cancelled) setGcStatus(st); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  const runGarbageCollection = async (): Promise<void> => {
    if (gcBusy) return;
    setGcBusy(true);
    try {
      const res = await window.atlas.app.runGarbageCollection();
      const mb = (res.totalFreedBytes / (1024 * 1024)).toFixed(2);
      const freedRows = res.database.aiUsageDeleted + res.database.undoEntriesDeleted + res.database.orphanPreferencesDeleted
        + res.database.orphanProvidersDeleted + res.database.orphanAiProvidersDeleted + res.database.orphanKvDeleted;
      s.toast('success', 'Garbage collection complete', `Freed ${mb} MB · ${freedRows} old DB rows removed · ${res.agents.sessionsRemoved} stale sessions · ${res.worktrees.dirsRemoved} worktree dirs · Git repos checked: ${res.git.reposChecked}`);
      setGcStatus(await window.atlas.app.getGarbageCollectionStatus());
    } catch (err) {
      s.toast('error', 'Garbage collection failed', errMsg(err));
    } finally {
      setGcBusy(false);
    }
  };
  const testGit = async (path: string): Promise<void> => {
    setGitTest({ text: 'Testing…' });
    const res = await window.atlas.settings.detectGit(path || 'git');
    setGitTest({ ok: res.ok, text: res.ok ? res.version : res.error });
    if (res.ok) await save({ gitExecutable: path.trim() || 'git' }, 'Git executable saved');
  };
  const exportSettings = async (): Promise<void> => { const p = await window.atlas.app.exportSettings(); if (p) s.toast('success', 'Settings exported (no secrets)', p); };
  const importSettings = async (): Promise<void> => {
    try { const next = await window.atlas.app.importSettings(); if (!next) return; useApp.setState({ prefs: next }); s.applyTheme(); s.toast('success', 'Settings imported', 'Credentials and secrets are never included in exports.'); }
    catch (err) { s.toast('error', 'Import failed', errMsg(err)); }
  };
  return (
    <>
      <h2>General</h2>
      <p className="pref-sub">Core repository, Git executable and startup behavior. Settings are stored per profile in SQLite.</p>
      <Group title="Git operations">
        <PrefRow label="Background fetch cadence" hint="How often AtlasGit fetches visible remotes, in minutes (0–60; 0 turns it off)."><NumPref value={prefs.autoFetchInterval} min={0} max={60} onCommit={(v) => void save({ autoFetchInterval: v })} /></PrefRow>
        <PrefRow label="Trim deleted remote refs" hint="Drop local remote-tracking refs when their branch is gone on the server."><CheckPref checked={prefs.autoPrune} onChange={(v) => void save({ autoPrune: v })} /></PrefRow>
        <PrefRow label="Refresh submodules automatically" hint="Update linked submodules after supported Git actions such as checkouts and Gitflow steps."><CheckPref checked={prefs.keepSubmodulesUpToDate} onChange={(v) => void save({ keepSubmodulesUpToDate: v })} /></PrefRow>
        <PrefRow label="Initial branch for new repos" hint="Branch name used by the init wizard (passed to git init -b)."><TextPref value={prefs.defaultBranch} onCommit={(v) => void save({ defaultBranch: v.trim() || 'main' })} /></PrefRow>
        <PrefRow label="Remove merge backup files (.orig)" hint="Clean up .orig backups that external merge tools leave behind once a merge finishes."><CheckPref checked={prefs.deleteOrigFiles} onChange={(v) => void save({ deleteOrigFiles: v })} /></PrefRow>
        <PrefRow label="Teammate overlap alerts" hint="When a Team Server is connected, compare modified paths and warn before edits collide."><CheckPref checked={prefs.proactiveConflictDetection} onChange={(v) => void save({ proactiveConflictDetection: v })} /></PrefRow>
      </Group>
      <Group title="Garbage collection & storage">
        <PrefRow label="Background housekeeping" hint="Scheduled cleanup drops expired database rows, inactive sessions, idle terminal buffers, orphaned worktree folders, temp/update files and oversized logs, then compacts SQLite so disk and RAM stay lean.">
          <CheckPref checked={prefs.autoGarbageCollection !== false} onChange={(v) => void save({ autoGarbageCollection: v })} />
        </PrefRow>
        <PrefRow label="Housekeeping frequency (hours)" hint="How often background housekeeping runs (1–168 hours). A due pass starts shortly after launch and pauses while the app is closed.">
          <NumPref value={prefs.autoGcIntervalHours ?? 6} min={1} max={168} onCommit={(v) => void save({ autoGcIntervalHours: v })} />
        </PrefRow>
        <PrefRow label="Also pack Git objects (git gc --auto)" hint="Let Git run its safe auto-packing on known repositories. Repositories with an active merge, rebase, cherry-pick, revert, bisect or lock are skipped.">
          <CheckPref checked={prefs.autoGcGitRepositories !== false} onChange={(v) => void save({ autoGcGitRepositories: v })} />
        </PrefRow>
        <PrefRow label="Keep cleanup artifacts (days)" hint="Inactive sessions, unused worktree folders, partial downloads and stale installers older than this are deleted. Expired undo entries follow the same window; AI usage history is retained for at least 180 days.">
          <NumPref value={prefs.autoGcRetentionDays ?? 30} min={1} max={365} onCommit={(v) => void save({ autoGcRetentionDays: v })} />
        </PrefRow>
        <PrefRow label="Run cleanup now" hint={gcStatus?.lastRun ? `Last run: ${relativeTime(gcStatus.lastRun.at)} · freed ${(gcStatus.lastRun.totalFreedBytes / (1024 * 1024)).toFixed(2)} MB · Git repos checked ${gcStatus.lastRun.git.reposChecked} (${gcStatus.lastRun.git.reposCleaned} cleaned, ${gcStatus.lastRun.git.reposSkipped} skipped).` : 'No garbage collection run has been recorded yet.'}>
          <button className="btn sm" disabled={gcBusy} onClick={() => void runGarbageCollection()}>
            {gcBusy ? <Spinner size={12} /> : <Trash2 size={12} />} {gcBusy ? 'Cleaning…' : 'Run garbage collection now'}
          </button>
        </PrefRow>
      </Group>
      <Group title="Startup & session">
        <PrefRow label="Reopen tabs on launch" hint="Restore this profile's tabs, panel sizes, layout and zoom when AtlasGit starts again. Start and the pinned pages below always open first."><CheckPref checked={prefs.rememberTabs} onChange={(v) => void save({ rememberTabs: v })} /></PrefRow>
        <PrefRow label="Start page is the default launch tab" hint="The Start page is always pinned as the first tab and cannot be closed. When enabled, it is also the active tab shown each time AtlasGit starts."><CheckPref checked={prefs.startPageDefault !== false} onChange={(v) => void save({ startPageDefault: v })} /></PrefRow>
        <PrefRow label="Keep Repositories & Groups page pinned" hint="Always keep the managed repositories page open as a pinned tab, so you can filter, open and manage projects without keeping repository tabs open."><CheckPref checked={prefs.pinRepositoriesPage !== false} onChange={(v) => void save({ pinRepositoriesPage: v })} /></PrefRow>
        <PrefRow label="Keep Repo Groups page pinned" hint="Always keep the Repo Groups page open as a pinned tab for quick access to your groups."><CheckPref checked={prefs.pinRepoGroupsPage !== false} onChange={(v) => void save({ pinRepoGroupsPage: v })} /></PrefRow>
        <PrefRow label="Open repositories in one reusable tab" hint="Opening a repository replaces the current repository tab instead of adding another tab. Keeps the tab bar readable when you maintain dozens of projects. You can also change these options directly on the Start page."><CheckPref checked={Boolean(prefs.reuseRepoTab)} onChange={(v) => void save({ reuseRepoTab: v })} /></PrefRow>
      </Group>
      <Group title="Updates">
        <PrefRow label={t('Check for updates automatically')} hint="Looks for newer GitHub Releases at launch and periodically after that. When one is found, a prompt shows the notes and offers a one-click update and relaunch."><CheckPref checked={prefs.autoCheckUpdates !== false} onChange={(v) => void save({ autoCheckUpdates: v })} /></PrefRow>
        <PrefRow label={t('Update repository (GitHub owner/repo)')} hint="GitHub repository whose Releases publish atlasgit-Setup-<version>.exe (optionally with a .sha256 file). Newer MAJOR.MINOR.PATCH versions trigger the update prompt. Example: malikrajat/atlasgit." setting="Update repository">
          <TextPref value={prefs.updateRepo || 'malikrajat/atlasgit'} onCommit={(v) => void save({ updateRepo: v.trim() || 'malikrajat/atlasgit' }, 'Update repository saved')} placeholder="malikrajat/atlasgit" width={300} />
        </PrefRow>
        <PrefRow label={t('Check now')} hint={`Current version: v${bootInfoVersion()} · Last checked ${prefs.lastUpdateCheckAt ? relativeTime(prefs.lastUpdateCheckAt) : 'never'}${s.updateState.phase === 'checking' ? ' · checking…' : ''}${prefs.skippedUpdateVersion ? ` · skipped v${prefs.skippedUpdateVersion}` : ''}`}>
          <div className="row">
            <button className="btn sm" disabled={s.updateState.phase === 'checking'} onClick={() => void s.checkForUpdates({ manual: true })}>{s.updateState.phase === 'checking' ? <Spinner size={12} /> : <RefreshCw size={12} />} {t('Check for updates')}</button>
            {s.updateInfo?.available && s.updateDismissed && <button className="btn primary sm" onClick={() => useApp.setState({ updateDismissed: false, updateState: { phase: 'available' } })}>{t('Show v{version} update', { version: s.updateInfo.latestVersion })}</button>}
            {prefs.skippedUpdateVersion && <button className="mini-btn" onClick={() => void save({ skippedUpdateVersion: '' })}>{t('Clear skipped v{version}', { version: prefs.skippedUpdateVersion })}</button>}
          </div>
        </PrefRow>
      </Group>
      <Group title="Git executable & configuration">
        <PrefRow label="Git binary path" hint="Path or command name of the Git executable used for every operation. Pick a full Git for Windows installation when hooks need a complete shell environment." setting="Git binary path">
          <div className="row">
            <TextPref value={prefs.gitExecutable || 'git'} onCommit={(v) => void testGit(v)} placeholder="git or C:\Program Files\Git\cmd\git.exe" width={320} />
            <button className="btn sm" onClick={() => void testGit(prefs.gitExecutable || 'git')}><Search size={12} /> Test</button>
          </div>
          {gitTest.text && <div className={`field-hint ${gitTest.ok ? 'success-text' : gitTest.ok === false ? 'danger-text' : ''} u-mt-5`}>{gitTest.text}</div>}
        </PrefRow>
        <PrefRow label="Windows long path support" hint="Enables core.longpaths so Windows tools can use repository paths beyond 260 characters."><CheckPref checked={prefs.gitLongpaths} onChange={(v) => void save({ gitLongpaths: v })} /></PrefRow>
        <PrefRow label="Line-ending conversion" hint="Configure core.autocrlf globally: true checks out with Windows line endings, input normalizes on commit, and false preserves bytes untouched.">
          <SelectPref value={prefs.gitAutoCrlf} onChange={(v) => void save({ gitAutoCrlf: v as AppPreferences['gitAutoCrlf'] })} options={[{ label: 'true — checkout Windows line endings', value: 'true' }, { label: 'input — normalize on commit', value: 'input' }, { label: 'false — leave line endings untouched', value: 'false' }]} width={240} />
        </PrefRow>
        <PrefRow label="Write these Git keys to ~/.gitconfig" hint="Saves the long-path and line-ending choices into your global Git config." setting="Git global config">
          <button className="btn sm" onClick={async () => { try { await window.atlas.git.invoke('', 'setConfig', { scope: 'global', key: 'core.longpaths', value: String(prefs.gitLongpaths) }); await window.atlas.git.invoke('', 'setConfig', { scope: 'global', key: 'core.autocrlf', value: prefs.gitAutoCrlf }); useApp.getState().toast('success', 'Global Git config updated', `core.longpaths=${prefs.gitLongpaths}, core.autocrlf=${prefs.gitAutoCrlf}`); } catch (err) { useApp.getState().toast('error', 'Could not update global Git config', errMsg(err)); } }}><Check size={12} /> Write to ~/.gitconfig</button>
        </PrefRow>
        <PrefRow label="Detailed activity logging" hint="Adds informational entries, including successful operations, to the activity log."><CheckPref checked={prefs.extendedLogging} onChange={(v) => void save({ extendedLogging: v })} /></PrefRow>
      </Group>
      <Group title="Data & migration">
        <PrefRow label="Back up / restore settings" hint="Save non-secret preferences, profiles and local repo groups to JSON. Credentials, tokens, API keys and passwords are excluded."
          setting="Import & Export Settings">
          <div className="row"><button className="btn sm" onClick={() => void exportSettings()}><Download size={13} /> Export settings…</button><button className="btn sm" onClick={() => void importSettings()}><Upload size={13} /> Import settings…</button></div>
        </PrefRow>
        <PrefRow label="Clear local cache" hint="Forgets recent repositories, local repo groups, undo history, Radar pins/snoozes and saved layout for every profile. Profiles, preferences and integrations remain, and repository files on disk are untouched."
          setting="Reset Local Data">
          <button className="btn danger-outline sm" onClick={async () => { const ok = await s.confirmDialog({ title: 'Reset local app data?', danger: true, confirmLabel: 'Reset recents, repo groups & layout', message: 'Recent repositories, local repo groups (groupings only), undo history, Radar pins/snoozes and saved tab layout will be cleared. Repository files, profiles, preferences and credentials are kept.', onConfirm: async () => { await window.atlas.app.resetLocalData(); useApp.setState({ knownRepos: [], workspaces: [], closedTabs: [] }); useApp.getState().persistLayout(); s.toast('success', 'Local data reset', 'Recents, repo groups, undo history and layout were cleared.'); } }); void ok; }}><Trash2 size={13} /> Reset local data…</button>
        </PrefRow>
      </Group>
    </>
  );
}

// ======================= Profiles =======================
function ProfilesSection() {
  const s = useApp();
  const [busy, setBusy] = useState('');
  const refreshProfiles = async (): Promise<void> => { const data = await window.atlas.settings.get(); useApp.setState({ profiles: data.profiles, activeProfileId: data.activeProfileId, prefs: data.preferences }); };

  const profileForm = async (existing?: Profile): Promise<void> => {
    const saved = await s.openForm({
      title: existing ? `Edit Profile — ${existing.name}` : 'Create Profile', submitLabel: existing ? 'Save profile' : 'Create profile', size: 'lg',
      description: 'Each profile keeps its own preferences, Git identity, integrations, AI provider keys, SSH settings, layouts and open tabs.',
      fields: [
        { name: 'name', label: 'Profile name', value: existing?.name ?? '', required: true },
        { name: 'avatarColor', label: 'Avatar color', type: 'select', value: existing?.avatarColor ?? '#4f9cff', options: ['#4f9cff', '#34d399', '#f59e0b', '#a78bfa', '#fb7185', '#22d3ee', '#84cc16'].map((c) => ({ label: c, value: c })) },
        { name: 'authorName', label: 'Git author name', value: existing?.authorName ?? '', placeholder: 'Your Name' },
        { name: 'authorEmail', label: 'Git author email', value: existing?.authorEmail ?? '', placeholder: 'you@example.com' },
        { name: 'signingKey', label: 'GPG signing key ID (optional)', value: existing?.signingKey ?? '', placeholder: 'Key ID or fingerprint' },
        { name: 'gpgProgram', label: 'GPG program', value: existing?.gpgProgram ?? 'gpg' },
        { name: 'sshKeyPath', label: 'SSH private key path', value: existing?.sshKeyPath ?? '' },
        { name: 'sshPublicKeyPath', label: 'SSH public key path', value: existing?.sshPublicKeyPath ?? '' },
        { name: 'signCommitsByDefault', label: 'Sign commits by default (-S)', type: 'checkbox', value: existing?.signCommitsByDefault ?? false },
        { name: 'signTagsByDefault', label: 'Sign tags by default (-s)', type: 'checkbox', value: existing?.signTagsByDefault ?? false },
        { name: 'useLocalSshAgent', label: 'Use running SSH agent', type: 'checkbox', value: existing?.useLocalSshAgent ?? true },
        { name: 'syncGitConfig', label: 'Keep my global .gitconfig synchronized with this profile', type: 'checkbox', value: existing?.syncGitConfig ?? false, hint: 'Saving the profile writes user.name, user.email, commit.gpgsign, user.signingkey and gpg.program into your global Git configuration.' },
      ],
      onSubmit: async (v) => {
        if (existing) {
          const profile: Profile = { ...existing, name: String(v.name), avatarColor: String(v.avatarColor), authorName: String(v.authorName), authorEmail: String(v.authorEmail), signingKey: String(v.signingKey) || undefined, gpgProgram: String(v.gpgProgram) || undefined, sshKeyPath: String(v.sshKeyPath) || undefined, sshPublicKeyPath: String(v.sshPublicKeyPath) || undefined, signCommitsByDefault: Boolean(v.signCommitsByDefault), signTagsByDefault: Boolean(v.signTagsByDefault), useLocalSshAgent: Boolean(v.useLocalSshAgent), syncGitConfig: Boolean(v.syncGitConfig) };
          await window.atlas.settings.updateProfile(profile);
        } else {
          await window.atlas.settings.createProfile({ name: String(v.name), authorName: String(v.authorName), authorEmail: String(v.authorEmail), avatarColor: String(v.avatarColor) });
        }
        await refreshProfiles();
      },
    }).catch(() => null);
    void saved;
  };

  const switchTo = async (p: Profile): Promise<void> => {
    if (p.id === s.activeProfileId) return;
    setBusy(p.id);
    try { await window.atlas.settings.switchProfile(p.id); s.toast('info', 'Switching profile…', p.name); setTimeout(() => window.location.reload(), 250); }
    catch (err) { s.toast('error', 'Switch failed', errMsg(err)); setBusy(''); }
  };
  const remove = async (p: Profile): Promise<void> => {
    if (s.profiles.length <= 1) { s.toast('warning', 'At least one profile is required'); return; }
    const ok = await s.confirmDialog({ title: `Delete profile “${p.name}”?`, danger: true, confirmLabel: 'Delete profile', message: 'The profile, its preferences, AI providers and integrations are removed. Repositories on disk are not touched. Credentials stored for this profile are deleted from the encrypted vault.', onConfirm: async () => { const ok = await window.atlas.settings.deleteProfile(p.id); if (!ok) throw new Error('Could not delete profile'); await refreshProfiles(); } }); void ok;
  };
  void refreshProfiles;
  return (
    <>
      <h2>Profiles</h2>
      <p className="pref-sub">Use separate profiles for work, personal projects or different Git identities. Each profile has its own preferences, Git author identity, integrations, AI provider keys, SSH settings and repository tabs. Multiple profiles are fully unlocked — no plan upgrade required.</p>
      <Group title="My Profiles">
        <div className="profile-list">
          {s.profiles.map((p) => {
            const active = p.id === s.activeProfileId;
            return (
              <div key={p.id} className={`profile-card ${active ? 'active' : ''}`}>
                <span className="avatar lg" style={{ background: p.avatarColor }}>{p.initials}</span>
                <div className="pc-main">
                  <div className="pc-name">{p.name} {active && <span className="badge green">active</span>}</div>
                  <div className="pc-sub">{p.authorName || 'No author name'} {p.authorEmail ? `<${p.authorEmail}>` : '· no email'} · {p.signCommitsByDefault ? 'signs commits' : 'no default signing'}{p.sshKeyPath ? ` · SSH ${p.sshKeyPath.split(/[\\/]/).pop()}` : ''}</div>
                </div>
                {!active && <button className="btn primary sm" disabled={busy === p.id} onClick={() => void switchTo(p)}>{busy === p.id ? <Spinner size={12} /> : <Check size={13} />} Switch</button>}
                <button className="mini-btn" onClick={() => void profileForm(p)}><Pencil size={12} /> Edit</button>
                <button className="mini-btn danger" disabled={s.profiles.length <= 1} onClick={() => void remove(p)}><Trash2 size={12} /> Delete</button>
              </div>
            );
          })}
        </div>
        <div className="row u-mt-12"><button className="btn primary sm" onClick={() => void profileForm()}><Plus size={13} /> Create profile</button><span className="field-hint">Switching profiles reloads the window and restores that profile’s saved layout and open repository tabs.</span></div>
      </Group>
      <Group title="Profile Git identity">
        <div className="notice"><Info size={14} /><span>Edit a profile to set its author name, email, signing defaults and SSH key. Enable “Keep my global .gitconfig synchronized” on a profile to apply its identity to <code>~/.gitconfig</code> when saved. Repositories can also override things locally through their own Git config.</span></div>
      </Group>
    </>
  );
}

// ======================= SSH =======================
function SshSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const [publicKey, setPublicKey] = useState('');
  const browseKey = async (field: 'sshKeyPath' | 'sshPublicKeyPath'): Promise<void> => { const p = await window.atlas.app.selectFile({ title: field === 'sshKeyPath' ? 'Select SSH private key' : 'Select SSH public key', defaultPath: prefs[field] || undefined }); if (p) await save({ [field]: p } as Partial<AppPreferences>); };
  const generate = async (): Promise<void> => {
    const v = await s.openForm({
      title: 'Generate SSH Key', submitLabel: 'Generate key', size: 'sm',
      description: 'Generates a new Ed25519 key pair with ssh-keygen. The private key stays on this machine; the public key can be added to GitHub, GitLab, Bitbucket or Azure DevOps.',
      fields: [
        { name: 'path', label: 'Key file path', value: '~/.ssh/id_atlasgit_ed25519', required: true, hint: 'The .pub file is written next to it. An existing key is never overwritten unless you confirm the overwrite option.' },
        { name: 'comment', label: 'Comment (optional)', value: `${s.profiles.find((p) => p.id === s.activeProfileId)?.authorEmail || 'AtlasGit'}@${window.location.hostname || 'local'}` },
        { name: 'passphrase', label: 'Passphrase (optional)', type: 'password', value: '' },
        { name: 'overwrite', label: 'Overwrite existing key files at this path', type: 'checkbox', value: false },
      ],
      onSubmit: async (val) => {
        const res = await window.atlas.app.generateSshKey({ path: String(val.path), comment: String(val.comment), passphrase: String(val.passphrase), overwrite: Boolean(val.overwrite) });
        await save({ sshKeyPath: res.privatePath, sshPublicKeyPath: res.publicPath, useLocalSshAgent: true }, 'SSH key generated');
        setPublicKey(res.publicKey);
      },
    }).catch(() => null);
    void v;
  };
  return (
    <>
      <h2>SSH & Credentials</h2>
      <p className="pref-sub">Configure how Git authenticates to remote repositories. AtlasGit never stores HTTPS passwords; network authentication is delegated to Git Credential Manager or your SSH agent.</p>
      <Group title="SSH">
        <PrefRow label="Use running SSH agent" hint="Lets Git ask a running SSH agent (ssh-agent or the Windows OpenSSH Authentication Agent) for keys."><CheckPref checked={prefs.useLocalSshAgent} onChange={(v) => void save({ useLocalSshAgent: v })} /></PrefRow>
        <PrefRow label="SSH Private Key" setting="SSH Private Key" hint="Private key used for SSH remotes; never uploaded or included in exports.">
          <div className="row"><TextPref value={prefs.sshKeyPath} onCommit={(v) => void save({ sshKeyPath: v.trim() })} placeholder="~/.ssh/id_ed25519" width={360} /><button className="btn sm" onClick={() => void browseKey('sshKeyPath')}>Browse</button></div>
        </PrefRow>
        <PrefRow label="SSH Public Key" setting="SSH Public Key" hint="Public key to add to your hosting provider. Click “View public key” to read it.">
          <div className="row"><TextPref value={prefs.sshPublicKeyPath} onCommit={(v) => void save({ sshPublicKeyPath: v.trim() })} placeholder="~/.ssh/id_ed25519.pub" width={360} /><button className="btn sm" onClick={() => void browseKey('sshPublicKeyPath')}>Browse</button><button className="btn sm" onClick={async () => { if (!prefs.sshPublicKeyPath) { s.toast('info', 'No public key path set'); return; } try { let path = prefs.sshPublicKeyPath; if (!path.endsWith('.pub')) path = `${path}.pub`; const text = await window.atlas.app.readPublicKey(path); setPublicKey(text); } catch (err) { s.toast('error', 'Could not read public key', errMsg(err)); } }}>View public key</button></div>
        </PrefRow>
        <PrefRow label="Create Ed25519 SSH key" setting="Create Ed25519 SSH key" hint="Runs ssh-keygen to generate an Ed25519 key pair and selects the private key for this profile.">
          <button className="btn primary sm" onClick={() => void generate()}><KeyRound size={13} /> Generate new key…</button>
        </PrefRow>
        {publicKey && <div className="notice success u-mt-6"><Check size={15} /><div className="grow"><b>New public key</b><div className="mono u-fs-11 u-mt-4 u-wb-break-all u-select-text">{publicKey}</div></div><button className="mini-btn" onClick={async () => { await window.atlas.app.clipboardWrite(publicKey); s.toast('success', 'Public key copied'); }}><Copy size={12} /> Copy</button></div>}
      </Group>
      <Group title="HTTPS authentication">
        <PrefRow label="Use Git Credential Manager for HTTPS" setting="Use Git Credential Manager for HTTPS" hint="Hand HTTPS authentication to Git Credential Manager when Git is configured with credential.helper=manager. OAuth browser sign-in and access tokens go through GCM; AtlasGit never saves remote passwords.">
          <CheckPref checked={prefs.useCredentialManager} onChange={(v) => void save({ useCredentialManager: v })} />
        </PrefRow>
        <div className="notice"><Shield size={14} /><span><b>Credential safety.</b> Git commands run with <code>GIT_TERMINAL_PROMPT=0</code> so a missing credential fails with a clear error instead of hanging. Integration and AI tokens you enter in AtlasGit are encrypted with Windows DPAPI in the Rust backend and are scoped to the current profile.</span></div>
      </Group>
    </>
  );
}

// ======================= Integrations =======================
const PROVIDER_DESCRIPTIONS: Partial<Record<ProviderKind, string>> = {
  github: 'Repositories, pull requests, reviews, comments and issues on github.com.',
  'github-enterprise': 'GitHub Enterprise Server / Enterprise Cloud with a custom API base URL.',
  gitlab: 'GitLab.com projects, merge requests, approvals, comments and issues.',
  'gitlab-self-managed': 'Self-managed GitLab instance with a custom API base URL.',
  bitbucket: 'Bitbucket Cloud repositories, pull requests and comments. Issue tracking requires Jira.',
  'bitbucket-datacenter': 'Bitbucket Data Center repositories, pull requests, approvals and comments. Issue tracking requires Jira.',
  'azure-devops': 'Azure DevOps Services: repositories, pull requests (list, detail, commits, files, reviewers, comments, votes and merge) and work items. Enter your organization URL, e.g. https://dev.azure.com/your-org.',
  'azure-devops-server': 'Azure DevOps Server / TFS: repositories, pull requests and work items. Enter your collection URL, e.g. https://server/tfs/DefaultCollection.',
  jira: 'Jira Cloud issues, JQL search, transitions and issue creation.',
  'jira-datacenter': 'Jira Data Center / Server issues, search, transitions and creation.',
  trello: 'Trello boards, lists and cards as issues. Cards can be created and moved between lists.',
};

// Public-client OAuth flows only (no client secret in the binary): GitHub Device Flow and
// GitLab authorization code + PKCE. Confidential providers (Bitbucket Cloud, Jira Cloud) use tokens.
const BROWSER_SIGN_IN_KINDS = new Set<ProviderKind>([
  'github', 'github-enterprise', 'gitlab', 'gitlab-self-managed',
]);

function IntegrationsSection() {
  const s = useApp();
  const [testBusy, setTestBusy] = useState('');
  const [authBusy, setAuthBusy] = useState('');
  const [authError, setAuthError] = useState('');
  const [authFlow, setAuthFlow] = useState<{
    flowId: string; kind: ProviderKind; mode: 'device' | 'redirect'; userCode: string;
    verificationUri: string; authorizeUrl?: string; expiresAt: number; label: string;
  } | null>(null);
  const pollTimer = useRef<number | null>(null);
  const alive = useRef(true);
  useEffect(() => () => {
    alive.current = false;
    if (pollTimer.current !== null) { window.clearTimeout(pollTimer.current); pollTimer.current = null; }
  }, []);
  const accountsFor = (kind: ProviderKind): ProviderConfig[] => s.providers.filter((p) => p.kind === kind);
  const refresh = async (): Promise<void> => { await s.refreshProviders(); };
  const stopPolling = (): void => {
    if (pollTimer.current !== null) { window.clearTimeout(pollTimer.current); pollTimer.current = null; }
  };

  const pollBrowserLogin = (flowId: string, delayMs: number): void => {
    stopPolling();
    pollTimer.current = window.setTimeout(async () => {
      if (!alive.current) return;
      try {
        const res = await window.atlas.providers.invoke('pollDeviceLogin', { flowId });
        if (!alive.current) return;
        if (res.status === 'pending') { pollBrowserLogin(flowId, Math.max(1, res.interval ?? 1) * 1000 + 350); return; }
        if (res.status === 'expired') {
          setAuthFlow(null); setAuthBusy('');
          setAuthError(res.message ?? 'The sign-in code expired. Start sign-in again to get a new code.');
          return;
        }
        setAuthFlow(null); setAuthBusy('');
        await refresh();
        if (res.ok === false) {
          setAuthError(res.message ?? 'Signed in, but the connection check failed. Try Test Connection.');
          s.toast('warning', 'Signed in, but verification failed', res.message ?? 'Run Test Connection.');
        } else {
          const label = res.config?.label ?? 'account';
          s.toast('success', `Signed in to ${label}`, `Connected${res.user ? ` as ${res.user}` : ''}. ${res.tokenRefreshable ? 'The token renews automatically in the background.' : 'This token does not require renewal.'}`);
        }
      } catch (err) {
        if (!alive.current) return;
        setAuthFlow(null); setAuthBusy(''); setAuthError(errMsg(err));
        await refresh();
      }
    }, delayMs);
  };

  const cancelBrowserLogin = async (): Promise<void> => {
    stopPolling();
    const flow = authFlow;
    setAuthFlow(null); setAuthBusy('');
    if (flow) { try { await window.atlas.providers.invoke('cancelDeviceLogin', { flowId: flow.flowId }); } catch { /* ignore */ } }
  };

  const launchBrowserLogin = async (kind: ProviderKind, params: { id?: string; label?: string; baseUrl?: string; loginBaseUrl?: string; clientId?: string }): Promise<void> => {
    setAuthError('');
    setAuthBusy(params.id || kind);
    try {
      const started = await window.atlas.providers.invoke('startDeviceLogin', {
        id: params.id, kind, label: params.label, baseUrl: params.baseUrl,
        ...(params.loginBaseUrl ? { loginBaseUrl: params.loginBaseUrl } : {}),
        ...(params.clientId ? { clientId: params.clientId } : {}),
      });
      if (!alive.current) return;
      const meta = PROVIDER_META[kind];
      const label = params.label || meta?.label || kind;
      setAuthFlow({
        flowId: started.flowId, kind, mode: started.mode ?? 'device', userCode: started.userCode,
        verificationUri: started.verificationUri, authorizeUrl: started.authorizeUrl, expiresAt: started.expiresAt, label,
      });
      const openUrl = started.authorizeUrl || started.verificationUri;
      if (openUrl) { try { await window.atlas.app.openExternalUrl(openUrl); } catch { /* link remains visible */ } }
      pollBrowserLogin(started.flowId, Math.max(1, started.interval ?? 1) * 1000 + 350);
    } catch (err) {
      if (!alive.current) return;
      setAuthBusy(''); setAuthError(errMsg(err));
    }
  };

  const signIn = async (kind: ProviderKind, existing?: ProviderConfig): Promise<void> => {
    const meta = PROVIDER_META[kind];
    if (!meta) return;
    if (existing) {
      await launchBrowserLogin(kind, { id: existing.id, label: existing.label, baseUrl: existing.baseUrl });
      return;
    }
    const needsInstanceUrl = kind === 'github-enterprise' || kind === 'gitlab-self-managed';
    if (!needsInstanceUrl) {
      await launchBrowserLogin(kind, { label: meta.label });
      return;
    }
    let submitted: Record<string, string | number | boolean> | null = null;
    try {
      submitted = await s.openForm({
        title: `Sign in with ${meta.label}`, submitLabel: 'Continue to browser sign-in', size: 'md',
        description: 'Enter your server URL. AtlasGit opens the browser for single sign-on and stores the resulting token encrypted with Windows DPAPI. No client secret is ever needed or stored.',
        fields: [
          { name: 'baseUrl', label: 'Server URL', value: meta.baseUrl, required: true, placeholder: meta.baseUrl, hint: 'REST API root of your instance, e.g. https://github.example.com/api/v3 or https://gitlab.example.com/api/v4.' },
          { name: 'clientId', label: 'OAuth App Client ID (public)', value: '', placeholder: 'Public app identifier from your server', hint: kind === 'github-enterprise' ? 'Public Client ID of an OAuth App registered on your GitHub Enterprise server with Device Flow enabled. Not a secret.' : 'Public Application ID of a non-confidential OAuth application registered on your GitLab server (redirect URI http://127.0.0.1:53682/callback). Not a secret.' },
        ],
        onSubmit: async () => {},
      });
    } catch { submitted = null; }
    if (!submitted) return;
    await launchBrowserLogin(kind, {
      baseUrl: String(submitted.baseUrl ?? '').trim(),
      clientId: String(submitted.clientId ?? '').trim() || undefined,
    });
  };

  const connectWithToken = async (kind: ProviderKind, existing?: ProviderConfig): Promise<void> => {
    const meta = PROVIDER_META[kind];
    if (!meta) return;
    const accounts = accountsFor(kind);
    const fields: DialogField[] = [
      { name: 'label', label: 'Account label', value: existing?.label ?? meta.label, required: true, hint: 'Shown in Preferences and in the per-repository Git account selector.' },
      { name: 'baseUrl', label: 'API base URL', value: existing?.baseUrl ?? (meta.needsBaseUrl ? '' : meta.baseUrl), required: Boolean(meta.needsBaseUrl), placeholder: meta.baseUrl, hint: meta.needsBaseUrl ? (kind.startsWith('azure') ? 'Enter your organization/collection URL, e.g. https://dev.azure.com/your-org ? not the example placeholder.' : 'Enter your instance URL (not the example placeholder).') : 'API endpoint. HTTPS is strongly recommended.' },
      ...(kind === 'bitbucket' || kind === 'bitbucket-datacenter' || kind === 'jira-datacenter' ? [{ name: 'username', label: kind === 'bitbucket' ? 'Atlassian account username / email (for app passwords)' : 'Username (optional for PAT Bearer auth)', value: existing?.username ?? '', placeholder: 'Optional', hint: '' }] : []),
      ...(kind === 'jira' ? [{ name: 'email', label: 'Atlassian account email', value: existing?.email ?? '', required: true, placeholder: 'you@company.com', hint: 'Used with the API token for Basic authentication.' }] : []),
      ...(kind === 'trello' ? [{ name: 'username', label: 'Trello API key', value: existing?.username ?? '', required: true, placeholder: 'API key from trello.com/app-key', hint: '' }] : []),
      ...(kind === 'azure-devops' || kind === 'azure-devops-server' || kind === 'bitbucket' || kind === 'bitbucket-datacenter' ? [{ name: 'username', label: 'Username (optional)', value: existing?.username ?? '', placeholder: 'PATs usually work with any username', hint: '' }] : []),
      { name: 'authorName', label: 'Git author name (optional)', value: existing?.authorName ?? '', placeholder: 'Name used for commits in repositories bound to this account', hint: 'Overrides your local git user.name when this account is selected for a repository.' },
      { name: 'authorEmail', label: 'Git author email (optional)', value: existing?.authorEmail ?? '', placeholder: 'you@example.com', hint: 'Overrides your local git user.email when this account is selected for a repository.' },
      { name: 'token', label: meta.tokenLabel, type: 'password', value: '', required: !existing?.hasToken, placeholder: existing?.hasToken ? `Stored (${existing.tokenHint ?? '????'}) ? leave blank to keep` : meta.tokenHint, hint: existing?.hasToken ? 'A token is already stored in the encrypted vault. Leave empty to keep it, or paste a new value to replace it. Pasting a manual token stops automatic OAuth renewal.' : 'Stored encrypted with Windows DPAPI in this profile.' },
      { name: 'isDefault', label: `Use as default ${meta.label} account for unbound repositories`, type: 'checkbox', value: existing?.isDefault ?? accounts.length === 0 },
    ];
    await s.openForm({
      title: existing ? `Edit ${existing.label}` : `Add ${meta.label} account with token`, submitLabel: 'Save & Test Connection', size: 'md',
      description: `${PROVIDER_DESCRIPTIONS[kind] ?? meta.label} Credentials stay on this machine in the encrypted vault; requests go directly to the provider.`,
      fields,
      onSubmit: async (v) => {
        const saved = await window.atlas.providers.invoke('saveConfig', {
          id: existing?.id, kind, label: String(v.label), baseUrl: String(v.baseUrl ?? ''),
          username: v.username !== undefined ? String(v.username) : existing?.username,
          email: v.email !== undefined ? String(v.email) : existing?.email,
          authorName: String(v.authorName ?? '').trim() || undefined,
          authorEmail: String(v.authorEmail ?? '').trim() || undefined,
          isDefault: Boolean(v.isDefault),
          token: String(v.token ?? '') || undefined,
        });
        const test = await window.atlas.providers.invoke('testConnection', { id: saved.id });
        await refresh();
        if (!test.ok) throw new Error(`Saved, but connection failed: ${test.message}`);
      },
    }).catch(() => null);
    await refresh();
  };

  const test = async (p: ProviderConfig): Promise<void> => {
    setTestBusy(p.id);
    try { const res = await window.atlas.providers.invoke('testConnection', { id: p.id }); await refresh(); s.toast(res.ok ? 'success' : 'error', res.ok ? `${p.label} connected` : `${p.label} connection failed`, res.message); }
    catch (err) { s.toast('error', 'Test failed', errMsg(err)); } finally { setTestBusy(''); }
  };
  const makeDefault = async (p: ProviderConfig): Promise<void> => {
    try { await window.atlas.providers.invoke('setDefault', { id: p.id }); await refresh(); s.toast('success', 'Default account updated', `${p.label} is now the default ${PROVIDER_META[p.kind]?.label ?? p.kind} account.`); }
    catch (err) { s.toast('error', 'Could not set default account', errMsg(err)); }
  };
  const disconnect = async (p: ProviderConfig): Promise<void> => {
    const ok = await s.confirmDialog({ title: `Disconnect ${p.label}?`, danger: true, confirmLabel: 'Disconnect', message: 'Removes this account configuration and deletes its token from the encrypted vault for this profile. Repositories bound to this account will fall back to auto-detection. Remote data is not changed.', onConfirm: async () => { await window.atlas.providers.invoke('removeConfig', { id: p.id }); await refresh(); } }); void ok;
  };

  const groups: { title: string; keys: ProviderKind[] }[] = [
    { title: 'Hosting providers', keys: ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'bitbucket', 'bitbucket-datacenter', 'azure-devops', 'azure-devops-server'] },
    { title: 'Issue trackers', keys: ['jira', 'jira-datacenter', 'trello'] },
  ];

  return (
    <>
      <h2>Integrations</h2>
      <p className="pref-sub">Connect one or more accounts per provider. Every account keeps its own encrypted token and optional Git author identity, and each repository can be bound to a specific account for commits, push/pull and API calls. GitHub, GitHub Enterprise, GitLab and GitLab Self-Managed use one-click browser single sign-on (public OAuth clients, no embedded secrets); all providers also support personal access tokens.</p>

      {authFlow && (
        <div className="card u-mb-12 u-bc-accent">
          <div className="row u-gap-12 u-ai-flex-start">
            <div className="ic-logo">{authFlow.label.slice(0, 2).toUpperCase()}</div>
            <div className="grow">
              {authFlow.mode === 'device' ? (
                <>
                  <div className="u-fw-650 u-fs-13">Finish signing in to {authFlow.label}</div>
                  <div className="field-hint u-mt-4">Open <b>{authFlow.verificationUri}</b> in your browser and enter this one-time code:</div>
                  <div className="row u-mt-8 u-gap-8">
                    <code className="u-fs-22 u-ls-3 u-fw-700 u-p-6-12 u-radius-8 u-bg-bg-input u-border-1-solid-border-strong u-select-all">{authFlow.userCode}</code>
                    <button className="mini-btn" onClick={async () => { await window.atlas.app.clipboardWrite(authFlow.userCode); s.toast('success', 'Code copied', authFlow.userCode); }}><Copy size={12} /> Copy code</button>
                    <button className="mini-btn" onClick={() => void window.atlas.app.openExternalUrl(authFlow.verificationUri)}><ExternalLink size={12} /> Open browser</button>
                  </div>
                </>
              ) : (
                <>
                  <div className="u-fw-650 u-fs-13">Complete sign-in to {authFlow.label} in your browser</div>
                  <div className="field-hint u-mt-4">Authorize AtlasGit in the browser tab that just opened. This panel finishes automatically as soon as the provider redirects back to AtlasGit.</div>
                  <div className="row u-mt-8 u-gap-8">
                    <button className="mini-btn" onClick={() => void window.atlas.app.openExternalUrl(authFlow.authorizeUrl || authFlow.verificationUri)}><ExternalLink size={12} /> Open browser again</button>
                  </div>
                </>
              )}
              <div className="row u-mt-8 u-gap-8">
                <Spinner size={12} />
                <span className="field-hint u-m-0">Waiting for authorization? expires {relativeTime(authFlow.expiresAt)}.</span>
                <button className="mini-btn" onClick={() => void cancelBrowserLogin()}>Cancel</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {authError && (
        <div className="notice u-mb-12 u-bc-danger">
          <AlertTriangle size={14} color="var(--danger)" />
          <span className="grow">{authError}</span>
          <button className="mini-btn" onClick={() => setAuthError('')}>Dismiss</button>
        </div>
      )}

      {groups.map((g) => (
        <Group key={g.title} title={g.title}>
          {g.keys.map((kind) => {
            const meta = PROVIDER_META[kind];
            if (!meta) return null;
            const accounts = accountsFor(kind);
            const oauthSupported = BROWSER_SIGN_IN_KINDS.has(kind);
            return (
              <div key={kind} className="u-pt-8 u-mb-14">
                <div className="row u-gap-8 u-mb-6 u-ai-center">
                  <div className="ic-logo u-w-28 u-h-28 u-fs-10">{meta.label.slice(0, 2).toUpperCase()}</div>
                  <div className="grow">
                    <div className="u-fw-650 u-fs-12-5">{meta.label}{accounts.length > 0 ? ` ? ${accounts.length} account${accounts.length === 1 ? '' : 's'}` : ''}</div>
                    <div className="field-hint u-m-0">{PROVIDER_DESCRIPTIONS[kind]}</div>
                  </div>
                  {oauthSupported && (
                    <button className="btn primary sm" disabled={Boolean(authFlow) || authBusy === kind} onClick={() => void signIn(kind)}>
                      {authBusy === kind && !authFlow ? <Spinner size={12} /> : <UserRound size={12} />} {accounts.length > 0 ? `Add ${meta.label} account` : `Sign in with ${meta.label}`}
                    </button>
                  )}
                  <button className={`btn sm ${oauthSupported ? '' : 'primary'}`} onClick={() => void connectWithToken(kind)}>
                    <KeyRound size={12} /> {accounts.length > 0 ? 'Add with token' : oauthSupported ? 'Use token instead' : 'Connect'}
                  </button>
                </div>
                {accounts.length === 0 ? (
                  <div className="field-hint u-pl-36">Not connected. {oauthSupported ? 'Click Sign in for one-click browser single sign-on, or use a token.' : 'Connect with an API token.'}</div>
                ) : (
                  <div className="integration-grid">
                    {accounts.map((cfg) => {
                      const connected = Boolean(cfg.connected);
                      const busyKey = cfg.id;
                      return (
                        <div key={cfg.id} className={`integration-card ${connected ? 'connected' : ''}`} style={cfg.isDefault ? { borderColor: 'var(--accent)' } : undefined}>
                          <div className="ic-head">
                            <div className="ic-logo">{meta.label.slice(0, 2).toUpperCase()}</div>
                            <div className="grow">
                              <div className="ic-name">{cfg.label} {cfg.isDefault && <span className="badge blue" title="Default account for this provider">Default</span>}</div>
                              <div className="ic-meta">{cfg.baseUrl || meta.baseUrl}{cfg.username ? ` ? @${cfg.username}` : ''}</div>
                            </div>
                            {connected ? <span className="badge green"><Check size={11} /> Connected</span> : cfg.hasToken ? <span className="badge amber">Configured</span> : <span className="badge">Not connected</span>}
                          </div>
                          {cfg.lastError && <div className="field-hint danger-text"><AlertTriangle size={11} /> {cfg.lastError}</div>}
                          {cfg.authMode === 'oauth' && cfg.hasToken && (
                            <div className="field-hint success-text" title={cfg.tokenExpiresAt ? `Access token expires ${new Date(cfg.tokenExpiresAt).toLocaleString()}` : 'OAuth token'}>
                              <ShieldCheck size={11} /> Browser sign-in{cfg.tokenRefreshable ? ' ? token renews automatically' : ' ? session does not expire'}{cfg.tokenRefreshable && cfg.tokenExpiresAt ? ` ? next renewal ${relativeTime(cfg.tokenExpiresAt)}` : ''}{cfg.lastRefreshedAt ? ` ? last renewed ${relativeTime(cfg.lastRefreshedAt)}` : ''}
                            </div>
                          )}
                          {(cfg.authorName || cfg.authorEmail) && (
                            <div className="field-hint"><UserRound size={11} /> Commits as {cfg.authorName || cfg.username || 'account'}{cfg.authorEmail ? ` <${cfg.authorEmail}>` : ''}</div>
                          )}
                          {connected && cfg.lastCheckedAt && <div className="field-hint">Last verified {relativeTime(cfg.lastCheckedAt)} ? token {cfg.tokenHint ?? 'stored'}</div>}
                          <div className="ic-actions">
                            {oauthSupported && (
                              <button className="btn primary sm" disabled={Boolean(authFlow) || authBusy === busyKey} onClick={() => void signIn(kind, cfg)}>
                                {authBusy === busyKey && !authFlow ? <Spinner size={12} /> : <KeyRound size={12} />} {cfg.authMode === 'oauth' ? 'Reconnect' : 'Sign in'}
                              </button>
                            )}
                            <button className="mini-btn" onClick={() => void connectWithToken(kind, cfg)}><KeyRound size={12} /> Edit token / identity</button>
                            {!cfg.isDefault && <button className="mini-btn" onClick={() => void makeDefault(cfg)}><Check size={12} /> Make default</button>}
                            <button className="mini-btn" disabled={testBusy === cfg.id || !cfg.hasToken} onClick={() => void test(cfg)}>{testBusy === cfg.id ? <Spinner size={12} /> : <RefreshCw size={12} />} Test</button>
                            <button className="mini-btn" disabled={!cfg.hasToken} onClick={() => s.openCustomModal('provider-repos', { providerId: cfg.id })}><FolderGit2 size={12} /> Browse repos</button>
                            <button className="mini-btn danger" onClick={() => void disconnect(cfg)}><Trash2 size={12} /> Disconnect</button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </Group>
      ))}
      <ProviderActivityPanel />
      <div className="notice u-mt-12"><Info size={14} /><span><b>Authentication & accounts.</b> Browser single sign-on uses OAuth 2.0 public clients: GitHub Device Flow and GitLab authorization code + PKCE (loopback callback). AtlasGit ships only public OAuth App Client IDs (safe, non-secret identifiers) and embeds no client secrets; tokens are obtained in the browser and encrypted with Windows DPAPI. Tokens renew automatically when refresh tokens are issued, and each account is routed independently per repository (bound account first, then repository owner match, then default account). Self-hosted servers need their own public OAuth App Client ID; Bitbucket Cloud, Jira Cloud and other providers without a public desktop flow use tokens or app passwords.</span></div>
    </>
  );
}

// ======================= AI =======================
function AiSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const ai = prefs.ai;
  const [usage, setUsage] = useState<{ entries: import('../../shared/types').AiUsageEntry[]; today: { requests: number; tokens: number }; policy?: AiPolicy | null } | null>(null);
  const [testBusy, setTestBusy] = useState('');
  const [usageLoading, setUsageLoading] = useState(false);
  const [presets, setPresets] = useState<AiProviderPreset[]>([]);
  const [providerEditor, setProviderEditor] = useState<{ existing?: AiProviderConfig; presetId?: string } | null>(null);
  const providers = s.aiProviders;
  const refreshPresets = useCallback(async (): Promise<void> => {
    try { setPresets(await window.atlas.ai.invoke('listPresets', undefined)); } catch { /* provider dialog will show errors */ }
  }, []);
  useEffect(() => { void refreshPresets(); }, [refreshPresets]);

  const loadUsage = useCallback(async (): Promise<void> => {
    setUsageLoading(true);
    try { setUsage(await window.atlas.ai.invoke('usage', { limit: 40 })); } catch (err) { s.toast('error', 'Could not load AI usage', errMsg(err)); } finally { setUsageLoading(false); }
  }, [s]);
  useEffect(() => { void loadUsage(); }, [loadUsage]);

  const setAi = (patch: Partial<AppPreferences['ai']>): void => { void save({ ai: { ...ai, ...patch } }); };

  const openProviderForm = (existing?: AiProviderConfig, presetId?: string): void => setProviderEditor(existing ? { existing } : { presetId });
  useEffect(() => {
    if (s.aiSetupRequested) {
      setProviderEditor({ presetId: 'openai' });
      s.clearAiSetupRequest();
    }
  }, [s.aiSetupRequested]);
  const activateProviderIfNone = async (id: string): Promise<void> => {
    const cur = useApp.getState().prefs.ai;
    if (!cur.activeProviderId) await save({ ai: { ...cur, activeProviderId: id, enabled: true } });
  };

  const testProvider = async (p: AiProviderConfig): Promise<void> => {
    setTestBusy(p.id);
    try { const res = await window.atlas.ai.invoke('testProvider', { id: p.id }); await s.refreshAiProviders(); s.toast(res.ok ? 'success' : 'error', res.ok ? `${p.label} is working` : `${p.label} test failed`, res.message); }
    catch (err) { s.toast('error', 'Test failed', errMsg(err)); } finally { setTestBusy(''); }
  };

  const addPreset = (text: string): void => {
    const cur = ai.globalInstructions.trim();
    if (cur.toLowerCase().includes(text.toLowerCase())) return;
    setAi({ globalInstructions: cur ? `${cur}\n${text}` : text });
  };

  return (
    <>
      <h2>Atlas AI</h2>
      <p className="pref-sub">Account-free, bring-your-own-key AI with 30+ built-in presets (cloud labs, aggregators, coding platforms, enterprise gateways and local models) plus user-defined presets for any future OpenAI-, Anthropic- or Azure-compatible endpoint. No AtlasGit account or subscription is required — just add a provider and paste its API key (or use a local model). The Atlas AI panel guides you across the whole Git lifecycle: project briefs, standups, repository chat, and plain-English Git plans that run only after approval. Route feature groups (including Atlas AI) to different providers. AI only proposes text or a reviewable plan; it never commits, merges, writes files or resolves conflicts without your explicit approval.</p>
      {providers.length === 0 && (
        <div className="notice info u-mb-12">
          <Sparkles size={15} />
          <span className="grow"><b>No AI provider is configured yet.</b> Click <b>Add AI provider</b> (or a quick-add button below), choose OpenAI, Anthropic, OpenCode Go/Console, Google Gemini, DeepSeek, local Ollama or any compatible endpoint, then paste your API key. Keys are stored encrypted with Windows DPAPI.</span>
          <button className="btn primary sm" onClick={() => openProviderForm(undefined, 'openai')}><Plus size={13} /> Add AI provider</button>
        </div>
      )}
      <Group title="Enable AI">
        <PrefRow label="Enable Atlas AI" setting="Enable Atlas AI" hint="Master switch. When off, every AI action explains how to configure a provider instead of sending any request."><CheckPref checked={ai.enabled} onChange={(v) => setAi({ enabled: v })} /></PrefRow>
        <PrefRow label="Active provider" hint="Provider used for AI actions in this profile.">
          <SelectPref value={ai.activeProviderId} onChange={(v) => setAi({ activeProviderId: v })} options={[{ label: providers.length ? 'Select a provider…' : 'No providers configured yet', value: '' }, ...providers.map((p) => ({ label: `${p.label} — ${p.model}${p.configured ? '' : ' (needs configuration)'}`, value: p.id }))]} />
        </PrefRow>
      </Group>
      <Group title="Per-feature provider routing">
        <div className="notice u-mb-8"><Sparkles size={14} /><span>Route different AI feature groups to different configured providers or models. For example: use a fast coding model for commit messages, a reasoning model for explanations, a local Ollama model for private conflicts, and any future custom provider for the rest. Leave a row on “Use active provider” for the default.</span></div>
          <PrefRow label="Commit messages & planning" hint="Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['commit'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['commit']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
          <PrefRow label="Summaries & code review" hint="Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['explain'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['explain']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
          <PrefRow label="Conflict resolution" hint="Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['conflict'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['conflict']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
          <PrefRow label="Pull request text" hint="Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['pr'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['pr']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
          <PrefRow label="Stash messages" hint="Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['stash'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['stash']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
          <PrefRow label="Custom prompts" hint="Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['custom'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['custom']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
          <PrefRow label="Atlas AI (brief, standup, chat, Do it)" hint="Used by the Atlas AI panel. Keep on the active provider to follow the default above.">
            <select className="select u-max-w-440" value={ai.featureProviders?.['copilot'] ?? ''} onChange={(e) => setAi({ featureProviders: { ...(ai.featureProviders ?? {}), ['copilot']: e.target.value } })}>
              <option value="">Use active provider ({providers.find((p) => p.id === ai.activeProviderId)?.label ?? (ai.activeProviderId ? ai.activeProviderId : 'not set')})</option>
              {providers.map((p) => <option key={p.id} value={p.id}>{p.label} — {p.model}{p.configured ? '' : ' (needs configuration)'}</option>)}
            </select>
          </PrefRow>
      </Group>
      <Group title="AI Providers">
        <div className="row u-gap-6 u-wrap-wrap u-mb-8">
          <span className="field-hint u-mr-2 u-as-center">Quick add provider &amp; enter API key:</span>
          {([['openai', 'OpenAI'], ['opencode-go', 'OpenCode Go'], ['opencode-console', 'OpenCode Console'], ['anthropic', 'Anthropic Claude'], ['google-gemini', 'Google Gemini'], ['deepseek', 'DeepSeek'], ['ollama', 'Ollama (local)']] as [string, string][]).map(([id, name]) => (
            <button key={id} className="mini-btn" onClick={() => openProviderForm(undefined, id)}><Plus size={11} /> {name}</button>
          ))}
        </div>
        <div className="integration-grid u-pt-4">
          {providers.map((p) => {
            const active = p.id === ai.activeProviderId;
            return (
              <div key={p.id} className={`integration-card ${p.configured ? 'connected' : ''}`}>
                <div className="ic-head"><div className="ic-logo"><Sparkles size={15} /></div><div className="grow"><div className="ic-name">{p.label} {active && <span className="badge blue">active</span>}</div><div className="ic-meta">{p.kind} · {p.model}</div></div>{p.configured ? <span className="badge green">Ready</span> : <span className="badge amber">Incomplete</span>}</div>
                <div className="ic-desc u-wb-break-all">{p.baseUrl}<br />API key: {p.hasKey ? `stored (${p.keyHint ?? '••••'})` : p.kind === 'ollama' ? 'not required' : 'not set'}</div>
                <div className="ic-actions">
                  {!active && <button className="btn primary sm" onClick={() => setAi({ activeProviderId: p.id, enabled: true })}><Check size={12} /> Use</button>}
                  <button className="mini-btn" disabled={testBusy === p.id} onClick={() => void testProvider(p)}>{testBusy === p.id ? <Spinner size={12} /> : <RefreshCw size={12} />} Test</button>
                  <button className="mini-btn" onClick={() => openProviderForm(p)}><Pencil size={12} /> Edit</button>
                  <button className="mini-btn danger" onClick={async () => { const ok = await s.confirmDialog({ title: `Delete AI provider “${p.label}”?`, danger: true, confirmLabel: 'Delete provider', message: 'The configuration and its encrypted API key are removed from this profile.', onConfirm: async () => { await window.atlas.ai.invoke('removeProvider', { id: p.id }); if (ai.activeProviderId === p.id) setAi({ activeProviderId: '' }); await s.refreshAiProviders(); } }); void ok; }}><Trash2 size={12} /> Delete</button>
                </div>
              </div>
            );
          })}
          <button className="integration-card u-ai-center u-jc-center u-cursor-pointer u-bs-dashed u-min-h-150" onClick={() => openProviderForm()}>
            <Plus size={20} color="var(--accent)" /><b className="u-fs-13">Add AI provider</b><span className="field-hint u-text-center">30+ cloud, coding, local & future-ready presets</span>
          </button>
        </div>
        <div className="notice u-mt-10"><Shield size={14} /><span>Examples: OpenAI-compatible <code>https://api.openai.com/v1</code>, <code>https://openrouter.ai/api/v1</code>, LM Studio <code>http://127.0.0.1:1234/v1</code>; Anthropic-compatible <code>https://api.anthropic.com/v1</code>; Ollama <code>http://127.0.0.1:11434</code> with model names like <code>qwen2.5-coder:7b</code>. The single Test button sends a tiny “Reply with exactly: OK” prompt to verify connectivity.</span></div>
      </Group>
      <Group title="Instructions & Prompts">
        <PrefRow label="Profile-wide AI rules" setting="Profile-wide AI rules" hint="Baseline guidance for every AI action in this profile unless a feature adds its own rules. Click a suggestion to append it.">
          <AreaPref value={ai.globalInstructions} rows={4} onCommit={(v) => setAi({ globalInstructions: v })} placeholder="e.g. Write in English. Keep answers short. Phrase commit subjects as commands." />
          <div className="ai-chip-row u-mt-7">
            {['Write responses in English', 'Keep answers short (up to 5 bullets unless more is requested)', 'Phrase commit subjects as commands', 'Prefer a precise technical register', 'Use a relaxed conversational register', 'Mention file paths when summarizing code'].map((p) => <button key={p} className="ai-chip" onClick={() => addPreset(p)}><Plus size={11} /> {p}</button>)}
          </div>
        </PrefRow>
        <PrefRow label="Commit text guidance" hint="Additional guidance for commit messages and commit grouping."><AreaPref value={ai.commitInstructions} rows={2} onCommit={(v) => setAi({ commitInstructions: v })} placeholder="Use Conventional Commits. Summary ≤ 72 chars. Explain what and why." /></PrefRow>
        <PrefRow label="Diff summary guidance" hint="Additional guidance for commit, branch and uncommitted-change summaries."><AreaPref value={ai.explainInstructions} rows={2} onCommit={(v) => setAi({ explainInstructions: v })} placeholder="Lead with a one-sentence summary, then bullets for behavior changes and risks." /></PrefRow>
        <PrefRow label="Merge suggestion guidance" hint="Additional guidance for merge suggestions. Output is always shown for approval and never applied automatically."><AreaPref value={ai.conflictInstructions} rows={2} onCommit={(v) => setAi({ conflictInstructions: v })} placeholder="Preserve both intents where possible and keep surrounding code unchanged." /></PrefRow>
        <PrefRow label="PR text guidance" hint="Additional guidance for pull request titles and descriptions."><AreaPref value={ai.prInstructions} rows={2} onCommit={(v) => setAi({ prInstructions: v })} placeholder="Group changes into Summary and Test plan sections." /></PrefRow>
      </Group>
      <Group title="Privacy & Limits">
        <PrefRow label="Redact secrets before sending" setting="AI Privacy & Limits" hint="Replaces API-key-like tokens, private key blocks and password assignments with [REDACTED] before any request leaves your machine. Recommended."><CheckPref checked={ai.redactSecrets} onChange={(v) => setAi({ redactSecrets: v })} /></PrefRow>
        <PrefRow label="Confirm before sending to AI" hint="Show a confirmation describing exactly what data will be sent before each AI request. Organization policy can also force this."><CheckPref checked={ai.confirmBeforeSend} onChange={(v) => setAi({ confirmBeforeSend: v })} /></PrefRow>
        <PrefRow label="Daily request limit" hint="Maximum AI requests per day for this profile. 0 = no local limit. Organization policy may impose a lower limit when connected to a team server."><NumPref value={ai.dailyRequestLimit} min={0} onCommit={(v) => setAi({ dailyRequestLimit: v })} /></PrefRow>
        <PrefRow label="Daily token limit" hint="Maximum combined prompt + completion tokens per day. 0 = no local limit. Tokens are counted from provider usage fields or estimated when a provider omits them."><NumPref value={ai.dailyTokenLimit} min={0} onCommit={(v) => setAi({ dailyTokenLimit: v })} /></PrefRow>
        {usage?.policy && (
          <div className="notice info"><Shield size={15} /><span><b>Organization AI policy active:</b> BYOK {usage.policy.byokEnabled ? 'allowed' : 'disabled'} · allowed kinds: {usage.policy.allowedProviders.length ? usage.policy.allowedProviders.join(', ') : 'all'} · redaction {usage.policy.redactSecrets ? 'required' : 'optional'} · confirmation {usage.policy.requireSendConfirmation ? 'required' : 'optional'} · daily request limit {usage.policy.dailyRequestLimit || 'unlimited'} · daily token limit {usage.policy.dailyTokenLimit || 'unlimited'}. The stricter of local and organization limits applies.</span></div>
        )}
      </Group>
      <Group title="Usage">
        <div className="row u-mb-10">
          <div className="stat-card u-flex-1"><div className="sc-value">{usage?.today.requests ?? 0}</div><div className="sc-label">AI requests today</div></div>
          <div className="stat-card u-flex-1"><div className="sc-value">{(usage?.today.tokens ?? 0).toLocaleString()}</div><div className="sc-label">Tokens today (prompt + completion)</div></div>
          <div className="stat-card u-flex-1"><div className="sc-value">{usage ? usage.entries.filter((e) => !e.ok).length : 0}</div><div className="sc-label">Failed requests (recent)</div></div>
          <button className="btn sm" onClick={() => void loadUsage()}><RefreshCw size={13} className={usageLoading ? 'spin' : ''} /> Refresh usage</button>
          <button className="btn danger-outline sm" onClick={async () => { const ok = await s.confirmDialog({ title: 'Clear AI usage history?', danger: true, confirmLabel: 'Clear usage', message: 'Deletes local AI usage records used for tracking and daily limits. Organization analytics already reported to a team server are not changed.', onConfirm: async () => { await window.atlas.ai.invoke('clearUsage', undefined); await loadUsage(); } }); void ok; }}><Trash2 size={13} /> Clear usage</button>
        </div>
        {usageLoading && !usage ? <div className="row"><Spinner size={14} /> Loading usage…</div> : (
          <div className="u-ox-auto u-border-1-solid-border u-radius-8">
            <table className="log-table">
              <thead><tr><th className="u-text-left u-p-6-8">When</th><th className="u-text-left">Feature</th><th className="u-text-left">Provider · Model</th><th className="u-text-right">Tokens</th><th className="u-text-left">Result</th></tr></thead>
              <tbody>
                {(usage?.entries ?? []).length === 0 && <tr><td colSpan={5} className="dim u-text-center u-p-18">No AI requests recorded yet.</td></tr>}
                {(usage?.entries ?? []).map((e) => (
                  <tr key={e.id}><td className="lt-time" title={formatDate(e.ts, prefs.dateTimeFormat)}>{relativeTime(e.ts)}</td><td>{e.feature}</td><td className="mono u-fs-11">{e.providerId} · {e.model}</td><td className="u-text-right">{(e.inputTokens + e.outputTokens).toLocaleString()}</td><td>{e.ok ? <span className="success-text">✓ ok</span> : <span className="danger-text" title={e.error}>✗ {e.error?.slice(0, 48) ?? 'failed'}</span>}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="field-hint u-mt-8">No paid AI credits are provided or required: every request uses your configured provider key or local model. Usage is stored locally in SQLite and reported to the optional team server only when you are connected, for organization analytics and policy limits.</div>
      </Group>
      {providerEditor && (
        <AiProviderDialog
          existing={providerEditor.existing}
          initialPresetId={providerEditor.presetId}
          presets={presets}
          refreshPresets={refreshPresets}
          onClose={() => setProviderEditor(null)}
          onSaved={async () => { await s.refreshAiProviders(); await refreshPresets(); }}
          onActivate={activateProviderIfNone}
        />
      )}
    </>
  );
}

function AiProviderDialog({ existing, initialPresetId, presets, refreshPresets, onClose, onSaved, onActivate }: {
  existing?: AiProviderConfig;
  initialPresetId?: string;
  presets: AiProviderPreset[];
  refreshPresets: () => Promise<void>;
  onClose: () => void;
  onSaved: () => Promise<void>;
  onActivate: (id: string) => Promise<void>;
}) {
  const initialPreset = (() => {
    if (!existing && initialPresetId) {
      const wanted = presets.find((p) => p.id === initialPresetId);
      if (wanted) return wanted;
    }
    if (existing?.presetId) return presets.find((p) => p.id === existing.presetId);
    if (existing) {
      const byUrl = presets.find((p) => p.kind === existing.kind && p.baseUrl.replace(/\/+$/, '') === existing.baseUrl.replace(/\/+$/, ''));
      if (byUrl) return byUrl;
      const fallbackId = existing.kind === 'anthropic' ? 'custom-anthropic' : existing.kind === 'azure-openai' ? 'custom-azure' : existing.kind === 'ollama' ? 'custom-ollama' : 'custom-openai';
      return presets.find((p) => p.id === fallbackId) ?? presets.find((p) => p.id === 'custom-openai');
    }
    return presets.find((p) => p.id === 'openai') ?? presets[0];
  })();
  const [presetId, setPresetId] = useState(initialPreset?.id ?? 'custom-openai');
  const [category, setCategory] = useState('All');
  const [query, setQuery] = useState('');
  const [label, setLabel] = useState(existing?.label ?? initialPreset?.name ?? '');
  const [kind, setKind] = useState<AiProviderKind>(existing?.kind ?? initialPreset?.kind ?? 'openai-compatible');
  const [baseUrl, setBaseUrl] = useState(existing?.baseUrl ?? initialPreset?.baseUrl ?? '');
  const [model, setModel] = useState(existing?.model ?? initialPreset?.defaultModel ?? '');
  const [apiKey, setApiKey] = useState('');
  const [apiVersion, setApiVersion] = useState(existing?.apiVersion ?? '');
  const [extraHeaders, setExtraHeaders] = useState(existing?.extraHeaders && Object.keys(existing.extraHeaders).length ? JSON.stringify(existing.extraHeaders, null, 2) : '');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [manualModel, setManualModel] = useState(false);
  const [reloadModelsTick, setReloadModelsTick] = useState(0);
  const [testedKey, setTestedKey] = useState('');
  const [testResult, setTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const saveGuard = useRef(false);
  const testGuard = useRef(false);
  const modelsSeq = useRef(0);
  const manualModelRef = useRef(false);
  const [showPresetForm, setShowPresetForm] = useState(false);
  const [presetForm, setPresetForm] = useState({ name: '', category: 'Custom & future providers', kind: 'openai-compatible' as AiProviderKind, baseUrl: '', defaultModel: '', models: '', keyLabel: 'API key', keyHint: '', requiresKey: true, docsUrl: '', notes: '' });
  const selectedPreset = presets.find((p) => p.id === presetId);
  const trimmedBaseUrl = baseUrl.trim().replace(/\/+$/, '');
  const configKey = JSON.stringify([existing?.id ?? '', kind, trimmedBaseUrl, model.trim(), apiKey.trim(), kind === 'azure-openai' ? apiVersion.trim() : '', extraHeaders.trim(), presetId]);
  const testPassed = Boolean(testedKey) && testedKey === configKey && testResult?.ok === true;
  const hasRequiredFields = Boolean(label.trim() && trimmedBaseUrl && model.trim());

  useEffect(() => { manualModelRef.current = manualModel; }, [manualModel]);

  // Automatically discover models whenever the base URL / protocol / key / headers change.
  useEffect(() => {
    if (kind === 'azure-openai' || !shouldAutoFetchModels(baseUrl)) {
      modelsSeq.current += 1;
      setModels([]); setModelsError(''); setModelsLoading(false);
      return;
    }
    let headers: Record<string, string> | undefined;
    try { headers = parseExtraHeaderMap(extraHeaders); }
    catch {
      modelsSeq.current += 1;
      setModels([]); setModelsLoading(false);
      setModelsError('Fix the Extra headers JSON to load models automatically.');
      return;
    }
    const seq = ++modelsSeq.current;
    setModelsLoading(true);
    setModelsError('');
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const res = await window.atlas.ai.invoke('listModels', {
            id: existing?.id,
            label: label.trim() || 'AI provider',
            kind,
            baseUrl: baseUrl.trim(),
            apiKey: apiKey.trim() || undefined,
            extraHeaders: headers,
            presetId: presetId || undefined,
            apiVersion: undefined,
          });
          if (seq !== modelsSeq.current) return;
          const list = res.models ?? [];
          setModels(list);
          if (list.length > 0) {
            setModel((prev) => {
              const cur = prev.trim();
              if (cur && (manualModelRef.current || list.includes(cur))) return prev;
              return list[0];
            });
          }
        } catch (err) {
          if (seq !== modelsSeq.current) return;
          setModels([]);
          setModelsError(errMsg(err));
        } finally {
          if (seq === modelsSeq.current) setModelsLoading(false);
        }
      })();
    }, 500);
    return () => window.clearTimeout(timer);
  }, [baseUrl, kind, apiKey, extraHeaders, existing?.id, presetId, reloadModelsTick]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape' && !busy && !showPresetForm) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, showPresetForm, onClose]);

  const categories = ['All', ...Array.from(new Set(presets.map((p) => p.category)))];
  const filtered = presets.filter((p) => (category === 'All' || p.category === category) && (!query.trim() || `${p.name} ${p.category} ${p.baseUrl} ${p.defaultModel} ${p.models.join(' ')} ${p.notes ?? ''}`.toLowerCase().includes(query.trim().toLowerCase())));

  const choosePreset = (p: AiProviderPreset): void => {
    setPresetId(p.id); setKind(p.kind); setBaseUrl(p.baseUrl); setModel(p.defaultModel); setLabel(p.name);
    if (p.kind === 'azure-openai' && !apiVersion.trim()) setApiVersion('2024-10-21');
    setManualModel(false);
    setTestedKey(''); setTestResult(null);
    setError('');
  };

  const runConnectionTest = async (): Promise<void> => {
    if (testGuard.current) return;
    setError('');
    if (!hasRequiredFields) { setError('Display label, base URL and model/deployment name are required.'); return; }
    let headers: Record<string, string> | undefined;
    try { headers = parseExtraHeaderMap(extraHeaders); }
    catch (err) { setError(`Extra headers must be valid JSON: ${(err as Error).message}`); return; }
    const attemptKey = configKey;
    testGuard.current = true;
    setBusy('test');
    setTestResult(null);
    setTestedKey('');
    try {
      const res = await window.atlas.ai.invoke('testProviderConfig', {
        id: existing?.id, label: label.trim(), kind, baseUrl: baseUrl.trim(), model: model.trim(),
        apiKey: apiKey.trim() || undefined, extraHeaders: headers, presetId: presetId || undefined,
        apiVersion: kind === 'azure-openai' ? (apiVersion.trim() || '2024-10-21') : undefined,
      });
      setTestResult(res);
      if (res.ok) {
        setTestedKey(attemptKey);
      } else {
        setError(`Connection test failed: ${res.message}`);
      }
    } catch (err) {
      const message = errMsg(err);
      setTestResult({ ok: false, message });
      setError(`Connection test failed: ${message}`);
    } finally {
      setBusy('');
      testGuard.current = false;
    }
  };

  const saveProvider = async (): Promise<void> => {
    if (saveGuard.current) return;
    setError('');
    if (!hasRequiredFields) { setError('Display label, base URL and model/deployment name are required.'); return; }
    if (!testPassed) { setError('Test the connection successfully before saving the provider.'); return; }
    let headers: Record<string, string> | undefined;
    try { headers = parseExtraHeaderMap(extraHeaders); }
    catch (err) { setError(`Extra headers must be valid JSON: ${(err as Error).message}`); return; }
    saveGuard.current = true;
    setBusy('save');
    try {
      const saved = await window.atlas.ai.invoke('saveProvider', {
        id: existing?.id, label: label.trim(), kind, baseUrl: baseUrl.trim(), model: model.trim(),
        apiKey: apiKey.trim() || undefined, extraHeaders: headers, presetId: presetId || undefined,
        category: selectedPreset?.category, apiVersion: kind === 'azure-openai' ? (apiVersion.trim() || '2024-10-21') : undefined,
      });
      await onSaved();
      await onActivate(saved.id);
      useApp.getState().toast('success', `${saved.label} saved`, testResult?.message ?? 'Connection test passed');
      onClose();
    } catch (err) { setError(errMsg(err)); } finally { saveGuard.current = false; setBusy(''); }
  };

  const saveCustomPreset = async (): Promise<void> => {
    setError('');
    if (!presetForm.name.trim() || !presetForm.baseUrl.trim() || !presetForm.defaultModel.trim()) { setError('Preset name, base URL and default model are required.'); return; }
    setBusy('preset');
    try {
      const list = await window.atlas.ai.invoke('savePreset', { preset: { ...presetForm, models: presetForm.models.split(',').map((x) => x.trim()).filter(Boolean) } });
      await refreshPresets();
      const saved = [...list].reverse().find((p) => p.custom && p.name === presetForm.name.trim());
      if (saved) choosePreset(saved);
      setShowPresetForm(false);
      setCategory('All'); setQuery('');
      useApp.getState().toast('success', 'Custom provider preset saved', presetForm.name.trim());
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  const deleteCustomPreset = async (p: AiProviderPreset): Promise<void> => {
    if (!p.custom) return;
    setBusy('preset');
    try {
      await window.atlas.ai.invoke('removePreset', { id: p.id });
      await refreshPresets();
      if (presetId === p.id) choosePreset(presets.find((x) => x.id === 'custom-openai') ?? presets[0]);
      useApp.getState().toast('success', 'Custom preset removed', p.name);
    } catch (err) { setError(errMsg(err)); } finally { setBusy(''); }
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="modal xl fade-in" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{existing ? `Edit AI Provider — ${existing.label}` : 'Add AI Provider'}</h2>
          <button className="icon-btn sm" title="Close provider dialog" aria-label="Close provider dialog" disabled={Boolean(busy)} onClick={onClose}><X size={17} /></button>
        </div>
        <div className="modal-body ai-provider-dialog-body">
          <div className="ai-provider-layout">
            <div className="ai-catalog">
              <div className="row u-gap-6">
                <div className="commit-search u-flex-1 u-h-30"><Search size={12} color="var(--text-4)" /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search 30+ providers, categories, models…" className="u-w-100pct" /></div>
                <button className="btn sm" title="Create your own reusable provider preset for a future or internal endpoint" onClick={() => { setShowPresetForm((v) => !v); setError(''); }}><Plus size={12} /> Custom preset</button>
              </div>
              {showPresetForm && (
                <div className="ai-custom-preset-form">
                  <div className="row"><b className="u-fs-12">New reusable provider preset</b><span className="dim u-fs-11">for future or internal endpoints</span><span className="grow" /><button title="Close dialog" className="icon-btn xs" onClick={() => setShowPresetForm(false)}><X size={12} /></button></div>
                  <div className="ai-preset-fields">
                    <Field label="Preset name"><input className="input" value={presetForm.name} onChange={(e) => setPresetForm({ ...presetForm, name: e.target.value })} placeholder="Acme AI Cloud" /></Field>
                    <Field label="Category"><input className="input" value={presetForm.category} onChange={(e) => setPresetForm({ ...presetForm, category: e.target.value })} placeholder="Custom & future providers" /></Field>
                    <Field label="Protocol"><select className="select" value={presetForm.kind} onChange={(e) => setPresetForm({ ...presetForm, kind: e.target.value as AiProviderKind })}><option value="openai-compatible">OpenAI-compatible</option><option value="anthropic">Anthropic-compatible</option><option value="azure-openai">Azure OpenAI</option><option value="ollama">Ollama native</option></select></Field>
                    <Field label="Base URL"><input className="input" value={presetForm.baseUrl} onChange={(e) => setPresetForm({ ...presetForm, baseUrl: e.target.value })} placeholder="https://api.acme.ai/v1" /></Field>
                    <Field label="Default model"><input className="input" value={presetForm.defaultModel} onChange={(e) => setPresetForm({ ...presetForm, defaultModel: e.target.value })} placeholder="acme-coder-1" /></Field>
                    <Field label="Model suggestions (comma separated)"><input className="input" value={presetForm.models} onChange={(e) => setPresetForm({ ...presetForm, models: e.target.value })} placeholder="acme-coder-1, acme-reasoner-1" /></Field>
                    <Field label="Key label"><input className="input" value={presetForm.keyLabel} onChange={(e) => setPresetForm({ ...presetForm, keyLabel: e.target.value })} placeholder="API key" /></Field>
                    <Field label="Docs URL (optional)"><input className="input" value={presetForm.docsUrl} onChange={(e) => setPresetForm({ ...presetForm, docsUrl: e.target.value })} placeholder="https://docs.acme.ai" /></Field>
                  </div>
                  <Field label="Notes / key hint"><input className="input" value={presetForm.notes} onChange={(e) => setPresetForm({ ...presetForm, notes: e.target.value })} placeholder="Any endpoint detail users should know" /></Field>
                  <div className="row"><button className="btn primary sm" disabled={Boolean(busy)} onClick={() => void saveCustomPreset()}>{busy === 'preset' ? <Spinner size={12} /> : <Check size={12} />} Save custom preset</button><button className="btn sm" disabled={Boolean(busy)} onClick={() => setShowPresetForm(false)}>Cancel</button></div>
                </div>
              )}
              <div className="ai-cat-tabs">
                {categories.map((cat) => <button key={cat} className={`ai-cat-pill ${category === cat ? 'active' : ''}`} onClick={() => setCategory(cat)}>{cat}<span>{cat === 'All' ? presets.length : presets.filter((p) => p.category === cat).length}</span></button>)}
              </div>
              <div className="ai-preset-list">
                {filtered.length === 0 && <div className="left-empty">No providers match “{query}”. Use Custom preset to add any OpenAI- or Anthropic-compatible endpoint.</div>}
                {filtered.map((p) => (
                  <div
                    key={p.id}
                    className={`ai-preset-card ${presetId === p.id ? 'selected' : ''}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => choosePreset(p)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choosePreset(p); }
                    }}
                  >
                    <div className="row u-gap-6">
                      <b className="u-fs-12-5">{p.name}</b>
                      {p.badge && <span className={`badge ${p.badge === 'future' ? 'purple' : p.badge === 'local' ? 'green' : p.badge === 'fast' ? 'amber' : 'blue'}`}>{p.badge}</span>}
                      {p.custom && <span className="badge purple">custom</span>}
                      <span className="grow" />
                      {p.custom && <button className="icon-btn xs" title="Delete custom preset" disabled={Boolean(busy)} onClick={(e) => { e.stopPropagation(); void deleteCustomPreset(p); }}><Trash2 size={11} /></button>}
                    </div>
                    <div className="ai-preset-meta">{p.kind} · {p.defaultModel || 'choose model'}</div>
                    <div className="ai-preset-url" title={p.baseUrl}>{p.baseUrl}</div>
                  </div>
                ))}
              </div>
            </div>
            <div className="ai-provider-form">
              {selectedPreset && (
                <div className="notice u-mb-8">
                  <Info size={14} />
                  <span><b>{selectedPreset.name}</b> <span className="dim">· {selectedPreset.category}</span>{selectedPreset.notes ? <><br />{selectedPreset.notes}</> : null}{selectedPreset.keyHint ? <><br /><span className="dim">Key: {selectedPreset.keyHint}</span></> : null}{selectedPreset.docsUrl ? <> · <button className="link-btn" onClick={() => void window.atlas.app.openExternalUrl(selectedPreset.docsUrl!)}><ExternalLink size={11} /> Open provider page / get API key</button></> : null}</span>
                </div>
              )}
              <div className="field-grid">
                <Field label="Display label *"><input className="input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g., DeepSeek (work) or Local Ollama" /></Field>
                <Field label="Protocol *" hint="OpenAI-compatible covers most clouds; Azure uses deployment URLs; Anthropic uses Messages API; Ollama uses /api/chat.">
                  <select className="select" value={kind} onChange={(e) => setKind(e.target.value as AiProviderKind)}>
                    <option value="openai-compatible">OpenAI-compatible</option>
                    <option value="anthropic">Anthropic-compatible</option>
                    <option value="azure-openai">Azure OpenAI</option>
                    <option value="ollama">Ollama native</option>
                  </select>
                </Field>
                <Field label="Base URL *" className="span2" hint="The endpoint root. Most OpenAI-compatible providers expect /v1; Azure OpenAI expects your resource endpoint.">
                  <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder={selectedPreset?.baseUrl || 'https://api.example.com/v1'} />
                </Field>
                <Field
                  label={kind === 'azure-openai' ? 'Deployment name *' : 'Model *'}
                  hint={
                    kind === 'azure-openai'
                      ? 'Azure OpenAI uses the deployment name. Model IDs are not listed automatically for Azure.'
                      : modelsLoading
                        ? 'Loading models from the endpoint…'
                        : models.length > 0
                          ? `${models.length} model${models.length === 1 ? '' : 's'} loaded automatically from the endpoint. Pick one or choose “Custom model ID…”.`
                          : modelsError
                            ? `Could not load the model list automatically: ${modelsError.slice(0, 170)}. Enter a model ID manually or refresh after fixing the URL/key.`
                            : selectedPreset?.models?.length
                              ? `Suggestions: ${selectedPreset.models.join(', ')}`
                              : 'Enter the base URL and supported models will load automatically.'
                  }
                >
                  {kind !== 'azure-openai' && models.length > 0 && !manualModel ? (
                    <div className="row u-gap-6">
                      <select className="select u-flex-1 u-min-w-0" value={model} onChange={(e) => {
                        const v = e.target.value;
                        if (v === '__custom__') { setManualModel(true); setModel(''); }
                        else setModel(v);
                      }}>
                        {(!model || !models.includes(model)) && <option value={model || ''}>{model ? `${model} (current)` : 'Select a model…'}</option>}
                        {models.map((m) => <option key={m} value={m}>{m}</option>)}
                        <option value="__custom__">Custom model ID…</option>
                      </select>
                      <button type="button" className="mini-btn" title="Reload model list" disabled={modelsLoading} onClick={() => setReloadModelsTick((n) => n + 1)}>{modelsLoading ? <Spinner size={12} /> : <RefreshCw size={12} />} Refresh</button>
                    </div>
                  ) : (
                    <div className="row u-gap-6">
                      <input className="input u-flex-1 u-min-w-0" list="ai-model-suggestions" value={model} onChange={(e) => setModel(e.target.value)} placeholder={modelsLoading ? 'Loading models…' : (selectedPreset?.defaultModel || 'model-id')} />
                      <datalist id="ai-model-suggestions">{(models.length ? models : (selectedPreset?.models ?? [])).map((m) => <option key={m} value={m} />)}</datalist>
                      <button type="button" className="mini-btn" title="Load model list from the endpoint" disabled={modelsLoading || kind === 'azure-openai' || !shouldAutoFetchModels(baseUrl)} onClick={() => setReloadModelsTick((n) => n + 1)}>{modelsLoading ? <Spinner size={12} /> : <RefreshCw size={12} />} Models</button>
                      {models.length > 0 && manualModel && <button type="button" className="mini-btn" onClick={() => { setManualModel(false); setModel((prev) => (models.includes(prev) ? prev : models[0])); }}>Use list</button>}
                    </div>
                  )}
                </Field>
                {kind === 'azure-openai' ? <Field label="API version"><input className="input" value={apiVersion} onChange={(e) => setApiVersion(e.target.value)} placeholder="2024-10-21" /></Field> : <div />}
                <Field label="API key" className="span2" hint={existing?.hasKey ? `A key is already stored encrypted (${existing.keyHint ?? 'stored'}). Leave blank to keep it, or enter a new key to replace it.` : (selectedPreset?.requiresKey === false ? 'Optional for local endpoints. If provided, stored encrypted with Windows DPAPI.' : `${selectedPreset?.keyHint || 'Stored encrypted with Windows DPAPI.'}`)}>
                  <input className="input" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={existing?.hasKey ? `Stored (${existing.keyHint ?? '••••'}) — leave blank to keep` : (selectedPreset?.requiresKey === false ? 'Not required locally (optional)' : 'Paste API key')} autoComplete="off" />
                </Field>
                <Field label="Extra headers (optional JSON)" className="span2" hint='For gateways, OpenRouter attribution, or Entra ID bearer tokens, e.g. {"HTTP-Referer":"https://example.com","X-Title":"AtlasGit"}'>
                  <textarea className="textarea mono u-font-mono u-fs-11-5" rows={2} value={extraHeaders} onChange={(e) => setExtraHeaders(e.target.value)} placeholder='{"HTTP-Referer": "https://your-app.example"}' />
                </Field>
              </div>
              {error && <div className="modal-error u-mt-8 u-ws-pre-wrap">{error}</div>}
              {testPassed && testResult && <div className="notice success u-mt-8"><Check size={14} /><span><b>Connection test passed.</b> {testResult.message}</span></div>}
              <div className="row u-mt-10 u-wrap-wrap">
                <span className="field-hint u-flex-1 u-min-w-200">Models load automatically from the base URL. Test sends one tiny “Reply with exactly: OK” request without saving; Save unlocks after the test succeeds. The provider is selected automatically if no active provider exists.</span>
                <button className="btn" disabled={Boolean(busy)} onClick={onClose}>Cancel</button>
                <button className="btn" disabled={Boolean(busy)} onClick={() => void runConnectionTest()}>{busy === 'test' ? <Spinner size={13} /> : <RefreshCw size={13} />} {busy === 'test' ? 'Testing…' : 'Test connection'}</button>
                <button className="btn primary" disabled={Boolean(busy) || !hasRequiredFields || !testPassed} title={!testPassed ? 'Run a successful connection test first' : undefined} onClick={() => void saveProvider()}>{busy === 'save' ? <Spinner size={13} /> : <Check size={14} />} {busy === 'save' ? 'Saving…' : 'Save provider'}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ======================= Tools & Agents =======================
function ExternalToolsSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const detections = s.agentDetections;
  return (
    <>
      <h2>Tools &amp; Agent CLIs</h2>
      <p className="pref-sub">Configure editors, diff/merge tools, terminals and the agent CLIs used by Agent Tideboard. Commands are launched with argument arrays (never shell-interpolated repository paths).</p>
      <Group title="Editors & diff tools">
        <PrefRow label="External Editor" setting="External Editor" hint="Command used by “Open in external editor” and “Edit This File” from external menus. Examples: code --wait, notepad, cursor. The file path is appended as the last argument."><TextPref value={prefs.externalEditor} onCommit={(v) => void save({ externalEditor: v })} placeholder="code --wait" width={360} /></PrefRow>
        <PrefRow label="External Terminal" setting="External Terminal" hint="Command used to open a terminal at the repository or file folder. Leave empty to open the system terminal (cmd.exe on Windows)."><TextPref value={prefs.externalTerminal} onCommit={(v) => void save({ externalTerminal: v })} placeholder="wt.exe -d ." width={360} /></PrefRow>
        <PrefRow label="External Diff Tool" setting="External Diff Tool" hint="Command invoked by “Open in external diff tool”. %f is replaced with the old/HEAD version file and %o with the working file, or both paths are appended. Falls back to the merge tool if empty."><TextPref value={prefs.externalDiffTool} onCommit={(v) => void save({ externalDiffTool: v })} placeholder="code --diff %f %o" width={420} /></PrefRow>
        <PrefRow label="External Merge Tool" hint="Command invoked by “Open in external merge tool” in the conflict editor. The conflicted file path is appended (or replaces %f / {file}). If empty, configure Git's own merge tool separately."><TextPref value={prefs.externalMergeTool} onCommit={(v) => void save({ externalMergeTool: v })} placeholder="code --wait" width={360} /></PrefRow>
      </Group>
      <Group title="Agent CLIs">
        <PrefRow label="Default agent CLI" hint="Preselected when opening a New Agent Run.">
          <SelectPref value={prefs.defaultCodingAgent} onChange={(v) => void save({ defaultCodingAgent: v })} options={Object.entries(AGENT_LABELS).map(([k, v]) => ({ label: v.label, value: k }))} />
        </PrefRow>
        <PrefRow label="Custom agent command" hint="Used when the Custom agent CLI is selected. The first token is the executable; remaining tokens are arguments. The agent runs in the session worktree inside a real PTY."><TextPref value={prefs.customCodingAgentCommand} onCommit={(v) => void save({ customCodingAgentCommand: v })} placeholder="my-agent --interactive" width={420} /></PrefRow>
        <PrefRow label="Agent CLI arguments" hint="Extra arguments appended to detected CLIs (Claude Code, Codex CLI, Copilot CLI, Gemini CLI, OpenCode)."><TextPref value={prefs.codingAgentArgs} onCommit={(v) => void save({ codingAgentArgs: v })} placeholder="--permission-mode acceptEdits" width={420} /></PrefRow>
        <PrefRow label="Worktree setup commands" hint="One command per line. Run in the new worktree before the agent starts. Examples: npm install, pip install -r requirements.txt, copy .env.example .env. Override for one run in the New Agent Run dialog."><AreaPref value={prefs.setupCommands.join('\n')} rows={4} mono onCommit={(v) => void save({ setupCommands: v.split(/\r?\n/).map((x) => x.trim()).filter(Boolean) })} placeholder={'npm install\nnpm run build'} /></PrefRow>
        <div className="row u-m-8-0"><b className="u-fs-12-5">Detected agents</b><button className="mini-btn" onClick={() => void s.refreshAgents()}><RefreshCw size={12} /> Re-detect</button><span className="field-hint">Detection checks PATH for the executable. Nothing is installed automatically.</span></div>
        <div className="integration-grid">
          {detections.map((d) => (
            <div key={d.kind} className={`integration-card ${d.installed ? 'connected' : ''}`}>
              <div className="ic-head"><div className="ic-logo"><Zap size={15} /></div><div className="grow"><div className="ic-name">{d.label}</div><div className="ic-meta mono u-fs-10-5">{d.installed ? d.executable : 'Not found on PATH'}</div></div>{d.installed ? <span className="badge green">Detected</span> : <span className="badge amber">Not installed</span>}</div>
              <div className="ic-desc">{d.installed ? (d.version || 'Executable found.') : d.installHint}</div>
              {!d.installed && <div className="row"><button className="mini-btn" onClick={async () => { await window.atlas.app.clipboardWrite(d.installHint); s.toast('success', 'Install hint copied', d.installHint); }}><Copy size={12} /> Copy install hint</button></div>}
            </div>
          ))}
          {detections.length === 0 && <div className="row"><Spinner size={14} /> Detecting coding agents…</div>}
        </div>
        <div className="notice u-mt-10"><Info size={14} /><span><b>Agent runs.</b> Each Agent Tideboard run receives its own Git worktree and an independent ConPTY terminal via <code>portable-pty</code> and xterm.js. Output buffers are kept by the Rust backend while you switch tabs, and the agent process keeps running. Removing a worktree with uncommitted changes requires explicit force confirmation.</span></div>
      </Group>
    </>
  );
}

// ======================= Language =======================
function LanguageSection() {
  const { prefs } = usePrefCtx();
  const s = useApp();
  const [busy, setBusy] = useState('');
  const current = prefs.language || 'en';
  const locales = s.locales;
  const importLocale = async (): Promise<void> => {
    setBusy('import');
    try {
      const res = await window.atlas.i18n.importFile();
      if (res.cancelled || !res.locale) return;
      await s.refreshLocales();
      await s.setLanguage(res.locale.code);
      s.toast('success', t('Language imported'), `${res.locale.name} (${res.locale.code})`);
    } catch (err) { s.toast('error', 'Import failed', errMsg(err)); } finally { setBusy(''); }
  };
  const exportTemplate = async (): Promise<void> => {
    setBusy('export');
    try {
      const res = await window.atlas.i18n.exportFile({ code: 'en', name: 'English', translations: englishTemplate() });
      if (!res.cancelled && res.path) s.toast('success', t('Language file exported'), res.path);
    } catch (err) { s.toast('error', 'Export failed', errMsg(err)); } finally { setBusy(''); }
  };
  const removeCustom = async (code: string): Promise<void> => {
    try {
      await window.atlas.i18n.remove(code);
      await s.refreshLocales();
      if (current === code) await s.setLanguage('en');
      s.toast('success', t('Language removed'), code);
    } catch (err) { s.toast('error', 'Could not remove language', errMsg(err)); }
  };
  const openFolder = (): void => {
    const dir = s.bootInfo?.dataDir ? `${s.bootInfo.dataDir}${s.bootInfo.platform === 'win32' ? '\\' : '/'}locales` : '';
    if (dir) void window.atlas.app.openPath(dir);
  };
  return (
    <>
      <h2>{t('Language')}</h2>
      <p className="pref-sub">{t('Choose the language for menus, dialogs, notifications and Preferences. Missing translations fall back to English.')}</p>
      <Group title={t('Language & Region')}>
        <PrefRow label={t('Application language')} setting="Application language" hint={t('Choose the language for menus, dialogs, notifications and Preferences. Missing translations fall back to English.')}>
          <SelectPref value={current} onChange={(v) => { void s.setLanguage(v).then(() => s.toast('success', t('Language'), locales.find((l) => l.code === v)?.name ?? v)); }} options={locales.map((l) => ({ label: `${l.name} (${l.code})${l.builtin ? '' : ' · custom'}`, value: l.code }))} width={300} />
        </PrefRow>
        <PrefRow label={t('Installed languages')} setting="Installed languages" hint={t('You can add any language by importing a JSON file or placing it in the locales folder. Format: { "code": "es", "name": "Español", "translations": { "File": "Archivo" } }.')}>
          <div className="stack sm u-gap-6">
            {locales.map((l) => (
              <div key={l.code} className="row u-gap-8">
                <span className="badge">{l.code}</span>
                <b className="u-fs-12-5">{l.name}</b>
                <span className="dim u-fs-11-5">{l.builtin ? 'built-in' : (l.fileName || 'custom')}</span>
                {!l.builtin && <button className="mini-btn danger" onClick={() => void removeCustom(l.code)}><Trash2 size={12} /> {t('Remove custom language')}</button>}
                {current === l.code && <span className="badge green"><Check size={11} /> {t('Active')}</span>}
              </div>
            ))}
          </div>
        </PrefRow>
        <PrefRow label={t('Import language file…')} hint="Import a JSON file with { code, name, translations }. It is copied to the locales folder and can be selected immediately.">
          <div className="row">
            <button className="btn primary sm" disabled={busy !== ''} onClick={() => void importLocale()}>{busy === 'import' ? <Spinner size={12} /> : <Upload size={13} />} {t('Import language file…')}</button>
            <button className="btn sm" disabled={busy !== ''} onClick={() => void exportTemplate()}>{busy === 'export' ? <Spinner size={12} /> : <Download size={13} />} {t('Export English template…')}</button>
            <button className="btn sm" title="Open the folder that contains custom language files" onClick={openFolder}><FolderOpen size={13} /> {t('Open languages folder')}</button>
          </div>
        </PrefRow>
      </Group>
      <div className="notice"><Globe size={15} /><span>{t('You can add any language by importing a JSON file or placing it in the locales folder. Format: { "code": "es", "name": "Español", "translations": { "File": "Archivo" } }.')}</span></div>
    </>
  );
}

// ======================= Notifications =======================
function NotificationsSection() {
  const { prefs, save } = usePrefCtx();
  return (
    <>
      <h2>{t('Notifications')}</h2>
      <p className="pref-sub">Control in-app notifications, native Windows system notifications and notification sounds. AtlasGit never sends marketing email and has no vendor account.</p>
      <Group title="Desktop & in-app">
        <PrefRow label={t('Desktop / system notifications')} setting="Desktop Notifications" hint={t('Surface Windows toast notifications for finished operations, errors and AI results, even when AtlasGit is in the background.')}><CheckPref checked={prefs.desktopNotifications !== false} onChange={(v) => void save({ desktopNotifications: v })} /></PrefRow>
        <PrefRow label={t('Notification sound')} setting="Notification sound" hint={t('Play an audible cue when operations finish or a notification arrives.')}><CheckPref checked={prefs.notificationSound !== false} onChange={(v) => void save({ notificationSound: v })} /></PrefRow>
        <PrefRow label="Notification Position" setting="Notification Position" hint="Choose where toast notifications appear over the window.">
          <SelectPref value={prefs.notificationPosition || 'bottom-right'} onChange={(v) => void save({ notificationPosition: v as AppPreferences['notificationPosition'] })} options={[{ label: 'Bottom right', value: 'bottom-right' }, { label: 'Bottom left', value: 'bottom-left' }, { label: 'Top right', value: 'top-right' }, { label: 'Top left', value: 'top-left' }]} width={200} />
        </PrefRow>
        <PrefRow label="Product announcement opt-in" hint="Stored as a preference only. AtlasGit runs no marketing service and never sends promotional messages."><CheckPref checked={prefs.marketingNotifications} onChange={(v) => void save({ marketingNotifications: v })} /></PrefRow>
      </Group>
      <div className="notice"><Info size={14} /><span>{t('System notifications appear as native Windows toasts with the default sound. In-app toasts remain available for quick feedback.')}</span></div>
    </>
  );
}

// ======================= Display & Graph =======================
function UiSection() {
  const { prefs, save } = usePrefCtx();
  const now = Date.now();
  return (
    <>
      <h2>Display &amp; Graph</h2>
      <p className="pref-sub">Themes, fonts, date/time formats, lane map layout and toolbar density. Changes apply immediately and persist in SQLite.</p>
      <Group title="Theme & Fonts">
        <PrefRow label="Theme" setting="Theme" hint="Pick a ready-made look or tune your own accent and background. Changes apply immediately and are remembered for this profile.">
          <div className="theme-choice-grid">
            {([
              { value: 'dark', label: 'Midnight', desc: 'Calm, readable slate blue', bg: '#0f1626', panel: '#1a253b', accent: '#7da2ff' },
              { value: 'light', label: 'Daylight', desc: 'Bright, crisp and airy', bg: '#f5f7fb', panel: '#ffffff', accent: '#2563eb' },
              { value: 'custom', label: 'Custom', desc: 'Choose your own colors', bg: prefs.theme === 'custom' ? (prefs.customBackground || '#111827') : '#111827', panel: '#1f2937', accent: prefs.theme === 'custom' ? (prefs.customAccent || '#7da2ff') : '#7da2ff' },
            ] as { value: AppPreferences['theme']; label: string; desc: string; bg: string; panel: string; accent: string }[]).map((opt) => {
              const active = prefs.theme === opt.value;
              return (
                <button key={opt.value} type="button" className={`theme-choice ${active ? 'active' : ''}`} aria-pressed={active} onClick={() => void save({ theme: opt.value })}>
                  <ThemePreview bg={opt.bg} panel={opt.panel} accent={opt.accent} />
                  <span className="tc-body">
                    <span className="tc-name">{opt.label}{active && <Check size={14} />}</span>
                    <span className="tc-desc">{opt.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
          {prefs.theme === 'custom' && (
            <div className="custom-color-row">
              <label>
                <span>Accent color</span>
                <span className="cc-control"><input type="color" value={prefs.customAccent} onChange={(e) => void save({ customAccent: e.target.value })} /><code>{prefs.customAccent}</code></span>
              </label>
              <label>
                <span>Background color</span>
                <span className="cc-control"><input type="color" value={prefs.customBackground} onChange={(e) => void save({ customBackground: e.target.value })} /><code>{prefs.customBackground}</code></span>
              </label>
            </div>
          )}
        </PrefRow>
        <PrefRow label="Typography" setting="Fonts" hint="Choose a comfortable reading size. 14–15 px works well on most screens; larger sizes scale labels and controls across the whole app.">
          <div className="font-pref-grid">
            <Field label="UI font family">
              <TextPref value={prefs.fontFamily} onCommit={(v) => void save({ fontFamily: v })} />
              <div className="font-preset-row">
                {UI_FONT_PRESETS.map((preset) => (
                  <button key={preset.label} type="button" className={`font-preset-chip ${prefs.fontFamily === preset.value ? 'active' : ''}`} onClick={() => void save({ fontFamily: preset.value })}>{preset.label}</button>
                ))}
              </div>
            </Field>
            <Field label="Reading size">
              <FontSizePref value={prefs.fontSize} onCommit={(v) => void save({ fontSize: v })} />
            </Field>
            <div className="font-preview span2" style={{ fontFamily: prefs.fontFamily, fontSize: `${prefs.fontSize}px` }}>
              <span>Live preview · {prefs.fontSize}px</span>
              <p>Clear goals, calm colors and room to breathe make every commit easier.</p>
            </div>
            <Field label="Monospace font family" className="span2"><TextPref value={prefs.monoFont} onCommit={(v) => void save({ monoFont: v })} /></Field>
          </div>
        </PrefRow>
        <PrefRow label="Default Group Color" hint="Accent color assigned to newly created local repo groups."><TextPref value={prefs.defaultWorkspaceColor} onCommit={(v) => void save({ defaultWorkspaceColor: v })} width={140} /></PrefRow>
      </Group>
      <Group title="Date / Time">
        <PrefRow label="Date/Time Formats" setting="Date/Time Formats" hint="Tokens: YYYY, YY, MMMM, MMM, MM, M, DD, D, HH, H, hh, h, mm, ss, A, a. Used whenever stored Git timestamps are displayed.">
          <div className="field-grid">
            <Field label="Date Format" hint={`Preview: ${formatDate(now, prefs.dateFormat)}`}><TextPref value={prefs.dateFormat} onCommit={(v) => void save({ dateFormat: v })} /></Field>
            <Field label="Date/Time Format" hint={`Preview: ${formatDate(now, prefs.dateTimeFormat)}`}><TextPref value={prefs.dateTimeFormat} onCommit={(v) => void save({ dateTimeFormat: v })} /></Field>
            <Field label="Long date format" hint={`Preview: ${formatDate(now, prefs.dateVerboseFormat)}`}><TextPref value={prefs.dateVerboseFormat} onCommit={(v) => void save({ dateVerboseFormat: v })} /></Field>
          </div>
        </PrefRow>
      </Group>
      <Group title="Lane map">
        <PrefRow label="Graph Layout & Columns" setting="Graph Layout & Columns" hint="Compact rows shrink the graph from 46px to 36px per commit. First-parent mode omits commits outside the first-parent chain, while “Show all branches” loads every ref instead of focusing on HEAD and stashes.">
          <div className="field-grid">
            <Field label="Initial commits to load" hint="At least 100. More commits stream in while scrolling when lazy loading is on."><NumPref value={prefs.graph.initialCommits} min={100} max={50000} onCommit={(v) => void save({ graph: { ...prefs.graph, initialCommits: v } }, 'Graph will reload with the new limit')} /></Field>
            <div className="stack sm u-pt-4">
              <CheckPref label="Lazy-load more commits when scrolling" checked={prefs.graph.lazyLoad} onChange={(v) => void save({ graph: { ...prefs.graph, lazyLoad: v } })} />
              <CheckPref label="Compact rows" checked={prefs.graph.compact} onChange={(v) => void save({ graph: { ...prefs.graph, compact: v } })} />
              <CheckPref label="Show all branches in graph" checked={prefs.graph.showAllCommits} onChange={(v) => void save({ graph: { ...prefs.graph, showAllCommits: v } })} />
              <CheckPref label="First-parent history" checked={prefs.graph.firstParent} onChange={(v) => { void save({ graph: { ...prefs.graph, firstParent: v } }); const a = useApp.getState().tabs.find((t) => t.id === useApp.getState().activeTabId); if (a?.repoPath) setTimeout(() => void useApp.getState().fetchGraph(a.repoPath!), 60); }} />
            </div>
          </div>
          <div className="row wrap u-gap-14 u-mt-8">
            <CheckPref label="Author column" checked={prefs.graph.showAuthor} onChange={(v) => void save({ graph: { ...prefs.graph, showAuthor: v } })} />
            <CheckPref label="Date column" checked={prefs.graph.showDate} onChange={(v) => void save({ graph: { ...prefs.graph, showDate: v } })} />
            <CheckPref label="SHA column" checked={prefs.graph.showSha} onChange={(v) => void save({ graph: { ...prefs.graph, showSha: v } })} />
          </div>
        </PrefRow>
        <PrefRow label="Toolbar button captions" setting="Toolbar button captions" hint="Show text captions beside the Undo, Redo, Branch, Stash, Unstash, Pull, Push, Terminal and Atlas AI toolbar buttons."><CheckPref checked={prefs.toolbarLabels} onChange={(v) => void save({ toolbarLabels: v })} /></PrefRow>
        <PrefRow label="Show Radar summary in the context ribbon" setting="Show Radar summary in the context ribbon" hint="Adds a compact Radar shortcut with the count of repositories containing uncommitted work to the top context ribbon."><CheckPref checked={prefs.showRadarStatus !== false} onChange={(v) => void save({ showRadarStatus: v })} /></PrefRow>
        <PrefRow label="Group worktree tabs with parent repo" hint="Keep tabs from a repository and its worktrees adjacent when tabs are reordered or restored."><CheckPref checked={prefs.groupWorktreeTabs} onChange={(v) => void save({ groupWorktreeTabs: v })} /></PrefRow>
        <PrefRow label="Default left panel view" hint="Choose whether References (branches, tags, stashes) or Agent Tideboard is shown first in the left panel."><SelectPref value={prefs.autoResolveUi} onChange={(v) => void save({ autoResolveUi: v as 'list' | 'agents' })} options={[{ label: 'References', value: 'list' }, { label: 'Agent Tideboard', value: 'agents' }]} width={200} /></PrefRow>
      </Group>
    </>
  );
}

// ======================= Editor & In-App Terminal =======================
function EditorTerminalSection() {
  const { prefs, save } = usePrefCtx();
  return (
    <>
      <h2>Editor &amp; Terminal</h2>
      <p className="pref-sub">Formatting for the built-in file editor and the embedded terminal panel that hosts agent runs. Both use real files/processes and keep working offline.</p>
      <Group title="Built-in file editor">
        <PrefRow label="Editor Tab Size" setting="Editor Tab Size" hint="Spaces inserted per indentation level in the CodeMirror editor."><NumPref value={prefs.editorTabSize || 2} min={1} max={8} onCommit={(v) => void save({ editorTabSize: v })} /></PrefRow>
        <PrefRow label="Insert Spaces in Editor" setting="Insert Spaces in Editor" hint="Press Tab to insert spaces rather than a literal tab character."><CheckPref checked={prefs.editorInsertSpaces !== false} onChange={(v) => void save({ editorInsertSpaces: v })} /></PrefRow>
        <PrefRow label="Syntax highlighting & line numbers" hint="The built-in editor highlights JavaScript, TypeScript, JSON, Markdown, Python, HTML, CSS and other common languages with Prism/CodeMirror and always shows line numbers. No setting is required."><span className="field-hint">Always on · built-in Prism highlighting</span></PrefRow>
        <PrefRow label="External editor" hint="Used by “Edit This File”, “Open in external editor” and the File menu."><span className="field-hint">Configure in Preferences ▸ Tools &amp; Agents.</span></PrefRow>
      </Group>
      <Group title="In-app terminal">
        <PrefRow label="Terminal Font Size" setting="Terminal Font Size" hint="xterm.js font size in pixels (10–24), used by terminal panels opened afterwards."><NumPref value={prefs.terminalFontSize || 13} min={10} max={24} onCommit={(v) => void save({ terminalFontSize: v })} /></PrefRow>
        <PrefRow label="Terminal Shell" setting="Terminal Shell" hint="Shell binary for terminal tabs (for example pwsh.exe, powershell.exe, cmd.exe or bash). Leave blank to inherit the OS default for both terminals and agent runs."><TextPref value={prefs.terminalShell || ''} onCommit={(v) => void save({ terminalShell: v.trim() })} placeholder="(OS default)" width={300} /></PrefRow>
        <PrefRow label="Terminal panel behavior" hint="Terminal tabs and agent PTY processes stay attached to their repository or worktree while you switch tabs, hide the panel or open another repository. Font size is read from preferences when xterm starts."><span className="field-hint">Per-repository terminal set · process stays alive when hidden</span></PrefRow>
      </Group>
      <div className="notice"><Info size={14} /><span>Editor and terminal preferences are stored per profile in the local SQLite store alongside everything else. Nothing is uploaded.</span></div>
    </>
  );
}

// ======================= Signing =======================
function SigningSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const [gpgResult, setGpgResult] = useState('');
  const generate = async (): Promise<void> => {
    const profile = s.profiles.find((p) => p.id === s.activeProfileId);
    await s.openForm({
      title: 'Generate GPG Key', submitLabel: 'Generate 4096-bit RSA key', size: 'sm',
      description: 'Runs gpg --quick-generate-key to create a signing key for the current profile identity. Requires Gpg4win / GnuPG to be installed and the GPG program path configured.',
      fields: [
        { name: 'name', label: 'Name', value: profile?.authorName ?? '', required: true },
        { name: 'email', label: 'Email', value: profile?.authorEmail ?? '', required: true },
        { name: 'passphrase', label: 'Passphrase (optional)', type: 'password', value: '' },
        { name: 'program', label: 'GPG program', value: prefs.gpgProgram || 'gpg' },
      ],
      onSubmit: async (val) => {
        const res = await window.atlas.app.generateGpgKey({ name: String(val.name), email: String(val.email), passphrase: String(val.passphrase), program: String(val.program) });
        await save({ signingKey: res.keyId, gpgProgram: String(val.program), signCommitsDefault: true }, 'GPG key generated');
        setGpgResult(`Key ${res.keyId}\nFingerprint: ${res.fingerprint}`);
      },
    }).catch(() => null);
  };
  return (
    <>
      <h2>Signing</h2>
      <p className="pref-sub">Sign commits and tags with GPG/OpenPGP. Commit verification status from Git (%G?) is shown on commits in the detail panel and graph.</p>
      <Group title="GPG configuration">
        <PrefRow label="GPG Program" setting="GPG Program" hint="GPG executable for signing (-S / -s) and key creation, normally gpg or gpg2. On Windows, install Gpg4win and either add gpg.exe to PATH or provide its absolute path."><TextPref value={prefs.gpgProgram} onCommit={(v) => void save({ gpgProgram: v || 'gpg' })} placeholder="gpg" width={300} /></PrefRow>
        <PrefRow label="Signing Key" setting="Signing Key" hint="Key ID or fingerprint that Git receives through -S / user.signingkey. Leave blank to use Git's default key."><TextPref value={prefs.signingKey} onCommit={(v) => void save({ signingKey: v.trim() })} placeholder="e.g. 3AA5C34371567BD2" width={360} mono /></PrefRow>
        <PrefRow label="GPG-sign new commits" setting="GPG-sign new commits" hint="Turn on -S for commits created in the commit form. If signing cannot complete (missing key or passphrase), the commit stops and staged changes remain."><CheckPref checked={prefs.signCommitsDefault} onChange={(v) => void save({ signCommitsDefault: v })} /></PrefRow>
        <PrefRow label="GPG-sign annotated tags" hint="Annotated tags created in AtlasGit are GPG-signed unless you turn this off."><CheckPref checked={prefs.signTagsDefault} onChange={(v) => void save({ signTagsDefault: v })} /></PrefRow>
        <PrefRow label="Create signing key" setting="Create signing key" hint="Creates a signing key for the active profile; when GnuPG is missing, AtlasGit explains how to install it.">
          <button className="btn primary sm" onClick={() => void generate()}><ShieldCheck size={13} /> Generate new GPG key…</button>
          {gpgResult && <pre className="pref-result u-ws-pre-wrap u-select-text">{gpgResult}</pre>}
        </PrefRow>
      </Group>
      <div className="notice"><AlertTriangle size={14} /><span>GPG signing depends on a working <code>gpg</code> executable and a secret key. This environment may not have Gpg4win installed; signing errors are surfaced verbatim from Git/GPG rather than silently skipped. SSH signing can be configured directly in Git config today; the UI currently manages OpenPGP signing only.</span></div>
    </>
  );
}

// ======================= GitFlow, Hooks & LFS =======================
function GitExtrasSection() {
  const s = useApp();
  const tab = s.tabs.find((t) => t.id === s.activeTabId);
  const repoPath = tab?.kind === 'repo' ? tab.repoPath ?? '' : '';
  const snap = repoPath ? s.repoStates[repoPath] : undefined;
  const [cfg, setCfg] = useState<GitflowConfig>({ ...DEFAULT_GITFLOW });
  const [gfInitialized, setGfInitialized] = useState(false);
  const [gfBusy, setGfBusy] = useState('');
  const [gfLoaded, setGfLoaded] = useState(false);
  const [hooks, setHooks] = useState<HookInfo[]>([]);
  const [lfsOutput, setLfsOutput] = useState('');

  const loadGf = useCallback(async (): Promise<void> => {
    if (!repoPath) return;
    try { const st = await window.atlas.git.invoke(repoPath, 'getGitflow', undefined); setCfg(st.config); setGfInitialized(st.initialized); }
    catch { /* ignore */ } finally { setGfLoaded(true); }
  }, [repoPath]);
  const loadHooks = useCallback(async (): Promise<void> => {
    if (!repoPath) return;
    try { setHooks(await window.atlas.git.invoke(repoPath, 'getHooks', undefined)); } catch { setHooks([]); }
  }, [repoPath]);
  useEffect(() => { setGfLoaded(false); void loadGf(); void loadHooks(); setLfsOutput(''); }, [repoPath, loadGf, loadHooks]);

  const setC = <K extends keyof GitflowConfig>(k: K, v: GitflowConfig[K]): void => setCfg((c) => ({ ...c, [k]: v }));

  const createHook = async (): Promise<void> => {
    if (!repoPath) return;
    const names = ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-push', 'pre-rebase', 'post-checkout', 'post-merge', 'post-rewrite', 'applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-merge-commit', 'post-receive', 'update', 'reference-transaction', 'pre-auto-gc'];
    const v = await s.openForm({
      title: 'Create or Replace Git Hook', submitLabel: 'Save hook', size: 'md',
      description: 'Writes an executable hook script into the repository hooks directory. Hooks run automatically on the matching Git operation. Keep them fast and non-interactive; failures block the Git operation and are shown in AtlasGit.',
      fields: [
        { name: 'name', label: 'Hook', type: 'select', value: 'pre-commit', options: names.map((n) => ({ label: n, value: n })) },
        { name: 'content', label: 'Hook script', type: 'textarea', rows: 7, value: '#!/bin/sh\n# Example: prevent commits with TODO markers in staged files\nexit 0\n', required: true },
        { name: 'overwrite', label: 'Overwrite if this hook already exists', type: 'checkbox', value: true },
      ],
      onSubmit: async (val) => { setHooks(await window.atlas.git.invoke(repoPath, 'createHook', { name: String(val.name), content: String(val.content), overwrite: Boolean(val.overwrite) })); s.toast('success', 'Hook saved', String(val.name)); },
    }).catch(() => null);
    void v;
  };

  if (!repoPath || !snap) {
    return (
      <>
        <h2>GitFlow, Hooks &amp; LFS</h2>
        <p className="pref-sub">Repository-specific Git workflow features.</p>
        <div className="empty-state"><div className="es-icon"><GitFork size={22} /></div><h3>Open a repository</h3><p>Gitflow configuration, hook scripts and Git LFS tracking are stored inside each repository. Open a repository tab, then return to this page.</p><button className="btn primary" onClick={() => { s.setPreferencesOpen(false); void s.openRepoDialog(); }}><FolderOpen size={14} /> Open Repository…</button></div>
      </>
    );
  }

  return (
    <>
      <h2>GitFlow, Hooks &amp; LFS</h2>
      <p className="pref-sub">Settings for the active repository <b>{snap.name}</b> (<code>{shortSha(snap.head.sha) || 'unborn'}</code>, branch {snap.head.branch ?? 'detached/unborn'}).</p>
      <Group title="Gitflow Configuration">
        <div className="notice u-mb-8"><GitFork size={14} /><span>Status: {gfInitialized ? <b className="success-text">Initialized</b> : <b className="warning-text">Not initialized</b>}. Gitflow configuration is stored in the repository's local Git config. Start, finish and abort workflows from the Gitflow dialog (Branch menu ▸ Gitflow… or Command Palette).</span></div>
        <div className="field-grid u-p-4-0-8">
          <Field label="Main branch"><input className="input" value={cfg.main} onChange={(e) => setC('main', e.target.value)} /></Field>
          <Field label="Develop branch"><input className="input" value={cfg.develop} onChange={(e) => setC('develop', e.target.value)} /></Field>
          <Field label="Feature prefix"><input className="input" value={cfg.featurePrefix} onChange={(e) => setC('featurePrefix', e.target.value)} /></Field>
          <Field label="Release prefix"><input className="input" value={cfg.releasePrefix} onChange={(e) => setC('releasePrefix', e.target.value)} /></Field>
          <Field label="Hotfix prefix"><input className="input" value={cfg.hotfixPrefix} onChange={(e) => setC('hotfixPrefix', e.target.value)} /></Field>
          <Field label="Version tag prefix"><input className="input" value={cfg.versionTagPrefix} onChange={(e) => setC('versionTagPrefix', e.target.value)} /></Field>
          <Field label="Tag message template" hint="Use {version} as a placeholder." className="span2"><input className="input" value={cfg.tagMessage} onChange={(e) => setC('tagMessage', e.target.value)} /></Field>
          <div className="stack sm"><CheckPref label="Rebase feature onto develop when finishing" checked={cfg.rebaseFeatureOnDevelop} onChange={(v) => setC('rebaseFeatureOnDevelop', v)} /><CheckPref label="Refresh submodules after Gitflow actions" checked={cfg.keepSubmodulesUpToDate} onChange={(v) => setC('keepSubmodulesUpToDate', v)} /></div>
        </div>
        <div className="row">
          <button className="btn primary sm" disabled={!gfLoaded || gfBusy !== ''} onClick={async () => { setGfBusy('save'); try { await window.atlas.git.invoke(repoPath, 'saveGitflow', { config: cfg }); s.toast('success', 'Gitflow configuration saved'); await loadGf(); } catch (err) { s.toast('error', 'Save failed', errMsg(err)); } finally { setGfBusy(''); } }}><Check size={13} /> Save configuration</button>
          <button className="btn sm" disabled={gfBusy !== ''} onClick={async () => { setGfBusy('init'); try { await s.git(repoPath, 'initGitflow', { config: cfg }, { silent: true }); s.toast('success', gfInitialized ? 'Gitflow configuration applied' : 'Gitflow initialized', `Main: ${cfg.main} · Develop: ${cfg.develop}`); await loadGf(); } catch (err) { s.toast('error', 'Gitflow init failed', errMsg(err)); } finally { setGfBusy(''); } }}><Play size={13} /> {gfInitialized ? 'Apply / ensure develop branch' : 'Initialize Gitflow'}</button>
          <button className="btn sm" onClick={() => s.openCustomModal('gitflow')}><GitFork size={13} /> Open Gitflow workflows…</button>
        </div>
      </Group>
      <Group title="Git Hooks">
        <div className="row u-mb-8"><button className="btn primary sm" onClick={() => void createHook()}><Plus size={13} /> Create / edit hook…</button><button className="btn sm" onClick={() => void loadHooks()}><RefreshCw size={13} /> Refresh</button><span className="field-hint">Hooks directory: <code>{snap.hooksPath}</code>. Active hooks run on every matching Git operation from AtlasGit and the command line.</span></div>
        {hooks.length === 0 ? <div className="field-hint">No hook scripts or sample hooks were found in this repository.</div> : (
          <div className="u-border-1-solid-border u-radius-8 u-ov-hidden">
            {hooks.map((h) => (
              <div key={h.name} className="list-row u-p-8-10 u-m-0 u-ai-center">
                <span className={`badge ${h.enabled ? 'green' : ''}`}>{h.enabled ? 'active' : 'sample'}</span>
                <div className="lrm"><div className="lrt mono u-fs-12">{h.name}</div><div className="lrs">{h.path}</div></div>
                <button className="mini-btn" onClick={async () => { await window.atlas.app.clipboardWrite(h.path); s.toast('success', 'Copied hook path', h.path); }}><Copy size={12} /> Copy path</button>
              </div>
            ))}
          </div>
        )}
        <div className="field-hint u-mt-8">AtlasGit runs hooks through the configured Git executable, so normal hook behaviour and exit codes apply. Commit and tag operations show hook errors verbatim; the commit form also offers an explicit “Skip Git hooks” option when you really need it.</div>
      </Group>
      <Group title="Git LFS">
        <div className="row wrap u-mb-8">
          <span className={`badge ${snap.lfs.available ? 'green' : 'red'}`}>{snap.lfs.available ? `git-lfs available ${snap.lfs.version ? `(${snap.lfs.version.replace(/^git-lfs\//, '')})` : ''}` : 'git-lfs not available'}</span>
          <span className={`badge ${snap.lfs.installed ? 'green' : ''}`}>{snap.lfs.installed ? 'LFS filters configured' : 'LFS filters not configured in this repo'}</span>
        </div>
        <div className="row wrap u-mb-8">
          <button className="btn primary sm" disabled={!snap.lfs.available} onClick={async () => { try { const res = await s.git(repoPath, 'lfsAction', { action: 'install' }, { silent: true }); setLfsOutput(res.output || 'Git LFS initialized.'); s.toast('success', 'Git LFS installed locally'); } catch (err) { s.toast('error', 'LFS install failed', errMsg(err)); } }}><Download size={13} /> Install Git LFS locally</button>
          <button className="btn sm" disabled={!snap.lfs.available} onClick={async () => { const v = await s.openForm({ title: 'Track patterns with Git LFS', submitLabel: 'Track patterns', size: 'sm', description: 'Adds patterns to .gitattributes (e.g. *.psd, *.zip, assets/**). Existing filters are kept.', fields: [{ name: 'patterns', label: 'Patterns (comma or newline separated)', type: 'textarea', rows: 2, placeholder: '*.psd, *.bin', required: true }], onSubmit: async (val) => { const pats = String(val.patterns).split(/[\n,]+/).map((x) => x.trim()).filter(Boolean); if (!pats.length) throw new Error('Enter at least one pattern.'); const res = await s.git(repoPath, 'lfsAction', { action: 'track', patterns: pats }, { silent: true }); setLfsOutput(res.output); s.toast('success', 'Patterns tracked by Git LFS', pats.join(', ')); } }).catch(() => null); void v; }}><Plus size={13} /> Track patterns…</button>
          <button className="btn sm" disabled={!snap.lfs.available} onClick={async () => { const v = await s.openForm({ title: 'Stop tracking patterns with Git LFS', submitLabel: 'Untrack', size: 'sm', fields: [{ name: 'patterns', label: 'Patterns', type: 'textarea', rows: 2, placeholder: '*.psd', required: true }], onSubmit: async (val) => { const pats = String(val.patterns).split(/[\n,]+/).map((x) => x.trim()).filter(Boolean); const res = await s.git(repoPath, 'lfsAction', { action: 'untrack', patterns: pats }, { silent: true }); setLfsOutput(res.output); s.toast('success', 'Stopped tracking patterns'); } }).catch(() => null); void v; }}><X size={13} /> Untrack patterns…</button>
          <button className="btn sm" disabled={!snap.lfs.available} onClick={async () => { try { const res = await s.git(repoPath, 'lfsAction', { action: 'list' }, { silent: true }); const files = (res as unknown as { files?: { path: string; oid: string; status: string }[] }).files ?? []; setLfsOutput(res.output); showInfoModal('Git LFS tracked files', files.length ? files.map((f) => `${f.status === 'downloaded' ? '●' : '○'} ${f.path}  ${f.oid.slice(0, 12)}  [${f.status}]`).join('\n') : 'No LFS files are currently tracked in this repository.'); } catch (err) { s.toast('error', 'LFS list failed', errMsg(err)); } }}><FolderGit2 size={13} /> List LFS files</button>
          <button className="btn sm" disabled={!snap.lfs.available} onClick={async () => { try { const res = await s.git(repoPath, 'lfsAction', { action: 'pull' }, { silent: true }); setLfsOutput(res.output); s.toast('success', 'LFS pull complete'); } catch (err) { s.toast('error', 'LFS pull failed', errMsg(err)); } }}><ArrowDownIcon /> Pull LFS objects</button>
        </div>
        {!snap.lfs.available && <div className="notice warn"><AlertTriangle size={14} /><span>Git LFS is not available through the configured Git executable. Install Git LFS (git lfs install) and reopen the repository.</span></div>}
        {lfsOutput && <pre className="pref-result u-ws-pre-wrap u-max-h-150 u-ov-auto u-select-text">{lfsOutput}</pre>}
        <div className="field-hint u-mt-8">LFS operations run real <code>git lfs</code> commands. Network pulls/fetches use your Git LFS credentials; progress and errors come directly from Git LFS.</div>
      </Group>
    </>
  );
}
function ArrowDownIcon() { return <Download size={13} />; }

// ======================= Shortcuts =======================
function ShortcutsSection() {
  const { prefs, save } = usePrefCtx();
  const [bindings, setBindings] = useState<Record<string, string>>({ ...DEFAULT_SHORTCUTS, ...prefs.shortcuts });
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState(false);

  const normalized = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const [id, keys] of Object.entries(bindings)) {
      const k = keys.trim().toLowerCase().replace(/\s+/g, '');
      if (!k) continue;
      map.set(k, [...(map.get(k) ?? []), id]);
    }
    return map;
  }, [bindings]);
  const conflictIds = useMemo(() => {
    const out = new Set<string>();
    for (const ids of normalized.values()) if (ids.length > 1) ids.forEach((id) => out.add(id));
    return out;
  }, [normalized]);
  const conflictList = [...normalized.entries()].filter(([, ids]) => ids.length > 1).map(([key, ids]) => `${shortcutLabel(key)} is assigned to: ${ids.map((id) => COMMANDS.find((c) => c.id === id)?.title ?? id).join(', ')}`);

  const shown = COMMANDS.filter((c) => !filter.trim() || `${c.title} ${c.category} ${bindings[c.id] ?? ''}`.toLowerCase().includes(filter.trim().toLowerCase()));

  const doSave = async (): Promise<void> => {
    if (conflictList.length > 0) { useApp.getState().toast('warning', 'Resolve shortcut conflicts first', conflictList[0]); return; }
    setSaving(true);
    const clean: Record<string, string> = {};
    for (const [id, keys] of Object.entries(bindings)) if (keys.trim()) clean[id] = keys.trim();
    try { await save({ shortcuts: clean }, 'Keyboard shortcuts saved'); } finally { setSaving(false); }
  };

  return (
    <>
      <h2>Shortcut reference</h2>
      <p className="pref-sub">Every command can be triggered from the keyboard or the Command Palette (Ctrl+P). Edit a binding using Ctrl, Shift, Alt and a key (for example <code>Ctrl+Shift+P</code>). Leave a field empty to unbind it. Conflicts are detected live — duplicate bindings cannot be saved.</p>
      {conflictList.length > 0 && <div className="modal-error u-mb-10"><b>Shortcut conflicts detected:</b>{'\n'}{conflictList.join('\n')}</div>}
      <div className="row u-mb-10">
        <div className="commit-search u-flex-1 u-max-w-380 u-h-31"><Search size={13} color="var(--text-4)" /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter commands or shortcuts…" className="u-w-100pct" /></div>
        <span className="grow" />
        <button className="btn sm" onClick={() => setBindings({ ...DEFAULT_SHORTCUTS })}><RefreshCw size={13} /> Reset to defaults</button>
        <button className="btn primary sm" disabled={saving || conflictList.length > 0} onClick={() => void doSave()}>{saving ? <Spinner size={13} /> : <Check size={13} />} Save shortcuts</button>
      </div>
      <div className="u-border-1-solid-border u-radius-8 u-ov-hidden u-bg-bg-panel">
        {shown.map((cmd) => (
          <div key={cmd.id} className="shortcut-row u-p-7-10 u-grid-cols-1fr-190">
            <div className="row u-gap-8"><span className="u-color-text-3 u-d-inline-flex">{cmd.icon}</span><div><div className="sr-title">{cmd.title}</div><div className="sr-cat">{cmd.category}</div></div></div>
            <input
              className={`input sm mono ${conflictIds.has(cmd.id) ? 'conflict' : ''} u-font-mono u-fs-11-5`}
              value={bindings[cmd.id] ?? ''}
              placeholder="Not bound"
              onChange={(e) => setBindings((cur) => ({ ...cur, [cmd.id]: e.target.value }))}
            />
          </div>
        ))}
        {shown.length === 0 && <div className="left-empty u-p-16">No commands match “{filter}”.</div>}
      </div>
      <div className="field-hint u-mt-8">Shortcuts apply globally when focus is not inside a text field. Inside editors and text inputs, typing takes priority except for Command Palette (Ctrl+P), Preferences, Open/Clone/Init and Save (Ctrl+S in the editor).</div>
    </>
  );
}

// ======================= Team server quick settings =======================
function TeamServerSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const [url, setUrl] = useState(prefs.teamServerUrl || 'http://127.0.0.1:4620');
  const connected = Boolean(s.bootInfo?.teamConnected);
  return (
    <>
      <h2>Team Server</h2>
      <p className="pref-sub">The optional, self-hosted team backend provides shared repo groups, Team Radar, member activity, OIDC/SAML SSO, AI policies, audit logs, analytics and the internal software directory. The desktop client is fully functional without it.</p>
      <Group title="Connection">
        <PrefRow label="Team server URL" hint="Your self-hosted AtlasGit server, for example http://127.0.0.1:4620 for the bundled server (npm run server).">
          <div className="row"><TextPref value={url} onCommit={(v) => setUrl(v)} placeholder="http://127.0.0.1:4620" width={340} /><button className="btn primary sm" onClick={async () => { try { await window.atlas.team.invoke('configure', { serverUrl: url.trim() }); await save({ teamServerUrl: url.trim() }); s.toast('success', 'Team server URL saved', url.trim() || 'Cleared'); } catch (err) { s.toast('error', 'Could not save team server', errMsg(err)); } }}>Save server URL</button></div>
        </PrefRow>
        <PrefRow label="Session status">
          <div className="row"><span className={`badge ${connected ? 'green' : ''}`}>{connected ? 'Signed in to team server' : 'Not signed in'}</span><button className="btn sm" onClick={() => { s.setPreferencesOpen(false); s.newTab('team'); }}><Users size={13} /> Open Team &amp; Organization</button></div>
        </PrefRow>
        <PrefRow label="Auto-publish team activity" hint="When connected to a team server, publish the active repository, branch and modified file paths after Git operations so teammates can see activity and detect overlapping work."><CheckPref checked={prefs.teamAutoPublish} onChange={(v) => void save({ teamAutoPublish: v })} /></PrefRow>
      </Group>
      <div className="notice"><Server size={15} /><span>Start the bundled server from the project directory with <code>npm run server</code>. Accounts, passwords and organization data are stored only in your server's SQLite database. No AtlasGit vendor account, subscription or external cloud service is involved.</span></div>
    </>
  );
}

// ======================= Logs & Support =======================
function LogsSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const [level, setLevel] = useState<'all' | 'error' | 'warn' | 'info'>('all');
  const [filter, setFilter] = useState('');
  const logs = s.logs;
  const shown = [...logs].reverse().filter((l) => (level === 'all' || l.level === level) && (!filter.trim() || `${l.scope} ${l.message} ${l.detail ?? ''}`.toLowerCase().includes(filter.trim().toLowerCase()))).slice(0, 300);
  return (
    <>
      <h2>Logs &amp; Support</h2>
      <p className="pref-sub">Activity logs, error diagnostics and privacy controls. Logs are stored locally and are only shared when you explicitly export a diagnostics file.</p>
      <Group title="Privacy & consent">
        <PrefRow label="Crash Reporting & Telemetry" setting="Crash Reporting & Telemetry" hint="AtlasGit contains no automatic upload pipeline. This opt-in flag records your consent for future crash reporting; nothing is uploaded without an explicit export or action you initiate. Diagnostics export includes versions, paths and recent logs.">
          <div className="stack sm"><CheckPref label="I consent to opt-in crash reporting (manual export only; no automatic upload)" checked={prefs.crashReportingConsent} onChange={(v) => void save({ crashReportingConsent: v })} /><CheckPref label="Enable telemetry (currently unused — no telemetry is sent by this open-source build)" checked={prefs.telemetryEnabled} onChange={(v) => void save({ telemetryEnabled: v })} /></div>
        </PrefRow>
        <PrefRow label="Detailed activity logging" hint="Adds informational entries, including successful operations, to the activity log."><CheckPref checked={prefs.extendedLogging} onChange={(v) => void save({ extendedLogging: v })} /></PrefRow>
      </Group>
      <Group title="Activity Logs">
        <div className="row wrap u-mb-8">
          <div className="segmented">{(['all', 'error', 'warn', 'info'] as const).map((l) => <button key={l} className={level === l ? 'active' : ''} onClick={() => setLevel(l)}>{l === 'all' ? 'All' : l === 'error' ? 'Errors' : l === 'warn' ? 'Warnings' : 'Info'}</button>)}</div>
          <div className="commit-search u-flex-1 u-max-w-300 u-h-29"><Search size={12} color="var(--text-4)" /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter logs by scope, message or detail…" className="u-w-100pct" /></div>
          <span className="grow" />
          <button className="mini-btn" onClick={() => void s.refreshLogs()}><RefreshCw size={12} /> Refresh</button>
          <button className="mini-btn danger" onClick={async () => { const ok = await s.confirmDialog({ title: 'Clear activity logs?', danger: true, confirmLabel: 'Clear logs', message: 'Removes all in-memory and on-disk log entries. Export diagnostics first if you need them for support.', onConfirm: async () => { await window.atlas.app.clearLogs(); useApp.setState({ logs: [] }); } }); void ok; }}><Trash2 size={12} /> Clear logs</button>
        </div>
        <div className="u-border-1-solid-border u-radius-8 u-ov-auto u-max-h-430 u-bg-bg-panel">
          {shown.length === 0 ? <div className="left-empty u-p-18 u-text-center">{logs.length === 0 ? 'No log entries recorded yet in this session. Warnings and errors are logged automatically; enable Detailed activity logging for info entries.' : 'No log entries match the current filter.'}</div> : (
            <table className="log-table">
              <tbody>
                {shown.map((l, i) => (
                  <tr key={`${l.ts}-${i}`}>
                    <td className="lt-time">{formatDate(l.ts, prefs.dateTimeFormat)}</td>
                    <td className={`lt-level ${l.level}`}>{l.level}</td>
                    <td className="u-w-90 u-color-text-3">{l.scope}</td>
                    <td className="lt-msg">{l.message}{l.detail && <div className="lt-detail">{l.detail.length > 2000 ? `${l.detail.slice(0, 2000)}…` : l.detail}</div>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Group>
      <Group title="Diagnostics & support">
        <PrefRow label="Export Diagnostics" setting="Export Diagnostics" hint="Saves a JSON file with app version, Tauri/WebView2 details, platform, Git version, data directory, repository count and recent logs. No credentials, tokens or API keys are included.">
          <div className="row"><button className="btn primary sm" onClick={async () => { const p = await window.atlas.app.exportDiagnostics(); if (p) s.toast('success', 'Diagnostics exported', p); }}><Download size={13} /> Export diagnostics bundle…</button><button className="btn sm" onClick={() => { void window.atlas.app.openPath(s.bootInfo?.logsDir ?? ''); }}><FolderOpen size={13} /> Open logs folder</button></div>
        </PrefRow>
        <PrefRow label="Log file location"><div className="mono u-fs-11-5 u-color-text-2 u-select-text u-wb-break-all">{s.bootInfo?.logsDir}\atlasgit.log</div></PrefRow>
      </Group>
    </>
  );
}

// ======================= About =======================
function AboutSection() {
  const { prefs, save } = usePrefCtx();
  const s = useApp();
  const boot = s.bootInfo;
  return (
    <>
      <h2>About AtlasGit</h2>
      <p className="pref-sub">AtlasGit {boot?.appVersion ?? '2.1.0'} · open-source visual Git desktop client · MIT License. Independent project: not affiliated with, sponsored by, or endorsed by any other Git client or hosting vendor.</p>
      <div className="card u-max-w-760">
        <div className="row u-ai-flex-start u-gap-14">
          <BrandMark size={44} />
          <div className="grow">
            <h3 className="u-fs-17 u-mb-4">AtlasGit Desktop</h3>
            <div className="u-color-text-3 u-fs-12-5 u-lh-1-6">A complete visual Git client with real Git execution, no accounts and no subscriptions. Built with Rust, Tauri 2, React and TypeScript, with an optional self-hosted Node/SQLite team server.</div>
          </div>
        </div>
        <div className="kv-grid u-grid-cols-150-1fr u-mt-14">
          <div className="kv-label">Version</div><div>{boot?.appVersion ?? '2.1.0'}</div>
          <div className="kv-label">License</div><div>MIT (open source)</div>
          <div className="kv-label">Git executable</div><div className="mono u-fs-11-5">{boot?.gitPath ?? 'git'} — {boot?.gitVersion || 'not detected'}</div>
          <div className="kv-label">Platform</div><div>{boot?.platform} · Tauri 2 · {navigator.userAgent.includes('Edg/') ? 'WebView2' : 'WebView'}</div>
          <div className="kv-label">Data folder</div><div className="mono u-fs-11 u-select-text u-wb-break-all">{boot?.dataDir}</div>
        </div>
        <div className="row wrap u-mt-14 u-gap-6">
          <button className="btn primary sm" onClick={() => { s.setPreferencesOpen(false); s.newTab('release-notes', { title: 'About AtlasGit' }); }}><Info size={13} /> Open About &amp; Release Notes tab</button>
          <button className="btn sponsor-btn sm" onClick={() => openSponsorLink((message) => s.toast('error', 'Could not open GitHub Sponsors', message))}><Heart size={13} /> Sponsor AtlasGit</button>
          <button className="btn sm" onClick={() => { void window.atlas.app.openPath(boot?.dataDir ?? ''); }}><FolderOpen size={13} /> Open data folder</button>
          <button className="btn sm" onClick={() => { s.setPreferencesOpen(false); s.newTab('radar'); }}><Radar size={13} /> Radar</button>
        </div>
        <div className="field-hint u-mt-8">AtlasGit is free and maintained by one independent developer. If it helps your work, sponsoring its maintenance keeps Windows and Linux builds coming and funds a future Mac build machine. Thank you.</div>
      </div>
      <Group title={t('Developer profile & contact links')}>
        <PrefRow label={t('Developer name')} hint="Displayed on the About page as the project creator."><TextPref value={prefs.developerName || 'Rajat Malik'} onCommit={(v) => void save({ developerName: v.trim() }, t('Developer & Contact links saved'))} width={260} /></PrefRow>
        <PrefRow label={t('Developer role')}><TextPref value={prefs.developerRole || ''} onCommit={(v) => void save({ developerRole: v.trim() }, t('Developer & Contact links saved'))} width={320} /></PrefRow>
        <PrefRow label={t('Website URL')} hint="Portfolio or personal site linked from the About page."><TextPref value={prefs.developerWebsite || ''} onCommit={(v) => void save({ developerWebsite: v.trim() }, t('Developer & Contact links saved'))} placeholder="https://your-website.example" width={380} /></PrefRow>
        <PrefRow label={t('Contact / hire email')} hint="Used by the About page query form (mailto) and the Hire me button."><TextPref value={prefs.developerEmail || ''} onCommit={(v) => void save({ developerEmail: v.trim() }, t('Developer & Contact links saved'))} placeholder="you@example.com" width={300} /></PrefRow>
        <PrefRow label={t('Hire / freelance URL')} hint="Optional booking or hire page; when blank, Hire me falls back to email or website."><TextPref value={prefs.developerHireUrl || ''} onCommit={(v) => void save({ developerHireUrl: v.trim() }, t('Developer & Contact links saved'))} placeholder="https://calendly.com/… or https://your-site/hire" width={380} /></PrefRow>
        <PrefRow label={t('Contact form URL')} hint="Optional contact page opened by Send a query; otherwise email or website is used."><TextPref value={prefs.developerContactUrl || ''} onCommit={(v) => void save({ developerContactUrl: v.trim() }, t('Developer & Contact links saved'))} placeholder="https://your-site/contact" width={380} /></PrefRow>
        <PrefRow label={t('GitHub profile URL')}><TextPref value={prefs.developerGitHub || ''} onCommit={(v) => void save({ developerGitHub: v.trim() }, t('Developer & Contact links saved'))} placeholder="https://github.com/malikrajat" width={380} /></PrefRow>
      </Group>
      <div className="notice u-mt-14 u-max-w-760"><BookOpen size={15} /><span>The project <code>docs/</code> directory contains the architecture, honest independent design and provenance record, legal-review gate, capabilities, Git operations reference, integration notes, AI feature documentation, UI component inventory, testing strategy, known limitations and the security audit. Feature statuses reflect real implementation and testing — nothing is marked verified without a tested workflow.</span></div>
    </>
  );
}

