import { _electron as electron } from 'playwright';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const dataDir = path.resolve('.tmp/ui-restart-data');
fs.rmSync(dataDir, { recursive: true, force: true });
const sample = path.resolve('.tmp/ui-sample');
const dump = (label) => {
  const db = new DatabaseSync(path.join(dataDir, 'atlasgit.db'));
  const rows = db.prepare("SELECT key, value FROM kv WHERE key LIKE 'sessionLayout:%'").all();
  for (const r of rows) { const v = JSON.parse(r.value); console.log(label, 'kv', { tabs: v.tabs?.map(t => `${t.kind}:${t.title}`), active: v.activeTabId, term: v.terminalOpen, lw: v.leftWidth }); }
  console.log(label, 'known', db.prepare('SELECT path FROM known_repos').all().map(r => r.path));
  db.close();
};
const app = await electron.launch({ args: ['.'], env: { ...process.env, ATLAS_DATA_DIR: dataDir } });
await app.evaluate(({ dialog }, samplePath) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [samplePath] }); }, sample);
const page = await app.firstWindow();
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE-ERR', m.text().slice(0, 200)); });
await page.waitForSelector('.app-shell');
await page.getByRole('button', { name: 'Open Repository' }).first().click();
await page.waitForSelector('.graph-row');
await page.waitForTimeout(800);
console.log('APP1 layout:', JSON.stringify(await page.evaluate(() => window.atlas.layout.get().then(l => ({ tabs: l.tabs.map(t => [t.kind, t.title]), active: l.activeTabId })))));
// open radar via palette
await page.keyboard.press('Control+p');
await page.waitForSelector('.cmd-palette');
await page.locator('.cmd-input-wrap input').fill('Open Radar');
await page.waitForTimeout(150);
await page.locator('.cmd-item').first().click();
await page.waitForTimeout(500);
console.log('APP1 layout after radar:', JSON.stringify(await page.evaluate(() => window.atlas.layout.get().then(l => ({ tabs: l.tabs.map(t => [t.kind, t.title]), active: l.activeTabId })))));
dump('APP1');
// navigate back to repo tab
await page.locator('.tab', { hasText: 'ui-sample' }).click();
await page.waitForTimeout(400);
console.log('APP1 active tab:', await page.locator('.tab.active').innerText());
congrats: {
  console.log('APP1 layout end:', JSON.stringify(await page.evaluate(() => window.atlas.layout.get().then(l => ({ tabs: l.tabs.map(t => [t.kind, t.title]), active: l.activeTabId })))));
  break congrats;
}
dump('APP1b');
await app.close();
dump('AFTER-CLOSE');
const app2 = await electron.launch({ args: ['.'], env: { ...process.env, ATLAS_DATA_DIR: dataDir } });
const page2 = await app2.firstWindow();
page2.on('console', (m) => { if (m.type() === 'error') console.log('APP2 CONSOLE-ERR', m.text().slice(0, 300)); });
page2.on('pageerror', (e) => console.log('APP2 PAGEERROR', e.message));
await page2.waitForSelector('.app-shell');
console.log('APP2 layout soon:', JSON.stringify(await page2.evaluate(() => window.atlas.layout.get().then(l => ({ tabs: l.tabs.map(t => [t.kind, t.title]), active: l.activeTabId })))));
await page2.waitForTimeout(2500);
console.log('APP2 tabs:', await page2.locator('.tab').allInnerTexts(), 'active:', await page2.locator('.tab.active').allInnerTexts());
console.log('APP2 layout after:', JSON.stringify(await page2.evaluate(() => window.atlas.layout.get().then(l => ({ tabs: l.tabs.map(t => [t.kind, t.title]), active: l.activeTabId })))));
await page2.waitForTimeout(300);
dump('APP2');
await app2.close();
