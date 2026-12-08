// Spin-down calibration reminder. Trainers read power most accurately once the
// flywheel and belt are warm, so after about 10 minutes of riding Intentio
// offers a spin-down when one is due. Calibration belongs to the trainer, not a
// rider, so these keys are shared (plain localStorage, not per-rider `store`).

const DAY = 86400000;
const LAST_KEY = 'intentio.calibration';
const EVERY_KEY = 'intentio.calibrateEvery';
export const WARM_SECONDS = 600;
export const COOL_SECONDS = 600; // stop riding this long and the trainer counts as cold again

export const EVERY_OPTIONS = [
  { days: 0, label: 'Never remind me' },
  { days: 1, label: 'Every ride' },
  { days: 7, label: 'Once a week' },
  { days: 14, label: 'Every 2 weeks' },
  { days: 30, label: 'Once a month' },
];

export function lastCalibration() {
  try { return JSON.parse(localStorage.getItem(LAST_KEY)); } catch { return null; }
}
export function recordCalibration(at = Date.now()) { localStorage.setItem(LAST_KEY, JSON.stringify({ at })); }
export function remindEvery() {
  const v = Number(localStorage.getItem(EVERY_KEY));
  return localStorage.getItem(EVERY_KEY) === null ? 7 : v;
}
export function setRemindEvery(days) { localStorage.setItem(EVERY_KEY, String(days)); }

/** Is a calibration due? "Every ride" means not calibrated in the last 12 hours. */
export function calibrationDue({ lastAt = null, everyDays = 7, now = Date.now() } = {}) {
  if (!everyDays) return false;
  if (!lastAt) return true;
  const window = everyDays === 1 ? DAY / 2 : everyDays * DAY - DAY / 4;
  return now - lastAt >= window;
}

/** Counts warm-up riding; a long stop cools the trainer back down. */
export class WarmTracker {
  constructor() { this.riding = 0; this.idle = 0; }
  tick(dt, { power = 0, speed = 0 } = {}) {
    if (power > 30 || speed > 8) { this.riding += dt; this.idle = 0; } else {
      this.idle += dt;
      if (this.idle >= COOL_SECONDS) this.riding = 0;
    }
  }
  get warm() { return this.riding >= WARM_SECONDS; }
}

export function agoText(at, now = Date.now()) {
  if (!at) return 'never';
  const days = Math.floor((now - at) / DAY);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}
