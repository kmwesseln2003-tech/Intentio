import { TEST } from './env.js?v=1796909026'; // must stay first: sets up test-app storage before anything reads it
import { setupSync } from './sync.js?v=1796909026'; // first: it watches settings changes from the start
import { setupTestMode } from './testmode.js?v=1796909026';
import { Trainer, HeartRateMonitor, bluetoothAvailable, describeError, SERVICES } from './devices.js?v=1796909026';
import { clampTarget } from './control.js?v=1796909026';
import { setupPlayer, rideFromCheckpoint } from './player.js?v=1796909026';
import { renderProgress } from './progressview.js?v=1796909026';
import { setupBackup } from './backup.js?v=1796909026';
import { renderHistory, exportFit } from './history.js?v=1796909026';
import { hrZone, HR_ZONES } from './zones.js?v=1796909026';
import { VirtualBike } from './speed.js?v=1796909026';
import { PowerLog, cleanPower, cleanCadence } from './parsers.js?v=1796909026';
import { loadProfile, saveProfile, speedText, speedUnit, LB_PER_KG, systemMass } from './profile.js?v=1796909026';
import { drawLive, zoneColor } from './chart.js?v=1796909026';
import { setupCourses } from './courses.js?v=1796909026';
import { showRideDetail, hideRideDetail } from './detail.js?v=1796909026';
import { store, currentUser } from './users.js?v=1796909026';
import { loadCheckpoint, clearCheckpoint, checkpointNow } from './recovery.js?v=1796909026';
import { saveRide, saveCourse } from './rides.js?v=1796909026';
import { setupGarminImport } from './garminimport.js?v=1796909026';
import { trackPoints } from './garmin.js?v=1796909026';
import { buildCourse } from './course.js?v=1796909026';
import { formatTime } from './workouts.js?v=1796909026';
import { animateNumber, showEnergy, confirmEnd } from './ui.js?v=1796909026';
import { setupRiders } from './riders.js?v=1796909026';
import { setupAeroSettings } from './aeroview.js?v=1796909026';
import { virtualRoad, trainerRoad, loadAero } from './aero.js?v=1796909026';
import { GFX, GFX_KEY, GFX_FPS_KEY } from './worldview.js?v=1796909026';
import { lastCalibration, recordCalibration, remindEvery, setRemindEvery, calibrationDue, WarmTracker, agoText, EVERY_OPTIONS } from './calibration.js?v=1796909026';

let profile = loadProfile();
let lowCadenceSince = null;

const $ = (id) => document.getElementById(id);
const demo = new URLSearchParams(location.search).has('demo');

const latest = {};
let currentTarget = null;   // watts the trainer is holding, if any
const recentPower = [];     // [{ at, power }] for 3 s smoothing
const live = [];            // 1 Hz history for the live chart (last 10 min)

// Power display smoothing: 0 = instant (every Bluetooth update), else seconds.
let smoothSec = Number(store.get('intentio.smooth') ?? 0);
function smoothedPower() {
  const now = Date.now();
  const keep = Math.max(smoothSec * 1000, 1);
  while (recentPower.length > 1 && now - recentPower[0].at > keep) recentPower.shift();
  if (!recentPower.length) return undefined;
  return recentPower.reduce((a, r) => a + r.power, 0) / recentPower.length;
}

function colourPower(p) {
  const tile = document.querySelector('.metric.power');
  tile.classList.remove('on', 'low', 'high');
  const value = tile.querySelector('.value');
  value.style.color = '';
  if (p === undefined) return;
  if (!currentTarget) { if (p > 0) value.style.color = zoneColor(p / profile.ftp); return; }
  const ratio = p / currentTarget;
  tile.classList.add(ratio < 0.95 ? 'low' : ratio > 1.05 ? 'high' : 'on');
}

