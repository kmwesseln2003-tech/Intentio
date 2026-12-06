// Workout picker and player screen.
import { fromJson, parseWorkoutFile, totalDuration, WorkoutRun, formatTime, targetWatts } from './workouts.js?v=1796529843';
import { NORWEGIAN } from './library-norwegian.js?v=1796529843';
import { TRI } from './library-tri.js?v=1796529843';
import { LIBRARY } from './library.js?v=1796529843';
import { flash } from './ui.js?v=1796529843';
import { drawWorkout, zoneColor } from './chart.js?v=1796529843';
import { powerBests } from './progress.js?v=1796529843';
import { saveRide, lapsFromSamples, summarize } from './rides.js?v=1796529843';
import { setupBuilder, defToRows, intervalsToRows } from './builder.js?v=1796529843';
import { loadProfile, saveProfile } from './profile.js?v=1796529843';
import { unlock, beep, say, spokenDuration } from './audio.js?v=1796529843';
import { hrZoneRanges, timeInZones, hrEfficiency } from './zones.js?v=1796529843';
import { store } from './users.js?v=1796529843';

const $ = (id) => document.getElementById(id);
const CUSTOM_KEY = 'intentio.workouts';

const load = (key, fallback) => {
  try { return JSON.parse(store.get(key)) ?? fallback; } catch { return fallback; }
};
const save = (key, value) => store.set(key, JSON.stringify(value));

