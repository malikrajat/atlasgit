import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9224');
const pages = browser.contexts()[0].pages();
console.log('pages:', pages.map(p => p.url()));
const page = pages.find(p => p.url().includes('tauri')) || pages[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE-ERR', m.text().slice(0, 300)); } });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
await page.waitForSelector('.graph-row', { timeout: 30000 }).catch(async () => {
  console.log('graph wait failed; body:', (await page.locator('body').innerText()).slice(0, 300));
});
await page.waitForTimeout(2000);
console.log('title:', await page.title(), 'url:', page.url());
console.log('tabs:', (await page.locator('.tab').allInnerTexts()).map(t => t.replace(/\n/g, ' ')));
console.log('graph rows:', await page.locator('.graph-row').count(), 'branches:', await page.locator('.branch-row').count());
console.log('errors:', errors.length);
await page.screenshot({ path: '.tmp/screenshots/77-rust-release-repo.png' });
await browser.close();
