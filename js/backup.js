// Backup and restore: every rider's rides, workouts and settings, plus imported courses, in one JSON file.
import { listRidesFull, saveRide, listCourses, saveCourse } from './rides.js?v=1796908651';
import { readTombs, TOMB_KEY } from './users.js?v=1796908651';
import { storageKeys } from './env.js?v=1796908651';

const $ = (id) => document.getElementById(id);
const FORMAT = 'intentio-backup';

export async function makeBackup() {
  const settings = {};
  for (const k of storageKeys()) {
    if (k.startsWith('intentio.') && k !== 'intentio.repoCourses' && !k.startsWith('intentio.sync.')) settings[k] = localStorage.getItem(k);
  }
  // Library courses re-download from the repo, so only keep your own imports.
  const courses = (await listCourses()).filter((c) => !c.repo);
  return { format: FORMAT, version: 1, exportedAt: new Date().toISOString(), settings, rides: await listRidesFull({ allRiders: true }), courses };
}

/** Restore: adds rides and courses (same id = replaced) and sets settings. Returns counts. */
export async function restoreBackup(data) {
  if (data?.format !== FORMAT) throw new Error("This file isn't an Intentio backup.");
  let rides = 0, courses = 0;
  for (const r of data.rides ?? []) { if (r?.id) { await saveRide(r); rides++; } }
  for (const c of data.courses ?? []) { if (c?.id) { await saveCourse(c); courses++; } }
  // Restored items count as wanted again, even if sync had them marked as deleted.
  const tombs = readTombs();
  for (const r of data.rides ?? []) if (r?.id) delete tombs.rides?.[r.id];
  for (const c of data.courses ?? []) if (c?.id) delete tombs.courses?.[c.id];
  localStorage.setItem(TOMB_KEY, JSON.stringify(tombs));
  const settings = Object.entries(data.settings ?? {}).filter(([k, v]) => k.startsWith('intentio.') && !k.startsWith('intentio.sync.') && typeof v === 'string');
  for (const [k, v] of settings) localStorage.setItem(k, v);
  return { rides, courses, settings: settings.length };
}

async function share(file) {
  if (navigator.maxTouchPoints > 1 && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: file.name }); return; } catch (err) { if (err.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = file.name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

export function setupBackup({ onRestored } = {}) {
  const msg = (text, cls = 'muted small-text') => { $('backup-msg').className = cls; $('backup-msg').textContent = text; };
  $('backup-save').addEventListener('click', async () => {
    try {
      msg('Preparing backup…');
      const data = await makeBackup();
      const day = new Date().toISOString().slice(0, 10);
      const file = new File([JSON.stringify(data)], `Intentio-backup-${day}.json`, { type: 'application/json' });
      await share(file);
      msg(`Backup has ${data.rides.length} rides and ${data.courses.length} imported courses (${(file.size / 1e6).toFixed(1)} MB). Keep it in Files or iCloud Drive.`);
    } catch (err) { msg(`Couldn't make the backup: ${err.message}`, 'error-text'); }
  });
  $('backup-restore-btn').addEventListener('click', () => $('backup-file').click());
  $('backup-file').addEventListener('change', async () => {
    const f = $('backup-file').files[0];
    $('backup-file').value = '';
    if (!f) return;
    try {
      const n = await restoreBackup(JSON.parse(await f.text()));
      msg(`Restored ${n.rides} rides, ${n.courses} courses and ${n.settings} settings. Reloading…`, 'ok-text');
      onRestored?.(n);
      setTimeout(() => location.reload(), 1500);
    } catch (err) { msg(`Couldn't restore: ${err.message}`, 'error-text'); }
  });
}
