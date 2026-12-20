import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { installTauriApi } from './tauriApi';
import { installRuntimeEnvironment } from './runtime/environment';
import { App } from './App';
import { gitErrorHint, useApp } from './store';

installRuntimeEnvironment();

// Only the Electron preload defines window.atlas; under the Rust/Tauri runtime
// the bridge is installed here instead.
if (!window.atlas && '__TAURI_INTERNALS__' in window) {
  installTauriApi();
}

function describeUnknown(error: unknown): string {
  if (error && typeof error === 'object') {
    const e = error as { message?: string; stderr?: string };
    return `${e.message ?? String(error)}${e.stderr ? `\n${e.stderr}` : ''}`;
  }
  return String(error ?? 'Unknown error');
}

/** Last-resort error boundary so a rendering failure shows a recoverable message instead of a blank window. */
class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('AtlasGit UI error boundary caught an error', error, info);
  }

  render(): ReactNode {
    if (this.state.error) {
      return (
        <div className="app-loading" role="alert">
          <div className="u-fw-650 u-fs-16">Something went wrong in the AtlasGit window</div>
          <div className="u-max-w-560 u-text-center u-ws-pre-wrap">{this.state.error.message}</div>
          <div className="u-d-flex u-gap-8">
            <button className="btn primary" onClick={() => this.setState({ error: null })}>Try again</button>
            <button className="btn" onClick={() => window.location.reload()}>Reload window</button>
          </div>
          <div className="u-fs-11-5 u-color-text-3">Your repositories on disk are not modified by reopening the window.</div>
        </div>
      );
    }
    return this.props.children;
  }
}

// Surface otherwise-unhandled async errors as a toast with an actionable hint instead of failing silently.
window.addEventListener('unhandledrejection', (event) => {
  const text = describeUnknown(event.reason);
  console.error('Unhandled rejection in AtlasGit renderer', event.reason);
  const state = useApp.getState();
  if (state.bootstrapped) {
    const hint = gitErrorHint(text);
    state.toast('error', 'Unexpected error', `${text}${hint ? `\nTip: ${hint}` : ''}`);
  }
  event.preventDefault();
});

window.addEventListener('error', (event) => {
  const text = event.message || describeUnknown(event.error);
  if (!text || /ResizeObserver loop/i.test(text)) return;
  console.error('Uncaught error in AtlasGit renderer', event.error ?? event.message);
  const state = useApp.getState();
  if (state.bootstrapped) {
    const hint = gitErrorHint(text);
    state.toast('error', 'Unexpected error', `${text}${hint ? `\nTip: ${hint}` : ''}`);
  }
});

const container = document.getElementById('root');
if (!container) throw new Error('Root container not found');
createRoot(container).render(
  <StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </StrictMode>,
);
