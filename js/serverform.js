// The forms that change the site file from the viewer: a server's record (edit, add, delete) and a rack's limits. What
// they save, and what they refuse, is worked out in edit.js; here is only the dialog. The result is kept in this browser
// like a loaded file, and the page reloads from it, since the whole hall is built from the file.
import { $, esc } from './core.js';
import { SITE, HALL, RAW } from './data.js';
import { flatSite, unitsText } from './site.js';
import { FIELDS, formValues, saveServer, deleteServer, saveLimits, freeRuns } from './edit.js';
import { putEdit } from './store.js';
import { choose } from './choose.js';
import { hooks } from './hud.js';
import { UI, SV } from './state.js';

// A file that lists servers but no halls is showing the demo hall instead: its racks have to be placed first
export const canEdit = !(SITE.demo && Array.isArray(RAW.servers) && RAW.servers.length);
const fileName = SITE.source.kind === 'browser' && /\.json$/i.test(SITE.source.name) ? SITE.source.name : 'hall.json';

async function keep(site, hallId, hash) {
  await putEdit(fileName, JSON.stringify(site, null, 1));
  const q = new URLSearchParams(location.search); q.set('hall', hallId);
  history.replaceState(null, '', `${location.pathname}?${q}${hash ? '#' + hash : ''}`);
  location.reload();
}
// Show what is wrong: beside each field, then in the box above the buttons
function report(form, { bad = {}, errors = [] }) {
  for (const el of form.querySelectorAll('[name]')) {
    const msg = bad[el.name] || '', at = el.closest('label').querySelector('.err');
    if (at) at.textContent = msg;
    if (msg) el.setAttribute('aria-invalid', 'true'); else el.removeAttribute('aria-invalid');
  }
  const box = form.querySelector('.formerr'); box.hidden = !errors.length; box.textContent = errors.join('. ');
  const first = Object.keys(bad)[0]; if (first) form.elements[first].focus();
}
const values = form => Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()]));
const failed = (form, e) => report(form, { errors: [`This browser could not keep the change: ${e && e.message || 'its storage is blocked'}`] });

// ---------- A server ----------
const dlg = $('svDlg'), form = $('svForm');
let src = null, before = {}, busy = false;
function fillRacks(want) {
  const hall = SITE.halls.find(h => h.id === form.elements.hall.value) || HALL, sel = form.elements.rack;
  const ids = hall.grid.racks.map(r => r.id).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  sel.innerHTML = ids.map(id => `<option>${esc(id)}</option>`).join('');
  if (ids.includes(want)) sel.value = want;
  hint();
}
function hint() {
  const hall = SITE.halls.find(h => h.id === form.elements.hall.value), rack = hall && hall.grid.racks.find(r => r.id === form.elements.rack.value);
  if (!rack) { $('svFree').textContent = ''; return; }
  const runs = freeRuns(rack, SITE.servers.filter(s => s.hall === hall.id && s.rack === rack.id), src);
  $('svFree').textContent = runs.length ? `Free in ${rack.id}: ${runs.map(([a, b]) => a === b ? `U${a}` : `U${a}–${b}`).join(', ')}` : `${rack.id} has no free units`;
}
function open(v, title) {
  $('svTitle').textContent = title; $('svDelete').hidden = src === null;
  $('svDemo').hidden = !SITE.demo;
  form.elements.hall.innerHTML = SITE.halls.map(h => `<option value="${esc(h.id)}">${esc(h.building)} / ${esc(h.room)}</option>`).join('');
  for (const f of FIELDS) if (f !== 'rack') form.elements[f].value = v[f] || '';
  fillRacks(v.rack); report(form, {});
  dlg.showModal(); form.elements.host.focus();
}
export function editServer(sv) { src = sv.rec.src; before = formValues(flatSite(RAW), sv.rec); open(before, `Edit ${sv.host}`); }
export function addServer(r, u) {
  const free = freeRuns(r, r.servers.map(sv => sv.rec));
  src = null; before = {};
  open({ hall: HALL.id, rack: r.id, u: String(u || (free[0] ? free[0][0] : '')) }, `Add a server to ${r.id}`);
}
form.elements.hall.addEventListener('change', () => fillRacks(form.elements.rack.value));
form.elements.rack.addEventListener('change', hint);
form.addEventListener('submit', async e => {
  e.preventDefault(); if (busy) return;
  const v = values(form), res = saveServer(RAW, src, before, v);
  if (!res.site) { report(form, res); return; }
  busy = true;
  try { await keep(res.site, v.hall, 'host=' + encodeURIComponent(v.host)); } catch (x) { busy = false; failed(form, x); }
});
$('svCancel').addEventListener('click', () => dlg.close());
$('svDelete').addEventListener('click', async () => {
  if (busy || await choose(`Delete ${before.host}?`, `Its record is taken out of the file and U${before.u} of ${before.rack} becomes free. Undo edit, in the header, brings it back.`, [{ id: 'yes', label: 'Delete server' }]) !== 'yes') return;
  busy = true;
  try { await keep(deleteServer(RAW, src), before.hall, 'rack=' + encodeURIComponent(before.rack)); } catch (x) { busy = false; failed(form, x); }
});

// ---------- A rack's limits ----------
const lDlg = $('limDlg'), lForm = $('limForm');
let rack = null;
export function editLimits(r) {
  rack = r; $('limTitle').textContent = `Limits of rack ${r.id}`;
  lForm.elements.kw.value = r.kw; lForm.elements.reserved.value = unitsText([...r.reserved]);
  $('limRow').textContent = `Every rack in row ${r.row.id}`;
  lForm.elements.scope.value = 'rack'; report(lForm, {}); lDlg.showModal(); lForm.elements.kw.focus();
}
lForm.addEventListener('submit', async e => {
  e.preventDefault(); if (busy) return;
  const v = values(lForm), ids = v.scope === 'site' ? null : v.scope === 'hall' ? HALL.grid.racks.map(r => r.id) : v.scope === 'row' ? rack.row.racks.map(r => r.id) : [rack.id];
  const res = saveLimits(RAW, HALL.id, ids, v);
  if (!res.site) { report(lForm, res); return; }
  busy = true;
  try { await keep(res.site, HALL.id, 'rack=' + encodeURIComponent(rack.id)); } catch (x) { busy = false; failed(lForm, x); }
});
$('limCancel').addEventListener('click', () => lDlg.close());

for (const id of ['svEdit', 'rackAdd', 'rackLimits']) $(id).hidden = !canEdit;
$('svEdit').addEventListener('click', () => { if (SV.sel) editServer(SV.sel); });
$('rackAdd').addEventListener('click', () => { if (UI.selected) addServer(UI.selected); });
$('rackLimits').addEventListener('click', () => { if (UI.selected) editLimits(UI.selected); });
hooks.canEdit = canEdit; hooks.add = addServer;
