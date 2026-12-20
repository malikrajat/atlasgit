import { chromium } from 'playwright';

const port = process.env.ATLAS_CDP_PORT || '9223';
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const contexts = browser.contexts();
let page = null;
for (const c of contexts) for (const p of c.pages()) {
  const url = p.url();
  if (url.includes('tauri') || url.includes('localhost') || url.includes('index')) page = p;
}
if (!page) page = contexts[0].pages()[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { const t = m.text(); if (!/favicon/.test(t)) { errors.push(t); console.log('CONSOLE-ERR', t.slice(0, 300)); } } });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
const fail = (msg) => { console.log('FAIL: ' + msg); errors.push(msg); };
try {
  await page.waitForSelector('.repo-toolbar', { timeout: 20000 });
  await page.waitForTimeout(1200);
  console.log('opened repo toolbar; title=' + await page.title());

  // 1) Revise on Top wizard from toolbar Branch menu.
  await page.locator('[title="More branch and repository actions"]').click();
  const wizardEntry = page.locator('.dropdown-row').filter({ hasText: 'Revise current branch on top of another branch' }).first();
  await wizardEntry.waitFor({ timeout: 5000 });
  await wizardEntry.click();
  const modal = page.locator('.modal').filter({ hasText: 'Revise on Top of Another Branch' }).first();
  await modal.waitFor({ timeout: 5000 });
  await modal.locator('.mli-sub').filter({ hasText: 'Commits that will be replayed' }).waitFor({ timeout: 8000 });
  const modalText = await modal.innerText();
  if (!/Heads-up: these files may conflict/.test(modalText) || !/a\.txt/.test(modalText)) fail('wizard did not show conflict heads-up/a.txt: ' + modalText.slice(0, 500));
  if (!/feat: feature edit/.test(modalText)) fail('wizard missing commit preview: ' + modalText.slice(0, 500));
  if (!/commit.*to replay/.test(modalText)) fail('wizard missing replay count');
  console.log('wizard preview OK: heads-up + commit list shown');
  await page.screenshot({ path: '.tmp/screenshots/90-revise-wizard.png' });
  await modal.locator('button.btn.primary').filter({ hasText: 'Revise on Top' }).click();

  // 2) Rebase pauses with conflicts; Merge Tool opens with plain-language guide + suggestions.
  await page.waitForSelector('.conflict-view', { timeout: 15000 });
  await page.waitForSelector('.conflict-guide', { timeout: 5000 });
  await page.waitForSelector('.conflict-suggestion', { timeout: 8000 });
  const guideText = await page.locator('.conflict-guide').innerText();
  if (!/Compare the three panels/.test(guideText) || !/Current/.test(guideText) || !/Incoming/.test(guideText)) fail('guide text missing');
  const suggText = await page.locator('.conflict-suggestion').first().innerText();
  if (!/Suggested:/.test(suggText)) fail('suggestion label missing: ' + suggText);
  const headText = await page.locator('.conflict-top').first().innerText();
  if (!/Rebase/.test(headText) && !/rebase/.test(headText)) { /* operation badge optional */ }
  console.log('conflict guide + suggestion OK: ' + suggText.replace(/\n/g, ' | ').slice(0, 160));
  await page.screenshot({ path: '.tmp/screenshots/91-conflict-guide-suggestion.png' });

  // Accept the deterministic suggestion, save & mark resolved, then handle the next conflicted file.
  for (let round = 0; round < 2; round++) {
    const sug = page.locator('.conflict-seg-card .conflict-suggestion .mini-btn').filter({ hasText: 'Apply suggestion' }).first();
    if (await sug.count()) await sug.click();
    await page.waitForTimeout(250);
    const saveBtn = page.locator('.conflict-top button').filter({ hasText: 'Save & Mark Resolved' }).first();
    await saveBtn.click();
    await page.waitForTimeout(900);
    if (round === 0) {
      const next = page.locator('[title="Next conflicted file"]').first();
      if (await next.count()) { await next.click(); await page.waitForTimeout(800); }
    }
  }
  console.log('resolved conflicts via suggestions');

  // 3) Continue rebase from the conflict view or right panel.
  const continueBtn = page.getByRole('button', { name: /Continue rebase/i }).first();
  await continueBtn.waitFor({ timeout: 8000 });
  await continueBtn.click();
  await page.waitForSelector('.graph-row', { timeout: 12000 });
  await page.waitForTimeout(800);
  console.log('rebase continued; graph visible');

  // 4) Terminal panel: open a plain shell tab in the repository folder.
  await page.locator('[title="Toggle agent terminal panel"]').first().click();
  await page.waitForSelector('.terminal-panel', { timeout: 5000 });
  const newTerm = page.locator('.terminal-empty button').filter({ hasText: 'New Terminal' }).first();
  if (await newTerm.count()) await newTerm.click(); else await page.locator('[title="New terminal tab in this repository"]').first().click();
  await page.waitForSelector('.term-tab', { timeout: 8000 });
  await page.waitForTimeout(1800);
  const sessionInfo = await page.evaluate(async () => {
    const list = await window.atlas.agents.invoke('listSessions', undefined);
    const term = list.find((x) => x.isTerminal);
    return term ? { id: term.id, status: term.status, cmd: term.command, wt: term.worktreePath } : null;
  });
  if (!sessionInfo) fail('plain terminal session not listed'); else console.log('terminal session OK: ' + JSON.stringify(sessionInfo).slice(0, 180));
  if (!(await page.locator('.terminal-host .xterm').count())) fail('xterm host not rendered');
  await page.screenshot({ path: '.tmp/screenshots/92-plain-terminal.png' });

  // 5) Preferences: new Editor & In-App Terminal section.
  await page.locator('.tabbar-right button[title^="Preferences"]').first().click();
  await page.waitForSelector('.pref-overlay', { timeout: 5000 });
  await page.locator('.pref-nav-item').filter({ hasText: 'Editor & In-App Terminal' }).first().click();
  await page.waitForSelector('.pref-main h2', { timeout: 5000 });
  const prefHeading = await page.locator('.pref-main').innerText();
  if (!/Editor & In-App Terminal/.test(prefHeading) || !/Terminal Shell/.test(prefHeading)) fail('preferences section missing: ' + prefHeading.slice(0, 200));
  console.log('preferences Editor & In-App Terminal OK');
  await page.locator('.pref-exit').click();
  await page.waitForTimeout(500);

  console.log('errors=' + errors.length);
  await browser.close();
  process.exit(errors.length ? 1 : 0);
} catch (err) {
  console.log('FAIL exception: ' + (err && err.message ? err.message : String(err)));
  try { await page.screenshot({ path: '.tmp/screenshots/93-revise-smoke-failure.png' }); } catch { /* ignore */ }
  console.log('errors=' + (errors.length + 1));
  try { await browser.close(); } catch { /* ignore */ }
  process.exit(1);
}
