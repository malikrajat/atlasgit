import type { ReactNode } from 'react';
import { X, Copy, Inbox } from 'lucide-react';
import { avatarStyle, initialsOf } from '../utils/format';
import { useApp } from '../store';

export function Modal(props: {
  title: ReactNode;
  icon?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
}) {
  const { title, icon, onClose, children, footer, size = 'md', className = '' } = props;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${size !== 'md' ? size : ''} ${className} fade-in`} role="dialog" aria-modal="true" onMouseDown={(e) => e.stopPropagation()}>
        <div className="modal-head">
          {icon}
          <h2>{title}</h2>
          <button className="icon-btn sm" onClick={onClose} title="Close"><X size={17} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field(props: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={`field ${props.className ?? ''}`}>
      {props.label && <label>{props.label}</label>}
      {props.children}
      {props.hint && <div className="field-hint">{props.hint}</div>}
      {props.error && <div className="field-error">{props.error}</div>}
    </div>
  );
}

export function Check(props: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; title?: string }) {
  return (
    <label className="checkbox" title={props.title}>
      <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

export function Avatar(props: { name: string; size?: 'sm' | 'md' | 'lg'; color?: string; title?: string }) {
  const { name, size = 'md', color, title } = props;
  const cls = size === 'sm' ? 'avatar sm' : size === 'lg' ? 'avatar lg' : 'avatar';
  return (
    <span className={cls} style={color ? { background: color } : avatarStyle(name)} title={title ?? name}>
      {initialsOf(name)}
    </span>
  );
}

export function EmptyState(props: { icon?: ReactNode; title: string; children?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="es-icon">{props.icon ?? <Inbox size={22} />}</div>
      <h3>{props.title}</h3>
      {props.children && <p>{props.children}</p>}
      {props.actions && <div className="row es-actions">{props.actions}</div>}
    </div>
  );
}

export function Spinner({ size = 16 }: { size?: number }) {
  return <span className="spinner" style={{ width: size, height: size }} />;
}

export function CopyButton({ text, label, className, title }: { text: string; label?: string; className?: string; title?: string }) {
  const toast = useApp((s) => s.toast);
  return (
    <button
      className={className ?? 'mini-btn'}
      title={title ?? 'Copy'}
      onClick={async (e) => {
        e.stopPropagation();
        await window.atlas.app.clipboardWrite(text);
        toast('success', 'Copied to clipboard', text.length > 80 ? `${text.slice(0, 80)}…` : text);
      }}
    >
      <Copy size={12} /> {label ?? ''}
    </button>
  );
}

export function StatusPill({ status }: { status: string }) {
  const s = (status || 'open').toLowerCase();
  const cls = ['open', 'merged', 'closed', 'draft', 'active', 'running', 'error', 'stopped', 'exited', 'starting', 'pending'].includes(s) ? s : 'open';
  return <span className={`pill-status ${cls}`}>{status}</span>;
}

export function RowActions({ children }: { children: ReactNode }) {
  return <div className="row-tight">{children}</div>;
}

export { Check as Checkbox };
