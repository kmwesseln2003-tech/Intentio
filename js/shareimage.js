// A picture of a finished ride to share (Strava, messages): the workout blocks,
// power and heart rate traces, the key numbers and time in power zones.
import { zoneColor } from './chart.js?v=1796751716';
import { formatTime, kcalFromKj } from './workouts.js?v=1796751716';
import { timeInPowerZones, POWER_ZONES } from './rides.js?v=1796751716';
import { distanceText } from './profile.js?v=1796751716';

const W = 1080, H = 1350;
const ZONE_FRACS = [0.5, 0.7, 0.83, 0.97, 1.1, 1.3]; // a fraction inside each power zone, for its colour

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// Rolling average so the power trace reads like a ride, not noise.
function smooth(values, n) {
  const out = []; let sum = 0, k = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i] ?? 0; k++;
    if (i >= n) { sum -= values[i - n] ?? 0; k--; }
    out.push(sum / k);
  }
  return out;
}

// Long rides have thousands of samples: draw at most ~one point per pixel.
function thin(points, max) {
  if (points.length <= max) return points;
  const step = points.length / max, out = [];
  for (let i = 0; i < points.length; i += step) out.push(points[Math.floor(i)]);
  return out;
}

function fitText(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > maxWidth) t = t.slice(0, -1);
  return `${t}…`;
}

