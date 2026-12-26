// Optional live telemetry. When the site file names a feed ("telemetry": { "url", "intervalSeconds" }) it is polled, and
// its figures are the only ones shown: a server, rack or figure it leaves out, or stops reporting for three intervals (ten seconds at least), has
// no data. Nothing is filled in from the simulation, which only runs when no feed is configured.
import { SITE } from './data.js';
import { FEED } from './mode.js';
import { byHost, byId, allServers } from './racks.js';
import { num, pick, feedState } from './feed.js';

const T = SITE.telemetry || {}, EVERY = Math.max(1, num(T.intervalSeconds) || 10) * 1000;
const KEEP = Math.max(10000, EVERY * 3);   // a busy page can miss a few polls of a very quick feed
export const live = { enabled: FEED, at: 0, error: null };
export const fresh = o => !!o && !!o.at && performance.now() - o.at < KEEP;
const SV_KEYS = ['cpu', 'memGB', 'tempC', 'powerW', 'netGbps'], RACK_KEYS = ['inletC'];

async function poll() {
  try {
    const res = await fetch(T.url, { cache: 'no-store', signal: AbortSignal.timeout(Math.max(10000, EVERY)) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json(), now = performance.now();
    if (!d || typeof d !== 'object' || (!d.servers && !d.racks)) throw new Error('the reply has no servers or racks');
    for (const [host, v] of Object.entries(d.servers || {})) { const sv = byHost.get(host.toLowerCase()); if (sv) sv.live = { ...pick(v, SV_KEYS), at: now }; }
    for (const [id, v] of Object.entries(d.racks || {})) { const r = byId[id.toUpperCase()]; if (r) r.live = { ...pick(v, RACK_KEYS), at: now }; }
    live.at = now; live.error = null;
  } catch (e) {
    live.error = e.name === 'TimeoutError' ? 'no reply in time' : e instanceof SyntaxError ? 'the reply is not valid JSON' : e.message;
  }
}
// One poll at a time: the next is due an interval after the last one finished
if (live.enabled) { const next = () => poll().then(() => setTimeout(next, EVERY)); next(); }

// The header chip: { text, title, bad }
export const liveStatus = () => feedState({
  enabled: live.enabled, at: live.at, fresh: fresh(live), error: live.error, now: performance.now(),
  reporting: allServers.filter(sv => fresh(sv.live)).length, servers: allServers.length
});
