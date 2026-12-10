// Workout picker and player screen.
import { fromJson, parseWorkoutFile, totalDuration, WorkoutRun, formatTime, targetWatts } from './workouts.js?v=1796907567';
import { NORWEGIAN } from './library-norwegian.js?v=1796907567';
import { TRI } from './library-tri.js?v=1796907567';
import { LIBRARY } from './library.js?v=1796907567';
import { flash, showEnergy, confirmEnd } from './ui.js?v=1796907567';
import { drawWorkout, drawLive, zoneColor } from './chart.js?v=1796907567';
import { powerBests } from './progress.js?v=1796907567';
import { saveRide, lapsFromSamples, summarize } from './rides.js?v=1796907567';
import { setupBuilder, defToRows, intervalsToRows, estimate } from './builder.js?v=1796907567';
import { loadProfile, saveProfile } from './profile.js?v=1796907567';
import { unlock, beep, say, spokenDuration } from './audio.js?v=1796907567';
import { hrZoneRanges, timeInZones, hrEfficiency, effortZone } from './zones.js?v=1796907567';
import { store, listUsers, currentUser, userLook } from './users.js?v=1796907567';
import { loadKit } from './kit.js?v=1796907567';
import { createRace } from './botrace.js?v=1796907567';
import { gradeAt } from './course.js?v=1796907567';
import { saveCheckpoint, clearCheckpoint } from './recovery.js?v=1796907567';
import { createWorldView, TIMES, TIME_LABELS, WEATHERS, WEATHER_LABELS } from './worldview.js?v=1796907567';
import { renderLiveSpeeds } from './aeroview.js?v=1796907567';
import { saveRide, savePhotos, lapsFromSamples, summarize } from './rides.js?v=1796907735';
import { createMomentTracker } from './moments.js?v=1796907735';
import { gradeAt, trainerGrade } from './course.js?v=1796905544';

const $ = (id) => document.getElementById(id);
const CUSTOM_KEY = 'intentio.workouts';
const WORLD_KEY = 'intentio.workoutWorld';

