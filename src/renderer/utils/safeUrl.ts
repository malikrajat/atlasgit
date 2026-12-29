/**
 * URL allowlist helpers for untrusted markdown content (PR/issue/wiki descriptions).
 * Only explicit external schemes are handed to the OS browser; relative, file, script and
 * custom protocol links are rendered inert instead of navigating the app webview.
 */
export function allowedExternalUrl(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.length > 4096) return null;
  if (/[\u0000-\u001f\u007f\s]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && parsed.protocol !== 'mailto:') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export function safeImageSource(raw: string | undefined | null): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || trimmed.length > 8 * 1024 * 1024) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? trimmed : null;
    } catch {
      return null;
    }
  }
  if (/^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i.test(trimmed)) {
    return trimmed;
  }
  return null;
}
