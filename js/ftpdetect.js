// Automatic FTP detection from ordinary rides (no test needed).
// Looks at your best efforts in the last 6 weeks and estimates FTP three ways:
//   · best 60 minutes (that is FTP, by definition)
//   · 95% of best 20 minutes (the classic field test rule)
//   · a critical power model fitted to your best 3 to 20 minute efforts
// The highest credible estimate wins. Only increases are offered automatically:
// structured ERG rides hold you below your limit, so they can't show a drop.
// Pure functions, unit tested.

const DAY = 86400000;

/** Durations (s) for the power curve; a superset of the Progress bests table. */
export const CURVE = [5, 15, 30, 60, 120, 180, 300, 480, 720, 1200, 1800, 2400, 3600];

/**
 * Best power per duration across rides since `since`, with the ride it came from.
 * rides: [{ id, startedAt, name, bests: { [d]: watts } }]
 */
export function curveBests(rides, { since = 0, durations = CURVE } = {}) {
  const out = {};
  for (const r of rides) {
    if (r.startedAt < since || !r.bests) continue;
    for (const d of durations) {
      const w = r.bests[d];
      if (!(w > 0)) continue;
      if (!out[d] || w > out[d].watts) out[d] = { watts: w, rideId: r.id, at: r.startedAt, name: r.name };
    }
  }
  return out;
}

/**
 * Two-parameter critical power fit: work = CP·t + W′ (least squares).
 * points: [{ t: seconds, watts }]. Returns { cp, wPrime, r2 } or null.
 */
export function fitCriticalPower(points) {
  if (points.length < 3) return null;
  const xs = points.map((p) => p.t), ys = points.map((p) => p.watts * p.t);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  if (!sxx || !syy) return null;
  const cp = sxy / sxx;
  const wPrime = my - cp * mx;
  const r2 = (sxy * sxy) / (sxx * syy);
  return { cp, wPrime, r2 };
}

const CP_DURATIONS = [180, 300, 480, 720, 1200];

/**
 * Estimate FTP from recent rides.
 * Returns { ftp, method, detail, source: { rideId, at, name }, estimates: [...] } or null.
 */
export function estimateFtpFrom(rides, { now = Date.now(), days = 42 } = {}) {
  const best = curveBests(rides, { since: now - days * DAY });
  const estimates = [];
  if (best[3600]) estimates.push({ method: 'hour', ftp: Math.round(best[3600].watts), detail: `best hour ${best[3600].watts} W`, source: best[3600] });
  if (best[1200]) estimates.push({ method: '20min', ftp: Math.round(best[1200].watts * 0.95), detail: `best 20 minutes ${best[1200].watts} W × 95%`, source: best[1200] });
  const pts = CP_DURATIONS.filter((d) => best[d]).map((d) => ({ t: d, watts: best[d].watts }));
  // A credible fit needs short and long efforts, a tight line and a sane W′ (anaerobic reserve).
  if (pts.length >= 3 && pts[0].t <= 300 && pts[pts.length - 1].t >= 720) {
    const fit = fitCriticalPower(pts);
    if (fit && fit.r2 >= 0.98 && fit.wPrime >= 4000 && fit.wPrime <= 40000 && fit.cp > 50) {
      // Newest effort in the fit is the one that moved it.
      const newest = CP_DURATIONS.filter((d) => best[d]).map((d) => best[d]).reduce((a, b) => (b.at > a.at ? b : a));
      estimates.push({
        method: 'cp', ftp: Math.round(fit.cp * 0.96), cp: Math.round(fit.cp), wPrime: Math.round(fit.wPrime),
        detail: `critical power ${Math.round(fit.cp)} W from your best 3 to 20 minute efforts, × 96%`, source: newest,
      });
    }
  }
  if (!estimates.length) return null;
  const top = estimates.reduce((a, b) => (b.ftp > a.ftp ? b : a));
  return { ftp: top.ftp, method: top.method, detail: top.detail, source: top.source, estimates };
}

/**
 * Should the app offer an FTP increase? Only when the estimate beats the
 * current FTP by a real margin (≥ 3 W and ≥ 1.5%), the effort behind it came
 * after the last FTP change, and the rider hasn't already turned this one down.
 * dismissed: { ftp } the last suggestion the rider declined.
 */
export function ftpSuggestion(estimate, { ftp, lastChangeAt = 0, dismissed = null } = {}) {
  if (!estimate || !ftp) return null;
  const gain = estimate.ftp - ftp;
  if (gain < Math.max(3, ftp * 0.015)) return null;
  if (estimate.source.at < lastChangeAt) return null;
  if (dismissed && estimate.ftp <= dismissed.ftp + 2) return null;
  return { ...estimate, from: ftp, gain };
}

export const METHOD_LABEL = { hour: 'Best hour', '20min': '20-minute rule', cp: 'Critical power model' };
