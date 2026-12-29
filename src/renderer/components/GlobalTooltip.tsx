import { useEffect } from 'react';

/**
 * Lightweight global tooltip layer. Any element with a `title` (or `data-tooltip`)
 * shows a fast, readable styled tooltip on hover/focus. Native titles are
 * temporarily suspended so the browser does not show a second delayed tooltip.
 */
export function GlobalTooltip() {
  useEffect(() => {
    const tip = document.createElement('div');
    tip.className = 'atlas-tooltip';
    tip.setAttribute('role', 'tooltip');
    document.body.appendChild(tip);

    let active: HTMLElement | null = null;
    let timer = 0;

    const restoreTitle = (el: HTMLElement | null): void => {
      if (!el) return;
      const original = el.dataset.atlasTipTitle;
      if (original !== undefined) {
        el.setAttribute('title', original);
        delete el.dataset.atlasTipTitle;
      }
    };

    const hide = (): void => {
      if (timer) { window.clearTimeout(timer); timer = 0; }
      restoreTitle(active);
      active = null;
      tip.classList.remove('show');
    };

    const place = (el: HTMLElement): void => {
      const rect = el.getBoundingClientRect();
      const w = tip.offsetWidth;
      const h = tip.offsetHeight;
      const margin = 8;
      let left = rect.left + rect.width / 2 - w / 2;
      left = Math.max(margin, Math.min(window.innerWidth - w - margin, left));
      let top = rect.top - h - margin;
      if (top < margin) top = Math.min(window.innerHeight - h - margin, rect.bottom + margin);
      tip.style.left = `${Math.round(left)}px`;
      tip.style.top = `${Math.round(top)}px`;
    };

    const show = (el: HTMLElement, text: string): void => {
      active = el;
      tip.textContent = text;
      tip.classList.add('show');
      place(el);
    };

    const TOOLTIP_SELECTOR = '[data-tooltip], [title], [data-atlas-tip-title], button[aria-label], a[aria-label], [role="button"][aria-label], [tabindex][aria-label]';

    const tooltipText = (el: HTMLElement): string => (el.getAttribute('data-tooltip') || el.getAttribute('title') || el.getAttribute('aria-label') || '').trim();

    const trigger = (el: HTMLElement): void => {
      if (el === active || el.closest('.atlas-tooltip')) return;
      if (el.classList.contains('toast') || el.closest('.toast')) return;
      const text = tooltipText(el);
      if (!text) return;
      hide();
      const title = el.getAttribute('title');
      if (title !== null) {
        el.dataset.atlasTipTitle = title;
        el.removeAttribute('title');
      }
      active = el;
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        timer = 0;
        if (active === el && el.isConnected) show(el, text);
      }, 280);
    };

    const onOver = (e: Event): void => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const el = target.closest(TOOLTIP_SELECTOR) as HTMLElement | null;
      if (!el) return;
      trigger(el);
    };

    const leave = (related: EventTarget | null): void => {
      if (!active) return;
      if (related instanceof Node && active.contains(related)) return;
      hide();
    };

    const onOut = (e: Event): void => {
      const target = e.target;
      if (!active || !(target instanceof Element)) return;
      if (!active.contains(target)) return;
      leave((e as MouseEvent).relatedTarget);
    };

    const onFocusIn = (e: Event): void => {
      const target = e.target;
      if (!(target instanceof Element)) return;
      const el = target.closest(TOOLTIP_SELECTOR) as HTMLElement | null;
      if (!el) return;
      // Only show keyboard-focus tooltips for controls, not every focusable text field.
      if (!(el.matches('button, a, [role="button"], [tabindex]') || el.hasAttribute('data-tooltip'))) return;
      trigger(el);
    };

    const onFocusOut = (e: Event): void => leave((e as FocusEvent).relatedTarget);

    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') hide(); };

    document.addEventListener('mouseover', onOver, true);
    document.addEventListener('mouseout', onOut, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('mousedown', hide, true);
    document.addEventListener('scroll', hide, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', hide);
    return () => {
      hide();
      document.removeEventListener('mouseover', onOver, true);
      document.removeEventListener('mouseout', onOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('mousedown', hide, true);
      document.removeEventListener('scroll', hide, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('blur', hide);
      tip.remove();
    };
  }, []);
  return null;
}