// Speed shown and used for distance is virtual road speed from your watts (see
// speed.js), on the flat or on the course / free-ride grade. The trainer's own
// flywheel speed is only used when there's no power.
const bike = new VirtualBike();
// Your CdA / tyres / air, if you picked a position for indoor speed. On a course the
// air density follows the course's altitude (thinner air up a mountain pass).
let roadGrade = 0, roadElev = null, lastPowerAt = 0;
let road = virtualRoad();
function updateRoad() {
  road = virtualRoad(loadAero(), roadElev);
  // The trainer's simulation gets the same tyres and aero, so the resistance you
  // feel matches the speed you see (takes effect with the next grade sent).
  erg.trainer?.setRoad?.(trainerRoad(road));
}
window.addEventListener('intentio:aero', updateRoad);
// Time-weighted power over the last second: what each 1 s ride sample records.
const powerLog = new PowerLog();
function show(data) {
  if (data.power !== undefined) {
    const p = cleanPower(data.power);
    if (p === undefined) { data = { ...data }; delete data.power; } else data = { ...data, power: p };
  }
  if (data.cadence !== undefined) {
    const c = cleanCadence(data.cadence);
    if (c === undefined) { data = { ...data }; delete data.cadence; } else data = { ...data, cadence: c };
  }
  if (data.power !== undefined) {
    const now = Date.now();
    const dt = lastPowerAt ? Math.min(5, (now - lastPowerAt) / 1000) : 0;
    lastPowerAt = now;
    powerLog.add(data.power, now);
    data = { ...data, speed: bike.update(data.power, dt, { grade: roadGrade, mass: systemMass(profile), ...road }) };
  } else if (data.speed !== undefined && Date.now() - lastPowerAt < 5000) {
    data = { ...data }; delete data.speed; // power is flowing: keep the virtual speed
  }
  Object.assign(latest, data);
  if (data.power !== undefined) {
    recentPower.push({ at: Date.now(), power: data.power });
    const p = smoothedPower();
    animateNumber($('power'), Math.round(p), { duration: smoothSec ? 400 : 250 });
    colourPower(p);
  }
  if (data.cadence !== undefined) animateNumber($('cadence'), Math.round(data.cadence));
  if (data.speed !== undefined) animateNumber($('speed'), Number(speedText(data.speed, profile.units)), { decimals: 1 });
  if (data.heartRate !== undefined && data.heartRate > 0) {
    animateNumber($('heartRate'), data.heartRate, { duration: 500 });
    const z = hrZone(data.heartRate, profile);
    $('hr-tile').dataset.zone = z ?? '';
    $('hr-zone').textContent = z ? `· Z${z} ${HR_ZONES[z - 1].name}` : '';
  }
  if (data.cadence !== undefined) checkManualCadence(data.cadence);
}

function statusHandler(kind) {
  return (state, detail) => {
    const el = $(`${kind}-status`);
    const btn = $(`${kind}-btn`);
    const labels = {
      connecting: `Connecting to ${detail}…`,
      reconnecting: `Reconnecting ${detail}…`,
      connected: `Connected: ${detail}`,
      disconnected: detail || 'Not connected',
    };
    el.textContent = labels[state] ?? state;
    el.className = `device-status ${state}`;
    $(`conn-${kind}`).className = `conn ${state}`;
    btn.textContent = state === 'connected' || state === 'reconnecting' ? 'Disconnect' : 'Connect';
    btn.classList.toggle('secondary', btn.textContent === 'Disconnect');
    btn.disabled = state === 'connecting';
    if (state === 'disconnected' && kind === 'hr') { animateNumber($('heartRate'), '--'); delete latest.heartRate; }
    if (state === 'disconnected' && kind === 'trainer') { ['power', 'cadence', 'speed'].forEach((k) => { animateNumber($(k), '--'); delete latest[k]; }); bike.reset(); powerLog.clear(); lastPowerAt = 0; }
  };
}

function wire(kind, device) {
  const setStatus = statusHandler(kind);
  $(`${kind}-btn`).addEventListener('click', async () => {
    if ($(`${kind}-btn`).textContent === 'Disconnect') { device.disconnect(); return; }
    try {
      await device.request();
      if (kind === 'trainer' && device.protocol) {
        $('trainer-status').textContent += ` (${device.protocol})`;
      }
      keepScreenOn();
    } catch (err) {
      // User closing the picker is not an error worth shouting about.
      const text = describeError(err);
      if (err?.name === 'NotFoundError' || /cancel/i.test(text)) { setStatus('disconnected'); return; }
      setStatus('error');
      $(`${kind}-status`).textContent = `Couldn't connect${device.stage ? ` (while ${device.stage})` : ''}: ${text}`;
      $(`${kind}-status`).className = 'device-status error';
    }
  });
}

let wakeLock = null;
async function keepScreenOn() {
  try { navigator.bluetooth?.setScreenDimEnabled?.(false); } catch { /* Bluefy only */ }
  try {
    if ('wakeLock' in navigator && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener('release', () => (wakeLock = null));
    }
  } catch { /* not supported; the screen may dim */ }
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wakeLock === null && document.querySelector('.device-status.connected')) keepScreenOn();
});

// ---- ERG mode ----
const erg = { trainer: null, on: false, range: { min: 0, max: 2000, step: 1 }, sendTimer: null };

function setErgEnabled(enabled) {
  $('erg-toggle').disabled = !enabled;
  document.querySelectorAll('.erg .step, #erg-target').forEach((el) => (el.disabled = !enabled));
}

function renderErg() {
  $('erg').classList.toggle('on', erg.on);
  $('erg-toggle').textContent = erg.on ? 'Turn off' : 'Turn on';
  $('erg-toggle').classList.toggle('secondary', !erg.on);
  $('power-target').textContent = erg.on ? `/ ${$('erg-target').value}` : '';
}

