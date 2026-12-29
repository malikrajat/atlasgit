/**
 * Turns raw Git / runtime error text into a friendly, scannable report for the
 * error pop-up: a meaningful title, a short summary, an actionable hint and the
 * complete raw output (so nothing important is hidden in a tiny toast).
 */

export interface ErrorReport {
  title: string;
  summary: string;
  hint?: string;
  details?: string;
}

/** Short, actionable next step for common Git failures. The raw error is always preserved. */
export function gitErrorHint(message: string): string | null {
  const m = message || '';
  if (/index\.lock/i.test(m)) return 'Another Git process may still be using this repository. Close it or wait a few seconds, then try again.';
  if (/not fully merged/i.test(m)) return 'Force delete only if you are sure those commits are no longer needed.';
  if (/conflict|CONFLICT|unmerged/i.test(m)) return 'Open the Merge Tool from the right panel, resolve and stage each file, then click Continue.';
  if (/non-fast-forward|\[rejected\]|rejected|fetch first|diverged/i.test(m)) return 'The remote has commits your branch does not have. Pull the remote changes first (or use Force push with lease only after reviewing what would be overwritten), then push again.';
  if (/protected branch|GH006|pre-receive hook declined|refusing to allow/i.test(m)) return 'The remote branch policy rejected this push. Push to a feature branch and open a pull request, or check your permission on the protected branch.';
  if (/Permission to .+ denied|returned error: 403|forbidden/i.test(m)) return 'The remote rejected the saved credential (403). For a fine-grained GitHub token, enable access to this repository with Contents: Read and write (or use a token with repo scope). If the credential comes from your system credential manager instead of an AtlasGit account, remove the stale stored credential or add the correct account in Preferences ▸ Integrations and select it under Git account.';
  if (/Authentication failed|could not read Username|terminal prompts disabled|Permission denied|401|403/i.test(m)) return 'Check your token/SSH key in Preferences ▸ Integrations / SSH, then try again.';
  if (/no upstream branch|has no upstream/i.test(m)) return 'Publish the branch with an upstream, or choose an upstream branch first.';
  if (/not a git repository|does not appear to be a git/i.test(m)) return 'Open the repository folder that contains the .git directory.';
  if (/author identity unknown|unable to auto-detect email|empty ident name|please tell me who you are/i.test(m)) return 'Set your Git author name and email in Preferences ▸ Profiles (or in your global Git config), then commit again.';
  if (/could not read (username|password)|terminal prompts disabled/i.test(m)) return 'No Git credential was available. Connect the hosting account in Preferences ▸ Integrations (or sign in with Git Credential Manager), then retry.';
  if (/nothing to commit|no changes added/i.test(m)) return 'Stage your changes first, or tick Allow empty commit in Commit options.';
  if (/Git executable not found|GIT_NOT_FOUND/i.test(m)) return 'Set the correct Git executable path in Preferences ▸ General.';
  if (/hook|pre-commit|pre-push|commit-msg|pre-receive|update hook/i.test(m)) return 'Review the hook output above. Fix the reported problem and retry; only skip hooks when you understand the risk.';
  if (/already exists/i.test(m)) return 'Choose a different name or destination, or remove the existing one first.';
  if (/dubious ownership|safe\.directory/i.test(m)) return 'Git refused to use this repository because its owner differs from your user. Add the folder as a safe directory in Preferences or run `git config --global --add safe.directory <path>`.';
  if (/cannot lock ref|unable to lock|reference already exists/i.test(m)) return 'A ref or lock file is busy or already exists. Wait for the other Git operation to finish and try again.';
  if (/would be overwritten|local changes/i.test(m)) return 'Commit, stash or discard the conflicting local changes, or let AtlasGit carry them with you when switching branches.';
  if (/failed to connect|could not resolve host|network|timed out|timeout/i.test(m)) return 'Check your network connection and the remote URL, then try again.';
  if (/gpg|signing failed|no secret key/i.test(m)) return 'Check your signing key in Preferences ▸ Signing, or turn off commit signing for this profile.';
  return null;
}

