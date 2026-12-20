import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
const dataDir = path.resolve('.tmp/ui-flows-data');
fs.rmSync(dataDir, { recursive: true, force: true });
const sample = path.resolve('.tmp/ui-flows-repo');
fs.rmSync(sample, { recursive: true, force: true });
fs.cpSync(path.resolve('.tmp/ui-sample'), sample, { recursive: true, verbatimSymlinks: true });
const app = await electron.launch({ args: ['.'], env: { ...process.env, ATLAS_DATA_DIR: dataDir } });
await app.evaluate(({ dialog }, samplePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [samplePath] }); }, sample);
const page = await app.firstWindow();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push('CONSOLE ' + m.text().slice(0, 500)); });
page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message + '\n' + (e.stack ?? '').slice(0, 500)));
const step = async (name, fn) => { try { await fn(); console.log('OK', name); } catch (e) { console.log('FAIL', name, String(e).slice(0, 500)); await page.screenshot({ path: `.tmp/screenshots/fail-${name.replace(/[^a-z0-9]+/gi, '-')}.png` }); } };
const palette = async (text) => {
  await page.keyboard.press('Control+p');
  await page.waitForSelector('.cmd-palette', { timeout: 4000 });
  await page.locator('.cmd-input-wrap input').fill(text);
  await page.waitForTimeout(150);
  const first = page.locator('.cmd-item').first();
  console.log('   palette first:', (await first.innerText()).replace(/\n/g, ' | '));
  await first.click();
};

await page.waitForSelector('.app-shell', { timeout: 20000 });
await step('open repo', async () => {
  await page.getByRole('button', { name: 'Open Repository' }).first().click();
  await page.waitForSelector('.graph-row', { timeout: 20000 });
});
await page.waitForTimeout(800);
let rows0 = await page.locator('.graph-row').count();

await step('stage + commit', async () => {
  const row = page.locator('.right-panel .file-row', { hasText: 'src/debug.ts' }).first();
  await row.hover();
  await row.locator('button', { hasText: 'Stage File' }).click();
  await page.waitForTimeout(1200);
  console.log('   unstaged rows after stage:', await page.locator('.right-panel .file-row', { hasText: 'src/debug.ts' }).count(), 'staged section?', await page.locator('.right-panel').innerText().then(t => t.includes('Staged Files')));
  await page.locator('.composer-summary').fill('test: commit from UI flow');
  await page.locator('.composer-actions button', { hasText: 'Commit' }).click();
  await page.waitForSelector('.graph-row:has-text("test: commit from UI flow")', { timeout: 15000 });
});
await page.waitForTimeout(500);
let rows1 = await page.locator('.graph-row').count();
console.log('graph rows before/after', rows0, rows1);
console.log('selected subject after commit:', await page.locator('.cm-subject').first().innerText().catch(() => 'none'));

await step('create branch via palette', async () => {
  await palette('Create Branch');
  await page.waitForSelector('.modal');
  await page.locator('.modal input.input').first().fill('feature/pw-flow');
  await page.locator('.modal button[type=submit]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 10000 });
  await page.waitForFunction(() => document.body.innerText.includes('feature/pw-flow'), null, { timeout: 8000 });
});
await page.waitForTimeout(500);
console.log('left branches include feature/pw-flow:', (await page.locator('.left-panel').innerText()).includes('feature/pw-flow'));

await step('preferences sections', async () => {
  await page.keyboard.press('Control+,');
  await page.waitForSelector('.pref-overlay', { timeout: 5000 });
  const items = page.locator('.pref-nav-item');
  const n = await items.count();
  console.log('   pref sections:', n);
  for (let i = 0; i < n; i++) {
    const label = (await items.nth(i).innerText()).split('\n')[0];
    await items.nth(i).click();
    await page.waitForTimeout(350);
    const h2 = await page.locator('.pref-content h2').first().innerText().catch(() => 'NO H2');
    console.log('   pref', label, '->', h2.replace(/\n/g, ' '));
  }
  await page.screenshot({ path: '.tmp/screenshots/66-prefs-about.png' });
  await page.locator('.pref-exit').click();
  await page.waitForSelector('.pref-overlay', { state: 'detached', timeout: 5000 });
});

await step('open pages via palette', async () => {
  for (const [cmd, heading] of [['Open Radar', 'Radar'], ['Open Pull Requests', 'Pull Requests'], ['Open Issues', 'Issues'], ['Open Repository Management', 'Repositories & Groups'], ['Open Team & Organization', 'Team & Organization']]) {
    await palette(cmd);
    await page.waitForTimeout(700);
    const h = await page.locator('.app-body h1, .app-body h2').first().innerText().catch(() => 'none');
    console.log('   page', cmd, '->', h.replace(/\n/g, ' '), h.includes(heading) ? 'MATCH' : 'MISMATCH');
  }
  await page.screenshot({ path: '.tmp/screenshots/67-team-page.png' });
});

await step('terminal + agents panel', async () => {
  await page.locator('.tab', { hasText: 'ui-flows-repo' }).first().click();
  await page.waitForTimeout(500);
  await palette('Toggle Terminal Panel');
  await page.waitForTimeout(700);
  console.log('   terminal visible:', await page.locator('.terminal-panel').count(), 'empty:', (await page.locator('.terminal-empty').innerText().catch(() => 'none')).replace(/\n/g, ' | ').slice(0, 80));
  await page.screenshot({ path: '.tmp/screenshots/68-terminal-empty.png' });
  const agentsBtn = page.locator('.left-panel .segmented button', { hasText: 'Agent Tideboard' }).first();
  if (await agentsBtn.count()) { await agentsBtn.click(); await page.waitForTimeout(500); console.log('   left agents text:', (await page.locator('.left-panel').innerText()).replace(/\n/g, ' | ').slice(0, 140)); }
});

await app.close();
const app2 = await electron.launch({ args: ['.'], env: { ...process.env, ATLAS_DATA_DIR: dataDir } });
const page2 = await app2.firstWindow();
const errors2 = [];
page2.on('console', (m) => { if (m.type() === 'error') errors2.push(m.text().slice(0, 300)); });
page2.on('pageerror', (e) => errors2.push('PAGEERROR ' + e.message));
await page2.waitForSelector('.app-shell', { timeout: 20000 });
await page2.waitForTimeout(3500);
console.log('RESTART tabs:', (await page2.locator('.tab').allInnerTexts()).map(t => t.replace(/\n/g, ' ')));
console.log('RESTART active tab:', await page2.locator('.tab.active').allInnerTexts());
console.log('RESTART graph rows:', await page2.locator('.graph-row').count(), 'terminal:', await page2.locator('.terminal-panel').count());
await page2.screenshot({ path: '.tmp/screenshots/69-restart-restored.png' });
await app2.close();
console.log('ERRORS1', JSON.stringify(errors, null, 1));
console.log('ERRORS2', JSON.stringify(errors2, null, 1));
