// GitHub Actions: on the 1st of each month for the month before, or by hand
// for any dates. Where the forecast missed weather cancellations (lib/weatherMisses.js):
// the site's per-sailing CSVs joined with Open-Meteo's archived forecasts at
// each route's point (wind, gusts, direction; waves), as totals in the run's
// summary. Reads only public data, so it's the same from any branch.

import { appendFileSync } from 'node:fs';
import { ROUTES } from '../../lib/routes.js';
import { ukDateStr } from '../../lib/timetable.js';
import { judgedSailings, missesReport, reportDates } from '../../lib/weatherMisses.js';

const SITE = process.env.CRON_BASE_URL || 'https://www.willitsail.co.uk';
const { from, to } = reportDates(process.env.FROM, process.env.TO, ukDateStr(0));

const getJson = async url => {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) }).catch(err => ({ ok: false, status: err.message }));
    if (r.ok) return r.json();
    if (i === 3) throw new Error(`${r.status} from ${url.split('?')[0]}`);
    await new Promise(resolve => setTimeout(resolve, 5000 * (i + 1)));
  }
};

const dates = [];
for (let d = new Date(`${from}T12:00:00Z`); d <= new Date(`${to}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) dates.push(d.toISOString().slice(0, 10));
const sailings = [];
for (const date of dates) {
  const r = await fetch(`${SITE}/api/sailings?date=${date}&format=csv`, { signal: AbortSignal.timeout(30000) }).catch(() => null);
  if (r?.ok) sailings.push(...judgedSailings(await r.text(), date));
}

// Each route's archived forecast, hour by hour in UK time
for (const route of ROUTES) {
  const q = `latitude=${route.lat}&longitude=${route.lon}&start_date=${from}&end_date=${to}&timezone=Europe%2FLondon`;
  const [w, m] = await Promise.all([
    getJson(`https://historical-forecast-api.open-meteo.com/v1/forecast?${q}&wind_speed_unit=mph&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m`),
    getJson(`https://marine-api.open-meteo.com/v1/marine?${q}&hourly=wave_height`).catch(() => null),
  ]);
  const at = {};
  w.hourly.time.forEach((t, i) => { at[t] = { gust: w.hourly.wind_gusts_10m[i], wind: w.hourly.wind_speed_10m[i], dir: w.hourly.wind_direction_10m[i], wave: null }; });
  m?.hourly?.time.forEach((t, i) => { if (at[t]) at[t].wave = m.hourly.wave_height[i]; });
  for (const s of sailings) if (s.route === route.name) Object.assign(s, at[`${s.date}T${s.hour}:00`] || {});
}

const report = missesReport(sailings, { from, to }).join('\n') + '\n';
console.log(report);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report);