function friendlyTitle(title: string, raw: string): string {
  if (/non-fast-forward|fetch first|\[rejected\]/i.test(raw)) return 'Push rejected — the remote has newer commits';
  if (/protected branch|GH006|pre-receive hook declined|refusing to allow/i.test(raw)) return 'Push rejected by remote branch policy';
  if (/Permission to .+ denied|returned error: 403|forbidden/i.test(raw) && /push|remote/i.test(`${title} ${raw}`)) return 'Push rejected — access forbidden (403)';
  if (/Authentication failed|could not read Username|terminal prompts disabled|Permission denied|401/i.test(raw)) return 'Authentication failed — Git could not sign in';
  if (/pre-commit|pre-push|commit-msg|pre-receive|hook/i.test(raw) && /hook|commit|push/i.test(`${title} ${raw}`)) return 'Blocked by a Git hook';
  if (/conflict|CONFLICT|unmerged/i.test(raw) && /merge|rebase|pull|cherry|revert/i.test(`${title} ${raw}`)) return 'Merge conflict needs your decision';
  if (/author identity unknown|unable to auto-detect email|empty ident name|please tell me who you are/i.test(raw)) return 'Git author identity is not set';
  if (/index\.lock/i.test(raw)) return 'Git is busy with another operation';
  if (/nothing to commit|no changes added/i.test(raw)) return 'Nothing to commit';
  if (/dubious ownership|safe\.directory/i.test(raw)) return 'Git blocked this repository folder for safety';
  if (/not a git repository|does not appear to be a git/i.test(raw)) return 'This folder is not a Git repository';
  return title || 'Something went wrong';
}

function pickSummary(raw: string): string {
  const lines = raw.replace(/\r\n/g, '\n').split('\n').map((line) => line.trim()).filter((line) => line && !/^tip:/i.test(line));
  if (lines.length === 0) return 'No additional details were provided.';
  const priority = lines.filter((line) => /^(!\s*\[rejected\]|rejected|remote:|error:|fatal:|hint:|CONFLICT|<<<<<<<)/i.test(line));
  const chosen = priority.length > 0 ? priority.slice(0, 2) : lines.slice(0, 2);
  const cleaned = chosen.map((line) => line.replace(/^(?:error|fatal|remote|hint):\s*/i, '').trim()).filter(Boolean);
  const summary = cleaned.join('\n');
  if (!summary) return lines[0].slice(0, 400);
  return summary.length > 500 ? `${summary.slice(0, 500)}…` : summary;
}

export function buildErrorReport(title: string, rawMessage?: string): ErrorReport {
  const raw = String(rawMessage ?? '').trim();
  const hint = gitErrorHint(`${title}\n${raw}`) ?? undefined;
  const detailLines = raw.split(/\r?\n/).filter((line) => !/^tip:/i.test(line.trim()));
  const details = detailLines.join('\n').trim();
  return {
    title: friendlyTitle(title, raw),
    summary: pickSummary(raw),
    hint,
    details: details || undefined,
  };
}

/** Converts a rejected promise / thrown object into readable text including stderr when present. */
export function errorText(err: unknown): { message: string; detail?: string } {
  if (err && typeof err === 'object') {
    const e = err as Record<string, unknown>;
    const message = typeof e.message === 'string' ? e.message : String(err);
    const bits: string[] = [];
    if (typeof e.stderr === 'string' && e.stderr.trim() && !message.includes(e.stderr.trim())) bits.push(e.stderr.trim());
    if (typeof e.detail === 'string' && e.detail.trim() && !message.includes(e.detail.trim())) bits.push(e.detail.trim());
    return { message, detail: bits.filter(Boolean).join('\n') || undefined };
  }
  return { message: String(err) };
}
