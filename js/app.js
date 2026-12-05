import { Trainer, HeartRateMonitor, bluetoothAvailable } from './devices.js';
import { clampTarget } from './control.js';
import { setupPlayer } from './player.js';
import { renderHistory, exportFit } from './history.js';

const $ = (id) => document.getElementById(id);
const demo = new URLSearchParams(location.search).has('demo');

const latest = {};
function show(data) {
  Object.assign(latest, data);
  if (data.power !== undefined) $('power').textContent = Math.round(data.power);
  if (data.cadence !== undefined) $('cadence').textContent = Math.round(data.cadence);
  if (data.speed !== undefined) $('speed').textContent = data.speed.toFixed(1);
  if (data.heartRate !== undefined && data.heartRate > 0) $('heartRate').textContent = data.heartRate;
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
      if (err.name === 'NotFoundError') { setStatus('disconnected'); return; }
      setStatus('error');
      $(`${kind}-status`).textContent = `Couldn't connect: ${err.message}`;
      $(`${kind}-status`).className = 'device-status error';
    }
  });
}

let wakeLock = null;
async function keepScreenOn() {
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

function onControl({ available, protocol, range, error }) {
  if (range) erg.range = range;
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
    $('erg-status').textContent = 'Connect the trainer to use ERG';
    $('erg-status').className = 'device-status';
  }
  if (state === 'reconnecting') $('erg-status').textContent = 'Waiting for trainer…';
}

// Fake devices for trying the screen without a bike or Bluetooth.
class DemoDevice {
  constructor(kind, onData, onStatus, onControl) { Object.assign(this, { kind, onData, onStatus, onControl, target: null }); }
  setTargetPower(w) { this.target = w; }
  ergOff() { this.target = null; }
  async request() {
    const name = this.kind === 'trainer' ? 'Demo KICKR CORE' : 'Demo Polar H10';
    this.onStatus('connected', name);
    this.protocol = this.kind === 'trainer' ? 'demo' : undefined;
    if (this.kind === 'trainer') this.onControl({ available: true, protocol: 'demo' });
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
  onRideSaved: (ride) => {
    renderHistory();
    $('summary-fit').hidden = false;
    $('summary-fit').onclick = () => exportFit(ride);
  },
});
$('close-summary').addEventListener('click', () => ($('summary-fit').hidden = true));
renderHistory();
