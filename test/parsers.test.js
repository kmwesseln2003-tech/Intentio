import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHeartRate, parseIndoorBikeData, parseCyclingPower,
  RevolutionTracker, wheelRpmToKmh,
} from '../js/parsers.js';

const view = (...bytes) => new DataView(Uint8Array.from(bytes).buffer);

test('heart rate, 8-bit value', () => {
  assert.deepEqual(parseHeartRate(view(0x00, 142)), { heartRate: 142 });
});

test('heart rate, 16-bit value with RR intervals present', () => {
  assert.deepEqual(parseHeartRate(view(0x11, 0x2c, 0x01, 0, 0)), { heartRate: 300 });
});

test('FTMS indoor bike data: speed, cadence, power', () => {
  // flags = 0x0044 (cadence + power, speed present since bit0 = 0)
  // speed 3250 (32.50 km/h), cadence 180 (90 rpm), power 215 W
  const v = view(0x44, 0x00, 0xb2, 0x0c, 0xb4, 0x00, 0xd7, 0x00);
  assert.deepEqual(parseIndoorBikeData(v), { speed: 32.5, cadence: 90, power: 215 });
});

test('FTMS indoor bike data skips optional fields in between', () => {
  // flags: avg speed (0x02) + cadence (0x04) + distance (0x10) + resistance (0x20) + power (0x40) + HR (0x200)
  const flags = 0x02 | 0x04 | 0x10 | 0x20 | 0x40 | 0x200;
  const v = view(flags & 0xff, flags >> 8,
    0xe8, 0x03,        // speed 10.00
    0x00, 0x00,        // avg speed
    0xa0, 0x00,        // cadence 80
    0x01, 0x02, 0x03,  // distance
    0x05, 0x00,        // resistance
    0x2c, 0x01,        // power 300
    0x96);             // HR 150
  assert.deepEqual(parseIndoorBikeData(v), { speed: 10, cadence: 80, power: 300, heartRate: 150 });
});

test('FTMS negative power is signed', () => {
  assert.equal(parseIndoorBikeData(view(0x41, 0x00, 0xfe, 0xff)).power, -2);
});

test('cycling power with wheel and crank data', () => {
  // flags 0x0030: wheel + crank
  const v = view(0x30, 0x00, 0xfa, 0x00,  // 250 W
    0x10, 0x00, 0x00, 0x00, 0x00, 0x08,   // wheel revs 16, time 2048
    0x05, 0x00, 0x00, 0x04);              // crank revs 5, time 1024
  assert.deepEqual(parseCyclingPower(v), {
    power: 250, wheelRevs: 16, wheelTime: 2048, crankRevs: 5, crankTime: 1024,
  });
});

test('cycling power skips balance and torque fields', () => {
  const v = view(0x25, 0x00, 0x64, 0x00, 0x32, 0x10, 0x00, 0x07, 0x00, 0x00, 0x02);
  assert.deepEqual(parseCyclingPower(v), { power: 100, crankRevs: 7, crankTime: 512 });
});

test('cadence from crank counter, including rollover', () => {
  const r = new RevolutionTracker({ revMax: 65536, timeUnit: 1024 });
  r.update(65535, 65000, 0);
  // 1.5 revs per second -> 90 rpm. 1 second = 1024 ticks, wraps past 65535.
  const rpm = r.update(0, (65000 + 683) % 65536, 1000); // 1 rev in 0.667 s
  assert.ok(Math.abs(rpm - 90) < 0.2, `got ${rpm}`);
});

test('cadence drops to zero after coasting', () => {
  const r = new RevolutionTracker({ revMax: 65536, timeUnit: 1024 });
  r.update(10, 0, 0);
  r.update(11, 683, 700);
  assert.ok(r.rate > 0);
  r.update(11, 683, 2000);
  assert.ok(r.rate > 0, 'keeps last value briefly');
  r.update(11, 683, 4000);
  assert.equal(r.rate, 0);
});

test('wheel rpm to km/h', () => {
  assert.ok(Math.abs(wheelRpmToKmh(264) - 33.34) < 0.01);
});
