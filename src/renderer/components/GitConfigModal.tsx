import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, FolderGit2, Globe2, Pencil, Plus, RefreshCw, Save, Search, Settings2, SquareTerminal, Trash2,
} from 'lucide-react';
import { useApp } from '../store';
import { activeRepo } from '../actions';
import { Modal, Field, Spinner } from './ui';

type ConfigEntry = { key: string; value: string; scope: string };
type Tab = 'config' | 'aliases';

function errorText(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as { message?: string; stderr?: string };
    return `${e.message ?? String(err)}${e.stderr ? `\n${e.stderr.trim()}` : ''}`;
  }
  return String(err);
}

function validConfigKey(key: string): boolean {
  const parts = key.split('.');
  if (parts.length < 2 || parts.some((part) => !part)) return false;
  const first = parts[0];
  const last = parts[parts.length - 1];
  const middle = parts.slice(1, -1);
  return /^[A-Za-z][A-Za-z0-9-]*$/.test(first)
    && /^[A-Za-z0-9-]+$/.test(last)
    && middle.every((part) => /^[A-Za-z0-9_-]+$/.test(part));
}

export function GitConfigModal({ data }: { data: Record<string, unknown> }) {
  const s = useApp();
  const repo = activeRepo();
  const repoPath = repo?.repoPath ?? '';
  const [tab, setTab] = useState<Tab>(data.tab === 'aliases' ? 'aliases' : 'config');
  const [scope, setScope] = useState<'local' | 'global'>('local');
  const [entries, setEntries] = useState<ConfigEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [editingKey, setEditingKey] = useState('');
  const [keyInput, setKeyInput] = useState('');
  const [valueInput, setValueInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(async (): Promise<void> => {
    if (!repoPath) { setEntries([]); setLoading(false); return; }
    setLoading(true);
    setError('');
    try {
      const prefix = tab === 'aliases' ? 'alias.' : undefined;
      const result = await window.atlas.git.invoke(repoPath, 'getConfig', { scope, key: prefix });
      setEntries(result);
    } catch (err) {
      setError(errorText(err));
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [repoPath, scope, tab]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setEditingKey('');
    setKeyInput('');
    setValueInput('');
    setFormError('');
    setQuery('');
  }, [tab, scope]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((entry) => `${entry.key}\n${entry.value}`.toLowerCase().includes(q));
  }, [entries, query]);

  const startEdit = (entry: ConfigEntry): void => {
    setEditingKey(entry.key);
    setKeyInput(tab === 'aliases' ? entry.key.replace(/^alias\./i, '') : entry.key);
    setValueInput(entry.value);
    setFormError('');
  };

  const resetForm = (): void => {
    setEditingKey('');
    setKeyInput('');
    setValueInput('');
    setFormError('');
  };

  const save = async (): Promise<void> => {
    setFormError('');
    const rawKey = keyInput.trim();
    if (!rawKey) { setFormError(tab === 'aliases' ? 'Enter an alias name.' : 'Enter a config key.'); return; }
    if (tab === 'aliases' && !/^[A-Za-z][A-Za-z0-9-]*$/.test(rawKey)) {
      setFormError('Alias names start with a letter and may contain letters, digits and hyphens.');
      return;
    }
    const key = tab === 'aliases' ? `alias.${rawKey}` : rawKey;
    if (!validConfigKey(key)) {
      setFormError('Use section.name or section.subsection.name, for example user.name.');
      return;
    }
    setBusy(true);
    try {
      await window.atlas.git.invoke(repoPath, 'setConfig', { scope, key, value: valueInput });
      s.toast('success', editingKey ? 'Git setting updated' : tab === 'aliases' ? 'Git alias added' : 'Git setting added', `${key} = ${valueInput}`);
      resetForm();
      await load();
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (entry: ConfigEntry): Promise<void> => {
    setError('');
    try {
      await window.atlas.git.invoke(repoPath, 'unsetConfig', { scope, key: entry.key });
      s.toast('success', tab === 'aliases' ? 'Git alias removed' : 'Git setting removed', entry.key);
      if (editingKey === entry.key) resetForm();
      await load();
    } catch (err) {
      setError(errorText(err));
    }
  };

  return (
    <Modal
      title={tab === 'aliases' ? 'Git Aliases' : 'Git Config'}
      icon={tab === 'aliases' ? <SquareTerminal size={19} color="var(--accent)" /> : <Settings2 size={19} color="var(--accent)" />}
      onClose={() => s.closeCustomModal()}
      size="lg"
      footer={<>
        <span className="dim u-fs-11-5">{tab === 'aliases' ? 'Stored as alias.* in the selected Git config scope.' : 'Stored with git config in the selected scope.'}</span>
        <span className="mf-spacer" />
        <button className="btn" onClick={() => s.closeCustomModal()}>Close</button>
      </>}
    >
      <div className="git-config-tabs" role="tablist" aria-label="Git configuration sections">
        <button role="tab" aria-selected={tab === 'config'} className={`git-config-tab ${tab === 'config' ? 'active' : ''}`} onClick={() => setTab('config')}><Settings2 size={14} /> Config</button>
        <button role="tab" aria-selected={tab === 'aliases'} className={`git-config-tab ${tab === 'aliases' ? 'active' : ''}`} onClick={() => setTab('aliases')}><SquareTerminal size={14} /> Aliases</button>
        <span className="grow" />
        <div className="segmented" role="group" aria-label="Git config scope">
          <button className={scope === 'local' ? 'active' : ''} onClick={() => setScope('local')} title="Settings stored in this repository (.git/config)"><FolderGit2 size={13} /> Local</button>
          <button className={scope === 'global' ? 'active' : ''} onClick={() => setScope('global')} title="Settings stored in your user Git config"><Globe2 size={13} /> Global</button>
        </div>
      </div>

      <div className="git-config-toolbar">
        <div className="commit-search grow">
          <Search size={13} color="var(--text-4)" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tab === 'aliases' ? 'Filter aliases' : 'Filter keys and values'} aria-label="Filter Git settings" />
        </div>
        <button className="mini-btn" onClick={() => void load()} title="Reload settings from Git"><RefreshCw size={12} className={loading ? 'spin' : ''} /> Refresh</button>
        <span className="badge">{shown.length} of {entries.length}</span>
      </div>

      {error && <div className="notice error"><AlertTriangle size={15} /><span className="u-ws-pre-wrap">{error}</span></div>}

      <div className="git-config-editor">
        <Field label={tab === 'aliases' ? 'Alias name' : 'Config key'}>
          <input
            className="input"
            value={keyInput}
            disabled={Boolean(editingKey)}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder={tab === 'aliases' ? 'co' : 'user.name'}
            aria-label={tab === 'aliases' ? 'Alias name' : 'Config key'}
          />
        </Field>
        <Field label={tab === 'aliases' ? 'Git command or !shell command' : 'Value'} className="grow">
          <input
            className="input"
            value={valueInput}
            onChange={(e) => setValueInput(e.target.value)}
            placeholder={tab === 'aliases' ? 'checkout' : 'Your name'}
            aria-label={tab === 'aliases' ? 'Alias command' : 'Config value'}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void save(); } }}
          />
        </Field>
        <div className="git-config-actions">
          <button className="btn primary sm" disabled={busy} onClick={() => void save()} title={editingKey ? 'Save this setting' : tab === 'aliases' ? 'Add this alias' : 'Add this setting'}>
            {busy ? <Spinner size={12} /> : editingKey ? <Save size={13} /> : <Plus size={13} />}
            {editingKey ? 'Save' : tab === 'aliases' ? 'Add alias' : 'Add setting'}
          </button>
          {editingKey && <button className="btn sm" disabled={busy} onClick={resetForm}>Cancel</button>}
        </div>
      </div>
      {formError && <div className="field-error u-mb-8">{formError}</div>}
      <div className="field-hint u-mb-10">
        {tab === 'aliases'
          ? 'Aliases expand in your terminal: for example co = checkout or st = status. Commands starting with ! run in a shell and are executed by Git only when you type that alias.'
          : scope === 'local'
            ? 'Local settings apply only to this repository and are stored in its .git/config file.'
            : 'Global settings apply to your user account and are stored in your Git config file.'}
      </div>

      <div className="git-config-list">
        {loading && <div className="git-config-empty"><Spinner size={20} /><span>Reading Git config…</span></div>}
        {!loading && shown.length === 0 && (
          <div className="git-config-empty">
            {entries.length === 0
              ? <><span>{tab === 'aliases' ? 'No aliases in this scope yet.' : 'No settings in this scope.'}</span><span className="dim">Add one above to get started.</span></>
              : <><span>No settings match “{query}”.</span></>}
          </div>
        )}
        {!loading && shown.length > 0 && (
          <table className="data-table git-config-table">
            <thead>
              <tr><th>{tab === 'aliases' ? 'Alias' : 'Key'}</th><th>Value</th><th aria-label="Actions" /></tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.key}>
                  <td className="mono git-config-key">{tab === 'aliases' ? entry.key.replace(/^alias\./i, '') : entry.key}</td>
                  <td className="mono git-config-value" title={entry.value}>{entry.value || <span className="dim">(empty)</span>}</td>
                  <td>
                    <div className="cell-actions">
                      <button className="icon-btn sm" title="Edit this setting" onClick={() => startEdit(entry)}><Pencil size={12} /></button>
                      <button className="icon-btn sm danger" title="Remove this setting" onClick={() => void remove(entry)}><Trash2 size={12} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  );
}
