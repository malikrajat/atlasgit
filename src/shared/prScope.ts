import type { ProviderConfig, ProviderKind, ProviderRepository } from './types';
import { repoWebLink, repoWebLinkFromRemotes, type RepoRemoteLike, type RepoWebLink } from './repoUrl';

export interface PrScope {
  host: string;
  provider: string | null;
  webUrl: string;
  repoFullName: string;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Converts a repository web URL into the identifier the provider adapters use
 * for pull requests. GitHub/GitLab/Bitbucket Cloud use `owner/repo` (including
 * GitLab subgroups); Bitbucket Data Center uses `PROJECT/repo`; Azure DevOps
 * uses `project/repository`.
 */
export function repoFullNameFromWebUrl(webUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(webUrl);
  } catch {
    return null;
  }
  const raw = parsed.pathname.split('/').filter(Boolean).map(decodeSegment);
  const segments = raw.filter((segment, index) => !(index === raw.length - 1 && /\.git$/i.test(segment)));
  if (segments.length < 2) return null;
  const lower = segments.map((segment) => segment.toLowerCase());

  const gitIdx = lower.indexOf('_git');
  if (gitIdx > 0 && gitIdx < segments.length - 1) {
    const project = segments[gitIdx - 1];
    const repo = segments.slice(gitIdx + 1).join('/');
    if (project && repo) return `${project}/${repo}`;
  }

  // Bitbucket Data Center clone URLs: /scm/PROJECT/repo.git
  if (lower[0] === 'scm' && segments.length >= 3) return `${segments[1]}/${segments[2]}`;

  // Bitbucket Data Center browser URLs: /projects/PROJECT/repos/repo
  const projectsIdx = lower.indexOf('projects');
  const reposIdx = lower.lastIndexOf('repos');
  if (projectsIdx >= 0 && reposIdx > projectsIdx && segments[projectsIdx + 1] && segments[reposIdx + 1]) {
    return `${segments[projectsIdx + 1]}/${segments[reposIdx + 1]}`;
  }

  return segments.join('/');
}

export function prScopeFromLink(link: RepoWebLink | null | undefined): PrScope | null {
  if (!link) return null;
  const repoFullName = repoFullNameFromWebUrl(link.url);
  if (!repoFullName) return null;
  return { host: link.host, provider: link.provider, webUrl: link.url, repoFullName };
}

export function prScopeFromRemotes(remotes?: readonly RepoRemoteLike[] | null): PrScope | null {
  return prScopeFromLink(repoWebLinkFromRemotes(remotes));
}

export function prScopeFromRemoteUrl(url?: string | null): PrScope | null {
  return prScopeFromLink(repoWebLink(url));
}

export function inferProviderKindFromLink(link: Pick<RepoWebLink, 'host' | 'provider'> | null | undefined): ProviderKind | null {
  if (!link) return null;
  const host = link.host.toLowerCase();
  const brand = link.provider ?? '';
  if (host === 'github.com') return 'github';
  if (host.startsWith('github.') || brand === 'GitHub Enterprise') return 'github-enterprise';
  if (host === 'gitlab.com') return 'gitlab';
  if (host.startsWith('gitlab.') || host.startsWith('gitlab-') || brand === 'GitLab Self-Managed') return 'gitlab-self-managed';
  if (host === 'bitbucket.org') return 'bitbucket';
  if (host.startsWith('bitbucket.') || brand === 'Bitbucket Server') return 'bitbucket-datacenter';
  if (host === 'dev.azure.com' || host.endsWith('.visualstudio.com') || host === 'ssh.dev.azure.com') return 'azure-devops';
  return null;
}

export function providerMatchesLink(provider: Pick<ProviderConfig, 'kind' | 'baseUrl'> | null | undefined, link: Pick<RepoWebLink, 'host' | 'provider'> | null | undefined): boolean {
  if (!provider || !link) return false;
  const inferred = inferProviderKindFromLink(link);
  const family = (kind: string): string => kind.split('-')[0];
  if (inferred) return family(provider.kind) === family(inferred);
  const host = link.host.toLowerCase().replace(/^api\./, '');
  const baseHost = normalizeHost(provider.baseUrl);
  return Boolean(baseHost && baseHost === host);
}

