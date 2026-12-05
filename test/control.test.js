import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ftmsRequestControl, ftmsStart, ftmsSetTargetPower, ftmsFlatRoad,
  parseFtmsResponse, parsePowerRange, wahooUnlock, wahooSetErg, clampTarget,
} from '../js/control.js';

const bytes = (u8) => Array.from(u8);
const view = (...b) => new DataView(Uint8Array.from(b).buffer);

test('FTMS request control and start', () => {
  assert.deepEqual(bytes(ftmsRequestControl()), [0x00]);
  assert.deepEqual(bytes(ftmsStart()), [0x07]);
});

test('FTMS set target power is little-endian sint16', () => {
  assert.deepEqual(bytes(ftmsSetTargetPower(250)), [0x05, 0xfa, 0x00]);
  assert.deepEqual(bytes(ftmsSetTargetPower(1000)), [0x05, 0xe8, 0x03]);
  assert.deepEqual(bytes(ftmsSetTargetPower(199.6)), [0x05, 0xc8, 0x00]);
});

test('FTMS flat road simulation parameters', () => {
  // wind 0, grade 0, crr 0.004 -> 40, cw 0.51 -> 51
  assert.deepEqual(bytes(ftmsFlatRoad()), [0x11, 0, 0, 0, 0, 40, 51]);
  // grade 2.5 % -> 250
  assert.deepEqual(bytes(ftmsFlatRoad({ grade: 2.5 })), [0x11, 0, 0, 0xfa, 0x00, 40, 51]);
});

test('FTMS responses', () => {
  assert.deepEqual(parseFtmsResponse(view(0x80, 0x05, 0x01)), { opCode: 5, ok: true, result: 'success' });
  assert.deepEqual(parseFtmsResponse(view(0x80, 0x00, 0x05)), { opCode: 0, ok: false, result: 'control not permitted' });
  assert.equal(parseFtmsResponse(view(0x05, 0x01)), null);
});

test('supported power range', () => {
  assert.deepEqual(parsePowerRange(view(0x00, 0x00, 0xb8, 0x0b, 0x01, 0x00)), { min: 0, max: 3000, step: 1 });
});

test('Wahoo legacy commands', () => {
  assert.deepEqual(bytes(wahooUnlock()), [0x20, 0xee, 0xfc]);
  assert.deepEqual(bytes(wahooSetErg(300)), [0x42, 0x2c, 0x01]);
  assert.deepEqual(bytes(wahooSetErg(-5)), [0x42, 0, 0]);
});

test('clamp target to trainer range and step', () => {
  const range = { min: 0, max: 1500, step: 1 };
  assert.equal(clampTarget(-20, range), 0);
  assert.equal(clampTarget(1800, range), 1500);
  assert.equal(clampTarget(203, { min: 0, max: 2000, step: 5 }), 205);
});

import { ftmsSpinDown, parseSpinDownResponse, parseMachineStatus, parseFeatures } from '../js/control.js';

test('spin down command and response', () => {
  assert.deepEqual(bytes(ftmsSpinDown()), [0x13, 0x01]);
  // success, low 30.00 km/h, high 36.00 km/h
  assert.deepEqual(parseSpinDownResponse(view(0x80, 0x13, 0x01, 0xb8, 0x0b, 0x10, 0x0e)),
    { opCode: 0x13, ok: true, result: 'success', lowKmh: 30, highKmh: 36 });
  assert.equal(parseSpinDownResponse(view(0x80, 0x13, 0x02)).ok, false);
  assert.equal(parseSpinDownResponse(view(0x80, 0x05, 0x01)), null);
});

test('machine status and features', () => {
  assert.deepEqual(parseMachineStatus(view(0x14, 0x04)), { spinDown: 'stop-pedaling' });
  assert.deepEqual(parseMachineStatus(view(0x14, 0x02)), { spinDown: 'success' });
  // target features: power (bit 3) + simulation (bit 13) + spin down (bit 15)
  const t = (1 << 3) | (1 << 13) | (1 << 15);
  assert.deepEqual(parseFeatures(view(0, 0, 0, 0, t & 0xff, (t >> 8) & 0xff, 0, 0)), { power: true, simulation: true, spinDown: true });
});
