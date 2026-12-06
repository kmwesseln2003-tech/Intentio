// Progress tab: renders training load, weekly TSS, power bests and FTP history.
import { listRidesFull } from './rides.js?v=1796529843';
import { loadProfile, saveProfile, ftpHistory } from './profile.js?v=1796529843';
import { trainingLoad, weeklyTotals, bestsAcross, estimateFtp, powerBests, drawLoad, drawWeekly, drawFtp, BEST_DURATIONS } from './progress.js?v=1796529843';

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
      const { samples, ...rest } = r;
      return { ...rest, bests: bestsCache.get(r.id) };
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
  const hist = ftpHistory();
  drawFtp($('pg-ftp'), hist.length ? hist : [{ at: Date.now(), ftp: p.ftp }]);
}
