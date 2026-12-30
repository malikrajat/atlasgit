export interface ReleaseTagSuggestion {
  name: string;
  latest?: string;
}

/**
 * Picks a sensible next tag for a new release from existing tag names.
 * Only strict semantic-version tags (with an optional leading `v`) take part;
 * a repository without one starts at v1.0.0. The latest minor line is bumped.
 */
export function suggestReleaseTag(tags: readonly string[]): ReleaseTagSuggestion {
  const parsed = tags
    .map((name) => {
      const match = /^(v?)(\d+)\.(\d+)\.(\d+)$/i.exec(name.trim());
      if (!match) return null;
      return {
        name: name.trim(),
        prefix: match[1],
        major: Number(match[2]),
        minor: Number(match[3]),
        patch: Number(match[4]),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  if (parsed.length === 0) return { name: 'v1.0.0' };
  parsed.sort((a, b) => (a.major - b.major) || (a.minor - b.minor) || (a.patch - b.patch));
  const latest = parsed[parsed.length - 1];
  return {
    name: `${latest.prefix}${latest.major}.${latest.minor + 1}.0`,
    latest: latest.name,
  };
}
