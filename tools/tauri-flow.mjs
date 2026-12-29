import { chromium } from 'playwright';
import http from 'node:http';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE-ERR', m.text().slice(0, 400)); } });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
const step = async (name, fn) => {
  try { await fn(); console.log('OK', name); }
  catch (e) { console.log('FAIL', name, String(e).slice(0, 500)); await page.screenshot({ path: `.tmp/screenshots/rust-fail-${name.replace(/[^a-z0-9]+/gi, '-')}.png` }).catch(() => {}); }
};
const palette = async (text) => {
  await page.locator('body').click({ position: { x: 600, y: 500 } }).catch(() => {});
  await page.keyboard.press('Control+p');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.locator('.cmd-input-wrap input').fill(text);
  await page.waitForTimeout(200);
  await page.locator('.cmd-item').first().click();
};

await page.waitForSelector('.graph-row', { timeout: 20000 });
await page.waitForTimeout(1200);
const rows0 = await page.locator('.graph-row').count();
console.log('initial graph rows', rows0, 'tabs', await page.locator('.tab').allInnerTexts());

await step('select commit + tree view', async () => {
  await page.locator('.graph-row', { hasText: 'feat: add name formatter' }).first().click();
  await page.waitForSelector('.cm-subject', { timeout: 8000 });
  console.log('   subject:', await page.locator('.cm-subject').first().innerText(), 'files:', await page.locator('.commit-detail .file-row').count());
  await page.locator('.commit-detail .segmented button', { hasText: 'Tree' }).click();
  await page.waitForTimeout(300);
  console.log('   tree folders:', await page.locator('.commit-detail .tree-folder').count());
  await page.getByTitle('Back to working changes').click();
  await page.waitForSelector('.composer', { timeout: 5000 });
  await page.locator('.right-panel .rp-subbar .segmented button', { hasText: 'Path' }).click();
  await page.waitForTimeout(300);
});

await step('stage + commit', async () => {
  const row = page.locator('.right-panel .file-row', { hasText: 'src/debug.ts' }).first();
  await row.hover();
  await row.locator('button', { hasText: 'Stage File' }).click();
  await page.waitForTimeout(1200);
  await page.locator('.composer-summary').fill('test: commit from rust flow');
  await page.locator('.composer-actions button').filter({ hasText: /^Commit$/ }).first().click();
  await page.waitForSelector('.graph-row:has-text("test: commit from rust flow")', { timeout: 15000 });
});
console.log('graph rows after commit', await page.locator('.graph-row').count(), 'subject', await page.locator('.cm-subject').first().innerText().catch(() => 'none'));

await step('create branch', async () => {
  await palette('Create Branch');
  await page.waitForSelector('.modal');
  await page.locator('.modal input.input').first().fill('feature/rust-flow');
  await page.locator('.modal button[type=submit]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  await page.waitForFunction(() => document.body.innerText.includes('feature/rust-flow'), null, { timeout: 8000 });
});
console.log('left branches has feature/rust-flow:', (await page.locator('.left-panel').innerText()).includes('feature/rust-flow'));

await step('preferences all sections', async () => {
  await page.keyboard.press('Control+,');
  await page.waitForSelector('.pref-overlay', { timeout: 5000 });
  const items = page.locator('.pref-nav-item');
  const n = await items.count();
  for (let i = 0; i < n; i++) {
    const label = (await items.nth(i).innerText()).split('\n')[0];
    await items.nth(i).click();
    await page.waitForTimeout(450);
    const h2 = await page.locator('.pref-content h2').first().innerText().catch(() => 'NO H2');
    console.log('   pref', label, '->', h2.replace(/\n/g, ' '));
  }
  await page.screenshot({ path: '.tmp/screenshots/72-rust-prefs.png' });
  await page.locator('.pref-exit').click();
  await page.waitForSelector('.pref-overlay', { state: 'detached', timeout: 5000 });
});

await step('AI provider with mock OpenAI endpoint', async () => {
  const server = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'feat: mock AI commit' } }], usage: { prompt_tokens: 12, completion_tokens: 4 } }));
    });
  });
  await new Promise((r) => server.listen(18999, '127.0.0.1', r));
  try {
    const res = await page.evaluate(async () => {
      const saved = await window.atlas.ai.invoke('saveProvider', { label: 'Mock AI', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:18999/v1', model: 'mock-model', apiKey: 'sk-test-123456789' });
      const test = await window.atlas.ai.invoke('testProvider', { id: saved.id });
      await window.atlas.settings.update({ ai: { enabled: true, activeProviderId: saved.id } });
      return { saved, test };
    });
    console.log('   saved configured:', res.saved.configured, 'hasKey:', res.saved.hasKey, 'test:', JSON.stringify(res.test));
    const tabTitle = await page.locator('.tab', { hasText: 'rust-flow-repo' }).first().getAttribute('title');
    console.log('   repo path:', tabTitle);
    const gen = await page.evaluate(async (repoPath) => {
      try { return await window.atlas.ai.invoke('generate', { feature: 'commit-message', repoPath, payload: {} }); }
      catch (e) { return { error: String(e) }; }
    }, tabTitle);
    console.log('   generate result:', JSON.stringify(gen).slice(0, 300));
    const usage = await page.evaluate(() => window.atlas.ai.invoke('usage', { limit: 10 }));
    console.log('   usage entries:', usage.entries.length, 'today:', JSON.stringify(usage.today));
  } finally { server.close(); }
});

await page.screenshot({ path: '.tmp/screenshots/73-rust-after-flow.png' });
console.log('errors', errors.length);
await browser.close();
