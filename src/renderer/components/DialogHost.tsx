import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info, X } from 'lucide-react';
import { useApp } from '../store';
import { runToastAction } from '../actions';
import { Modal } from './ui';
import { t } from '../i18n';

type Values = Record<string, string | number | boolean>;

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const m = typeof e.message === 'string' ? e.message : String(err);
    const extra = typeof e.stderr === 'string' && e.stderr.trim() ? `\n${e.stderr.trim().split('\n').slice(0, 6).join('\n')}` : '';
    return m + extra;
  }
  return String(err);
}

export function DialogHost() {
  const dialog = useApp((s) => s.dialog);
  const finish = useApp((s) => s.finishDialog);
  const [values, setValues] = useState<Values>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const firstRef = useRef<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null>(null);

  useEffect(() => {
    setError('');
    setBusy(false);
    if (!dialog) return;
    let focusTimer: number | undefined;
    if (dialog.kind === 'form') {
      const init: Values = {};
      for (const f of dialog.spec.fields) {
        if (f.type === 'info') continue;
        init[f.name] = f.type === 'checkbox' ? Boolean(f.value) : f.type === 'number' ? Number(f.value ?? 0) : String(f.value ?? '');
      }
      setValues(init);
      focusTimer = window.setTimeout(() => firstRef.current?.focus(), 30);
    }
    return () => { if (focusTimer !== undefined) window.clearTimeout(focusTimer); };
  }, [dialog]);

  useEffect(() => {
    if (!dialog) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && !busy) finish(dialog.kind === 'confirm' ? false : null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialog, busy, finish]);

  if (!dialog) return null;

  if (dialog.kind === 'confirm') {
    const spec = dialog.spec;
    const run = async (): Promise<void> => {
      setBusy(true);
      setError('');
      try {
        await spec.onConfirm();
        finish(true);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="modal-backdrop dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) finish(false); }}>
        <div className="modal sm fade-in" role="alertdialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
          <div className="modal-head">
            <span style={{ color: spec.danger ? 'var(--danger)' : 'var(--warning)', display: 'inline-flex' }}><AlertTriangle size={20} /></span>
            <h2>{spec.title}</h2>
            <button className="icon-btn sm" disabled={busy} onClick={() => finish(false)}><X size={17} /></button>
          </div>
          <div className="modal-body">
            <div className="modal-desc u-ws-pre-wrap">{spec.message}</div>
            {spec.details && spec.details.length > 0 && (
              <ul className="u-m-0 u-pl-18 u-color-text-3 u-fs-12 u-lh-1-6">
                {spec.details.map((d, i) => <li key={i}>{d}</li>)}
              </ul>
            )}
            {error && <div className="modal-error">{error}</div>}
          </div>
          <div className="modal-foot">
            <button className="btn" disabled={busy} onClick={() => finish(false)}>{spec.cancelLabel ?? t('Cancel')}</button>
            <button className={`btn ${spec.danger ? 'danger' : 'primary'}`} disabled={busy} onClick={() => void run()}>
              {busy ? 'Working…' : spec.confirmLabel ?? t('Yes')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const spec = dialog.spec;
  const submit = async (): Promise<void> => {
    const out: Values = {};
    for (const f of spec.fields) {
      if (f.type === 'info') continue;
      const raw = values[f.name];
      if (f.type === 'number') {
        const n = Number(raw);
        if (!Number.isFinite(n)) {
          setError(`${f.label} must be a number.`);
          return;
        }
        out[f.name] = n;
      } else if (f.type === 'checkbox') {
        out[f.name] = Boolean(raw);
      } else {
        const s = String(raw ?? '');
        if (f.required && !s.trim()) {
          setError(`${f.label} is required.`);
          return;
        }
        out[f.name] = s;
      }
    }
    if (spec.validate) {
      const v = spec.validate(out);
      if (v) {
        setError(v);
        return;
      }
    }
    setBusy(true);
    setError('');
    try {
      await spec.onSubmit(out);
      finish(out);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const setField = (name: string, v: string | number | boolean): void => setValues((old) => ({ ...old, [name]: v }));
  let firstAssigned = false;

  return (
    <div className="modal-backdrop dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) finish(null); }}>
      <div className={`modal ${spec.size && spec.size !== 'md' ? spec.size : ''} fade-in`} role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{spec.title}</h2>
          <button className="icon-btn sm" disabled={busy} onClick={() => finish(null)}><X size={17} /></button>
        </div>
        <form
          onSubmit={(e) => { e.preventDefault(); void submit(); }} className="u-d-flex u-fd-column u-min-h-0"
        >
          <div className="modal-body">
            {spec.description && <div className="modal-desc u-ws-pre-wrap">{spec.description}</div>}
            {spec.fields.map((f) => {
              const id = `df_${f.name}`;
              if (f.type === 'info') {
                return (
                  <div key={f.name} className={`notice ${f.value === 'error' ? 'error' : 'info'}`}>
                    <Info size={15} />
                    <div className="u-ws-pre-wrap u-select-text u-lh-1-55">{f.label}</div>
                  </div>
                );
              }
              const common = {
                id,
                value: f.type === 'checkbox' ? undefined : String(values[f.name] ?? ''),
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setField(f.name, e.target.value),
              };
              const assignRef = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null): void => {
                if (!firstAssigned && el) {
                  firstAssigned = true;
                  firstRef.current = el;
                }
              };
              return (
                <div key={f.name} className={`field ${f.wide ? 'span2' : ''}`}>
                  {f.type === 'checkbox' ? (
                    <label className="checkbox">
                      <input type="checkbox" checked={Boolean(values[f.name])} onChange={(e) => setField(f.name, e.target.checked)} />
                      <span>{f.label}</span>
                    </label>
                  ) : (
                    <label htmlFor={id}>{f.label}{f.required ? ' *' : ''}</label>
                  )}
                  {f.type === 'textarea' && <textarea {...common} ref={assignRef} className="textarea" rows={f.rows ?? 4} placeholder={f.placeholder} />}
                  {f.type === 'select' && (
                    <select {...common} ref={assignRef} className="select">
                      {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                    </select>
                  )}
                  {(f.type === 'text' || f.type === 'password' || f.type === 'number' || !f.type) && (
                    <input
                      {...common}
                      ref={assignRef}
                      className="input"
                      type={f.type === 'password' ? 'password' : f.type === 'number' ? 'number' : 'text'}
                      placeholder={f.placeholder}
                      min={f.min}
                      max={f.max}
                      step={f.step}
                      autoComplete="off"
                    />
                  )}
                  {f.hint && <div className="field-hint">{f.hint}</div>}
                </div>
              );
            })}
            {error && <div className="modal-error">{error}</div>}
          </div>
          <div className="modal-foot">
            <button type="button" className="btn" disabled={busy} onClick={() => finish(null)}>{spec.cancelLabel ?? t('Cancel')}</button>
            <button type="submit" className={`btn ${spec.danger ? 'danger' : 'primary'}`} disabled={busy}>{busy ? 'Working…' : spec.submitLabel ?? t('Save')}</button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function Toasts() {
  const toasts = useApp((s) => s.toasts);
  const dismiss = useApp((s) => s.dismissToast);
  const position = useApp((s) => s.prefs.notificationPosition || 'bottom-right');
  const icons = { success: <span className="u-fs-15">✓</span>, error: <AlertTriangle size={17} />, warning: <AlertTriangle size={17} />, info: <Info size={17} /> };
  return (
    <div className={`toasts pos-${position}`}>
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          <span className="toast-ico">{icons[t.kind]}</span>
          <div className="toast-body">
            <div className="toast-title">{t.title}</div>
            {t.message && <div className="toast-msg">{t.message}</div>}
            {t.actionLabel && t.actionId && (
              <button
                className="mini-btn accent toast-action"
                onClick={() => { dismiss(t.id); void runToastAction(t.actionId!); }}
              >
                {t.actionLabel}
              </button>
            )}
          </div>
          <button className="toast-close" onClick={() => dismiss(t.id)}><X size={14} /></button>
        </div>
      ))}
    </div>
  );
}
