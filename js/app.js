import { Trainer, HeartRateMonitor, bluetoothAvailable, describeError, SERVICES } from './devices.js?v=1796502971';
import { clampTarget } from './control.js?v=1796502971';
import { setupPlayer } from './player.js?v=1796502971';
import { renderHistory, exportFit } from './history.js?v=1796502971';
import { hrZone, HR_ZONES } from './zones.js?v=1796502971';
import { loadProfile } from './profile.js?v=1796502971';

let profile = loadProfile();
let lowCadenceSince = null;

const $ = (id) => document.getElementById(id);
const demo = new URLSearchParams(location.search).has('demo');

const latest = {};
function show(data) {
  Object.assign(latest, data);
  if (data.power !== undefined) $('power').textContent = Math.round(data.power);
  if (data.cadence !== undefined) $('cadence').textContent = Math.round(data.cadence);
  if (data.speed !== undefined) $('speed').textContent = data.speed.toFixed(1);
  if (data.heartRate !== undefined && data.heartRate > 0) {
    $('heartRate').textContent = data.heartRate;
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
    btn.textContent = state === 'connected' || state === 'reconnecting' ? 'Disconnect' : 'Connect';
    btn.classList.toggle('secondary', btn.textContent === 'Disconnect');
    btn.disabled = state === 'connecting';
    if (state === 'disconnected' && kind === 'hr') { $('heartRate').textContent = '--'; delete latest.heartRate; }
    if (state === 'disconnected' && kind === 'trainer') ['power', 'cadence', 'speed'].forEach((k) => { $(k).textContent = '--'; delete latest[k]; });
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
  if (spinDown !== undefined) $('calibrate').hidden = !spinDown;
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
    $('calibrate').hidden = true;
    $('erg-status').textContent = 'Connect the trainer to use ERG';
    $('erg-status').className = 'device-status';
  }
  if (state === 'reconnecting') $('erg-status').textContent = 'Waiting for trainer…';
}

// Spin-down calibration (FTMS trainers that support it).
$('calibrate').addEventListener('click', () => {
  const t = erg.trainer;
  if (erg.on) { erg.on = false; renderErg(); t.ergOff(); }
  const say = (text, cls = 'connecting') => { $('erg-status').textContent = text; $('erg-status').className = `device-status ${cls}`; };
  say('Starting calibration…');
  $('calibrate').disabled = true;
  t.spinDown(({ phase, lowKmh, highKmh, message }) => {
    if (phase === 'speed-up') say(`Calibrating: pedal up to ${Math.round(highKmh)} km/h${lowKmh ? ` (at least ${Math.round(lowKmh)})` : ''}, then stop when told.`);
    if (phase === 'stop-pedaling') say('Stop pedaling now and let the flywheel coast to a stop…', 'reconnecting');
    if (phase === 'done') { say('Calibration done.', 'connected'); $('calibrate').disabled = false; }
    if (phase === 'error') { say(message, 'error'); $('calibrate').disabled = false; }
  }).catch((err) => { say(`Calibration failed: ${err.message}`, 'error'); $('calibrate').disabled = false; });
});

// Fake devices for trying the screen without a bike or Bluetooth.
class DemoDevice {
  constructor(kind, onData, onStatus, onControl) { Object.assign(this, { kind, onData, onStatus, onControl, target: null }); }
  setTargetPower(w) { this.target = w; }
  async spinDown(onUpdate) {
    onUpdate({ phase: 'speed-up', lowKmh: 30, highKmh: 36 });
    setTimeout(() => onUpdate({ phase: 'stop-pedaling' }), 3000);
    setTimeout(() => onUpdate({ phase: 'done' }), 6000);
  }
  ergOff() { this.target = null; }
  async request() {
    const name = this.kind === 'trainer' ? 'Demo KICKR CORE' : 'Demo Polar H10';
    this.onStatus('connected', name);
    this.protocol = this.kind === 'trainer' ? 'demo' : undefined;
    if (this.kind === 'trainer') this.onControl({ available: true, protocol: 'demo', spinDown: true });
    const t0 = Date.now();
    this.timer = setInterval(() => {
      const t = (Date.now() - t0) / 1000;
      if (this.kind === 'trainer') {
        const base = this.target ?? 200 + 25 * Math.sin(t / 3);
        this.onData({ power: base + Math.random() * 8 - 4, cadence: 88 + 4 * Math.sin(t / 5), speed: 32 + 2 * Math.sin(t / 3) });
      } else {
        this.onData({ heartRate: Math.round(140 + 6 * Math.sin(t / 10)) });
      }
    }, 1000);
  }
  disconnect() { clearInterval(this.timer); this.onStatus('disconnected'); }
}

if (demo) {
  $('mode').textContent = 'Demo mode (fake data)';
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
setupPlayer({
  reading: () => ({ ...latest }),
  erg: {
    set: (w) => activeTrainer()?.setTargetPower(w),
    off: () => activeTrainer()?.ergOff(),
  },
  onRunChange: (running) => {
    document.body.classList.toggle('running', running);
    if (running) erg.on = false;
    renderErg();
  },
  keepScreenOn,
  onProfile: (p) => { profile = p; },
  onRideSaved: (ride) => {
    renderHistory();
    $('summary-fit').hidden = false;
    $('summary-fit').onclick = () => exportFit(ride);
  },
});
$('close-summary').addEventListener('click', () => ($('summary-fit').hidden = true));
renderHistory();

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
