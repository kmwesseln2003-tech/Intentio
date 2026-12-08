// Training progress: weekly load, fitness/fatigue/form, power bests, FTP history.
// Maths is pure and tested; renderProgress() draws the Progress tab.

const DAY = 86400000;

/** TSS for a ride: stored summary value, else estimated from duration and IF. */
export function rideTss(ride) {
  const s = ride.summary ?? {};
  if (s.tss !== undefined) return s.tss;
  if (s.normalizedPower && ride.ftp) {
    const f = s.normalizedPower / ride.ftp;
    return Math.round(((s.duration ?? 0) * s.normalizedPower * f) / (ride.ftp * 3600) * 100);
  }
  return 0;
}

const dayStart = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/**
 * Daily fitness (CTL, 42-day), fatigue (ATL, 7-day) and form (TSB = CTL − ATL,
 * yesterday's values, as TrainingPeaks shows it) from `days` days before `now`.
 * Returns [{ day, tss, ctl, atl, tsb }].
 */
export function trainingLoad(rides, { now = Date.now(), days = 90 } = {}) {
  const byDay = new Map();
  for (const r of rides) {
    const d = dayStart(r.startedAt);
    byDay.set(d, (byDay.get(d) ?? 0) + rideTss(r));
  }
  const first = rides.length ? Math.min(...rides.map((r) => dayStart(r.startedAt))) : dayStart(now);
  const end = dayStart(now);
  const start = Math.min(first, end - (days - 1) * DAY);
  let ctl = 0, atl = 0;
  const out = [];
  // Step a day and a half then snap to midnight, so DST changes can't skip or repeat a day.
  for (let day = start; day <= end; day = dayStart(day + DAY * 1.5)) {
    const tss = byDay.get(day) ?? 0;
    const tsb = ctl - atl;
    ctl += (tss - ctl) / 42;
    atl += (tss - atl) / 7;
    if (day >= end - (days - 1) * DAY) out.push({ day, tss, ctl, atl, tsb });
  }
  return out;
}

/** Monday 00:00 of the week containing ms. */
export function weekStart(ms) {
  const d = new Date(dayStart(ms));
  const dow = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - dow);
  return d.getTime();
}

/** Weekly totals for the last `weeks` weeks: [{ week, tss, hours, rides }]. */
export function weeklyTotals(rides, { now = Date.now(), weeks = 12 } = {}) {
  const out = [];
  let w = weekStart(now);
  for (let i = 0; i < weeks; i++) {
    out.unshift({ week: w, tss: 0, hours: 0, rides: 0 });
    const d = new Date(w); d.setDate(d.getDate() - 7); w = d.getTime();
  }
  const idx = new Map(out.map((o, i) => [o.week, i]));
  for (const r of rides) {
    const i = idx.get(weekStart(r.startedAt));
    if (i === undefined) continue;
    out[i].tss += rideTss(r);
    out[i].hours += (r.summary?.duration ?? 0) / 3600;
    out[i].rides += 1;
  }
  return out;
}

export const BEST_DURATIONS = [5, 60, 300, 1200, 3600];

/** Best average power for each duration (seconds), from 1 s samples. */
export function powerBests(samples, durations = BEST_DURATIONS) {
  const p = samples.map((s) => s.power ?? 0);
  const prefix = [0];
  for (const v of p) prefix.push(prefix[prefix.length - 1] + v);
  const out = {};
  for (const d of durations) {
    if (p.length < d) continue;
    let best = 0;
    for (let i = d; i <= p.length; i++) best = Math.max(best, prefix[i] - prefix[i - d]);
    out[d] = Math.round(best / d);
  }
  return out;
}

/**
 * All-time and recent (last 6 weeks) bests across rides.
 * { [duration]: { all: {watts, rideId, at}, recent: {...} } }
 */
export function bestsAcross(rides, { now = Date.now(), recentDays = 42 } = {}) {
  const out = {};
  for (const r of rides) {
    const b = r.bests ?? (r.samples ? powerBests(r.samples) : {});
    for (const [d, watts] of Object.entries(b)) {
      const entry = (out[d] ??= { all: null, recent: null });
      const rec = { watts, rideId: r.id, at: r.startedAt, name: r.name };
      if (!entry.all || watts > entry.all.watts) entry.all = rec;
      if (now - r.startedAt <= recentDays * DAY && (!entry.recent || watts > entry.recent.watts)) entry.recent = rec;
    }
  }
  return out;
}

