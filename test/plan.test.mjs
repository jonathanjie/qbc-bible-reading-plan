import { test } from 'node:test'; import assert from 'node:assert/strict'; import { readFileSync } from 'node:fs';
import * as P from '../public/js/plan.js'; import { calendar } from '../tools/calendar.mjs';
const J = f => JSON.parse(readFileSync(new URL('../public/' + f, import.meta.url)));
const plan = new P.Plan(J('plan.json')), i18n = J('i18n.json'), day = d => plan.day(d);
test('365 days; Sundays rest except Easter; 53 weeks, each with three languages', () => {
  const ds = Object.keys(plan.days); assert.equal(ds.length, 365); assert.equal(ds[0], P.FIRST); assert.equal(ds.at(-1), P.LAST);
  ds.forEach((d, i) => { assert.equal(P.addDays(P.FIRST, i), d); assert.equal(day(d).length === 0, P.dow(d) === 0 && d !== '2027-03-28', d); });
  assert.equal(plan.weeks.length, 53); for (const w of plan.weeks) for (const k of ['o', 'r']) { assert.equal(w[k].length, 3); w[k].forEach(s => assert.ok(s.length > 10)); }
});
test('the year reads every chapter of the Bible', () => {
  const seen = new Set(Object.values(plan.days).flatMap(r => plan.chaptersIn(r)).map(x => x.join())); let n = 0;
  for (const b of plan.books) for (let c = 1; c <= b[4]; c++) { n++; assert.ok(seen.has(`${b[0]},${c}`), b[0] + c); } assert.equal(n, 1189); assert.equal(seen.size, 1189);
});
test('every reading points at verses that exist, in all three texts', () => {
  for (const f of ['en', 'hans', 'hant']) { const B = J(`bible/${f}.json`); for (const [d, rs] of Object.entries(plan.days)) for (const r of rs) for (const [a, va, z, vz] of r.s) {
    for (let c = a; c <= z; c++) assert.ok(B[r.b][c - 1]?.length, `${f} ${d}`); if (va) { const has = (c, v) => B[r.b][c - 1].some(x => x[0] === v); assert.ok(has(a, va) && has(z, vz), `${f} ${d} ${plan.ref(r, 0)}`); } } }
  assert.ok(!JSON.stringify(J('bible/hant.json')).includes('上帝'));
});
test('references read as the booklet prints them', () => {
  assert.equal(plan.refs(day('2027-01-01'), 0), 'Philippians 1:1–11; Genesis 1–3'); assert.equal(plan.refs(day('2027-01-01'), 1), '腓立比书 1:1–11；创世记 1–3');
  assert.equal(plan.refs(day('2027-02-12'), 0), 'Philippians 3:12–4:1; Leviticus 5–6'); assert.equal(plan.refs(day('2027-02-27'), 0), 'Psalms 143, 42–43');
  assert.equal(plan.refs(day('2027-03-26'), 0), 'John 18–19; Matthew 27:55–66; Psalm 22; Isaiah 52:13–53:12'); assert.equal(plan.ref(day('2027-02-05')[0], 0), 'Philemon'); assert.equal(plan.refs(day('2027-12-20'), 1), '约翰贰书；约翰叁书；以赛亚书 61–62');
});
test('links', () => {
  const d = day('2027-01-01');
  assert.equal(P.gateway(plan, d, 'ESV', 0), 'https://www.biblegateway.com/passage/?search=Philippians+1:1-11%3B+Genesis+1-3&version=ESV');
  assert.match(P.gateway(plan, d, 'CUV', 0), /=CUVMPS$/); assert.match(P.gateway(plan, d, 'CUV', 1), /=CUVMPS$/); assert.match(P.gateway(plan, d, 'CUV', 2), /=CUVMPT$/); assert.match(P.gateway(plan, d, 'NIV', 2), /=NIV$/); assert.match(P.gateway(plan, d, 'CNV', 1), /=CNVS$/); assert.match(P.gateway(plan, d, 'CNV', 2), /=CNVT$/); assert.equal(P.youversion(plan, d[1], 'CNV', 2), 'https://www.bible.com/bible/40/GEN.1.CNV'); assert.equal(P.youversion(plan, d[1], 'CNV', 0), 'https://www.bible.com/bible/41/GEN.1.CNVS');
  assert.equal(P.youversion(plan, d[0], 'ESV', 0), 'https://www.bible.com/bible/59/PHP.1.1-11.ESV'); assert.equal(P.youversion(plan, d[1], 'NIV', 1), 'https://www.bible.com/bible/111/GEN.1.NIV');
  assert.equal(P.youversion(plan, d[1], 'CUV', 2), 'https://www.bible.com/bible/46/GEN.1.CUNP'); assert.equal(P.youversion(plan, d[1], 'CUV', 1), 'https://www.bible.com/bible/48/GEN.1.CUNPSS');
  assert.equal(P.youversion(plan, day('2027-02-12')[0], 'NIV', 0), 'https://www.bible.com/bible/111/PHP.3.NIV');
  for (const rs of Object.values(plan.days)) for (const v of ['ESV', 'NIV', 'CUV', 'CNV']) for (const L of [0, 1, 2]) for (const r of rs) { assert.ok(!/undefined|NaN/.test(P.gateway(plan, [r], v, L) + P.youversion(plan, r, v, L))); }
});
test('weeks, seasons, dates', () => {
  assert.equal(plan.week('2027-01-01').end, '2027-01-03'); assert.equal(plan.week('2027-01-04').end, '2027-01-10'); assert.equal(plan.week('2027-12-31').end, '2027-12-31');
  assert.equal(P.season('2027-02-09'), 0); assert.equal(P.season('2027-02-10'), 1); assert.equal(P.season('2027-12-31'), 6); assert.equal(P.clamp('2028-02-01'), P.LAST); assert.ok(!P.isDate('2027-02-30'));
  assert.equal(plan.ref(plan.sermonFor('2027-01-03'), 0), 'Philippians 1:1–11'); assert.equal(plan.sermonFor('2027-11-14'), null);
  assert.equal(P.longDate('2027-01-01', 0), 'Friday, 1 January'); assert.equal(P.longDate('2027-01-03', 1), '1月3日 星期日'); assert.equal(P.range('2027-01-25', '2027-01-31', 0), '25 to 31 January'); assert.equal(P.range('2027-03-29', '2027-04-04', 1), '3月29日至4月4日');
});
test('every string has three languages and matching placeholders', () => {
  for (const [k, v] of Object.entries(i18n.t)) { assert.equal(v.length, 3, k); const p = s => (s.match(/\{\w+\}/g) || []).sort().join(); assert.ok(v.every(Boolean), k); assert.equal(p(v[0]), p(v[1]), k); assert.equal(p(v[0]), p(v[2]), k); }
  const src = readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8'); for (const m of src.matchAll(/\bt\('(\w+)'[),]/g)) assert.ok(i18n.t[m[1]], m[1]);
});
test('calendar', () => {
  for (const L of [0, 1, 2]) { const c = calendar(plan, i18n, L); assert.equal(c.match(/BEGIN:VEVENT/g).length, 365); for (const l of c.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75); assert.ok(!/[^\r]\n/.test(c)); }
  assert.ok(calendar(plan, i18n, 0).includes('SUMMARY:Philippians 1:1–11\\; Genesis 1–3'));
});
