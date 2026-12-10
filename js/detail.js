// Post-ride summary screen: stats, power/HR graph, time in zones, lap table.
import { drawLive } from './chart.js?v=1796907567';
import { formatTime, kcalFromKj } from './workouts.js?v=1796907567';
import { timeInPowerZones, lapStats, POWER_ZONES, getCourse, listRidesFull } from './rides.js?v=1796907567';
import { HR_ZONES, timeInZones, hrZoneRanges } from './zones.js?v=1796907567';
import { distanceText, elevText } from './profile.js?v=1796907567';
import { detectClimbs } from './race.js?v=1796907567';
import { hrDrift } from './drift.js?v=1796907567';
import { targetCompliance, climbEfforts } from './review.js?v=1796907567';
import { createCourseView, hasCoordinates } from './courseview.js?v=1796907567';
import { drawShareImage, shareFilename } from './shareimage.js?v=1796907567';
import { courseSegments, segmentBoard, segmentResult, segmentTime } from './segments.js?v=1796907567';
import { checkFtp, dismissFtp } from './progressview.js?v=1796907567';
import { METHOD_LABEL } from './ftpdetect.js?v=1796907567';
import { renderRideSpeeds } from './aeroview.js?v=1796907567';
import { drawMomentImage, momentText, momentFilename } from './moments.js?v=1796907735';
import { getPhotos } from './rides.js?v=1796907735';

const $ = (id) => document.getElementById(id);

function zoneBar(el, seconds, names, prefix) {
  el.innerHTML = '';
  const total = seconds.reduce((a, b) => a + b, 0);
  if (!total) { el.innerHTML = '<span class="muted small-text">No data</span>'; return; }
  seconds.forEach((sec, i) => {
    if (!sec) return;
    const seg = document.createElement('span');
    seg.className = `z ${prefix}${i + 1}`;
    seg.style.flex = String(sec);
    seg.title = `${prefix.toUpperCase()}${i + 1} ${names[i]}: ${formatTime(sec)}`;
    if (sec / total > 0.07) seg.textContent = `${i + 1} · ${Math.round((sec / total) * 100)}%`;
    el.appendChild(seg);
  });
}

function zoneTable(el, seconds, names) {
  el.innerHTML = names.map((n, i) => seconds[i]
    ? `<span><b>Z${i + 1}</b> ${n} ${formatTime(seconds[i])}</span>` : '').join('');
}

let current = null;

// Ride pictures to share: the summary image plus the best-moment photos, shown big
// so each can be long-pressed into Photos, with thumbnails to flip between them,
// the system share sheet where the browser has one, and a Save link.
let sheetUrls = [];
const toBlob = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q));

function summaryItem(ride, profile) {
  const canvas = document.createElement('canvas');
  drawShareImage(canvas, ride, profile);
  return toBlob(canvas, 'image/png').then((blob) => blob && { blob, name: shareFilename(ride), alt: 'Ride summary image', label: '📊 Summary' });
}

async function openShare(ride, profile, start = 0) {
  const summary = await summaryItem(ride, profile);
  const items = [summary, ...(momentItems.rideId === ride.id ? momentItems.items : [])].filter(Boolean);
  if (!items.length) return;
  for (const u of sheetUrls) URL.revokeObjectURL(u);
  sheetUrls = items.map((it) => URL.createObjectURL(it.blob));
  const files = items.map((it) => new File([it.blob], it.name, { type: it.blob.type }));
  const show = (i) => {
    $('share-img').src = sheetUrls[i];
    $('share-img').alt = items[i].alt;
    $('share-save').href = sheetUrls[i];
    $('share-save').download = items[i].name;
    const canShare = !!navigator.canShare?.({ files: [files[i]] });
    $('share-go').hidden = !canShare;
    $('share-go').onclick = () => navigator.share({ files: [files[i]], title: ride.name }).catch(() => {});
    for (const [k, b] of [...$('share-thumbs').children].entries()) b.classList.toggle('on', k === i);
  };
  $('share-thumbs').hidden = items.length < 2;
  $('share-thumbs').innerHTML = '';
  items.forEach((it, i) => {
    const b = document.createElement('button');
    b.className = 'share-thumb';
    b.innerHTML = `<img alt=""><span></span>`;
    b.querySelector('img').src = sheetUrls[i];
    b.querySelector('span').textContent = it.label;
    b.addEventListener('click', () => show(i));
    $('share-thumbs').append(b);
  });
  // Everything at once (e.g. into a Strava post), where the browser can share several files.
  const canShareAll = items.length > 1 && !!navigator.canShare?.({ files });
  $('share-all').hidden = !canShareAll;
  $('share-all').onclick = () => navigator.share({ files, title: ride.name }).catch(() => {});
  $('share-close').onclick = () => { $('share-sheet').hidden = true; };
  $('share-sheet').onclick = (e) => { if (e.target === $('share-sheet')) $('share-sheet').hidden = true; };
  show(Math.min(start, items.length - 1));
  $('share-sheet').hidden = false;
}

