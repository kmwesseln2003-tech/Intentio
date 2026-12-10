// Best moments of a ride, Zwift-style: while you ride in the 3D World, the view is
// photographed each time you set a new best (peak 5 s power, top speed, steepest
// climb) and as you cross the finish. The picture is just the 3D world; the numbers
// are drawn on top when it is shown, so they follow your units.
// The photos stay on the device that took them (IndexedDB 'photos', never synced);
// ride.moments (small) syncs, and a moment without its photo is simply not shown.
import { formatTime } from './workouts.js?v=1796907735';
import { speedText, speedUnit, distanceText } from './profile.js?v=1796907735';
const speedLabel = (kmh, units) => `${speedText(kmh, units)} ${speedUnit(units)}`;

export const MOMENT_KINDS = {
  power: { label: 'Peak power', icon: '⚡', color: '#facc15' },
  speed: { label: 'Top speed', icon: '💨', color: '#38bdf8' },
  climb: { label: 'Steepest climb', icon: '⛰️', color: '#fb7185' },
  finish: { label: 'Finish', icon: '🏁', color: '#34d399' },
};
const ORDER = ['power', 'speed', 'climb', 'finish'];

// A new best is only photographed again once it beats the last photo by this much,
// so a long ramp (every step a new best) doesn't take a picture every second.
const MARGIN = { power: (v) => Math.max(8, v * 0.03), speed: () => 1, climb: () => 0.5 };
const WARMUP_S = 30; // no peak-power or top-speed photos in the first 30 s

/**
 * Follows a ride second by second and asks the view for photos at the best moments.
 * getView() returns the World view on screen (or null); it needs snapshot().
 * Use options.kinds to choose which bests count (e.g. no 'climb' in an ERG workout).
 */
export function createMomentTracker(getView, { kinds = ['power', 'speed', 'climb'] } = {}) {
  const best = {};      // kind → moment { kind, value, t, stats }
  const shotAt = {};    // kind → value at the last photo
  const photos = {};    // kind → Blob
  const busy = new Set();
  const inflight = new Set();
  const last5 = [];

  function shoot(kind, moment) {
    const view = getView();
    if (!view?.snapshot || busy.has(kind)) return null;
    busy.add(kind);
    const p = view.snapshot().then((blob) => {
      if (!blob) return;
      photos[kind] = blob; shotAt[kind] = moment.value;
      // A higher best may have come in while the photo was taken: keep its number.
      best[kind] = { ...(best[kind]?.value > moment.value ? best[kind] : moment), photo: true };
    }).catch(() => {}).finally(() => { busy.delete(kind); inflight.delete(p); });
    inflight.add(p);
    return p;
  }

  function offer(kind, value, t, stats) {
    if (!kinds.includes(kind) || !(value > 0)) return;
    const prev = best[kind];
    if (prev && value <= prev.value) return;
    const moment = { kind, value: round(kind, value), t, stats };
    // Keep the true best number; the photo is retaken only for a clear improvement.
    best[kind] = { ...moment, photo: prev?.photo ?? false };
    if (shotAt[kind] === undefined || value >= shotAt[kind] + MARGIN[kind](shotAt[kind])) shoot(kind, moment);
  }

  return {
    /** Once a second while riding. t: seconds ridden. grade in %, speed in km/h, distance in m. */
    sample({ t, power, speed, heartRate, cadence, grade, distance, moving = true }) {
      if (!moving) { last5.length = 0; return; }
      last5.push(power ?? 0); if (last5.length > 5) last5.shift();
      const r1 = (v) => (v == null ? null : Math.round(v * 10) / 10);
      const stats = { power: power == null ? null : Math.round(power), speed: r1(speed), heartRate: heartRate ?? null, cadence: cadence == null ? null : Math.round(cadence), grade: r1(grade), distance: distance == null ? null : Math.round(distance) };
      if (t >= WARMUP_S && last5.length === 5) offer('power', last5.reduce((a, b) => a + b, 0) / 5, t, stats);
      if (t >= WARMUP_S && speed > 5) offer('speed', speed, t, stats);
      // A climb counts while you're actually on it and pushing.
      if (grade >= 2 && speed > 3 && (power ?? 0) > 0) offer('climb', grade, t, stats);
    },
    /** A photo as you cross the line (course complete, race finished). title: e.g. "P2 of 6". */
    finish({ t, title, stats = {} }) {
      return shoot('finish', { kind: 'finish', value: 1, title, t, stats });
    },
    /** Wait for any photo still being taken, then hand over what was caught. */
    async result() {
      await Promise.all([...inflight]);
      const moments = ORDER.map((k) => best[k]).filter((m) => m?.photo && photos[m.kind]).map(({ photo, ...m }) => m);
      return { moments, photos: Object.fromEntries(moments.map((m) => [m.kind, photos[m.kind]])) };
    },
  };
}

function round(kind, v) {
  return kind === 'power' ? Math.round(v) : Math.round(v * 10) / 10;
}

