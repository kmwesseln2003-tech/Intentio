// Bot races: a field of made-up rivals sized to your FTP, racing you over a
// course with two climbs and an uphill kick to the line. Rivals surge on climbs,
// attack now and then (and pay for it after), sprint at the end, draft each
// other and you, and ease off or chase a little so the race stays close.
// Pure logic (no DOM); the player ticks it once a second and the World draws it.
import { speedForPower } from './race.js?v=1796584902';
import { gradeAt } from './course.js?v=1796584902';

// Original rival characters. f = race power as a fraction of your FTP.
export const RIVALS = [
  { name: 'Vera Volt', color: '#ef4444', f: 0.97, kind: 'attacker', lane: 0.3 },
  { name: 'Gus Gradient', color: '#22c55e', f: 0.94, kind: 'climber', lane: 2.8 },
  { name: 'Max Cadence', color: '#eab308', f: 0.92, kind: 'sprinter', lane: 1.0 },
  { name: 'Theo Tempo', color: '#a855f7', f: 0.93, kind: 'diesel', lane: 2.2 },
  { name: 'Pia Puncheur', color: '#ec4899', f: 0.93, kind: 'puncheur', lane: 0.6 },
];

const CDA = 0.3, DRAFT = 0.68; // sitting 1–8 m behind someone cuts drag about a third

// Seeded random, so a race is repeatable in tests.
function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

/** The race road: rolling, a long drag around 35%, a steeper climb around 65%, an uphill kick in the last 600 m. */
export function raceCourse(distance) {
  const step = 10, ele = [];
  const bump = (d, at, len, gain) => {
    const x = (d - at) / len;
    return x <= 0 ? 0 : x >= 1 ? gain : gain * (0.5 - 0.5 * Math.cos(Math.PI * x));
  };
  for (let d = 0; d <= distance + step; d += step) {
    const k = d / 1000;
    let e = 200 + 6 * Math.sin(k / 1.3) + 3 * Math.sin(k / 0.45 + 1);
    e += bump(d, distance * 0.33, Math.min(2200, distance * 0.12), Math.min(70, distance * 0.0035));
    e -= bump(d, distance * 0.47, Math.min(1800, distance * 0.1), Math.min(70, distance * 0.0035));
    e += bump(d, distance * 0.63, Math.min(1400, distance * 0.08), Math.min(80, distance * 0.0055));
    e -= bump(d, distance * 0.75, Math.min(1500, distance * 0.08), Math.min(80, distance * 0.0055));
    e += bump(d, distance - 600, 560, 26);
    ele.push(Math.round(e * 10) / 10);
  }
  return { id: `intentio-race-${distance}`, name: 'Race road', step, ele, distance };
}

/**
 * createRace({ ftp, weight, distance, seed }) -> race
 * race.step(dt, me) with me = { d, power }: moves the rivals, returns your speed (m/s) with drafting.
 * race.riders: [{ name, color, lane, d, v, finished }] ; race.standings(meD) ; race.done
 */
export function createRace({ ftp = 200, weight = 75, distance = 16000, seed = Date.now(), course = raceCourse(distance) } = {}) {
  const rand = rng(seed);
  const mass = weight + 9;
  const riders = RIVALS.map((r, i) => ({
    ...r, i, d: -2 - i * 1.5 - rand() * 2, v: 0, power: 0,
    attack: 0, recover: 0, finished: null, base: ftp * r.f * (0.98 + rand() * 0.04),
  }));
  const race = { course, distance, riders, time: 0, started: false, me: { d: 0, v: 0, finished: null, drafting: false }, done: false };

  // Who you'd be sitting behind: anyone 1–8 m ahead of `d`.
  const drafting = (d, others) => others.some((o) => o.d - d > 1 && o.d - d < 8);

  race.step = (dt, { d: myD, power: myPower = 0 }) => {
    const me = race.me;
    // The gun goes when you start pedalling.
    if (!race.started) { if (!(myPower > 0)) return 0; race.started = true; }
    race.time += dt;
    me.d = myD;
    const everyone = [...riders, me];
    for (const r of riders) {
      if (r.finished !== null) { r.v = 0; continue; }
      const grade = gradeAt(course, Math.max(0, r.d));
      const left = distance - r.d;
      let p = r.base * (1 + 0.03 * Math.sin(race.time / 9 + r.i * 2));
      // Characters: climbers and puncheurs push uphill, diesels hold steady, sprinters save it.
      if (grade > 2) p *= r.kind === 'climber' ? 1.12 : r.kind === 'puncheur' ? 1.08 : r.kind === 'sprinter' ? 0.95 : 1.02;
      // Attacks: a hard surge, then a recovery while they pay for it.
      if (r.attack > 0) { r.attack -= dt; p *= r.kind === 'attacker' ? 1.3 : 1.22; if (r.attack <= 0) r.recover = 20 + rand() * 20; }
      else if (r.recover > 0) { r.recover -= dt; p *= 0.88; }
      else if (left > 1200 && race.time > 60 && rand() < dt / (r.kind === 'attacker' ? 120 : r.kind === 'diesel' ? 600 : 300)) r.attack = 12 + rand() * 25;
      // The finish: everyone digs in, sprinters most.
      if (left < 600) p *= r.kind === 'sprinter' ? 1.35 : r.kind === 'puncheur' ? 1.25 : 1.15;
      // Keep it a race: ease off when well clear of you, chase when dropped (gently).
      const gap = r.d - myD;
      if (left > 800) {
        if (gap > 40) p *= 1 - Math.min(0.12, (gap - 40) / 1500);
        if (gap < -60) p *= 1 + Math.min(0.1, (-gap - 60) / 1500);
      }
      r.power = p;
      const want = speedForPower(p, grade, { mass, cda: drafting(r.d, everyone.filter((o) => o !== r)) ? CDA * DRAFT : CDA });
      r.v += (want - r.v) * Math.min(1, dt * 0.5);
      r.d += r.v * dt;
      if (r.d >= distance) { r.finished = race.time - (r.d - distance) / Math.max(r.v, 0.1); r.d = distance; }
    }
    // Your speed from your watts on this grade, with a draft if you're tucked in.
    const grade = gradeAt(course, Math.max(0, Math.min(distance, myD)));
    me.drafting = drafting(myD, riders);
    const want = speedForPower(myPower, grade, { mass, cda: me.drafting ? CDA * DRAFT : CDA });
    me.v += (want - me.v) * Math.min(1, dt * 0.5);
    if (!(myPower > 0)) me.v *= 0.9;
    return me.v;
  };

  /** Mark your finish (time s). The rivals still out there get a projected time. */
  race.finish = (time) => {
    race.me.finished = time;
    for (const r of riders) if (r.finished === null) r.finished = time + (distance - r.d) / Math.max(r.v, 3);
    race.done = true;
  };

  /** Everyone in order: [{ name, color, me, d, finished, gap }] where gap is seconds behind the leader on the road. */
  race.standings = () => {
    const me = race.me;
    const list = [...riders.map((r) => ({ name: r.name, color: r.color, me: false, d: r.d, v: r.v, finished: r.finished })),
      { name: 'You', color: null, me: true, d: me.d, v: me.v, finished: me.finished }];
    list.sort((a, b) => (a.finished ?? Infinity) - (b.finished ?? Infinity) || b.d - a.d);
    const lead = list[0];
    for (const x of list) {
      x.gap = x.finished !== null && lead.finished !== null ? x.finished - lead.finished
        : (lead.d - x.d) / Math.max(x.v, 4);
    }
    return list;
  };
  return race;
}
