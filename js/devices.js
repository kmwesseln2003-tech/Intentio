// Web Bluetooth device connections for the trainer and heart rate monitor.
import {
  parseHeartRate, parseIndoorBikeData, parseCyclingPower,
  RevolutionTracker, wheelRpmToKmh,
} from './parsers.js?v=1796909026';
import {
  ftmsRequestControl, ftmsStart, ftmsFlatRoad, ftmsSetTargetPower, parseFtmsResponse,
  parsePowerRange, FTMS_OP, WAHOO_CONTROL_UUID, wahooUnlock, wahooSetErg,
  ftmsSpinDown, parseSpinDownResponse, parseMachineStatus, parseFeatures,
} from './control.js?v=1796909026';

// Full 128-bit UUID strings: the most widely accepted form (some browsers
// reject the short numeric form).
const uuid = (short) => `0000${short.toString(16).padStart(4, '0')}-0000-1000-8000-00805f9b34fb`;
const FTMS = uuid(0x1826);
const INDOOR_BIKE_DATA = uuid(0x2ad2);
const FTMS_CONTROL_POINT = uuid(0x2ad9);
const SUPPORTED_POWER_RANGE = uuid(0x2ad8);
const FTMS_FEATURE = uuid(0x2acc);
const FTMS_STATUS = uuid(0x2ada);
const CYCLING_POWER = uuid(0x1818);
const CYCLING_POWER_MEASUREMENT = uuid(0x2a63);
const HEART_RATE = uuid(0x180d);
const HEART_RATE_MEASUREMENT = uuid(0x2a37);
const BATTERY = uuid(0x180f);
const BATTERY_LEVEL = uuid(0x2a19);

// Turn whatever a browser throws into readable text (some throw objects
// without a message, or plain strings).
export function describeError(err) {
  if (!err) return 'unknown error';
  if (typeof err !== 'object') return `code ${String(err)}`;
  const parts = [err.name, err.message, err.code !== undefined && `code ${err.code}`].filter((x) => x && x !== 'Error');
  return parts.length ? parts.join(': ') : String(err) !== '[object Object]' ? String(err) : JSON.stringify(err);
}

