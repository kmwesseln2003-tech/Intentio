// Outdoor reference speeds from your own CdA numbers: what the watts you're
// making on the trainer would do on a flat, windless road in each riding
// position (say tri bars and hoods). Per rider, synced like other settings.
//
// Same physics as the rest of the app (race.js speedForPower): rolling
// resistance + air drag, 3% drivetrain loss, steady state.
import { store } from './users.js?v=1796907567';
import { speedForPower } from './race.js?v=1796907567';

const KEY = 'intentio.aero';

export const AERO_DEFAULTS = {
  tri: null,      // CdA m², tri / TT position (blank = not set)
  road: null,     // CdA m², road position on the hoods
  crr: 0.004,     // good road tyres on smooth asphalt
  bikeKg: 9,      // bike + bottles + shoes
  tempC: 20,      // air temperature
  elevM: 0,       // altitude of the road
  rideCda: 'default', // which CdA the indoor speed / distance uses: default | tri | road
};
const LIMITS = { tri: [0.12, 0.6], road: [0.15, 0.7], crr: [0.0015, 0.015], bikeKg: [3, 30], tempC: [-20, 50], elevM: [-400, 5000] };

export function loadAero() {
  let a = {};
  try { a = JSON.parse(store.get(KEY)) ?? {}; } catch { /* ignore */ }
  return { ...AERO_DEFAULTS, ...a };
}

// Out-of-range values are ignored; '' or null clears a CdA (back to default for the rest).
export function saveAero(values) {
  const a = loadAero();
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) {
    if (!(k in values)) continue;
    const raw = values[k];
    if (raw === '' || raw === null || raw === undefined) { a[k] = AERO_DEFAULTS[k]; continue; }
    const v = Number(raw);
    if (Number.isFinite(v) && v >= lo && v <= hi) a[k] = v;
  }
  if (['default', 'tri', 'road'].includes(values.rideCda)) a.rideCda = values.rideCda;
  store.set(KEY, JSON.stringify(a));
  return a;
}

// Air density (kg/m³) from temperature and altitude: standard atmosphere
// pressure at that height, dry air.
export function airDensity(tempC = 20, elevM = 0) {
  const pressure = 101325 * (1 - 2.25577e-5 * elevM) ** 5.25588;
  return pressure / (287.05 * (tempC + 273.15));
}

// The positions you've entered, in order: [{ key, name, cda }].
export function positions(aero = loadAero()) {
  return [['tri', 'Tri'], ['road', 'Road']]
    .filter(([k]) => aero[k])
    .map(([key, name]) => ({ key, name, cda: aero[key] }));
}

// Flat-road steady speed (km/h) at `watts` for a CdA. riderKg = rider only.
export function flatSpeed(watts, cda, aero = loadAero(), riderKg = 75) {
  if (!(watts > 0)) return 0;
  return speedForPower(watts, 0, { mass: riderKg + aero.bikeKg, cda, crr: aero.crr, rho: airDensity(aero.tempC, aero.elevM) }) * 3.6;
}

// Time (s) to ride `km` at `watts`, flat road.
export function splitTime(km, watts, cda, aero, riderKg) {
  const kmh = flatSpeed(watts, cda, aero, riderKg);
  return kmh > 0 ? (km / kmh) * 3600 : null;
}

// Settings for the indoor virtual speed (speed.js): the CdA you picked to ride in, plus your road conditions.
export function virtualRoad(aero = loadAero()) {
  const cda = aero.rideCda !== 'default' ? aero[aero.rideCda] : null;
  return { cda: cda ?? undefined, crr: aero.crr, rho: airDensity(aero.tempC, aero.elevM) };
}
