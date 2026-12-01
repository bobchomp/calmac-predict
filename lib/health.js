// The health checks behind the alerts job's email (scripts/jobs/alerts.mjs):
// which of the services the site needs are failing, and when that's worth
// an email.

// The weather and wave checks judge the forecast the job fetched for every
// route (lib/tracker.js fetchForecast), not Open-Meteo itself: when
// Open-Meteo fails but a forecast saved under an hour ago stands in, the
// site still has its forecast, so it isn't failing. Open-Meteo turning the
// job away (429) is GitHub's shared address being rate-limited, not the
// site's weather failing (visitors' browsers fetch it themselves), so with
// no saved forecast either it's left unjudged, not failed.
const FORECAST_CHECKS = [['wind', 'Weather API', 'weather data'], ['marine', 'Marine / Wave API', 'wave predictions']];
export const HEALTH_SERVICES = [...FORECAST_CHECKS.map(([, name]) => name), 'CalMac Status API'];

// { failed: [{ name, detail }], unknown: [{ name, detail }] } from CalMac's
// status (/api/status) and fetchForecast's { wind, marine, errors }
export function healthChecks(statusData, forecast) {
  const failed = [];
  const unknown = [];
  for (const [part, name, what] of FORECAST_CHECKS) {
    if (forecast?.[part]) continue;
    const error = forecast?.errors?.[part] || 'no forecast';
    if (/^HTTP 429\b/.test(error)) unknown.push({ name, detail: 'rate-limited (429) from GitHub’s shared address' });
    else failed.push({ name, detail: `${/^HTTP/.test(error) ? error.split(' from ')[0] : error} — ${what} unavailable, and no saved copy under an hour old` });
  }
  if (!statusData || statusData.fallback === true) {
    failed.push({ name: 'CalMac Status API', detail: statusData?.error ? `API unavailable: ${statusData.error}` : 'API unavailable — app is showing fallback link to CalMac website' });
  } else if (!statusData.routes?.length) {
    failed.push({ name: 'CalMac Status API', detail: 'API responded but returned 0 routes' });
  }
  return { failed, unknown };
}

export const EMAIL_AFTER_MS = 15 * 60 * 1000;
export const RECOVERED_AFTER_MS = 30 * 60 * 1000;

// Each service's health over time, in Redis health_state:
// { [service]: { failingSince, okSince, detail, emailedAt } }. A service is
// emailed about once it's been failing since 15 minutes ago, and not again
// until it's been working for 30 minutes, so a flicker sends nothing.
export function healthUpdate(state, { failed, unknown }, now) {
  const next = {};
  const names = new Set([...Object.keys(state || {}), ...failed.map(f => f.name), ...HEALTH_SERVICES]);
  for (const name of names) {
    const was = state?.[name] || {};
    const fail = failed.find(f => f.name === name);
    if (unknown.some(u => u.name === name)) next[name] = was;
    else if (fail) next[name] = { failingSince: was.failingSince || now, okSince: null, detail: fail.detail, emailedAt: was.emailedAt || null };
    else {
      const okSince = was.okSince || now;
      next[name] = { failingSince: null, okSince, detail: null, emailedAt: was.emailedAt && now - okSince < RECOVERED_AFTER_MS ? was.emailedAt : null };
    }
  }
  const toEmail = Object.entries(next)
    .filter(([, s]) => s.failingSince && now - s.failingSince >= EMAIL_AFTER_MS && !s.emailedAt)
    .map(([name, s]) => ({ name, detail: `${s.detail} (since ${new Date(s.failingSince).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' })})` }));
  return { next, toEmail };
}
