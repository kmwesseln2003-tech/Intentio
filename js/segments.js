// Personal-best segments on courses: every climb (found automatically) and the
// full course. Times come straight from saved rides, so there's nothing extra
// to store or sync. Pure functions, unit tested.
import { detectClimbs, ghostTimeAt } from './race.js?v=1796909026';

/** The segments of a course: its climbs, then the full course. */
export function courseSegments(course, climbs = detectClimbs(course)) {
  return [
    ...climbs.map((c) => ({ id: `climb-${Math.round(c.start)}-${Math.round(c.end)}`, kind: 'climb', number: c.index + 1, name: `Climb ${c.index + 1}`, start: c.start, end: c.end, climb: c })),
    { id: 'course', kind: 'course', name: 'Full course', start: 0, end: course.distance },
  ];
}

/** Seconds into the ride when it reached distance d (m), or null. */
export function timeAt(samples, d) {
  if (!samples?.length) return null;
  if (d <= 0) return 0;
  const lastD = samples[samples.length - 1].distance ?? 0;
  if (lastD < d - 1) return null;
  return ghostTimeAt(samples, Math.min(d, lastD));
}

/** Seconds a ride took over a segment, or null if it didn't ride all of it. */
export function segmentTime(samples, seg) {
  const a = timeAt(samples, seg.start), b = timeAt(samples, seg.end);
  return a === null || b === null ? null : b - a;
}

export const sameCourse = (ride, course) => ride.course === course.id || (!ride.course && ride.name === course.name);

/**
 * Every finished effort on each segment, fastest first.
 * Returns { [segId]: [{ seconds, rideId, at, difficulty, samples }] }.
 */
export function segmentBoard(rides, course, segs = courseSegments(course), { exclude } = {}) {
  const board = Object.fromEntries(segs.map((s) => [s.id, []]));
  for (const r of rides) {
    if (r.id === exclude || !sameCourse(r, course) || !r.samples?.length || r.samples[0].distance === undefined) continue;
    for (const seg of segs) {
      const seconds = segmentTime(r.samples, seg);
      if (seconds && seconds > 0) board[seg.id].push({ seconds, rideId: r.id, at: r.startedAt, difficulty: r.difficulty, samples: r.samples });
    }
  }
  for (const list of Object.values(board)) list.sort((a, b) => a.seconds - b.seconds);
  return board;
}

/**
 * Live gap to the PB while on a segment: + means slower than your best.
 * mySamples: this ride so far ({ t, distance }); elapsed: seconds now.
 */
export function liveGap(best, seg, mySamples, distance, elapsed) {
  const myStart = timeAt(mySamples, seg.start);
  const pbStart = timeAt(best.samples, seg.start), pbNow = timeAt(best.samples, distance);
  if (myStart === null || pbStart === null || pbNow === null) return null;
  return (elapsed - myStart) - (pbNow - pbStart);
}

/**
 * How this ride did on a segment against the others.
 * Returns { seconds, rank, of, pb, previousBest, delta } (delta: + slower than the previous best).
 */
export function segmentResult(seconds, others) {
  const prev = others[0]?.seconds ?? null;
  const rank = others.filter((o) => o.seconds < seconds).length + 1;
  return { seconds, rank, of: others.length + 1, pb: prev === null || seconds < prev, previousBest: prev, delta: prev === null ? null : seconds - prev };
}
