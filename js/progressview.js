// Progress tab: renders training load, weekly TSS, power bests and FTP history.
import { hrDrift } from './drift.js?v=1796908651';
import { listRidesFull } from './rides.js?v=1796908651';
import { loadProfile, saveProfile, ftpHistory } from './profile.js?v=1796908651';
import { trainingLoad, weeklyTotals, bestsAcross, estimateFtp, powerBests, drawLoad, drawWeekly, drawFtp, BEST_DURATIONS, drawCurve } from './progress.js?v=1796908651';
import { CURVE, curveBests, estimateFtpFrom, ftpSuggestion, METHOD_LABEL } from './ftpdetect.js?v=1796908651';
import { powerProfile, LOOKBACKS, lookback, pickBests } from './powerprofile.js?v=1796908651';
import { LIBRARY } from './library.js?v=1796908651';
import { NORWEGIAN } from './library-norwegian.js?v=1796908651';
import { TRI } from './library-tri.js?v=1796908651';
import { store } from './users.js?v=1796908651';

const $ = (id) => document.getElementById(id);
const bestsCache = new Map(); // ride id -> bests (rides don't change once saved)
const DAY = 86400000;
const DISMISSED_KEY = 'intentio.ftpDismissed';
const REF_KEY = 'intentio.powerProfileRef';
const LOOKBACK_KEY = 'intentio.powerProfileLookback';
const WORKOUT_NAMES = new Map([...LIBRARY, ...TRI, ...NORWEGIAN].map((d) => [d.id, d.name]));

/** Power curve bests for a ride (cached by ride id). */
function rideBests(r) {
  if (!bestsCache.has(r.id)) bestsCache.set(r.id, { ...powerBests(r.samples ?? [], CURVE), ...(r.bests ?? {}) });
  return bestsCache.get(r.id);
}

export function dismissedFtp() { try { return JSON.parse(store.get(DISMISSED_KEY)); } catch { return null; } }
export function dismissFtp(ftp) { store.set(DISMISSED_KEY, JSON.stringify({ ftp, at: Date.now() })); }

/** FTP estimate from recent rides and, if it's a real increase, a suggestion to apply it. */
export async function checkFtp(rides = null) {
  const list = rides ?? (await listRidesFull().catch(() => [])).map((r) => ({ id: r.id, name: r.name, startedAt: r.startedAt, bests: rideBests(r) }));
  const estimate = estimateFtpFrom(list);
  const p = loadProfile();
  const hist = ftpHistory();
  const suggestion = ftpSuggestion(estimate, { ftp: p.ftp, lastChangeAt: hist.length > 1 ? hist[hist.length - 1].at : 0, dismissed: dismissedFtp() });
  return { estimate, suggestion };
}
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
      rideBests(r);
      if (!driftCache.has(r.id)) driftCache.set(r.id, (r.samples?.length ?? 0) >= 50 * 60 ? hrDrift(r.samples) : r.drift ?? null);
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
  const { estimate, suggestion } = await checkFtp(rides);
  renderFtpEstimate(estimate, suggestion, p, () => renderProgress({ reload: false, onFtpChange }), onFtpChange);
  renderCurve(rides, estimate);
  renderProfile(rides, p);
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

// ---- FTP detection ----

function renderFtpEstimate(est, sug, p, rerender, onFtpChange) {
  const box = $('pg-ftp-est');
  box.innerHTML = '';
  box.className = 'small-text';
  if (!est) {
    box.textContent = 'Ride hard for 3 to 20 minutes, or 20 minutes or more at your limit (or do the Ramp test), and Intentio estimates your FTP from it automatically.';
    box.className = 'muted small-text';
    return;
  }
  if (sug) {
    const card = document.createElement('div');
    card.className = 'ftp-detect';
    card.innerHTML = `<div><div class="stat-k">New FTP detected</div><div class="rd-ftp-v">${sug.ftp} W <span class="ftp-up">+${sug.gain}</span></div>`
      + `<div class="muted small-text">${esc(METHOD_LABEL[sug.method])}: ${esc(sug.detail)}, ${esc(sug.source.name ?? 'a ride')} on ${fmtDay(sug.source.at)}.</div></div>`;
    const btns = document.createElement('span'); btns.className = 'row-gap';
    const yes = document.createElement('button'); yes.textContent = `Use ${sug.ftp} W`;
    yes.addEventListener('click', () => { saveProfile({ ftp: sug.ftp }); onFtpChange?.(); rerender(); });
    const no = document.createElement('button'); no.className = 'secondary'; no.textContent = 'Not now';
    no.addEventListener('click', () => { dismissFtp(sug.ftp); rerender(); });
    btns.append(yes, no); card.append(btns);
    box.append(card);
  }
  const list = document.createElement('div');
  list.className = 'ftp-methods';
  list.innerHTML = `<div class="muted small-text">${sug ? 'How it was worked out' : `Your rides in the last 6 weeks suggest an FTP of about <b>${est.ftp} W</b>.`}</div>`
    + est.estimates.filter((e) => e.ftp >= est.ftp * 0.9).map((e) => `<div class="ftp-method${e === est.estimates.find((x) => x.ftp === est.ftp) ? ' top' : ''}"><span>${esc(METHOD_LABEL[e.method])}</span><b>${e.ftp} W</b><span class="muted small-text">${esc(e.detail)}${e.wPrime ? ` · W′ ${(e.wPrime / 1000).toFixed(1)} kJ` : ''}</span></div>`).join('');
  box.append(list);
  if (!sug && Math.abs(est.ftp - p.ftp) >= 3) {
    const b = document.createElement('button');
    b.className = 'link'; b.textContent = `Set FTP to ${est.ftp} W`;
    if (est.ftp < p.ftp) {
      const note = document.createElement('div'); note.className = 'muted small-text';
      note.textContent = 'This is below your FTP setting. Workouts in ERG hold you under your limit, so a lower estimate usually just means no all-out efforts lately. Lower it only if rides feel too hard.';
      box.append(note);
    }
    b.addEventListener('click', () => { saveProfile({ ftp: est.ftp }); onFtpChange?.(); rerender(); });
    box.append(b);
  }
}

