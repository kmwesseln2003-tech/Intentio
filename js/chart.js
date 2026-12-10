// Draws the workout profile (target blocks), progress, and actual power on a canvas.
import { totalDuration } from './workouts.js?v=1796905544';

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

// Smooth line through points (quadratic curves via midpoints): no jagged steps.
function smoothPath(ctx, pts) {
  if (!pts.length) return;
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i][0] + pts[i + 1][0]) / 2, my = (pts[i][1] + pts[i + 1][1]) / 2;
    ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

// A glowing line, optionally with a soft fill below it.
function glowLine(ctx, pts, color, { width = 2, glow = 8, fill = null, h = 0 } = {}) {
  if (pts.length < 2) return;
  if (fill) {
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, fill); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath(); smoothPath(ctx, pts);
    ctx.lineTo(pts[pts.length - 1][0], h); ctx.lineTo(pts[0][0], h); ctx.closePath(); ctx.fill();
  }
  ctx.save();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.shadowColor = color; ctx.shadowBlur = glow;
  ctx.beginPath(); smoothPath(ctx, pts); ctx.stroke();
  ctx.restore();
}

// opts: { elapsed, samples, ftp, intensity, showPower }
export function drawWorkout(canvas, workout, opts = {}) {
  const { ctx, w, h } = setup(canvas);
  const total = totalDuration(workout);
  const ftp = opts.ftp ?? 1;
  const intensity = opts.intensity ?? 1;
  // opts.window = { from, to } seconds: draw only that stretch (the ride screen's 10-minute view).
  const from0 = opts.window?.from ?? 0, to0 = opts.window?.to ?? total;
  const span = Math.max(1, to0 - from0);
  const peak = Math.max(1.3, ...workout.intervals.map((i) => Math.max(i.from ?? 0, i.to ?? 0) * intensity));
  const samplePeak = Math.max(0, ...(opts.samples ?? []).map((s) => (s.power ?? 0) / ftp));
  const top = Math.max(peak, samplePeak) * 1.05;
  const x = (t) => ((t - from0) / span) * w;
  const y = (frac) => h - (frac / top) * h;

  // FTP line
  ctx.strokeStyle = 'rgba(255,255,255,0.15)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(0, y(1)); ctx.lineTo(w, y(1)); ctx.stroke();
  ctx.setLineDash([]);

  // Minute ticks in the windowed view
  if (opts.window) {
    ctx.fillStyle = 'rgba(255,255,255,0.07)';
    for (let m = Math.ceil(from0 / 60) * 60; m < to0; m += 60) ctx.fillRect(x(m), 0, 1, h);
  }

  // Target blocks, clipped to the view. at(iv, t) = fraction of FTP at t seconds into iv.
  const at = (iv, t) => ((iv.from ?? 0.5) + ((iv.to ?? 0.5) - (iv.from ?? 0.5)) * (t / iv.duration)) * intensity;
  const visible = [];
  let t = 0;
  for (const iv of workout.intervals) {
    const a = Math.max(t, from0), b = Math.min(t + iv.duration, to0);
    if (b > a) {
      const x0 = x(a), x1 = x(b), f0 = at(iv, a - t), f1 = at(iv, b - t);
      ctx.fillStyle = zoneColor(iv.from === null ? null : (iv.from + iv.to) / 2);
      ctx.globalAlpha = opts.elapsed !== undefined && t + iv.duration <= opts.elapsed ? 0.35 : 0.8;
      ctx.beginPath();
      ctx.moveTo(x0, h); ctx.lineTo(x0, y(f0)); ctx.lineTo(x1, y(f1)); ctx.lineTo(x1, h);
      ctx.closePath(); ctx.fill();
      visible.push({ iv, x0, x1, f0, f1 });
    }
    t += iv.duration;
  }
  ctx.globalAlpha = 1;

  // Watts written on the blocks, where there's room.
  if (opts.labels) {
    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (const { iv, x0, x1, f0, f1 } of visible) {
      const text = iv.from === null ? 'free' : iv.hrZone ? `Z${iv.hrZone}`
        : iv.from === iv.to ? `${Math.round(iv.from * ftp * intensity)}`
        : `${Math.round(iv.from * ftp * intensity)}–${Math.round(iv.to * ftp * intensity)}`;
      if (ctx.measureText(text).width + 4 > x1 - x0) continue;
      const topY = Math.min(y(f0), y(f1));
      const ty = h - topY > 18 ? topY + 14 : Math.max(13, topY - 2); // inside the block's top, or just above a low one
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillText(text, (x0 + x1) / 2 + 1, ty + 1);
      ctx.fillStyle = '#f8fafc';
      ctx.fillText(text, (x0 + x1) / 2, ty);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  // Actual power
  const samples = opts.samples ?? [];
  if (opts.showPower !== false && samples.length > 1) {
    const pts = samples.filter((s) => s.power !== undefined && s.t >= from0 - 2 && s.t <= to0).map((s) => [x(s.t), y(s.power / ftp)]);
    glowLine(ctx, pts, '#ffffff', { width: 1.6, glow: 4 });
  }

  // Heart rate, on its own scale (60 bpm at the bottom to max HR at the top)
  drawHr(ctx, samples.filter((s) => s.t >= from0 - 2 && s.t <= to0).map((s) => ({ x: x(s.t), hr: s.heartRate })), h, opts.maxHr);

  // Progress cursor
  if (opts.elapsed !== undefined) {
    ctx.save();
    ctx.shadowColor = '#ffffff'; ctx.shadowBlur = 10;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x(opts.elapsed) - 1, 0, 2, h);
    ctx.restore();
  }
}

function drawHr(ctx, points, h, maxHr) {
  const pts = points.filter((p) => p.hr > 0);
  if (pts.length < 2) return;
  const lo = 60;
  const hi = Math.max(maxHr || 190, ...pts.map((p) => p.hr + 5));
  glowLine(ctx, pts.map((p) => [p.x, h - ((p.hr - lo) / (hi - lo)) * h]), '#f87171', { width: 2, glow: 6 });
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
    glowLine(ctx, power.map((s) => [x(s.at), y(s.power)]), '#facc15', { width: 2.2, glow: 8, fill: 'rgba(250,204,21,0.18)', h });
  }
  drawHr(ctx, recent.map((s) => ({ x: x(s.at), hr: s.heartRate })), h, maxHr);
}

