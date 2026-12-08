// In-app workout builder. Produces Intentio JSON workouts (see workouts.js).
import { fromJson, totalDuration, formatTime, kcalFromKj } from './workouts.js?v=1796768237';
import { drawWorkout } from './chart.js?v=1796768237';
import { hrZoneRanges } from './zones.js?v=1796768237';

// "5" -> 300 s, "5:30" -> 330 s, "0:45" -> 45 s, "1:02:00" -> 3720 s
export function parseDuration(text) {
  const t = String(text).trim();
  if (!t) return NaN;
  if (!t.includes(':')) return Math.round(Number(t) * 60);
  const parts = t.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return NaN;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

const dur = (sec) => formatTime(sec);
const n = (v) => (v === '' || v === null || v === undefined ? NaN : Number(v));

// Builder rows <-> Intentio JSON steps
const cap = (r, key = 'hrCap') => (n(r[key]) > 0 ? { hrCap: n(r[key]) } : {});

export function rowsToDef(name, description, rows) {
  const steps = rows.map((r) => {
    switch (r.type) {
      case 'steady': return { seconds: parseDuration(r.duration), power: n(r.power), ...(r.label ? { label: r.label } : {}), ...cap(r) };
      case 'ramp': return { seconds: parseDuration(r.duration), from: n(r.from), to: n(r.to), ...(r.label ? { label: r.label } : {}), ...cap(r) };
      case 'free': return { seconds: parseDuration(r.duration), free: true, label: r.label || 'Free ride' };
      case 'hr': return { seconds: parseDuration(r.duration), hrZone: n(r.zone), ...(r.label ? { label: r.label } : {}) };
      case 'intervals': return {
        repeat: Math.max(1, Math.round(n(r.repeat))),
        steps: [
          { seconds: parseDuration(r.onDuration), power: n(r.onPower), ...(r.label ? { label: r.label } : {}), ...cap(r) }, // no name: named by zone ("VO2 max")
          { seconds: parseDuration(r.offDuration), power: n(r.offPower), label: r.offLabel || 'Recover', ...cap(r, 'offHrCap') },
        ],
      };
      default: throw new Error(`Unknown step type ${r.type}`);
    }
  });
  return { name: name.trim() || 'My workout', description: description.trim(), steps };
}

const secOf = (s) => (s.seconds ?? 0) + (s.minutes ?? 0) * 60 + (s.duration ?? 0);
const isSteady = (s) => s && !s.repeat && !s.free && s.hrZone === undefined && (s.power !== undefined || (s.from !== undefined && (s.to === undefined || s.to === s.from)));
const powerOf = (s) => s.power ?? s.from;

// One step -> one builder row (repeats are handled by defToRows).
function stepToRow(s) {
  const seconds = secOf(s);
  const extra = s.hrCap ? { hrCap: s.hrCap } : {};
  if (s.free) return { type: 'free', duration: dur(seconds), label: s.label ?? '' };
  if (s.hrZone !== undefined) return { type: 'hr', duration: dur(seconds), zone: s.hrZone, label: s.label ?? '' };
  if (s.power !== undefined) return { type: 'steady', duration: dur(seconds), power: pctOf(s.power), label: s.label ?? '', ...extra };
  return { type: 'ramp', duration: dur(seconds), from: pctOf(s.from), to: pctOf(s.to ?? s.from), label: s.label ?? '', ...extra };
}

// Intentio JSON -> builder rows. A repeat of one steady "on" and one steady
// "off" step becomes an Intervals row; any other repeat (three steps, ramps,
// nested repeats) is spelled out step by step so nothing is lost.
export function defToRows(def) {
  const rows = [];
  const walk = (steps) => {
    for (const s of steps) {
      if (!s.repeat) { rows.push(stepToRow(s)); continue; }
      const [on, off] = s.steps ?? [];
      if (s.steps?.length === 2 && isSteady(on) && isSteady(off)) {
        const row = { type: 'intervals', repeat: s.repeat, onDuration: dur(secOf(on)), onPower: pctOf(powerOf(on)), offDuration: dur(secOf(off)), offPower: pctOf(powerOf(off)), label: on.label === 'On' ? '' : on.label ?? '' };
        if (off.label && off.label !== 'Recover') row.offLabel = off.label;
        if (on.hrCap) row.hrCap = on.hrCap;
        if (off.hrCap) row.offHrCap = off.hrCap;
        rows.push(row);
      } else {
        for (let i = 0; i < s.repeat; i++) walk(s.steps ?? []);
      }
    }
  };
  walk(def.steps ?? []);
  return rows;
}

// For workouts imported from .zwo (stored as flat intervals).
export function intervalsToRows(intervals) {
  return intervals.map((iv) => {
    if (iv.from === null) return { type: 'free', duration: dur(iv.duration), label: iv.label };
    if (iv.hrZone) return { type: 'hr', duration: dur(iv.duration), zone: iv.hrZone, label: iv.label };
    const extra = iv.hrCap ? { hrCap: iv.hrCap } : {};
    if (iv.from === iv.to) return { type: 'steady', duration: dur(iv.duration), power: pctOf(iv.from), label: iv.label, ...extra };
    return { type: 'ramp', duration: dur(iv.duration), from: pctOf(iv.from), to: pctOf(iv.to), label: iv.label, ...extra };
  });
}

const pctOf = (v) => (v > 3 ? v : Math.round(v * 100));

const NEW_ROW = {
  steady: () => ({ type: 'steady', duration: '5:00', power: 75, label: '' }),
  ramp: () => ({ type: 'ramp', duration: '10:00', from: 45, to: 75, label: 'Warm up' }),
  intervals: () => ({ type: 'intervals', repeat: 4, onDuration: '4:00', onPower: 105, offDuration: '4:00', offPower: 55, label: '' }),
  free: () => ({ type: 'free', duration: '5:00', label: '' }),
  hr: () => ({ type: 'hr', duration: '20:00', zone: 2, label: '' }),
};

const FIELDS = {
  steady: [['duration', 'Time', 'text', 'mm:ss'], ['power', '% FTP', 'number']],
  ramp: [['duration', 'Time', 'text', 'mm:ss'], ['from', 'From %', 'number'], ['to', 'To %', 'number']],
  intervals: [['repeat', 'Repeats', 'number'], ['onDuration', 'On', 'text', 'mm:ss'], ['onPower', 'On %', 'number'], ['offDuration', 'Off', 'text', 'mm:ss'], ['offPower', 'Off %', 'number']],
  free: [['duration', 'Time', 'text', 'mm:ss']],
  hr: [['duration', 'Time', 'text', 'mm:ss'], ['zone', 'HR zone 1–5', 'number']],
};
// Optional fields, shown only on rows that already have them (copied workouts).
const OPTIONAL = {
  steady: [['hrCap', 'HR cap % max', 'number']],
  ramp: [['hrCap', 'HR cap % max', 'number']],
  intervals: [['hrCap', 'On HR cap %', 'number'], ['offLabel', 'Off name', 'text'], ['offHrCap', 'Off HR cap %', 'number']],
};
const fieldsFor = (r) => [...FIELDS[r.type], ...(OPTIONAL[r.type] ?? []).filter(([key]) => r[key] !== undefined)];

// What a row asks for in watts at this FTP, e.g. "225 W", "135 → 225 W".
export function rowWatts(r, ftp, hrRanges = null) {
  const w = (p) => { const v = n(p); return v >= 0 ? Math.round((v > 3 ? v / 100 : v) * ftp) : null; };
  switch (r.type) {
    case 'steady': { const a = w(r.power); return a === null ? '' : `${a} W`; }
    case 'ramp': { const a = w(r.from), b = w(r.to); return a === null || b === null ? '' : a === b ? `${a} W` : `${a} → ${b} W`; }
    case 'intervals': {
      const a = w(r.onPower), b = w(r.offPower);
      const reps = Math.max(1, Math.round(n(r.repeat)) || 1);
      const total = reps * ((parseDuration(r.onDuration) || 0) + (parseDuration(r.offDuration) || 0));
      return [a !== null && b !== null ? `${a} / ${b} W` : '', total > 0 ? formatTime(total) : ''].filter(Boolean).join(' · ');
    }
    case 'hr': {
      const z = hrRanges?.[Math.round(n(r.zone)) - 1];
      return z ? `${z.low}–${z.high === null ? '' : z.high - 1} bpm` : 'ERG steers';
    }
    case 'free': return 'ERG off';
    default: return '';
  }
}

// Rough numbers for a whole workout at this FTP: average and normalized power,
// TSS and calories (kcal ≈ kJ of work for a typical 24% efficient rider).
export function estimate(workout, ftp) {
  const watts = [];
  for (const iv of workout.intervals) {
    for (let t = 0; t < iv.duration; t++) {
      const f = iv.from === null ? 0.55 : iv.from + (iv.to - iv.from) * (t / iv.duration);
      watts.push(f * ftp);
    }
  }
  if (!watts.length) return null;
  const kj = watts.reduce((a, b) => a + b, 0) / 1000;
  let np = null;
  if (watts.length >= 30) {
    let sum = 0, acc = 0, k = 0;
    for (let i = 0; i < watts.length; i++) {
      sum += watts[i];
      if (i >= 30) sum -= watts[i - 30];
      if (i >= 29) { acc += (sum / 30) ** 4; k++; }
    }
    np = (acc / k) ** 0.25;
  }
  const IF = np ? np / ftp : null;
  return {
    avg: Math.round(kj * 1000 / watts.length),
    np: np ? Math.round(np) : null,
    tss: IF ? Math.round((watts.length * np * IF) / (ftp * 3600) * 100) : null,
    kj: Math.round(kj),
    kcal: kcalFromKj(kj),
  };
}

const TYPE_NAMES = { steady: 'Steady', ramp: 'Ramp', intervals: 'Intervals', free: 'Free ride', hr: 'Heart rate' };

// UI. onSave(def, id) is called with the JSON definition; onClose() when leaving.
export function setupBuilder({ getFtp, getProfile = () => ({}), onSave, onClose }) {
  const $ = (id) => document.getElementById(id);
  let rows = [];
  let editingId = null;

  function preview() {
    $('builder-error').textContent = '';
    try {
      const workout = fromJson(rowsToDef($('builder-name').value, '', rows));
      const e = estimate(workout, getFtp());
      $('builder-total').textContent = [formatTime(totalDuration(workout)), e?.tss ? `TSS ${e.tss}` : '', e ? `≈ ${e.kcal} kcal` : ''].filter(Boolean).join(' · ');
      drawWorkout($('builder-chart'), workout, { ftp: getFtp(), labels: true });
      $('builder-save').disabled = false;
      return workout;
    } catch (err) {
      $('builder-total').textContent = '';
      $('builder-chart').getContext('2d').clearRect(0, 0, 9999, 9999);
      $('builder-error').textContent = rows.length ? 'Check the highlighted steps: every step needs a time and a power.' : 'Add a step to start.';
      $('builder-save').disabled = true;
      return null;
    }
  }

  function rowValid(r) {
    try { fromJson(rowsToDef('x', '', [r])); return true; } catch { return false; }
  }

  function render() {
    const list = $('builder-steps');
    list.innerHTML = '';
    rows.forEach((r, i) => {
      const li = document.createElement('li');
      li.className = 'step-row' + (rowValid(r) ? '' : ' invalid');
      const head = document.createElement('div');
      head.className = 'step-type';
      head.innerHTML = '<span></span><span class="step-watts"></span>';
      head.firstChild.textContent = TYPE_NAMES[r.type];
      const wattsEl = head.lastChild;
      const showWatts = () => { wattsEl.textContent = rowWatts(r, getFtp(), hrZoneRanges(getProfile())); };
      showWatts();
      li.appendChild(head);
      const fields = document.createElement('div');
      fields.className = 'step-fields';
      for (const [key, label, type, placeholder] of fieldsFor(r)) {
        const l = document.createElement('label');
        l.innerHTML = `<span></span><input>`;
        l.querySelector('span').textContent = label;
        const input = l.querySelector('input');
        input.type = type === 'number' ? 'number' : 'text';
        input.inputMode = type === 'number' ? 'numeric' : 'text';
        if (placeholder) input.placeholder = placeholder;
        input.value = r[key];
        input.addEventListener('input', () => {
          r[key] = input.value;
          li.classList.toggle('invalid', !rowValid(r));
          showWatts();
          preview();
        });
        fields.appendChild(l);
      }
      const nameL = document.createElement('label');
      nameL.className = 'step-label';
      nameL.innerHTML = '<span>Name (optional)</span><input type="text">';
      nameL.querySelector('input').value = r.label ?? '';
      nameL.querySelector('input').addEventListener('input', (e) => { r.label = e.target.value; });
      fields.appendChild(nameL);
      li.appendChild(fields);

      const actions = document.createElement('div');
      actions.className = 'step-actions';
      const btn = (text, title, fn, disabled = false) => {
        const b = document.createElement('button');
        b.className = 'secondary small'; b.textContent = text; b.title = title; b.disabled = disabled;
        b.addEventListener('click', fn);
        actions.appendChild(b);
      };
      btn('↑', 'Move up', () => { [rows[i - 1], rows[i]] = [rows[i], rows[i - 1]]; render(); }, i === 0);
      btn('↓', 'Move down', () => { [rows[i + 1], rows[i]] = [rows[i], rows[i + 1]]; render(); }, i === rows.length - 1);
      btn('⧉', 'Duplicate', () => { rows.splice(i + 1, 0, { ...r }); render(); });
      btn('✕', 'Remove', () => { rows.splice(i, 1); render(); });
      li.appendChild(actions);
      list.appendChild(li);
    });
    preview();
  }

  document.querySelectorAll('[data-add-step]').forEach((b) => b.addEventListener('click', () => {
    rows.push(NEW_ROW[b.dataset.addStep]());
    render();
    $('builder-steps').lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }));
  $('builder-name').addEventListener('input', preview);
  $('builder-cancel').addEventListener('click', () => { $('builder').hidden = true; onClose(); });
  $('builder-save').addEventListener('click', () => {
    if (!preview()) return;
    onSave(rowsToDef($('builder-name').value, $('builder-desc').value, rows), editingId);
    $('builder').hidden = true;
    onClose();
  });
  window.addEventListener('resize', () => { if (!$('builder').hidden) preview(); });

  return {
    open({ id = null, name = '', description = '', rows: initial, copyOf = null } = {}) {
      editingId = id;
      $('builder-title').textContent = id ? 'Edit workout' : copyOf ? `Copy of ${copyOf}` : 'New workout';
      $('builder-name').value = name;
      $('builder-desc').value = description;
      rows = initial ? initial.map((r) => ({ ...r })) : [NEW_ROW.ramp(), NEW_ROW.intervals(), { type: 'ramp', duration: '5:00', from: 60, to: 40, label: 'Cool down' }];
      $('builder').hidden = false;
      render();
      $('builder').scrollIntoView({ behavior: 'smooth' });
    },
  };
}
