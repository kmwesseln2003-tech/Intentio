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

// Set Indoor Bike Simulation Parameters: a flat road with typical rolling and
// wind resistance. Used for "ERG off" so the bike feels like free riding.
// Fields: wind speed (sint16, 0.001 m/s), grade (sint16, 0.01 %),
// rolling resistance (uint8, 0.0001), wind resistance (uint8, 0.01 kg/m).
export function ftmsFlatRoad({ grade = 0, crr = 0.004, cw = 0.51 } = {}) {
  const buf = new DataView(new ArrayBuffer(7));
  buf.setUint8(0, FTMS_OP.SET_SIMULATION);
  buf.setInt16(1, 0, true);
  buf.setInt16(3, Math.round(grade * 100), true);
  buf.setUint8(5, Math.round(crr * 10000));
  buf.setUint8(6, Math.round(cw * 100));
  return new Uint8Array(buf.buffer);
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
