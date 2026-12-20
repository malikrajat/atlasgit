import type { RepoWebLink } from '../../shared/repoUrl';
import { repoWebLink } from '../../shared/repoUrl';
import { useApp } from '../store';

function errorMessage(err: unknown): string {
  if (typeof err === 'string') return err;
  const e = err as { message?: string; error?: string } | null;
  return e?.message ?? e?.error ?? String(err);
}

/** Opens a parsed repository web link in the default browser, with toast feedback. */
export async function openRepoWebLink(link: RepoWebLink | null | undefined, repoName?: string): Promise<boolean> {
  const s = useApp.getState();
  if (!link) {
    s.toast(
      'info',
      'No repository web page',
      `${repoName ? `“${repoName}” has` : 'This repository has'} no remote URL pointing to a GitHub, GitLab, Bitbucket or Azure DevOps web page. Add or edit a remote URL first.`,
    );
    return false;
  }
  try {
    await window.atlas.app.openExternalUrl(link.url);
    return true;
  } catch (err) {
    s.toast('error', 'Could not open browser', errorMessage(err));
    return false;
  }
}

export async function openRepoRemoteInBrowser(remoteUrl: string | null | undefined, repoName?: string): Promise<boolean> {
  return openRepoWebLink(repoWebLink(remoteUrl), repoName);
}
