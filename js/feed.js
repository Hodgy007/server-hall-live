// Reading the live feed, without three.js or the DOM so it runs under `node --test`: its numbers, a server's and a rack's
// figures from them, and what the header says about the feed.

// Feeds often send numbers as strings; take those, and drop anything that is not a finite number
// (one NaN reaching the renderer turns the view black)
export const num = v => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isFinite(+v) ? +v : null;
export const pick = (v, keys) => Object.fromEntries(keys.map(k => [k, num(v && v[k])]));

const clamp01 = v => Math.max(0, Math.min(1, v));
// A server's figures from its last report (null: none, or too old). `has` says which are real; the others are 0.
// mem, the share of memory in use, needs the server's size on record (memGB, else null); memUsed does not.
export function serverFigures(L, memGB) {
  const has = { load: !!L && L.cpu !== null, temp: !!L && L.tempC !== null, power: !!L && L.powerW !== null, net: !!L && L.netGbps !== null, memUsed: !!L && L.memGB !== null };
  has.mem = has.memUsed && memGB > 0;
  return { has, load: has.load ? clamp01(L.cpu / 100) : 0, temp: has.temp ? L.tempC : 0, power: has.power ? L.powerW : 0, net: has.net ? L.netGbps : 0,
    memUsed: has.memUsed ? L.memGB : 0, mem: has.mem ? clamp01(L.memGB / memGB) : 0 };
}
export const reports = has => has.load || has.temp || has.power || has.net || has.memUsed;
// A rack rolled up from the servers that report: averages over those with a figure, sums of what is known, and how many
// servers each covers (n), so a partial sum is never passed off as the whole rack
export function rollUp(servers) {
  const n = { load: 0, power: 0, net: 0, memUsed: 0, mem: 0, any: 0 }, sum = { load: 0, power: 0, net: 0, memUsed: 0, memOf: 0, memIn: 0 };
  for (const s of servers) {
    if (reports(s.has)) n.any++;
    for (const k of ['load', 'power', 'net', 'memUsed']) if (s.has[k]) { n[k]++; sum[k] += s[k]; }
    if (s.has.mem) { n.mem++; sum.memIn += s.memUsed; sum.memOf += s.memGB; }
  }
  return { n, load: n.load ? sum.load / n.load : 0, power: sum.power / 1000, net: sum.net, memUsed: sum.memUsed, memOf: n.mem === n.memUsed ? sum.memOf : 0, mem: sum.memOf ? clamp01(sum.memIn / sum.memOf) : 0 };
}

const ago = ms => { const s = Math.round(ms / 1000); return s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
export function feedState({ enabled, at, fresh, error, now, reporting, servers }) {
  if (!enabled) return { text: 'Simulated telemetry', title: 'No live feed is configured, so the figures are simulated', bad: false };
  const last = at ? `Last update ${ago(now - at)}` : 'No update received yet';
  if (!fresh) return error || at ? { text: 'Live feed failed · no data', title: `${error ? `The last request failed: ${error}. ` : ''}${last}`, bad: true } : { text: 'Waiting for live feed', title: last, bad: false };
  const n = `${reporting} of ${servers} server${servers === 1 ? '' : 's'}`;
  if (error) return { text: `Live data · ${n} · last update failed`, title: `The last request failed: ${error}. ${last}`, bad: true };
  if (!reporting && servers) return { text: 'Live feed · no servers here', title: 'The feed answers, but reports none of this hall\'s servers by hostname', bad: true };
  return { text: `Live data · ${n}`, title: `${last}. Servers the feed does not report show no data`, bad: false };
}
