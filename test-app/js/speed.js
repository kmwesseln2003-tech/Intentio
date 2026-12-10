// Virtual road speed from power, like Zwift: what your watts would do on the
// road, not how fast the trainer's flywheel spins (which depends on your gear
// and, in ERG, says little). Pure code, unit tested.
//
// Forces: rolling resistance, gravity on the grade, air drag; 3% drivetrain
// loss. Speed changes with inertia, so it builds and fades like a real bike
// instead of jumping with every pedal stroke. mass = rider + bike (kg).
// cda / crr / rho default to ROAD; aero.js virtualRoad() can pass your own.
const G = 9.81;
export const ROAD = { cda: 0.32, crr: 0.004, rho: 1.2 }; // hoods position, good road tyres

export class VirtualBike {
  constructor() { this.v = 0; } // m/s

  // Advance dt seconds at `watts` on `grade` (%). Returns km/h.
  update(watts, dt, { grade = 0, mass = 84, cda = ROAD.cda, crr = ROAD.crr, rho = ROAD.rho } = {}) {
    if (!(dt > 0)) return this.kmh;
    const theta = Math.atan(grade / 100);
    const p = Math.max(0, watts || 0) * 0.97;
    // Small steps keep it stable even after a long Bluetooth gap.
    let left = Math.min(dt, 5);
    while (left > 0) {
      const h = Math.min(left, 0.25);
      const drive = p / Math.max(this.v, 1); // force from power; capped at standstill
      const resist = mass * G * (Math.sin(theta) + crr * Math.cos(theta)) + 0.5 * rho * cda * this.v * this.v;
      this.v = Math.max(0, this.v + ((drive - resist) / (mass + 2)) * h); // +2 kg for spinning wheels
      if (this.v < 0.3 && p === 0) this.v = 0;
      left -= h;
    }
    return this.kmh;
  }

  get kmh() { return this.v * 3.6; }
  reset() { this.v = 0; }
}
