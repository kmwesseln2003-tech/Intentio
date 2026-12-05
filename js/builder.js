// In-app workout builder. Produces Intentio JSON workouts (see workouts.js).
import { fromJson, totalDuration, formatTime } from './workouts.js?v=1796505070';
import { drawWorkout } from './chart.js?v=1796505070';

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
export function rowsToDef(name, description, rows) {
  const steps = rows.map((r) => {
    switch (r.type) {
      case 'steady': return { seconds: parseDuration(r.duration), power: n(r.power), ...(r.label ? { label: r.label } : {}) };
      case 'ramp': return { seconds: parseDuration(r.duration), from: n(r.from), to: n(r.to), ...(r.label ? { label: r.label } : {}) };
      case 'free': return { seconds: parseDuration(r.duration), free: true, label: r.label || 'Free ride' };
      case 'hr': return { seconds: parseDuration(r.duration), hrZone: n(r.zone), ...(r.label ? { label: r.label } : {}) };
      case 'intervals': return {
        repeat: Math.max(1, Math.round(n(r.repeat))),
        steps: [
          { seconds: parseDuration(r.onDuration), power: n(r.onPower), label: r.label || 'On' },
          { seconds: parseDuration(r.offDuration), power: n(r.offPower), label: 'Recover' },
        ],
      };
      default: throw new Error(`Unknown step type ${r.type}`);
    }
  });
  return { name: name.trim() || 'My workout', description: description.trim(), steps };
}

export function defToRows(def) {
  return def.steps.map((s) => {
    const seconds = (s.seconds ?? 0) + (s.minutes ?? 0) * 60 + (s.duration ?? 0);
    if (s.repeat) {
      const [on, off] = s.steps;
      const sec = (x) => (x.seconds ?? 0) + (x.minutes ?? 0) * 60;
      return { type: 'intervals', repeat: s.repeat, onDuration: dur(sec(on)), onPower: pctOf(on.power), offDuration: dur(sec(off ?? { seconds: 0 })), offPower: pctOf(off?.power ?? 50), label: on.label === 'On' ? '' : on.label ?? '' };
    }
    if (s.free) return { type: 'free', duration: dur(seconds), label: s.label ?? '' };
    if (s.hrZone !== undefined) return { type: 'hr', duration: dur(seconds), zone: s.hrZone, label: s.label ?? '' };
    if (s.power !== undefined) return { type: 'steady', duration: dur(seconds), power: pctOf(s.power), label: s.label ?? '' };
    return { type: 'ramp', duration: dur(seconds), from: pctOf(s.from), to: pctOf(s.to), label: s.label ?? '' };
  });
}

// For workouts imported from .zwo (stored as flat intervals).
export function intervalsToRows(intervals) {
  return intervals.map((iv) => {
    if (iv.from === null) return { type: 'free', duration: dur(iv.duration), label: iv.label };
    if (iv.hrZone) return { type: 'hr', duration: dur(iv.duration), zone: iv.hrZone, label: iv.label };
    if (iv.from === iv.to) return { type: 'steady', duration: dur(iv.duration), power: pctOf(iv.from), label: iv.label };
    return { type: 'ramp', duration: dur(iv.duration), from: pctOf(iv.from), to: pctOf(iv.to), label: iv.label };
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
const TYPE_NAMES = { steady: 'Steady', ramp: 'Ramp', intervals: 'Intervals', free: 'Free ride', hr: 'Heart rate' };

// UI. onSave(def, id) is called with the JSON definition; onClose() when leaving.
export function setupBuilder({ getFtp, onSave, onClose }) {
  const $ = (id) => document.getElementById(id);
  let rows = [];
  let editingId = null;

  function preview() {
    $('builder-error').textContent = '';
    try {
      const workout = fromJson(rowsToDef($('builder-name').value, '', rows));
      $('builder-total').textContent = formatTime(totalDuration(workout));
      drawWorkout($('builder-chart'), workout, { ftp: getFtp() });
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
      head.textContent = TYPE_NAMES[r.type];
      li.appendChild(head);
      const fields = document.createElement('div');
      fields.className = 'step-fields';
      for (const [key, label, type, placeholder] of FIELDS[r.type]) {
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
    open({ id = null, name = '', description = '', rows: initial } = {}) {
      editingId = id;
      $('builder-title').textContent = id ? 'Edit workout' : 'New workout';
      $('builder-name').value = name;
      $('builder-desc').value = description;
      rows = initial ? initial.map((r) => ({ ...r })) : [NEW_ROW.ramp(), NEW_ROW.intervals(), { type: 'ramp', duration: '5:00', from: 60, to: 40, label: 'Cool down' }];
      $('builder').hidden = false;
      render();
      $('builder').scrollIntoView({ behavior: 'smooth' });
    },
  };
}
