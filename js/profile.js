// Rider settings kept in this browser: FTP, threshold HR, max HR.
import { DEFAULT_PROFILE } from './zones.js?v=1796508309';

const KEY = 'intentio.profile';
const LIMITS = { ftp: [50, 600], lthr: [100, 220], maxHr: [120, 230] };

export function loadProfile() {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(KEY)) ?? {}; } catch { /* ignore */ }
  if (p.ftp === undefined) {
    const old = Number(localStorage.getItem('intentio.ftp'));
    if (old) p.ftp = old;
  }
  return { ...DEFAULT_PROFILE, ...p };
}

// Returns the cleaned profile; out-of-range values are dropped (null = not set).
export function saveProfile(values) {
  const p = { ...loadProfile() };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    if (!(k in values)) continue;
    const v = values[k] === '' || values[k] === null ? null : Math.round(Number(values[k]));
    p[k] = v === null ? (k === 'ftp' ? p.ftp : null) : v >= lo && v <= hi ? v : p[k];
  }
  if (values.units === 'km' || values.units === 'mi') p.units = values.units;
  localStorage.setItem(KEY, JSON.stringify(p));
  return p;
}

// Distance/speed display helpers. Internally everything is km and km/h.
export const KM_PER_MI = 1.609344;
export function speedText(kmh, units) {
  return (units === 'mi' ? kmh / KM_PER_MI : kmh).toFixed(1);
}
export function distanceText(km, units) {
  return `${(units === 'mi' ? km / KM_PER_MI : km).toFixed(1)} ${units === 'mi' ? 'mi' : 'km'}`;
}
export function elevText(m, units) {
  return units === 'mi' ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`;
}
export const speedUnit = (units) => (units === 'mi' ? 'mph' : 'km/h');