// Manual ERG: warn when cadence sags, before the trainer bogs you down.
function checkManualCadence(cadence) {
  if (!erg.on || document.body.classList.contains('running')) { lowCadenceSince = null; return; }
  if (cadence < 50) lowCadenceSince ??= Date.now(); else lowCadenceSince = null;
  const low = lowCadenceSince !== null && Date.now() - lowCadenceSince > 3000;
  $('erg-status').textContent = low ? 'Cadence low: spin up or shift to an easier gear' : `Holding ${$('erg-target').value} W`;
  $('erg-status').className = `device-status ${low ? 'error' : 'connected'}`;
}

function onControl({ available, protocol, range, error, spinDown }) {
  if (range) erg.range = range;
  if (spinDown !== undefined) { $('calibrate').hidden = !spinDown; setCalNow(spinDown); }
  if (error) { $('erg-status').textContent = error; $('erg-status').className = 'device-status error'; return; }
  if (available === false) {
    setErgEnabled(false);
    $('erg-status').textContent = 'This trainer did not accept control commands';
    $('erg-status').className = 'device-status error';
    return;
  }
  setErgEnabled(true);
  $('erg-status').textContent = erg.on ? `Holding ${$('erg-target').value} W` : `Ready (${protocol})`;
  $('erg-status').className = 'device-status connected';
}

// Send the target after a short pause, so tapping +5 four times sends one command.
function sendTarget() {
  clearTimeout(erg.sendTimer);
  erg.sendTimer = setTimeout(() => {
    const w = clampTarget(Number($('erg-target').value) || 0, erg.range);
    $('erg-target').value = w;
    renderErg();
    if (erg.on) {
      erg.trainer.setTargetPower(w);
      $('erg-status').textContent = `Holding ${w} W`;
      $('erg-status').className = 'device-status connected';
    }
  }, 300);
}

function wireErg(trainer) {
  erg.trainer = trainer;
  trainer.setRoad?.(trainerRoad(road));
  $('erg-toggle').addEventListener('click', () => {
    erg.on = !erg.on;
    renderErg();
    if (erg.on) sendTarget();
    else { trainer.ergOff(); $('erg-status').textContent = 'Off (free ride)'; $('erg-status').className = 'device-status'; }
  });
  document.querySelectorAll('.erg .step').forEach((b) => b.addEventListener('click', () => {
    $('erg-target').value = clampTarget((Number($('erg-target').value) || 0) + Number(b.dataset.step), erg.range);
    renderErg();
    sendTarget();
  }));
  $('erg-target').addEventListener('change', sendTarget);
}

function onTrainerStatus(state, detail) {
  statusHandler('trainer')(state, detail);
  if (state === 'disconnected') {
    setErgEnabled(false);
    $('calibrate').hidden = true; setCalNow(false);
    $('erg-status').textContent = 'Connect the trainer to use ERG';
    $('erg-status').className = 'device-status';
  }
  if (state === 'reconnecting') $('erg-status').textContent = 'Waiting for trainer…';
}

// Spin-down calibration (FTMS trainers that support it).
// say(text, cls) reports progress; resolves true when done.
function runCalibration(say) {
  const t = erg.trainer;
  if (erg.on) { erg.on = false; renderErg(); t.ergOff(); }
  say('Starting calibration…');
  $('calibrate').disabled = true; $('cal-now').disabled = true;
  return new Promise((resolve) => {
    const end = (ok) => { $('calibrate').disabled = false; $('cal-now').disabled = false; renderCalibration(); resolve(ok); };
    t.spinDown(({ phase, lowKmh, highKmh, message }) => {
      if (phase === 'speed-up') say(`Calibrating: pedal up to ${speedText(highKmh, profile.units)} ${speedUnit(profile.units)}${lowKmh ? ` (at least ${speedText(lowKmh, profile.units)})` : ''}, then stop when told.`);
      if (phase === 'stop-pedaling') say('Stop pedaling now and let the flywheel coast to a stop…', 'reconnecting');
      if (phase === 'done') { recordCalibration(); say('Calibration done.', 'connected'); end(true); }
      if (phase === 'error') { say(message, 'error'); end(false); }
    }).catch((err) => { say(`Calibration failed: ${err.message}`, 'error'); end(false); });
  });
}
// Settings › Trainer calibration: a real Calibrate now button (it used to live only in the ERG box).
function setCalNow(can) {
  $('cal-now').disabled = !can;
  $('cal-now-msg').textContent = can
    ? 'Best after about 10 minutes of riding, once the trainer is warm. Takes about a minute.'
    : (erg.trainer && $('trainer-btn').textContent === 'Disconnect'
      ? "This trainer doesn't offer spin-down to other apps over Bluetooth. Run one in the Wahoo app, then tap Did one in another app."
      : 'Connect the trainer on the Ride tab, pedal for 10 minutes to warm it up, then press Calibrate now.');
}
$('cal-now').addEventListener('click', () => {
  if (riding()) window.dispatchEvent(new Event('intentio:pause-ride'));
  runCalibration((text, cls = 'connecting') => { $('cal-now-msg').textContent = text; $('cal-now-msg').className = `device-status ${cls}`; })
    .then(() => { $('cal-now').disabled = false; });
});
$('calibrate').addEventListener('click', () => {
  runCalibration((text, cls = 'connecting') => { $('erg-status').textContent = text; $('erg-status').className = `device-status ${cls}`; });
});