function renderCurve(rides, est) {
  const all = curveBests(rides);
  const recent = curveBests(rides, { since: Date.now() - 42 * DAY });
  const cp = est?.estimates.find((e) => e.method === 'cp');
  drawCurve($('pg-curve'), { all, recent, cp: cp ? { cp: cp.cp, wPrime: cp.wPrime } : null });
}

// ---- Power profile ----

function renderProfile(rides, p) {
  const ref = store.get(REF_KEY) === 'f' ? 'f' : 'm';
  $('pp-ref').value = ref;
  $('pp-ref').onchange = () => { store.set(REF_KEY, $('pp-ref').value); renderProfile(rides, loadProfile()); };
  const lb = lookback(store.get(LOOKBACK_KEY));
  const sel = $('pp-lookback');
  if (!sel.options.length) sel.innerHTML = LOOKBACKS.map((l) => `<option value="${l.key}">${l.label}</option>`).join('');
  sel.value = lb.key;
  sel.onchange = () => { store.set(LOOKBACK_KEY, sel.value); renderProfile(rides, loadProfile()); };
  $('pp-window').textContent = lb.days ? `the last ${lb.span.replace(/^a /, '')}` : 'all your rides';
  const ballTime = curveBests(rides);
  const { bests, older, at } = pickBests(lb.days ? curveBests(rides, { since: Date.now() - lb.days * DAY }) : ballTime, ballTime);
  const fmtWhen = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(Date.now() - ms > 300 * DAY ? { year: 'numeric' } : {}) });
  const prof = powerProfile(bests, { weight: p.weight, ftp: p.ftp, ref });
  const box = $('pp-bars');
  box.innerHTML = prof.dims.map((d) => {
    const pct = d.score ?? 0;
    const watts = d.watts ? `${d.watts} W` : '–';
    const wkg = d.wkg ? `${d.wkg.toFixed(2)} W/kg` : '';
    const flag = d.fromSetting ? ' · from your FTP setting' : older.has(d.d) ? ` · ${fmtWhen(at[d.d])}, older than ${lb.span}` : at[d.d] ? ` · ${fmtWhen(at[d.d])}` : '';
    return `<div class="pp-row${prof.weakness === d.key ? ' weak' : ''}${prof.strength === d.key ? ' strong' : ''}">`
      + `<div class="pp-name"><b>${d.label}</b><span class="muted small-text">${d.sub}</span></div>`
      + `<div class="pp-bar"><span style="width:${pct}%"></span>${d.score !== null ? `<i>${d.score}</i>` : ''}</div>`
      + `<div class="pp-val"><b>${watts}</b><span class="muted small-text">${wkg}${d.level ? ` · ${d.level}` : ''}${flag}</span></div></div>`;
  }).join('');
  const sum = $('pp-summary');
  sum.innerHTML = '';
  if (!p.weight) { sum.innerHTML = '<div class="muted small-text">Add your weight on your rider page to score these in W/kg and see your rider type.</div>'; return; }
  if (!prof.type) { sum.innerHTML = '<div class="muted small-text">Needs a best 5 s, 1 min and 5 min effort (a hard course, race or the sprint and anaerobic workouts fill these in).</div>'; return; }
  const tri = prof.weakness === 'sprint' || prof.weakness === 'anaerobic'
    ? ' For 70.3 and Ironman racing, threshold and endurance matter far more, so a low score here is normal and fine to leave.' : '';
  sum.innerHTML = `<div class="pp-type"><b>${esc(prof.type.name)}</b> <span class="muted small-text">${esc(prof.type.text)}</span></div>`
    + `<div class="small-text">${esc(prof.advice)}${tri}</div>`;
  const row = document.createElement('div'); row.className = 'row-gap pp-workouts';
  for (const id of prof.workouts) {
    if (!WORKOUT_NAMES.has(id)) continue;
    const b = document.createElement('button'); b.className = 'secondary small-btn'; b.textContent = WORKOUT_NAMES.get(id);
    b.addEventListener('click', () => window.dispatchEvent(new CustomEvent('intentio:pick-workout', { detail: id })));
    row.append(b);
  }
  sum.append(row);
}

const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const fmtDay = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
