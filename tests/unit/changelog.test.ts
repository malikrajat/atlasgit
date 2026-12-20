import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CHANGELOG } from '../../src/renderer/changelog';

describe('release changelog', () => {
  const markdown = readFileSync(resolve(process.cwd(), 'CHANGELOG.md'), 'utf8');

  it('keeps every release populated with meaningful highlights', () => {
    expect(CHANGELOG.length).toBeGreaterThan(0);
    for (const release of CHANGELOG) {
      expect(release.version, 'version').toMatch(/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/);
      expect(release.date, `date for ${release.version}`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(release.title.trim(), `title for ${release.version}`).not.toBe('');
      expect(release.highlights.length, `highlights for ${release.version}`).toBeGreaterThanOrEqual(2);
      for (const highlight of release.highlights) {
        expect(highlight.trim().length, `empty highlight in ${release.version}`).toBeGreaterThan(10);
      }
    }
  });

  it('keeps repository CHANGELOG.md in sync with the in-app release list', () => {
    for (const release of CHANGELOG) {
      expect(markdown, `missing CHANGELOG.md heading for ${release.version}`).toContain(`## v${release.version}`);
    }
    const versions = [...markdown.matchAll(/^## v(.+?)\s/mg)].map((m) => m[1]);
    expect(versions).toEqual(CHANGELOG.map((r) => r.version));
  });

  it('documents every CHANGELOG.md version with at least two bullet points', () => {
    const sections = markdown.split(/^## /m).slice(1);
    expect(sections.length).toBeGreaterThan(0);
    for (const section of sections) {
      const version = section.split(/\s/)[0];
      const bullets = section.split('\n').filter((line) => line.startsWith('- '));
      expect(bullets.length, `bullets for ${version}`).toBeGreaterThanOrEqual(2);
      for (const bullet of bullets) expect(bullet.replace(/^-\s*/, '').trim().length, `empty bullet in ${version}`).toBeGreaterThan(10);
    }
  });
});
