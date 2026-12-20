import { useEffect, useMemo, useRef, useState } from 'react';
import { Command, Search, CornerDownLeft, ArrowUp, ArrowDown } from 'lucide-react';
import { useApp } from '../store';
import { COMMANDS, runCommand, shortcutFor, shortcutLabel, type CommandDef } from '../commands';
import { activeRepo } from '../actions';
import { t } from '../i18n';
import { APP_CONFIG } from '../../shared/config';

export function CommandPalette() {
  const open = useApp((s) => s.commandPaletteOpen);
  const setOpen = useApp((s) => s.setCommandPalette);
  const shortcuts = useApp((s) => s.prefs.shortcuts);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem(APP_CONFIG.storageKeys.recentCommands) ?? '[]') as string[]; } catch { return []; }
  });
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery(''); setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      const recentCmds = recent.map((id) => COMMANDS.find((c) => c.id === id)).filter(Boolean) as CommandDef[];
      const rest = COMMANDS.filter((c) => !recent.includes(c.id));
      return [...recentCmds, ...rest];
    }
    return COMMANDS.map((c) => {
      const title = t(c.title);
      const hay = `${title} ${c.title} ${c.category} ${c.keywords ?? ''} ${shortcutFor(c.id)}`.toLowerCase();
      if (!hay.includes(q)) return null;
      const idx = title.toLowerCase().indexOf(q);
      return { c, score: idx === 0 ? 0 : idx >= 0 ? 1 : 2 };
    }).filter(Boolean).sort((a, b) => (a as { score: number }).score - (b as { score: number }).score).map((x) => (x as { c: CommandDef }).c);
  }, [query, recent]);

  useEffect(() => { if (active >= filtered.length) setActive(Math.max(0, filtered.length - 1)); }, [filtered.length, active]);

  useEffect(() => {
    const el = listRef.current?.querySelector('.cmd-item.active') as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  }, [active, filtered]);

  if (!open) return null;

  const execute = async (cmd: CommandDef): Promise<void> => {
    const next = [cmd.id, ...recent.filter((id) => id !== cmd.id)].slice(0, 8);
    setRecent(next);
    try { localStorage.setItem(APP_CONFIG.storageKeys.recentCommands, JSON.stringify(next)); } catch { /* ignore */ }
    setOpen(false);
    await runCommand(cmd);
  };

  const hasRepo = Boolean(activeRepo());
  let lastCategory = '';

  return (
    <div className="cmd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="cmd-palette fade-in" role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="cmd-input-wrap">
          <Search size={18} color="var(--text-3)" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActive(0); }}
            placeholder="Type an action or keyword (try: open repository, branch, rebase, AI)…"
            onKeyDown={(e) => {
              if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
              else if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => filtered.length ? (i + 1) % filtered.length : 0); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => filtered.length ? (i - 1 + filtered.length) % filtered.length : 0); }
              else if (e.key === 'Enter') { e.preventDefault(); const cmd = filtered[active]; if (cmd) void execute(cmd); }
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <div className="cmd-list" ref={listRef}>
          {filtered.length === 0 && <div className="left-empty u-p-24 u-text-center">No commands match “{query}”.</div>}
          {filtered.map((cmd, i) => {
            const showCategory = query.trim() === '' && (i === 0 || filtered[i - 1].category !== cmd.category);
            const keys = shortcutFor(cmd.id);
            const blocked = Boolean(cmd.requiresRepo && !hasRepo);
            return (
              <div key={cmd.id}>
                {showCategory && <div className="cmd-group-label">{i === 0 && recent.includes(cmd.id) ? 'Recent' : cmd.category}</div>}
                <button
                  className={`cmd-item ${i === active ? 'active' : ''}`}
                  style={blocked ? { opacity: 0.55 } : undefined}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => void execute(cmd)}
                >
                  <span className="ci-icon">{cmd.icon}</span>
                  <span className="ci-name">{t(cmd.title)}</span>
                  {cmd.category !== 'Application' && <span className="ci-sub">{t(cmd.category)}</span>}
                  {blocked && <span className="badge">needs repo</span>}
                  {keys && <span className="kbd">{shortcutLabel(keys)}</span>}
                </button>
              </div>
            );
          })}
        </div>
        <div className="cmd-foot">
          <span><ArrowUp size={11} /><ArrowDown size={11} /> Navigate</span>
          <span><CornerDownLeft size={11} /> Run command</span>
          <span><Command size={11} /> {COMMANDS.length} commands</span>
          <span className="grow" />
          <span>{Object.keys(shortcuts).length} shortcuts · {t('Preferences')} ▸ {t('Shortcuts')}</span>
        </div>
      </div>
    </div>
  );
}
