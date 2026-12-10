// Ride review maths: how well targets were held, and efforts on each climb.

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : undefined);

/** Share of seconds with a target where power was within ±tol of it. */
export function targetCompliance(samples, { tol = 0.05, from = 0, to = samples.length - 1 } = {}) {
  let n = 0, inside = 0, under = 0, over = 0;
  for (let i = from; i <= to; i++) {
    const s = samples[i];
    if (!s?.target || s.target <= 0) continue;
    n++;
    const p = s.power ?? 0;
    if (p < s.target * (1 - tol)) under++;
    else if (p > s.target * (1 + tol)) over++;
    else inside++;
  }
  if (!n) return null;
  const pct = (x) => Math.round((x / n) * 100);
  return { seconds: n, inside: pct(inside), under: pct(under), over: pct(over) };
}

/** Per-climb efforts on a course ride. samples carry distance (m). */
export function climbEfforts(samples, climbs) {
  return climbs.map((c) => {
    const part = samples.filter((s) => s.distance >= c.start && s.distance <= c.end);
    if (part.length < 5) return { climb: c, ridden: false };
    const vals = (k) => part.map((s) => s[k]).filter((v) => v > 0);
    const avgPower = mean(part.map((s) => s.power ?? 0));
    const hr = vals('heartRate');
    const firstIdx = samples.indexOf(part[0]);
    return {
      climb: c, ridden: part[part.length - 1].distance >= c.end - 30,
      startIndex: firstIdx, endIndex: firstIdx + part.length - 1,
      seconds: part.length,
      avgPower: Math.round(avgPower),
      avgTarget: mean(vals('target')) && Math.round(mean(vals('target'))),
      avgHeartRate: hr.length ? Math.round(mean(hr)) : undefined,
      maxHeartRate: hr.length ? Math.max(...hr) : undefined,
      vam: Math.round((c.gain / part.length) * 3600), // metres climbed per hour
    };
  });
}

/** Index of the sample nearest a given distance (samples sorted by distance). */
export function indexAtDistance(samples, d) {
  let lo = 0, hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((samples[mid].distance ?? 0) < d) lo = mid + 1; else hi = mid;
  }
  return lo;
}
