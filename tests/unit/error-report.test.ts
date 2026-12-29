import { describe, expect, it } from 'vitest';
import { buildErrorReport, gitErrorHint } from '../../src/renderer/utils/errorReport';

describe('buildErrorReport', () => {
  it('turns a rejected push into a meaningful title, summary and hint', () => {
    const raw = 'To https://github.com/acme/app.git\n ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs to \'https://github.com/acme/app.git\'\nhint: Updates were rejected because the remote contains work that you do not have locally.';
    const report = buildErrorReport('Push failed', raw);
    expect(report.title).toMatch(/Push rejected/i);
    expect(report.summary).toMatch(/rejected/i);
    expect(report.hint).toMatch(/Pull the remote changes first/i);
    expect(report.details).toContain('failed to push some refs');
    expect(report.details).not.toMatch(/^tip:/im);
  });

  it('explains hook rejection and keeps the complete raw output', () => {
    const raw = 'husky - pre-commit hook failed (add --no-verify to bypass)\nerror: Command failed: npm test\n3 tests failed';
    const report = buildErrorReport('Commit failed', raw);
    expect(report.title).toMatch(/hook/i);
    expect(report.summary).toMatch(/pre-commit hook failed|Command failed/i);
    expect(report.hint).toMatch(/hook output/i);
    expect(report.details).toBe(raw);
  });

  it('provides a safe fallback when no error text is present', () => {
    const report = buildErrorReport('Something failed', '');
    expect(report.title).toBe('Something failed');
    expect(report.summary).toBe('No additional details were provided.');
    expect(report.details).toBeUndefined();
  });

  it('detects common actionable Git hints', () => {
    expect(gitErrorHint('fatal: Authentication failed for https://github.com/a/b')).toMatch(/token\/SSH key/i);
    expect(gitErrorHint('fatal: unable to auto-detect email address')).toMatch(/author name and email/i);
    expect(gitErrorHint('fatal: Unable to create index.lock: File exists')).toMatch(/Another Git process/i);
    expect(gitErrorHint('plain custom failure')).toBeNull();
  });
});
