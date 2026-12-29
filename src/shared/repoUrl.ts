/**
 * Turns a Git remote URL into the repository's web page so atlasgit can open
 * GitHub, GitLab, Bitbucket, Azure DevOps or a self-hosted equivalent in the
 * user's default browser.
 */

export interface RepoWebLink {
  /** Browser URL for the repository root (never includes credentials or `.git`). */
  url: string;
  /** Lower-case hostname from the remote. */
  host: string;
  /** Known hosting brand (GitHub, GitLab, Bitbucket, Azure DevOps, …) or null. */
  provider: string | null;
  /** Short action label, e.g. "Open on GitHub". */
  label: string;
}

export interface RepoRemoteLike {
  name?: string;
  fetchUrl?: string;
  pushUrl?: string;
}

const ALLOWED_SCHEMES = new Set(['http', 'https', 'ssh', 'git', 'git+ssh', 'ssh+git']);

let sshHostAliases: Record<string, string> = {};

function normalizeAliasMap(aliases: Record<string, string> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rawAlias, rawHost] of Object.entries(aliases ?? {})) {
    const alias = String(rawAlias).trim().toLowerCase().replace(/\.$/, '');
    const host = String(rawHost ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (alias && host) out[alias] = host;
  }
  return out;
}

/** Installs the alias -> HostName map read from the user's OpenSSH config. */
export function setSshHostAliases(aliases: Record<string, string> | null | undefined): void {
  sshHostAliases = normalizeAliasMap(aliases);
}

export function getSshHostAliases(): Record<string, string> {
  return { ...sshHostAliases };
}

/**
 * Resolves SSH config host aliases to their real public hostnames.
 *
 * Exact aliases from the user's OpenSSH config (`Host my-work` +
 * `HostName github.com`) are preferred. If no config mapping is available,
 * common provider-style single-label aliases such as `github-personal`,
 * `github-work`, `gitlab-work` and `bitbucket-personal` are mapped by their
 * provider prefix. Real hostnames containing a dot (including self-hosted
 * GitHub/GitLab Enterprise hosts) are left untouched.
 */
export function resolveRemoteHostAlias(host: string, aliases: Record<string, string> = sshHostAliases): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (!h) return h;
  const normalized = aliases === sshHostAliases ? sshHostAliases : normalizeAliasMap(aliases);
  let cur = h;
  const seen = new Set<string>();
  for (let i = 0; i < 5; i += 1) {
    if (seen.has(cur)) break;
    seen.add(cur);
    const mapped = normalized[cur];
    if (!mapped || mapped === cur) break;
    cur = mapped;
  }
  if (cur.includes('.')) return cur;
  if (/^(?:github|gh)(?:[-_][a-z0-9._-]+)?$/.test(cur)) return 'github.com';
  if (/^(?:gitlab|gl)(?:[-_][a-z0-9._-]+)?$/.test(cur)) return 'gitlab.com';
  if (/^(?:bitbucket|bb)(?:[-_][a-z0-9._-]+)?$/.test(cur)) return 'bitbucket.org';
  return cur;
}

export function repoHostProvider(host: string): string | null {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h === 'github.com') return 'GitHub';
  if (h === 'gitlab.com') return 'GitLab';
  if (h === 'bitbucket.org') return 'Bitbucket';
  if (h === 'dev.azure.com' || h === 'ssh.dev.azure.com' || h === 'vs-ssh.visualstudio.com' || h.endsWith('.visualstudio.com')) return 'Azure DevOps';
  if (h === 'codeberg.org') return 'Codeberg';
  if (h === 'gitea.com') return 'Gitea';
  if (h.startsWith('github.')) return 'GitHub Enterprise';
  if (h.startsWith('gitlab.') || h.startsWith('gitlab-')) return 'GitLab Self-Managed';
  if (h.startsWith('bitbucket.')) return 'Bitbucket Server';
  return null;
}

function makeLink(url: string, host: string): RepoWebLink {
  const provider = repoHostProvider(host);
  return { url, host, provider, label: provider ? `Open on ${provider}` : `Open on ${host}` };
}

function isValidHostname(host: string): boolean {
  if (!host || host.length > 253) return false;
  return host.split('.').every((label) => /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label));
}

