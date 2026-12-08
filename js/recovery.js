// Crash protection: the ride in progress is copied to this device every few
// seconds, so a refresh, a closed tab or a dead iPad doesn't lose it. On the
// next start the Ride tab offers to resume it or save it as it was.
//
// The key deliberately doesn't start with "intentio." so gist sync never
// copies it: it only means something on the device that was riding.
const KEY = 'intentioLiveRide';
const MAX_AGE_MS = 24 * 3600 * 1000;

export function saveCheckpoint(cp) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...cp, savedAt: Date.now() }));
    return true;
  } catch (err) {
    console.warn('Ride checkpoint failed', err); // storage full: the ride itself carries on
    return false;
  }
}

export function loadCheckpoint() {
  try {
    const cp = JSON.parse(localStorage.getItem(KEY));
    if (!cp || !Array.isArray(cp.samples)) return null;
    if (Date.now() - (cp.savedAt ?? 0) > MAX_AGE_MS) { clearCheckpoint(); return null; }
    return cp;
  } catch { return null; }
}

export function clearCheckpoint() {
  try { localStorage.removeItem(KEY); localStorage.removeItem(COURSE_KEY); } catch { /* nothing to clear */ }
}

// The course being ridden, kept once per ride so a course ride can resume
// even if it only lived in memory (repo library, sample course).
const COURSE_KEY = 'intentioLiveCourse';
export function saveCheckpointCourse(course) {
  try { localStorage.setItem(COURSE_KEY, JSON.stringify(course)); } catch (err) { console.warn('Course checkpoint failed', err); }
}
export function loadCheckpointCourse(id) {
  try { const c = JSON.parse(localStorage.getItem(COURSE_KEY)); return c?.id === id ? c : null; } catch { return null; }
}

// Ask every running player to write its checkpoint right now (tab hidden, page closing).
export const checkpointNow = () => window.dispatchEvent(new Event('intentio:checkpoint'));
