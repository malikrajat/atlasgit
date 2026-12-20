// End-to-end UI verification for atlasgit AI features, multi-select, recompose, AI stash, branch explain,
// provider presets/routing and Agent Sessions against the packaged Tauri release (WebView2 over CDP 9223).
// Usage: node tools/tauri-ai-flow.mjs <path-to-ui-ai-repo>
import { chromium } from 'playwright';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const repo = process.argv[2];
if (!repo) { console.error('usage: node tools/tauri-ai-flow.mjs <repoPath>'); process.exit(2); }
const repoAbs = path.resolve(repo);
const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
const log = (...a) => console.log(...a);
const shots = '.tmp/screenshots';

const orig = git('log', '--format=%H %s').split('\n').map((l) => { const i = l.indexOf(' '); return { sha: l.slice(0, i), subject: l.slice(i + 1) }; });
const bySubject = (s) => orig.find((c) => c.subject === s);
const beta = bySubject('feat: add beta');
const gamma = bySubject('feat: add gamma');
const delta = bySubject('feat: add delta');
if (!beta || !gamma || !delta) throw new Error('test repo is missing expected commits: ' + JSON.stringify(orig));

// ---------- mock AI providers ----------
const aiRequests = [];
function startMock(port, kind) {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body); } catch { /* ignore */ }
      const prompt = (j.messages || []).map((m) => m.content || '').join('\n');
      aiRequests.push({ port, kind, path: req.url, prompt, auth: req.headers.authorization || '' });
      let content;
      if (kind === 'A' && prompt.includes('Selected commits to reorganize')) {
        content = JSON.stringify({ groups: [{ title: 'Combine beta and gamma', message: 'feat: combine beta and gamma', description: 'Combined for a cleaner review history', shas: [beta.sha, gamma.sha] }] });
      } else if (kind === 'A' && prompt.includes('work-in-progress stash message')) {
        content = '"stash: AI wip note"';
      } else if (kind === 'A') {
        content = 'MOCK_A_REPLY';
      } else {
        content = 'MOCK_B_REPLY\n- explanation from the routed explain provider';
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }], usage: { prompt_tokens: 24, completion_tokens: 9 } }));
    });
  });
  return new Promise((resolve, reject) => { server.on('error', reject); server.listen(port, '127.0.0.1', () => resolve(server)); });
}
const serverA = await startMock(18998, 'A');
const serverB = await startMock(18997, 'B');

const failures = [];
function check(cond, msg) { if (!cond) throw new Error('assertion failed: ' + msg); }
async function step(name, fn) {
  try { await fn(); log('OK', name); }
  catch (e) {
    failures.push(name);
    log('FAIL', name, '->', String(e && e.message ? e.message : e).slice(0, 800));
    await page.screenshot({ path: `${shots}/fail-ai-${name.replace(/[^a-z0-9]+/gi, '-')}.png` }).catch(() => {});
  }
}

// ---------- attach over CDP ----------
const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
let page = null;
for (const c of browser.contexts()) for (const p of c.pages()) { log('cdp page:', p.url()); if (!page && (p.url().includes('tauri') || p.url().includes('localhost'))) page = p; }
if (!page) page = browser.contexts()[0].pages()[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); log('CONSOLE-ERR', m.text().slice(0, 400)); } });
page.on('pageerror', (e) => { errors.push(e.message); log('PAGEERROR', e.message); });

async function confirmIfOpen(ms = 700) {
  await page.waitForTimeout(ms);
  const dlg = page.locator('.modal[role=alertdialog]');
  if (await dlg.count() > 0) {
    const title = await dlg.locator('.modal-head h2').first().innerText().catch(() => '');
    await dlg.locator('.modal-foot .btn.primary, .modal-foot .btn.danger').first().click();
    log('   confirmed dialog:', title);
    return title;
  }
  return null;
}
const escapeRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Match a graph row by its exact commit subject (stash snapshot rows reuse the base subject in their prefix).
const commitRow = (subject) => page.locator('.graph-row').filter({ has: page.locator('.graph-msg-subject', { hasText: new RegExp('^' + escapeRe(subject) + '$') }) }).first();
async function closeModalByButton(text) {
  await page.locator('.modal .modal-foot button', { hasText: text }).first().click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 8000 });
}

