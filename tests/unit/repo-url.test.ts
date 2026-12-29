import { describe, expect, it } from 'vitest';
import { knownRepoWebLink, remoteToWebUrl, repoHostProvider, repoWebLink, repoWebLinkFromRemotes, setSshHostAliases } from '../../src/shared/repoUrl';

describe('repoWebLink', () => {
  it('converts HTTPS GitHub, GitLab and Bitbucket clone URLs to repository pages', () => {
    expect(repoWebLink('https://github.com/malikrajat/atlasgit.git')).toEqual({
      url: 'https://github.com/malikrajat/atlasgit',
      host: 'github.com',
      provider: 'GitHub',
      label: 'Open on GitHub',
    });
    expect(remoteToWebUrl('https://gitlab.com/group/sub/repo.git')).toBe('https://gitlab.com/group/sub/repo');
    expect(remoteToWebUrl('https://github.com/owner/repo/')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('https://user:secret@github.com/owner/repo.git?tab=readme#top')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('https://bitbucket.org/workspace/repo.git')).toBe('https://bitbucket.org/workspace/repo');
  });

  it('converts scp-like SSH remotes and keeps subgroups plus self-hosted hosts', () => {
    expect(remoteToWebUrl('git@github.com:owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('git@gitlab.com:group/sub/repo.git')).toBe('https://gitlab.com/group/sub/repo');
    expect(remoteToWebUrl('git@bitbucket.org:workspace/repo.git')).toBe('https://bitbucket.org/workspace/repo');
    expect(remoteToWebUrl('git@gitlab.example.com:team/project.git')).toBe('https://gitlab.example.com/team/project');
    expect(repoWebLink('git@gitlab.example.com:team/project.git')).toMatchObject({
      provider: 'GitLab Self-Managed',
      label: 'Open on GitLab Self-Managed',
    });
    expect(remoteToWebUrl('github.com:owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('git@github.com:owner/repo.GIT')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('git@git.company.example:team/repo.git')).toBe('https://git.company.example/team/repo');
    expect(repoWebLink('git@git.company.example:team/repo.git')).toMatchObject({
      provider: null,
      label: 'Open on git.company.example',
    });
  });

  it('maps single-label SSH host aliases for multiple accounts to the real public host', () => {
    expect(remoteToWebUrl('git@github-personal:owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('git@github-work:owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('git@gitlab-work:group/sub/repo.git')).toBe('https://gitlab.com/group/sub/repo');
    expect(remoteToWebUrl('git@bitbucket-personal:workspace/repo.git')).toBe('https://bitbucket.org/workspace/repo');
    expect(remoteToWebUrl('ssh://git@github-personal/owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('github-personal:owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(repoWebLink('git@github-work:owner/repo.git')).toMatchObject({
      url: 'https://github.com/owner/repo',
      host: 'github.com',
      provider: 'GitHub',
      label: 'Open on GitHub',
    });
    // Real self-hosted hosts with dots are never rewritten.
    expect(remoteToWebUrl('git@github.example.com:owner/repo.git')).toBe('https://github.example.com/owner/repo');
    expect(remoteToWebUrl('git@gitlab.internal:team/repo.git')).toBe('https://gitlab.internal/team/repo');
  });

  it('resolves arbitrary custom OpenSSH aliases from the user config map', () => {
    setSshHostAliases({ 'my-work': 'github.com', 'client-git': 'gitlab.example.com' });
    try {
      expect(remoteToWebUrl('git@my-work:owner/repo.git')).toBe('https://github.com/owner/repo');
      expect(remoteToWebUrl('ssh://git@client-git/team/project.git')).toBe('https://gitlab.example.com/team/project');
      expect(repoWebLink('git@my-work:owner/repo.git')).toMatchObject({
        url: 'https://github.com/owner/repo',
        host: 'github.com',
        provider: 'GitHub',
        label: 'Open on GitHub',
      });
    } finally {
      setSshHostAliases({});
    }
  });

  it('converts ssh://, git:// and custom HTTP ports', () => {
    expect(remoteToWebUrl('ssh://git@github.com/owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('ssh://git@github.com:22/owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('ssh://git@gitlab.example.com:2222/group/repo.git')).toBe('https://gitlab.example.com/group/repo');
    expect(remoteToWebUrl('git://github.com/owner/repo.git')).toBe('https://github.com/owner/repo');
    expect(remoteToWebUrl('http://gitlab.internal:8080/team/repo.git')).toBe('http://gitlab.internal:8080/team/repo');
  });

  it('converts Azure DevOps HTTPS and SSH remotes', () => {
    expect(remoteToWebUrl('https://org@dev.azure.com/org/project/_git/repo')).toBe('https://dev.azure.com/org/project/_git/repo');
    expect(remoteToWebUrl('git@ssh.dev.azure.com:v3/org/project/repo')).toBe('https://dev.azure.com/org/project/_git/repo');
    expect(remoteToWebUrl('git@ssh.dev.azure.com:v3/org/project/repo.git')).toBe('https://dev.azure.com/org/project/_git/repo');
    expect(remoteToWebUrl('ssh://git@ssh.dev.azure.com/v3/org/project/repo')).toBe('https://dev.azure.com/org/project/_git/repo');
    expect(repoWebLink('git@ssh.dev.azure.com:v3/org/project/repo')?.provider).toBe('Azure DevOps');
    expect(remoteToWebUrl('git@vs-ssh.visualstudio.com:v3/org/project/repo')).toBe('https://org.visualstudio.com/project/_git/repo');
  });

  it('rejects local paths, file URLs and unsupported or incomplete remotes', () => {
    const invalid: (string | null | undefined)[] = [
      '', '   ', 'C:\\work\\repo', 'C:/work/repo', 'D:repo', '\\\\server\\share\\repo', '/home/me/repo', './repo', '../repo', '~/repo',
      'file:///C:/work/repo', 'ftp://example.com/owner/repo.git', 'javascript:alert(1)', 'https://github.com/', 'https://example.com',
      'git@github.com:/absolute/path/repo.git', 'git@github.com:~/repo.git', 'git@github.com:owner\\repo.git', 'foo:bar', null, undefined,
    ];
    for (const remote of invalid) expect(remoteToWebUrl(remote), String(remote)).toBeNull();
  });

  it('honors an explicit no-remote flag on known repositories', () => {
    expect(knownRepoWebLink({ remoteUrl: 'git@github.com:org/repo.git', hasRemote: true })?.url).toBe('https://github.com/org/repo');
    expect(knownRepoWebLink({ remoteUrl: 'git@github.com:org/repo.git' })?.url).toBe('https://github.com/org/repo');
    expect(knownRepoWebLink({ remoteUrl: 'git@github.com:org/repo.git', hasRemote: false })).toBeNull();
    expect(knownRepoWebLink({ remoteUrl: 'https://github.com/org/repo.git', missing: true } as { remoteUrl?: string; hasRemote?: boolean })).not.toBeNull();
  });

  it('labels known providers without guessing unknown hosts', () => {
    expect(repoHostProvider('github.com')).toBe('GitHub');
    expect(repoHostProvider('gitlab.com')).toBe('GitLab');
    expect(repoHostProvider('bitbucket.org')).toBe('Bitbucket');
    expect(repoHostProvider('dev.azure.com')).toBe('Azure DevOps');
    expect(repoHostProvider('github.example.com')).toBe('GitHub Enterprise');
    expect(repoHostProvider('git.company.example')).toBeNull();
  });
});

describe('repoWebLinkFromRemotes', () => {
  it('prefers origin and falls back to other web-capable remotes', () => {
    const originLink = repoWebLinkFromRemotes([
      { name: 'upstream', fetchUrl: 'git@github.com:org/upstream.git' },
      { name: 'origin', fetchUrl: 'https://gitlab.com/team/repo.git' },
    ]);
    expect(originLink?.url).toBe('https://gitlab.com/team/repo');
    expect(originLink?.provider).toBe('GitLab');

    const fallback = repoWebLinkFromRemotes([
      { name: 'origin', fetchUrl: 'C:\\local\\mirror' },
      { name: 'backup', fetchUrl: 'git@github.com:org/repo.git' },
    ]);
    expect(fallback?.url).toBe('https://github.com/org/repo');
  });

  it('uses a push URL when the fetch URL is local and returns null when nothing is browsable', () => {
    expect(repoWebLinkFromRemotes([
      { name: 'origin', fetchUrl: '/local/repo', pushUrl: 'git@bitbucket.org:workspace/repo.git' },
    ])?.url).toBe('https://bitbucket.org/workspace/repo');
    expect(repoWebLinkFromRemotes([{ name: 'origin', fetchUrl: '/local/repo.git' }])).toBeNull();
    expect(repoWebLinkFromRemotes([])).toBeNull();
    expect(repoWebLinkFromRemotes(undefined)).toBeNull();
  });
});
