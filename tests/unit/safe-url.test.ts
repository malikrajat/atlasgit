import { describe, expect, it } from 'vitest';
import { allowedExternalUrl, safeImageSource } from '../../src/renderer/utils/safeUrl';

describe('markdown link/image allowlist', () => {
  it('allows only explicit external URL schemes', () => {
    expect(allowedExternalUrl('https://github.com/acme/app')).toBe('https://github.com/acme/app');
    expect(allowedExternalUrl('http://localhost:8080/x')).toBe('http://localhost:8080/x');
    expect(allowedExternalUrl('mailto:dev@example.test')).toBe('mailto:dev@example.test');
    expect(allowedExternalUrl('  https://example.test/a  ')).toBe('https://example.test/a');
  });

  it('rejects script, file, custom-scheme and relative links', () => {
    for (const bad of [
      'javascript:alert(1)',
      'file:///C:/Windows/System32/calc.exe',
      'ms-msdt:/id',
      'data:text/html,<script>alert(1)</script>',
      '//evil.example/path',
      '/relative/path',
      '#anchor',
      'https://example.test/a b',
      'https://example.test/\nnext',
      '',
      null,
      undefined,
    ]) {
      expect(allowedExternalUrl(bad), `expected rejected: ${String(bad)}`).toBeNull();
    }
  });

  it('accepts only http(s) or raster data images', () => {
    expect(safeImageSource('https://example.test/image.png')).toBe('https://example.test/image.png');
    expect(safeImageSource('data:image/png;base64,iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    expect(safeImageSource('javascript:alert(1)')).toBeNull();
    expect(safeImageSource('file:///etc/passwd')).toBeNull();
    expect(safeImageSource('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(safeImageSource('relative/image.png')).toBeNull();
  });
});
