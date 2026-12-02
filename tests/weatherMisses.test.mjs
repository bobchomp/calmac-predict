// The weather misses report (lib/weatherMisses.js)

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { judgedSailings, missesReport, reportDates, sector } from '../lib/weatherMisses.js';

const HEAD = 'date,time,route,from,to,first_chance,first_at,last_chance,last_at,last_weather_chance,last_old_chance,ahead_chance,ahead_at,ahead_weather_chance,ahead_old_chance,warned,warned_since,met_office,met_office_since,sailed,calmac_status,reason,correct';
const row = (time, route, ahead, old, sailed, reason = '') => `2026-11-17,${time},${route},A,B,90,x,90,x,90,90,${ahead},x,${ahead},${old},no,,none,,${sailed},${sailed === 'no' ? 'cancelled' : 'normal'},${reason},yes`;

test('the sailings judged: ones that ran or were cancelled for the weather, with a 6-hour chance', () => {
  const csv = [HEAD,
    row('09:00', 'Tobermory - Kilchoan', 89, 80, 'no', 'Weather'),
    row('10:00', 'Tobermory - Kilchoan', 95, 90, 'yes'),
    row('11:00', 'Gourock - Dunoon', 90, 90, 'no', 'Technical'), // not the weather's doing
    row('12:00', '"Oban - Coll / Tiree"', 70, 60, 'unknown'),
    row('13:00', 'Oban - Craignure (Mull)', '', '', 'yes'),        // before 6-hour chances
  ].join('\n');
  assert.deepEqual(judgedSailings(csv, '2026-11-17'), [
    { date: '2026-11-17', hour: '09', route: 'Tobermory - Kilchoan', chance: 89, old: 80, sailed: false },
    { date: '2026-11-17', hour: '10', route: 'Tobermory - Kilchoan', chance: 95, old: 90, sailed: true },
  ]);
});

test('wind directions fall in eight sectors', () => {
  assert.deepEqual([0, 22, 23, 135, 180, 337, 338, 359].map(sector), ['N', 'N', 'NE', 'SE', 'S', 'NW', 'N', 'N']);
});

test('the report groups the sailings and shows totals only', () => {
  const s = (route, chance, sailed, gust, dir, wave = 1) => ({ date: '2026-11-17', hour: '09', route, chance, old: chance - 10, sailed, gust, wind: gust / 2, dir, wave });
  const sailings = [
    s('Tobermory - Kilchoan', 89, false, 35, 135), // a miss in a south-easterly
    s('Tobermory - Kilchoan', 90, false, 36, 140),
    s('Tobermory - Kilchoan', 92, true, 34, 130),
    s('Troon - Brodick (Arran)', 30, false, 55, 180, 3.2), // caught
    s('Largs - Cumbrae Slip', 98, true, 15, 270, 0.2),
    { ...s('Largs - Cumbrae Slip', 98, true, 15, 270), gust: null }, // no archived forecast: left out
  ];
  const md = missesReport(sailings, { from: '2026-11-01', to: '2026-11-30' }).join('\n');
  assert.match(md, /^## Weather misses, 2026-11-01 to 2026-11-30$/m);
  assert.match(md, /^5 sailings .*; 3 cancelled for the weather/m);
  assert.match(md, /^\| 30–40 mph \| 3 \| 2 \| 33% \| 90% \| 80% \| 2 \|$/m);
  assert.match(md, /^\| 50–60 mph \| 1 \| 1 \| 0% \| 30% \| 20% \| 0 \|$/m);
  assert.match(md, /^\| SE \| 3 \| 2 \| 33% \| 90% \| 80% \| 2 \|$/m);
  assert.match(md, /^\| Tobermory - Kilchoan · SE \| 3 \| 2 \|/m);
  assert.match(md, /^\| Missed cancellations \| 2 \| 36 \| 18 \| 1\.0 \|$/m);
  assert.match(md, /^\| Caught cancellations \| 1 \| 55 \| 28 \| 3\.2 \|$/m);
  assert.doesNotMatch(md, /\d\d:\d\d|2026-11-17/, 'no single sailing appears');
});

test('a run covers the dates given, else the last calendar month', () => {
  assert.deepEqual(reportDates('2026-11-03', '2026-12-01', '2026-12-02'), { from: '2026-11-03', to: '2026-12-01' });
  assert.deepEqual(reportDates('', '', '2027-01-01'), { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(reportDates(undefined, undefined, '2027-03-01'), { from: '2027-02-01', to: '2027-02-28' });
});
