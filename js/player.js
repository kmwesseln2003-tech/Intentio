// Workout picker and player screen.
import { fromJson, parseWorkoutFile, totalDuration, WorkoutRun, formatTime, targetWatts } from './workouts.js';
import { LIBRARY } from './library.js';
import { drawWorkout } from './chart.js';
import { saveRide, lapsFromSamples, summarize } from './rides.js';
import { setupBuilder, defToRows, intervalsToRows } from './builder.js';

const $ = (id) => document.getElementById(id);
const FTP_KEY = 'intentio.ftp';
const CUSTOM_KEY = 'intentio.workouts';

const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => localStorage.setItem(key, JSON.stringify(value));

// deps: { reading(): latest sensor values, erg: { set(w), off() }, onRunChange(running),
//         keepScreenOn(), onRideSaved(ride) }
export function setupPlayer(deps) {
  let selected = null;   // { id, workout, custom }
  let run = null;
  let timer = null;
  let lastTarget = undefined;
  let idleSince = null;
  let autoPaused = false;
  let audio = null;
  let distance = 0;
  let startedAt = 0;

  $('ftp').value = load(FTP_KEY, 200);
  $('ftp').addEventListener('change', () => {
    const v = Math.round(Number($('ftp').value));
    if (v >= 50 && v <= 600) save(FTP_KEY, v); else $('ftp').value = load(FTP_KEY, 200);
    renderList();
  });
  const ftp = () => Number($('ftp').value) || 200;

  // ---- picker ----
  function allWorkouts() {
    const builtIn = LIBRARY.map((def) => ({ id: def.id, workout: fromJson(def), custom: false }));
    const custom = load(CUSTOM_KEY, []).map((c) => ({ id: c.id, workout: c.workout, def: c.def, custom: true }));
    return [...custom, ...builtIn];
  }

  function renderList() {
    const list = $('workout-list');
    list.innerHTML = '';
    for (const item of allWorkouts()) {
      const li = document.createElement('li');
      li.className = 'workout-item' + (selected?.id === item.id ? ' selected' : '');
      li.innerHTML = `
        <div class="wi-head">
          <span class="wi-name"></span>
          <span class="wi-time">${formatTime(totalDuration(item.workout))}</span>
        </div>
        <canvas class="wi-chart"></canvas>
        <div class="wi-desc"></div>`;
      li.querySelector('.wi-name').textContent = item.workout.name;
      li.querySelector('.wi-desc').textContent = item.workout.description || '';
      if (item.custom) {
        const edit = document.createElement('button');
        edit.className = 'link'; edit.textContent = 'Edit';
        edit.addEventListener('click', (e) => {
          e.stopPropagation();
          openBuilder({
            id: item.id, name: item.workout.name, description: item.workout.description,
            rows: item.def ? defToRows(item.def) : intervalsToRows(item.workout.intervals),
          });
        });
        li.querySelector('.wi-head').appendChild(edit);
        const del = document.createElement('button');
        del.className = 'link'; del.textContent = 'Remove';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          save(CUSTOM_KEY, load(CUSTOM_KEY, []).filter((c) => c.id !== item.id));
          if (selected?.id === item.id) selected = null;
          renderList();
        });
        li.querySelector('.wi-head').appendChild(del);
      }
      li.addEventListener('click', () => { selected = item; renderList(); });
      list.appendChild(li);
      requestAnimationFrame(() => drawWorkout(li.querySelector('canvas'), item.workout, { ftp: ftp() }));
    }
    $('start-workout').disabled = !selected;
    $('start-workout').textContent = selected ? `Start ${selected.workout.name}` : 'Pick a workout';
  }

  const builder = setupBuilder({
    getFtp: ftp,
    onSave: (def, id) => {
      const workout = fromJson(def);
      const all = load(CUSTOM_KEY, []);
      const newId = id ?? `custom-${Date.now()}`;
      const entry = { id: newId, def, workout };
      const i = all.findIndex((c) => c.id === id);
      if (i >= 0) all[i] = entry; else all.unshift(entry);
      save(CUSTOM_KEY, all);
      selected = { id: newId, workout, def, custom: true };
      $('import-msg').textContent = `Saved “${workout.name}”.`;
      $('import-msg').className = 'muted';
    },
    onClose: () => { document.body.classList.remove('building'); renderList(); },
  });
  function openBuilder(opts) {
    document.body.classList.add('building');
    builder.open(opts);
  }
  $('new-workout').addEventListener('click', () => openBuilder());

  $('import-btn').addEventListener('click', () => $('import-file').click());
  $('import-file').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const workout = parseWorkoutFile(file.name, await file.text());
      const id = `custom-${Date.now()}`;
      save(CUSTOM_KEY, [{ id, workout }, ...load(CUSTOM_KEY, [])]);
      selected = { id, workout, custom: true };
      $('import-msg').textContent = `Added “${workout.name}”.`;
      $('import-msg').className = 'muted';
    } catch (err) {
      $('import-msg').textContent = `Couldn't read ${file.name}: ${err.message}`;
      $('import-msg').className = 'error-text';
    }
    renderList();
  });

  // ---- player ----
  function beep(freq = 880, ms = 120) {
    if (!audio) return;
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.value = 0.15;
    o.connect(g).connect(audio.destination);
    o.start(); o.stop(audio.currentTime + ms / 1000);
  }

  function start() {
    if (!selected) return;
    try { audio = audio ?? new (window.AudioContext || window.webkitAudioContext)(); audio.resume(); } catch { /* no sound */ }
    run = new WorkoutRun(selected.workout, { ftp: ftp() });
    lastTarget = undefined; idleSince = null; autoPaused = false;
    distance = 0; startedAt = Date.now();
    $('workout-picker').hidden = true;
    $('player').hidden = false;
    $('player-name').textContent = selected.workout.name;
    deps.onRunChange(true);
    deps.keepScreenOn();
    applyTarget();
    render();
    let last = performance.now();
    timer = setInterval(() => {
      const now = performance.now();
      const dt = (now - last) / 1000;
      last = now;
      tick(dt);
    }, 1000);
  }

  function tick(dt) {
    const r = deps.reading();
    // Auto-pause when you stop pedaling (only if we know cadence/power).
    const pedaling = r.cadence === undefined ? true : (r.cadence > 0 || (r.power ?? 0) > 0);
    if (!pedaling) idleSince ??= performance.now(); else idleSince = null;
    autoPaused = idleSince !== null && performance.now() - idleSince > 3000;

    const before = run.position.index;
    if (!autoPaused && !run.paused) {
      distance += ((r.speed ?? 0) / 3.6) * dt;
      run.tick(dt, { at: Date.now(), power: r.power, cadence: r.cadence, heartRate: r.heartRate, speed: r.speed, distance });
    }
    const p = run.position;
    if (p.index !== before && !run.done) beep(1320, 250);
    else if (!p.done && p.remaining <= 3.5 && p.remaining > 0.5 && !run.paused && !autoPaused) beep();

    applyTarget();
    render();
    if (run.done) finish();
  }

  function applyTarget() {
    const target = run.paused || run.done ? null : run.target;
    if (target === lastTarget) return;
    lastTarget = target;
    if (target === null) deps.erg.off(); else deps.erg.set(target);
  }

  function render() {
    const p = run.position;
    const next = run.workout.intervals[p.index + 1];
    $('iv-label').textContent = p.done ? 'Done!' : p.interval.label;
    $('iv-remaining').textContent = formatTime(p.remaining);
    $('iv-target').textContent = run.target === null ? 'Free ride' : `${run.target} W`;
    $('iv-next').textContent = next
      ? `Next: ${next.label}, ${formatTime(next.duration)} @ ${next.from === null ? 'free ride' : `${targetWatts(next.from, run.ftp, run.intensity)} W`}`
      : 'Last interval';
    $('elapsed').textContent = `${formatTime(run.elapsed)} / ${formatTime(run.total)}`;
    $('intensity').textContent = `${Math.round(run.intensity * 100)}%`;
    $('pause').textContent = run.paused ? 'Resume' : 'Pause';
    $('pause').classList.toggle('secondary', !run.paused);
    $('player-state').textContent = run.paused ? 'Paused' : autoPaused ? 'Paused: start pedaling to continue' : '';
    $('power-target').textContent = run.target === null ? '' : `/ ${run.target}`;
    drawWorkout($('player-chart'), run.workout, { elapsed: run.elapsed, samples: run.samples, ftp: run.ftp, intensity: run.intensity });
  }

  async function finish() {
    clearInterval(timer); timer = null;
    deps.erg.off();
    $('player-controls').hidden = true;
    $('summary').hidden = false;
    beep(660, 400);
    deps.onRunChange(false);
    const samples = run.samples;
    const sum = summarize(samples, run.ftp);
    $('summary-text').textContent = [
      `Time ${formatTime(sum.duration)}`,
      sum.avgPower ? `avg ${sum.avgPower} W` : null,
      sum.normalizedPower ? `NP ${sum.normalizedPower} W` : null,
      sum.avgHeartRate ? `${sum.avgHeartRate} bpm` : null,
      `${sum.kilojoules} kJ`,
      sum.tss ? `TSS ${sum.tss}` : null,
    ].filter(Boolean).join(' · ');
    if (samples.length < 60) { $('summary-saved').textContent = 'Under a minute, so not saved.'; return; }
    const ride = {
      id: `ride-${startedAt}`,
      name: run.workout.name,
      startedAt,
      ftp: run.ftp,
      samples,
      laps: lapsFromSamples(samples),
      summary: sum,
    };
    try {
      await saveRide(ride);
      $('summary-saved').textContent = 'Saved to Ride history.';
      deps.onRideSaved?.(ride);
    } catch (err) {
      $('summary-saved').textContent = `Couldn't save this ride: ${err.message}`;
    }
  }

  function close() {
    clearInterval(timer); timer = null;
    if (run && !run.done) deps.erg.off();
    run = null;
    $('player').hidden = true;
    $('summary').hidden = true;
    $('player-controls').hidden = false;
    $('workout-picker').hidden = false;
    $('power-target').textContent = '';
    deps.onRunChange(false);
    renderList();
  }

  $('start-workout').addEventListener('click', start);
  $('pause').addEventListener('click', () => { run.paused = !run.paused; applyTarget(); render(); });
  $('skip').addEventListener('click', () => { run.skip(); applyTarget(); render(); if (run.done) finish(); });
  $('back').addEventListener('click', () => { run.back(); applyTarget(); render(); });
  $('int-down').addEventListener('click', () => { run.adjustIntensity(-0.05); applyTarget(); render(); });
  $('int-up').addEventListener('click', () => { run.adjustIntensity(0.05); applyTarget(); render(); });
  $('end').addEventListener('click', () => {
    if (run.samples.length < 60) { close(); return; }
    finish();
  });
  $('close-summary').addEventListener('click', close);
  window.addEventListener('resize', () => (run ? render() : renderList()));

  renderList();
}
