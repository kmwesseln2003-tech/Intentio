// Ride history list and .fit export.
import { listRides, getRide, deleteRide, fitFilename, getCourse } from './rides.js?v=1796908651';
import { positionAt } from './course.js?v=1796908651';
import { encodeFit } from './fit.js?v=1796908651';
import { formatTime } from './workouts.js?v=1796908651';
import { renderZoneBar } from './player.js?v=1796908651';
import { distanceText, loadProfile } from './profile.js?v=1796908651';
import { efTrend } from './zones.js?v=1796908651';

const $ = (id) => document.getElementById(id);

// On iPad/iPhone, the share sheet is the reliable way to get a file out
// (Save to Files, AirDrop, open in another app). On computers, a download.
export async function exportFit(ride) {
  const full = ride.samples ? ride : await getRide(ride.id);
  // Course rides with GPS get a map in Garmin Connect / Strava.
  const course = full.course ? await getCourse(full.course).catch(() => null) : null;
  const bytes = encodeFit(full, {
    profile: loadProfile(),
    positionAt: course?.lat?.length ? (d) => positionAt(course, d) : null,
  });
  const name = fitFilename(full);
  const file = new File([bytes], name, { type: 'application/octet-stream' });
  const touch = navigator.maxTouchPoints > 1;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

let handlers = {};
export async function renderHistory(opts) {
  if (opts) handlers = opts;
  let rides = [];
  try { rides = await listRides(); } catch { /* storage unavailable */ }
  const units = loadProfile().units;
  const list = $('ride-list');
  list.innerHTML = '';
  $('ride-empty').hidden = rides.length > 0;
  const trend = efTrend(rides.map((r) => ({ at: r.startedAt, ...r.summary.hrEfficiency })).filter((r) => r.ef));
  const filter = $('history-filter')?.value ?? 'all';
  const shown = rides.filter((r) => filter === 'all' || (filter === 'garmin') === (r.source === 'garmin'));
  const limit = Math.max(PAGE, shownCount);
  $('hr-progress').textContent = trend
    ? `Aerobic efficiency (watts per heartbeat): ${trend.before.toFixed(2)} → ${trend.after.toFixed(2)} (${trend.pct > 0 ? '+' : ''}${trend.pct}%) over your last ${trend.count} rides of 30+ min. Rising means fitter.`
    : 'Ride 30+ minutes with heart rate a few times to see your aerobic efficiency trend.';
  for (const ride of shown.slice(0, limit)) {
    const s = ride.summary;
    const li = document.createElement('li');
    li.className = 'ride';
    li.innerHTML = `<div class="ride-info"><div class="ride-name"></div><div class="ride-meta"></div><div class="zone-bar"></div></div>
      <button class="secondary ride-more" aria-label="More actions" aria-expanded="false">⋯</button>
      <div class="ride-actions"><button class="secondary fit">Export .fit</button><button class="secondary del">Delete</button></div>`;
    li.querySelector('.ride-name').textContent = ride.name;
    if (ride.source === 'garmin') {
      const tag = document.createElement('span');
      tag.className = `ride-tag${ride.indoor ? '' : ' out'}`;
      tag.textContent = ride.indoor ? 'Garmin · indoor' : 'Garmin · outdoor';
      li.querySelector('.ride-name').append(tag);
      li.querySelector('.fit').remove(); // it's in Garmin Connect already
    }
    const when = new Date(ride.startedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    li.querySelector('.ride-meta').textContent = [
      when, formatTime(s.duration), s.distanceKm ? distanceText(s.distanceKm, units) : null, s.avgPower && `${s.avgPower} W avg`, s.normalizedPower && `NP ${s.normalizedPower}`,
      s.avgHeartRate && `${s.avgHeartRate} bpm`, s.tss && `TSS ${s.tss}`,
      s.hrEfficiency && `EF ${s.hrEfficiency.ef.toFixed(2)}`, s.hrEfficiency && `drift ${s.hrEfficiency.decoupling}%`,
    ].filter(Boolean).join(' · ');
    renderZoneBar(li.querySelector('.zone-bar'), s.timeInZones);
    li.querySelector('.ride-info').addEventListener('click', async () => {
      const full = await getRide(ride.id);
      if (full) handlers.onOpen?.(full);
    });
    li.querySelector('.fit')?.addEventListener('click', async (e) => {
      try { await exportFit(ride); } catch (err) { e.target.textContent = 'Export failed'; console.error(err); }
    });
    // Export and Delete sit behind ⋯ so the list reads as rides, not 60 buttons.
    li.querySelector('.ride-more').addEventListener('click', (e) => {
      const open = li.classList.toggle('menu-open');
      e.currentTarget.setAttribute('aria-expanded', String(open));
    });
    const del = li.querySelector('.del');
    del.addEventListener('click', async () => {
      if (del.dataset.armed) { await deleteRide(ride.id); renderHistory(); return; }
      del.dataset.armed = '1'; del.textContent = 'Tap again to delete'; del.classList.add('danger');
      setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; del.classList.remove('danger'); }, 4000);
    });
    list.appendChild(li);
  }
  if (shown.length > limit) {
    const li = document.createElement('li');
    const more = document.createElement('button');
    more.className = 'secondary';
    more.textContent = `Show more (${shown.length - limit} older)`;
    more.addEventListener('click', () => { shownCount = limit + PAGE; renderHistory(); });
    li.append(more);
    list.appendChild(li);
  }
}
const PAGE = 10;
let shownCount = PAGE;
$('history-filter')?.addEventListener('change', () => { shownCount = PAGE; renderHistory(); });
