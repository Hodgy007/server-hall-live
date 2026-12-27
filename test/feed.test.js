import test from 'node:test';
import assert from 'node:assert/strict';
import { num, pick, serverFigures, rollUp, reports, feedState } from '../js/feed.js';

const KEYS = ['cpu', 'memGB', 'tempC', 'powerW', 'netGbps'], figs = (o, mem = null) => ({ memGB: mem, ...serverFigures(o && pick(o, KEYS), mem) });
test('numbers from a feed', () => {
  assert.equal(num('42.5'), 42.5); assert.equal(num(0), 0);
  for (const bad of ['', ' ', 'n/a', NaN, Infinity, null, undefined, true, {}]) assert.equal(num(bad), null);
});
test('a server has only the figures its report gives', () => {
  const a = figs({ cpu: 0, powerW: '300' });
  assert.deepEqual(a.has, { load: true, temp: false, power: true, net: false, memUsed: false, mem: false });
  assert.equal(a.load, 0); assert.equal(a.power, 300);
  assert.equal(reports(figs(null).has), false); assert.equal(reports(figs({ cpu: 'n/a' }).has), false);
  // memory in use is known without the size; the share is not
  assert.deepEqual([figs({ memGB: 128 }).has.mem, figs({ memGB: 128 }, 512).mem], [false, 0.25]);
});
test('a rack averages and sums only the servers that report', () => {
  const r = rollUp([figs({ cpu: 20, powerW: 400, memGB: 100 }, 200), figs({ cpu: 60 }), figs(null)]);
  assert.ok(Math.abs(r.load - 0.4) < 1e-9); assert.equal(r.power, 0.4); assert.equal(r.mem, 0.5); assert.equal(r.memOf, 200);
  assert.deepEqual(r.n, { load: 2, power: 1, net: 0, memUsed: 1, mem: 1, any: 2 });
  // a total is only given when it covers the same servers as the amount in use
  assert.equal(rollUp([figs({ memGB: 100 }, 200), figs({ memGB: 50 })]).memOf, 0);
  assert.equal(rollUp([]).load, 0);
});
test('the header says what the feed is doing', () => {
  const s = o => feedState({ enabled: true, at: 1000, fresh: true, error: null, now: 6000, reporting: 1, servers: 64, ...o });
  assert.equal(s({ enabled: false }).text, 'Simulated telemetry');
  assert.equal(s({}).text, 'Live data · 1 of 64 servers'); assert.equal(s({}).bad, false);
  assert.equal(s({ at: 0, fresh: false }).text, 'Waiting for live feed');
  const e = s({ at: 0, fresh: false, error: 'HTTP 500' }); assert.equal(e.bad, true); assert.match(e.text, /failed/); assert.match(e.title, /HTTP 500.*No update/);
  assert.match(s({ error: 'HTTP 500' }).text, /1 of 64 servers · last update failed/); assert.match(s({ fresh: false, now: 301000 }).title, /5 min ago/);
  assert.match(s({ reporting: 0 }).text, /no servers here/);
});
