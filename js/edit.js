// Editing the site file from the viewer: one server's record changed, added or deleted, and a rack's limits. Works on the
// file itself, not on the normalised records, so a field nobody touched stays exactly as it was written and nothing the
// app assumed is saved as if it were recorded. Plain JavaScript with no three.js and no DOM, so it runs under `node --test`.
import { flatSite, loadSite, parseUnits, unitsText, sizeGB, CAB_U } from './site.js';

const str = v => (v === undefined || v === null ? '' : String(v)).trim();
const key = s => str(s).toLowerCase();
const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
const words = s => str(s).split(/[;,\s]+/).filter(Boolean);

// The names the file may use for each field, the first being the one written back
const NAMES = {
  host: ['host', 'hostname', 'name'], height: ['height', 'u_height', 'size'], u: ['u', 'position', 'slot'],
  manufacturer: ['manufacturer', 'vendor', 'make'], serial: ['serial', 'serviceTag', 'assetTag'], role: ['role', 'function', 'workload'],
  memory: ['memory', 'memoryGB', 'ram'], ip: ['ip', 'ips', 'addresses'], oob: ['oob', 'ilo', 'idrac', 'bmc', 'ipmi']
};
const read = (o, f) => { for (const n of NAMES[f] || [f]) if (o[n] !== undefined && o[n] !== null) return o[n]; return undefined; };
function write(o, f, v) {
  for (const n of NAMES[f] || [f]) delete o[n];
  if (v !== '' && v !== null && v !== undefined) o[f] = v;
}
const list = v => (Array.isArray(v) ? v : v === undefined || v === null || v === '' ? [] : [v]);
const addrOf = a => str(isObj(a) ? a.address || a.ip : a);

// What the form shows for a normalised server: only what is recorded, as text. The keys are the form's fields.
export const FIELDS = ['host', 'hall', 'rack', 'u', 'height', 'manufacturer', 'model', 'serial', 'installed', 'role', 'os', 'cpu', 'sockets', 'cores', 'memory', 'ip', 'oob', 'idle', 'peak'];
export function formValues(site, rec) {
  const o = site.servers[rec.src] || {}, k = rec.known, t = v => (v === undefined || v === null ? '' : String(v));
  const c = isObj(o.cpu) ? o.cpu : {};
  return {
    host: str(read(o, 'host')), hall: rec.hall, rack: rec.rack, u: t(rec.u), height: k.height === 'record' ? t(rec.h) : '',
    manufacturer: str(read(o, 'manufacturer')), model: str(o.model), serial: rec.serial, installed: rec.installed, role: rec.role, os: rec.os,
    cpu: k.cpu ? rec.cpu.model : '', sockets: k.sockets ? t(rec.cpu.sockets) : '', cores: t(c.cores ?? c.coresPerSocket), memory: k.memory ? t(rec.memory.gb) : '',
    ip: rec.ips.map(a => a.address).join(', '), oob: rec.oob.ip, idle: k.power ? t(rec.power[0]) : '', peak: k.power ? t(rec.power[1]) : ''
  };
}

// Check one form's text; { field: message } for what is wrong with it
export function checkForm(v) {
  const bad = {}, whole = (f, lo, hi, what) => { const s = str(v[f]); if (s && !(/^\d+$/.test(s) && +s >= lo && +s <= hi)) bad[f] = `${what} is a whole number from ${lo} to ${hi}`; };
  if (!str(v.host)) bad.host = 'A hostname is needed';
  else if (/\s/.test(str(v.host))) bad.host = 'A hostname has no spaces';
  if (!str(v.rack)) bad.rack = 'Choose a rack';
  if (!str(v.u)) bad.u = 'The lowest rack unit it takes is needed';
  whole('u', 1, CAB_U, 'U'); whole('height', 1, 4, 'Height'); whole('sockets', 1, 8, 'Sockets'); whole('cores', 1, 1024, 'Cores');
  if (str(v.memory) && !(sizeGB(str(v.memory)) > 0)) bad.memory = 'Memory is a size such as 512 or 1.5 TB';
  for (const f of ['idle', 'peak']) if (str(v[f]) && !(Number(v[f]) > 0)) bad[f] = 'Power is a number of watts';
  if (!!str(v.idle) !== !!str(v.peak)) bad[str(v.idle) ? 'peak' : 'idle'] = 'Give both power figures, or neither';
  else if (!bad.idle && !bad.peak && str(v.idle) && +v.idle > +v.peak) bad.peak = 'Flat-out power is at least the idle figure';
  if ((str(v.sockets) || str(v.cores)) && !str(v.cpu)) bad.cpu = 'Name the processor these belong to';
  return bad;
}

