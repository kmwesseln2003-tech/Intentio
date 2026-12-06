// Post-ride summary screen: stats, power/HR graph, time in zones, lap table.
import { drawLive } from './chart.js?v=1796529843';
import { formatTime } from './workouts.js?v=1796529843';
import { timeInPowerZones, lapStats, POWER_ZONES } from './rides.js?v=1796529843';
import { HR_ZONES, timeInZones, hrZoneRanges } from './zones.js?v=1796529843';
import { distanceText, elevText } from './profile.js?v=1796529843';

const $ = (id) => document.getElementById(id);

function zoneBar(el, seconds, names, prefix) {
  el.innerHTML = '';
  const total = seconds.reduce((a, b) => a + b, 0);
  if (!total) { el.innerHTML = '<span class="muted small-text">No data</span>'; return; }
  seconds.forEach((sec, i) => {
    if (!sec) return;
    const seg = document.createElement('span');
    seg.className = `z ${prefix}${i + 1}`;
    seg.style.flex = String(sec);
    seg.title = `${prefix.toUpperCase()}${i + 1} ${names[i]}: ${formatTime(sec)}`;
    if (sec / total > 0.07) seg.textContent = `${i + 1} · ${Math.round((sec / total) * 100)}%`;
    el.appendChild(seg);
  });
}

function zoneTable(el, seconds, names) {
  el.innerHTML = names.map((n, i) => seconds[i]
    ? `<span><b>Z${i + 1}</b> ${n} ${formatTime(seconds[i])}</span>` : '').join('');
}

let current = null;

// ride: a saved ride (with samples). opts: { note, profile, onExport }
export function showRideDetail(ride, { note = '', profile = {}, onExport, onSetFtp } = {}) {
  current = { ride, profile };
  const s = ride.summary;
  const ftp = ride.ftp || profile.ftp || 200;
  document.body.classList.add('detail');
  $('ride-detail').hidden = false;
  $('rd-name').textContent = ride.name;
  $('rd-date').textContent = new Date(ride.startedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  $('rd-note').textContent = note;
  const t = ride.ftpTest;
  const box = $('rd-ftp');
  box.hidden = !t;
  if (t) {
    box.innerHTML = '';
    const text = document.createElement('div');
    const diff = t.ftp - t.previous;
    text.innerHTML = `<div class="stat-k">Ramp test result</div><div class="rd-ftp-v">FTP ${t.ftp} W</div>`;
    const sub = document.createElement('div'); sub.className = 'muted small-text';
    sub.textContent = `Best minute ${t.best1} W × 75%. ${diff === 0 ? 'Same as before.' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff)} W from ${t.previous} W.`}`;
    text.append(sub);
    box.append(text);
    if (onSetFtp && (profile.ftp ?? t.previous) !== t.ftp) {
      const b = document.createElement('button');
      b.textContent = `Use ${t.ftp} W`;
      b.addEventListener('click', () => { onSetFtp(t.ftp); b.disabled = true; b.textContent = `FTP set to ${t.ftp} W, zones updated`; });
      box.append(b);
    }
  }
  const tiles = [
    ['Time', formatTime(s.duration)],
    ['Distance', s.distanceKm ? distanceText(s.distanceKm, profile.units) : undefined],
    ['Climbed', ride.ascent ? elevText(ride.ascent, profile.units) : undefined],
    ['Avg power', s.avgPower && `${s.avgPower} W`],
    ['Norm. power', s.normalizedPower && `${s.normalizedPower} W`],
    ['Max power', s.maxPower && `${s.maxPower} W`],
    ['Avg HR', s.avgHeartRate && `${s.avgHeartRate} bpm`],
    ['Max HR', s.maxHeartRate && `${s.maxHeartRate} bpm`],
    ['Avg cadence', s.avgCadence && `${s.avgCadence} rpm`],
    ['Energy', `${s.kilojoules} kJ`],
    ['TSS', s.tss],
    ['Intensity', s.normalizedPower && (s.normalizedPower / ftp).toFixed(2)],
    ['Efficiency', s.hrEfficiency && s.hrEfficiency.ef.toFixed(2)],
    ['HR drift', s.hrEfficiency && `${s.hrEfficiency.decoupling}%`],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');
  $('rd-stats').innerHTML = tiles.map(([k, v]) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`).join('');

  const pz = timeInPowerZones(ride.samples, ftp);
  zoneBar($('rd-power-zones'), pz, POWER_ZONES.map((z) => z.name), 'p');
  zoneTable($('rd-power-zones-list'), pz, POWER_ZONES.map((z) => z.name));
  const hz = hrZoneRanges(profile) ? timeInZones(ride.samples, profile) : s.timeInZones;
  $('rd-hr-block').hidden = !hz;
  if (hz) {
    zoneBar($('rd-hr-zones'), hz, HR_ZONES.map((z) => z.name), 'z');
    zoneTable($('rd-hr-zones-list'), hz, HR_ZONES.map((z) => z.name));
  }

  const laps = lapStats(ride.samples, ride.laps ?? [{ startIndex: 0, endIndex: ride.samples.length - 1 }]);
  $('rd-laps').innerHTML = `<thead><tr><th>#</th><th>Interval</th><th>Time</th><th>Target</th><th>Power</th><th>HR</th><th>Cadence</th></tr></thead><tbody>${
    laps.map((l) => `<tr><td>${l.index}</td><td>${(ride.lapLabels?.[l.index - 1] ?? `Lap ${l.index}`).replace(/</g, '&lt;')}</td><td>${formatTime(l.duration)}</td>`
      + `<td>${l.avgTarget ? `${l.avgTarget} W` : '–'}</td><td>${l.avgPower ?? '–'}${l.avgPower ? ' W' : ''}</td>`
      + `<td>${l.avgHeartRate ?? '–'}</td><td>${l.avgCadence ?? '–'}</td></tr>`).join('')}</tbody>`;

  $('rd-export').hidden = !onExport;
  $('rd-export').onclick = () => onExport?.(ride);
  drawChart();
  window.scrollTo({ top: 0 });
}

function drawChart() {
  if (!current || $('ride-detail').hidden) return;
  const { ride, profile } = current;
  const samples = ride.samples.map((x) => ({ at: x.at, power: x.power, heartRate: x.heartRate, target: x.target }));
  if (samples.length < 2) return;
  const first = samples[0].at, last = samples[samples.length - 1].at;
  drawLive($('rd-chart'), samples, { ftp: ride.ftp || profile.ftp, maxHr: profile.maxHr, windowSec: Math.max(60, (last - first) / 1000), now: last });
}
window.addEventListener('resize', drawChart);

export function hideRideDetail() {
  $('ride-detail').hidden = true;
  document.body.classList.remove('detail');
  current = null;
}
