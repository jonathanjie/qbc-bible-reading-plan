// Dates, readings and links. No DOM here, so it can be tested in Node.
export const YEAR = 2027, FIRST = '2027-01-01', LAST = '2027-12-31';
export const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; // the phone's own date, not UTC
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d, 12); }; // noon avoids clock changes
export const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return iso(d); };
export const clamp = s => s < FIRST ? FIRST : s > LAST ? LAST : s;
export const dow = s => parse(s).getDay(); // 0 Sunday
export const monday = s => addDays(s, -((dow(s) + 6) % 7));
export const isDate = s => /^2027-\d\d-\d\d$/.test(s) && iso(parse(s)) === s;
export const SEASONS = ['2027-01-01', '2027-02-10', '2027-03-29', '2027-07-01', '2027-09-01', '2027-10-01', '2027-12-01'];
export const season = s => SEASONS.findLastIndex(x => x <= s);

const MON = 'January February March April May June July August September October November December'.split(' ');
const DAY = 'Sunday Monday Tuesday Wednesday Thursday Friday Saturday'.split(' ');
const ZDAY = '日一二三四五六', ZMON = '一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ');
export const dateParts = (s, L) => { // [line 1, line 2] of a heading
  const d = parse(s);
  return L ? [`${d.getMonth() + 1}月${d.getDate()}日`, `星期${ZDAY[d.getDay()]}`] : [`${DAY[d.getDay()]},`, `${d.getDate()} ${MON[d.getMonth()]}`];
};
export const longDate = (s, L) => dateParts(s, L).join(' ');
export const monthName = (s, L) => { const m = parse(s).getMonth(); return L ? ZMON[m] + '月' : MON[m]; };
export const shortDay = (s, L) => L ? (L === 2 ? '週' : '周') + ZDAY[dow(s)] : DAY[dow(s)].slice(0, 3);
export const range = (a, b, L) => {
  const x = parse(a), y = parse(b), same = x.getMonth() === y.getMonth();
  if (L) return `${x.getMonth() + 1}月${x.getDate()}日至${same ? '' : y.getMonth() + 1 + '月'}${y.getDate()}日`;
  return `${x.getDate()}${same ? '' : ' ' + MON[x.getMonth()]} to ${y.getDate()} ${MON[y.getMonth()]}`;
};

export class Plan {
  constructor(data) {
    Object.assign(this, data);
    this.names = Object.fromEntries(data.books.map(b => [b[0], b]));
    this.sermons = new Set(data.sermon);
  }
  day(s) { return this.days[s] || []; }
  week(s) { return this.weeks.find(w => w.end >= s) || this.weeks.at(-1); }
  name(b, L) { return this.names[b][L + 1]; }
  chapters(b) { return this.names[b][4]; }
  // "1:1–11", "4–5, 7", "3:12–4:1"; empty for a one-chapter book
  nums(r, L) {
    if (this.chapters(r.b) === 1) return '';
    return r.s.map(([a, va, z, vz]) => va ? (a === z ? `${a}:${va}–${vz}` : `${a}:${va}–${z}:${vz}`) : a === z ? `${a}` : `${a}–${z}`).join(L ? '、' : ', ');
  }
  ref(r, L) {
    let n = this.name(r.b, L);
    if (!L && r.b === 'PSA' && r.s.length === 1 && r.s[0][0] === r.s[0][2]) n = 'Psalm';
    const k = this.nums(r, L);
    return k ? `${n} ${k}` : n;
  }
  refs(rs, L) { return rs.map(r => this.ref(r, L)).join(L ? '；' : '; '); }
  // The coming Sunday's passage, where the booklet's Friday preview gives one
  sermonFor(s) { const f = addDays(addDays(monday(s), 6), -2); return this.sermons.has(f) ? this.day(f)[0] : null; }
  chaptersIn(rs) {
    const o = [];
    for (const r of rs) for (const [a, , z] of r.s) for (let c = a; c <= z; c++) o.push([r.b, c]);
    return o;
  }
}

const BG = { ESV: 'ESV', NIV: 'NIV', CUV: ['CUVMPS', 'CUVMPS', 'CUVMPT'], CNV: ['CNVS', 'CNVS', 'CNVT'] };
const YV = { ESV: [59, 'ESV'], NIV: [111, 'NIV'], CUV: [[48, 'CUNPSS'], [48, 'CUNPSS'], [46, 'CUNP']], CNV: [[41, 'CNVS'], [41, 'CNVS'], [40, 'CNV']] };
const pick = (v, L) => Array.isArray(v) && Array.isArray(v[0]) || (Array.isArray(v) && v.length === 3) ? v[L] : v;
// Bible Gateway takes English book names for every version, and several passages on one page
export function gateway(plan, rs, version, L) {
  const q = rs.flatMap(r => {
    const n = plan.name(r.b, 0);
    if (plan.chapters(r.b) === 1) return [n];
    return r.s.map(([a, va, z, vz]) => `${n} ${va ? (a === z ? `${a}:${va}-${vz}` : `${a}:${va}-${z}:${vz}`) : a === z ? a : `${a}-${z}`}`);
  });
  return `https://www.biblegateway.com/passage/?search=${encodeURIComponent(q.join('; ')).replace(/%20/g, '+').replace(/%3A/g, ':')}&version=${pick(BG[version], L)}`;
}
// YouVersion opens one chapter at a time, so a longer reading, or one that crosses chapters, starts at its first chapter
export function youversion(plan, r, version, L) {
  const [id, abbr] = pick(YV[version], L), [a, va, z, vz] = r.s[0];
  const verses = va ? (a === z ? `.${va}-${vz}` : '') : '';
  return `https://www.bible.com/bible/${id}/${r.b}.${a}${verses}.${abbr}`;
}
