import test from 'node:test';
import assert from 'node:assert/strict';
import { loadSite, flatSite, parseUnits, unitsText, modelHeight, buildLayout } from '../js/site.js';
import { formValues, checkForm, saveServer, deleteServer, saveLimits, freeRuns } from '../js/edit.js';

const raw = () => ({ note: 'kept', halls: [{ building: 'B', room: 'H', grid: ['+ +', 'A01:S A02:S'] }, { building: 'B', room: 'J', grid: ['+', 'C01:S'] }],
  servers: [
    { hostname: 'one', building: 'B', room: 'H', rack: 'A01', u: 1, model: 'PowerEdge R640', vendor: 'Dell', extra: 7, ip: [{ address: '10.0.0.1/24', vlan: 5 }], ilo: '10.1.1.1' },
    { host: 'two', building: 'B', room: 'H', rack: 'A01', u: 3, height: 2, cpu: { model: 'Intel Xeon X', sockets: 2, cores: 8, ghz: 3 }, memory: { gb: 64, dimms: 4, type: 'DDR4' } }
  ] });
const edit = (r, i, change) => { const s = loadSite(r), rec = s.servers.find(x => x.src === i), before = formValues(flatSite(r), rec); return saveServer(r, i, before, { ...before, ...change }); };
const blank = { host: 'new', hall: 'B / H', rack: 'A02', u: '1' };