// Best moments (see moments.js): the photos this device took, with the numbers drawn on.
let momentItems = { rideId: null, items: [] };
async function renderMoments(ride, profile) {
  const box = $('rd-moments'), row = $('rd-moment-row');
  for (const it of momentItems.items) URL.revokeObjectURL(it.url);
  momentItems = { rideId: ride.id, items: [] };
  box.hidden = true; row.innerHTML = '';
  if (!ride.moments?.length) return;
  const photos = await getPhotos(ride.id).catch(() => ({}));
  const items = [];
  for (const m of ride.moments) {
    if (!photos[m.kind]) continue;
    try {
      const img = await loadImage(photos[m.kind]);
      const canvas = document.createElement('canvas');
      drawMomentImage(canvas, img, m, ride, profile);
      const blob = await toBlob(canvas, 'image/jpeg', 0.9);
      const t = momentText(m, { units: profile.units, weight: profile.weight });
      if (blob) items.push({ blob, url: URL.createObjectURL(blob), name: momentFilename(ride, m.kind), alt: `${t.label}: ${t.value}`, label: `${t.icon} ${t.label}`, value: t.value });
    } catch (err) { console.warn('Moment photo', err); }
  }
  if (current?.ride !== ride) { for (const it of items) URL.revokeObjectURL(it.url); return; }
  momentItems = { rideId: ride.id, items };
  if (!items.length) return;
  items.forEach((it, i) => {
    const b = document.createElement('button');
    b.className = 'rd-moment';
    b.innerHTML = '<img alt="">'; // the numbers are already on the picture
    b.querySelector('img').src = it.url;
    b.querySelector('img').alt = it.alt;
    b.setAttribute('aria-label', it.alt);
    b.addEventListener('click', () => openShare(ride, profile, i + 1));
    row.append(b);
  });
  box.hidden = false;
}

function loadImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Bad photo')); };
    img.src = url;
  });
}

