// Draws the workout profile (target blocks), progress, and actual power on a canvas.
import { totalDuration } from './workouts.js?v=1796509234';

export function zoneColor(fraction) {
  if (fraction === null) return '#4b5563';
  if (fraction < 0.6) return '#6b7280';
  if (fraction < 0.76) return '#3b82f6';
  if (fraction < 0.9) return '#22c55e';
  if (fraction < 1.05) return '#facc15';
  if (fraction < 1.2) return '#f97316';
  return '#ef4444';
}

function setup(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

// opts: { elapsed, samples, ftp, intensity, showPower }
export function drawWorkout(canvas, workout, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const total = totalDuration(workout);
  const ftp = opts.ftp ?? 1;
  const intensity = opts.intensity ?? 1;
  const peak = Math.max(1.3, ...workout.intervals.map((i) => Math.max(i.from ?? 0, i.to ?? 0) * intensity));
  const samplePeak = Math.max(0, ...(opts.samples ?? []).map((s) => (s.power ?? 0) / ftp));
  const top = Math.max(peak, samplePeak) * 1.05;
  const x = (t) => (t / total) * w;
  const y = (frac) => h - (frac / top) * h;

  // FTP line
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0, y(1)); ctx.lineTo(w, y(1)); ctx.stroke();
  ctx.setLineDash([]);

  // Target blocks
  let t = 0;
  for (const iv of workout.intervals) {
    const x0 = x(t), x1 = x(t + iv.duration);
    const from = (iv.from ?? 0.5) * intensity, to = (iv.to ?? 0.5) * intensity;
    ctx.fillStyle = zoneColor(iv.from === null ? null : (iv.from + iv.to) / 2);
    ctx.globalAlpha = opts.elapsed !== undefined && t + iv.duration <= opts.elapsed ? 0.35 : 0.8;
    ctx.beginPath();
    ctx.moveTo(x0, h); ctx.lineTo(x0, y(from)); ctx.lineTo(x1, y(to)); ctx.lineTo(x1, h);
    ctx.closePath(); ctx.fill();
    t += iv.duration;
  }
  ctx.globalAlpha = 1;

  // Actual power
  const samples = opts.samples ?? [];
  if (opts.showPower !== false && samples.length > 1) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    for (const s of samples) {
      if (s.power === undefined) continue;
      const px = x(s.t), py = y(s.power / ftp);
      if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }

  // Heart rate, on its own scale (60 bpm at the bottom to max HR at the top)
  drawHr(ctx, samples.map((s) => ({ x: x(s.t), hr: s.heartRate })), h, opts.maxHr);

  // Progress cursor
  if (opts.elapsed !== undefined) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x(opts.elapsed) - 1, 0, 2, h);
  }
}

function drawHr(ctx, points, h, maxHr) {
  const pts = points.filter((p) => p.hr > 0);
  if (pts.length < 2) return;
  const lo = 60;
  const hi = Math.max(maxHr || 190, ...pts.map((p) => p.hr + 5));
  ctx.strokeStyle = '#f87171';
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, i) => {
    const py = h - ((p.hr - lo) / (hi - lo)) * h;
    if (i === 0) ctx.moveTo(p.x, py); else ctx.lineTo(p.x, py);
  });
  ctx.stroke();
}

// Rolling chart of the last `windowSec` seconds: power (yellow) and HR (red).
// samples: [{ at (ms), power, heartRate, target }]
export function drawLive(canvas, samples, { ftp = 200, maxHr, windowSec = 600, now = Date.now() } = {}) {
  const { ctx, w, h } = setup(canvas);
  const x = (at) => w - ((now - at) / 1000 / windowSec) * w;
  const recent = samples.filter((s) => now - s.at <= windowSec * 1000);
  const top = Math.max(ftp * 1.3, ...recent.map((s) => (s.power ?? 0) * 1.05), ...recent.map((s) => (s.target ?? 0) * 1.1));
  const y = (p) => h - (p / top) * h;

  // grid: FTP line and minute ticks
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0, y(ftp)); ctx.lineTo(w, y(ftp)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let m = 1; m < windowSec / 60; m++) ctx.fillRect(w - (m * 60 / windowSec) * w, 0, 1, h);

  // target as a stepped area
  const withTarget = recent.filter((s) => s.target);
  if (withTarget.length > 1) {
    ctx.fillStyle = 'rgba(59,130,246,0.25)';
    ctx.beginPath(); ctx.moveTo(x(withTarget[0].at), h);
    for (const s of withTarget) ctx.lineTo(x(s.at), y(s.target));
    ctx.lineTo(x(withTarget[withTarget.length - 1].at), h); ctx.closePath(); ctx.fill();
  }

  const power = recent.filter((s) => s.power !== undefined);
  if (power.length > 1) {
    ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2;
    ctx.beginPath();
    power.forEach((s, i) => (i ? ctx.lineTo(x(s.at), y(s.power)) : ctx.moveTo(x(s.at), y(s.power))));
    ctx.stroke();
  }
  drawHr(ctx, recent.map((s) => ({ x: x(s.at), hr: s.heartRate })), h, maxHr);
}