/** FTP estimate: 95% of the best 20-minute power in the last 6 weeks. */
export function estimateFtp(bests) {
  const b = bests[1200]?.recent?.watts;
  return b ? Math.round(b * 0.95) : null;
}

// ---- Drawing ----

function setup(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = '11px system-ui, sans-serif';
  return { ctx, w, h };
}

const fmtDate = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

export function drawWeekly(canvas, weeks) {
  const { ctx, w, h } = setup(canvas);
  const pad = { l: 34, r: 8, t: 10, b: 20 };
  const max = Math.max(100, ...weeks.map((x) => x.tss)) * 1.1;
  const bw = (w - pad.l - pad.r) / weeks.length;
  ctx.fillStyle = '#8b93a3'; ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  for (const v of [0, 0.5, 1]) {
    const y = pad.t + (h - pad.t - pad.b) * (1 - v);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(w - pad.r, y); ctx.stroke();
    ctx.fillText(String(Math.round(max * v)), 2, y + 4);
  }
  weeks.forEach((wk, i) => {
    const x = pad.l + i * bw;
    const bh = ((h - pad.t - pad.b) * wk.tss) / max;
    ctx.fillStyle = i === weeks.length - 1 ? '#60a5fa' : '#3b82f6';
    ctx.fillRect(x + bw * 0.15, h - pad.b - bh, bw * 0.7, bh);
    if (wk.tss) { ctx.fillStyle = '#d4dae3'; ctx.textAlign = 'center'; ctx.fillText(String(Math.round(wk.tss)), x + bw / 2, h - pad.b - bh - 3); }
    if (i % 2 === weeks.length % 2 || weeks.length < 8) { ctx.fillStyle = '#8b93a3'; ctx.textAlign = 'center'; ctx.fillText(fmtDate(wk.week), x + bw / 2, h - 5); }
    ctx.textAlign = 'left';
  });
}