export function drawShareImage(canvas, ride, profile = {}) {
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  const s = ride.summary ?? {};
  const ftp = ride.ftp || profile.ftp || 200;
  const samples = ride.samples ?? [];
  const font = (w, px) => `${w} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

  // Background
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#151a26'); bg.addColorStop(1, '#0b0e14');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

  // Header
  const P = 64;
  ctx.fillStyle = '#3b82f6'; ctx.font = font(800, 30);
  ctx.fillText('INTENTIO', P, 96);
  ctx.fillStyle = '#8b93a3'; ctx.font = font(500, 28);
  const date = new Date(ride.startedAt).toLocaleString([], { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  ctx.textAlign = 'right'; ctx.fillText(date, W - P, 96); ctx.textAlign = 'left';
  ctx.fillStyle = '#f2f4f8'; ctx.font = font(800, 58);
  ctx.fillText(fitText(ctx, ride.name, W - 2 * P), P, 172);

  // Stats: up to 8 tiles, 4 per row
  const kcal = s.kcal ?? (s.kilojoules ? kcalFromKj(s.kilojoules) : undefined);
  const stats = [
    ['Time', formatTime(s.duration ?? samples.length)],
    ['Distance', s.distanceKm ? distanceText(s.distanceKm, profile.units ?? 'mi') : undefined],
    ['Avg power', s.avgPower ? `${s.avgPower} W` : undefined],
    ['Norm. power', s.normalizedPower ? `${s.normalizedPower} W` : undefined],
    ['TSS', s.tss],
    ['Calories', kcal ? `${kcal} kcal` : undefined],
    ['Avg HR', s.avgHeartRate ? `${s.avgHeartRate} bpm` : undefined],
    ['Max HR', s.maxHeartRate ? `${s.maxHeartRate} bpm` : undefined],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '').slice(0, 8);
  const cols = 4, gap = 16, tw = (W - 2 * P - gap * (cols - 1)) / cols, th = 120;
  stats.forEach(([k, v], i) => {
    const x = P + (i % cols) * (tw + gap), y = 214 + Math.floor(i / cols) * (th + gap);
    ctx.fillStyle = 'rgba(255,255,255,0.05)'; roundRect(ctx, x, y, tw, th, 18); ctx.fill();
    ctx.fillStyle = k === 'Calories' ? '#fbbf24' : k.includes('HR') ? '#f87171' : k.includes('power') ? '#facc15' : '#f2f4f8';
    ctx.font = font(800, 40); ctx.fillText(fitText(ctx, String(v), tw - 32), x + 20, y + 62);
    ctx.fillStyle = '#8b93a3'; ctx.font = font(600, 22); ctx.fillText(k.toUpperCase(), x + 20, y + 98);
  });
  const statsBottom = 214 + Math.ceil(stats.length / cols) * (th + gap);

  // Chart: blocks (targets) behind, power and heart rate on top
  const cx = P, cy = statsBottom + 30, cw = W - 2 * P, ch = 560;
  ctx.fillStyle = 'rgba(255,255,255,0.04)'; roundRect(ctx, cx, cy, cw, ch, 22); ctx.fill();
  const ix = cx + 20, iy = cy + 56, iw = cw - 40, ih = ch - 96;
  ctx.fillStyle = '#8b93a3'; ctx.font = font(600, 22);
  ctx.fillText('WORKOUT', ix, cy + 38);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffffff'; ctx.fillText('━ power', ix + iw - 170, cy + 38);
  ctx.fillStyle = '#f87171'; ctx.fillText('━ heart rate', ix + iw, cy + 38);
  ctx.textAlign = 'left';

  const n = samples.length;
  if (n > 1) {
    const power = smooth(samples.map((x) => x.power ?? 0), 10);
    const targets = samples.map((x) => x.target ?? null);
    const hasTargets = targets.some((t) => t > 0);
    const top = Math.max(ftp * 1.3, ...power.map((p) => p * 1.05), ...targets.map((t) => (t ?? 0) * 1.1));
    const X = (i) => ix + (i / (n - 1)) * iw;
    const Y = (wt) => iy + ih - (wt / top) * ih;

    // FTP line
    ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.setLineDash([8, 8]); ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(ix, Y(ftp)); ctx.lineTo(ix + iw, Y(ftp)); ctx.stroke(); ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,255,255,0.4)'; ctx.font = font(600, 18); ctx.fillText(`FTP ${ftp} W`, ix + 6, Y(ftp) - 8);

    if (hasTargets) {
      // Target blocks: one filled shape per run of the same zone colour, so ramps stay smooth.
      const colorAt = (i) => zoneColor(targets[i] === null ? null : targets[i] / ftp);
      const yt = (i) => (targets[i] === null ? iy + ih * 0.75 : Y(targets[i]));
      ctx.globalAlpha = 0.75;
      let start = 0;
      for (let i = 1; i <= n; i++) {
        if (i < n && colorAt(i) === colorAt(start)) continue;
        const end = Math.min(i, n - 1);
        ctx.fillStyle = colorAt(start);
        ctx.beginPath();
        ctx.moveTo(X(start), iy + ih);
        for (let k = start; k < i; k++) { ctx.lineTo(X(k), yt(k)); }
        ctx.lineTo(X(end), yt(i - 1));
        ctx.lineTo(X(end), iy + ih);
        ctx.closePath(); ctx.fill();
        start = i;
      }
      ctx.globalAlpha = 1;
    } else {
      // No targets (course or free ride): the power itself, coloured by zone.
      for (let i = 0; i < n - 1; i++) {
        ctx.fillStyle = zoneColor(power[i] / ftp); ctx.globalAlpha = 0.6;
        ctx.fillRect(X(i), Y(power[i]), Math.max(1, X(i + 1) - X(i) + 0.5), iy + ih - Y(power[i]));
      }
      ctx.globalAlpha = 1;
    }

    const line = (pts, color, width) => {
      if (pts.length < 2) return;
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineJoin = 'round';
      ctx.shadowColor = color; ctx.shadowBlur = 8;
      ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.stroke();
      ctx.restore();
    };
    line(thin(power.map((p, i) => [X(i), Y(p)]), 1200), '#ffffff', 3);
    const hrs = samples.map((x, i) => [i, x.heartRate]).filter(([, h]) => h > 0);
    if (hrs.length > 1) {
      const lo = 60, hi = Math.max(profile.maxHr || 190, ...hrs.map(([, h]) => h + 5));
      line(thin(hrs.map(([i, h]) => [X(i), iy + ih - ((h - lo) / (hi - lo)) * ih]), 1200), '#f87171', 3);
    }
    // Time along the bottom
    ctx.fillStyle = '#8b93a3'; ctx.font = font(500, 18);
    ctx.fillText('0:00', ix, iy + ih + 28);
    ctx.textAlign = 'right'; ctx.fillText(formatTime(n), ix + iw, iy + ih + 28); ctx.textAlign = 'left';
  }

  // Time in power zones
  const zy = cy + ch + 34;
  const tiz = timeInPowerZones(samples, ftp);
  const total = tiz.reduce((a, b) => a + b, 0);
  ctx.fillStyle = '#8b93a3'; ctx.font = font(600, 22);
  ctx.fillText('TIME IN POWER ZONES', P, zy);
  if (total) {
    let x = P;
    const bw = W - 2 * P;
    ctx.save(); roundRect(ctx, P, zy + 16, bw, 48, 12); ctx.clip();
    tiz.forEach((sec, i) => {
      const w = (sec / total) * bw;
      ctx.fillStyle = zoneColor(ZONE_FRACS[i]); ctx.fillRect(x, zy + 16, w + 0.5, 48);
      if (w > 70) {
        ctx.fillStyle = i === 0 ? '#f2f4f8' : '#0b0e14'; ctx.font = font(800, 22);
        ctx.fillText(`Z${i + 1} ${Math.round((sec / total) * 100)}%`, x + 12, zy + 48);
      }
      x += w;
    });
    ctx.restore();
    ctx.fillStyle = '#8b93a3'; ctx.font = font(500, 20);
    ctx.fillText(POWER_ZONES.map((z) => `Z${z.zone} ${z.name}`).join(' · '), P, zy + 96);
  }
}

export function shareFilename(ride) {
  const name = ride.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ride';
  return `Intentio-${name}.png`;
}