export function gradeColor(g) {
  if (g < -2) return '#3b82f6';
  if (g < 3) return '#22c55e';
  if (g < 6) return '#facc15';
  if (g < 9) return '#f97316';
  return '#ef4444';
}

// Elevation profile of a course (or a window of it), shaded by grade, with a
// position marker. course: { step, ele, distance }; opts: { from, to, position }
export function drawProfile(canvas, course, { from = 0, to = course.distance, position, ghost, climbs } = {}) {
  const { ctx, w, h } = setup(canvas);
  const i0 = Math.max(0, Math.floor(from / course.step));
  const i1 = Math.min(course.ele.length - 1, Math.ceil(to / course.step));
  const slice = course.ele.slice(i0, i1 + 1);
  if (slice.length < 2) return;
  let lo = Math.min(...slice), hi = Math.max(...slice);
  const minRange = to - from < 5000 ? 30 : 80; // don't exaggerate gentle courses
  if (hi - lo < minRange) { const mid = (hi + lo) / 2; lo = mid - minRange / 2; hi = mid + minRange / 2; }
  const pad = (hi - lo) * 0.1;
  lo -= pad; hi += pad;
  const x = (d) => ((d - from) / (to - from)) * w;
  const y = (e) => h - ((e - lo) / (hi - lo)) * h;
  const stride = Math.max(1, Math.floor((i1 - i0) / w)); // about one column per pixel
  for (let i = i0; i < i1; i += stride) {
    const k = Math.min(i1, i + stride);
    const d0 = i * course.step, d1 = k * course.step;
    // colour by grade over at least 50 m so the shading isn't noisy
    const mid = Math.round((i + k) / 2), half = Math.max(3, (k - i) * 2);
    const a = Math.max(0, mid - half), b = Math.min(course.ele.length - 1, mid + half);
    const grade = ((course.ele[b] - course.ele[a]) / ((b - a) * course.step || 1)) * 100;
    ctx.fillStyle = gradeColor(grade);
    ctx.globalAlpha = position !== undefined && d1 <= position ? 0.35 : 0.85;
    ctx.beginPath();
    ctx.moveTo(x(d0), h); ctx.lineTo(x(d0), y(course.ele[i])); ctx.lineTo(x(d1), y(course.ele[k])); ctx.lineTo(x(d1), h);
    ctx.closePath(); ctx.fill();
  }
  ctx.globalAlpha = 1;
  // Climbs: an orange bracket along the top.
  if (climbs) {
    ctx.fillStyle = '#f97316';
    for (const c of climbs) {
      if (c.end < from || c.start > to) continue;
      const a = Math.max(0, x(c.start)), b = Math.min(w, x(c.end));
      ctx.fillRect(a, 1, b - a, 3);
    }
  }
  if (ghost !== undefined && ghost !== null && ghost >= from && ghost <= to) {
    const gx = x(ghost);
    const ei = Math.min(course.ele.length - 1, Math.round(ghost / course.step));
    ctx.fillStyle = 'rgba(226, 232, 240, 0.6)';
    ctx.fillRect(gx - 1, 0, 2, h);
    ctx.beginPath(); ctx.arc(gx, y(course.ele[ei]), 5, 0, Math.PI * 2); ctx.fill();
  }
  if (position !== undefined && position >= from && position <= to) {
    const px = x(position);
    const ei = Math.min(course.ele.length - 1, Math.round(position / course.step));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(px - 1, 0, 2, h);
    ctx.beginPath(); ctx.arc(px, y(course.ele[ei]), 6, 0, Math.PI * 2); ctx.fill();
  }
}
