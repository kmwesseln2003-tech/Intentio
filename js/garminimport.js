// Garmin history import, the browser part: reads Garmin Connect's account
// export (a zip of zips of .fit files, possibly gigabytes) or loose .fit files,
// one file at a time, and saves new cycling rides. Plus the import panel UI.
import { decodeFit, isFit } from './fitdecode.js?v=1796908651';
import { listZip, entryBlob, entryBytes, gunzip } from './unzip.js?v=1796908651';
import { cyclingActivities, rideFromActivity, skipReason, fromIntentio, namesFromSummary, nameAt } from './garmin.js?v=1796908651';
import { listRides, saveImported, importDone, deleteImported } from './rides.js?v=1796908651';
import { loadProfile, distanceText } from './profile.js?v=1796908651';
import { readTombs, TOMB_KEY } from './users.js?v=1796908651';

const $ = (id) => document.getElementById(id);
const tick = () => new Promise((r) => setTimeout(r, 0));
const kindOf = (name) => {
  const n = name.toLowerCase();
  if (n.endsWith('.zip')) return 'zip';
  if (n.endsWith('.fit')) return 'fit';
  if (n.endsWith('.fit.gz')) return 'fitgz';
  if (n.endsWith('.json') && n.includes('summarizedactivities')) return 'names';
  return null;
};
const ORDER = { names: 0, fit: 1, fitgz: 1, zip: 2 }; // names first, so rides get their Garmin Connect names

/**
 * Import files (File/Blob objects with names). opts: { includeNoPower, keepStreams, signal, onProgress }.
 * Returns counts: { added, replaced, already, intentio, duplicate, other, noPower, errors, files, first, last }.
 */
export async function importGarmin(files, { includeNoPower = true, keepStreams = true, signal, onProgress } = {}) {
  const profile = loadProfile();
  const existing = await listRides();
  const names = new Map();
  const res = { added: 0, replaced: 0, already: 0, intentio: 0, duplicate: 0, other: 0, noPower: 0, errors: 0, files: 0, first: null, last: null, km: 0 };
  const total = files.reduce((a, f) => a + (f.size || 1), 0);
  let done = 0, lastReport = 0, where = '';
  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 150) return;
    lastReport = now;
    onProgress?.({ fraction: Math.min(1, done / total), where, ...res });
  };
  const wanted = []; // ids removed before and imported again
  const removed = readTombs().rides ?? {};

  async function fit(bytes) {
    res.files++;
    if (!isFit(bytes)) return;
    const decoded = decodeFit(bytes);
    if (fromIntentio(decoded)) { res.intentio++; return; }
    const acts = cyclingActivities(decoded);
    if (!acts.length) { res.other++; return; }
    for (const act of acts) {
      const { ride, stream } = rideFromActivity(act, { profile, name: nameAt(names, act.start) });
      if (!ride.hasPower && !includeNoPower) { res.noPower++; continue; }
      const why = skipReason(act, existing, { hasPower: ride.hasPower });
      if (typeof why === 'string') { res[why === 'better' ? 'duplicate' : why]++; continue; }
      if (!keepStreams) { ride.hasStream = false; delete ride.hasTrack; }
      await saveImported(ride, keepStreams ? stream : null, { replaceId: why?.replace });
      if (removed[ride.id]) wanted.push(ride.id);
      if (why?.replace) { res.replaced++; const i = existing.findIndex((r) => r.id === why.replace); if (i >= 0) existing.splice(i, 1); } else res.added++;
      existing.push(ride);
      res.km += ride.summary.distanceKm || 0;
      res.first = res.first === null ? ride.startedAt : Math.min(res.first, ride.startedAt);
      res.last = res.last === null ? ride.startedAt : Math.max(res.last, ride.startedAt);
    }
  }

  async function leaf(kind, getBytes) {
    try {
      if (kind === 'names') { for (const [k, v] of namesFromSummary(JSON.parse(new TextDecoder().decode(await getBytes())))) names.set(k, v); return; }
      let bytes = await getBytes();
      if (kind === 'fitgz') bytes = await gunzip(bytes);
      await fit(bytes);
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      res.errors++;
      console.warn('Garmin import: skipped a file', err);
    }
  }

  async function zip(blob, label, weight) {
    const entries = (await listZip(blob)).map((e) => ({ ...e, kind: kindOf(e.name) }));
    const inner = entries.reduce((a, e) => a + e.compSize, 0) || 1;
    const scale = weight * (blob.size / inner);
    const todo = entries.filter((e) => e.kind).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
    let skippedBytes = entries.filter((e) => !e.kind).reduce((a, e) => a + e.compSize, 0);
    done += skippedBytes * scale; skippedBytes = 0;
    for (const e of todo) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      where = label;
      if (e.kind === 'zip') {
        const part = e.name.split('/').pop();
        await zip(await entryBlob(blob, e), part, e.compSize * scale / Math.max(1, e.size));
        continue;
      }
      await leaf(e.kind, () => entryBytes(blob, e));
      done += e.compSize * scale;
      report();
      await tick();
    }
  }

  try {
    for (const f of files) {
      if (signal?.aborted) throw new DOMException('Stopped', 'AbortError');
      const kind = kindOf(f.name);
      where = f.name;
      if (kind === 'zip') {
        const before = done;
        await zip(f, f.name, 1);
        done = before + f.size;
      } else {
        if (kind) await leaf(kind, async () => new Uint8Array(await f.arrayBuffer()));
        done += f.size || 1;
      }
      report(true);
      await tick();
    }
  } finally {
    if (wanted.length) { // imported again after a removal: wanted now, so sync mustn't delete them
      const tombs = readTombs();
      for (const id of wanted) delete tombs.rides?.[id];
      localStorage.setItem(TOMB_KEY, JSON.stringify(tombs));
    }
    if (res.added || res.replaced) importDone(); // one sync for the whole import
  }
  report(true);
  return res;
}

