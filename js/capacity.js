// Capacity finder: which racks can take another server of a given height and peak power. A rack fits when it has
// that many free U in one run (outside its reserved units) and its own power limit still covers every server in it running flat out, plus
// the switches and the new one. Racks that fit light up in the hall, the best in green; the rest go dark.
import { $, esc } from './core.js';
import { UI } from './state.js';
import { racks, highlight, freeCount } from './racks.js';
import { CAB_U } from './site.js';
import { freeRuns } from './edit.js';
import { INV } from './mode.js';

const SWITCH_KW = 0.5;   // both top-of-rack switches at full traffic
const peakKW = r => r.servers.reduce((t, sv) => t + sv.spec.w[1], 0) / 1000 + (r.tor.some(Boolean) ? SWITCH_KW : 0);
const SHOWN = 8;

// The lowest run of h free U, or 0 if there is none
function slot(r, h) {
  const run = freeRuns(r, r.servers).find(([a, b]) => b - a + 1 >= h);
  return run ? run[0] : 0;
}

// What the answer rests on that the file does not say
function basis() {
  const svs = racks.flatMap(r => r.servers), n = f => svs.filter(f).length, tall = n(sv => !sv.rec.known.height), watts = INV ? 0 : n(sv => !sv.rec.known.power);
  return [tall && `${tall} server${tall === 1 ? '' : 's'} with no height recorded counted as 2U.`, watts && `Peak power is estimated for ${watts === svs.length ? 'every server' : `${watts} of ${svs.length} servers`}, as the file does not give it.`].filter(Boolean).join(' ');
}

export function initCapacity({ focusRack, onChange }) {
  const out = $('fitOut');
  let hits = [];

  function clear() {
    UI.fit = null; hits = []; out.innerHTML = ''; onChange();
  }
  function find(h, w) {
    const kw = w / 1000;
    // Inventory mode has no power figures: a rack fits when the run of free U exists, and the one with the most free U comes first
    hits = racks.map(r => ({ r, u: slot(r, h), free: freeCount(r), head: INV ? 0 : r.kw - peakKW(r) - kw }))
      .filter(x => x.u && x.head >= 0)
      .map(x => Object.assign(x, { frac: INV ? Math.max(0.1, x.free / CAB_U) : Math.min(1, 0.15 + x.head / 6) }))
      // the most power (or, in inventory mode, free U) left over first: it runs coolest and leaves room for the next one
      .sort((a, b) => (INV ? b.free - a.free : b.head - a.head) || a.r.id.localeCompare(b.r.id, undefined, { numeric: true }));
    UI.fit = { racks: new Map(hits.map(x => [x.r, x])), best: hits[0] && hits[0].r, h };
    const why = !hits.length ? (!INV && racks.some(r => slot(r, h)) ? `No rack has ${w} W of power budget left alongside ${h}U free.` : `No rack has ${h}U free in one run.`) : '';
    out.innerHTML = `<div class="fitsum">${hits.length ? `<b>${hits.length}</b> of ${racks.length} racks fit · best in green` : esc(why)}` +
      ` <button type="button" class="linkish" data-clear>Clear</button></div>` +
      (hits.length ? '<ul class="fitl">' + hits.slice(0, SHOWN).map((x, i) =>
        `<li><button type="button" data-i="${i}"><b>${esc(x.r.id)}</b><span>U${x.u}${h > 1 ? '–' + (x.u + h - 1) : ''}</span><span>${INV ? x.free + 'U free' : x.head.toFixed(1) + ' kW spare'}</span></button></li>`).join('') +
        (hits.length > SHOWN ? `<li class="more">and ${hits.length - SHOWN} more lit up in the hall</li>` : '') + '</ul>' : '') +
      (basis() ? `<div class="fitsum">${basis()}</div>` : '');
    onChange();
  }

  $('fitForm').addEventListener('submit', e => {
    e.preventDefault();
    const w = Math.round(+$('fitW').value);
    if (!(w > 0)) { $('fitW').focus(); return; }
    find(+$('fitU').value, w);
  });
  out.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.clear !== undefined) { clear(); return; }
    const x = hits[+b.dataset.i]; if (!x) return;
    focusRack(x.r);
    highlight(x.r, x.u, UI.fit.h, 1);   // outline the free slot on the front
    if (matchMedia('(max-width: 720px)').matches) $('opsBox').open = false;   // on a phone Controls would cover the rack
  });
  return clear;
}