// deps: { reading(): latest sensor values, erg: { set(w), off() }, onRunChange(running),
//         keepScreenOn(), onRideSaved(ride) }
export function setupPlayer(deps) {
  let selected = null;   // { id, workout, custom }
  let run = null;
  let timer = null;
  let lastTarget = undefined;
  let idleSince = null;
  let autoPaused = false;
  let announced = -1;
  let rampFail = 0;
  let ringIndex = -1;
  const RING = 2 * Math.PI * 54;
  let distance = 0;
  let startedAt = 0;

  function renderProfile() {
    const p = loadProfile();
    $('ftp').value = p.ftp;
    $('lthr').value = p.lthr ?? '';
    $('maxhr').value = p.maxHr ?? '';
    const z = hrZoneRanges(p);
    $('zones-text').textContent = z
      ? 'HR zones: ' + z.map((r) => `Z${r.zone} ${r.high === null ? `${r.low}+` : r.low === 0 ? `<${r.high}` : `${r.low}–${r.high - 1}`}`).join(' · ')
        + (p.lthr ? '' : ' (estimated from max HR)')
      : 'Set threshold HR or max HR to see heart rate zones.';
    deps.onProfile?.(p);
  }
  for (const [id, key] of [['ftp', 'ftp'], ['lthr', 'lthr'], ['maxhr', 'maxHr']]) {
    $(id).addEventListener('change', () => { saveProfile({ [key]: $(id).value }); renderProfile(); renderList(); });
  }
  renderProfile();
  const ftp = () => loadProfile().ftp;

  // ---- picker ----
  function allWorkouts() {
    const builtIn = [...LIBRARY, ...TRI, ...NORWEGIAN].map((def) => ({ id: def.id, workout: fromJson(def), custom: false, group: def.group ?? 'Classic workouts' }));
    const custom = load(CUSTOM_KEY, []).map((c) => ({ id: c.id, workout: c.workout, def: c.def, custom: true, group: 'My workouts' }));
    return [...custom, ...builtIn];
  }

  function renderList() {
    const list = $('workout-list');
    list.innerHTML = '';
    let group = null;
    for (const item of allWorkouts()) {
      if (item.group !== group) {
        group = item.group;
        const h = document.createElement('li');
        h.className = 'wl-group';
        h.textContent = group;
        if (group === 'Norwegian method') {
          const note = document.createElement('span');
          note.className = 'muted small-text';
          note.textContent = ' · threshold work steered by %FTP with a heart-rate cap instead of lactate. Set max HR in settings.';
          h.append(note);
        }
        list.appendChild(h);
      }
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
      if (item.workout.source) {
        const a = document.createElement('a');
        a.className = 'wi-source small-link'; a.href = item.workout.source.url; a.target = '_blank'; a.rel = 'noopener';
        a.textContent = `Source: ${item.workout.source.title} ↗`;
        a.addEventListener('click', (e) => e.stopPropagation());
        li.appendChild(a);
      }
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

  function start() {
    if (!selected) return;
    unlock();
    run = new WorkoutRun(selected.workout, { ftp: ftp(), profile: loadProfile() });
    lastTarget = undefined; idleSince = null; autoPaused = false; announced = -1; rampFail = 0;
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
    const wasAutoPaused = autoPaused;
    autoPaused = idleSince !== null && performance.now() - idleSince > 3000;
    if (wasAutoPaused && !autoPaused) run.resume(); // ease power back in

    const before = run.position.index;
    if (!autoPaused && !run.paused) {
      distance += ((r.speed ?? 0) / 3.6) * dt;
      run.tick(dt, { at: Date.now(), power: r.power, cadence: r.cadence, heartRate: r.heartRate, speed: r.speed, distance });
    }
    const p = run.position;
    if (p.index !== before && !run.done) { beep(1320, 250); announceNow(p); flash($('player'), 'iv-flash', 1200); }
    else if (!p.done && p.remaining <= 10.5 && p.remaining > 4 && p.interval.duration > 20 && announced !== p.index && !run.paused && !autoPaused) announceNext(p);
    else if (!p.done && p.remaining <= 3.5 && p.remaining > 0.5 && !run.paused && !autoPaused) beep();

    // Ramp test: end by itself once you can't hold the step (power under 60% of target for 10 s).
    if (run.workout.test === 'ramp' && p.index >= 2 && run.target && !run.paused) {
      rampFail = (r.power ?? run.target) < run.target * 0.6 ? rampFail + dt : 0;
      if (rampFail >= 10) { say('Test over. Nice work.'); finish(); return; }
    }

    applyTarget();
    render();
    if (run.done) finish();
  }

  // Spoken cues: what's coming 10 s before a change, and the new target when it starts.
  function describe(iv) {
    if (!iv) return '';
    const what = iv.from === null ? 'free ride' : iv.hrZone ? `heart rate zone ${iv.hrZone}` : `${targetWatts(iv.from, run.ftp, run.intensity)} watts`;
    return `${spokenDuration(iv.duration)} at ${what}`;
  }
  function announceNext(p) {
    announced = p.index;
    const next = run.workout.intervals[p.index + 1];
    say(next ? `In 10 seconds: ${next.label || 'next'}, ${describe(next)}` : 'Last 10 seconds. Finish strong!');
  }
  function announceNow(p) {
    // Only speak on short gaps if the 10 s warning didn't already cover it.
    if (announced !== p.index - 1) say(`${p.interval.label || 'Next'}: ${describe(p.interval)}`);
  }

  function applyTarget() {
    const target = run.paused || run.done || autoPaused ? null : run.target;
    if (target === lastTarget) return;
    lastTarget = target;
    if (target === null) deps.erg.off(); else deps.erg.set(target);
  }

  function render() {
    const p = run.position;
    const next = run.workout.intervals[p.index + 1];
    $('iv-label').textContent = p.done ? 'Done!' : p.interval.label;
    $('iv-remaining').textContent = formatTime(p.remaining);
    const hr = run.hrRange;
    $('iv-target').textContent = run.target === null ? 'Free ride'
      : hr ? `HR ${hr.low}–${hr.high === null ? '' : hr.high - 1}` : `${run.target} W`;
    $('iv-sub').textContent = hr ? `ERG ${run.target} W, adjusting to your heart rate`
      : p.interval?.hrZone ? 'Set threshold or max HR to steer by heart rate'
      : run.workout.test === 'ramp' && p.index >= 1 ? `Keep going until you can't hold it. Best minute so far: ${powerBests(run.samples, [60])[60] ?? '–'} W`
      : run.capped ? `HR above ${run.hrCapBpm} bpm cap: eased ${Math.round((1 - run.capFactor) * 100)}%`
      : run.hrCapBpm ? `HR cap ${run.hrCapBpm} bpm` : p.interval?.hrCap ? 'Set max HR to use this step’s heart rate cap' : '';
    $('iv-next').textContent = next
      ? `Next: ${next.label}, ${formatTime(next.duration)} @ ${next.from === null ? 'free ride' : `${targetWatts(next.from, run.ftp, run.intensity)} W`}`
      : 'Last interval';
    $('elapsed').textContent = `${formatTime(run.elapsed)} / ${formatTime(run.total)} · ridden ${formatTime(run.samples.length)}`;
    $('intensity').textContent = `${Math.round(run.intensity * 100)}%`;
    $('pause').textContent = run.paused ? 'Resume' : 'Pause';
    $('pause').classList.toggle('secondary', !run.paused);
    $('player-state').textContent = run.paused ? 'Paused'
      : autoPaused ? 'Paused: start pedaling to continue'
      : run.lowCadence ? 'Cadence low: target eased. Spin above 70 rpm'
      : run.rampLeft > 0 ? 'Easing back in…' : '';
    $('power-target').textContent = run.target === null ? '' : `/ ${run.target}`;
    drawWorkout($('player-chart'), run.workout, { elapsed: run.elapsed, samples: run.samples, ftp: run.ftp, intensity: run.intensity, maxHr: run.profile.maxHr });
    const frac = p.done ? 1 : p.into / p.interval.duration;
    $('iv-progress').style.width = `${frac * 100}%`;
    // Countdown ring: empties as the interval runs out, coloured by the interval's power zone.
    const ring = $('iv-ring');
    const color = p.done ? '#22c55e' : zoneColor(p.fraction ?? null);
    ring.style.stroke = color;
    $('player').style.setProperty('--iv-color', color);
    if (ringIndex !== p.index) { ring.style.transition = 'none'; ringIndex = p.index; requestAnimationFrame(() => { ring.style.transition = ''; }); }
    ring.style.strokeDashoffset = String(RING * frac);
    deps.onTarget?.(run.paused || autoPaused ? null : run.target);
  }

  async function finish() {
    clearInterval(timer); timer = null;
    deps.erg.off();
    beep(660, 400);
    const samples = run.samples;
    const sum = summarize(samples, run.ftp);
    sum.timeInZones = hrZoneRanges(run.profile) ? timeInZones(samples, run.profile) : null;
    sum.hrEfficiency = hrEfficiency(samples);
    const ride = {
      id: `ride-${startedAt}`,
      name: run.workout.name,
      startedAt,
      ftp: run.ftp,
      samples,
      laps: lapsFromSamples(samples),
      summary: sum,
    };
    ride.lapLabels = ride.laps.map((l) => run.workout.intervals[samples[l.startIndex].iv]?.label);
    if (run.workout.test === 'ramp') {
      // Standard ramp test estimate: FTP ≈ 75% of the best 1-minute power.
      const best1 = powerBests(samples, [60])[60];
      if (best1) ride.ftpTest = { best1, ftp: Math.round(best1 * 0.75), previous: run.ftp };
    }
    close();
    if (samples.length < 60) { deps.onFinished?.(ride, 'Under a minute, so not saved.', false); return; }
    try {
      await saveRide(ride);
      deps.onFinished?.(ride, 'Saved to Ride history.', true);
    } catch (err) {
      deps.onFinished?.(ride, `Couldn't save this ride: ${err.message}`, false);
    }
  }

  function close() {
    clearInterval(timer); timer = null;
    if (run && !run.done) deps.erg.off();
    run = null;
    $('player').hidden = true;
    $('workout-picker').hidden = false;
    $('power-target').textContent = '';
    deps.onRunChange(false);
    renderList();
  }


  $('start-workout').addEventListener('click', start);
  $('pause').addEventListener('click', () => { if (run.paused) run.resume(); else run.pause(); applyTarget(); render(); });
  $('skip').addEventListener('click', () => { run.skip(); applyTarget(); render(); if (run.done) finish(); });
  $('back').addEventListener('click', () => { run.back(); applyTarget(); render(); });
  $('int-down').addEventListener('click', () => { run.adjustIntensity(-0.05); applyTarget(); render(); });
  $('int-up').addEventListener('click', () => { run.adjustIntensity(0.05); applyTarget(); render(); });
  $('end').addEventListener('click', () => {
    if (run.samples.length < 60) { close(); return; }
    finish();
  });
  window.addEventListener('resize', () => (run ? render() : renderList()));

  renderList();
}

// Stacked bar of time in each HR zone.
export function renderZoneBar(el, tiz) {
  el.innerHTML = '';
  if (!tiz) return;
  const total = tiz.reduce((a, b) => a + b, 0);
  if (!total) return;
  tiz.forEach((sec, i) => {
    if (!sec) return;
    const seg = document.createElement('span');
    seg.className = `z z${i + 1}`;
    seg.style.flex = String(sec);
    seg.title = `Z${i + 1}: ${formatTime(sec)}`;
    if (sec / total > 0.08) seg.textContent = `Z${i + 1} ${Math.round((sec / total) * 100)}%`;
    el.appendChild(seg);
  });
}