await page.waitForSelector('.graph-row', { timeout: 30000 });
await page.waitForTimeout(1500);
log('initial graph rows:', await page.locator('.graph-row').count(), 'tabs:', (await page.locator('.tab').allInnerTexts()).map((t) => t.replace(/\n/g, ' ')));

// ===================== 1. Preferences ▸ AI: catalog, providers, custom preset, per-feature routing =====================
await step('preferences-ai-catalog-providers-routing', async () => {
  await page.keyboard.press('Control+,');
  await page.waitForSelector('.pref-overlay', { timeout: 6000 });
  await page.locator('.pref-nav-item', { hasText: 'atlasgit AI' }).first().click();
  await page.waitForTimeout(500);
  check((await page.locator('.pref-content h2').first().innerText()).includes('atlasgit AI'), 'AI section should open');

  const enableRow = page.locator('.pref-row', { hasText: 'Enable atlasgit AI' }).first();
  const enableBox = enableRow.locator('input[type=checkbox]').first();
  if (!(await enableBox.isChecked())) { await enableBox.click(); await page.waitForTimeout(400); }
  check(await enableBox.isChecked(), 'AI master switch should be enabled');

  // --- Provider dialog: catalog + preset search ---
  await page.locator('.integration-card', { hasText: 'Add AI provider' }).first().click();
  await page.waitForSelector('.ai-provider-dialog-body', { timeout: 6000 });
  const presetCount = await page.locator('.ai-preset-card').count();
  const catCount = await page.locator('.ai-cat-pill').count();
  const addedCopy = await page.locator('.integration-card', { hasText: 'Add AI provider' }).innerText();
  log('   preset cards:', presetCount, 'category pills:', catCount, 'add-card copy:', addedCopy.replace(/\n/g, ' | '));
  check(presetCount >= 34, `expected 34+ presets in catalog, got ${presetCount}`);
  check(catCount >= 8, `expected 7 categories + All pill, got ${catCount}`);
  await page.screenshot({ path: `${shots}/80-ai-provider-catalog.png` });

  const search = page.locator('.ai-catalog .commit-search input').first();
  const labelInput = page.locator('.ai-provider-form input[placeholder^="e.g., DeepSeek"]').first();
  const baseInput = page.locator('.ai-provider-form .field', { hasText: 'Base URL' }).locator('input').first();
  const modelInput = page.locator('.ai-provider-form .field', { hasText: /Model \*/ }).locator('input').first();
  const keyInput = page.locator('.ai-provider-form input[type=password]').first();
  const saveBtn = page.locator('.ai-provider-form button.btn.primary').first();

  await search.fill('deepseek'); await page.waitForTimeout(250);
  await page.locator('.ai-preset-card', { hasText: 'DeepSeek' }).first().click();
  await page.waitForTimeout(250);
  const dsPrefill = { label: await labelInput.inputValue(), base: await baseInput.inputValue(), model: await modelInput.inputValue(), kind: await page.locator('.ai-provider-form select.select').first().inputValue() };
  log('   DeepSeek preset prefill:', JSON.stringify(dsPrefill));
  check(dsPrefill.base === 'https://api.deepseek.com/v1' && dsPrefill.model === 'deepseek-chat' && dsPrefill.kind === 'openai-compatible', 'DeepSeek preset should prefill base URL, model and protocol');

  // --- Provider B (explain-routed) from the "Custom OpenAI-compatible / future provider" preset ---
  await search.fill('Custom OpenAI'); await page.waitForTimeout(300);
  await page.locator('.ai-preset-card', { hasText: 'Custom OpenAI-compatible / future provider' }).first().click();
  await page.waitForTimeout(250);
  await labelInput.fill('Mock B (Explain)');
  await baseInput.fill('http://127.0.0.1:18997/v1');
  await modelInput.fill('mock-b');
  await keyInput.fill('sk-test-b-12345');
  await saveBtn.click();
  await page.waitForSelector('.ai-provider-dialog-body', { state: 'detached', timeout: 15000 });
  let provs = await page.evaluate(() => window.atlas.ai.invoke('listProviders', undefined));
  log('   providers after B:', provs.map((p) => `${p.label}:${p.configured}`).join(', '));
  check(provs.length === 1 && provs[0].label === 'Mock B (Explain)' && provs[0].configured === true, 'Mock B should be saved & tested');

  // --- Provider A (active) from the built-in OpenAI preset ---
  await page.locator('.integration-card', { hasText: 'Add AI provider' }).first().click();
  await page.waitForSelector('.ai-provider-dialog-body', { timeout: 6000 });
  await search.fill('OpenAI'); await page.waitForTimeout(300);
  await page.locator('.ai-preset-card').filter({ has: page.locator('b', { hasText: /^OpenAI$/ }) }).first().click();
  await page.waitForTimeout(250);
  const oaPrefill = { label: await labelInput.inputValue(), base: await baseInput.inputValue(), model: await modelInput.inputValue() };
  log('   OpenAI preset prefill:', JSON.stringify(oaPrefill));
  check(oaPrefill.base === 'https://api.openai.com/v1' && oaPrefill.label === 'OpenAI' && oaPrefill.model.length > 0, 'OpenAI preset should prefill catalog defaults');
  await labelInput.fill('Mock A (Active)');
  await baseInput.fill('http://127.0.0.1:18998/v1');
  await modelInput.fill('mock-a');
  await keyInput.fill('sk-test-a-12345');
  await saveBtn.click();
  await page.waitForSelector('.ai-provider-dialog-body', { state: 'detached', timeout: 15000 });
  provs = await page.evaluate(() => window.atlas.ai.invoke('listProviders', undefined));
  log('   providers after A:', provs.map((p) => `${p.label}:${p.configured}:${p.category ?? ''}`).join(', '));
  check(provs.length === 2 && provs.some((p) => p.label === 'Mock A (Active)' && p.configured), 'Mock A should be saved & tested');

  // Make A the active provider (B was auto-activated as the first configured provider).
  const cardA = page.locator('.pref-content .integration-card', { hasText: 'Mock A (Active)' }).first();
  if (await cardA.locator('button', { hasText: 'Use' }).count()) {
    await cardA.locator('button', { hasText: 'Use' }).click();
    await page.waitForTimeout(600);
  }
  const prefsAfterActive = await page.evaluate(() => window.atlas.settings.get());
  const ai1 = prefsAfterActive.ai ?? prefsAfterActive.preferences?.ai ?? {};
  log('   active provider label:', provs.find((p) => p.id === ai1.activeProviderId)?.label);
  check(provs.find((p) => p.id === ai1.activeProviderId)?.label === 'Mock A (Active)', 'Mock A should be the active provider');

  // --- Custom reusable preset: create, verify, delete ---
  await page.locator('.integration-card', { hasText: 'Add AI provider' }).first().click();
  await page.waitForSelector('.ai-provider-dialog-body', { timeout: 6000 });
  await page.locator('.ai-catalog button', { hasText: 'Custom preset' }).first().click();
  await page.waitForSelector('.ai-custom-preset-form', { timeout: 4000 });
  const pf = page.locator('.ai-custom-preset-form').first();
  await pf.locator('input[placeholder="Acme AI Cloud"]').fill('Acme Future AI');
  await pf.locator('input[placeholder="https://api.acme.ai/v1"]').fill('https://ai.acme.cloud/v1');
  await pf.locator('input[placeholder="acme-coder-1"]').fill('acme-coder-3');
  await pf.locator('input[placeholder="acme-coder-1, acme-reasoner-1"]').fill('acme-coder-3, acme-fast');
  await pf.locator('input[placeholder="Any endpoint detail users should know"]').fill('Future endpoint preset for UI test');
  await pf.locator('button', { hasText: 'Save custom preset' }).click();
  await page.waitForSelector('.ai-custom-preset-form', { state: 'detached', timeout: 6000 });
  await page.locator('.ai-catalog .commit-search input').first().fill('Acme Future');
  await page.waitForTimeout(350);
  const acmeCard = page.locator('.ai-preset-card', { hasText: 'Acme Future AI' }).first();
  await acmeCard.waitFor({ timeout: 5000 });
  const acmeText = (await acmeCard.innerText()).replace(/\n/g, ' | ');
  log('   custom preset card:', acmeText);
  check(acmeText.includes('custom') && acmeText.includes('https://ai.acme.cloud/v1') && acmeText.includes('acme-coder-3'), 'custom preset should appear in the catalog with its details');
  const presetsWithCustom = await page.evaluate(() => window.atlas.ai.invoke('listPresets', undefined));
  const savedCustom = presetsWithCustom.find((p) => p.name === 'Acme Future AI');
  check(savedCustom && savedCustom.custom === true && savedCustom.models.length === 2, 'custom preset should be persisted with both models');
  await page.screenshot({ path: `${shots}/80b-ai-custom-preset.png` });
  await acmeCard.locator('button[title="Delete custom preset"]').click();
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('.ai-preset-card b')).some((b) => b.textContent === 'Acme Future AI'), null, { timeout: 6000 });
  const presetsAfterDelete = await page.evaluate(() => window.atlas.ai.invoke('listPresets', undefined));
  check(!presetsAfterDelete.some((p) => p.name === 'Acme Future AI'), 'custom preset should be deleted');
  await page.locator('.modal-head button.icon-btn').last().click();
  await page.waitForSelector('.ai-provider-dialog-body', { state: 'detached', timeout: 6000 });

  // --- Per-feature provider routing: explain group -> Mock B ---
  const bId = provs.find((p) => p.label === 'Mock B (Explain)').id;
  const aId = provs.find((p) => p.label === 'Mock A (Active)').id;
  const routeRow = page.locator('.pref-row', { hasText: 'Summaries & code review' }).first();
  await routeRow.scrollIntoViewIfNeeded();
  await routeRow.locator('select').selectOption(bId);
  await page.waitForTimeout(700);
  const savedPrefs = await page.evaluate(() => window.atlas.settings.get());
  const ai2 = savedPrefs.ai ?? savedPrefs.preferences?.ai ?? {};
  log('   persisted AI prefs:', JSON.stringify({ enabled: ai2.enabled, active: ai2.activeProviderId === aId, routing: ai2.featureProviders }));
  check(ai2.enabled === true, 'AI enabled should be persisted');
  check(ai2.activeProviderId === aId, 'active provider should be persisted as Mock A');
  check(ai2.featureProviders && ai2.featureProviders.explain === bId, 'explain feature route should be persisted to Mock B');
  check(presetsWithCustom.length >= 35, `custom preset should have been listed alongside built-ins (got ${presetsWithCustom.length})`);
  await page.screenshot({ path: `${shots}/81-ai-preferences.png` });
  await page.locator('.pref-exit').click();
  await page.waitForSelector('.pref-overlay', { state: 'detached', timeout: 6000 });
});

