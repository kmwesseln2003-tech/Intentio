// Rider settings kept in this browser: FTP, threshold HR, max HR.
import { DEFAULT_PROFILE } from './zones.js?v=1796907735';
import { store } from './users.js?v=1796907735';
import { loadAero } from './aero.js?v=1796907735';

const KEY = 'intentio.profile';
const LIMITS = { ftp: [50, 600], lthr: [100, 220], maxHr: [120, 230], weight: [30, 200] };
const FTP_HISTORY = 'intentio.ftpHistory';
export const LB_PER_KG = 2.20462;

export function loadProfile() {
  let p = {};
  try { p = JSON.parse(store.get(KEY)) ?? {}; } catch { /* ignore */ }
  if (p.ftp === undefined) {
    const old = Number(store.get('intentio.ftp'));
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
  if (typeof values.audio === 'boolean') p.audio = values.audio;
  const before = loadProfile().ftp;
  store.set(KEY, JSON.stringify(p));
  if (p.ftp !== before || !store.get(FTP_HISTORY)) recordFtp(p.ftp);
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

// FTP changes over time: [{ at: ms, ftp }]. The first entry is whatever FTP was set when history began.
export function ftpHistory() {
  try { return JSON.parse(store.get(FTP_HISTORY)) ?? []; } catch { return []; }
}
function recordFtp(ftp) {
  const h = ftpHistory();
  if (h.length && h[h.length - 1].ftp === ftp) return;
  h.push({ at: Date.now(), ftp });
  store.set(FTP_HISTORY, JSON.stringify(h));
}

// Rider + bike mass (kg) for speed estimates.
export const systemMass = (p) => (p.weight ?? 75) + loadAero().bikeKg; // bike weight is set with your CdA numbers
export function weightText(kg, units) {
  return units === 'mi' ? `${Math.round(kg * LB_PER_KG)} lb` : `${Math.round(kg)} kg`;
}
