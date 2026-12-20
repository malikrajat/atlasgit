import { useEffect, useMemo, useRef } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { Boxes, CircleStop, Plus, RotateCcw, SquareTerminal, Trash2, X, Zap } from 'lucide-react';
import { useApp } from '../store';
import { openTerminalTab } from '../actions';
import { APP_CONFIG } from '../../shared/config';

/** Derive the terminal palette from the centralized CSS theme tokens. */
function readThemeColor(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function terminalTheme(): Record<string, string> {
  return {
    background: readThemeColor('--bg-app', '#0c111b'),
    foreground: readThemeColor('--text', '#e8eef9'),
    cursor: readThemeColor('--accent', '#35c2a1'),
    cursorAccent: readThemeColor('--bg-app', '#0c111b'),
    selectionBackground: readThemeColor('--bg-selected', '#203a62'),
    black: readThemeColor('--bg-root', '#080c14'),
    red: readThemeColor('--danger', '#ff6b7a'),
    green: readThemeColor('--success', '#3ddc97'),
    yellow: readThemeColor('--warning', '#f0b35a'),
    blue: readThemeColor('--accent', '#35c2a1'),
    magenta: readThemeColor('--purple', '#a98bff'),
    cyan: readThemeColor('--info', '#4cc9f0'),
    white: readThemeColor('--text', '#e8eef9'),
    brightBlack: readThemeColor('--text-4', '#5b6982'),
    brightRed: readThemeColor('--danger', '#ff6b7a'),
    brightGreen: readThemeColor('--success', '#3ddc97'),
    brightYellow: readThemeColor('--warning', '#f0b35a'),
    brightBlue: readThemeColor('--accent', '#35c2a1'),
    brightMagenta: readThemeColor('--purple', '#a98bff'),
    brightCyan: readThemeColor('--info', '#4cc9f0'),
    brightWhite: readThemeColor('--text', '#e8eef9'),
  };
}

function XTermView({ sessionId }: { sessionId: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const termRef = useRef<XTerm | null>(null);
  const fitRef = useRef<FitAddon | null>(null);
  const monoFont = useApp((s) => s.prefs.monoFont);
  const terminalFontSize = useApp((s) => s.prefs.terminalFontSize);
  const themeKey = useApp((s) => `${s.prefs.theme}|${s.prefs.customAccent}|${s.prefs.customBackground}`);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const prefs = useApp.getState().prefs;
    let disposed = false;
    let fitTimer = 0;
    const term = new XTerm({
      fontFamily: prefs.monoFont,
      fontSize: prefs.terminalFontSize || 13,
      cursorBlink: false,
      convertEol: false,
      scrollback: APP_CONFIG.limits.terminalScrollback,
      allowTransparency: true,
      theme: terminalTheme(),
    });
    const fit = new FitAddon();
    fitRef.current = fit;
    term.loadAddon(fit);
    term.open(host);
    termRef.current = term;
    const doFit = (): void => {
      if (disposed) return;
      try {
        fit.fit();
        void window.atlas.agents.invoke('resize', { sessionId, cols: term.cols, rows: term.rows }).catch(() => undefined);
      } catch { /* hidden host */ }
    };
    fitTimer = window.setTimeout(doFit, 30);

    const bufSub = term.onData((data) => { if (!disposed) void window.atlas.agents.invoke('write', { sessionId, data }).catch(() => undefined); });
    const offEvent = window.atlas.events.onAgentEvent((event) => {
      if (disposed || event.sessionId !== sessionId) return;
      if (event.type === 'data' && event.data) term.write(event.data);
    });
    window.atlas.agents.invoke('getBuffer', { sessionId }).then((buf) => {
      if (disposed) return;
      if (buf) term.write(buf.replace(/\r?\n/g, '\r\n'));
      term.focus();
    }).catch(() => undefined);

    const ro = new ResizeObserver(() => doFit());
    ro.observe(host);
    return () => {
      disposed = true;
      window.clearTimeout(fitTimer);
      ro.disconnect();
      bufSub.dispose();
      offEvent();
      term.dispose();
      termRef.current = null;
      fitRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  // Apply font preference changes live without recreating the terminal/PTY session.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.fontFamily = monoFont;
    term.options.fontSize = terminalFontSize || 13;
    try { fitRef.current?.fit(); } catch { /* hidden host */ }
  }, [monoFont, terminalFontSize]);

  // Keep the terminal palette in sync with the central CSS theme tokens.
  useEffect(() => {
    const term = termRef.current;
    if (!term) return;
    term.options.theme = terminalTheme();
  }, [themeKey]);

  return <div ref={hostRef} className="term-host" />;
}

export function TerminalPanel() {
  const s = useApp();
  const activeTab = s.tabs.find((t) => t.id === s.activeTabId);
  const activeRepoPath = activeTab?.kind === 'repo' ? activeTab.repoPath : undefined;

  // Each repository/worktree gets its own terminal set: plain terminal tabs run in that exact folder,
  // while agent sessions belong to their parent repo and appear when their worktree tab is active.
  const scoped = useMemo(() => {
    const all = s.agentSessions;
    if (!activeRepoPath) return all;
    const cur = activeRepoPath.toLowerCase();
    return all.filter((sess) => {
      const wt = sess.worktreePath.toLowerCase();
      const rp = sess.repoPath.toLowerCase();
      if (sess.isTerminal) return wt === cur;
      if (wt === cur || rp === cur) return true;
      return Boolean(s.repoStates[cur]?.worktrees.some((w) => w.path.toLowerCase() === wt));
    });
  }, [s.agentSessions, s.repoStates, activeRepoPath]);

  const activeId = (s.terminalSessionId && scoped.some((x) => x.id === s.terminalSessionId)) ? s.terminalSessionId : (scoped[0]?.id ?? null);
  const active = scoped.find((x) => x.id === activeId) ?? null;

  useEffect(() => {
    if (scoped.length > 0 && activeId && activeId !== s.terminalSessionId) s.setTerminal(true, activeId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scoped.map((x) => x.id).join('|'), s.terminalSessionId]);

  const startResize = (e: React.MouseEvent): void => {
    e.preventDefault();
    const startY = e.clientY; const startH = s.terminalHeight || 230;
    const move = (ev: MouseEvent): void => {
      const h = Math.max(140, Math.min(560, startH - (ev.clientY - startY)));
      useApp.setState({ terminalHeight: h });
    };
    const up = (): void => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      useApp.getState().persistLayout();
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  const control = async (action: 'stop' | 'restart', id: string): Promise<void> => {
    try {
      const res = await window.atlas.agents.invoke(action, { sessionId: id });
      s.updateAgentSession(res);
    } catch (err) {
      s.toast('error', action === 'stop' ? 'Stop failed' : 'Restart failed', (err as { message?: string })?.message ?? String(err));
    }
  };

  const closeTerminal = async (): Promise<void> => {
    if (!active) return;
    try {
      await window.atlas.agents.invoke('remove', { sessionId: active.id, force: true, deleteWorktree: false });
      s.removeAgentSession(active.id);
    } catch (err) {
      s.toast('error', 'Could not close terminal', (err as { message?: string })?.message ?? String(err));
    }
  };

  return (
    <div className="terminal-panel" style={{ height: s.terminalHeight || 230 }}>
      <div className="term-resize-handle" onMouseDown={startResize} title="Drag to resize terminal" />
      <div className="terminal-head">
        <SquareTerminal size={14} color="var(--text-3)" className="term-title-icon" />
        {scoped.length === 0 && <span className="term-title">Terminal</span>}
        {scoped.map((sess) => (
          <button key={sess.id} className={`term-tab ${sess.id === activeId ? 'active' : ''}`} onClick={() => s.setTerminal(true, sess.id)} title={sess.isTerminal ? `Terminal · ${sess.worktreePath}` : `${sess.agentLabel} · ${sess.worktreePath}`}>
            <span className={`status-dot ${sess.status}`} />
            {sess.isTerminal ? 'Terminal' : sess.branch}
            <span className="dim term-tab-agent">{sess.isTerminal ? (sess.branch || 'shell') : sess.agentLabel}</span>
          </button>
        ))}
        <span className="grow" />
        <button className="icon-btn xs" title="New terminal tab in this repository" onClick={() => void openTerminalTab(activeRepoPath)}><Plus size={14} /></button>
        <button className="icon-btn xs" title="New Agent Session (dedicated worktree)" onClick={() => s.openCustomModal('new-agent')}><Zap size={14} /></button>
        {active && (active.status === 'running' || active.status === 'starting') && (
          <button className="icon-btn xs" title={active.isTerminal ? 'Stop terminal' : `Stop ${active.branch}`} onClick={() => void control('stop', active.id)}><CircleStop size={14} /></button>
        )}
        <button className="icon-btn xs" title="Restart process" disabled={!active} onClick={() => { if (active) void control('restart', active.id); }}><RotateCcw size={13} /></button>
        {active?.isTerminal && <button className="icon-btn xs" title="Close terminal tab (stops the shell; files are untouched)" onClick={() => void closeTerminal()}><Trash2 size={13} /></button>}
        <button className="icon-btn xs" title="Hide terminal panel" onClick={() => s.setTerminal(false)}><X size={15} /></button>
      </div>
      {activeId ? (
        <div className="terminal-host" key={activeId}>
          <XTermView sessionId={activeId} />
        </div>
      ) : (
        <div className="terminal-empty">
          <Boxes size={24} />
          <div><b>No terminal open in this repository</b></div>
          <div>Open a local shell in the repository folder, or open an agent session with its own worktree. Each repository/worktree keeps its own set of terminal tabs.</div>
          <div className="row u-gap-8">
            <button className="btn primary sm" disabled={!activeRepoPath} onClick={() => void openTerminalTab(activeRepoPath)}><Plus size={13} /> New Terminal</button>
            <button className="btn sm" disabled={!activeRepoPath} onClick={() => s.openCustomModal('new-agent')}><Zap size={13} /> New Agent Session</button>
          </div>
        </div>
      )}
    </div>
  );
}
