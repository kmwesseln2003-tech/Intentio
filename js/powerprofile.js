// Four-number power profile: sprint (5 s), anaerobic (1 min), VO2 max (5 min)
// and threshold (FTP), scored in W/kg against Andrew Coggan's power profile
// table. Shows what kind of rider you are, your limiter, and workouts for it.
// Pure functions, unit tested.

export const DIMENSIONS = [
  { key: 'sprint', label: 'Sprint', sub: '5 s', d: 5 },
  { key: 'anaerobic', label: 'Anaerobic', sub: '1 min', d: 60 },
  { key: 'vo2', label: 'VO2 max', sub: '5 min', d: 300 },
  { key: 'threshold', label: 'Threshold', sub: 'FTP', d: 1200 },
];

// W/kg from the bottom (untrained) to the top (world class) of Coggan's table.
export const REFERENCE = {
  m: { sprint: [10.17, 24.04], anaerobic: [5.64, 11.5], vo2: [2.33, 7.6], threshold: [1.86, 6.4] },
  f: { sprint: [8.92, 19.42], anaerobic: [4.4, 9.29], vo2: [1.89, 6.61], threshold: [1.5, 5.69] },
};

export const LEVELS = ['Untrained', 'Fair', 'Moderate', 'Good', 'Very good', 'Excellent', 'Exceptional', 'World class'];

// What to ride for each one. Ids are built-in workouts.
export const WORKOUTS = {
  sprint: ['sprints-8x12', 'anaerobic-6x1'],
  anaerobic: ['anaerobic-6x1', 'nm-20x30-hard'],
  vo2: ['vo2-5x3', 'vo2-30-30', 'nm-10x3-from-1000s'],
  threshold: ['threshold-2x20', 'sweet-spot-3x10', 'nm-4x10-medium'],
};

const ADVICE = {
  sprint: 'Your sprint is your lowest score. Short all-out sprints with full recovery teach your legs to fire hard and fast.',
  anaerobic: 'Your 1-minute power is your lowest score. Hard 30 s to 1 min efforts lift the punch you need for short climbs and surges.',
  vo2: 'Your 5-minute power is your lowest score. VO2 max intervals of 3 to 5 minutes raise your aerobic ceiling, which also lifts threshold later.',
  threshold: 'Your threshold is your lowest score. Long steady efforts just under FTP (sweet spot and threshold blocks) build it.',
};

/**
 * bests: { 5, 60, 300, 1200: watts } (any may be missing).
 * Threshold uses 95% of the 20-minute best, or the FTP setting if there's none.
 * Returns { dims: [{ key, label, sub, watts, wkg, score, level, fromSetting }], type, strength, weakness, advice, workouts }.
 */
export function powerProfile(bests, { weight, ftp, ref = 'm' } = {}) {
  const table = REFERENCE[ref] ?? REFERENCE.m;
  const dims = DIMENSIONS.map((dim) => {
    let watts = bests[dim.d] ?? null, fromSetting = false;
    if (dim.key === 'threshold') {
      if (watts) watts = Math.round(watts * 0.95);
      else if (ftp) { watts = ftp; fromSetting = true; }
    }
    const out = { ...dim, watts, fromSetting, wkg: null, score: null, level: null };
    if (watts && weight) {
      out.wkg = watts / weight;
      const [lo, hi] = table[dim.key];
      out.score = Math.round(Math.max(0, Math.min(100, ((out.wkg - lo) / (hi - lo)) * 100)));
      out.level = LEVELS[Math.min(LEVELS.length - 1, Math.floor(out.score / (100 / LEVELS.length)))];
    }
    return out;
  });
  const scored = dims.filter((d) => d.score !== null);
  if (scored.length < 4) return { dims, type: null, strength: null, weakness: null, advice: null, workouts: [] };
  const strength = scored.reduce((a, b) => (b.score > a.score ? b : a));
  const weakness = scored.reduce((a, b) => (b.score < a.score ? b : a));
  return {
    dims, type: riderType(dims), strength: strength.key, weakness: weakness.key,
    advice: ADVICE[weakness.key], workouts: WORKOUTS[weakness.key],
  };
}

/** Rider type from the shape of the profile. */
export function riderType(dims) {
  const s = Object.fromEntries(dims.map((d) => [d.key, d.score]));
  const vals = Object.values(s);
  if (Math.max(...vals) - Math.min(...vals) < 12) return { name: 'All-rounder', text: 'An even profile with no big gaps. Good at a bit of everything.' };
  const top = dims.reduce((a, b) => (b.score > a.score ? b : a)).key;
  return {
    sprint: { name: 'Sprinter', text: 'Big short power. Strong in a fast finish, less so over long efforts.' },
    anaerobic: { name: 'Puncheur', text: 'Strong over 30 s to 2 minutes: short climbs, attacks and surges.' },
    vo2: { name: 'Climber', text: 'High W/kg over 3 to 10 minutes. Longer climbs and hard intervals suit you.' },
    threshold: { name: 'Time trialist', text: 'A diesel: you hold high power for a long time. Built for triathlon and time trials.' },
  }[top];
}

// How far back the profile looks for best efforts. 90 days is the default.
export const LOOKBACKS = [
  { key: '90d', label: '90 days', span: '90 days', days: 90 },
  { key: '6m', label: '6 months', span: '6 months', days: 182 },
  { key: '1y', label: '1 year', span: 'a year', days: 365 },
  { key: 'all', label: 'All time', days: null },
];
export const lookback = (key) => LOOKBACKS.find((l) => l.key === key) ?? LOOKBACKS[0];

/**
 * Picks the four profile efforts. windowBests and allBests are curveBests()
 * results ({ d: { watts, at, ... } }) for the lookback window and all time.
 * A gap in the window is filled from all time and flagged as older.
 * Returns { bests: { d: watts }, older: Set<d>, at: { d: ms } }.
 */
export function pickBests(windowBests, allBests) {
  const bests = {}, at = {}, older = new Set();
  for (const { d } of DIMENSIONS) {
    const b = windowBests[d] ?? allBests[d];
    if (!b) continue;
    bests[d] = b.watts; at[d] = b.at;
    if (!windowBests[d]) older.add(d);
  }
  return { bests, older, at };
}
