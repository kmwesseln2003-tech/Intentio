import { Trainer, HeartRateMonitor, bluetoothAvailable } from './devices.js';

const $ = (id) => document.getElementById(id);
const demo = new URLSearchParams(location.search).has('demo');

function show(data) {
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
    if (state === 'disconnected' && kind === 'hr') $('heartRate').textContent = '--';
    if (state === 'disconnected' && kind === 'trainer') ['power', 'cadence', 'speed'].forEach((k) => ($(k).textContent = '--'));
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

// Fake devices for trying the screen without a bike or Bluetooth.
class DemoDevice {
  constructor(kind, onData, onStatus) { Object.assign(this, { kind, onData, onStatus }); }
  async request() {
    const name = this.kind === 'trainer' ? 'Demo KICKR CORE' : 'Demo Polar H10';
    this.onStatus('connected', name);
    this.protocol = this.kind === 'trainer' ? 'demo' : undefined;
    const t0 = Date.now();
    this.timer = setInterval(() => {
      const t = (Date.now() - t0) / 1000;
      if (this.kind === 'trainer') {
        this.onData({ power: 200 + 25 * Math.sin(t / 3) + Math.random() * 10, cadence: 88 + 4 * Math.sin(t / 5), speed: 32 + 2 * Math.sin(t / 3) });
      } else {
        this.onData({ heartRate: Math.round(140 + 6 * Math.sin(t / 10)) });
      }
    }, 1000);
  }
  disconnect() { clearInterval(this.timer); this.onStatus('disconnected'); }
}

if (demo) {
  $('mode').textContent = 'Demo mode (fake data)';
  wire('trainer', new DemoDevice('trainer', show, statusHandler('trainer')));
  wire('hr', new DemoDevice('hr', show, statusHandler('hr')));
} else if (!bluetoothAvailable()) {
  $('no-bluetooth').hidden = false;
  $('trainer-btn').disabled = true;
  $('hr-btn').disabled = true;
} else {
  wire('trainer', new Trainer(show, statusHandler('trainer')));
  wire('hr', new HeartRateMonitor(show, statusHandler('hr')));
}
