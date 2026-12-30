import { describe, expect, it } from 'vitest';
import { suggestReleaseTag } from '../../src/shared/release';

describe('release tag suggestion', () => {
  it('starts at v1.0.0 when no semantic tag exists', () => {
    expect(suggestReleaseTag([])).toEqual({ name: 'v1.0.0' });
    expect(suggestReleaseTag(['nightly', 'release-test', 'v1.2'])).toEqual({ name: 'v1.0.0' });
  });

  it('bumps the latest semantic minor line and ignores unrelated tags', () => {
    expect(suggestReleaseTag(['v1.2.3', 'v2.0.0', 'v2.0.1', 'latest', 'v2.1'])).toEqual({
      name: 'v2.1.0',
      latest: 'v2.0.1',
    });
  });

  it('preserves whether the tag family uses a v prefix', () => {
    expect(suggestReleaseTag(['1.4.2'])).toEqual({ name: '1.5.0', latest: '1.4.2' });
    expect(suggestReleaseTag(['v0.9.0'])).toEqual({ name: 'v0.10.0', latest: 'v0.9.0' });
  });
});