// ===================== 2. Graph multi-select + multi-commit explain (routed to B) =====================
await step('graph-multiselect-explain-with-ai', async () => {
  await page.waitForSelector('.graph-row', { timeout: 10000 });
  await page.waitForTimeout(600);
  await commitRow('feat: add beta').click();
  await page.waitForTimeout(250);
  await commitRow('feat: add delta').click({ modifiers: ['Shift'] });
  await page.waitForTimeout(450);
  const bar = page.locator('.graph-selection-bar');
  await bar.waitFor({ timeout: 5000 });
  const barText = (await bar.innerText()).replace(/\n/g, ' | ');
  const selRows = await page.locator('.graph-row.multi-selected').count();
  log('   selection bar:', barText, '| highlighted rows:', selRows);
  check(barText.includes('3 commits selected'), 'selection bar should report 3 selected commits');
  check(selRows === 3, `expected 3 highlighted rows, got ${selRows}`);
  await page.screenshot({ path: `${shots}/82-graph-multiselect.png` });

  const beforeB = aiRequests.filter((r) => r.kind === 'B').length;
  const beforeA = aiRequests.filter((r) => r.kind === 'A').length;
  await bar.locator('button', { hasText: 'Summarize with AI' }).click();
  const confirmTitle = await confirmIfOpen(800);
  await page.waitForSelector('.modal:not([role=alertdialog]) .modal-head h2', { timeout: 15000 });
  const modalTitle = await page.locator('.modal:not([role=alertdialog]) .modal-head h2').first().innerText();
  await page.waitForFunction(() => { const ta = document.querySelector('.modal:not([role=alertdialog]) textarea'); return ta && ta.value.length > 0; }, null, { timeout: 15000 });
  const explainText = await page.locator('.modal:not([role=alertdialog]) textarea').first().inputValue();
  log('   confirm:', confirmTitle, '| modal:', modalTitle, '| text:', explainText.slice(0, 70).replace(/\n/g, ' | '));
  check(modalTitle.includes('Summarize 3 commits'), `unexpected explain modal title: ${modalTitle}`);
  check(explainText.includes('MOCK_B_REPLY'), `explain result should come from routed provider B, got: ${explainText.slice(0, 80)}`);
  const newB = aiRequests.filter((r) => r.kind === 'B').slice(beforeB);
  const newA = aiRequests.filter((r) => r.kind === 'A').slice(beforeA);
  check(newB.length === 1, `expected exactly one request to provider B, got ${newB.length}`);
  check(newA.length === 0, `explain request must not go to active provider A, got ${newA.length}`);
  for (const needle of ['feat: add beta', 'feat: add gamma', 'feat: add delta', 'beta', 'gamma', 'delta']) check(newB[0].prompt.includes(needle), `explain-commits prompt missing ${needle}`);
  check(newB[0].auth === 'Bearer sk-test-b-12345', 'routed provider B request must use provider B key');
  await page.screenshot({ path: `${shots}/83-ai-explain-result.png` });
  await closeModalByButton('Close');
  await page.waitForTimeout(300);
  check((await page.locator('.graph-selection-bar').count()) === 1, 'selection should persist after closing the AI result modal');
});

