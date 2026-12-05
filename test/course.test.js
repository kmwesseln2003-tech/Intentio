import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGpx, buildCourse, gradeAt, elevationAt, gainUpTo, ergWattsForGrade, CourseRun } from '../js/course.js';

// A straight line north: 0.009 deg lat ~ 1000 m. Climbs 50 m over the first km, flat second km.
function gpx({ withEle = true, rte = false } = {}) {
  const pts = [];
  for (let i = 0; i <= 20; i++) {
    const lat = 45 + i * 0.0009;
    const ele = i <= 10 ? 100 + i * 5 : 150;
    const tag = rte ? 'rtept' : 'trkpt';
    pts.push(`<${tag} lat="${lat}" lon="-75">${withEle ? `<ele>${ele}</ele>` : ''}</${tag}>`);
  }
  const body = rte ? `<rte><name>Test &amp; course</name>${pts.join('')}</rte>` : `<trk><name>Test &amp; course</name><trkseg>${pts.join('')}</trkseg></trk>`;
  return `<?xml version="1.0"?><gpx>${body}</gpx>`;
}

test('parse GPX tracks and routes', () => {
  const t = parseGpx(gpx());
  assert.equal(t.name, 'Test & course');
  assert.equal(t.points.length, 21);
  assert.equal(parseGpx(gpx({ rte: true })).points.length, 21);
  assert.throws(() => parseGpx(gpx({ withEle: false })), /elevation/);
  assert.throws(() => parseGpx('<gpx></gpx>'), /No track points/);
});

test('course distance, grade and gain', () => {
  const c = buildCourse(parseGpx(gpx()));
  assert.ok(Math.abs(c.distance - 2001) < 10, `distance ${c.distance}`);
  assert.ok(Math.abs(c.gain - 50) < 3, `gain ${c.gain}`);
  assert.ok(Math.abs(gradeAt(c, 500) - 5) < 0.3, `grade ${gradeAt(c, 500)}`);
  assert.ok(Math.abs(gradeAt(c, 1600)) < 0.2);
  assert.ok(Math.abs(elevationAt(c, 1500) - 150) < 1);
  assert.ok(Math.abs(gainUpTo(c, 500) - 25) < 3);
});

test('ERG by grade', () => {
  assert.equal(ergWattsForGrade(0, 200), 200);
  assert.equal(ergWattsForGrade(5, 200), 260);
  assert.equal(ergWattsForGrade(-5, 200), 120);
  assert.equal(ergWattsForGrade(20, 200), 300);
});

test('course run moves with speed and scales grade by difficulty', () => {
  const c = buildCourse(parseGpx(gpx()));
  const r = new CourseRun(c, { difficulty: 0.5 });
  for (let i = 0; i < 20; i++) r.tick(1, { speed: 36, power: 200 }); // 10 m/s
  assert.ok(Math.abs(r.distance - 200) < 1e-6);
  assert.ok(Math.abs(r.effectiveGrade - 2.5) < 0.2, `grade ${r.effectiveGrade}`);
  assert.equal(r.samples.length, 20);
  assert.ok(r.samples[19].altitude > 100);
  r.paused = true; r.tick(1, { speed: 36 });
  assert.equal(r.samples.length, 20);
  r.paused = false;
  for (let i = 0; i < 500; i++) r.tick(1, { speed: 36 });
  assert.equal(r.done, true);
  assert.equal(r.distance, c.distance);
  const erg = new CourseRun(c, { mode: 'erg', ftp: 250, effort: 0.8, difficulty: 1 });
  erg.tick(1, { speed: 30 });
  assert.ok(erg.target > 200, `erg target ${erg.target}`);
});

import fs from 'node:fs';
import { positionAt, headingAt } from '../js/course.js';
test('positions and heading along the course', () => {
  const c = buildCourse(parseGpx(gpx()));
  assert.equal(c.lat.length, c.ele.length);
  const p = positionAt(c, 1000);
  assert.ok(Math.abs(p.lat - 45.009) < 0.0002 && Math.abs(p.lon + 75) < 1e-6);
  assert.ok(Math.abs(headingAt(c, 500)) < 1 || Math.abs(headingAt(c, 500) - 360) < 1, 'heading north');
});

test('real Ironman 70.3 GPX files load', () => {
  for (const f of fs.readdirSync('courses').filter((n) => n.endsWith('.gpx'))) {
    const c = buildCourse(parseGpx(fs.readFileSync(`courses/${f}`, 'utf8')));
    assert.ok(c.distance > 85000 && c.distance < 95000, `${f}: ${c.distance} m`);
    assert.ok(c.gain > 100 && c.gain < 2000, `${f}: gain ${c.gain}`);
    console.log(`  ${c.name}: ${(c.distance / 1000).toFixed(1)} km, ${c.gain} m climbing`);
  }
});