test('what a record leaves out is marked as not recorded', () => {
  const [one, two] = loadSite(raw()).servers;
  assert.deepEqual([one.h, one.known.height, one.known.cpu, one.known.memory, one.known.power], [1, 'model', false, false, false]);
  assert.deepEqual([two.known.height, two.known.cpu, two.known.cores, two.known.memory, two.known.dimms], ['record', true, true, true, true]);
  const s = loadSite({ ...raw(), servers: [{ host: 'x', building: 'B', room: 'H', rack: 'A01', u: 1, model: 'Mystery 9000' }] });
  assert.equal(s.servers[0].h, 2); assert.equal(s.servers[0].known.height, '');
  assert.ok(s.problems.some(p => /1 server has no height recorded.*x/.test(p)));
  // the catalogue knows an R760's height, not how it was ordered
  const r760 = loadSite({ ...raw(), servers: [{ host: 'x', building: 'B', room: 'H', rack: 'A01', u: 1, model: 'PowerEdge R760' }] }).servers[0];
  assert.deepEqual([r760.known.height, r760.known.cpu, r760.known.memory], ['model', false, false]);
});
test('heights from model numbers', () => {
  for (const [f, m, u] of [['dell', 'PowerEdge R640', 1], ['dell', 'R740xd2', 2], ['dell', 'PowerEdge R940', 3], ['dell', 'PowerEdge R940xa', 4], ['dell', 'R6525', 1], ['dell', 'R7525', 2],
    ['hpe', 'ProLiant DL360 Gen10', 1], ['hpe', 'DL380 Gen10 Plus', 2], ['hpe', 'DL380a Gen12', null], ['hpe', 'DL580 Gen10', 4], ['dell', 'PowerEdge XE9680', null], ['other', 'R640', null]]) assert.equal(modelHeight(f, m), u, m);
});
test('rack units to and from text', () => {
  assert.deepEqual(parseUnits('1, 39-42'), [1, 39, 40, 41, 42]); assert.deepEqual(parseUnits('U41–42'), [41, 42]);
  assert.deepEqual(parseUnits(''), []); assert.deepEqual(parseUnits([40, 39]), [39, 40]);
  for (const bad of ['x', '0-3', '40-43', '5-2']) assert.equal(parseUnits(bad), null);
  assert.equal(unitsText([1, 39, 40, 41, 42]), '1, 39-42'); assert.equal(unitsText([]), '');
});
test('limits: built in, then the site default, then the rack', () => {
  const r = raw(); let g = loadSite(r).halls[0].grid.racks;
  assert.deepEqual([g[0].kw, g[0].reserved], [12, [39, 40, 41, 42]]);
  r.rackDefaults = { powerKW: 8 }; r.halls[0].rackLimits = { a02: { powerKW: 20, reserved: '42' } };
  const s = loadSite(r); g = s.halls[0].grid.racks;
  assert.deepEqual([g[0].kw, g[0].reserved.length, g[1].kw, g[1].reserved], [8, 4, 20, [42]]);
  assert.equal(buildLayout(s.halls[0]).racks[1].kw, 20);
  r.halls[0].rackLimits.a02 = { powerKW: 'lots', reserved: 'top' };
  const bad = loadSite(r); assert.equal(bad.problems.length, 2); assert.equal(bad.halls[0].grid.racks[1].kw, 8);
});
test('a server may use units its rack does not reserve, and not ones it does', () => {
  const r = raw(); r.servers = [{ host: 'top', building: 'B', room: 'H', rack: 'A01', u: 39, height: 2 }];
  assert.match(loadSite(r).problems.join(), /runs into the units reserved in rack A01 \(U39–42\)/);
  r.halls[0].rackLimits = { A01: { reserved: '41-42' } };
  assert.equal(loadSite(r).servers.length, 1);
});
test('saving without a change leaves the file as it was; an edit writes only what changed', () => {
  assert.deepEqual(edit(raw(), 0, {}).site, raw());
  const { site } = edit(raw(), 0, { host: 'uno', ip: '10.0.0.1/24, 10.0.0.2/24', oob: '10.1.1.2' }), o = site.servers[0];
  assert.equal(o.host, 'uno'); assert.equal(o.hostname, undefined); assert.equal(o.extra, 7); assert.equal(o.vendor, 'Dell');
  assert.deepEqual(o.ip, [{ address: '10.0.0.1/24', vlan: 5 }, '10.0.0.2/24']); assert.deepEqual(o.oob, { type: 'iLO', ip: '10.1.1.2' });
  assert.ok(!('height' in o) && !('cpu' in o) && !('memory' in o) && !('power' in o));
  assert.equal(site.note, 'kept');
});
test('processor and memory edits drop what described the old ones', () => {
  const o = edit(raw(), 1, { cpu: 'AMD EPYC 9354', memory: '1 TB' }).site.servers[1];
  assert.deepEqual(o.cpu, { model: 'AMD EPYC 9354', sockets: 2 }); assert.deepEqual(o.memory, { gb: 1000, type: 'DDR4' });
  const p = edit(raw(), 1, { cpu: '', sockets: '', cores: '', memory: '' }).site.servers[1];
  assert.equal(p.cpu, undefined); assert.deepEqual(p.memory, { type: 'DDR4' });
});
test('moves, clashes and duplicate names', () => {
  const m = edit(raw(), 0, { hall: 'B / J', rack: 'C01', u: '10' }).site;
  assert.equal(loadSite(m).servers[0].hall, 'B / J');
  assert.match(edit(raw(), 0, { u: '4' }).errors.join(), /already taken|already has/);
  assert.match(edit(raw(), 1, { u: '1' }).errors.join(), /already taken|already has/);
  assert.match(edit(raw(), 0, { host: 'TWO' }).errors.join(), /more than once/);
  assert.match(edit(raw(), 0, { u: '40' }).errors.join(), /reserved/);
  assert.match(edit(raw(), 0, { rack: 'Z9' }).errors.join(), /not in any hall/);
});
test('adding and deleting', () => {
  const { site } = saveServer(raw(), null, {}, { ...blank, memory: '512' });
  assert.deepEqual(site.servers[2], { host: 'new', building: 'B', room: 'H', rack: 'A02', u: 1, memory: { gb: 512 } });
  assert.deepEqual(deleteServer(raw(), 0).servers.map(s => s.host), ['two']);
});
test('the form is checked field by field', () => {
  assert.deepEqual(Object.keys(checkForm({})).sort(), ['host', 'rack', 'u']);
  assert.ok(checkForm({ ...blank, idle: '100' }).peak); assert.ok(checkForm({ ...blank, height: '9' }).height);
  assert.ok(checkForm({ ...blank, sockets: '2' }).cpu); assert.ok(checkForm({ ...blank, memory: 'lots' }).memory);
  assert.deepEqual(checkForm(blank), {});
});
test('the demo hall can be edited, keeping settings and its old-style overrides', () => {
  const r = { domain: 'd.local', halls: [], racks: { A01: { servers: { U1: { host: 'mine' } } } } };
  const rec = loadSite(r).servers.find(s => s.host === 'mine'), before = formValues(flatSite(r), rec);
  const { site } = saveServer(r, rec.src, before, { ...before, serial: 'NEW' });
  const s = loadSite(site); assert.equal(s.demo, false); assert.equal(s.domain, 'd.local'); assert.equal(s.servers.length, 1152);
  assert.equal(s.servers.find(x => x.host === 'mine').serial, 'NEW');
});
test('rack limits: one rack, the whole site, and never over a server', () => {
  const a = saveLimits(raw(), 'B / H', ['A02'], { kw: '6', reserved: '41-42' }).site;
  assert.deepEqual(a.halls[0].rackLimits, { A02: { powerKW: 6, reserved: '41-42' } });
  const all = saveLimits(a, 'B / H', null, { kw: '7.5', reserved: '' }).site;
  assert.equal(all.halls[0].rackLimits, undefined); assert.deepEqual(loadSite(all).halls[1].grid.racks[0].reserved, []); assert.equal(loadSite(all).halls[0].grid.racks[1].kw, 7.5);
  assert.match(saveLimits(raw(), 'B / H', ['A01'], { kw: '6', reserved: '1' }).errors.join(), /reserved/);
  assert.deepEqual(Object.keys(saveLimits(raw(), 'B / H', ['A01'], { kw: '0', reserved: 'x' }).bad), ['kw', 'reserved']);
});
test('free runs skip reserved units and the server being moved', () => {
  const s = loadSite(raw()), rack = s.halls[0].grid.racks[0], here = s.servers;
  assert.deepEqual(freeRuns(rack, here), [[2, 2], [5, 38]]); assert.deepEqual(freeRuns(rack, here, 1), [[2, 38]]);
});
