// Pure encoders/decoders for trainer control commands. No browser APIs,
// so these can be unit tested in Node.

// FTMS Fitness Machine Control Point (0x2AD9) op codes.
export const FTMS_OP = {
  REQUEST_CONTROL: 0x00,
  RESET: 0x01,
  SET_TARGET_POWER: 0x05,
  START_RESUME: 0x07,
  STOP_PAUSE: 0x08,
  SET_SIMULATION: 0x11,
  SPIN_DOWN: 0x13,
  RESPONSE: 0x80,
};

export const FTMS_RESULT = {
  0x01: 'success',
  0x02: 'not supported',
  0x03: 'invalid parameter',
  0x04: 'operation failed',
  0x05: 'control not permitted',
};

export function ftmsRequestControl() {
  return Uint8Array.of(FTMS_OP.REQUEST_CONTROL);
}

export function ftmsStart() {
  return Uint8Array.of(FTMS_OP.START_RESUME);
}

export function ftmsSetTargetPower(watts) {
  const buf = new DataView(new ArrayBuffer(3));
  buf.setUint8(0, FTMS_OP.SET_TARGET_POWER);
  buf.setInt16(1, Math.round(watts), true);
  return new Uint8Array(buf.buffer);
}

// Set Indoor Bike Simulation Parameters: grade plus the road's rolling and wind
// resistance. With no grade it's a flat road, used for "ERG off" so the bike
// feels like free riding.
// Fields: wind speed (sint16, 0.001 m/s), grade (sint16, 0.01 %),
// rolling resistance Crr (uint8, 0.0001), wind resistance Cw (uint8, 0.01 kg/m).
// Cw = CdA × air density (FE-C definition; 0.51 is the usual default). Values
// are clamped to what the fields can hold, so a bad setting can't wrap around.
export function ftmsFlatRoad({ grade = 0, crr = 0.004, cw = 0.51 } = {}) {
  const buf = new DataView(new ArrayBuffer(7));
  const fit = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));
  buf.setUint8(0, FTMS_OP.SET_SIMULATION);
  buf.setInt16(1, 0, true);
  buf.setInt16(3, fit((Number(grade) || 0) * 100, -4000, 4000), true);
  buf.setUint8(5, fit((Number.isFinite(crr) ? crr : 0.004) * 10000, 0, 255));
  buf.setUint8(6, fit((Number.isFinite(cw) ? cw : 0.51) * 100, 0, 255));
  return new Uint8Array(buf.buffer);
}

// Spin down calibration: start (0x01) or ignore (0x02).
export function ftmsSpinDown(start = true) {
  return Uint8Array.of(FTMS_OP.SPIN_DOWN, start ? 0x01 : 0x02);
}

// Successful spin-down response carries the speed range to reach (km/h).
export function parseSpinDownResponse(view) {
  const r = parseFtmsResponse(view);
  if (!r || r.opCode !== FTMS_OP.SPIN_DOWN) return null;
  if (!r.ok || view.byteLength < 7) return r;
  return { ...r, lowKmh: view.getUint16(3, true) / 100, highKmh: view.getUint16(5, true) / 100 };
}

// Fitness Machine Status (0x2ADA). We only care about spin-down progress.
const SPIN_STATUS = { 0x01: 'requested', 0x02: 'success', 0x03: 'error', 0x04: 'stop-pedaling' };
export function parseMachineStatus(view) {
  const op = view.getUint8(0);
  if (op === 0x14 && view.byteLength >= 2) return { spinDown: SPIN_STATUS[view.getUint8(1)] ?? 'unknown' };
  return { op };
}

// Fitness Machine Feature (0x2ACC): uint32 machine features, uint32 target setting features.
export function parseFeatures(view) {
  const target = view.byteLength >= 8 ? view.getUint32(4, true) : 0;
  return {
    power: !!(target & (1 << 3)),
    simulation: !!(target & (1 << 13)),
    spinDown: !!(target & (1 << 15)),
  };
}

// Response indication: [0x80, requestOpCode, resultCode, ...]
export function parseFtmsResponse(view) {
  if (view.byteLength < 3 || view.getUint8(0) !== FTMS_OP.RESPONSE) return null;
  const opCode = view.getUint8(1);
  const code = view.getUint8(2);
  return { opCode, ok: code === 0x01, result: FTMS_RESULT[code] ?? `code ${code}` };
}

// Supported Power Range (0x2AD8): sint16 min, sint16 max, uint16 increment.
export function parsePowerRange(view) {
  return {
    min: view.getInt16(0, true),
    max: view.getInt16(2, true),
    step: view.getUint16(4, true) || 1,
  };
}

// Wahoo's own trainer control (older KICKR firmware without FTMS).
export const WAHOO_CONTROL_UUID = 'a026e005-0a7d-4ab3-97fa-f1500f9feb8b';

export function wahooUnlock() {
  return Uint8Array.of(0x20, 0xee, 0xfc);
}

export function wahooSetErg(watts) {
  const w = Math.max(0, Math.round(watts));
  return Uint8Array.of(0x42, w & 0xff, (w >> 8) & 0xff);
}

export function clampTarget(watts, range = { min: 0, max: 2000, step: 1 }) {
  const stepped = Math.round(watts / range.step) * range.step;
  return Math.min(range.max, Math.max(range.min, stepped));
}
