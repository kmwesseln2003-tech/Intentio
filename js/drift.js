// Heart rate drift (aerobic decoupling, Joe Friel's Pw:HR): on a long, steady
// ride, compare power per heartbeat in the first and second half. Under 5%
// means good aerobic endurance at that power; 5–10% some limitation; over 10%
// the effort was beyond your current aerobic endurance (or heat/fatigue/fuel).

const avg = (a) => a.reduce((x, y) => x + y, 0) / (a.length || 1);

function normalized(powers) {
  if (powers.length < 30) return avg(powers);
  const roll = [];
  let sum = 0;
  for (let i = 0; i < powers.length; i++) {
    sum += powers[i];
    if (i >= 30) sum -= powers[i - 30];
    if (i >= 29) roll.push(sum / 30);
  }
  return avg(roll.map((p) => p ** 4)) ** 0.25;
}

/**
 * samples: 1 s samples with power and heartRate.
 * Returns null if there's not enough steady data, else
 * { decoupling (%), verdict, minutes, avgPower, first: {power, hr, ef}, second: {...}, vi }.
 */
export function hrDrift(samples, { warmup = 600, cooldown = 300, minMinutes = 40, maxVi = 1.08 } = {}) {
  const seg = samples.slice(warmup, Math.max(warmup, samples.length - cooldown));
  const good = seg.filter((s) => s.heartRate > 0 && s.power > 0);
  if (good.length < minMinutes * 60 || good.length < seg.length * 0.8) return null;
  const powers = good.map((s) => s.power);
  const vi = normalized(powers) / avg(powers);
  if (vi > maxVi) return null; // too stop-start for a fair drift check
  const half = Math.floor(good.length / 2);
  const part = (a) => {
    const power = avg(a.map((s) => s.power)), hr = avg(a.map((s) => s.heartRate));
    return { power: Math.round(power), hr: Math.round(hr), ef: power / hr };
  };
  const first = part(good.slice(0, half)), second = part(good.slice(half));
  const decoupling = Math.round(((first.ef - second.ef) / first.ef) * 1000) / 10;
  return {
    decoupling,
    verdict: driftVerdict(decoupling),
    minutes: Math.round(good.length / 60),
    avgPower: Math.round(avg(powers)),
    vi: Math.round(vi * 100) / 100,
    first, second,
  };
}

export function driftVerdict(d) {
  if (d < 5) return { level: 'good', text: 'Good aerobic endurance at this power' };
  if (d <= 10) return { level: 'fair', text: 'Some drift: aerobic endurance is still building at this power' };
  return { level: 'high', text: 'Big drift: this power is beyond your aerobic endurance today (or heat, fatigue or fuelling)' };
}
