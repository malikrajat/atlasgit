import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, Rocket, ShieldCheck } from 'lucide-react';
import { useApp } from '../store';
import { Modal, Spinner } from './ui';
import { t } from '../i18n';

function fmtBytes(n?: number): string {
  if (!n || n <= 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function UpdateDialog() {
  const s = useApp();
  const info = s.updateInfo;
  const state = s.updateState;
  const visible = Boolean(info?.available && !s.updateDismissed);

  useEffect(() => {
    if (!visible) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      const phase = useApp.getState().updateState.phase;
      if (phase === 'downloading' || phase === 'installing') return;
      useApp.getState().dismissUpdate();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible]);

  if (!visible || !info) return null;
  const phase = state.phase === 'idle' || state.phase === 'uptodate' || state.phase === 'checking' ? 'available' : state.phase;
  const pct = Math.max(0, Math.min(100, Math.round(state.progress ?? 0)));
  const hasAsset = Boolean(info.asset?.url);
  const releaseUrl = info.htmlUrl || `https://github.com/${info.repo}/releases`;

  const skipVersion = async (): Promise<void> => {
    try {
      const next = await window.atlas.settings.update({ skippedUpdateVersion: info.latestVersion });
      useApp.setState({ prefs: next });
    } catch { /* non-fatal */ }
    s.dismissUpdate();
  };

  return (
    <Modal
      title={t('Update available — AtlasGit v{version}', { version: info.latestVersion })}
      icon={<Rocket size={19} color="var(--accent)" />}
      onClose={() => { if (phase !== 'downloading' && phase !== 'installing') s.dismissUpdate(); }}
      size="lg"
      className="update-dialog"
      footer={
        <>
          <button className="mini-btn" onClick={() => void window.atlas.app.openExternalUrl(releaseUrl)}><ExternalLink size={12} /> {t('Release page')}</button>
          <div className="mf-spacer" />
          {phase === 'available' && (
            <>
              <button className="mini-btn" onClick={() => void skipVersion()}>{t('Skip this version')}</button>
              <button className="btn" onClick={() => s.dismissUpdate()}>{t('Later')}</button>
              {hasAsset ? (
                <button className="btn primary" onClick={() => void s.updateNow()}><Download size={14} /> {t('Update now (download & restart)')}</button>
              ) : (
                <button className="btn primary" onClick={() => void window.atlas.app.openExternalUrl(releaseUrl)}><ExternalLink size={14} /> {t('Open download page')}</button>
              )}
            </>
          )}
          {phase === 'downloading' && (
            <>
              <button className="btn" onClick={() => void s.cancelUpdate()}>{t('Cancel download')}</button>
              <button className="btn primary" disabled><Spinner size={13} /> {t('Downloading…')}</button>
            </>
          )}
          {phase === 'downloaded' && (
            <>
              <button className="btn" onClick={() => s.dismissUpdate()}>{t('Install on next restart')}</button>
              <button className="btn primary" onClick={() => void s.installUpdate()}><ShieldCheck size={14} /> {t('Restart & Install')}</button>
            </>
          )}
          {phase === 'installing' && (
            <>
              <button className="btn" disabled>{t('Restarting…')}</button>
              <button className="btn primary" disabled><Spinner size={13} /> {t('Installing update…')}</button>
            </>
          )}
          {phase === 'error' && (
            <>
              <button className="btn" onClick={() => s.dismissUpdate()}>{t('Later')}</button>
              {state.result?.path ? (
                <button className="btn primary" onClick={() => void s.installUpdate()}><Download size={14} /> {t('Retry install')}</button>
              ) : hasAsset ? (
                <button className="btn primary" onClick={() => void s.updateNow()}><Download size={14} /> {t('Retry download')}</button>
              ) : null}
            </>
          )}
        </>
      }
    >
      <div className="modal-desc">
        {t('AtlasGit v{latest} is available. You are running v{current}.', { latest: info.latestVersion, current: info.currentVersion })}
        {info.publishedAt ? <span className="dim"> {new Date(info.publishedAt).toLocaleDateString()}.</span> : null}
        {info.asset ? <span className="dim"> {info.asset.name}{info.asset.size ? ` (${fmtBytes(info.asset.size)})` : ''}.</span> : <span className="dim"> No Windows installer asset was attached to this release; open the release page to download it.</span>}
      </div>

      {(phase === 'downloading' || phase === 'downloaded' || phase === 'installing') && (
        <div>
          <div className="row between u-mb-6 u-fs-12">
            <span>
              {phase === 'downloading' ? `${t('Downloading…')}${state.total ? ` ${fmtBytes(state.downloaded)} / ${fmtBytes(state.total)}` : state.downloaded ? ` ${fmtBytes(state.downloaded)}` : ''}` : phase === 'downloaded' ? t('Download complete and verified — ready to install.') : t('Installing update…')}
            </span>
            <span className="dim">{pct}%</span>
          </div>
          <div className="u-h-8 u-radius-999 u-bg-bg-input u-border-1-solid-border u-ov-hidden">
            <div style={{ height: '100%', width: `${pct}%`, background: 'linear-gradient(90deg, var(--accent), var(--success))', transition: 'width 0.15s linear' }} />
          </div>
        </div>
      )}

      {phase === 'downloaded' && state.result && (
        <div className="notice info">
          <CheckCircle2 size={15} />
          <span>
            {state.result.fileName}. {state.result.checksumVerified ? 'SHA-256 checksum verified against the release checksum file.' : 'File size and package header verified.'}
            {' '}On Windows AtlasGit closes, runs the installer silently and reopens the updated version. On macOS/Linux the downloaded installer opens for you to finish installation. Save any open work first.
          </span>
        </div>
      )}

      {phase === 'downloaded' && state.result && (
        <div className="field-hint u-font-mono u-wb-break-all">SHA-256: {state.result.sha256}</div>
      )}

      {state.warning && phase === 'downloaded' && (
        <div className="notice"><AlertTriangle size={15} /><span>{state.warning}</span></div>
      )}

      {phase === 'error' && (
        <div className="modal-error">{state.message || t('The update could not be downloaded.')}</div>
      )}

      <div>
        <div className="u-fs-12 u-fw-600 u-color-text-2 u-mb-6">{t('Release notes')}</div>
        <pre className="u-m-0 u-ws-pre-wrap u-wb-break-word u-font-ui u-fs-12-5 u-lh-1-55 u-bg-bg-input u-border-1-solid-border u-radius-8 u-p-12 u-max-h-34vh u-ov-auto u-select-text">
          {info.notes?.trim() || info.name || 'No release notes were provided for this release.'}
        </pre>
      </div>

      <div className="field-hint">
        Updates come from GitHub Releases in <b>{info.repo}</b>. Semantic versioning (MAJOR.MINOR.PATCH) decides when a release is newer; AtlasGit checks on startup and periodically while running.
      </div>
    </Modal>
  );
}
