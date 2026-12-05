// Web Bluetooth device connections for the trainer and heart rate monitor.
import {
  parseHeartRate, parseIndoorBikeData, parseCyclingPower,
  RevolutionTracker, wheelRpmToKmh,
} from './parsers.js';

const FTMS = 0x1826;
const INDOOR_BIKE_DATA = 0x2ad2;
const CYCLING_POWER = 0x1818;
const CYCLING_POWER_MEASUREMENT = 0x2a63;
const HEART_RATE = 0x180d;
const HEART_RATE_MEASUREMENT = 0x2a37;
const BATTERY = 0x180f;
const BATTERY_LEVEL = 0x2a19;

export function bluetoothAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth;
}

class BleDevice {
  constructor(onData, onStatus) {
    this.onData = onData;
    this.onStatus = onStatus;
    this.device = null;
    this.wantConnected = false;
  }

  async pick(options) {
    this.device = await navigator.bluetooth.requestDevice(options);
    this.device.addEventListener('gattserverdisconnected', () => this.handleDisconnect());
    this.wantConnected = true;
    await this.connect();
  }

  async connect() {
    this.onStatus('connecting', this.device.name);
    const server = await this.device.gatt.connect();
    await this.subscribe(server);
    this.readBattery(server);
    this.onStatus('connected', this.device.name);
  }

  async readBattery(server) {
    try {
      const svc = await server.getPrimaryService(BATTERY);
      const ch = await svc.getCharacteristic(BATTERY_LEVEL);
      const v = await ch.readValue();
      this.onData({ battery: v.getUint8(0) });
    } catch { /* battery service is optional */ }
  }

  async handleDisconnect() {
    if (!this.wantConnected) { this.onStatus('disconnected'); return; }
    for (let attempt = 1; attempt <= 5; attempt++) {
      this.onStatus('reconnecting', `${this.device.name} (try ${attempt}/5)`);
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      try { await this.connect(); return; } catch { /* retry */ }
    }
    this.onStatus('disconnected', 'Lost connection. Tap Connect to try again.');
  }

  disconnect() {
    this.wantConnected = false;
    if (this.device?.gatt.connected) this.device.gatt.disconnect();
    this.onStatus('disconnected');
  }
}

export class Trainer extends BleDevice {
  async request() {
    await this.pick({
      filters: [{ services: [FTMS] }, { services: [CYCLING_POWER] }],
      optionalServices: [FTMS, CYCLING_POWER, BATTERY],
    });
  }

  async subscribe(server) {
    // Prefer FTMS (also needed for ERG control in step 2); fall back to Cycling Power.
    try {
      const svc = await server.getPrimaryService(FTMS);
      const ch = await svc.getCharacteristic(INDOOR_BIKE_DATA);
      ch.addEventListener('characteristicvaluechanged', (e) => {
        // Heart rate comes from the strap, not the trainer, so drop it here.
        const { heartRate, ...data } = parseIndoorBikeData(e.target.value);
        this.onData(data);
      });
      await ch.startNotifications();
      this.protocol = 'FTMS';
      return;
    } catch { /* fall through */ }

    const svc = await server.getPrimaryService(CYCLING_POWER);
    const ch = await svc.getCharacteristic(CYCLING_POWER_MEASUREMENT);
    const crank = new RevolutionTracker({ revMax: 65536, timeUnit: 1024 });
    const wheel = new RevolutionTracker({ revMax: 2 ** 32, timeUnit: 2048 });
    ch.addEventListener('characteristicvaluechanged', (e) => {
      const m = parseCyclingPower(e.target.value);
      const data = { power: m.power };
      if (m.crankRevs !== undefined) data.cadence = crank.update(m.crankRevs, m.crankTime);
      if (m.wheelRevs !== undefined) data.speed = wheelRpmToKmh(wheel.update(m.wheelRevs, m.wheelTime));
      this.onData(data);
    });
    await ch.startNotifications();
    this.protocol = 'Cycling Power';
  }
}

export class HeartRateMonitor extends BleDevice {
  async request() {
    await this.pick({
      filters: [{ services: [HEART_RATE] }],
      optionalServices: [BATTERY],
    });
  }

  async subscribe(server) {
    const svc = await server.getPrimaryService(HEART_RATE);
    const ch = await svc.getCharacteristic(HEART_RATE_MEASUREMENT);
    ch.addEventListener('characteristicvaluechanged', (e) =>
      this.onData(parseHeartRate(e.target.value)));
    await ch.startNotifications();
  }
}
