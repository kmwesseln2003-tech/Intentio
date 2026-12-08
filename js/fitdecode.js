// Minimal FIT file reader: enough of the format to pull cycling activities out
// of Garmin (and Zwift, Wahoo, ...) files. Handles definition messages,
// compressed timestamps, developer fields (skipped), both byte orders and
// chained files. Pure code, unit tested against files from Garmin's FIT SDK.

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31, 0, 0, 0);
export const fromFitTime = (s) => FIT_EPOCH_MS + s * 1000;

// Messages and fields we read: global number -> { fieldNumber: [key, scale, offset] }
const WANT = {
  0: { name: 'fileId', fields: { 0: ['type'], 1: ['manufacturer'], 2: ['product'], 4: ['timeCreated'], 8: ['productName'] } },
  12: { name: 'sport', fields: { 0: ['sport'], 1: ['subSport'], 3: ['name'] } },
  18: {
    name: 'session',
    fields: {
      253: ['timestamp'], 2: ['startTime'], 5: ['sport'], 6: ['subSport'], 7: ['elapsed', 1000], 8: ['timer', 1000],
      9: ['distance', 100], 11: ['calories'], 16: ['avgHeartRate'], 17: ['maxHeartRate'], 18: ['avgCadence'],
      20: ['avgPower'], 21: ['maxPower'], 22: ['ascent'], 34: ['np'], 35: ['tss', 10], 36: ['if', 1000],
      45: ['thresholdPower'], 110: ['sportProfileName'],
    },
  },
  20: {
    name: 'record',
    fields: {
      253: ['timestamp'], 0: ['lat'], 1: ['lon'], 2: ['altitude', 5, 500], 3: ['heartRate'], 4: ['cadence'],
      5: ['distance', 100], 6: ['speed', 1000], 7: ['power'], 73: ['enhancedSpeed', 1000], 78: ['enhancedAltitude', 5, 500],
    },
  },
};

// Base type (low 5 bits of the type byte) -> [size, signed, float, invalid]
const BASE = {
  0x00: [1, false, false, 0xff], 0x01: [1, true, false, 0x7f], 0x02: [1, false, false, 0xff],
  0x03: [2, true, false, 0x7fff], 0x04: [2, false, false, 0xffff], 0x05: [4, true, false, 0x7fffffff],
  0x06: [4, false, false, 0xffffffff], 0x07: [1, false, false, null], 0x08: [4, false, true, null],
  0x09: [8, false, true, null], 0x0a: [1, false, false, 0], 0x0b: [2, false, false, 0],
  0x0c: [4, false, false, 0], 0x0d: [1, false, false, 0xff], 0x0e: [8, true, false, null],
  0x0f: [8, false, false, null], 0x10: [8, false, false, null],
};

/** Is this a FIT file (looks at the header)? */
export function isFit(bytes) {
  return bytes.length >= 12 && bytes[8] === 0x2e && bytes[9] === 0x46 && bytes[10] === 0x49 && bytes[11] === 0x54;
}

/**
 * Decode a FIT file. Returns { fileId, sports: [], sessions: [], records: [] }
 * with values already scaled (distance m, speed m/s, altitude m, times FIT seconds).
 * Stops quietly at a truncated end (keeps what it read).
 */
export function decodeFit(bytes) {
  if (!isFit(bytes)) throw new Error('Not a FIT file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = { fileId: null, sports: [], sessions: [], records: [] };
  let start = 0;
  while (start + 12 <= bytes.length && isFit(bytes.subarray(start))) {
    const headerSize = bytes[start];
    const dataSize = view.getUint32(start + 4, true);
    const end = Math.min(bytes.length, start + headerSize + dataSize);
    readMessages(view, bytes, start + headerSize, end, out);
    start = start + headerSize + dataSize + 2; // + file CRC; a chained file may follow
  }
  return out;
}

function readMessages(view, bytes, pos, end, out) {
  const defs = new Map();
  let lastTime = 0;
  const td = new TextDecoder();
  while (pos < end) {
    const h = bytes[pos++];
    let local, timeOffset = null;
    if (h & 0x80) { // compressed timestamp header
      local = (h >> 5) & 0x03;
      timeOffset = h & 0x1f;
    } else if (h & 0x40) { // definition
      local = h & 0x0f;
      const dev = h & 0x20;
      if (pos + 5 > end) return;
      const little = bytes[pos + 1] === 0;
      const global = view.getUint16(pos + 2, little);
      const n = bytes[pos + 4];
      pos += 5;
      const fields = [];
      for (let i = 0; i < n; i++, pos += 3) fields.push({ num: bytes[pos], size: bytes[pos + 1], type: bytes[pos + 2] & 0x1f });
      let devSize = 0;
      if (dev) {
        const nd = bytes[pos++];
        for (let i = 0; i < nd; i++, pos += 3) devSize += bytes[pos + 1];
      }
      defs.set(local, { global, little, fields, devSize, want: WANT[global] });
      continue;
    } else {
      local = h & 0x0f;
    }
    const def = defs.get(local);
    if (!def) throw new Error('FIT data message without a definition');
    const size = def.fields.reduce((a, f) => a + f.size, 0) + def.devSize;
    if (pos + size > end) return; // truncated
    if (!def.want) {
      // Still need timestamps from messages we skip, for compressed headers that follow.
      if (timeOffset === null) {
        let p = pos;
        for (const f of def.fields) { if (f.num === 253 && f.size === 4) lastTime = view.getUint32(p, def.little); p += f.size; }
      }
      pos += size;
      if (timeOffset !== null) lastTime = applyOffset(lastTime, timeOffset);
      continue;
    }
    const msg = {};
    let p = pos;
    for (const f of def.fields) {
      const spec = def.want.fields[f.num];
      if (spec || f.num === 253) {
        const v = readValue(view, bytes, p, f, def.little, td);
        if (f.num === 253 && typeof v === 'number') lastTime = v;
        if (spec && v !== undefined) {
          const [key, scale = 1, offset = 0] = spec;
          msg[key] = typeof v === 'number' ? v / scale - offset : v;
        }
      }
      p += f.size;
    }
    pos += size;
    if (timeOffset !== null) { lastTime = applyOffset(lastTime, timeOffset); msg.timestamp = lastTime; }
    const name = def.want.name;
    if (name === 'record') out.records.push(msg);
    else if (name === 'session') out.sessions.push(msg);
    else if (name === 'sport') out.sports.push(msg);
    else if (name === 'fileId' && !out.fileId) out.fileId = msg;
  }
}

function applyOffset(last, offset) {
  const t = (last & ~0x1f) + offset;
  return (offset >= (last & 0x1f) ? t : t + 0x20) >>> 0;
}

function readValue(view, bytes, p, f, little, td) {
  const base = BASE[f.type];
  if (!base) return undefined;
  const [size, signed, float, invalid] = base;
  if (f.type === 0x07) { // string
    let e = p;
    while (e < p + f.size && bytes[e] !== 0) e++;
    const s = td.decode(bytes.subarray(p, e)).trim();
    return s || undefined;
  }
  if (f.size < size) return undefined;
  let v;
  switch (size) {
    case 1: v = signed ? view.getInt8(p) : view.getUint8(p); break;
    case 2: v = signed ? view.getInt16(p, little) : view.getUint16(p, little); break;
    case 4: v = float ? view.getFloat32(p, little) : signed ? view.getInt32(p, little) : view.getUint32(p, little); break;
    default: return undefined; // 64-bit values: nothing we need
  }
  if (float) return Number.isFinite(v) ? v : undefined;
  if (v === invalid) return undefined;
  return v;
}