// ===================== 3. Restructure guard: dirty working tree is rejected before any AI request =====================
await step('recompose-blocked-with-dirty-tree', async () => {
  const bar = page.locator('.graph-selection-bar');
  await bar.waitFor({ timeout: 4000 });
  const beforeA = aiRequests.filter((r) => r.kind === 'A').length;
  await bar.locator('button', { hasText: 'Restructure with AI' }).click();
  const confirmTitle = await confirmIfOpen(800);
  log('   confirm:', confirmTitle);
  await page.waitForFunction(() => {
    const toasts = Array.from(document.querySelectorAll('.toast.error'));
    return toasts.some((t) => t.innerText.includes('working-directory changes'));
  }, null, { timeout: 10000 });
  const toastText = (await page.locator('.toast.error').last().innerText()).replace(/\n/g, ' | ');
  log('   guard toast:', toastText);
  check(aiRequests.filter((r) => r.kind === 'A').length === beforeA, 'dirty-tree guard must reject recompose before calling the AI provider');
  check((await page.locator('.modal').count()) === 0, 'no recompose modal should open for a dirty working tree');
  await page.waitForTimeout(600);
});

// ===================== 4. Stash changes with AI-drafted message (clears the tree for recompose) =====================
await step('stash-with-ai-message', async () => {
  const beforeA = aiRequests.filter((r) => r.kind === 'A').length;
  await page.locator('.graph-row.wip-row').first().click({ button: 'right' });
  await page.waitForSelector('.context-menu', { timeout: 4000 });
  const menuText = (await page.locator('.context-menu').innerText()).replace(/\n/g, ' | ');
  log('   WIP context menu:', menuText.slice(0, 160));
  await page.locator('.context-menu .context-item', { hasText: 'Draft stash message with AI' }).first().click();
  const confirmTitle = await confirmIfOpen(800);
  log('   confirm:', confirmTitle);
  await page.waitForSelector('.modal form #df_message', { timeout: 15000 });
  const formTitle = await page.locator('.modal .modal-head h2').first().innerText();
  const msgVal = await page.locator('#df_message').inputValue();
  const checks = await page.locator('.modal form input[type=checkbox]').count();
  log('   stash form:', formTitle, '| prefilled message:', JSON.stringify(msgVal), '| checkboxes:', checks);
  check(formTitle.includes('Stash Changes (AI message)'), `unexpected form title: ${formTitle}`);
  check(msgVal === 'stash: AI wip note', `AI-drafted stash message should prefill the form, got: ${msgVal}`);
  check(checks === 3, `expected 3 stash option checkboxes, got ${checks}`);
  const stashReq = aiRequests.filter((r) => r.kind === 'A').slice(beforeA)[0];
  check(stashReq && stashReq.prompt.includes('wip-note.txt') && stashReq.prompt.includes('work in progress'), 'stash prompt should include the untracked working file content');
  await page.screenshot({ path: `${shots}/86-ai-stash-form.png` });
  await page.locator('.modal form button[type=submit]').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 20000 });
  await page.waitForTimeout(900);
  const stashList = git('stash', 'list');
  log('   git stash list:', stashList.replace(/\n/g, ' || '));
  check(stashList.includes('stash: AI wip note'), 'git stash should use the approved AI message');
  check(git('status', '--porcelain') === '', 'working tree should be clean after stashing');
  check(!fs.existsSync(path.join(repo, 'wip-note.txt')), 'untracked file should be included in the stash');
});

