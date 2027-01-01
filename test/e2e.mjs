// Drives the built app in Chromium as a phone. Needs: npm run dev running, and Playwright. Usage: node test/e2e.mjs [speech.wav [lang]] ; screenshots go to $SHOTS
import { createRequire } from 'node:module'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');
const URL_ = process.env.APP || 'http://localhost:8787', [wav, lang = 'en'] = process.argv.slice(2), shots = process.env.SHOTS;
const b = await chromium.launch({ args: wav ? ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`] : [] });
const errors = [];
async function phone(o = {}) {
  const c = await b.newContext({ ...devices['Pixel 7'], timezoneId: 'Asia/Singapore', locale: o.locale || 'en-SG', colorScheme: o.dark ? 'dark' : 'light', permissions: wav ? ['microphone'] : [] });
  await c.route(u => /biblegateway|bible\.com|helloao/.test(u.hostname), r => r.fulfill({ status: 200, contentType: 'text/html', body: 'ok' }));
  const p = await c.newPage(); p.setDefaultTimeout(12000); p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text() + ' ' + m.location().url));
  await p.clock.install({ time: new Date(o.at || '2027-01-01T08:00:00+08:00') }); await p.clock.resume(); return [c, p];
}
const shot = async (p, n) => { if (shots) { await p.waitForTimeout(250); await p.screenshot({ path: `${shots}/${n}.png` }); } };
const act = (p, a, v) => p.locator(`[data-act="${a}"]${v === undefined ? '' : `[data-v="${v}"]`}`).first().click();
const fit = async (p, n) => { const w = await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); assert.ok(w[0] <= w[1], `${n} is wider than the screen ${w}`); };
const setup = async p => { await p.goto(URL_); await act(p, 'installDone'); await p.waitForSelector('.setup'); };
const step = async (n, f) => { const t = Date.now(); await f(); console.log('ok', n, ((Date.now() - t) / 1000).toFixed(1) + 's'); };

if (wav) await step('speech: ' + lang, async () => {
  const [c, p] = await phone(); await setup(p); if (lang !== 'en') await act(p, 'lang', lang); await act(p, 'setupDone'); await p.click('a.card[href*="week/speak"]'); await p.waitForSelector('text=/MB/'); await shot(p, 'speak-get-' + lang);
  const off = []; p.on('request', r => { if (!r.url().startsWith(URL_) && !r.url().startsWith('blob:') || r.method() !== 'GET') off.push(r.url()); });
  await act(p, 'getModel'); await p.waitForSelector('[data-act=startRec]:not([disabled])', { timeout: 60000 }); await act(p, 'startRec'); await p.waitForSelector('[data-act=stopRec]', { timeout: 30000 }); await p.waitForTimeout(+process.env.SECS * 1000 || 14000); await shot(p, 'speak-rec-' + lang);
  const t = Date.now(); await act(p, 'stopRec'); await p.waitForSelector('#entry', { timeout: 60000 }); const text = await p.inputValue('#entry'); console.log(`  after stop ${((Date.now() - t) / 1000).toFixed(1)}s | ${text}`); assert.ok(text.length > 20); assert.deepEqual(off, [], 'audio page contacted another address');
  await shot(p, 'speak-text-' + lang); await act(p, 'saveEntry'); await p.waitForSelector('.en'); await shot(p, 'journal-' + lang); await c.close();
});
else await Promise.all([
  step('setup, today, links, marks, offline', async () => {
    const [c, p] = await phone(); await p.goto(URL_); await p.waitForSelector('text=Add to home screen'); await shot(p, 'install'); await act(p, 'installDone'); await shot(p, 'setup'); await act(p, 'setupDone'); await p.waitForSelector('text=Philippians 1:1–11'); await shot(p, 'today'); await fit(p, 'today');
    assert.match(await p.getAttribute('.btns a', 'href'), /search=Philippians\+1:1-11%3B\+Genesis\+1-3&version=ESV/); const [pop] = await Promise.all([c.waitForEvent('page'), p.click('.btns a')]); assert.match(pop.url(), /biblegateway/); await pop.close();
    await act(p, 'tick', '2027-01-01,0'); assert.equal(await p.getAttribute('[data-v="2027-01-01,0"]', 'aria-pressed'), 'true'); await shot(p, 'today-ticked');
    await p.goto(URL_ + '/#/settings'); await p.selectOption('[data-set=dest]', 'yv'); await p.selectOption('[data-set=version]', 'NIV'); await shot(p, 'settings'); await p.goto(URL_ + '/#/'); assert.match(await p.getAttribute('.btns a', 'href'), /bible\/111\/GEN\.1\.NIV/); // the first is ticked, so the next opens
    await p.goto(URL_ + '/#/settings'); await p.selectOption('[data-set=dest]', 'app'); await p.evaluate(() => navigator.serviceWorker.ready); await p.waitForTimeout(1500); await c.setOffline(true); await p.reload(); await p.goto(URL_ + '/#/read/2027-01-01'); await p.waitForSelector('text=Paul and Timothy'); const tx = await p.innerText('.txt'); assert.ok(tx.includes('fruit of righteousness') && !tx.includes('advance the gospel') && tx.includes('Genesis 3')); await shot(p, 'read'); await fit(p, 'read'); await p.goto(URL_ + '/#/'); assert.equal(await p.getAttribute('[data-v="2027-01-01,0"]', 'aria-pressed'), 'true'); await c.close();
  }),
  step('journal, backup, restore, share, delete', async () => {
    const [c, p] = await phone({ at: '2027-01-03T09:00:00+08:00' }); await p.addInitScript(() => { navigator.share = async d => { window.shared = d; }; }); await setup(p); await act(p, 'setupDone'); await p.waitForSelector('text=Sunday service'); await shot(p, 'sunday'); await fit(p, 'sunday');
    await p.click('a[href*="week/type"]'); await p.fill('#entry', 'Thankful <b>for</b> my old "DG" leader.\n\n感谢神'); await shot(p, 'write'); await act(p, 'shareEntry'); await p.waitForSelector('#msg'); await shot(p, 'share'); await act(p, 'sendShare'); assert.match((await p.evaluate(() => window.shared)).text, /^Who has been a partner[^]*<b>for<\/b>/);
    await p.goto(URL_ + '/#/new/2027-01-03/day/type'); await p.fill('#entry', 'left without saving'); await p.goto(URL_ + '/#/journal'); await p.waitForSelector('text=left without saving'); assert.equal(await p.locator('.en').count(), 2); assert.equal(await p.locator('.en b').count(), 0); await shot(p, 'journal');
    await p.goto(URL_ + '/#/settings'); const [dl] = await Promise.all([p.waitForEvent('download'), act(p, 'backup')]); const file = await dl.path(); assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 2);
    await p.goto(URL_ + '/#/journal'); await p.locator('.en').first().click(); await act(p, 'delEntry'); await shot(p, 'dialog'); await p.click('dialog button[value="1"]'); await p.waitForFunction(() => document.querySelectorAll('.en').length === 1);
    await p.goto(URL_ + '/#/settings'); await p.setInputFiles('#file', file); await p.waitForSelector('text=Entries restored: 1'); await p.setInputFiles('#file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') }); await p.waitForSelector('text=not a journal backup'); await p.goto(URL_ + '/#/journal'); await p.waitForFunction(() => document.querySelectorAll('.en').length === 2); await p.reload(); await p.waitForFunction(() => document.querySelectorAll('.en').length === 2);
    await p.goto(URL_ + '/#/settings'); await act(p, 'wipe'); await p.click('dialog button[value="1"]'); await p.waitForSelector('text=Add to home screen'); await c.close();
  }),
  step('group shared by two phones', async () => {
    const [c, p] = await phone(); await setup(p); await act(p, 'setupDone'); await act(p, 'tick', '2027-01-01,1'); await p.goto(URL_ + '/#/group'); await shot(p, 'group-start'); await act(p, 'createGroup'); await p.waitForSelector('.shelf'); await act(p, 'addCh'); await p.waitForSelector('text=Genesis 1, 2, 3'); await shot(p, 'group-add'); await p.click('dialog button[value="1"]'); await p.waitForFunction(() => document.querySelector('.shelf i').getAttribute('style').includes('--f:6%')); await shot(p, 'group');
    const code = await p.evaluate(() => new Promise(r => { indexedDB.open('bible2027').onsuccess = e => { e.target.result.transaction('kv').objectStore('kv').get('settings').onsuccess = x => r(x.target.result.group); }; })); await act(p, 'addCh'); await p.waitForSelector('text=already added');
    const [c2, q] = await phone({ dark: true }); await q.goto(`${URL_}/?g=${code}`); await act(q, 'installDone'); await act(q, 'setupDone'); await q.waitForSelector('#code'); assert.equal(await q.inputValue('#code'), code); await act(q, 'join'); await q.waitForFunction(() => document.querySelector('.shelf i')?.getAttribute('style').includes('--f:6%')); await c.close(); await c2.close();
  }),
  step('Chinese, dark, Lent, Easter, Advent, new day', async () => {
    const [c, p] = await phone({ locale: 'zh-TW', dark: true, at: '2027-02-15T09:00:00+08:00' }); await setup(p); assert.equal(await p.getAttribute('html', 'lang'), 'zh-Hant'); await shot(p, 'hant-setup'); await act(p, 'setupDone'); await p.waitForSelector('text=利未記 7–8'); assert.match(await p.getAttribute('.btns a', 'href'), /version=CUVMPT/); await shot(p, 'hant-tent'); await p.goto(URL_ + '/#/plan'); await shot(p, 'hant-plan'); await fit(p, 'plan');
    await p.goto(URL_ + '/#/day/2027-03-28'); await p.waitForSelector('text=馬太福音 28'); await shot(p, 'hant-easter'); await fit(p, 'easter'); await p.goto(URL_ + '/#/read/2027-02-15'); await p.waitForSelector('text=尼哥德慕'); await shot(p, 'hant-read'); await p.goto(URL_ + '/#/day/2027-12-31'); await shot(p, 'hant-dec31'); await p.goto(URL_ + '/#/lookback'); await shot(p, 'hant-lookback'); await p.goto(URL_ + '/#/day/2027-03-26'); await p.waitForSelector('text=詩篇 22'); await shot(p, 'hant-goodfriday');
    await p.goto(URL_ + '/#/'); await p.clock.setSystemTime(new Date('2027-02-16T07:00:00+08:00')); await p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await p.waitForSelector('text=2月16日'); await c.close();
  }),
]);
await b.close(); const bad = errors.filter(e => !/ERR_INTERNET_DISCONNECTED|helloao|404/.test(e)); assert.deepEqual(bad, []); console.log('no page errors');