// Calibration reminder: after ~10 minutes of riding (warm trainer), offer a spin-down when one is due.
const warm = new WarmTracker();
let calSnoozeUntil = 0, calShown = false;
function renderCalibration() {
  const last = lastCalibration()?.at;
  $('cal-last').textContent = `Last calibrated: ${agoText(last)}${last ? ` (${new Date(last).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })})` : ''}.`;
  $('calibrate').title = `Spin-down calibration · last ${agoText(last)}`;
}
$('cal-every').innerHTML = EVERY_OPTIONS.map((o) => `<option value="${o.days}">${o.label}</option>`).join('');
$('cal-every').value = String(remindEvery());
$('cal-every').addEventListener('change', () => { setRemindEvery(Number($('cal-every').value)); hideCalToast(); });
renderCalibration();

function hideCalToast() { $('cal-toast').hidden = true; calShown = false; }
function showCalToast() {
  calShown = true;
  const box = $('cal-toast');
  const riding = document.body.classList.contains('running');
  const can = !!erg.trainer?.canSpinDown;
  $('cal-text').innerHTML = can
    ? `<b>Trainer's warmed up: calibrate now?</b><div class="muted small-text">A spin-down takes about a minute and keeps power readings accurate. Last done ${agoText(lastCalibration()?.at)}.${riding ? ' Your ride pauses while it runs.' : ''}</div>`
    : `<b>Calibration due</b><div class="muted small-text">This trainer doesn't offer spin-down over Bluetooth to other apps. After this ride, while it's still warm, run a spin-down in the Wahoo app, then tap Done it. Last done ${agoText(lastCalibration()?.at)}.</div>`;
  $('cal-go').hidden = !can; $('cal-done').hidden = can; $('cal-later').hidden = false; $('cal-skip').hidden = false; $('cal-ok').hidden = true;
  box.hidden = false;
}
$('cal-go').addEventListener('click', async () => {
  const riding = document.body.classList.contains('running');
  if (riding) window.dispatchEvent(new Event('intentio:pause-ride'));
  $('cal-go').hidden = true; $('cal-later').hidden = true; $('cal-skip').hidden = true;
  const ok = await runCalibration((text) => { $('cal-text').textContent = text; });
  if (ok && riding) $('cal-text').textContent = 'Calibration done. Press Resume to carry on with your ride.';
  $('cal-ok').hidden = false;
});
$('cal-later').addEventListener('click', () => { calSnoozeUntil = Date.now() + 10 * 60000; hideCalToast(); });
$('cal-skip').addEventListener('click', () => { calSnoozeUntil = Date.now() + 12 * 3600000; hideCalToast(); });
$('cal-ok').addEventListener('click', hideCalToast);
$('cal-done').addEventListener('click', () => { recordCalibration(); renderCalibration(); hideCalToast(); });
$('cal-mark').addEventListener('click', () => { recordCalibration(); renderCalibration(); });
setInterval(() => {
  warm.tick(1, latest);
  if (calShown || !warm.warm || Date.now() < calSnoozeUntil) return;
  if (!erg.trainer) return;
  if (document.body.classList.contains('testing')) return;
  if (calibrationDue({ lastAt: lastCalibration()?.at, everyDays: remindEvery() })) showCalToast();
}, 1000);

