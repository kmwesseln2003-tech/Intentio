// Screens for aero.js: the "Outdoor speed" panel on the rider tab, the live
// reference speeds under the interval card, and the card in the ride summary.
import { loadAero, saveAero, positions, flatSpeed, splitTime, airDensity } from './aero.js?v=1796907567';
import { loadProfile, speedText, speedUnit, KM_PER_MI, LB_PER_KG } from './profile.js?v=1796907567';
import { formatTime } from './workouts.js?v=1796907567';

const $ = (id) => document.getElementById(id);
const FT_PER_M = 3.28084;
const IRONMAN_KM = 180.2, HALF_KM = 90.1;
const riderKg = (p) => p.weight ?? 75;
const hm = (sec) => { if (!sec) return '–'; const m = Math.round(sec / 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };

// ---- Rider tab panel ----
export function setupAeroSettings() {
  const fields = ['aero-tri', 'aero-road', 'aero-bike', 'aero-crr', 'aero-temp', 'aero-elev', 'aero-ride'];

  function fill() {
    const a = loadAero(), p = loadProfile(), mi = p.units === 'mi';
    $('aero-tri').value = a.tri ?? '';
    $('aero-road').value = a.road ?? '';
    $('aero-bike').value = mi ? +(a.bikeKg * LB_PER_KG).toFixed(1) : +a.bikeKg.toFixed(1);
    $('aero-bike-unit').textContent = mi ? 'lb' : 'kg';
    $('aero-crr').value = a.crr;
    $('aero-temp').value = Math.round(mi ? a.tempC * 9 / 5 + 32 : a.tempC);
    $('aero-temp-unit').textContent = mi ? '°F' : '°C';
    $('aero-elev').value = Math.round(mi ? a.elevM * FT_PER_M : a.elevM);
    $('aero-elev-unit').textContent = mi ? 'ft' : 'm';
    $('aero-ride').value = a.rideCda;
    $('aero-ride').querySelector('[value="tri"]').disabled = !a.tri;
    $('aero-ride').querySelector('[value="road"]').disabled = !a.road;
    $('aero-rho').textContent = `Air density ${airDensity(a.tempC, a.elevM).toFixed(3)} kg/m³`;
    renderTable();
  }

  // Save only the field you changed, so unit round-trips (lb, °F, ft) don't nudge the others.
  function save(id) {
    const mi = loadProfile().units === 'mi';
    const v = $(id).value === '' ? '' : Number($(id).value);
    const conv = (f) => (v === '' ? '' : f(v));
    const change = {
      'aero-tri': () => ({ tri: v }),
      'aero-road': () => ({ road: v }),
      'aero-bike': () => ({ bikeKg: conv((x) => (mi ? x / LB_PER_KG : x)) }),
      'aero-crr': () => ({ crr: v }),
      'aero-temp': () => ({ tempC: conv((x) => (mi ? (x - 32) * 5 / 9 : x)) }),
      'aero-elev': () => ({ elevM: conv((x) => (mi ? x / FT_PER_M : x)) }),
      'aero-ride': () => ({ rideCda: $(id).value }),
    }[id]();
    saveAero(change);
    // A CdA you cleared can't be the one you ride with.
    const a = loadAero();
    if (a.rideCda !== 'default' && !a[a.rideCda]) saveAero({ rideCda: 'default' });
    fill();
    window.dispatchEvent(new Event('intentio:aero'));
  }

  // What your numbers mean: flat-road speed at a few powers, and Ironman / 70.3 bike splits.
  function renderTable() {
    const a = loadAero(), p = loadProfile(), pos = positions(a), unit = speedUnit(p.units);
    const box = $('aero-table');
    if (!pos.length) { box.innerHTML = '<div class="muted small-text">Enter a CdA to see what your watts are worth on the road.</div>'; return; }
    const watts = [...new Set([150, 200, 250, 300, Math.round(p.ftp * 0.7), Math.round(p.ftp * 0.8)])].sort((x, y) => x - y);
    const label = (w) => (w === Math.round(p.ftp * 0.7) ? `${w} W <i>70% FTP</i>` : w === Math.round(p.ftp * 0.8) ? `${w} W <i>80% FTP</i>` : `${w} W`);
    const head = `<tr><th></th>${pos.map((x) => `<th>${x.name} <i>${x.cda.toFixed(3)}</i></th>`).join('')}</tr>`;
    const rows = watts.map((w) => `<tr><td>${label(w)}</td>${pos.map((x) => `<td>${speedText(flatSpeed(w, x.cda, a, riderKg(p)), p.units)} ${unit}</td>`).join('')}</tr>`);
    const im = Math.round(p.ftp * 0.7), half = Math.round(p.ftp * 0.8);
    rows.push(`<tr class="aero-split"><td>Ironman bike <i>${p.units === 'mi' ? '112 mi' : '180 km'} at ${im} W</i></td>${pos.map((x) => `<td>${hm(splitTime(IRONMAN_KM, im, x.cda, a, riderKg(p)))}</td>`).join('')}</tr>`);
    rows.push(`<tr class="aero-split"><td>70.3 bike <i>${p.units === 'mi' ? '56 mi' : '90 km'} at ${half} W</i></td>${pos.map((x) => `<td>${hm(splitTime(HALF_KM, half, x.cda, a, riderKg(p)))}</td>`).join('')}</tr>`);
    box.innerHTML = `<table class="aero-tbl"><thead>${head}</thead><tbody>${rows.join('')}</tbody></table>`;
  }

  for (const id of fields) $(id).addEventListener('change', () => save(id));
  window.addEventListener('intentio:profile', fill); // units, weight
  fill();
  return { reload: fill };
}

// ---- Live, during a workout ----
// samples: the ride's [{ power }] so far. target: the step's watts (or null).
export function renderLiveSpeeds(el, samples, target) {
  const a = loadAero(), pos = positions(a);
  el.hidden = !pos.length;
  if (!pos.length) return;
  const p = loadProfile(), kg = riderKg(p);
  const last = samples.slice(-3).map((s) => s.power).filter((w) => w !== undefined);
  const now = last.length ? last.reduce((x, y) => x + y, 0) / last.length : 0;
  let sum = 0, n = 0;
  for (const s of samples) if (s.power !== undefined) { sum += s.power; n++; }
  const avg = n ? sum / n : 0;
  const sp = (w, cda) => (w > 0 ? speedText(flatSpeed(w, cda, a, kg), p.units) : '–');
  el.innerHTML = `<span class="aero-k">Outdoor, flat <i>${speedUnit(p.units)}</i></span>${pos.map((x) => `<span class="aero-pos"><b>${x.name}</b>`
    + `<span class="aero-now">${sp(now, x.cda)}</span>`
    + `<span class="aero-sub">avg ${sp(avg, x.cda)}${target ? ` · target ${sp(target, x.cda)}` : ''}</span></span>`).join('')}`;
}

// ---- Ride summary card ----
export function renderRideSpeeds(el, ride, profile = loadProfile()) {
  const a = loadAero(), pos = positions(a), s = ride.summary ?? {};
  el.hidden = !(pos.length && s.avgPower);
  if (el.hidden) return;
  const kg = riderKg(profile), unit = speedUnit(profile.units);
  const row = (label, w) => `<tr><td>${label} <i>${w} W</i></td>${pos.map((x) => `<td>${speedText(flatSpeed(w, x.cda, a, kg), profile.units)}</td>`).join('')}</tr>`;
  const rows = [row('Avg power', s.avgPower)];
  if (s.normalizedPower && s.normalizedPower !== s.avgPower) rows.push(row('Norm. power', s.normalizedPower));
  const im = `<tr class="aero-split"><td>Ironman bike <i>${profile.units === 'mi' ? '112 mi' : '180 km'}</i></td>${pos.map((x) => `<td>${hm(splitTime(IRONMAN_KM, s.avgPower, x.cda, a, kg))}</td>`).join('')}</tr>`;
  const half = `<tr class="aero-split"><td>70.3 bike <i>${profile.units === 'mi' ? '56 mi' : '90 km'}</i></td>${pos.map((x) => `<td>${hm(splitTime(HALF_KM, s.avgPower, x.cda, a, kg))}</td>`).join('')}</tr>`;
  const dist = s.duration ? pos.map((x) => `${x.name.toLowerCase()} ${(flatSpeed(s.avgPower, x.cda, a, kg) * s.duration / 3600 / (profile.units === 'mi' ? KM_PER_MI : 1)).toFixed(1)}`).join(', ') : '';
  el.innerHTML = `<div class="stat-k">Outdoor speed at this ride's power</div>`
    + `<table class="aero-tbl"><thead><tr><th>${unit}, flat road</th>${pos.map((x) => `<th>${x.name} <i>${x.cda.toFixed(3)}</i></th>`).join('')}</tr></thead><tbody>${rows.join('')}${im}${half}</tbody></table>`
    + (dist ? `<div class="muted small-text">Outside, ${formatTime(s.duration)} at ${s.avgPower} W covers about ${dist} ${profile.units === 'mi' ? 'mi' : 'km'}. Splits assume you hold ${s.avgPower} W the whole way.</div>` : '');
}