// ---- Panel ----

const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
function summaryText(r, units, stopped = false) {
  const bits = [];
  bits.push(r.added || r.replaced
    ? `${stopped ? 'Stopped. ' : ''}Added ${r.added + r.replaced} ride${r.added + r.replaced === 1 ? '' : 's'}${r.first ? ` from ${fmtDate(r.first)} to ${fmtDate(r.last)}` : ''}${r.km ? `, ${distanceText(r.km, units)}` : ''}.`
    : `${stopped ? 'Stopped. ' : ''}No new rides found.`);
  const skip = [
    r.already && `${r.already} already imported`,
    r.intentio && `${r.intentio} recorded in Intentio`,
    r.duplicate && `${r.duplicate} duplicate recording${r.duplicate === 1 ? '' : 's'} of the same ride`,
    r.noPower && `${r.noPower} without power`,
    r.other && `${r.other} other sports`,
    r.errors && `${r.errors} unreadable`,
  ].filter(Boolean);
  if (skip.length) bits.push(`Skipped: ${skip.join(', ')}.`);
  return bits.join(' ');
}

export function setupGarminImport({ onImported } = {}) {
  const panel = $('garmin-import');
  if (!panel) return;
  let controller = null;
  $('history-import').addEventListener('click', () => { panel.hidden = !panel.hidden; });
  $('gi-close').addEventListener('click', () => { panel.hidden = true; });
  $('gi-pick').addEventListener('click', () => $('gi-file').click());
  $('gi-stop').addEventListener('click', () => controller?.abort());
  $('gi-file').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    controller = new AbortController();
    const msg = $('gi-msg');
    msg.className = 'muted small-text';
    $('gi-pick').disabled = true; $('gi-stop').hidden = false; $('gi-progress').hidden = false;
    navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear a big history
    const units = loadProfile().units;
    let result = null, stopped = false;
    try {
      result = await importGarmin(files, {
        includeNoPower: $('gi-nopower').checked,
        keepStreams: $('gi-streams').checked,
        signal: controller.signal,
        onProgress: (p) => {
          $('gi-bar').style.width = `${Math.round(p.fraction * 100)}%`;
          msg.textContent = `Reading ${p.where} · ${p.files} activit${p.files === 1 ? 'y' : 'ies'} checked · ${p.added + p.replaced} ride${p.added + p.replaced === 1 ? '' : 's'} added`;
        },
      });
    } catch (err) {
      if (err?.name === 'AbortError') stopped = true;
      else { msg.className = 'error-text'; msg.textContent = `Import failed: ${err.message}`; }
    }
    if (result || stopped) {
      msg.textContent = result ? summaryText(result, units) : 'Stopped. Rides added so far are kept; import the same file again to carry on.';
      if (result?.added || result?.replaced || stopped) onImported?.(result);
    }
    $('gi-pick').disabled = false; $('gi-stop').hidden = true; $('gi-progress').hidden = true;
    controller = null;
    renderCount();
  });
  const remove = $('gi-remove');
  remove.addEventListener('click', async () => {
    if (!remove.dataset.armed) {
      remove.dataset.armed = '1'; remove.textContent = 'Tap again to remove all imported rides'; remove.classList.add('danger');
      setTimeout(() => { delete remove.dataset.armed; remove.textContent = 'Remove imported rides'; remove.classList.remove('danger'); renderCount(); }, 4000);
      return;
    }
    const n = await deleteImported();
    $('gi-msg').className = 'muted small-text';
    $('gi-msg').textContent = `Removed ${n} imported ride${n === 1 ? '' : 's'}.`;
    onImported?.(null);
    renderCount();
  });
  async function renderCount() {
    const n = (await listRides().catch(() => [])).filter((r) => r.source === 'garmin').length;
    remove.hidden = !n;
    $('gi-count').textContent = n ? `${n} Garmin ride${n === 1 ? '' : 's'} in your history` : '';
  }
  renderCount();
}
