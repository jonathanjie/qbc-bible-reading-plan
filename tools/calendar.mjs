import { addDays, dow } from '../public/js/plan.js';
const esc = s => s.replace(/[\\;,]/g, '\\$&').replace(/\n/g, '\\n');
function fold(line) { // lines may be at most 75 bytes
  const o = []; let cur = '', n = 0;
  for (const ch of line) { const b = Buffer.byteLength(ch); if (n + b > 74) { o.push(cur); cur = ' '; n = 1; } cur += ch; n += b; }
  return [...o, cur].join('\r\n');
}
export function calendar(plan, i18n, L) {
  const t = k => i18n.t[k][L], out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Bible in 1 Year 2027//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${esc(t('app'))}`, 'REFRESH-INTERVAL;VALUE=DURATION:P7D'];
  for (const d of Object.keys(plan.days)) {
    const rs = plan.day(d), q = plan.week(d).r[L], sunday = dow(d) === 0;
    out.push('BEGIN:VEVENT', `UID:${d}@bible-in-a-year-2027`, 'DTSTAMP:20270101T000000Z', `DTSTART;VALUE=DATE:${d.replaceAll('-', '')}`, `DTEND;VALUE=DATE:${addDays(d, 1).replaceAll('-', '')}`,
      `SUMMARY:${esc(rs.length ? plan.refs(rs, L) : t('sundayRow'))}`, ...(sunday ? [`DESCRIPTION:${esc(`${t('reflection')}: ${q}`)}`] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT');
  }
  return [...out, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}
