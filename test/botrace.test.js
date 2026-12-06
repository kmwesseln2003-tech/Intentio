import test from 'node:test';
import assert from 'node:assert/strict';
import { createRace, raceCourse } from '../js/botrace.js';

const ride = (f, seed = 7) => {
  const race = createRace({ ftp: 250, weight: 75, distance: 16093, seed });
  let d = 0, t = 0;
  while (d < race.distance && t < 7200) { d = Math.min(race.distance, d + race.step(1, { d, power: 250 * f })); t++; }
  race.finish(t);
  return race.standings().findIndex((x) => x.me) + 1;
};

test('race road has climbs and ends on an uphill', () => {
  const c = raceCourse(16000);
  assert.equal(c.ele.length > 1600, true);
  assert.ok(c.ele[c.ele.length - 2] > c.ele[c.ele.length - 70]);
});

test('rivals wait for the start and race close to your FTP', () => {
  const race = createRace({ ftp: 250, distance: 10000, seed: 1 });
  race.step(1, { d: 0, power: 0 });
  assert.ok(race.riders.every((r) => r.d <= 0));
  assert.ok(ride(0.85) >= 5, 'well under FTP: near the back');
  assert.ok(ride(1.1) <= 2, 'well over FTP: at the front');
});
