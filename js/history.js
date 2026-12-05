// Ride history list and .fit export.
import { listRides, getRide, deleteRide, fitFilename } from './rides.js';
import { encodeFit } from './fit.js';
import { formatTime } from './workouts.js';

const $ = (id) => document.getElementById(id);

// On iPad/iPhone, the share sheet is the reliable way to get a file out
// (Save to Files, AirDrop, open in another app). On computers, a download.
export async function exportFit(ride) {
  const full = ride.samples ? ride : await getRide(ride.id);
  const bytes = encodeFit(full);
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

export async function renderHistory() {
  let rides = [];
  try { rides = await listRides(); } catch { /* storage unavailable */ }
  const list = $('ride-list');
  list.innerHTML = '';
  $('ride-empty').hidden = rides.length > 0;
  for (const ride of rides) {
    const s = ride.summary;
    const li = document.createElement('li');
    li.className = 'ride';
    li.innerHTML = `<div><div class="ride-name"></div><div class="ride-meta"></div></div>
      <div class="ride-actions"><button class="fit">Export .fit</button><button class="secondary del">Delete</button></div>`;
    li.querySelector('.ride-name').textContent = ride.name;
    const when = new Date(ride.startedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    li.querySelector('.ride-meta').textContent = [
      when, formatTime(s.duration), s.avgPower && `${s.avgPower} W avg`, s.normalizedPower && `NP ${s.normalizedPower}`,
      s.avgHeartRate && `${s.avgHeartRate} bpm`, s.tss && `TSS ${s.tss}`,
    ].filter(Boolean).join(' · ');
    li.querySelector('.fit').addEventListener('click', async (e) => {
      try { await exportFit(ride); } catch (err) { e.target.textContent = 'Export failed'; console.error(err); }
    });
    const del = li.querySelector('.del');
    del.addEventListener('click', async () => {
      if (del.dataset.armed) { await deleteRide(ride.id); renderHistory(); return; }
      del.dataset.armed = '1'; del.textContent = 'Tap again to delete'; del.classList.add('danger');
      setTimeout(() => { delete del.dataset.armed; del.textContent = 'Delete'; del.classList.remove('danger'); }, 4000);
    });
    list.appendChild(li);
  }
}
