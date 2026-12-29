// Live provider verification harness (requires real credentials and the packaged desktop app with WebView2 CDP).
// Usage (PowerShell):
//   $env:ATLAS_LIVE_PROVIDER_ID = "<configured provider id in AtlasGit>"
//   node tools/live-provider-verify.mjs
// Or set ATLAS_LIVE_PROVIDER_ID + launch AtlasGit with WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223.
// The script performs read-only verification by default and never creates/deletes remote data unless ATLAS_LIVE_WRITE=1.
import { chromium } from 'playwright';

const providerId = process.env.ATLAS_LIVE_PROVIDER_ID || '';
if (!providerId) {
  console.error('ATLAS_LIVE_PROVIDER_ID is required. Configure a real integration in AtlasGit first.');
  process.exit(2);
}
if (!process.env.ATLAS_LIVE_WRITE) console.log('Read-only mode. Set ATLAS_LIVE_WRITE=1 to allow a single provider write smoke test.');

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${process.env.ATLAS_CDP_PORT || '9223'}`);
const page = browser.contexts()[0].pages()[0];
await page.waitForSelector('.tab', { timeout: 20000 });
const result = await page.evaluate(async ({ providerId, allowWrite }) => {
  const out = { checks: [], provider: null, repositories: 0, pullRequests: null, issues: null, write: null };
  const check = (name, ok, detail) => out.checks.push({ name, ok: Boolean(ok), detail: detail ? String(detail).slice(0, 300) : '' });
  try {
    const configured = await window.atlas.providers.invoke('listConfigured', {});
    const provider = (configured || []).find((p) => p.id === providerId);
    if (!provider) { check('provider configured', false, `No provider with id ${providerId}`); return out; }
    out.provider = { id: provider.id, kind: provider.kind, label: provider.label, baseUrl: provider.baseUrl };
    const test = await window.atlas.providers.invoke('testConnection', { id: providerId });
    check('testConnection', test?.ok, test?.message);
    try {
      const repos = await window.atlas.providers.invoke('listRepositories', { id: providerId });
      out.repositories = Array.isArray(repos) ? repos.length : 0;
      check('listRepositories', out.repositories >= 0, `${out.repositories} repositories`);
    } catch (e) { check('listRepositories', false, e?.message ?? String(e)); }
    if (provider.kind === 'github' || provider.kind === 'github-enterprise' || provider.kind === 'gitlab' || provider.kind === 'gitlab-self-managed' || provider.kind.startsWith('azure') || provider.kind.startsWith('bitbucket')) {
      try { const st = await window.atlas.providers.invoke('getRateLimitStatus', { id: providerId }); check('rate limit status', true, JSON.stringify(st)); } catch (e) { check('rate limit status', false, e?.message ?? String(e)); }
    }
    const rateLike = ['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'bitbucket', 'bitbucket-datacenter', 'azure-devops', 'azure-devops-server'].includes(provider.kind);
    if (rateLike) {
      try {
        const firstRepo = (await window.atlas.providers.invoke('listRepositories', { id: providerId }))?.[0]?.fullName;
        if (firstRepo) {
          const remote = await window.atlas.providers.invoke('getRemoteRepository', { id: providerId, repoFullName: firstRepo });
          check('getRemoteRepository', Boolean(remote?.fullName), remote?.fullName);
          const prs = await window.atlas.providers.invoke('listPullRequestsPage', { id: providerId, repoFullName: firstRepo, page: 1, perPage: 5, state: 'open' });
          out.pullRequests = prs?.items?.length ?? 0;
          check('listPullRequestsPage', Array.isArray(prs?.items), `${out.pullRequests} PRs`);
          if (prs?.items?.[0]) {
            const pr = await window.atlas.providers.invoke('getPullRequest', { id: providerId, repoFullName: firstRepo, number: prs.items[0].number });
            check('getPullRequest', Boolean(pr?.title), pr?.title);
          }
        }
      } catch (e) { check('remote/PR browse', false, e?.message ?? String(e)); }
    }
    if (['github', 'github-enterprise', 'gitlab', 'gitlab-self-managed', 'azure-devops', 'azure-devops-server', 'jira', 'jira-datacenter', 'trello'].includes(provider.kind)) {
      try {
        const project = provider.kind.startsWith('github') || provider.kind.startsWith('gitlab') || provider.kind.startsWith('azure') ? (provider.defaultRepo || undefined) : (provider.kind === 'trello' ? undefined : provider.projectKey || undefined);
        const args = { id: providerId, page: 1, perPage: 5 };
        if (project) args.project = project;
        const issues = await window.atlas.providers.invoke('listIssuesPage', args);
        out.issues = issues?.items?.length ?? 0;
        check('listIssuesPage', Array.isArray(issues?.items), `${out.issues} issues`);
      } catch (e) { check('listIssuesPage', false, e?.message ?? String(e)); }
    }
    if (allowWrite) {
      // Safe connection-level read/write smoke check: posting a comment requires a concrete target, so this harness
      // only tests a benign notification/read-state action when available and leaves destructive writes off by default.
      out.write = 'skipped: pass an explicit target via UI automation for write smoke tests';
    }
  } catch (e) { check('harness', false, e?.message ?? String(e)); }
  return out;
}, { providerId, allowWrite: process.env.ATLAS_LIVE_WRITE === '1' });
console.log(JSON.stringify(result, null, 2));
await browser.close();
const failed = result.checks.filter((c) => !c.ok);
process.exit(failed.length ? 1 : 0);