function normalizeHost(raw: string | undefined): string {
  if (!raw) return '';
  try {
    return new URL(raw).hostname.toLowerCase().replace(/^api\./, '');
  } catch {
    return '';
  }
}

/**
 * Picks the integration config that best matches a remote (or an explicit
 * provider id). Connected configs win ties so the first good match is used.
 */
export function selectHostingProvider<T extends Pick<ProviderConfig, 'id' | 'kind' | 'baseUrl' | 'connected'>>(
  providers: readonly T[],
  opts: { explicitId?: string; link?: Pick<RepoWebLink, 'host' | 'provider'> | null; inferredKind?: ProviderKind | null; preferConnected?: boolean } = {},
): T | undefined {
  if (opts.explicitId) {
    const explicit = providers.find((provider) => provider.id === opts.explicitId);
    if (explicit) return explicit;
  }
  if (providers.length === 0) return undefined;
  const kind = opts.inferredKind ?? inferProviderKindFromLink(opts.link);
  const host = opts.link?.host.toLowerCase() ?? '';
  const brand = opts.link?.provider ?? '';
  const preferConnected = opts.preferConnected !== false;
  let best: T | undefined;
  let bestScore = -1;
  for (const provider of providers) {
    let score = 0;
    if (kind && provider.kind === kind) score += 60;
    if (host) {
      if (provider.kind === 'github' && host === 'github.com') score += 80;
      else if (provider.kind === 'gitlab' && host === 'gitlab.com') score += 80;
      else if (provider.kind === 'bitbucket' && host === 'bitbucket.org') score += 80;
      else if (provider.kind === 'azure-devops' && (host === 'dev.azure.com' || host.endsWith('.visualstudio.com'))) score += 80;
      else if (normalizeHost(provider.baseUrl) && normalizeHost(provider.baseUrl) === host.replace(/^api\./, '')) score += 75;
      if (brand) {
        if (brand.includes('GitHub') && provider.kind.startsWith('github')) score += 20;
        if (brand.includes('GitLab') && provider.kind.startsWith('gitlab')) score += 20;
        if (brand.includes('Bitbucket') && provider.kind.startsWith('bitbucket')) score += 20;
        if (brand.includes('Azure') && provider.kind.startsWith('azure')) score += 20;
      }
    }
    if (preferConnected && provider.connected) score += 5;
    if (score > bestScore) {
      best = provider;
      bestScore = score;
    }
  }
  if (best && bestScore > 0) return best;
  if (preferConnected) return providers.find((provider) => provider.connected) ?? providers[0];
  return best ?? providers[0];
}

export function matchProviderRepository(repos: readonly ProviderRepository[], repoFullName: string): ProviderRepository | undefined {
  const wanted = repoFullName.trim().toLowerCase();
  if (!wanted) return undefined;
  const exact = repos.find((repo) => repo.fullName.toLowerCase() === wanted);
  if (exact) return exact;
  return repos.find((repo) => {
    const fromWeb = repo.webUrl ? repoFullNameFromWebUrl(repo.webUrl) : null;
    return Boolean(fromWeb && fromWeb.toLowerCase() === wanted);
  });
}

export function findLocalRepoForFullName<T extends { path: string; remoteUrl?: string }>(
  knownRepos: readonly T[],
  repoFullName: string,
  snapshots?: Record<string, { remotes?: readonly RepoRemoteLike[] } | undefined>,
): T | undefined {
  const wanted = repoFullName.trim().toLowerCase();
  if (!wanted) return undefined;
  return knownRepos.find((repo) => {
    const link = snapshots?.[repo.path]?.remotes?.length
      ? repoWebLinkFromRemotes(snapshots[repo.path]!.remotes)
      : repoWebLink(repo.remoteUrl);
    const scope = prScopeFromLink(link);
    return scope?.repoFullName.toLowerCase() === wanted;
  });
}