// Fake devices for trying the screen without a bike or Bluetooth.
class DemoDevice {
  constructor(kind, onData, onStatus, onControl) { Object.assign(this, { kind, onData, onStatus, onControl, target: null }); }
  setTargetPower(w) { this.target = w; this.grade = null; }
  setGrade(g) { this.target = null; this.grade = g; }
  get canSimulate() { return true; }
  get canSpinDown() { return this.kind === 'trainer'; }
  async spinDown(onUpdate) {
    onUpdate({ phase: 'speed-up', lowKmh: 30, highKmh: 36 });
    setTimeout(() => onUpdate({ phase: 'stop-pedaling' }), 3000);
    setTimeout(() => onUpdate({ phase: 'done' }), 6000);
  }
  ergOff() { this.target = null; this.grade = null; }
  async request() {
    const name = this.kind === 'trainer' ? 'Demo KICKR CORE' : 'Demo Polar H10';
    this.onStatus('connected', name);
    this.protocol = this.kind === 'trainer' ? 'demo' : undefined;
    if (this.kind === 'trainer') this.onControl({ available: true, protocol: 'demo', spinDown: true });
    const t0 = Date.now();
    this.timer = setInterval(() => {
      const t = (Date.now() - t0) / 1000;
      if (this.kind === 'trainer') {
        const base = this.target ?? (this.grade != null ? Math.max(60, 180 + this.grade * 18) : 200 + 25 * Math.sin(t / 3));
        this.onData({ power: base + Math.random() * 8 - 4, cadence: 88 + 4 * Math.sin(t / 5), speed: this.grade != null ? Math.max(8, 32 - this.grade * 2.5) : 32 + 2 * Math.sin(t / 3) });
      } else {
        this.onData({ heartRate: Math.round(140 + 6 * Math.sin(t / 10)) });
      }
    }, 1000);
  }
  disconnect() { clearInterval(this.timer); this.onStatus('disconnected'); }
}

if (demo) {
  $('mode').textContent = 'Demo';
  $('mode').title = 'Demo mode: fake trainer and heart rate';
  $('mode').className = 'mode-badge';
  const demoTrainer = new DemoDevice('trainer', show, onTrainerStatus, onControl);
  wire('trainer', demoTrainer);
  wireErg(demoTrainer);
  wire('hr', new DemoDevice('hr', show, statusHandler('hr')));
} else if (!bluetoothAvailable()) {
  $('no-bluetooth').hidden = false;
  $('trainer-btn').disabled = true;
  $('hr-btn').disabled = true;
} else {
  const trainer = new Trainer(show, onTrainerStatus, onControl);
  wire('trainer', trainer);
  wireErg(trainer);
  wire('hr', new HeartRateMonitor(show, statusHandler('hr')));
}

// ---- Workouts ----
const activeTrainer = () => erg.trainer;
// What a ride records each second: the latest readings, with power averaged over
// that second instead of whichever single reading arrived last.
function reading() {
  const r = { ...latest };
  if (r.power !== undefined) {
    const p = powerLog.mean(Date.now(), 1000);
    if (p !== undefined) r.power = Math.round(p);
  }
  return r;
}
// A ride (workout, free ride, course or race) started or ended.
function onRunChange(running) {
  document.body.classList.toggle('running', running);
  if (!running) { roadGrade = 0; if (roadElev !== null) { roadElev = null; updateRoad(); } }
  if (running) { erg.on = false; showTab('ride'); showEnergy([]); }
  $('kcal-tile').hidden = !running;
  currentTarget = null;
  renderErg();
}
const player = setupPlayer({
  reading,
  erg: {
    set: (w) => activeTrainer()?.setTargetPower(w),
    off: () => activeTrainer()?.ergOff(),
    grade: (g) => activeTrainer()?.setGrade(g),
    canSimulate: () => !!activeTrainer()?.canSimulate,
  },
  onRunChange,
  setGrade: (g) => { roadGrade = g; },
  onTarget: (w) => { currentTarget = w; },
  keepScreenOn,
  onProfile: (p) => { profile = p; },
  showTab: (name) => showTab(name),
  onFinished: (ride, note, saved) => {
    if (saved) renderHistory();
    showTab('ride');
    showRideDetail(ride, { note, profile, onExport: saved ? exportFit : null, onSetFtp: setFtp, detectFtp: saved });
  },
});
// Apply a new FTP everywhere (settings field, zones, workout list).
function setFtp(w) { $('ftp').value = w; $('ftp').dispatchEvent(new Event('change')); profile = loadProfile(); }
let returnTo = null; // tab to go back to after closing a ride summary opened from history
$('rd-close').addEventListener('click', () => { hideRideDetail(); showTab(returnTo ?? 'setup'); returnTo = null; });

const courses = setupCourses({
  reading,
  trainer: {
    set: (w) => activeTrainer()?.setTargetPower(w),
    setGrade: (g) => activeTrainer()?.setGrade(g),
    off: () => activeTrainer()?.ergOff(),
    canSimulate: () => !!activeTrainer()?.canSimulate,
  },
  onRunChange,
  // Course rides also pass the altitude: the air gets thinner as you climb.
  setGrade: (g, elev) => {
    roadGrade = g;
    if (Number.isFinite(elev) && (roadElev === null || Math.abs(elev - roadElev) >= 20)) { roadElev = elev; updateRoad(); }
  },
  onTarget: (w) => { currentTarget = w; },
  keepScreenOn,
  onFinished: (ride, note, saved) => {
    if (saved) renderHistory();
    showTab('ride');
    showRideDetail(ride, { note, profile, onExport: saved ? exportFit : null, onSetFtp: setFtp, detectFtp: saved });
  },
});
// An outdoor ride imported from Garmin, turned into a course you can ride on the trainer.
async function rideRoute(ride) {
  const c = buildCourse({ name: ride.name, points: trackPoints(ride.track) });
  const id = `course-${ride.id}`;
  await saveCourse({ ...c, id, addedAt: Date.now(), fromRide: ride.id });
  courses.refresh();
  return c;
}
renderHistory({
  onOpen: (ride) => {
    returnTo = 'progress'; showTab('ride');
    showRideDetail(ride, { profile: loadProfile(), onExport: ride.source === 'garmin' ? null : exportFit, onSetFtp: setFtp, onRideRoute: rideRoute });
  },
});