/**
 * Ride-screen strip: the last `windowSec` seconds of power as bars coloured by
 * training zone, with heart rate as a red line on its own scale.
 * samples: [{ at (ms), power, heartRate, target }]
 */
export function drawPowerHr(canvas, samples, { ftp = 200, maxHr, windowSec = 600, now = Date.now() } = {}) {
  const { ctx, w, h } = setup(canvas);
  if (!w || !h) return;
  const recent = [];
  for (let i = samples.length - 1; i >= 0 && now - samples[i].at <= windowSec * 1000; i--) recent.push(samples[i]);
  recent.reverse();
  const top = Math.max(ftp * 1.4, ...recent.map((s) => (s.power ?? 0) * 1.08));
  const y = (p) => h - (p / top) * (h - 6);
  const bw = w / windowSec;
  const x = (at) => w - ((now - at) / 1000) * bw;
  // FTP line
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.setLineDash([5, 5]);
  ctx.beginPath(); ctx.moveTo(0, y(ftp)); ctx.lineTo(w, y(ftp)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = '600 10px -apple-system, system-ui, sans-serif';
  ctx.fillText(`FTP ${ftp}`, 6, y(ftp) - 4);
  // Power bars, one per second, coloured by zone.
  for (const s of recent) {
    if (!(s.power > 0)) continue;
    ctx.fillStyle = zoneColor(s.power / ftp);
    ctx.globalAlpha = 0.85;
    const bx = x(s.at);
    ctx.fillRect(bx - bw, y(s.power), Math.max(1, bw - (bw > 3 ? 1 : 0)), h - y(s.power));
  }
  ctx.globalAlpha = 1;
  // Target watts (pacing plan / ERG) as a thin white line.
  const tg = recent.filter((s) => s.target);
  if (tg.length > 1) {
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    tg.forEach((s, i) => (i ? ctx.lineTo(x(s.at), y(s.target)) : ctx.moveTo(x(s.at), y(s.target))));
    ctx.stroke(); ctx.lineWidth = 1;
  }
  drawHr(ctx, recent.map((s) => ({ x: x(s.at) - bw / 2, hr: s.heartRate })), h, maxHr);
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
    ctx.fillStyle = 'rgba(255,255,255,0.8)';
    ctx.fillRect(px - 1, 0, 2, h);
    ctx.save();
    ctx.shadowColor = '#f97316'; ctx.shadowBlur = 14;
    ctx.fillStyle = '#f97316';
    ctx.beginPath(); ctx.arc(px, y(course.ele[ei]), 7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(px, y(course.ele[ei]), 7, 0, Math.PI * 2); ctx.stroke(); ctx.lineWidth = 1;
  }
}
