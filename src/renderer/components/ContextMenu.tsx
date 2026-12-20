import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronRight, Check } from 'lucide-react';
import { useApp } from '../store';

export interface ContextItem {
  label?: string;
  icon?: ReactNode;
  shortcut?: string;
  danger?: boolean;
  disabled?: boolean;
  separator?: boolean;
  checked?: boolean;
  submenu?: ContextItem[];
  onClick?: () => void | Promise<void>;
}

function MenuList({ items, onDone, nested = false }: { items: ContextItem[]; onDone: () => void; nested?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const [subPos, setSubPos] = useState<{ top: number; left: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (nested) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let left = rect.left;
    let top = rect.top;
    if (left + rect.width > window.innerWidth - 6) left = Math.max(6, window.innerWidth - rect.width - 6);
    if (top + rect.height > window.innerHeight - 6) top = Math.max(6, window.innerHeight - rect.height - 6);
    if (left !== rect.left) el.style.left = `${left}px`;
    if (top !== rect.top) el.style.top = `${top}px`;
  }, [nested]);

  const openSub = (index: number, target: HTMLElement): void => {
    const rect = target.getBoundingClientRect();
    const menuRect = ref.current?.getBoundingClientRect();
    const subWidth = 220;
    const left = rect.right + subWidth > window.innerWidth - 8 ? (menuRect?.left ?? rect.left) - subWidth + 2 : rect.right - 2;
    setOpen(index);
    setSubPos({ top: rect.top - 4, left: Math.max(6, left) });
  };

  return (
    <div ref={ref} className={nested ? 'context-submenu' : 'context-menu'} style={nested && subPos ? { position: 'fixed', top: subPos.top, left: subPos.left } : undefined} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item, i) => {
        if (item.separator) return <div key={i} className="context-sep" />;
        const hasSub = Boolean(item.submenu?.length);
        return (
          <div key={i} className="menu-submenu-wrap">
            <button
              className={`context-item ${item.danger ? 'danger' : ''} ${open === i ? 'open' : ''}`}
              disabled={item.disabled}
              onClick={async () => {
                if (hasSub) {
                  setOpen(open === i ? null : i);
                  return;
                }
                onDone();
                try {
                  await item.onClick?.();
                } catch {
                  /* caller shows error toast */
                }
              }}
              onMouseEnter={(e) => {
                if (hasSub) openSub(i, e.currentTarget);
                else setOpen(null);
              }}
            >
              {item.checked !== undefined ? (
                <span className="u-w-15 u-d-inline-flex u-jc-center u-color-accent">{item.checked ? <Check size={13} /> : null}</span>
              ) : item.icon ? (
                <span className="u-w-15 u-d-inline-flex u-jc-center u-color-inherit u-opacity-0-85">{item.icon}</span>
              ) : null}
              <span className="ci-label">{item.label}</span>
              {item.shortcut && <span className="ci-shortcut">{item.shortcut}</span>}
              {hasSub && <span className="ci-arrow"><ChevronRight size={14} /></span>}
            </button>
            {hasSub && open === i && <MenuList items={item.submenu!} onDone={onDone} nested />}
          </div>
        );
      })}
    </div>
  );
}

export function ContextMenuHost() {
  const menu = useApp((s) => s.contextMenu);
  const close = useApp((s) => s.closeContext);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent): void => {
      const t = e.target as HTMLElement | null;
      if (t?.closest('.context-menu, .context-submenu')) return;
      close();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', close);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', close);
      window.removeEventListener('resize', close);
    };
  }, [menu, close]);

  if (!menu) return null;
  return (
    <div style={{ position: 'fixed', left: menu.x, top: menu.y, zIndex: 500 }} onMouseDown={(e) => e.stopPropagation()}>
      <MenuList items={menu.items} onDone={close} />
    </div>
  );
}