$('units').value = profile.units;
$('speed-unit').textContent = speedUnit(profile.units);
$('units').addEventListener('change', () => {
  profile = saveProfile({ units: $('units').value });
  $('speed-unit').textContent = speedUnit(profile.units);
  if (latest.speed !== undefined) animateNumber($('speed'), Number(speedText(latest.speed, profile.units)), { decimals: 1 });
  renderWeight();
  renderHistory();
  window.dispatchEvent(new Event('intentio:profile'));
});
function renderWeight() {
  const mi = profile.units === 'mi';
  $('weight-unit').textContent = mi ? 'lb' : 'kg';
  $('weight').value = profile.weight ? Math.round(mi ? profile.weight * LB_PER_KG : profile.weight) : '';
}
renderWeight();
$('weight').addEventListener('change', () => {
  const v = Number($('weight').value);
  profile = saveProfile({ weight: v ? (profile.units === 'mi' ? v / LB_PER_KG : v) : '' });
  renderWeight();
  window.dispatchEvent(new Event('intentio:profile'));
});
$('audio-cues').checked = profile.audio !== false;
$('audio-cues').addEventListener('change', () => { profile = saveProfile({ audio: $('audio-cues').checked }); });
$('smooth').value = String(smoothSec);
$('smooth').addEventListener('change', () => { smoothSec = Number($('smooth').value); store.set('intentio.smooth', String(smoothSec)); });

// ---- Tabs ----
let riders = null;
// The Ride tab is one place: the start screen (devices, then Workout / Course / Free ride)
// until a ride is running, then the live ride. The bare live screen with nothing going on
// isn't shown any more; it falls back to the start screen.
const rideIdle = () => !riding() && $('ride-detail').hidden && $('recover').hidden;
function showTab(name) {
  if (name === 'ride' && rideIdle()) {
    // A ride summary may be about to open (showTab runs first): check again after it has.
    setTimeout(() => { if (document.body.dataset.tab === 'ride' && rideIdle()) showTab('setup'); }, 0);
  }
  document.body.dataset.tab = name;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === name || (b.dataset.tab === 'ride' && name === 'setup')));
  $('rider-btn').classList.toggle('active', name === 'rider');
  $('settings-btn').classList.toggle('active', name === 'settings');
  sessionStorage.setItem('intentio.tab', name);
  window.dispatchEvent(new Event('resize')); // redraw charts at their new size
  if (name === 'progress') { showProgress(true); renderHistory(); }
  if (name === 'rider') { riders?.reload(); window.scrollTo({ top: 0 }); }
}
function showProgress(reload) {
  renderProgress({
    reload,
    onFtpChange: () => { $('ftp').value = loadProfile().ftp; $('ftp').dispatchEvent(new Event('change')); },
  }).catch((err) => console.warn('Progress', err));
}
window.addEventListener('resize', () => { if (document.body.dataset.tab === 'progress') showProgress(false); });
setupTestMode($);
setupBackup();
setupGarminImport({ onImported: () => { renderHistory(); if (document.body.dataset.tab === 'progress') showProgress(true); } });
// iPad: no pinch-zoom of the whole page or double-tap zoom while riding (the map has its own zoom).
document.addEventListener('gesturestart', (e) => { if (!e.target.closest?.('#cp-map')) e.preventDefault(); });
// Keep the screen awake during rides too, even if no sensor reconnect triggered it.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && document.body.classList.contains('running')) keepScreenOn(); });
setupSync({ isRiding: () => document.body.classList.contains('running') });

// Mid-ride, the Trainer / HR dots at the top reconnect with a tap and stay on the ride
// (handy after resuming). Otherwise they open Setup.
for (const kind of ['trainer', 'hr']) {
  $(`conn-${kind}`).addEventListener('click', () => { if (riding() && $(`${kind}-btn`).textContent === 'Connect') $(`${kind}-btn`).click(); });
}

