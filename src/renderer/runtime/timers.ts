/**
 * Visibility-aware scheduling helpers.
 *
 * Desktop apps should not wake up to run background work while their window is
 * minimised, hidden behind other windows or after the OS suspends the WebView.
 * These helpers pause timers on `visibilitychange` and resume them on return.
 */

export function isAppVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

export interface VisibleIntervalOptions {
  /** Run the callback immediately on resume when the interval elapsed while hidden. */
  catchUp?: boolean;
}

/**
 * Like `setInterval`, but only ticks while the document is visible. Returns a
 * disposer that clears both the timer and its visibility/focus listeners.
 */
export function onVisibleInterval(tick: () => void, intervalMs: number, options: VisibleIntervalOptions = {}): () => void {
  let timer: number | undefined;
  let lastTick = 0;

  const stop = (): void => {
    if (timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };

  const start = (): void => {
    if (timer !== undefined || !isAppVisible()) return;
    if (options.catchUp && lastTick > 0 && Date.now() - lastTick >= intervalMs) {
      lastTick = Date.now();
      tick();
    }
    if (lastTick === 0) lastTick = Date.now();
    timer = window.setInterval(() => {
      if (!isAppVisible()) {
        stop();
        return;
      }
      lastTick = Date.now();
      tick();
    }, intervalMs);
  };

  const onVisibility = (): void => {
    if (isAppVisible()) start();
    else stop();
  };

  start();
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('focus', onVisibility);
  return () => {
    stop();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('focus', onVisibility);
  };
}
