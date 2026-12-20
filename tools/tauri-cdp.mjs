import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
const contexts = browser.contexts();
console.log('contexts', contexts.length);
let page = null;
for (const c of contexts) for (const p of c.pages()) { console.log('page url', p.url()); if (p.url().includes('tauri') || p.url().includes('localhost') || p.url().includes('index')) page = p; }
if (!page) page = contexts[0].pages()[0];
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') { errors.push(m.text()); console.log('CONSOLE-ERR', m.text().slice(0, 400)); } });
page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
await page.reload().catch((e) => console.log('reload error', e.message));
await page.waitForTimeout(4000);
console.log('title', await page.title());
console.log('body text', (await page.locator('body').innerText()).replace(/\n/g, ' | ').slice(0, 400));
console.log('errors', errors.length);
await page.screenshot({ path: '.tmp/screenshots/70-rust-tauri-start.png' });
await browser.close();
