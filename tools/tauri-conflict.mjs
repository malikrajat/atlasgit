import { chromium } from 'playwright';
import http from 'node:http';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const page = browser.contexts()[0].pages()[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE-ERR', m.text().slice(0, 400)); } });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
const step = async (name, fn) => {
  try { await fn(); console.log('OK', name); }
  catch (e) { console.log('FAIL', name, String(e).slice(0, 500)); await page.screenshot({ path: `.tmp/screenshots/rust-conflict-fail-${name.replace(/[^a-z0-9]+/gi, '-')}.png` }).catch(() => {}); }
};

await page.waitForSelector('.graph-row', { timeout: 20000 });
await page.waitForTimeout(1500);
console.log('tabs:', (await page.locator('.tab').allInnerTexts()).map(t => t.replace(/\n/g, ' ')));
console.log('right panel head:', (await page.locator('.right-panel').innerText()).replace(/\n/g, ' | ').slice(0, 260));
console.log('conflict rows:', await page.locator('.right-panel .file-row').count());

await step('open conflict editor', async () => {
  await page.locator('.right-panel .file-row', { hasText: 'conflict.txt' }).first().click();
  await page.waitForSelector('.conflict-view', { timeout: 8000 });
  await page.waitForSelector('.conflict-seg-card', { timeout: 8000 });
  console.log('   segments:', await page.locator('.conflict-seg-card').count(), 'panes:', await page.locator('.conflict-pane').count());
  await page.screenshot({ path: '.tmp/screenshots/74-rust-conflict-editor.png' });
});

await step('quick accept Incoming + mark resolved', async () => {
  const card = page.locator('.conflict-seg-card').first();
  await card.locator('.csg-btn', { hasText: 'Incoming' }).click();
  await page.waitForTimeout(300);
  const outputText = await page.locator('.conflict-output-wrap').innerText();
  console.log('   output includes incoming marker:', outputText.includes('incoming'));
  await page.locator('.conflict-top button', { hasText: 'Save & Mark Resolved' }).click();
  await page.waitForFunction(() => document.body.innerText.includes('File marked as resolved'), null, { timeout: 8000 });
  console.log('   resolved saved');
});

await step('second conflict via WIP row', async () => {
  // Return to working changes in right panel
  await page.locator('.conflict-top button', { hasText: 'Back' }).click();
  await page.waitForTimeout(600);
  if (!(await page.locator('.right-panel .file-row', { hasText: 'ai.txt' }).count())) {
    await page.locator('.right-panel .rp-top button').first().click().catch(() => {});
    await page.waitForTimeout(400);
  }
  const row = page.locator('.right-panel .file-row', { hasText: 'ai.txt' }).first();
  await row.hover();
  await row.locator('button', { hasText: 'Resolve' }).click();
  await page.waitForSelector('.conflict-seg-card', { timeout: 8000 });
  console.log('   second editor segments:', await page.locator('.conflict-seg-card').count());
});

await step('AI auto-resolve second conflict', async () => {
  const server = http.createServer((req, res) => {
    req.on('data', () => {});
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'const merged = true;\n' } }], usage: { prompt_tokens: 30, completion_tokens: 6 } }));
    });
  });
  await new Promise((r) => server.listen(18998, '127.0.0.1', r));
  try {
    await page.evaluate(async () => {
      const saved = await window.atlas.ai.invoke('saveProvider', { label: 'Mock Conflict AI', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:18998/v1', model: 'mock-merge', apiKey: 'sk-test-ai-merge-123456' });
      await window.atlas.settings.update({ ai: { enabled: true, activeProviderId: saved.id, confirmBeforeSend: true } });
    });
    // Reload the frontend so it bootstraps the newly configured provider/preferences (same as a real user launching the app).
    await page.reload();
    await page.waitForSelector('.graph-row', { timeout: 20000 });
    await page.waitForTimeout(1500);
    await page.locator('.right-panel .file-row', { hasText: 'ai.txt' }).first().click();
    await page.waitForSelector('.conflict-seg-card', { timeout: 8000 });
    await page.locator('.conflict-top button', { hasText: 'Suggest resolution with AI' }).click();
    await page.waitForSelector('.modal', { timeout: 8000 });
    await page.locator('.modal button', { hasText: 'Send to AI' }).click();
    await page.waitForSelector('.ai-preview-panel', { timeout: 12000 });
    console.log('   AI suggestion:', (await page.locator('.ai-preview-panel pre').innerText()).trim());
    await page.locator('.ai-preview-panel button', { hasText: 'Apply to Output' }).click();
    await page.waitForTimeout(400);
    await page.locator('.conflict-top button', { hasText: 'Save & Mark Resolved' }).click();
    await page.waitForFunction(() => document.body.innerText.includes('File marked as resolved'), null, { timeout: 8000 });
    console.log('   AI-resolved file saved and staged');
    await page.screenshot({ path: '.tmp/screenshots/75-rust-conflict-ai.png' });
  } finally { server.close(); }
});

await step('finish merge in right panel', async () => {
  await page.locator('.conflict-top button', { hasText: 'Back' }).click();
  await page.waitForTimeout(800);
  if (!(await page.locator('.composer').count())) {
    await page.locator('.right-panel .rp-top button').first().click().catch(() => {});
    await page.waitForTimeout(600);
    if (!(await page.locator('.composer').count())) await page.locator('.tab', { hasText: 'rust-conflict-repo' }).first().click();
  }
  await page.waitForTimeout(500);
  const panelText = (await page.locator('.right-panel').innerText()).replace(/\n/g, ' | ');
  console.log('   right panel:', panelText.slice(0, 200));
  const cont = page.locator('.right-panel button', { hasText: /Continue merge/i }).first();
  if (await cont.count()) { await cont.click(); await page.waitForTimeout(1500); console.log('   clicked Continue merge'); }
  else console.log('   no Continue merge button visible');
  const after = (await page.locator('.right-panel').innerText()).replace(/\n/g, ' | ');
  console.log('   after:', after.slice(0, 160));
});

await page.screenshot({ path: '.tmp/screenshots/76-rust-conflict-after.png' });
console.log('errors', errors.length);
await browser.close();