// ===================== 5. Restructure with AI (preview missing commit preserved -> approve -> real rebase) =====================
await step('graph-recompose-with-ai', async () => {
  // The working tree is clean after stashing; re-select the three contiguous commits explicitly.
  await commitRow('feat: add beta').click();
  await page.waitForTimeout(250);
  await commitRow('feat: add delta').click({ modifiers: ['Shift'] });
  await page.waitForTimeout(450);
  const bar = page.locator('.graph-selection-bar');
  await bar.waitFor({ timeout: 4000 });
  const beforeA = aiRequests.filter((r) => r.kind === 'A').length;
  await bar.locator('button', { hasText: 'Restructure with AI' }).click();
  const confirmTitle = await confirmIfOpen(800);
  log('   confirm:', confirmTitle);
  await page.waitForSelector('.modal:not([role=alertdialog]) .modal-list-item', { timeout: 15000 });
  const title = await page.locator('.modal:not([role=alertdialog]) .modal-head h2').first().innerText();
  await page.waitForTimeout(400);
  check(title.includes('Restructure commits with AI'), `unexpected modal title: ${title}`);
  const items = page.locator('.modal .modal-list-item');
  const nItems = await items.count();
  const chips0 = await items.nth(0).locator('.chip').count();
  const chips1 = await items.nth(1).locator('.chip').count();
  const msg0 = await items.nth(0).locator('input.input').nth(1).inputValue();
  const msg1 = await items.nth(1).locator('input.input').nth(1).inputValue();
  const label0 = await items.nth(0).locator('input.input').nth(0).inputValue();
  log('   groups:', nItems, '| group1:', label0, '/', msg0, '/ chips', chips0, '| group2:', msg1, '/ chips', chips1);
  check(nItems === 2, `expected 2 recompose groups (AI group + preserved omitted commit), got ${nItems}`);
  check(chips0 === 2 && chips1 === 1, `expected chip counts 2 and 1, got ${chips0} and ${chips1}`);
  check(msg0 === 'feat: combine beta and gamma', `unexpected first group summary: ${msg0}`);
  check(msg1 === 'feat: add delta', `omitted commit must be preserved as its own group with its original message, got: ${msg1}`);
  const recomposeReq = aiRequests.filter((r) => r.kind === 'A').slice(beforeA)[0];
  check(recomposeReq && recomposeReq.prompt.includes('Selected commits to reorganize'), 'recompose preview should call provider A');
  for (const needle of ['feat: add beta', 'feat: add gamma', 'feat: add delta']) check(recomposeReq.prompt.includes(needle), `recompose prompt missing ${needle}`);
  await page.screenshot({ path: `${shots}/84-ai-recompose-plan.png` });

  // Edit the first group's commit summary in the review dialog, then approve.
  await items.nth(0).locator('input.input').nth(1).fill('feat: combine beta and gamma (AI plan)');
  await page.locator('.modal .modal-foot button.btn.primary').click();
  await page.waitForSelector('.modal', { state: 'detached', timeout: 45000 });
  await page.waitForTimeout(1800);

  const subjects = git('log', '--format=%s').split('\n');
  log('   history after recompose:', JSON.stringify(subjects));
  check(JSON.stringify(subjects) === JSON.stringify(['feat: add delta', 'feat: combine beta and gamma (AI plan)', 'feat: add alpha', 'chore: initial commit']), 'recompose should rewrite history into the approved groups');
  const body = git('log', '-1', '--format=%B', 'HEAD~1');
  check(body.includes('Combined for a cleaner review history'), 'combined commit should include the approved description');
  check(git('status', '--porcelain') === '', 'working tree should stay clean after recompose (the WIP file was already stashed)');
  for (const f of ['alpha.txt', 'beta.txt', 'gamma.txt', 'delta.txt']) check(fs.existsSync(path.join(repo, f)), `${f} should still exist after recompose`);
  const rows = await page.locator('.graph-row').count();
  const bars = await page.locator('.graph-selection-bar').count();
  const subjTexts = await page.locator('.graph-row .graph-msg-subject').allInnerTexts();
  log('   graph rows after recompose:', rows, '| selection bars:', bars, '| subjects:', subjTexts.map((t) => t.trim()).join(' || '));
  check(bars === 0, 'selection bar should clear once the selected commits were rewritten');
  check(subjTexts.some((t) => t.trim() === 'feat: combine beta and gamma (AI plan)'), 'graph should refresh to show the rewritten combined commit');
  check(subjTexts.some((t) => t.trim() === 'feat: add delta'), 'the preserved commit should remain in the graph');
  check(git('rev-list', '--count', 'HEAD') === '4', 'branch should contain 4 commits after recompose (base, alpha, combined, delta)');
  let gammaIsAncestor = true;
  try { execFileSync('git', ['-C', repo, 'merge-base', '--is-ancestor', gamma.sha, 'HEAD'], { stdio: 'ignore' }); } catch { gammaIsAncestor = false; }
  check(!gammaIsAncestor, 'the pre-rewrite gamma commit must no longer be an ancestor of HEAD');
  await page.screenshot({ path: `${shots}/85-after-recompose.png` });
});