// ---- Crash protection (see recovery.js) ----
const riding = () => document.body.classList.contains('running');
// Write the ride down the moment the page is hidden or closing (iPad locks, app switch, refresh).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && riding()) checkpointNow(); });
window.addEventListener('pagehide', () => { if (riding()) checkpointNow(); });
// A refresh or close mid-ride asks first, where the browser allows it.
window.addEventListener('beforeunload', (e) => { if (riding()) { checkpointNow(); e.preventDefault(); e.returnValue = ''; } });

// On start: offer to resume or save a ride that didn't finish.
function offerRecovery() {
  const cp = loadCheckpoint();
  const box = $('recover');
  if (!cp || cp.samples.length < 60 || (cp.user && cp.user !== currentUser()) || riding()) { box.hidden = true; return; }
  const mins = Math.round((Date.now() - cp.savedAt) / 60000);
  const ago = mins < 1 ? 'just now' : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
  $('recover-text').textContent = `${cp.name}: ${formatTime(cp.samples.length)} ridden, stopped ${ago}.`;
  $('recover-resume').hidden = cp.kind === 'race';
  $('recover-msg').textContent = '';
  box.hidden = false;
  showTab('ride');
  $('recover-resume').onclick = async () => {
    const ok = cp.kind === 'course' ? await courses.resume(cp) : player.resume(cp);
    if (ok) box.hidden = true;
    else $('recover-msg').textContent = 'Couldn\u2019t pick this ride up again. Save it as is instead.';
  };
  $('recover-save').onclick = async () => {
    const ride = rideFromCheckpoint(cp, profile);
    if (cp.kind === 'course') {
      Object.assign(ride, { ascent: Math.round(cp.climbed ?? 0), course: cp.courseId });
      ride.lapLabels = ride.laps.map((l, i) => `Lap ${i + 1}`);
    }
    try {
      await saveRide(ride);
      clearCheckpoint();
      box.hidden = true;
      renderHistory();
      showRideDetail(ride, { note: 'Saved from where it stopped.', profile, onExport: exportFit });
    } catch (err) {
      $('recover-msg').textContent = `Couldn't save: ${err.message}`;
    }
  };
  $('recover-discard').onclick = async () => {
    if (!(await confirmEnd(`${formatTime(cp.samples.length)} of ${cp.name} will be thrown away.`, { title: 'Discard this ride?', yes: 'Discard', no: 'Keep it' }))) return;
    clearCheckpoint();
    box.hidden = true;
  };
}
offerRecovery();
setupAeroSettings();
riders = setupRiders({ isRiding: () => document.body.classList.contains('running'), onShowRider: () => showTab('rider') });
document.querySelectorAll('.tab-btn').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab === 'ride' && rideIdle() ? 'setup' : b.dataset.tab)));

// What to ride: Workout or Course shows that list; Free ride starts straight away.
function setPick(kind) {
  if (kind === 'free') { $('quick-free').click(); return; }
  document.body.dataset.pick = kind;
  sessionStorage.setItem('intentio.pick', kind);
  document.querySelectorAll('#ride-kind button').forEach((b) => b.classList.toggle('on', b.dataset.kind === kind));
  window.dispatchEvent(new CustomEvent('intentio:pick-kind', { detail: kind }));
}
document.querySelectorAll('#ride-kind button').forEach((b) => b.addEventListener('click', () => setPick(b.dataset.kind)));
window.addEventListener('intentio:pick-kind', (e) => { if (document.body.dataset.pick !== e.detail && e.detail !== 'free') setPick(e.detail); });
setPick(sessionStorage.getItem('intentio.pick') === 'courses' ? 'courses' : 'workouts');

// World "View" menus (riders, time of day, weather): open on tap, close when tapping elsewhere.
document.addEventListener('click', (e) => {
  const toggle = e.target.closest?.('.tm-toggle');
  const inside = e.target.closest?.('.tool-menu');
  document.querySelectorAll('.tool-menu.open').forEach((m) => { if (m !== inside) m.classList.remove('open'); });
  if (toggle) toggle.parentElement.classList.toggle('open');
});
$('settings-btn').addEventListener('click', () => showTab(document.body.dataset.tab === 'settings' ? 'setup' : 'settings'));
$('bt-help-link').addEventListener('click', () => { showTab('settings'); $('bt-help').scrollIntoView({ block: 'start' }); });

