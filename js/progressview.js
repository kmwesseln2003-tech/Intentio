// Progress tab: renders training load, weekly TSS, power bests and FTP history.
import { hrDrift } from './drift.js?v=1796572866';
import { listRidesFull } from './rides.js?v=1796572866';
import { loadProfile, saveProfile, ftpHistory } from './profile.js?v=1796572866';
import { trainingLoad, weeklyTotals, bestsAcross, estimateFtp, powerBests, drawLoad, drawWeekly, drawFtp, BEST_DURATIONS } from './progress.js?v=1796572866';

const $ = (id) => document.getElementById(id);
const bestsCache = new Map(); // ride id -> bests (rides don't change once saved)
const LABELS = { 5: '5 s', 60: '1 min', 300: '5 min', 1200: '20 min', 3600: '60 min' };

function formLabel(tsb) {
  if (tsb > 15) return 'very fresh';
  if (tsb > 5) return 'fresh';
  if (tsb > -10) return 'neutral';
  if (tsb > -30) return 'building';
  return 'very tired';
}

let lastRides = null;
export async function renderProgress({ reload = true, onFtpChange } = {}) {
  if (reload || !lastRides) {
    const all = await listRidesFull().catch(() => []);
    lastRides = all.map((r) => {
      if (!bestsCache.has(r.id)) bestsCache.set(r.id, r.bests ?? powerBests(r.samples ?? []));
      if (!driftCache.has(r.id)) driftCache.set(r.id, (r.samples?.length ?? 0) >= 50 * 60 ? hrDrift(r.samples) : null);
      const { samples, ...rest } = r;
      return { ...rest, bests: bestsCache.get(r.id), drift: driftCache.get(r.id) };
    });
  }
  const rides = lastRides;
  const p = loadProfile();

  const load = trainingLoad(rides, { days: 90 });
  const today = load[load.length - 1];
  $('pg-ctl').textContent = Math.round(today.ctl);
  $('pg-atl').textContent = Math.round(today.atl);
  const tsb = Math.round(today.ctl - today.atl);
  $('pg-tsb').textContent = tsb > 0 ? `+${tsb}` : String(tsb);
  $('pg-tsb').style.color = tsb >= 0 ? '#22c55e' : tsb < -30 ? '#ef4444' : '#f97316';
  $('pg-form').textContent = rides.length ? `· ${formLabel(tsb)}` : '';
  const weeks = weeklyTotals(rides, { weeks: 12 });
  const week = weeks[weeks.length - 1];
  $('pg-week').textContent = Math.round(week.tss);
  $('pg-hours').textContent = week.hours.toFixed(1);
  drawLoad($('pg-load'), load);
  drawWeekly($('pg-weekly'), weeks);

  const bests = bestsAcross(rides);
  const body = $('pg-bests');
  body.innerHTML = '';
  for (const d of BEST_DURATIONS) {
    const tr = document.createElement('tr');
    const cell = (rec) => {
      const td = document.createElement('td');
      td.className = 'w';
      if (!rec) { td.textContent = '–'; td.classList.add('muted'); return td; }
      td.textContent = `${rec.watts} W`;
      const sub = document.createElement('span');
      sub.className = 'sub';
      sub.textContent = `${(rec.watts / p.ftp * 100).toFixed(0)}% · ${new Date(rec.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
      td.append(sub);
      return td;
    };
    const th = document.createElement('th'); th.textContent = LABELS[d];
    tr.append(th, cell(bests[d]?.all), cell(bests[d]?.recent));
    body.append(tr);
  }

  $('pg-ftp-now').textContent = `Current ${p.ftp} W`;
  const est = estimateFtp(bests);
  const box = $('pg-ftp-est');
  box.innerHTML = '';
  if (est) {
    box.textContent = `Your best 20 minutes in the last 6 weeks suggests an FTP of about ${est} W. `;
    if (Math.abs(est - p.ftp) >= 3) {
      const b = document.createElement('button');
      b.className = 'link'; b.textContent = `Set FTP to ${est} W`;
      b.addEventListener('click', () => { saveProfile({ ftp: est }); onFtpChange?.(); renderProgress({ reload: false, onFtpChange }); });
      box.append(b);
    }
  } else {
    box.textContent = 'Ride 20 minutes or more hard (or do the Ramp test) to get an FTP estimate.';
    box.className = 'muted small-text';
  }
  renderDrift(rides, p);
  const hist = ftpHistory();
  drawFtp($('pg-ftp'), hist.length ? hist : [{ at: Date.now(), ftp: p.ftp }]);
}

const driftCache = new Map();

function renderDrift(rides, p) {
  const list = rides.filter((r) => r.drift).sort((a, b) => b.startedAt - a.startedAt).slice(0, 10);
  const note = $('pg-drift-note');
  const table = $('pg-drift');
  if (!list.length) {
    note.textContent = 'No long steady rides yet. Ride 50+ minutes at an even endurance pace with your heart rate strap (the HR drift test workout is made for this) and your drift shows up here. Less drift at the same watts means better aerobic fitness.';
    table.innerHTML = '';
    return;
  }
  note.textContent = 'How much your heart rate rose against your power from the first half to the second. Under 5% is solid aerobic endurance at that power; watch it drop over the weeks, or hold while the watts go up.';
  const dot = { good: '#22c55e', fair: '#f59e0b', high: '#ef4444' };
  table.innerHTML = `<thead><tr><th>Date</th><th>Ride</th><th>Steady</th><th>Power</th><th>Drift</th></tr></thead><tbody>${
    list.map((r) => `<tr><td>${new Date(r.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</td>`
      + `<td>${String(r.name).replace(/</g, '&lt;')}</td><td>${r.drift.minutes} min</td><td>${r.drift.avgPower} W <span class="muted">(${Math.round((r.drift.avgPower / p.ftp) * 100)}%)</span></td>`
      + `<td><span style="color:${dot[r.drift.verdict.level]}">●</span> ${r.drift.decoupling > 0 ? '+' : ''}${r.drift.decoupling}%</td></tr>`).join('')}</tbody>`;
}