// ===================== 6. Summarize branch from the Left Panel branch menu (routed to B) =====================
await step('branch-explain-from-left-panel', async () => {
  const beforeB = aiRequests.filter((r) => r.kind === 'B').length;
  const branchRow = page.locator('.left-panel button.left-row').filter({ has: page.locator('.lr-name', { hasText: /^feature\/ai-demo$/ }) }).first();
  await branchRow.click({ button: 'right' });
  await page.waitForSelector('.context-menu', { timeout: 4000 });
  await page.locator('.context-menu .context-item', { hasText: 'Summarize branch with AI' }).first().click();
  const confirmTitle = await confirmIfOpen(800);
  log('   confirm:', confirmTitle);
  await page.waitForSelector('.modal:not([role=alertdialog]) .modal-head h2', { timeout: 15000 });
  const title = await page.locator('.modal:not([role=alertdialog]) .modal-head h2').first().innerText();
  await page.waitForFunction(() => { const ta = document.querySelector('.modal:not([role=alertdialog]) textarea'); return ta && ta.value.length > 0; }, null, { timeout: 15000 });
  const text = await page.locator('.modal:not([role=alertdialog]) textarea').first().inputValue();
  log('   branch explain modal:', title, '| text:', text.slice(0, 70).replace(/\n/g, ' | '));
  check(title.includes('Summarize branch feature/ai-demo'), `unexpected branch explain title: ${title}`);
  check(text.includes('MOCK_B_REPLY'), 'branch explain should be routed to Mock B');
  const req = aiRequests.filter((r) => r.kind === 'B').slice(beforeB)[0];
  check(req && req.prompt.includes('Branch: feature/ai-demo') && req.prompt.includes('Base: main'), 'branch explain prompt should auto-detect the main base branch');
  await page.screenshot({ path: `${shots}/87-branch-explain.png` });
  await closeModalByButton('Close');
});

