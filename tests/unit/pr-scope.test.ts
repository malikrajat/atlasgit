import { describe, expect, it } from 'vitest';
import {
  findLocalRepoForFullName, inferProviderKindFromLink, matchProviderRepository, prScopeFromRemoteUrl, prScopeFromRemotes,
  repoFullNameFromWebUrl, selectHostingProvider,
} from '../../src/shared/prScope';
import type { ProviderConfig, ProviderRepository } from '../../src/shared/types';

function provider(patch: Partial<ProviderConfig> & Pick<ProviderConfig, 'id' | 'kind'>): ProviderConfig {
  return { label: patch.id, hasToken: true, connected: true, ...patch };
}

describe('pull request repository scope', () => {
  it('derives provider repository identifiers from remote web URLs', () => {
    expect(repoFullNameFromWebUrl('https://github.com/owner/repo')).toBe('owner/repo');
    expect(repoFullNameFromWebUrl('https://gitlab.com/group/sub/repo')).toBe('group/sub/repo');
    expect(repoFullNameFromWebUrl('https://bitbucket.org/workspace/repo')).toBe('workspace/repo');
    expect(repoFullNameFromWebUrl('https://bitbucket.example.com/scm/PROJ/repo')).toBe('PROJ/repo');
    expect(repoFullNameFromWebUrl('https://bitbucket.example.com/projects/PROJ/repos/repo')).toBe('PROJ/repo');
    expect(repoFullNameFromWebUrl('https://dev.azure.com/org/project/_git/repo')).toBe('project/repo');
    expect(repoFullNameFromWebUrl('https://org.visualstudio.com/project/_git/repo')).toBe('project/repo');
    expect(repoFullNameFromWebUrl('https://server/tfs/DefaultCollection/project/_git/repo')).toBe('project/repo');
    expect(repoFullNameFromWebUrl('not a url')).toBeNull();
    expect(repoFullNameFromWebUrl('https://github.com/onlyone')).toBeNull();
  });

  it('reads a repository scope from local remotes', () => {
    expect(prScopeFromRemotes([{ name: 'origin', fetchUrl: 'git@github.com:owner/repo.git' }])).toMatchObject({
      host: 'github.com', provider: 'GitHub', repoFullName: 'owner/repo', webUrl: 'https://github.com/owner/repo',
    });
    expect(prScopeFromRemoteUrl('git@gitlab.example.com:team/sub/repo.git')).toMatchObject({
      repoFullName: 'team/sub/repo',
    });
    expect(prScopeFromRemotes([{ name: 'origin', fetchUrl: 'C:\\local\\repo' }])).toBeNull();
  });

  it('infers provider kinds from hosts', () => {
    expect(inferProviderKindFromLink({ host: 'github.com', provider: 'GitHub' })).toBe('github');
    expect(inferProviderKindFromLink({ host: 'github.example.com', provider: 'GitHub Enterprise' })).toBe('github-enterprise');
    expect(inferProviderKindFromLink({ host: 'gitlab.com', provider: 'GitLab' })).toBe('gitlab');
    expect(inferProviderKindFromLink({ host: 'gitlab.example.com', provider: 'GitLab Self-Managed' })).toBe('gitlab-self-managed');
    expect(inferProviderKindFromLink({ host: 'bitbucket.org', provider: 'Bitbucket' })).toBe('bitbucket');
    expect(inferProviderKindFromLink({ host: 'dev.azure.com', provider: 'Azure DevOps' })).toBe('azure-devops');
    expect(inferProviderKindFromLink({ host: 'git.company.example', provider: null })).toBeNull();
  });

  it('selects the hosting integration that matches the remote', () => {
    const providers = [
      provider({ id: 'gh', kind: 'github', label: 'GitHub', baseUrl: 'https://api.github.com' }),
      provider({ id: 'gl', kind: 'gitlab', label: 'GitLab', baseUrl: 'https://gitlab.com/api/v4' }),
      provider({ id: 'ghe', kind: 'github-enterprise', label: 'GitHub Enterprise', baseUrl: 'https://github.company.com/api/v3' }),
      provider({ id: 'bbs', kind: 'bitbucket-datacenter', label: 'Bitbucket DC', baseUrl: 'https://bitbucket.company.com', connected: false }),
    ];
    expect(selectHostingProvider(providers, { link: { host: 'gitlab.com', provider: 'GitLab' } })?.id).toBe('gl');
    expect(selectHostingProvider(providers, { link: { host: 'github.company.com', provider: 'GitHub Enterprise' } })?.id).toBe('ghe');
    expect(selectHostingProvider(providers, { link: { host: 'bitbucket.company.com', provider: null } })?.id).toBe('bbs');
    expect(selectHostingProvider(providers, { explicitId: 'gh', link: { host: 'gitlab.com', provider: 'GitLab' } })?.id).toBe('gh');
    expect(selectHostingProvider(providers, { link: null })?.id).toBe('gh');
  });

  it('matches provider and local repositories by full name or web URL', () => {
    const repos: ProviderRepository[] = [{
      id: '1', fullName: 'team/repo', name: 'repo', owner: 'team', cloneUrl: 'https://github.com/team/repo.git',
      webUrl: 'https://github.com/team/repo', private: false,
    }];
    expect(matchProviderRepository(repos, 'TEAM/REPO')?.id).toBe('1');
    expect(matchProviderRepository(repos, 'TEAM/REPO')?.fullName).toBe('team/repo');
    expect(matchProviderRepository(repos, 'other/repo')).toBeUndefined();

    const known = [
      { path: 'C:\\work\\repo', remoteUrl: 'git@github.com:Team/Repo.git' },
      { path: 'C:\\work\\other', remoteUrl: 'https://gitlab.com/team/other.git' },
    ];
    expect(findLocalRepoForFullName(known, 'team/repo')?.path).toBe('C:\\work\\repo');
    expect(findLocalRepoForFullName(known, 'missing/repo')).toBeUndefined();
  });
});
