import { APP_CONFIG } from '../../shared/config';

export const SPONSOR_URL = APP_CONFIG.sponsorUrl;

/** Opens the maintainer's GitHub Sponsors page in the user's default browser. */
export function openSponsorLink(onError?: (message: string) => void): void {
  void window.atlas.app.openExternalUrl(SPONSOR_URL).catch((err: unknown) => {
    const message = err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: string }).message)
      : String(err);
    onError?.(message);
  });
}
