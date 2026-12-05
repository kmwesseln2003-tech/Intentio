// Draws the workout profile (target blocks), progress, and actual power on a canvas.
import { totalDuration } from './workouts.js?v=1796502524';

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

  // Progress cursor
  if (opts.elapsed !== undefined) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x(opts.elapsed) - 1, 0, 2, h);
  }
}