export const SERVICES = { FTMS, CYCLING_POWER, HEART_RATE, BATTERY };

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
    this.stage = 'choosing a device';
    try {
      this.device = await navigator.bluetooth.requestDevice(options);
    } catch (err) {
      // Some browsers reject service filters they don't understand: retry with
      // the full device list, still asking for the same services.
      if (describeError(err).match(/cancel|NotFound/i)) throw err;
      try {
        this.device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: options.optionalServices });
      } catch (err2) {
        throw new Error(`filtered list: ${describeError(err)}; full list: ${describeError(err2)}`);
      }
    }
    this.device.addEventListener('gattserverdisconnected', () => this.handleDisconnect());
    this.wantConnected = true;
    await this.connect();
  }

  async connect() {
    this.onStatus('connecting', this.device.name || 'device');
    this.stage = 'connecting';
    const server = await this.device.gatt.connect();
    this.stage = 'reading data';
    await this.subscribe(server);
    this.readBattery(server);
    this.onStatus('connected', this.device.name || 'device');
    this.stage = 'setting up control';
    try { await this.afterConnect?.(server); } catch (err) { console.warn('control setup failed', err); }
    this.stage = null;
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
  constructor(onData, onStatus, onControl = () => {}) {
    super(onData, onStatus);
    this.onControl = onControl; // called with { available, target, error }
    this.control = null;        // 'FTMS' | 'Wahoo' | null
    this.target = null;         // watts currently requested, or null for off
    this.powerRange = { min: 0, max: 2000, step: 1 };
    this.road = { crr: 0.004, cw: 0.51 }; // rolling / wind resistance sent with every grade (aero.js trainerRoad)
    this.queue = Promise.resolve();
  }

  async request() {
    await this.pick({
      filters: [{ services: [FTMS] }, { services: [CYCLING_POWER] }, ...['KICKR', 'Wahoo', 'Tacx', 'Elite', 'Saris', 'Wattbike']
        .map((namePrefix) => ({ namePrefix }))],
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

  // ---- ERG control ----

  async afterConnect(server) {
    this.control = null;
    try {
      await this.setupFtmsControl(server);
    } catch {
      try { await this.setupWahooControl(server); } catch { /* no control available */ }
    }
    this.onControl({ available: !!this.control, protocol: this.control, range: this.powerRange, spinDown: this.canSpinDown });
    // After a reconnect, put the trainer back on the target it had.
    if (this.control && this.target !== null) this.setTargetPower(this.target);
    else if (this.control && this.grade != null) this.setGrade(this.grade);
  }

  async setupFtmsControl(server) {
    const svc = await server.getPrimaryService(FTMS);
    const cp = await svc.getCharacteristic(FTMS_CONTROL_POINT);
    try {
      const range = await svc.getCharacteristic(SUPPORTED_POWER_RANGE);
      this.powerRange = parsePowerRange(await range.readValue());
    } catch { /* keep defaults */ }
    // Indications must be on before the trainer will accept commands.
    try {
      this.features = parseFeatures(await (await svc.getCharacteristic(FTMS_FEATURE)).readValue());
    } catch { this.features = {}; }
    try {
      const status = await svc.getCharacteristic(FTMS_STATUS);
      status.addEventListener('characteristicvaluechanged', (e) => {
        const st = parseMachineStatus(e.target.value);
        if (st.spinDown) this.onSpinDown?.(st.spinDown);
      });
      await status.startNotifications();
    } catch { /* status is optional */ }
    cp.addEventListener('characteristicvaluechanged', (e) => {
      const spin = parseSpinDownResponse(e.target.value);
      if (spin) { this.onSpinDownResponse?.(spin); return; }
      const r = parseFtmsResponse(e.target.value);
      if (r && !r.ok && r.opCode === FTMS_OP.SET_TARGET_POWER) {
        this.onControl({ available: true, error: `Trainer refused target: ${r.result}` });
      }
    });
    await cp.startNotifications();
    this.cp = cp;
    await this.write(ftmsRequestControl());
    await this.write(ftmsStart());
    this.control = 'FTMS';
  }

  async setupWahooControl(server) {
    const svc = await server.getPrimaryService(CYCLING_POWER);
    const cp = await svc.getCharacteristic(WAHOO_CONTROL_UUID);
    await cp.startNotifications();
    this.cp = cp;
    await this.write(wahooUnlock());
    this.control = 'Wahoo';
  }

  get canSpinDown() { return this.control === 'FTMS' && !!this.features?.spinDown; }

  // Spin-down calibration. onUpdate gets { phase, lowKmh?, highKmh?, message? } with
  // phase: 'speed-up' -> 'stop-pedaling' -> 'done' (or 'error').
  async spinDown(onUpdate) {
    if (!this.canSpinDown) { onUpdate({ phase: 'error', message: 'This trainer does not support spin-down over FTMS. Use the Wahoo app to calibrate.' }); return; }
    this.onSpinDownResponse = (r) => {
      if (!r.ok) onUpdate({ phase: 'error', message: `Trainer refused: ${r.result}` });
      else onUpdate({ phase: 'speed-up', lowKmh: r.lowKmh, highKmh: r.highKmh });
    };
    this.onSpinDown = (status) => {
      if (status === 'stop-pedaling') onUpdate({ phase: 'stop-pedaling' });
      else if (status === 'success') { onUpdate({ phase: 'done' }); this.onSpinDown = null; }
      else if (status === 'error') { onUpdate({ phase: 'error', message: 'Spin-down failed. Try again, and stop pedaling when asked.' }); this.onSpinDown = null; }
    };
    await this.write(ftmsSpinDown(true));
  }

  // GATT allows one operation at a time, so commands go through a queue.
  write(bytes) {
    const run = () => this.cp.writeValueWithResponse
      ? this.cp.writeValueWithResponse(bytes)
      : this.cp.writeValue(bytes);
    this.queue = this.queue.then(run, run);
    return this.queue;
  }

  get canSimulate() { return this.control === 'FTMS'; }

  // Your tyres and aero for simulation: takes effect with the next grade sent.
  setRoad({ crr, cw }) {
    if (Number.isFinite(crr) && Number.isFinite(cw)) this.road = { crr, cw };
  }

  // Simulation (slope) mode: the trainer sets resistance from the grade and your speed.
  async setGrade(grade) {
    this.target = null;
    this.grade = grade;
    if (!this.canSimulate || !this.device?.gatt.connected) return;
    try {
      await this.write(ftmsFlatRoad({ grade, ...this.road }));
    } catch (err) {
      this.onControl({ available: true, error: `Couldn't set grade: ${err.message}` });
    }
  }

  async setTargetPower(watts) {
    this.grade = null;
    this.target = watts;
    if (!this.control || !this.device?.gatt.connected) return;
    const cmd = this.control === 'FTMS' ? ftmsSetTargetPower(watts) : wahooSetErg(watts);
    try {
      await this.write(cmd);
    } catch (err) {
      this.onControl({ available: true, error: `Couldn't set target: ${err.message}` });
    }
  }

  // Turning ERG off: switch to riding a flat road, so resistance follows your
  // speed and gearing like a normal free ride.
  async ergOff() {
    this.target = null;
    this.grade = null;
    if (!this.control || !this.device?.gatt.connected) return;
    try {
      if (this.control === 'FTMS') await this.write(ftmsFlatRoad(this.road));
      else await this.write(wahooSetErg(this.powerRange.min || 50));
    } catch (err) {
      this.onControl({ available: true, error: `Couldn't turn ERG off: ${err.message}` });
    }
  }
}

export class HeartRateMonitor extends BleDevice {
  async request() {
    await this.pick({
      // Name filters too: Bluefy doesn't always match straps by service.
      filters: [{ services: [HEART_RATE] }, ...['Polar', 'HRM', 'TICKR', 'Garmin', 'Wahoo', 'COOSPO', 'Magene', 'Suunto', 'Decathlon', 'Coros']
        .map((namePrefix) => ({ namePrefix }))],
      optionalServices: [HEART_RATE, BATTERY],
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