/** Normalizes the remote path to `/owner/repo` with no trailing slash or `.git` suffix. */
function cleanRepoPath(rawPath: string): string | null {
  const withoutQuery = rawPath.trim().split(/[?#]/, 1)[0] ?? '';
  const segments = withoutQuery.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) return null;
  const last = segments[segments.length - 1].replace(/\.git$/i, '');
  if (last) segments[segments.length - 1] = last;
  else segments.pop();
  if (segments.length === 0) return null;
  return `/${segments.join('/')}`;
}

function linkFromUrl(input: URL): RepoWebLink | null {
  let u: URL;
  try {
    u = new URL(input.href);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') u.protocol = 'https:';
  const cleanPath = cleanRepoPath(u.pathname);
  if (!cleanPath) return null;
  u.username = '';
  u.password = '';
  u.search = '';
  u.hash = '';
  u.pathname = cleanPath;
  const rawHost = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!rawHost) return null;
  const host = resolveRemoteHostAlias(rawHost);
  if (host !== rawHost) {
    try { u.hostname = host; } catch { return null; }
  }
  return makeLink(u.href, host);
}

function linkFromParts(protocol: 'http:' | 'https:', host: string, rawPath: string): RepoWebLink | null {
  const cleanPath = cleanRepoPath(rawPath);
  if (!cleanPath) return null;
  const resolvedHost = resolveRemoteHostAlias(host);
  let u: URL;
  try {
    u = new URL(`${protocol}//${resolvedHost}`);
  } catch {
    return null;
  }
  u.pathname = cleanPath;
  return linkFromUrl(u);
}

function linkFromAbsolute(raw: string): RepoWebLink | null {
  try {
    return linkFromUrl(new URL(raw));
  } catch {
    return null;
  }
}

/** Azure DevOps SSH remotes use `v3/{org}/{project}/{repo}` instead of a web path. */
function azureSshLink(host: string, rawPath: string): RepoWebLink | null {
  const segments = rawPath.split('/').filter(Boolean);
  if (segments.length < 4 || segments[0].toLowerCase() !== 'v3') return null;
  let org: string;
  let project: string;
  let repo: string;
  try {
    org = decodeURIComponent(segments[1]);
    project = decodeURIComponent(segments[2]);
    repo = decodeURIComponent(segments.slice(3).join('/')).replace(/\.git$/i, '');
  } catch {
    return null;
  }
  if (!org || !project || !repo) return null;
  const enc = encodeURIComponent;
  if (host === 'vs-ssh.visualstudio.com') return linkFromAbsolute(`https://${enc(org)}.visualstudio.com/${enc(project)}/_git/${enc(repo)}`);
  return linkFromAbsolute(`https://dev.azure.com/${enc(org)}/${enc(project)}/_git/${enc(repo)}`);
}

/**
 * Parses common Git remote URL formats:
 * - `https://host/owner/repo.git` (also `http://`, with optional credentials/port)
 * - `git@host:owner/repo.git` and `host:owner/repo.git` (scp-like)
 * - `ssh://git@host[:port]/owner/repo.git`, `git://host/owner/repo.git`
 * - Azure DevOps SSH (`git@ssh.dev.azure.com:v3/org/project/repo`)
 *
 * Returns null for local paths, file URLs and anything that does not point at
 * a browser-openable repository page.
 */
export function repoWebLink(remoteUrl?: string | null): RepoWebLink | null {
  const raw = String(remoteUrl ?? '').trim();
  if (!raw || raw.length > 4096) return null;
  if (/[\u0000-\u001f\u007f]/.test(raw)) return null;
  // Local filesystem paths (Windows drive, UNC, POSIX, home-relative).
  if (/^[A-Za-z]:[\\/]/.test(raw) || raw.startsWith('\\\\') || raw.startsWith('/') || raw.startsWith('~') || raw.startsWith('.')) return null;

  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//.exec(raw);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (!ALLOWED_SCHEMES.has(scheme)) return null;
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      return null;
    }
    if (!parsed.hostname) return null;
    const host = resolveRemoteHostAlias(parsed.hostname.toLowerCase().replace(/\.$/, ''));
    if (scheme === 'http' || scheme === 'https') return linkFromUrl(parsed);
    if (host === 'ssh.dev.azure.com' || host === 'vs-ssh.visualstudio.com') {
      const azure = azureSshLink(host, parsed.pathname);
      if (azure) return azure;
    }
    // SSH/git ports are not web ports; use https on the default port.
    return linkFromParts('https:', host, parsed.pathname);
  }

  // scp-like remote syntax: [user@]host:path
  const colon = raw.indexOf(':');
  if (colon <= 0) return null;
  const authority = raw.slice(0, colon);
  const remotePath = raw.slice(colon + 1);
  if (!remotePath || /^[\\/~]/.test(remotePath) || remotePath.includes('\\') || authority.includes('/') || authority.includes('\\')) return null;
  const at = authority.lastIndexOf('@');
  const hadUser = at >= 0;
  const host = (hadUser ? authority.slice(at + 1) : authority).toLowerCase().replace(/\.$/, '');
  if (!isValidHostname(host)) return null;
  const resolvedHost = resolveRemoteHostAlias(host);
  // Bare single-label values like `C:folder` or `foo:bar` are local paths/aliases, not web hosts.
  if (!resolvedHost.includes('.') && (!hadUser || host.length < 2)) return null;
  if (resolvedHost === 'ssh.dev.azure.com' || resolvedHost === 'vs-ssh.visualstudio.com') {
    const azure = azureSshLink(resolvedHost, `/${remotePath}`);
    if (azure) return azure;
  }
  return linkFromParts('https:', resolvedHost, `/${remotePath}`);
}

export function remoteToWebUrl(remoteUrl?: string | null): string | null {
  return repoWebLink(remoteUrl)?.url ?? null;
}

/** Web link for a KnownRepo-like record, honoring an explicit "no remote" flag. */
export function knownRepoWebLink(repo: { remoteUrl?: string; hasRemote?: boolean }): RepoWebLink | null {
  if (repo.hasRemote === false) return null;
  return repoWebLink(repo.remoteUrl);
}

/**
 * Picks the best browser-openable remote for a repository: `origin` first,
 * then the remaining remotes in order. Invalid/local remotes are skipped.
 */
export function repoWebLinkFromRemotes(remotes?: readonly RepoRemoteLike[] | null): RepoWebLink | null {
  if (!remotes?.length) return null;
  const ordered = [...remotes].sort((a, b) => Number(b.name === 'origin') - Number(a.name === 'origin'));
  for (const remote of ordered) {
    const link = repoWebLink(remote.fetchUrl) ?? repoWebLink(remote.pushUrl);
    if (link) return link;
  }
  return null;
}