/** The headline of a moment: big value and a smaller line under it. */
export function momentText(m, { units = 'mi', weight = null } = {}) {
  const k = MOMENT_KINDS[m.kind] ?? MOMENT_KINDS.finish;
  const at = `at ${formatTime(m.t ?? 0)}`;
  if (m.kind === 'power') return { ...k, value: `${m.value} W`, sub: `best 5 s${weight ? ` · ${(m.value / weight).toFixed(1)} W/kg` : ''} · ${at}` };
  if (m.kind === 'speed') return { ...k, value: speedLabel(m.value, units), sub: at };
  if (m.kind === 'climb') return { ...k, value: `${m.value.toFixed(1)}%`, sub: `${m.stats?.power != null ? `at ${Math.round(m.stats.power)} W · ` : ''}${at}` };
  return { ...k, value: m.title || 'Finished', sub: formatTime(m.t ?? 0) };
}

const font = (w, px) => `${w} ${px}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

/**
 * The shareable picture: the 3D photo with the moment's numbers on it.
 * img: a loaded <img> or ImageBitmap of the photo.
 */
export function drawMomentImage(canvas, img, m, ride, profile = {}) {
  const W = 1600, H = Math.round(W * (img.height / img.width)) || 1000;
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, W, H);
  const units = profile.units ?? 'mi';
  const t = momentText(m, { units, weight: profile.weight });
  const P = 48;

  // Shade the top and bottom so the text reads on any sky or road.
  let g = ctx.createLinearGradient(0, 0, 0, 190);
  g.addColorStop(0, 'rgba(5,8,14,0.72)'); g.addColorStop(1, 'rgba(5,8,14,0)');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, 190);
  g = ctx.createLinearGradient(0, H - 380, 0, H);
  g.addColorStop(0, 'rgba(5,8,14,0)'); g.addColorStop(1, 'rgba(5,8,14,0.85)');
  ctx.fillStyle = g; ctx.fillRect(0, H - 380, W, 380);

  // Top: brand, ride name and date.
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#3b82f6'; ctx.font = font(800, 30); ctx.fillText('INTENTIO', P, 70);
  ctx.fillStyle = '#f2f4f8'; ctx.font = font(700, 40);
  ctx.fillText(fit(ctx, ride.name ?? '', W * 0.62), P, 122);
  ctx.textAlign = 'right'; ctx.fillStyle = 'rgba(242,244,248,0.8)'; ctx.font = font(500, 28);
  ctx.fillText(new Date(ride.startedAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }), W - P, 70);
  ctx.textAlign = 'left';

  // Bottom left: the moment.
  const by = H - 230;
  ctx.font = font(800, 30);
  const tag = `${t.icon}  ${t.label.toUpperCase()}`;
  const tw = ctx.measureText(tag).width + 44;
  ctx.fillStyle = t.color; roundRect(ctx, P, by - 44, tw, 58, 29); ctx.fill();
  ctx.fillStyle = '#0b0e14'; ctx.fillText(tag, P + 22, by - 4);
  ctx.fillStyle = '#ffffff'; ctx.font = font(900, 132);
  ctx.shadowColor = 'rgba(0,0,0,0.5)'; ctx.shadowBlur = 18;
  ctx.fillText(fit(ctx, t.value, W - 2 * P), P - 4, by + 128);
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(242,244,248,0.85)'; ctx.font = font(600, 32);
  ctx.fillText(t.sub, P, by + 182);

  // Bottom right: what else was going on at that second.
  const s = m.stats ?? {};
  const chips = [
    m.kind !== 'power' && s.power != null ? ['⚡', `${Math.round(s.power)} W`] : null,
    m.kind !== 'speed' && s.speed != null ? ['💨', speedLabel(s.speed, units)] : null,
    s.heartRate ? ['❤️', `${s.heartRate} bpm`] : null,
    s.cadence ? ['🔄', `${Math.round(s.cadence)} rpm`] : null,
    m.kind !== 'climb' && s.grade != null && Math.abs(s.grade) >= 0.5 ? ['⛰️', `${s.grade.toFixed(1)}%`] : null,
    s.distance ? ['📍', distanceText(s.distance / 1000, units)] : null,
  ].filter(Boolean).slice(0, 4);
  ctx.font = font(700, 30); ctx.textAlign = 'right';
  let cy = H - P - 4 - (chips.length - 1) * 58;
  for (const [icon, text] of chips) {
    const label = `${icon} ${text}`;
    const w = ctx.measureText(label).width + 36;
    ctx.fillStyle = 'rgba(11,14,20,0.6)'; roundRect(ctx, W - P - w, cy - 38, w, 52, 14); ctx.fill();
    ctx.fillStyle = '#f2f4f8'; ctx.fillText(label, W - P - 18, cy);
    cy += 58;
  }
  ctx.textAlign = 'left';
}

function fit(ctx, text, maxWidth) {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > maxWidth) s = s.slice(0, -1);
  return `${s}…`;
}

export function momentFilename(ride, kind) {
  const name = (ride.name ?? '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'ride';
  return `Intentio-${name}-${kind}.jpg`;
}