// ===================== 7. Agent Sessions panel: PTY session card, live status, review/cleanup =====================
await step('agent-session-panel-lifecycle', async () => {
  const depsDir = path.resolve('src-tauri/target/debug/deps');
  const fakeAgent = fs.readdirSync(depsDir).filter((f) => f.startsWith('fake_agent') && f.endsWith('.exe')).sort().pop();
  check(Boolean(fakeAgent), 'fake_agent helper exe should exist (cargo test builds it)');
  const cmd = `"${path.join(depsDir, fakeAgent).replace(/\\/g, '/')}"`;
  const sess = await page.evaluate(async ({ repoPath, cmd: command }) => await window.atlas.agents.invoke('createSession', {
    repoPath, branch: 'agent/ui-demo', baseBranch: 'feature/ai-demo', agentKind: 'custom', customCommand: command, setupCommands: ['echo UI_AGENT_SETUP_OK'],
  }), { repoPath: repoAbs, cmd });
  log('   session created:', sess.id.slice(0, 8), sess.branch, sess.status, '| worktree:', sess.worktreePath);
  check(fs.existsSync(sess.worktreePath), 'session worktree should exist on disk');

  await page.locator('.left-top .segmented button', { hasText: 'Agent sessions' }).click();
  const card = page.locator('.agent-card', { hasText: 'agent/ui-demo' }).first();
  await card.waitFor({ timeout: 20000 });
  await page.waitForFunction(() => { const c = Array.from(document.querySelectorAll('.agent-card')).find((el) => el.innerText.includes('agent/ui-demo')); return c && /running/i.test(c.innerText); }, null, { timeout: 20000 });
  const cardText = (await card.innerText()).replace(/\n/g, ' | ');
  log('   agent card:', cardText.slice(0, 200));
  const reviewBtn = card.locator('button', { hasText: 'Review' });
  check((await reviewBtn.count()) === 1, 'agent card should offer a Review button that opens the worktree');
  check((await card.locator('button', { hasText: 'Terminal' }).count()) === 1, 'agent card should offer a Terminal button');
  const bufReady = await page.evaluate(async ({ id }) => {
    const start = Date.now();
    while (Date.now() - start < 20000) {
      const b = await window.atlas.agents.invoke('getBuffer', { sessionId: id });
      if (typeof b === 'string' && b.includes('READY') && b.includes('UI_AGENT_SETUP_OK')) return b;
      await new Promise((r) => setTimeout(r, 200));
    }
    return '';
  }, { id: sess.id });
  check(bufReady.includes('BRANCH agent/ui-demo'), `agent PTY buffer should show the session branch; got: ${bufReady.slice(0, 200)}`);
  await page.screenshot({ path: `${shots}/88-agents-panel.png` });

  // Cleanup flow: right-click card -> Remove session & worktree -> confirm.
  await card.click({ button: 'right' });
  await page.waitForSelector('.context-menu', { timeout: 4000 });
  await page.locator('.context-menu .context-item', { hasText: 'Remove session & worktree' }).first().click();
  await confirmIfOpen(700);
  await page.waitForFunction(() => !Array.from(document.querySelectorAll('.agent-card')).some((el) => el.innerText.includes('agent/ui-demo')), null, { timeout: 20000 });
  check(!fs.existsSync(sess.worktreePath), 'removing the session should delete its worktree directory');
  check(git('branch', '--list', 'agent/ui-demo').includes('agent/ui-demo'), 'session cleanup should keep the branch');
  check(git('branch', '--list', 'feature/ai-demo').includes('feature/ai-demo'), 'current branch should remain intact');
  // Return the left panel to List mode for a clean final screenshot.
  await page.locator('.left-top .segmented button', { hasText: 'References' }).click();
  await page.waitForTimeout(400);
});

// ---------- summary ----------
log('--- AI request summary ---');
log('server A requests:', aiRequests.filter((r) => r.kind === 'A').length, '| server B requests:', aiRequests.filter((r) => r.kind === 'B').length);
log('server B prompts:', JSON.stringify(aiRequests.filter((r) => r.kind === 'B').map((r) => r.prompt.slice(0, 60).replace(/\n/g, ' '))));
log('console errors:', errors.length);
await page.screenshot({ path: `${shots}/89-ai-flow-final.png` }).catch(() => {});
await browser.close();
serverA.close(); serverB.close();
if (errors.length) failures.push('console-errors');
log(failures.length ? `FAILED STEPS (${failures.length}): ${failures.join(', ')}` : 'ALL AI FLOW STEPS PASSED');
process.exit(failures.length ? 1 : 0);