// ride: a saved ride (with samples). opts: { note, profile, onExport }
export function showRideDetail(ride, { note = '', profile = {}, onExport, onSetFtp, detectFtp = false, onRideRoute } = {}) {
  current = { ride, profile };
  const s = ride.summary;
  const ftp = ride.ftp || profile.ftp || 200;
  document.body.classList.add('detail');
  $('ride-detail').hidden = false;
  $('rd-name').textContent = ride.name;
  $('rd-date').textContent = new Date(ride.startedAt).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  if (!note && ride.source === 'garmin') {
    note = `Imported from Garmin · ${ride.indoor ? 'indoor' : 'outdoor'} ride.`;
    if (ride.streamHere === false) note += ' The second-by-second graphs are on the device you imported it on.';
    if (ride.summary?.tssFromHr) note += ' TSS estimated from heart rate (no power meter).';
  }
  $('rd-note').textContent = note;
  const routeBtn = $('rd-course');
  routeBtn.hidden = !(onRideRoute && !ride.indoor && ride.track?.length > 20);
  routeBtn.disabled = false;
  routeBtn.textContent = 'Ride this route';
  routeBtn.onclick = async () => {
    routeBtn.disabled = true;
    try {
      const c = await onRideRoute(ride);
      routeBtn.textContent = 'Added to your courses';
      $('rd-note').textContent = `“${c.name}” is in Ride › Course now: ${distanceText(c.distance / 1000, profile.units)}, ${elevText(c.gain, profile.units)} of climbing.`;
    } catch (err) {
      routeBtn.disabled = false;
      $('rd-note').textContent = `Couldn't make a course from this ride: ${err.message}`;
    }
  };
  const t = ride.ftpTest;
  const box = $('rd-ftp');
  box.hidden = !t;
  if (t) {
    box.innerHTML = '';
    const text = document.createElement('div');
    const diff = t.ftp - t.previous;
    text.innerHTML = `<div class="stat-k">Ramp test result</div><div class="rd-ftp-v">FTP ${t.ftp} W</div>`;
    const sub = document.createElement('div'); sub.className = 'muted small-text';
    sub.textContent = `Best minute ${t.best1} W × 75%. ${diff === 0 ? 'Same as before.' : `${diff > 0 ? 'Up' : 'Down'} ${Math.abs(diff)} W from ${t.previous} W.`}`;
    text.append(sub);
    box.append(text);
    if (onSetFtp && (profile.ftp ?? t.previous) !== t.ftp) {
      const b = document.createElement('button');
      b.textContent = `Use ${t.ftp} W`;
      b.addEventListener('click', () => { onSetFtp(t.ftp); b.disabled = true; b.textContent = `FTP set to ${t.ftp} W, zones updated`; });
      box.append(b);
    }
  }
  $('rd-ftp-auto').hidden = true;
  if (detectFtp && !t && onSetFtp) showFtpDetection(ride, onSetFtp);
  const tiles = [
    ['Time', formatTime(s.duration)],
    ['Distance', s.distanceKm ? distanceText(s.distanceKm, profile.units) : undefined],
    ['Climbed', ride.ascent ? elevText(ride.ascent, profile.units) : undefined],
    ['Avg power', s.avgPower && `${s.avgPower} W`],
    ['Norm. power', s.normalizedPower && `${s.normalizedPower} W`],
    ['Max power', s.maxPower && `${s.maxPower} W`],
    ['Avg HR', s.avgHeartRate && `${s.avgHeartRate} bpm`],
    ['Max HR', s.maxHeartRate && `${s.maxHeartRate} bpm`],
    ['Avg cadence', s.avgCadence && `${s.avgCadence} rpm`],
    ['Calories', s.kilojoules ? `${s.kcal ?? kcalFromKj(s.kilojoules)} kcal` : undefined],
    ['Energy', `${s.kilojoules} kJ`],
    ['TSS', s.tss],
    ['Intensity', s.normalizedPower && (s.normalizedPower / ftp).toFixed(2)],
    ['Efficiency', s.hrEfficiency && s.hrEfficiency.ef.toFixed(2)],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');
  $('rd-stats').innerHTML = tiles.map(([k, v]) => `<div class="stat"><div class="stat-v">${v}</div><div class="stat-k">${k}</div></div>`).join('');

  const pz = timeInPowerZones(ride.samples, ftp);
  zoneBar($('rd-power-zones'), pz, POWER_ZONES.map((z) => z.name), 'p');
  zoneTable($('rd-power-zones-list'), pz, POWER_ZONES.map((z) => z.name));
  const hz = hrZoneRanges(profile) && ride.samples.length ? timeInZones(ride.samples, profile) : s.timeInZones;
  $('rd-hr-block').hidden = !hz;
  if (hz) {
    zoneBar($('rd-hr-zones'), hz, HR_ZONES.map((z) => z.name), 'z');
    zoneTable($('rd-hr-zones-list'), hz, HR_ZONES.map((z) => z.name));
  }

  $('rd-laps').hidden = !ride.samples.length;
  const lapRanges = ride.laps ?? [{ startIndex: 0, endIndex: ride.samples.length - 1 }];
  const held = (l) => { const c = targetCompliance(ride.samples, { from: lapRanges[l.index - 1].startIndex, to: lapRanges[l.index - 1].endIndex }); return c ? `${c.inside}%` : '–'; };
  const laps = lapStats(ride.samples, ride.laps ?? [{ startIndex: 0, endIndex: ride.samples.length - 1 }]);
  $('rd-laps').innerHTML = `<thead><tr><th>#</th><th>Interval</th><th>Time</th><th>Target</th><th>Power</th><th>Held</th><th>HR</th><th>Cadence</th></tr></thead><tbody>${
    laps.map((l) => `<tr><td>${l.index}</td><td>${(ride.lapLabels?.[l.index - 1] ?? `Lap ${l.index}`).replace(/</g, '&lt;')}</td><td>${formatTime(l.duration)}</td>`
      + `<td>${l.avgTarget ? `${l.avgTarget} W` : '–'}</td><td>${l.avgPower ?? '–'}${l.avgPower ? ' W' : ''}</td><td>${held(l)}</td>`
      + `<td>${l.avgHeartRate ?? '–'}</td><td>${l.avgCadence ?? '–'}</td></tr>`).join('')}</tbody>`;

  $('rd-share').hidden = !(ride.samples?.length > 1);
  $('rd-share').onclick = () => openShare(ride, profile);
  renderMoments(ride, profile);
  $('rd-export').hidden = !onExport;
  $('rd-export').onclick = () => onExport?.(ride);
  renderTarget(ride);
  renderDrift(ride);
  renderRideSpeeds($('rd-speeds'), ride, profile);
  setupReview(ride, profile);
  drawChart();
  window.scrollTo({ top: 0 });
}

function drawChart() {
  if (!current || $('ride-detail').hidden) return;
  const { ride, profile } = current;
  const samples = ride.samples.map((x) => ({ at: x.at, power: x.power, heartRate: x.heartRate, target: x.target }));
  if (samples.length < 2) return;
  const first = samples[0].at, last = samples[samples.length - 1].at;
  drawLive($('rd-chart'), samples, { ftp: ride.ftp || profile.ftp, maxHr: profile.maxHr, windowSec: Math.max(60, (last - first) / 1000), now: last });
}
window.addEventListener('resize', drawChart);

export function hideRideDetail() {
  stopReview();
  $('ride-detail').hidden = true;
  document.body.classList.remove('detail');
  current = null;
}

// ── Ride review ──────────────────────────────────────────────────────────────

const esc = (t) => String(t).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function renderTarget(ride) {
  const box = $('rd-target');
  const c = targetCompliance(ride.samples);
  box.hidden = !c;
  if (!c) return;
  const verdict = c.inside >= 80 ? 'Nicely held.' : c.under > c.over ? 'Mostly under target.' : c.over > c.under ? 'Mostly over target.' : 'A bit up and down.';
  box.innerHTML = `<div class="stat-k">Targets held (±5%)</div><div class="big">${c.inside}%</div>`
    + `<div class="rd-hold"><span class="in" style="flex:${c.inside}"></span><span class="under" style="flex:${c.under}"></span><span class="over" style="flex:${c.over}"></span></div>`
    + `<div class="muted small-text">${c.inside}% on target · ${c.under}% under · ${c.over}% over, across ${formatTime(c.seconds)} with a target. ${verdict}</div>`;
}

function renderDrift(ride) {
  const box = $('rd-drift');
  const hasHr = ride.samples.some((s) => s.heartRate > 0);
  const d = hasHr ? hrDrift(ride.samples) : null;
  box.hidden = !hasHr || ride.samples.length < 20 * 60;
  box.className = `rd-card${d ? ` ${d.verdict.level}` : ''}`;
  if (box.hidden) return;
  if (!d) {
    box.innerHTML = '<div class="stat-k">Heart rate drift</div><div class="muted small-text">Needs 40+ minutes of steady riding after a 10 minute warm-up to measure. Try the HR drift test workout.</div>';
    return;
  }
  const sign = d.decoupling > 0 ? '+' : '';
  box.innerHTML = `<div class="stat-k">Heart rate drift · ${d.minutes} min steady at ${d.avgPower} W</div><div class="big">${sign}${d.decoupling}%</div>`
    + `<div class="small-text">${esc(d.verdict.text)}.</div>`
    + `<div class="muted small-text">First half ${d.first.power} W at ${d.first.hr} bpm, second half ${d.second.power} W at ${d.second.hr} bpm. Under 5% is the usual sign of solid aerobic fitness (Joe Friel's Pw:HR).</div>`;
}

let review = null;

function stopReview() {
  if (!review) return;
  cancelAnimationFrame(review.raf);
  review.view?.destroy();
  review = null;
  $('rd-map').hidden = true;
  $('rd-map').innerHTML = '';
  $('rd-cursor').hidden = true;
  $('rd-climb-bands').innerHTML = '';
}

async function setupReview(ride, profile) {
  stopReview();
  const samples = ride.samples;
  const n = samples.length;
  $('rd-review').hidden = n < 60;
  $('rd-climbs-wrap').hidden = true;
  $('rd-segments').hidden = true;
  if (n < 60) return;
  const r = review = { i: 0, playing: false, raf: 0, speed: 30, view: null, course: null };
  const scrub = $('rd-scrub');
  scrub.max = String(n - 1);
  scrub.value = '0';
  const SPEEDS = [10, 30, 60, 120];
  $('rd-speed').textContent = `${r.speed}×`;
  $('rd-play').textContent = '▶';

  const show = (i, fromScrub = false) => {
    r.i = Math.max(0, Math.min(n - 1, i));
    const s = samples[Math.round(r.i)];
    if (!fromScrub) scrub.value = String(Math.round(r.i));
    const cur = $('rd-cursor');
    cur.hidden = false;
    cur.style.left = `${(r.i / (n - 1)) * 100}%`;
    const bits = [formatTime(Math.round(r.i))];
    if (s.distance != null) bits.push(distanceText(s.distance / 1000, profile.units));
    if (s.power != null) bits.push(`${Math.round(s.power)} W`);
    if (s.heartRate) bits.push(`${Math.round(s.heartRate)} bpm`);
    if (s.cadence) bits.push(`${Math.round(s.cadence)} rpm`);
    $('rd-at').textContent = bits.join(' · ');
    if (r.view && s.distance != null) r.view.update(s.distance, 0);
  };
  scrub.oninput = () => { show(Number(scrub.value), true); };
  $('rd-speed').onclick = () => { r.speed = SPEEDS[(SPEEDS.indexOf(r.speed) + 1) % SPEEDS.length]; $('rd-speed').textContent = `${r.speed}×`; };
  let last = 0;
  const step = (now) => {
    if (review !== r || !r.playing) return;
    const dt = last ? (now - last) / 1000 : 0; last = now;
    let i = r.i + dt * r.speed;
    if (i >= n - 1) { i = n - 1; r.playing = false; $('rd-play').textContent = '▶'; }
    show(i);
    if (r.playing) r.raf = requestAnimationFrame(step);
  };
  $('rd-play').onclick = () => {
    r.playing = !r.playing;
    $('rd-play').textContent = r.playing ? '❚❚' : '▶';
    if (r.playing) { if (r.i >= n - 1) r.i = 0; last = 0; r.raf = requestAnimationFrame(step); }
  };
  r.show = show;
  show(0);

  // Course rides: climbs and a map replay.
  if (!ride.course) return;
  const course = await getCourse(ride.course).catch(() => null);
  if (review !== r || !course) return;
  r.course = course;
  const climbs = detectClimbs(course);
  const efforts = climbEfforts(samples, climbs).filter((e) => e.seconds);
  renderClimbs(efforts, profile, r);
  renderSegments(ride, course, climbs, efforts, r).catch((err) => console.warn('Segments', err));
  if (hasCoordinates(course)) {
    const el = $('rd-map');
    el.hidden = false;
    try {
      r.view = createCourseView(el, course, { mode: 'map', base: profile.mapBase ?? 'satellite', zoom: { map: 14.5 } });
      await r.view.ready;
      if (review !== r) return;
      r.view.resize();
      show(r.i);
    } catch { el.hidden = true; }
  }
}

function renderClimbs(efforts, profile, r) {
  const bands = $('rd-climb-bands');
  const n = r ? Math.max(1, Number($('rd-scrub').max)) : 1;
  bands.innerHTML = efforts.map((e, k) => `<div class="rd-band" style="left:${(e.startIndex / n) * 100}%;width:${((e.endIndex - e.startIndex) / n) * 100}%"><span>C${k + 1}</span></div>`).join('');
  $('rd-climbs-wrap').hidden = !efforts.length;
  if (!efforts.length) return;
  const vam = profile.units === 'mi' ? (e) => `${Math.round(e.vam * 3.28084).toLocaleString()} ft/h` : (e) => `${e.vam.toLocaleString()} m/h`;
  $('rd-climbs').innerHTML = `<thead><tr><th>#</th><th>Climb</th><th>Time</th><th>Power</th><th>Target</th><th>HR</th><th>Climb rate</th></tr></thead><tbody>${
    efforts.map((e, k) => `<tr data-i="${e.startIndex}"><td>C${k + 1}</td><td>${distanceText(e.climb.length / 1000, profile.units)} at ${e.climb.avgGrade.toFixed(1)}%${e.ridden ? '' : ' (part)'}</td>`
      + `<td>${formatTime(e.seconds)}</td><td>${e.avgPower} W</td><td>${e.avgTarget ? `${e.avgTarget} W` : '–'}</td>`
      + `<td>${e.avgHeartRate ?? '–'}${e.maxHeartRate ? ` <span class="muted">(max ${e.maxHeartRate})</span>` : ''}</td><td>${vam(e)}</td></tr>`).join('')}</tbody>`;
  $('rd-climbs').querySelectorAll('tr[data-i]').forEach((tr) => tr.addEventListener('click', () => {
    if (!review) return;
    review.show(Number(tr.dataset.i));
    $('rd-review').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

// ── Automatic FTP detection after a ride ─────────────────────────────────────

async function showFtpDetection(ride, onSetFtp) {
  const { suggestion: sug } = await checkFtp().catch(() => ({}));
  if (!sug || sug.source.rideId !== ride.id || current?.ride !== ride) return;
  const box = $('rd-ftp-auto');
  box.hidden = false;
  box.innerHTML = `<div><div class="stat-k">New FTP detected</div><div class="rd-ftp-v">${sug.ftp} W <span class="ftp-up">+${sug.gain}</span></div>`
    + `<div class="muted small-text">${esc(METHOD_LABEL[sug.method])}: ${esc(sug.detail)} on this ride. Up from ${sug.from} W.</div></div>`;
  const btns = document.createElement('span'); btns.className = 'row-gap';
  const yes = document.createElement('button'); yes.textContent = `Use ${sug.ftp} W`;
  yes.addEventListener('click', () => { onSetFtp(sug.ftp); yes.disabled = true; no.hidden = true; yes.textContent = `FTP set to ${sug.ftp} W, zones updated`; });
  const no = document.createElement('button'); no.className = 'secondary'; no.textContent = 'Not now';
  no.addEventListener('click', () => { dismissFtp(sug.ftp); box.hidden = true; });
  btns.append(yes, no); box.append(btns);
}

// ── Segment PBs on course rides ──────────────────────────────────────────────

const signed = (sec) => `${sec < 0 ? '−' : '+'}${formatTime(Math.round(Math.abs(sec)))}`;
const ordinal = (n) => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };

/** "🏆 PB −0:12", "First time", or "+0:08 · 2nd of 5". */
export function resultText(res, others) {
  if (!others.length) return '<span class="muted">First time</span>';
  if (res.pb) return `<span class="seg-pb">🏆 PB ${signed(res.delta)}</span>`;
  return `<span class="seg-slower">${signed(res.delta)}</span> <span class="muted">· ${ordinal(res.rank)} of ${res.of}</span>`;
}

async function renderSegments(ride, course, climbs, efforts, r) {
  const rides = await listRidesFull();
  if (review !== r) return;
  const segs = courseSegments(course, climbs);
  const board = segmentBoard(rides, course, segs, { exclude: ride.id });
  const ridden = new Map(efforts.map((e) => [e.climb.index, e]));
  // PB column on the climbs table.
  const table = $('rd-climbs');
  const head = table.querySelector('thead tr');
  if (head && ridden.size) {
    head.insertAdjacentHTML('beforeend', '<th>vs your best</th>');
    table.querySelectorAll('tbody tr').forEach((tr, k) => {
      const e = efforts[k];
      const seg = segs.find((sg) => sg.kind === 'climb' && sg.climb.index === e.climb.index);
      const secs = e.ridden ? segmentTime(ride.samples, seg) : null;
      const others = board[seg.id];
      let cell = '–';
      if (secs) {
        cell = resultText(segmentResult(secs, others), others);
        const best = others[0];
        if (best && best.difficulty !== undefined && ride.difficulty !== undefined && Math.abs(best.difficulty - ride.difficulty) > 0.04) cell += ` <span class="muted">(best at ${Math.round(best.difficulty * 100)}%)</span>`;
      }
      tr.insertAdjacentHTML('beforeend', `<td>${cell}</td>`);
    });
  }
  // Full course and a PB count.
  const full = segs.find((sg) => sg.kind === 'course');
  const fullSecs = segmentTime(ride.samples, full);
  const bits = [];
  if (fullSecs) {
    const others = board[full.id];
    const res = segmentResult(fullSecs, others);
    bits.push(`<b>Full course</b> ${formatTime(Math.round(fullSecs))} · ${resultText(res, others)}`);
  }
  const pbs = segs.filter((sg) => sg.kind === 'climb').filter((sg) => {
    const secs = segmentTime(ride.samples, sg);
    return secs && board[sg.id].length && secs < board[sg.id][0].seconds;
  }).length;
  if (pbs) bits.push(`<span class="seg-pb">${pbs} climb PB${pbs === 1 ? '' : 's'} 🏆</span>`);
  const note = $('rd-segments');
  note.hidden = !bits.length;
  note.innerHTML = bits.join(' · ');
}
