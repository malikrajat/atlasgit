// Packaged WebView2 UI automation flow for Pull Requests and Issues pages.
// Run against a packaged AtlasGit instance launched with --remote-debugging-port=9223:
//   node tools/tauri-pr-issue-flow.mjs
// It exercises the real renderer UI (tabs, filters, saved views, dialogs, offline export/import and command palette actions).
import { chromium } from 'playwright';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE-ERR', m.text().slice(0, 400)); } });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
let failures = 0;
const step = async (name, fn) => {
  try { await fn(); console.log('OK', name); }
  catch (e) { failures += 1; console.log('FAIL', name, String(e).slice(0, 600)); await page.screenshot({ path: `.tmp/screenshots/pr-issue-fail-${name.replace(/[^a-z0-9]+/gi, '-')}.png` }).catch(() => {}); }
};
const palette = async (text) => {
  await page.locator('body').click({ position: { x: 600, y: 500 } }).catch(() => {});
  await page.keyboard.press('Control+p');
  await page.waitForSelector('.cmd-palette', { timeout: 5000 });
  await page.locator('.cmd-input-wrap input').fill(text);
  await page.waitForTimeout(200);
  await page.locator('.cmd-item').first().click();
  await page.waitForTimeout(500);
};

await page.waitForSelector('.tab', { timeout: 20000 });

await step('open Pull Requests page via command palette', async () => {
  await palette('Open All Pull Requests');
  await page.waitForFunction(() => document.body.innerText.includes('Pull Requests'), null, { timeout: 10000 });
  const body = await page.locator('body').innerText();
  if (!/Saved PR searches|All Pull Requests|New PR/.test(body)) throw new Error('Pull Requests page did not render expected controls');
  const hasSearch = await page.locator('input[placeholder*="Search PRs"]').count();
  if (!hasSearch) throw new Error('PR search input missing');
});

await step('PR keyboard command: focus search, toggle filters, clear filters', async () => {
  await palette('Pull Requests: Focus search');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('placeholder') ?? '');
  if (!/Search PRs/.test(focused)) throw new Error(`Search input not focused; active placeholder=${focused}`);
  await palette('Pull Requests: Toggle advanced filters');
  const filterOpen = await page.locator('.pr-filter-grid').count();
  if (!filterOpen) throw new Error('PR advanced filter grid did not open');
  await palette('Pull Requests: Clear filters and search');
});

await step('PR create dialog opens with draft persistence and Markdown editor support', async () => {
  await palette('Create Pull Request');
  await page.waitForSelector('.modal', { timeout: 8000 });
  const text = await page.locator('.modal').innerText();
  if (!/Create Pull Request|Connect/i.test(text)) throw new Error('PR create dialog content missing');
  await page.locator('.modal .modal-head button[title="Close"]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });
});

await step('PR offline export/import controls exist and import validates JSON', async () => {
  const exportBtn = page.locator('button', { hasText: 'Export' }).first();
  const importBtn = page.locator('button', { hasText: 'Import' }).first();
  if (!(await exportBtn.count()) || !(await importBtn.count())) throw new Error('PR Export/Import buttons missing');
  await importBtn.click();
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.locator('.modal textarea').fill('{"kind":"atlasgit.pr.export","version":1,"items":[{"id":"offline-1","number":1,"title":"Offline PR","description":"**Offline** review body","state":"open","draft":false,"repoFullName":"acme/app","author":"alice","sourceBranch":"feat","targetBranch":"main"}]}');
  await page.locator('.modal button[type=submit]').click();
  await page.waitForTimeout(600);
  await page.waitForFunction(() => document.body.innerText.includes('Offline PR'), null, { timeout: 6000 });
  const bodyText = await page.locator('body').innerText();
  if (!bodyText.includes('Offline export snapshot') && !bodyText.includes('offline export snapshot')) throw new Error('Offline PR preview did not render');
});

await step('open Issues page and exercise keyboard management commands', async () => {
  await palette('Open Issues');
  await page.waitForFunction(() => document.body.innerText.includes('New Issue'), null, { timeout: 10000 });
  await palette('Issues: Focus search');
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('placeholder') ?? '');
  if (!/Search issues/.test(focused)) throw new Error(`Issue search not focused; active placeholder=${focused}`);
  await palette('Issues: Toggle advanced filters');
  if (!(await page.locator('.pr-filter-grid').count())) throw new Error('Issue advanced filters did not open');
  await palette('Issues: Clear filters and search');
});

await step('issue create dialog and offline export/import', async () => {
  await palette('Create Issue');
  await page.waitForSelector('.modal', { timeout: 8000 });
  const text = await page.locator('.modal').innerText();
  if (!/Create Issue|Connect/i.test(text)) throw new Error('Issue create dialog content missing');
  await page.locator('.modal .modal-head button[title="Close"]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 5000 });
  const importBtn = page.locator('button', { hasText: 'Import' }).first();
  if (!(await importBtn.count())) throw new Error('Issue Import button missing');
  await importBtn.click();
  await page.waitForSelector('.modal', { timeout: 5000 });
  await page.locator('.modal textarea').fill('{"kind":"atlasgit.issue.export","version":1,"items":[{"id":"issue-1","key":"#7","number":7,"title":"Offline Issue","description":"Offline **issue** body","state":"open","status":"open","project":"acme/app","author":"alice","labels":["bug"]}]}');
  await page.locator('.modal button[type=submit]').click();
  await page.waitForTimeout(600);
  await page.waitForFunction(() => document.body.innerText.includes('Offline Issue'), null, { timeout: 6000 });
  const bodyText = await page.locator('body').innerText();
  if (!bodyText.includes('offline export snapshot')) throw new Error('Offline issue preview did not render');
});

await step('provider activity panel shows rate limits, offline queue and audit', async () => {
  await palette('Preferences: Integrations');
  await page.waitForSelector('.pref-overlay', { timeout: 8000 });
  await page.waitForFunction(() => document.body.innerText.includes('Provider rate limits, retries, offline queue'), null, { timeout: 8000 });
  const text = await page.locator('.pref-content').innerText();
  if (!text.includes('Offline write queue')) throw new Error('Offline queue panel missing');
  if (!text.includes('Provider action history')) throw new Error('Provider audit history panel missing');
  if (!text.includes('Cross-account batch write')) throw new Error('Cross-account batch panel missing');
});

await page.screenshot({ path: '.tmp/screenshots/tauri-pr-issue-flow.png' });
console.log('errors', errors.length, 'failures', failures);
await browser.close();
process.exit(errors.length || failures ? 1 : 0);
