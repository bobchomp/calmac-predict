// The alerts job's health checks and email timing (lib/health.js)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EMAIL_AFTER_MS, RECOVERED_AFTER_MS, healthChecks, healthUpdate } from '../lib/health.js';
import { forecastMarine, forecastWind, status } from './helpers.mjs';

const MIN = 60 * 1000;
const fresh = { wind: forecastWind, marine: forecastMarine, errors: {} };
// Open-Meteo failed, but fetchForecast used the copy saved minutes ago
const fromSaved = { wind: forecastWind, marine: forecastMarine, errors: { wind: 'HTTP 503 from api.open-meteo.com/v1/forecast', marine: 'The operation was aborted due to timeout' } };
const none = error => ({ wind: null, marine: forecastMarine, errors: { wind: error } });

test('a forecast from Open-Meteo, or saved under an hour ago, is healthy', () => {
  assert.deepEqual(healthChecks(status, fresh), { failed: [], unknown: [] });
  assert.deepEqual(healthChecks(status, fromSaved), { failed: [], unknown: [] });
});

test('no forecast at all fails the check, saying why', () => {
  const { failed, unknown } = healthChecks(status, none('HTTP 503 from api.open-meteo.com/v1/forecast'));
  assert.deepEqual(failed, [{ name: 'Weather API', detail: 'HTTP 503 — weather data unavailable, and no saved copy under an hour old' }]);
  assert.deepEqual(unknown, []);
  assert.equal(healthChecks(status, none('The operation was aborted due to timeout')).failed[0].detail,
    'The operation was aborted due to timeout — weather data unavailable, and no saved copy under an hour old');
  // fetchForecast itself failing: no forecast and no reason for the waves
  assert.deepEqual(healthChecks(status, { wind: null, marine: null, errors: { wind: 'boom' } }).failed.map(f => f.name), ['Weather API', 'Marine / Wave API']);
});

test('GitHub being rate-limited (429) is left unjudged, not failed', () => {
  assert.deepEqual(healthChecks(status, none('HTTP 429 from api.open-meteo.com/v1/forecast')),
    { failed: [], unknown: [{ name: 'Weather API', detail: 'rate-limited (429) from GitHub’s shared address' }] });
});

test("CalMac's status is still checked", () => {
  assert.deepEqual(healthChecks({ fallback: true, error: 'HTTP 500' }, fresh).failed, [{ name: 'CalMac Status API', detail: 'API unavailable: HTTP 500' }]);
  assert.deepEqual(healthChecks({ routes: [] }, fresh).failed, [{ name: 'CalMac Status API', detail: 'API responded but returned 0 routes' }]);
});

// The alerts job every 5 minutes: each look's forecast in turn, from `start`
function replay(looks, start = Date.parse('2026-12-01T12:55:00Z')) {
  let state = null;
  const emails = [];
  looks.forEach((forecast, i) => {
    const now = start + i * 5 * MIN;
    const { next, toEmail } = healthUpdate(state, healthChecks(status, forecast), now);
    if (toEmail.length) { emails.push({ at: new Date(now).toISOString(), names: toEmail.map(e => e.name) }); toEmail.forEach(({ name }) => { next[name].emailedAt = now; }); }
    state = next;
  });
  return emails;
}

test('1 Dec 2026: Open-Meteo failing on and off for over an hour, a saved forecast standing in, sends nothing', () => {
  assert.deepEqual(replay(Array(20).fill(fromSaved)), []);
});

test('no forecast for 15 minutes sends one email, and none again until it has been back for 30 minutes', () => {
  const down = none('HTTP 503 from api.open-meteo.com/v1/forecast');
  const looks = [
    ...Array(EMAIL_AFTER_MS / (5 * MIN) + 1).fill(down), // 12:55-13:10: emailed at 13:10
    ...Array(4).fill(down),                                // still down: no more
    fresh, fresh,                                          // back for 10 minutes
    ...Array(4).fill(down),                                // down again, 20 minutes: no new email
    ...Array(RECOVERED_AFTER_MS / (5 * MIN) + 1).fill(fresh), // back for 30 minutes
    ...Array(4).fill(down),                                // down again for 15 minutes: a new email
  ];
  assert.deepEqual(replay(looks), [
    { at: '2026-12-01T13:10:00.000Z', names: ['Weather API'] },
    { at: '2026-12-01T14:55:00.000Z', names: ['Weather API'] },
  ]);
});

test('a flicker sends nothing', () => {
  const down = none('The operation was aborted due to timeout');
  assert.deepEqual(replay([down, down, fresh, down, down, fresh, down, down]), []);
});