// Lay the changed fields of a form over a raw record. before: the form as it was opened ({} for a new server).
function patch(base, before, v, hall) {
  const o = structuredClone(base), was = f => str(before[f]), now = f => str(v[f]), ch = f => was(f) !== now(f);
  for (const f of ['host', 'manufacturer', 'model', 'serial', 'installed', 'role', 'os']) if (ch(f)) write(o, f, now(f));
  if (ch('hall')) { delete o.hallId; delete o.hall; o.building = hall.building; o.room = hall.room; }
  if (ch('rack')) o.rack = now('rack');
  for (const f of ['u', 'height']) if (ch(f)) write(o, f, now(f) ? +now(f) : '');
  if (ch('cpu') || ch('sockets') || ch('cores')) {
    const c = isObj(o.cpu) ? { ...o.cpu } : o.cpu ? { model: str(o.cpu) } : {};
    // a different processor: the old one's clock speed (and its cores, unless given) no longer hold
    if (ch('cpu')) { delete c.name; delete c.ghz; delete c.clock; if (now('cpu')) c.model = now('cpu'); else delete c.model; if (!ch('cores')) { delete c.cores; delete c.coresPerSocket; } }
    if (ch('sockets')) { delete c.count; if (now('sockets')) c.sockets = +now('sockets'); else delete c.sockets; }
    if (ch('cores')) { delete c.coresPerSocket; if (now('cores')) c.cores = +now('cores'); else delete c.cores; }
    write(o, 'cpu', Object.keys(c).length ? c : '');
  }
  if (ch('memory')) {
    // a different size: the old DIMM count no longer describes it, the type may
    const m = isObj(o.memory) ? { ...o.memory } : {}, gb = now('memory') ? sizeGB(now('memory')) : null;
    delete m.gb; delete m.size; delete m.total; delete m.dimms; if (gb !== null) m.gb = gb;
    write(o, 'memory', Object.keys(m).length ? m : '');
  }
  if (ch('ip')) {
    // addresses that stay keep their VLAN, gateway and interface
    const old = new Map(list(read(o, 'ip')).filter(isObj).map(a => [key(addrOf(a)), a]));
    const ips = words(v.ip).map(a => old.get(key(a)) || a);
    write(o, 'ip', ips.length ? ips : '');
  }
  if (ch('oob')) {
    const cur = read(o, 'oob'), type = o.oob === undefined ? (o.ilo !== undefined ? 'iLO' : o.idrac !== undefined ? 'iDRAC' : '') : '';
    const b = isObj(cur) ? { ...cur } : {}; delete b.address; delete b.ip;
    if (type && !b.type) b.type = type;
    if (now('oob')) b.ip = now('oob');
    write(o, 'oob', Object.keys(b).some(k => k !== 'type') ? b : '');
  }
  if (ch('idle') || ch('peak')) write(o, 'power', now('peak') ? [+now('idle'), +now('peak')] : '');
  return o;
}

const placed = s => new Set(s.servers.map(x => x.src));
// What is wrong with `next` that was not wrong with `prev`, given which servers must have a place in it
function newProblems(prev, next, must) {
  const old = new Set(prev.problems), fresh = next.problems.filter(p => !old.has(p) && !/no height recorded/.test(p)), have = placed(next);
  if (fresh.length) return fresh;
  return must.every(i => have.has(i)) ? [] : ['Another server already has those rack units'];
}

// Save a form: a changed server (src: its place in the file) or a new one (src null). Returns { site } or { errors, bad }:
// errors are sentences, bad is by field. Nothing is saved that would leave this server, or any other, without a place.
export function saveServer(raw, src, before, v) {
  const bad = checkForm(v); if (Object.keys(bad).length) return { bad, errors: [] };
  const site = flatSite(raw), prev = loadSite(raw), hall = prev.halls.find(h => h.id === v.hall);
  if (!hall) return { bad: {}, errors: ['Choose a hall'] };
  const servers = site.servers.slice(), at = src === null ? servers.length : src;
  servers[at] = patch(src === null ? {} : servers[at], src === null ? {} : before, v, hall);
  const next = { ...site, servers }, errors = newProblems(prev, loadSite(next), [...placed(prev), at]);
  return errors.length ? { bad: {}, errors } : { site: next };
}
export function deleteServer(raw, src) {
  const site = flatSite(raw);
  return { ...site, servers: site.servers.filter((_, i) => i !== src) };
}

// Set the limits of some racks in a hall (ids), or of every rack in the site (ids null). v: { kw, reserved } as text.
export function saveLimits(raw, hallId, ids, v) {
  const bad = {}, kw = Number(v.kw), units = parseUnits(v.reserved);
  if (!(kw > 0 && kw <= 200)) bad.kw = 'The power limit is a number of kW, up to 200';
  if (!units) bad.reserved = `Reserved units look like 39-42 or 1, 39-42, up to U${CAB_U}`;
  if (Object.keys(bad).length) return { bad, errors: [] };
  const site = flatSite(raw), prev = loadSite(raw), lim = { powerKW: kw, reserved: unitsText(units) };
  let next;
  if (!ids) next = { ...site, rackDefaults: { ...site.rackDefaults, ...lim }, halls: site.halls.map(h => { const c = { ...h }; delete c.rackLimits; return c; }) };
  else {
    const i = prev.halls.findIndex(h => h.id === hallId), up = new Set(ids);
    const own = Object.fromEntries(Object.entries(site.halls[i].rackLimits || {}).filter(([k]) => !up.has(k.toUpperCase())));
    for (const id of ids) own[id] = { ...lim };
    next = { ...site, halls: site.halls.map((h, j) => (j === i ? { ...h, rackLimits: own } : h)) };
  }
  const errors = newProblems(prev, loadSite(next), [...placed(prev)]);
  return errors.length ? { bad: {}, errors } : { site: next };
}

// The free runs of rack units in a rack, lowest first: [[from, to], …], leaving out one server (the one being moved)
export function freeRuns(rack, servers, skip = null) {
  const used = new Set(rack.reserved), runs = [];
  for (const s of servers) if (s.src !== skip) for (let u = s.u; u < s.u + s.h; u++) used.add(u);
  for (let u = 1; u <= CAB_U; u++) { if (used.has(u)) continue; const r = runs[runs.length - 1]; if (r && r[1] === u - 1) r[1] = u; else runs.push([u, u]); }
  return runs;
}
