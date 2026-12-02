// Where the forecast missed weather cancellations: the sailings judged
// (they ran, or CalMac cancelled them for the weather) with the forecast-only
// chance 6 hours before, grouped by the forecast gust, wind direction and
// waves at their route's point and hour. Totals only, never single sailings,
// since the report goes into public Actions logs.
// scripts/jobs/weatherMisses.mjs fetches the data and prints the report.

import { ROUTE_PROFILES } from './risk';

// The sailings judged from one day's /api/sailings?date=…&format=csv:
// [{ date, hour, route, chance, old, sailed }]
export function judgedSailings(csv, date) {
  const [head, ...rows] = csv.trim().split('\n');
  const keys = head.split(',');
  const out = [];
  for (const row of rows) {
    const cells = row.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
    const s = Object.fromEntries(keys.map((k, i) => [k, cells[i]]));
    if (!s.ahead_weather_chance) continue;
    if (s.sailed !== 'yes' && !(s.sailed === 'no' && s.reason === 'Weather')) continue;
    out.push({ date, hour: s.time.slice(0, 2), route: s.route, chance: Number(s.ahead_weather_chance), old: Number(s.ahead_old_chance), sailed: s.sailed === 'yes' });
  }
  return out;
}

export const SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const sector = dir => SECTORS[Math.round(dir / 45) % 8];
const GUSTS = [20, 30, 40, 50, 60];
const WAVES = [0.5, 1, 1.5, 2, 3];
const band = (v, edges, unit) => {
  const i = edges.findIndex(e => v < e);
  return i === 0 ? `under ${edges[0]}${unit}` : i < 0 ? `${edges.at(-1)}${unit}+` : `${edges[i - 1]}–${edges[i]}${unit}`;
};
const bands = (edges, unit) => [`under ${edges[0]}${unit}`, ...edges.slice(1).map((e, i) => `${edges[i]}–${e}${unit}`), `${edges.at(-1)}${unit}+`];
const avg = xs => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const avg1 = xs => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length).toFixed(1) : '–');
const WINDY = 30; // mph: the gusts direction is judged in

// The report as Markdown lines, from sailings with the forecast at their
// hour added ({ gust, wind (mph), dir (degrees), wave (m) | null })
export function missesReport(sailings, { from, to }) {
  const judged = sailings.filter(s => s.gust != null);
  const lines = [];
  const say = (line = '') => lines.push(line);

  function table(title, key, rows, order = null) {
    const groups = {};
    for (const s of rows) (groups[key(s)] ||= []).push(s);
    const cancelled = k => groups[k].filter(s => !s.sailed).length;
    const names = order ? order.filter(k => groups[k]) : Object.keys(groups).sort((a, b) => cancelled(b) - cancelled(a) || a.localeCompare(b));
    say(`### ${title}`);
    if (!names.length) { say('None.'); say(); return; }
    say('| | Sailings | Weather cancellations | Sailed | New said (avg) | Old said (avg) | Cancellations we said 50%+ for |');
    say('|---|---|---|---|---|---|---|');
    for (const k of names) {
      const g = groups[k], c = g.filter(s => !s.sailed);
      say(`| ${k} | ${g.length} | ${c.length} | ${Math.round(100 * (g.length - c.length) / g.length)}% | ${avg(g.map(s => s.chance))}% | ${avg(g.map(s => s.old))}% | ${c.filter(s => s.chance >= 50).length} |`);
    }
    say();
  }

  const windy = judged.filter(s => s.gust >= WINDY);
  say(`## Weather misses, ${from} to ${to}`);
  say(`${judged.length} sailings that ran or were cancelled for the weather, with the forecast-only chance 6 hours before; ${judged.filter(s => !s.sailed).length} cancelled for the weather. "Said" is that chance; "old" is the old formula's.`);
  say();
  table('By forecast gust at departure', s => band(s.gust, GUSTS, ' mph'), judged, bands(GUSTS, ' mph'));
  table(`By wind direction, gusts ${WINDY} mph or more`, s => sector(s.dir), windy, SECTORS);
  table('By wave height', s => (s.wave == null ? 'no wave data' : band(s.wave, WAVES, ' m')), judged, [...bands(WAVES, ' m'), 'no wave data']);
  table('By route', s => `${s.route} (exposure ${ROUTE_PROFILES[s.route]?.exposure ?? '?'})`, judged);
  const cancelledPairs = new Set(windy.filter(s => !s.sailed).map(s => `${s.route} · ${sector(s.dir)}`));
  table(`By route and wind direction, gusts ${WINDY} mph or more (where any were cancelled)`, s => `${s.route} · ${sector(s.dir)}`,
    windy.filter(s => cancelledPairs.has(`${s.route} · ${sector(s.dir)}`)));

  say('### The cancellations we missed (said 50%+), against those we caught and the sailings that ran');
  say('| | Sailings | Gust (avg mph) | Wind (avg mph) | Wave (avg m) |');
  say('|---|---|---|---|---|');
  for (const [label, g] of [
    ['Missed cancellations', judged.filter(s => !s.sailed && s.chance >= 50)],
    ['Caught cancellations', judged.filter(s => !s.sailed && s.chance < 50)],
    [`Ran, gusts ${WINDY}+ mph`, windy.filter(s => s.sailed)],
    ['Ran, all', judged.filter(s => s.sailed)],
  ]) say(`| ${label} | ${g.length} | ${avg(g.map(s => s.gust)) ?? '–'} | ${avg(g.map(s => s.wind)) ?? '–'} | ${avg1(g.map(s => s.wave).filter(v => v != null))} |`);
  return lines;
}

// The dates a run covers: those given, else the last calendar month
// (the scheduled run on the 1st), as UK dates 'YYYY-MM-DD'
export function reportDates(from, to, today) {
  if (from && to) return { from, to };
  const [y, m] = today.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 2, 1)), last = new Date(Date.UTC(y, m - 1, 0));
  return { from: first.toISOString().slice(0, 10), to: last.toISOString().slice(0, 10) };
}
