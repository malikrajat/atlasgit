/// <reference types="vite/client" />
/**
 * Small desktop-runtime bootstrap: platform markers for CSS, visibility state
 * for pausing animations, and suppression of browser-only page chrome.
 */
export function installRuntimeEnvironment(): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const ua = navigator.userAgent.toLowerCase();
  root.dataset.platform = ua.includes('win') ? 'win32' : ua.includes('mac') ? 'darwin' : 'linux';

  const syncVisibility = (): void => {
    root.dataset.appVisibility = document.visibilityState === 'hidden' ? 'hidden' : 'visible';
  };
  syncVisibility();
  document.addEventListener('visibilitychange', syncVisibility);

  // Installed desktop software does not show a web page context menu. Custom
  // in-app context menus still work because their handlers run before this.
  document.addEventListener('contextmenu', (event) => {
    const target = event.target as HTMLElement | null;
    const editable = target?.closest('input, textarea, [contenteditable="true"], .selectable, pre, code, .cm-content');
    if (!editable) event.preventDefault();
  });

  // Suppress browser reload/navigation shortcuts in production builds.
  if (import.meta.env.PROD) {
    window.addEventListener('keydown', (event) => {
      const key = event.key.toLowerCase();
      const mod = event.ctrlKey || event.metaKey;
      if (key === 'f5' || (mod && key === 'r')) event.preventDefault();
    });
  }
}