// Progress: Fitness (load, bests, power profile, FTP) or Rides (the ride list and Garmin import).
function setPgView(v) {
  document.body.dataset.pg = v;
  sessionStorage.setItem('intentio.pg', v);
  document.querySelectorAll('#pg-views button').forEach((b) => b.classList.toggle('on', b.dataset.pg === v));
  window.dispatchEvent(new Event('resize'));
}
document.querySelectorAll('#pg-views button').forEach((b) => b.addEventListener('click', () => setPgView(b.dataset.pg)));
setPgView(sessionStorage.getItem('intentio.pg') === 'rides' ? 'rides' : 'fitness');
$('set-garmin-import').addEventListener('click', () => {
  showTab('progress'); setPgView('rides');
  if ($('garmin-import').hidden) $('history-import').click();
  requestAnimationFrame(() => $('history').scrollIntoView({ block: 'start' }));
});
$('app-version').textContent = `Version ${$('version').textContent}`;
$('app-refresh').addEventListener('click', () => {
  const q = new URLSearchParams(location.search);
  q.set('v', String(Date.now()));
  location.replace(`${location.pathname}?${q}`);
});
if (new URLSearchParams(location.search).has('demo')) { $('app-demo').textContent = 'Leave demo'; $('app-demo').href = location.pathname; }
// Off the bike, a grey Trainer / HR dot connects straight away; a green one opens the Ride screen.
for (const kind of ['trainer', 'hr']) {
  $(`conn-${kind}`).addEventListener('click', () => {
    if (riding()) return;
    if ($(`${kind}-btn`).textContent === 'Connect' && !$(`${kind}-btn`).disabled) $(`${kind}-btn`).click();
    else showTab('setup');
  });
}
showTab(sessionStorage.getItem('intentio.tab') || 'setup');

// ---- Live chart (outside workouts) ----
setInterval(() => {
  const ergTarget = erg.on ? Number($('erg-target').value) : null;
  if (!document.body.classList.contains('running')) currentTarget = ergTarget;
  live.push({ at: Date.now(), power: latest.power, heartRate: latest.heartRate, target: currentTarget });
  while (live.length > 600) live.shift();
  if (document.body.dataset.tab === 'ride' && !document.body.classList.contains('running')) {
    drawLive($('live-chart'), live, { ftp: profile.ftp, maxHr: profile.maxHr });
  }
}, 1000);

// Offline: cache the app so it opens without a connection.
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
    .then(() => { $('offline').hidden = false; })
    .catch(() => { /* not supported in this browser */ });
}

// ---- Bluetooth diagnostics ----
(async () => {
  const info = [];
  info.push(`Bluetooth API: ${navigator.bluetooth ? 'yes' : 'no'}`);
  try { if (navigator.bluetooth?.getAvailability) info.push(`adapter available: ${await navigator.bluetooth.getAvailability()}`); } catch (e) { info.push(`availability check failed: ${describeError(e)}`); }
  info.push(navigator.userAgent);
  $('diag-info').textContent = info.join(' · ');
})();
document.querySelectorAll('[data-diag]').forEach((b) => b.addEventListener('click', async () => {
  const opts = {
    all: { acceptAllDevices: true },
    hr: { filters: [{ services: [SERVICES.HEART_RATE] }] },
    trainer: { filters: [{ services: [SERVICES.FTMS] }, { services: [SERVICES.CYCLING_POWER] }] },
  }[b.dataset.diag];
  const out = $('diag-out');
  out.textContent += `\n${b.textContent}: asking…`;
  try {
    const d = await navigator.bluetooth.requestDevice(opts);
    out.textContent += ` picked "${d.name}" ✓`;
  } catch (err) {
    let raw = '';
    try { raw = JSON.stringify(err, Object.getOwnPropertyNames(Object(err))); } catch { /* ignore */ }
    out.textContent += ` failed: ${describeError(err)} ${raw}`;
  }
}));

// World graphics (Settings tab): quality level and an optional frame-rate readout, per device.
{
  const sel = document.getElementById('gfx');
  for (const [v, label] of Object.entries(GFX)) sel.add(new Option(label, v));
  sel.value = GFX[localStorage.getItem(GFX_KEY)] ? localStorage.getItem(GFX_KEY) : 'auto';
  sel.addEventListener('change', () => localStorage.setItem(GFX_KEY, sel.value));
  const fps = document.getElementById('gfx-fps');
  fps.checked = localStorage.getItem(GFX_FPS_KEY) === 'on';
  fps.addEventListener('change', () => localStorage.setItem(GFX_FPS_KEY, fps.checked ? 'on' : 'off'));
}

// Long rider-page panels (Outdoor speed, Bike and kit) fold away with a tap on their heading.
for (const panel of document.querySelectorAll('.panel.collapsible')) {
  const head = panel.querySelector('.picker-head');
  const key = `intentio.fold.${panel.id}`;
  const set = (folded) => {
    panel.classList.toggle('folded', folded);
    head.setAttribute('aria-expanded', String(!folded));
    if (!folded) window.dispatchEvent(new Event('resize'));
  };
  set(localStorage.getItem(key) === '1');
  const toggle = () => { const f = !panel.classList.contains('folded'); localStorage.setItem(key, f ? '1' : '0'); set(f); };
  head.addEventListener('click', toggle);
  head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
}