export function drawLoad(canvas, load) {
  const { ctx, w, h } = setup(canvas);
  const pad = { l: 34, r: 8, t: 10, b: 20 };
  const vals = load.flatMap((d) => [d.ctl, d.atl, d.tsb]);
  const hi = Math.max(20, ...vals) * 1.1, lo = Math.min(-20, ...vals) * 1.1;
  const x = (i) => pad.l + (i / Math.max(1, load.length - 1)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + ((hi - v) / (hi - lo)) * (h - pad.t - pad.b);
  ctx.strokeStyle = 'rgba(255,255,255,0.12)'; ctx.fillStyle = '#8b93a3';
  for (const v of [lo, 0, hi]) { ctx.beginPath(); ctx.moveTo(pad.l, y(v)); ctx.lineTo(w - pad.r, y(v)); ctx.stroke(); ctx.fillText(String(Math.round(v)), 2, y(v) + 4); }
  // Form as bars, fitness and fatigue as lines.
  load.forEach((d, i) => {
    ctx.fillStyle = d.tsb >= 0 ? 'rgba(34,197,94,0.35)' : 'rgba(249,115,22,0.35)';
    const y0 = y(0), y1 = y(d.tsb);
    ctx.fillRect(x(i) - 1, Math.min(y0, y1), 2, Math.abs(y1 - y0));
  });
  for (const [key, color] of [['ctl', '#60a5fa'], ['atl', '#f472b6']]) {
    ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
    load.forEach((d, i) => (i ? ctx.lineTo(x(i), y(d[key])) : ctx.moveTo(x(i), y(d[key]))));
    ctx.stroke(); ctx.lineWidth = 1;
  }
  ctx.fillStyle = '#8b93a3'; ctx.textAlign = 'center';
  for (let i = 0; i < load.length; i += Math.ceil(load.length / 6)) ctx.fillText(fmtDate(load[i].day), x(i), h - 5);
  ctx.textAlign = 'left';
}

export function drawFtp(canvas, history, now = Date.now()) {
  const { ctx, w, h } = setup(canvas);
  if (!history.length) return;
  const pad = { l: 34, r: 8, t: 12, b: 20 };
  const t0 = Math.min(history[0].at, now - 30 * DAY), t1 = now;
  const vals = history.map((p) => p.ftp);
  const hi = Math.max(...vals) + 15, lo = Math.max(0, Math.min(...vals) - 15);
  const x = (t) => pad.l + ((t - t0) / (t1 - t0)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + ((hi - v) / (hi - lo)) * (h - pad.t - pad.b);
  ctx.fillStyle = '#8b93a3';
  for (const v of [lo, hi]) ctx.fillText(String(Math.round(v)), 2, y(v) + 4);
  ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2; ctx.beginPath();
  history.forEach((p, i) => {
    if (i) ctx.lineTo(x(p.at), y(history[i - 1].ftp)); // step line
    i ? ctx.lineTo(x(p.at), y(p.ftp)) : ctx.moveTo(x(p.at), y(p.ftp));
  });
  ctx.lineTo(x(t1), y(history[history.length - 1].ftp));
  ctx.stroke(); ctx.lineWidth = 1;
  ctx.fillStyle = '#facc15';
  for (const p of history) { ctx.beginPath(); ctx.arc(x(p.at), y(p.ftp), 3, 0, Math.PI * 2); ctx.fill(); ctx.fillText(String(p.ftp), x(p.at) + 4, y(p.ftp) - 5); }
  ctx.fillStyle = '#8b93a3'; ctx.textAlign = 'center';
  ctx.fillText(fmtDate(t0), pad.l + 20, h - 5); ctx.fillText('today', w - pad.r - 16, h - 5); ctx.textAlign = 'left';
}

const curveLabel = (d) => (d < 60 ? `${d}s` : d < 3600 ? `${d / 60}m` : `${d / 3600}h`);

/**
 * Power curve: best watts against duration on a log scale.
 * all / recent: { [d]: { watts } }; cp: { cp, wPrime } draws the model line.
 */
export function drawCurve(canvas, { all, recent, cp }) {
  const { ctx, w, h } = setup(canvas);
  const ds = Object.keys(all).map(Number).sort((a, b) => a - b);
  if (ds.length < 2) {
    ctx.fillStyle = '#8b93a3'; ctx.fillText('Your power curve appears after a few rides.', 8, h / 2);
    return;
  }
  const pad = { l: 38, r: 8, t: 10, b: 20 };
  const lx0 = Math.log(5), lx1 = Math.log(3600);
  const hi = Math.max(...ds.map((d) => all[d].watts)) * 1.08;
  const lo = Math.max(0, Math.min(...ds.map((d) => all[d].watts)) * 0.7);
  const x = (d) => pad.l + ((Math.log(d) - lx0) / (lx1 - lx0)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + ((hi - v) / (hi - lo)) * (h - pad.t - pad.b);
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.fillStyle = '#8b93a3';
  for (const v of [lo, (lo + hi) / 2, hi]) { ctx.beginPath(); ctx.moveTo(pad.l, y(v)); ctx.lineTo(w - pad.r, y(v)); ctx.stroke(); ctx.fillText(String(Math.round(v)), 2, y(v) + 4); }
  ctx.textAlign = 'center';
  for (const d of [5, 15, 60, 300, 1200, 3600]) ctx.fillText(curveLabel(d), x(d), h - 5);
  ctx.textAlign = 'left';
  const line = (pts, color, width, dash = []) => {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
    pts.forEach(([d, v], i) => (i ? ctx.lineTo(x(d), y(v)) : ctx.moveTo(x(d), y(v))));
    ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
  };
  if (cp) {
    const pts = [];
    for (let d = 120; d <= 3600; d *= 1.15) pts.push([d, Math.min(hi, cp.cp + cp.wPrime / d)]);
    line(pts, 'rgba(250,204,21,0.7)', 1.5, [4, 4]);
  }
  line(ds.map((d) => [d, all[d].watts]), '#64748b', 2);
  const rd = Object.keys(recent).map(Number).sort((a, b) => a - b);
  if (rd.length > 1) line(rd.map((d) => [d, recent[d].watts]), '#60a5fa', 2.5);
}