// The world you ride in during workouts and free rides: a long made-up loop of
// gentle rolling road (it's only scenery; ERG and free-ride targets stay in charge).
let loop = null;
function loopCourse() {
  if (loop) return loop;
  const distance = 120000, ele = [];
  for (let d = 0; d <= distance; d += 10) {
    const k = d / 1000;
    ele.push(Math.round((260 + 22 * Math.sin(k / 3.1) + 9 * Math.sin(k / 0.9 + 1.3) + 4 * Math.sin(k * 2.7)) * 10) / 10);
  }
  loop = { id: 'intentio-world-loop', name: 'Intentio loop', step: 10, ele, distance };
  return loop;
}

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
  let world = null;
  let moments = createMomentTracker(() => null); // best-moment photos (moments.js)
  let race = null;       // bot race in progress (see botrace.js)
  const worldCourse = () => race?.course ?? loopCourse();
  const worldOn = () => store.get(WORLD_KEY) !== 'off';

  // ---- World view during workouts ----
  function showWorld() {
    const on = !!run && worldOn();
    for (const b of document.querySelectorAll('#pw-views button')) b.classList.toggle('on', (b.dataset.pw === 'world') === on);
    $('pw-wrap').hidden = !on;
    // The interval card floats over the world, or sits in the page as before.
    const card = $('interval');
    if (on && card.parentElement !== $('pw-wrap')) $('pw-wrap').append(card);
    if (!on && card.parentElement === $('pw-wrap')) $('pw-wrap').after(card);
    if (!on) { world?.destroy(); world = null; if (document.body.classList.contains('pw-full')) setPwFull(false); return; }
    if (world) { world.resize(); return; }
    const users = listUsers();
    const me = Math.max(0, users.findIndex((u) => u.id === currentUser()));
    const v = createWorldView($('pw-map'), worldCourse(), {
      units: loadProfile().units ?? 'mi',
      color: userLook(users[me] ?? { name: '?' }, me).color,
      zoom: load('intentio.workoutWorldZoom', {}),
      time: store.get('intentio.worldTime') || 'auto',
      weather: store.get('intentio.worldWeather') || 'clear',
      kit: loadKit(),
      bots: race ? true : store.get('intentio.worldBots') !== 'off',
      botMode: race ? 'race' : 'traffic',
      race,
      onZoom: (m, z) => save('intentio.workoutWorldZoom', { [m]: z }),
    });
    world = v;
    $('pw-msg').innerHTML = '<span>Building the world…</span>';
    v.ready.then(() => { if (world === v) $('pw-msg').innerHTML = ''; }).catch((err) => {
      console.warn('World failed', err);
      if (world !== v) return;
      v.destroy(); world = null;
      store.set(WORLD_KEY, 'off'); showWorld();
    });
  }
  for (const b of document.querySelectorAll('#pw-views button')) {
    b.addEventListener('click', () => { store.set(WORLD_KEY, b.dataset.pw); showWorld(); });
  }
  window.addEventListener('resize', () => world?.resize());
  const short = (el, label) => { el.textContent = label; };
  const todLabel = () => short($('pw-tod'), TIME_LABELS[store.get('intentio.worldTime') || 'auto']);
  todLabel();
  // Other riders (steady W/kg pacers) on or off.
  const botsLabel = () => short($('pw-bots'), store.get('intentio.worldBots') === 'off' ? '🚫 Riders off' : '👥 Riders on');
  botsLabel();
  $('pw-bots').addEventListener('click', () => {
    const on = store.get('intentio.worldBots') === 'off';
    store.set('intentio.worldBots', on ? 'on' : 'off'); botsLabel();
    world?.setBots?.(on);
  });
  // Weather: Clear → Cloudy → Fog → Rain.
  const wxLabel = () => short($('pw-wx'), WEATHER_LABELS[store.get('intentio.worldWeather') || 'clear'] ?? WEATHER_LABELS.clear);
  wxLabel();
  $('pw-wx').addEventListener('click', () => {
    const cur = store.get('intentio.worldWeather') || 'clear';
    const next = WEATHERS[(WEATHERS.indexOf(cur) + 1) % WEATHERS.length];
    store.set('intentio.worldWeather', next); wxLabel();
    world?.setWeather?.(next);
  });
  $('pw-tod').addEventListener('click', () => {
    const cur = store.get('intentio.worldTime') || 'auto';
    const next = TIMES[(TIMES.indexOf(cur) + 1) % TIMES.length];
    store.set('intentio.worldTime', next); todLabel();
    world?.setTime?.(next);
  });
  $('pw-zoom-in').addEventListener('click', () => world?.zoomBy(0.5));
  // Full screen: the World fills the screen with the ride numbers, Pause and End along the bottom.
  function setPwFull(on) {
    document.body.classList.toggle('pw-full', on);
    $('pw-full').textContent = on ? '⤡' : '⤢';
    $('pw-full').setAttribute('aria-label', on ? 'Exit full screen' : 'Full screen');
    if (on) document.documentElement.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    syncPwMets();
    requestAnimationFrame(() => { world?.setBottomInset?.(on ? $('pw-mets').offsetHeight + 20 : 0); world?.resize(); });
  }
  $('pw-full').addEventListener('click', () => setPwFull(!document.body.classList.contains('pw-full')));
  $('pw-m-pause').addEventListener('click', () => $('pause').click());
  $('pw-m-end').addEventListener('click', () => $('end').click());
  $('pw-m-skip').addEventListener('click', () => $('skip').click());
  function syncPwMets() {
    if (!document.body.classList.contains('pw-full')) return;
    for (const [from, to] of [['power', 'pw-m-power'], ['cadence', 'pw-m-cadence'], ['heartRate', 'pw-m-hr'], ['speed', 'pw-m-speed'], ['speed-unit', 'pw-m-speed-unit']]) $(to).textContent = $(from).textContent;
    $('pw-m-pause').textContent = $('pause').textContent;
    $('pw-m-skip').hidden = !!race || !$('free-ctl').hidden; // nothing to skip in a free ride or a race
  }
  new MutationObserver(syncPwMets).observe(document.querySelector('.metrics') ?? document.body, { subtree: true, childList: true, characterData: true });
  $('pw-zoom-out').addEventListener('click', () => world?.zoomBy(-0.5));
  window.addEventListener('intentio:profile', () => { todLabel(); wxLabel(); });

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
    const builtIn = [...LIBRARY, ...TRI, ...NORWEGIAN].map((def) => ({ id: def.id, workout: fromJson(def), def, custom: false, group: def.group ?? 'Classic workouts' }));
    const custom = load(CUSTOM_KEY, []).map((c) => ({ id: c.id, workout: c.workout, def: c.def, custom: true, group: 'My workouts' }));
    return [...custom, ...builtIn];
  }

  // Category chips above the list: one group of workouts at a time instead of 40+ cards in a scroll box.
  const GROUP_SHORT = { 'My workouts': 'Mine', 'Classic workouts': 'Classic', 'Bot races': 'Races', 'Ironman / tri': 'Tri', 'Norwegian method': 'Norwegian' };
  let groupFilter = sessionStorage.getItem('intentio.wlGroup');
  function renderChips(groups) {
    const box = $('wl-chips');
    if (!groups.includes(groupFilter)) groupFilter = groups.includes('Classic workouts') ? 'Classic workouts' : groups[0];
    box.innerHTML = '';
    for (const g of groups) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `chip${g === groupFilter ? ' on' : ''}`;
      b.textContent = GROUP_SHORT[g] ?? g;
      b.title = g;
      b.addEventListener('click', () => { groupFilter = g; sessionStorage.setItem('intentio.wlGroup', g); renderList(); $('workout-list').scrollTop = 0; });
      box.append(b);
    }
  }

  function renderList() {
    const list = $('workout-list');
    list.innerHTML = '';
    const all = allWorkouts().filter((w) => w.id !== 'free-ride'); // Free ride has its own button
    renderChips([...new Set(all.map((w) => w.group))]);
    let group = null;
    for (const item of all) {
      if (item.group !== groupFilter) continue;
      if (item.group !== group) {
        group = item.group;
        if (group === 'Norwegian method') {
          const h = document.createElement('li');
          h.className = 'wl-group wl-note';
          const note = document.createElement('span');
          note.className = 'muted small-text';
          note.textContent = 'Threshold work steered by %FTP with a heart-rate cap instead of lactate. Set max HR in your rider profile.';
          h.append(note);
          list.appendChild(h);
        }
      }
      const li = document.createElement('li');
      li.className = 'workout-item' + (selected?.id === item.id ? ' selected' : '');
      li.innerHTML = `
        <div class="wi-head">
          <span class="wi-name"></span>
          <span class="wi-time">${item.workout.race ? `${loadProfile().units === 'km' ? `${Math.round(item.workout.race.distance / 1000)} km` : `${Math.round(item.workout.race.distance / 1609.344)} mi`} · 🏁 vs 5` : formatTime(totalDuration(item.workout)) + (item.id === 'free-ride' ? '' : ` · ≈ ${estimate(item.workout, ftp()).kcal} kcal`)}</span>
        </div>
        <canvas class="wi-chart"></canvas>
        <div class="wi-desc"></div>
        <div class="wi-actions"></div>`;
      li.querySelector('.wi-name').textContent = item.workout.name;
      li.querySelector('.wi-desc').textContent = item.workout.description || '';
      if (item.workout.source) {
        const a = document.createElement('a');
        a.className = 'wi-source small-link'; a.href = item.workout.source.url; a.target = '_blank'; a.rel = 'noopener';
        a.textContent = `Source: ${item.workout.source.title} ↗`;
        a.addEventListener('click', (e) => e.stopPropagation());
        li.appendChild(a);
      }
      // Copy any workout (built-in or your own) into the builder to make it yours.
      if (!item.workout.race && item.id !== 'free-ride') {
        const copy = document.createElement('button');
        copy.className = 'link'; copy.textContent = 'Copy & edit'; copy.title = 'Copy into the builder and customise';
        copy.addEventListener('click', (e) => {
          e.stopPropagation();
          openBuilder({
            name: `${item.workout.name} (my version)`, description: item.workout.description, copyOf: item.workout.name,
            rows: item.def ? defToRows(item.def) : intervalsToRows(item.workout.intervals),
          });
        });
        li.querySelector('.wi-actions').appendChild(copy);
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
        li.querySelector('.wi-actions').appendChild(edit);
        const del = document.createElement('button');
        del.className = 'link'; del.textContent = 'Remove';
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          save(CUSTOM_KEY, load(CUSTOM_KEY, []).filter((c) => c.id !== item.id));
          if (selected?.id === item.id) selected = null;
          renderList();
        });
        li.querySelector('.wi-actions').appendChild(del);
      }
      li.addEventListener('click', () => { selected = item; renderList(); });
      list.appendChild(li);
      requestAnimationFrame(() => drawWorkout(li.querySelector('canvas'), item.workout, { ftp: ftp() }));
    }
    $('start-workout').disabled = !selected;
    $('start-workout').textContent = selected ? `▶ Start ${selected.workout.name}` : 'Pick a workout';
    $('workout-picker').classList.toggle('picked', !!selected);
  }

  const builder = setupBuilder({
    getFtp: ftp,
    getProfile: loadProfile,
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

  // resumeFrom: a checkpoint (see recovery.js) to carry on from after a refresh or crash.
  function start(resumeFrom = null) {
    if (!selected) return;
    unlock();
    run = new WorkoutRun(selected.workout, { ftp: resumeFrom?.ftp ?? ftp(), profile: loadProfile() });
    lastTarget = undefined; idleSince = null; autoPaused = false; announced = -1; rampFail = 0;
    distance = 0; startedAt = Date.now(); lastCheckpoint = 0;
    if (resumeFrom) {
      run.samples = resumeFrom.samples;
      run.elapsed = Math.min(resumeFrom.elapsed ?? 0, run.total);
      run.intensity = resumeFrom.intensity ?? 1;
      distance = resumeFrom.distance ?? 0;
      startedAt = resumeFrom.startedAt;
      announced = run.position.index;
      run.pause(); run.resumed = true; // starts paused: reconnect the trainer, then press Resume
    }
    const prof = loadProfile();
    race = selected.workout.race ? createRace({ ftp: ftp(), weight: prof.weight ?? 75, distance: selected.workout.race.distance }) : null;
    $('race-podium').hidden = true;
    // Best-moment photos from the World (steepest climb only counts on a race road).
    moments = createMomentTracker(() => world, { kinds: race ? ['power', 'speed', 'climb'] : ['power', 'speed'] });
    if (race && new URLSearchParams(location.search).has('demo')) window.intentioRace = { race, skip(m) { const was = distance; distance = Math.min(race.distance - 1, distance + m); for (const r of race.riders) r.d = Math.min(race.distance - 5, distance + Math.max(-40, Math.min(40, r.d - was))); } }; // testing
    $('race-board').hidden = !race;
    $('pw-bots').hidden = !!race;
    $('workout-picker').hidden = true;
    $('player').hidden = false;
    $('player-name').textContent = selected.workout.name;
    document.body.classList.toggle('testing', !!selected.workout.test); // no calibration prompt mid-test
    deps.onRunChange(true);
    deps.keepScreenOn();
    applyTarget();
    render();
    showWorld();
    if (worldOn()) setPwFull(true); // like courses: the World fills the screen, Pause and End always in reach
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
    let speed = r.speed;
    if (race && race.done) speed = 0;
    else if (race && !run.paused) {
      // Racing: your speed comes from your watts on the race road (with drafting), same physics as the rivals.
      speed = race.step(dt, { d: distance, power: autoPaused ? 0 : r.power ?? 0 }) * 3.6;
    }
    if (!autoPaused && !run.paused && !(race?.done)) {
      distance += ((speed ?? 0) / 3.6) * dt;
      if (race) distance = Math.min(distance, race.distance);
      run.tick(dt, { at: Date.now(), power: r.power, cadence: r.cadence, heartRate: r.heartRate, speed, distance });
    }
    moments.sample({ t: run.samples.length, power: r.power, speed, heartRate: r.heartRate, cadence: r.cadence, grade: race ? gradeAt(race.course, Math.min(distance, race.distance)) : null, distance, moving: !autoPaused && !run.paused && !race?.done });
    world?.update(race ? distance : distance % loopCourse().distance, autoPaused || run.paused ? 0 : speed, autoPaused || run.paused ? 0 : r.cadence, effortZone(run.profile, r));
    if (race && !race.done && distance >= race.distance) finishRace();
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
    if (run.samples.length - lastCheckpoint >= 5) checkpoint();
    if (run.done) finish();
  }

  // Copy the ride so far to this device every 5 s ridden (see recovery.js).
  let lastCheckpoint = 0;
  function checkpoint() {
    if (!run || run.samples.length < 10) return;
    lastCheckpoint = run.samples.length;
    saveCheckpoint({
      kind: race ? 'race' : 'workout', user: currentUser(), name: run.workout.name, startedAt,
      ftp: run.ftp, workoutId: selected?.id, workout: run.workout, custom: !!selected?.custom,
      elapsed: run.elapsed, intensity: run.intensity, distance, samples: run.samples,
    });
  }
  window.addEventListener('intentio:checkpoint', checkpoint);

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

  // ---- Free ride: free-ride steps can hold a grade (simulation) or fixed watts ----
  const FREE_KEY = 'intentio.freeRide';
  const free = { mode: 'grade', grade: 1, watts: null, ...load(FREE_KEY, {}) };
  const saveFree = () => save(FREE_KEY, free);
  const inFree = () => run && !run.done && run.position.interval?.from === null;
  function freeCommand() {
    if (free.mode === 'grade' && deps.erg.canSimulate?.()) return { key: `g${free.grade}`, send: () => deps.erg.grade(free.grade) };
    if (free.mode === 'watts') { free.watts ??= Math.round(ftp() * 0.65); return { key: `w${free.watts}`, send: () => deps.erg.set(free.watts) }; }
    return { key: 'off', send: () => deps.erg.off() };
  }
  function renderFree() {
    const on = inFree() && !race;
    $('free-ctl').hidden = !on;
    if (!on) return;
    for (const b of document.querySelectorAll('#free-mode button')) b.classList.toggle('on', b.dataset.mode === free.mode);
    $('free-adj').hidden = free.mode === 'off';
    $('free-v').textContent = free.mode === 'grade' ? `${free.grade.toFixed(1)}%` : free.mode === 'watts' ? `${free.watts ?? Math.round(ftp() * 0.65)} W` : '';
    $('free-hint').textContent = free.mode === 'grade' ? (deps.erg.canSimulate?.() ? 'Trainer feels like this hill; shift gears as on the road' : 'Grade needs a trainer with simulation (FTMS)')
      : free.mode === 'watts' ? 'ERG holds these watts' : 'No resistance control';
  }
  for (const b of document.querySelectorAll('#free-mode button')) b.addEventListener('click', () => { free.mode = b.dataset.mode; saveFree(); lastTarget = undefined; if (run) { applyTarget(); render(); } });
  const nudge = (dir) => {
    if (free.mode === 'grade') free.grade = Math.max(-5, Math.min(15, Math.round((free.grade + dir * 0.5) * 10) / 10));
    if (free.mode === 'watts') free.watts = Math.max(50, Math.min(1000, (free.watts ?? Math.round(ftp() * 0.65)) + dir * 5));
    saveFree(); if (run) { applyTarget(); render(); }
  };
  $('free-down').addEventListener('click', () => nudge(-1));
  $('free-up').addEventListener('click', () => nudge(1));
  // Progress tab "try this workout" buttons pick a workout in the list.
  window.addEventListener('intentio:pick-workout', (e) => {
    const item = allWorkouts().find((w) => w.id === e.detail);
    if (!item || run) return;
    selected = item; groupFilter = item.group; renderList();
    deps.showTab?.('setup');
    window.dispatchEvent(new CustomEvent('intentio:pick-kind', { detail: 'workouts' }));
    requestAnimationFrame(() => document.querySelector('#workout-list .selected')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  });
  // Calibration mid-ride: pause so the trainer is free for the spin-down.
  window.addEventListener('intentio:pause-ride', () => { if (run && !run.paused && !run.done) $('pause').click(); });
  $('quick-free').addEventListener('click', () => {
    const item = allWorkouts().find((w) => w.id === 'free-ride');
    if (!item || run) return;
    selected = item; renderList(); start();
  });

  function applyTarget() {
    if (race && !race.done && !run.paused && !autoPaused) {
      // The trainer follows the race road's grade (to the nearest 0.5%) if it can simulate.
      // Downhills follow the course "Downhills" setting, so a steep descent doesn't spin you out.
      let descent; try { descent = JSON.parse(store.get('intentio.courseOptions') || '{}').descent; } catch { /* default */ }
      const g = Math.round(trainerGrade(gradeAt(race.course, Math.min(distance, race.distance)), 1, descent) * 2) / 2;
      const key = deps.erg.canSimulate?.() ? `rg${g}` : 'off';
      if (key !== lastTarget) { lastTarget = key; if (key === 'off') deps.erg.off(); else deps.erg.grade(g); }
      return;
    }
    if (inFree() && !run.paused && !autoPaused) {
      const cmd = freeCommand();
      if (cmd.key !== lastTarget) { lastTarget = cmd.key; cmd.send(); }
      return;
    }
    const target = run.paused || run.done || autoPaused ? null : run.target;
    if (target === lastTarget) return;
    lastTarget = target;
    if (target === null) deps.erg.off(); else deps.erg.set(target);
  }

  function render() {
    renderFree();
    showEnergy(run.samples);
    deps.setGrade?.(inFree() && free.mode === 'grade' ? free.grade : 0); // flat road, or the free-ride hill
    if (race) { renderRace(); return; }
    const p = run.position;
    const next = run.workout.intervals[p.index + 1];
    $('iv-label').textContent = p.done ? 'Done!' : p.interval.label;
    // The plain Free ride item: count up, no countdown or "next".
    const freeOnly = inFree() && run.workout.intervals.length === 1;
    $('iv-remaining').textContent = formatTime(freeOnly ? run.elapsed : p.remaining);
    const hr = run.hrRange;
    $('iv-target').textContent = run.target === null ? (inFree() && free.mode === 'grade' ? `${free.grade.toFixed(1)}% grade` : inFree() && free.mode === 'watts' ? `${free.watts} W` : 'Free ride')
      : hr ? `HR ${hr.low}–${hr.high === null ? '' : hr.high - 1}` : `${run.target} W`;
    $('iv-sub').textContent = hr ? `ERG ${run.target} W, adjusting to your heart rate`
      : p.interval?.hrZone ? 'Set threshold or max HR to steer by heart rate'
      : run.workout.test === 'ramp' && p.index >= 1 ? `Keep going until you can't hold it. Best minute so far: ${powerBests(run.samples, [60])[60] ?? '–'} W`
      : run.capped ? `HR above ${run.hrCapBpm} bpm cap: eased ${Math.round((1 - run.capFactor) * 100)}%`
      : run.hrCapBpm ? `HR cap ${run.hrCapBpm} bpm` : p.interval?.hrCap ? 'Set max HR to use this step’s heart rate cap' : '';
    $('iv-next').textContent = freeOnly ? 'Riding as long as you like · End saves the ride' : next
      ? `Next: ${next.label}, ${formatTime(next.duration)} @ ${next.from === null ? 'free ride' : `${targetWatts(next.from, run.ftp, run.intensity)} W`}`
      : 'Last interval';
    $('elapsed').textContent = freeOnly ? `ridden ${formatTime(run.samples.length)}` : `${formatTime(run.elapsed)} / ${formatTime(run.total)} · ridden ${formatTime(run.samples.length)}`;
    $('intensity').textContent = `${Math.round(run.intensity * 100)}%`;
    $('pause').textContent = run.paused ? 'Resume' : 'Pause';
    $('pause').classList.toggle('secondary', !run.paused);
    $('player-state').textContent = run.paused ? (run.resumed ? 'Picked up where you left off. Tap Trainer at the top to reconnect, then Resume.' : 'Paused')
      : autoPaused ? 'Paused: start pedaling to continue'
      : run.lowCadence ? 'Cadence low: target eased. Spin above 70 rpm'
      : run.rampLeft > 0 ? 'Easing back in…' : '';
    $('power-target').textContent = run.target === null ? '' : `/ ${run.target}`;
    if (freeOnly) drawLive($('player-chart'), run.samples, { ftp: run.ftp, maxHr: run.profile.maxHr, windowSec: 600, now: run.samples[run.samples.length - 1]?.at ?? Date.now() });
    else {
      const opts = { elapsed: run.elapsed, samples: run.samples, ftp: run.ftp, intensity: run.intensity, maxHr: run.profile.maxHr };
      const win = chartWindow();
      drawWorkout($('player-chart'), run.workout, { ...opts, window: win ?? undefined, labels: !!win });
      drawWorkout($('player-overview'), run.workout, { ...opts, showPower: false, maxHr: undefined, samples: [] });
    }
    $('pc-span').hidden = freeOnly || run.total <= WINDOW;
    $('player-overview').hidden = freeOnly || !chartWindow();
    $('pc-span').textContent = chartWhole() ? 'Whole' : '10 min';
    renderBlocks(p, freeOnly);
    renderLiveSpeeds($('iv-aero'), run.samples, run.target);
    const frac = freeOnly ? (run.elapsed % 3600) / 3600 : p.done ? 1 : p.into / p.interval.duration;
    $('iv-progress').style.width = `${frac * 100}%`;
    // Countdown ring: empties as the interval runs out, coloured by the interval's power zone.
    const ring = $('iv-ring');
    const color = p.done ? '#22c55e' : zoneColor(p.fraction ?? null);
    ring.style.stroke = color;
    $('player').style.setProperty('--iv-color', color);
    if (ringIndex !== p.index) { ring.style.transition = 'none'; ringIndex = p.index; requestAnimationFrame(() => { ring.style.transition = ''; }); }
    ring.style.strokeDashoffset = String(RING * (freeOnly ? 1 - frac : frac)); // free ride: fills once an hour
    deps.onTarget?.(run.paused || autoPaused ? null : run.target);
  }

  // ---- 10-minute chart and the block list ----
  // The chart shows 10 minutes: 2 behind you, 8 ahead (tap it for the whole workout).
  const WINDOW = 600;
  const chartWhole = () => store.get('intentio.chartWhole') === '1';
  function chartWindow() {
    if (!run || chartWhole() || run.total <= WINDOW) return null;
    const from = Math.max(0, Math.min(run.elapsed - 120, run.total - WINDOW));
    return { from, to: from + WINDOW };
  }
  const toggleSpan = () => { store.set('intentio.chartWhole', chartWhole() ? '0' : '1'); if (run) render(); };
  $('pc-span').addEventListener('click', toggleSpan);
  $('player-chart').addEventListener('click', toggleSpan);

  // Bottom right: the workout's blocks as cards, the current one lit with its time left.
  let blocksKey = '';
  function renderBlocks(p, freeOnly) {
    const box = $('up-blocks');
    const show = !!run && !race && !freeOnly && !p.done;
    box.hidden = !show;
    if (!show) { blocksKey = ''; return; }
    const ivs = run.workout.intervals;
    $('up-count').textContent = `${p.index + 1} of ${ivs.length}`;
    const key = `${p.index}|${run.intensity}|${run.ftp}`;
    const list = $('up-list');
    if (key !== blocksKey) {
      blocksKey = key;
      const end = Math.min(ivs.length, p.index + 6);
      list.innerHTML = '';
      for (let i = Math.max(0, p.index - 1); i < end; i++) {
        const iv = ivs[i];
        const li = document.createElement('li');
        li.className = `up-block${i < p.index ? ' past' : i === p.index ? ' now' : ''}`;
        li.style.setProperty('--blk', zoneColor(iv.from === null ? null : (iv.from + iv.to) / 2));
        const watts = iv.from === null ? 'Free' : iv.hrZone ? `HR Z${iv.hrZone}`
          : iv.from === iv.to ? `${targetWatts(iv.from, run.ftp, run.intensity)} W`
          : `${targetWatts(iv.from, run.ftp, run.intensity)}–${targetWatts(iv.to, run.ftp, run.intensity)} W`;
        li.innerHTML = '<span class="up-name"></span><span class="up-w"></span><span class="up-t"></span>';
        li.querySelector('.up-name').textContent = iv.label || 'Block';
        li.querySelector('.up-w').textContent = watts;
        li.querySelector('.up-t').textContent = formatTime(iv.duration);
        list.append(li);
      }
      if (end < ivs.length) {
        const more = document.createElement('li');
        more.className = 'up-more muted small-text';
        const left = ivs.slice(end).reduce((a, iv) => a + iv.duration, 0);
        more.textContent = `+ ${ivs.length - end} more · ${formatTime(left)}`;
        list.append(more);
      }
    }
    const now = list.querySelector('.now .up-t');
    if (now) now.textContent = formatTime(p.remaining);
    const bar = list.querySelector('.now');
    if (bar) bar.style.setProperty('--done', `${(p.into / p.interval.duration) * 100}%`);
  }

  // ---- Bot race ----
  const raceUnits = () => loadProfile().units ?? 'mi';
  const distText = (m) => raceUnits() === 'mi' ? `${(m / 1609.344).toFixed(m < 1609 ? 2 : 1)} mi` : `${(m / 1000).toFixed(m < 1000 ? 2 : 1)} km`;
  const gapText = (s) => `${s < 0 ? '−' : '+'}${Math.floor(Math.abs(s) / 60) ? `${Math.floor(Math.abs(s) / 60)}:${String(Math.round(Math.abs(s) % 60)).padStart(2, '0')}` : `${Math.round(Math.abs(s))} s`}`;
  function renderRace() {
    const list = race.standings();
    const me = list.findIndex((x) => x.me);
    const left = Math.max(0, race.distance - distance);
    const ahead = list[me - 1], behind = list[me + 1];
    $('iv-label').textContent = race.done ? 'Finished!' : left < 1000 ? 'Final kilometre!' : 'Bot race';
    $('iv-remaining').textContent = formatTime(run.samples.length);
    $('iv-target').textContent = `P${me + 1} of ${list.length}`;
    const meV = Math.max(race.me.v, 4);
    $('iv-sub').textContent = race.done ? '' : [
      ahead ? ((ahead.d - distance) / meV < 1 ? `On ${ahead.name}'s wheel` : `${gapText((ahead.d - distance) / meV).replace('+', '')} to ${ahead.name}`) : 'Leading!',
      behind ? `${gapText((distance - behind.d) / meV).replace('+', '')} on ${behind.name}` : '',
      race.me.drafting ? 'In the draft' : '',
    ].filter(Boolean).join(' · ');
    $('iv-next').textContent = race.done ? '' : `${distText(left)} to go`;
    $('elapsed').textContent = `${distText(distance)} of ${distText(race.distance)}`;
    $('iv-progress').style.width = `${(distance / race.distance) * 100}%`;
    const ring = $('iv-ring');
    ring.style.stroke = me === 0 ? '#facc15' : '#3b82f6';
    ring.style.strokeDashoffset = String(RING * (1 - distance / race.distance));
    $('pause').textContent = run.paused ? 'Resume' : 'Pause';
    $('pause').classList.toggle('secondary', !run.paused);
    $('player-state').textContent = run.paused ? 'Paused (the race waits for you)' : autoPaused ? 'Pedal to keep racing' : '';
    $('power-target').textContent = '';
    drawLive($('player-chart'), run.samples, { ftp: run.ftp, maxHr: run.profile.maxHr, windowSec: 600, now: run.samples[run.samples.length - 1]?.at ?? Date.now() });
    // Race board: everyone with their gap to the leader.
    $('race-board').innerHTML = list.map((x, i) => `<li class="${x.me ? 'me' : ''}"><b>${i + 1}</b><i style="background:${x.color ?? 'var(--accent, #3b82f6)'}"></i><span>${x.name}</span><em>${i === 0 ? (x.finished !== null ? formatTime(Math.round(x.finished)) : '') : gapText(x.gap)}</em></li>`).join('');
  }
  function finishRace() {
    race.finish(run.samples.length);
    deps.erg.off();
    lastTarget = 'off';
    const list = race.standings();
    const place = list.findIndex((x) => x.me) + 1;
    const r = deps.reading();
    moments.finish({ t: run.samples.length, title: place === 1 ? 'Race won' : `P${place} of ${list.length}`, stats: { power: r.power, speed: r.speed, heartRate: r.heartRate, cadence: r.cadence, distance } });
    say(place === 1 ? 'You won the race!' : `You finished ${['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'][place] ?? `in place ${place}`}.`);
    beep(place === 1 ? 1320 : 880, 600);
    const podium = list.slice(0, 3);
    $('race-podium').innerHTML = `
      <div class="rp-title">${place === 1 ? '🏆 You won!' : place <= 3 ? `🥈 Podium: P${place}` : `P${place} of ${list.length}`}</div>
      <div class="rp-steps">${[1, 0, 2].map((i) => podium[i] ? `<div class="rp-step rp-${i + 1}${podium[i].me ? ' me' : ''}"><span class="rp-name">${podium[i].name}</span><span class="rp-time">${formatTime(Math.round(podium[i].finished))}</span><span class="rp-block">${i + 1}</span></div>` : '').join('')}</div>
      <ol class="rp-list">${list.map((x) => `<li class="${x.me ? 'me' : ''}"><span>${x.name}</span><em>${formatTime(Math.round(x.finished))}</em></li>`).join('')}</ol>
      <button id="rp-save">Save ride</button>`;
    run.workout = { ...run.workout, name: `${run.workout.name} · P${place} of ${list.length}` };
    render();
    $('race-podium').hidden = false;
    $('rp-save').addEventListener('click', () => finish());
    if (!worldOn()) finish(); // no World on screen to show the podium
  }

  async function finish() {
    if (!run || run.finishing) return;
    run.finishing = true;
    clearInterval(timer); timer = null;
    deps.erg.off();
    beep(660, 400);
    const caught = await moments.result();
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
    if (caught.moments.length) ride.moments = caught.moments;
    ride.lapLabels = ride.laps.map((l) => run.workout.intervals[samples[l.startIndex].iv]?.label);
    if (run.workout.test === 'ramp') {
      // Standard ramp test estimate: FTP ≈ 75% of the best 1-minute power.
      const best1 = powerBests(samples, [60])[60];
      if (best1) ride.ftpTest = { best1, ftp: Math.round(best1 * 0.75), previous: run.ftp };
    }
    close({ keepCheckpoint: true }); // until the ride is safely saved
    if (samples.length < 60) { clearCheckpoint(); deps.onFinished?.(ride, 'Under a minute, so not saved.', false); return; }
    try {
      await saveRide(ride);
      await savePhotos(ride.id, caught.photos).catch((err) => console.warn('Moment photos not saved', err));
      clearCheckpoint();
      deps.onFinished?.(ride, 'Saved to Ride history.', true);
    } catch (err) {
      deps.onFinished?.(ride, `Couldn't save this ride: ${err.message}`, false);
    }
  }

  function close({ keepCheckpoint = false } = {}) {
    clearInterval(timer); timer = null;
    if (!keepCheckpoint) clearCheckpoint();
    $('up-blocks').hidden = true; blocksKey = '';
    if (document.body.classList.contains('pw-full')) setPwFull(false);
    race = null;
    $('race-board').hidden = true; $('race-podium').hidden = true; $('pw-bots').hidden = false;
    world?.destroy(); world = null;
    if (run && !run.done) deps.erg.off();
    run = null;
    $('player').hidden = true;
    $('workout-picker').hidden = false;
    $('power-target').textContent = '';
    document.body.classList.remove('testing');
    deps.onRunChange(false);
    renderList();
  }


  $('start-workout').addEventListener('click', () => start());
  $('pause').addEventListener('click', () => { run.resumed = false; if (run.paused) run.resume(); else run.pause(); applyTarget(); render(); });
  $('skip').addEventListener('click', () => { run.skip(); applyTarget(); render(); if (run.done) finish(); });
  $('back').addEventListener('click', () => { run.back(); applyTarget(); render(); });
  $('int-down').addEventListener('click', () => { run.adjustIntensity(-0.05); applyTarget(); render(); });
  $('int-up').addEventListener('click', () => { run.adjustIntensity(0.05); applyTarget(); render(); });
  $('end').addEventListener('click', async () => {
    if (!run) return;
    const short = run.samples.length < 60;
    if (!(await confirmEnd(short ? 'Under a minute ridden, so it won\u2019t be saved.' : `${formatTime(run.samples.length)} ridden. It will be saved to Ride history.`))) return;
    if (!run) return;
    if (short) { close(); return; }
    finish();
  });
  window.addEventListener('resize', () => (run ? render() : renderList()));

  renderList();

  return {
    // Carry on a workout from a checkpoint (races can't resume: the rivals are gone).
    resume(cp) {
      if (run || cp.kind !== 'workout') return false;
      selected = { id: cp.workoutId, workout: cp.workout, custom: cp.custom };
      start(cp);
      return true;
    },
  };
}

// A checkpoint as a ride record, the same shape finish() saves.
export function rideFromCheckpoint(cp, profile = {}) {
  const samples = cp.samples;
  const sum = summarize(samples, cp.ftp);
  sum.timeInZones = hrZoneRanges(profile) ? timeInZones(samples, profile) : null;
  sum.hrEfficiency = hrEfficiency(samples);
  const laps = lapsFromSamples(samples);
  return {
    id: `ride-${cp.startedAt}`, name: cp.name, startedAt: cp.startedAt, ftp: cp.ftp, samples, laps, summary: sum,
    lapLabels: laps.map((l) => cp.workout?.intervals?.[samples[l.startIndex].iv]?.label),
  };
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
