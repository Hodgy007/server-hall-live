// The browser's own copy of a site file, loaded with "Load file" in the viewer or sent from the layout editor.
// It lives in this browser only, in IndexedDB (site files can outgrow localStorage), and is used instead of
// data/hall.json until it is cleared.
const DB = 'server-hall-live', STORE = 'files', KEY = 'site', PREV = 'before-edit';
function db() {
  return new Promise((ok, fail) => {
    const q = indexedDB.open(DB, 1);
    q.onupgradeneeded = () => q.result.createObjectStore(STORE);
    q.onsuccess = () => ok(q.result); q.onerror = () => fail(q.error);
  });
}
async function run(mode, fn) {
  const d = await db();
  return new Promise((ok, fail) => {
    const t = d.transaction(STORE, mode), q = fn(t.objectStore(STORE));
    t.oncomplete = () => ok(q.result); t.onerror = () => fail(t.error);
  });
}
// { name, text, at, edited } or null; edited: it holds changes made here, so replacing it loses them (also when storage is blocked, e.g. some private windows)
export const getLocal = () => run('readonly', s => s.get(KEY)).then(v => v || null, () => null);
export const putLocal = (name, text, edited = false) => run('readwrite', s => { s.delete(PREV); return s.put({ name, text, edited, at: Date.now() }, KEY); });
export const clearLocal = () => run('readwrite', s => { s.delete(PREV); return s.delete(KEY); });
// An edit made in the viewer keeps what was there before it (nothing, when the server's file was on show), for one Undo
export async function putEdit(name, text) {
  const was = await getLocal();
  return run('readwrite', s => { s.put({ was }, PREV); return s.put({ name, text, edited: true, at: Date.now() }, KEY); });
}
export const canUndo = () => run('readonly', s => s.get(PREV)).then(v => !!v, () => false);
export async function undoEdit() {
  const p = await run('readonly', s => s.get(PREV)); if (!p) return;
  await run('readwrite', s => { s.delete(PREV); return p.was ? s.put(p.was, KEY) : s.delete(KEY); });
}
