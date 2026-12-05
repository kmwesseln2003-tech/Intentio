// Courses: GPX import, course list in Setup, and the course ride screen.
import { parseGpx, buildCourse, CourseRun, STEP_M, elevationAt } from './course.js?v=1796508309';
import { drawProfile, gradeColor } from './chart.js?v=1796508309';
import { saveCourse, listCourses, deleteCourse, getCourse, saveRide, lapsFromSamples, summarize } from './rides.js?v=1796508309';
import { loadProfile, distanceText, elevText, KM_PER_MI } from './profile.js?v=1796508309';
import { formatTime } from './workouts.js?v=1796508309';
import { listRepoCourses, loadRepoCourse, repoCourseId } from './repo-courses.js?v=1796508309';
import { createCourseView, hasCoordinates } from './courseview.js?v=1796508309';
import { hrZoneRanges, timeInZones, hrEfficiency } from './zones.js?v=1796508309';

const $ = (id) => document.getElementById(id);
const OPTS_KEY = 'intentio.courseOptions';
const VIEW_KEY = 'intentio.courseView';

// A made-up rolling course so there's something to try before importing.
function sampleCourse() {
  const distance = 15000;
  const ele = [];
  for (let d = 0; d <= distance; d += STEP_M) {
    const k = d / 1000;
    ele.push(Math.round((120 + 35 * Math.sin(k / 1.6) + 18 * Math.sin(k / 0.55 + 1) + 8 * Math.sin(k * 2.3)) * 10) / 10);
  }
  let gain = 0;
  for (let i = 1; i < ele.length; i++) if (ele[i] > ele[i - 1]) gain += ele[i] - ele[i - 1];
  return { id: 'sample-rolling', name: 'Sample: rolling hills', step: STEP_M, ele, distance, gain: Math.round(gain), sample: true };
}

// deps: { reading(), trainer: { setGrade(g), set(w), off(), canSimulate() }, onRunChange(running),
//         onTarget(w), keepScreenOn(), onFinished(ride, note, saved), showTab(name) }
export function setupCourses(deps) {
  let selected = null;
  let run = null, course = null, timer = null, startedAt = 0, lastSent = null, idleSince = null, autoPaused = false;
  let view = null, viewMode = 'profile', full = false;
  const viewPrefs = (() => { try { return { view: 'map', base: 'satellite', ...JSON.parse(localStorage.getItem(VIEW_KEY)) }; } catch { return { view: 'map', base: 'satellite' }; } })();
  const saveViewPrefs = () => localStorage.setItem(VIEW_KEY, JSON.stringify(viewPrefs));
  const opts = { difficulty: 0.5, mode: 'sim', effort: 0.7, ...(JSON.parse(localStorage.getItem(OPTS_KEY) || '{}')) };
  const saveOpts = () => localStorage.setItem(OPTS_KEY, JSON.stringify(opts));

  // ---- Setup panel ----
  function renderOptions() {
    $('course-difficulty').value = Math.round(opts.difficulty * 100);
    $('course-difficulty-v').textContent = `${Math.round(opts.difficulty * 100)}%`;
    $('course-mode').value = opts.mode;
    $('course-effort').value = Math.round(opts.effort * 100);
    $('course-effort-wrap').hidden = opts.mode !== 'erg';
    $('course-difficulty-wrap').hidden = false;
  }
  $('course-difficulty').addEventListener('input', () => { opts.difficulty = Number($('course-difficulty').value) / 100; saveOpts(); renderOptions(); });
  $('course-mode').addEventListener('change', () => { opts.mode = $('course-mode').value; saveOpts(); renderOptions(); });
  $('course-effort').addEventListener('change', () => {
    const v = Number($('course-effort').value);
    if (v >= 40 && v <= 120) opts.effort = v / 100;
    saveOpts(); renderOptions();
  });

  async function renderList() {
    const units = loadProfile().units;
    let courses = [];
    try { courses = await listCourses(); } catch { /* storage unavailable */ }
    const loaded = new Map(courses.filter((c) => c.repo).map((c) => [c.id, c]));
    // Library entries from the repo: show processed details once loaded.
    const library = repoItems.map((item) => loaded.get(repoCourseId(item)) ?? { id: repoCourseId(item), name: item.name, repo: true, pending: item });
    const own = courses.filter((c) => !c.repo);
    const all = [...library, ...own, sampleCourse()];
    const list = $('course-list');
    list.innerHTML = '';
    for (const c of all) {
      const li = document.createElement('li');
      li.className = 'workout-item' + (selected?.id === c.id ? ' selected' : '');
      li.innerHTML = `<div class="wi-head"><span class="wi-name"></span></div><canvas class="wi-chart"></canvas><div class="wi-desc"></div>`;
      li.querySelector('.wi-name').textContent = c.name;
      li.querySelector('.wi-desc').textContent = c.pending ? 'Library · loading…'
        : `${c.repo ? 'Library · ' : ''}${distanceText(c.distance / 1000, units)} · ${elevText(c.gain, units)} of climbing`;
      if (!c.sample && !c.repo) {
        const del = document.createElement('button');
        del.className = 'link'; del.textContent = 'Remove';
        del.addEventListener('click', async (e) => {
          e.stopPropagation();
          await deleteCourse(c.id);
          if (selected?.id === c.id) selected = null;
          renderList();
        });
        li.querySelector('.wi-head').appendChild(del);
      }
      li.addEventListener('click', () => { selected = c; renderList(); });
      list.appendChild(li);
      if (!c.pending) requestAnimationFrame(() => drawProfile(li.querySelector('canvas'), c));
    }
    $('start-course').disabled = !selected || !!selected.pending;
    loadPending(library.filter((c) => c.pending));
    $('start-course').textContent = selected ? `Ride ${selected.name}` : 'Pick a course';
  }

  // Course library from the repo's courses/ folder.
  let repoItems = [];
  let loading = false;
  async function loadPending(pending) {
    if (loading || !pending.length) return;
    loading = true;
    for (const c of pending) {
      try {
        const course = await loadRepoCourse(c.pending);
        if (selected?.id === course.id) selected = course;
      } catch (err) {
        $('course-msg').className = 'error-text';
        $('course-msg').textContent = `Library: ${err.message}`;
        repoItems = repoItems.filter((i) => i !== c.pending);
      }
    }
    loading = false;
    renderList();
  }
  async function refreshLibrary(force = false) {
    try { repoItems = await listRepoCourses({ force }); } catch (err) {
      $('course-msg').className = 'muted';
      $('course-msg').textContent = `Couldn't check the course library (${err.message}). Your saved courses still work.`;
    }
    renderList();
  }
  $('refresh-library').addEventListener('click', () => refreshLibrary(true));

  $('import-gpx-btn').addEventListener('click', () => $('import-gpx').click());
  $('import-gpx').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    $('course-msg').className = 'muted';
    $('course-msg').textContent = `Reading ${file.name}…`;
    try {
      const c = buildCourse(parseGpx(await file.text()));
      const stored = { ...c, id: `course-${Date.now()}`, addedAt: Date.now() };
      await saveCourse(stored);
      selected = stored;
      const units = loadProfile().units;
      $('course-msg').textContent = `Added “${c.name}”: ${distanceText(c.distance / 1000, units)}, ${elevText(c.gain, units)} of climbing.`;
    } catch (err) {
      $('course-msg').className = 'error-text';
      $('course-msg').textContent = `Couldn't read ${file.name}: ${err.message}`;
    }
    renderList();
  });

  // ---- Ride screen ----
  function sendToTrainer() {
    if (!run || run.paused || autoPaused) {
      if (lastSent !== 'off') { deps.trainer.off(); lastSent = 'off'; }
      deps.onTarget(null);
      return;
    }
    if (run.mode === 'erg') {
      const w = run.target;
      if (lastSent !== `w${w}`) { deps.trainer.set(w); lastSent = `w${w}`; }
      deps.onTarget(w);
    } else {
      const g = run.effectiveGrade;
      if (lastSent !== `g${g}`) { deps.trainer.setGrade(g); lastSent = `g${g}`; }
      deps.onTarget(null);
    }
  }

  // ---- Course views: Profile / Map / 3D ----
  function mapMsg(text) {
    $('cp-map-msg').innerHTML = '';
    if (text) { const span = document.createElement('span'); span.textContent = text; $('cp-map-msg').append(span); }
  }

  function setView(mode, { remember = true } = {}) {
    const canMap = hasCoordinates(course);
    if (mode !== 'profile' && !canMap) mode = 'profile';
    if (remember) { viewPrefs.view = mode; saveViewPrefs(); }
    viewMode = mode;
    for (const b of document.querySelectorAll('#cp-views button, #cp-views-full button')) {
      b.classList.toggle('on', b.dataset.view === mode);
      if (b.dataset.view !== 'profile') b.disabled = !canMap;
    }
    const onMap = mode !== 'profile';
    document.body.classList.toggle('cp-mapview', onMap);
    $('cp-map-wrap').hidden = !onMap;
    $('cp-base').hidden = !onMap;
    $('cp-base').textContent = viewPrefs.base === 'satellite' ? 'Street' : 'Satellite';
    if (!onMap) { setFull(false); if (run) render(); return; }
    if (view) { view.setMode(mode); view.resize(); if (run) render(); return; }
    if (!navigator.onLine) { fallBack('No internet connection, so the map is off. Showing the elevation profile.'); return; }
    mapMsg('Loading map…');
    const v = createCourseView($('cp-map'), course, {
      mode, base: viewPrefs.base, zoom: viewPrefs.zoom,
      onZoom: (m, z) => { viewPrefs.zoom = { ...viewPrefs.zoom, [m]: z }; saveViewPrefs(); },
      onError: () => { if (view === v) mapMsg('Some map tiles did not load. Check the connection.'); },
    });
    view = v;
    if (full) requestAnimationFrame(() => v.setBottomInset(metricsInset()));
    if (run) render();
    v.ready.then(() => { if (view === v) mapMsg(''); }).catch((err) => {
      if (view !== v) return;
      console.warn('Map failed', err);
      fallBack("The map couldn't start on this device, so here's the elevation profile.");
    });
  }

  const stateNote = () => /map|profile/i.test($('cp-state').textContent);

  function fallBack(text) {
    destroyView();
    setView('profile', { remember: false });
    $('cp-state').textContent = text;
    setTimeout(() => { if (run && $('cp-state').textContent === text) $('cp-state').textContent = ''; }, 6000);
  }

  function destroyView() {
    view?.destroy(); view = null; mapMsg('');
  }

  for (const b of document.querySelectorAll('#cp-views button')) b.addEventListener('click', () => { setView(b.dataset.view); if (b.dataset.view !== 'profile' && viewMode !== 'profile') setFull(true); });
  for (const b of document.querySelectorAll('#cp-views-full button')) b.addEventListener('click', () => setView(b.dataset.view));

  // Room the number tiles and elevation strip take at the bottom of the map.
  const metricsInset = () => $('cp-map-wrap').getBoundingClientRect().bottom - document.querySelector('.cp-metrics').getBoundingClientRect().top + 24;

  // Full screen: the map fills the screen with the ride numbers on top.
  function setFull(on) {
    if (on === full) return;
    full = on;
    document.body.classList.toggle('cp-full', on);
    const doc = document;
    if (on) doc.documentElement.requestFullscreen?.().catch(() => {});
    else if (doc.fullscreenElement) doc.exitFullscreen?.().catch(() => {});
    syncMetrics();
    requestAnimationFrame(() => {
      view?.setBottomInset(on ? metricsInset() : 0);
      view?.resize();
      if (run) render();
    });
  }
  $('cp-full').addEventListener('click', () => setFull(true));
  $('cp-exit-full').addEventListener('click', () => setFull(false));
  $('cp-zoom-in').addEventListener('click', () => view?.zoomBy(0.5));
  $('cp-zoom-out').addEventListener('click', () => view?.zoomBy(-0.5));
  $('cp-m-pause').addEventListener('click', () => $('cp-pause').click());

  // Mirror the main number tiles (already smoothed and coloured) into the overlay.
  const MIRROR = [['power', 'cp-m-power'], ['cadence', 'cp-m-cadence'], ['heartRate', 'cp-m-hr'], ['speed', 'cp-m-speed'], ['speed-unit', 'cp-m-speed-unit']];
  function syncMetrics() {
    if (!full) return;
    for (const [from, to] of MIRROR) {
      const a = $(from), b = $(to);
      if (!a || !b) continue;
      if (b.textContent !== a.textContent) b.textContent = a.textContent;
      if (from !== 'speed-unit') b.style.color = getComputedStyle(a).color;
    }
  }
  const mirror = new MutationObserver(syncMetrics);
  for (const [from] of MIRROR) { const el = $(from); if (el) mirror.observe(el, { childList: true, characterData: true, subtree: true, attributes: true }); }
  $('cp-base').addEventListener('click', () => {
    viewPrefs.base = viewPrefs.base === 'satellite' ? 'street' : 'satellite';
    saveViewPrefs();
    view?.setBase(viewPrefs.base);
    $('cp-base').textContent = viewPrefs.base === 'satellite' ? 'Street' : 'Satellite';
  });

  function render() {
    const units = loadProfile().units;
    const g = run.effectiveGrade;
    $('cp-grade').textContent = `${g > 0 ? '' : ''}${g.toFixed(1)}%`;
    $('cp-grade').style.color = gradeColor(g);
    $('cp-grade-label').textContent = run.mode === 'erg'
      ? `grade · ERG ${run.target} W` : `grade (${Math.round(run.difficulty * 100)}% of real ${run.grade.toFixed(1)}%)`;
    $('cp-done').textContent = distanceText(run.distance / 1000, units);
    $('cp-left').textContent = distanceText(run.remaining / 1000, units);
    $('cp-climbed').textContent = `${elevText(run.climbed, units)} / ${elevText(course.gain, units)}`;
    if (viewMode !== 'profile') {
      $('cp-o-grade').textContent = `${g.toFixed(1)}%`;
      $('cp-o-grade').style.color = gradeColor(g);
      $('cp-o-done').textContent = $('cp-done').textContent;
      $('cp-o-left').textContent = $('cp-left').textContent;
      $('cp-o-climbed').textContent = elevText(run.climbed, units);
      $('cp-o-elev').textContent = elevText(elevationAt(course, run.distance), units);
      view?.update(run.distance, deps.reading().speed);
      if (full) {
        $('cp-m-time').textContent = formatTime(run.samples.length);
        $('cp-m-pause').textContent = run.paused ? 'Resume' : 'Pause';
        // About the next 3 minutes at the current speed (1–6 km), in 500 m steps so it doesn't jitter.
        const mps = (deps.reading().speed ?? 0) / 3.6;
        const stepM = units === 'mi' ? KM_PER_MI * 500 : 500; // half-mile or 500 m steps
        const next = Math.min(stepM * 12, Math.max(stepM * 2, Math.round((mps * 180) / stepM) * stepM));
        const from = Math.max(0, run.distance - next * 0.1);
        const to = Math.min(course.distance, from + next * 1.1);
        drawProfile($('cp-m-profile'), course, { from, to, position: run.distance });
        $('cp-m-ahead-label').textContent = `Next ${distanceText(next / 1000, units)}${mps > 1 ? ` · about ${Math.round(next / mps / 60)} min` : ''}`;
        syncMetrics();
      }
    }
    $('cp-time').textContent = formatTime(run.samples.length);
    $('cp-difficulty').textContent = `${Math.round(run.difficulty * 100)}%`;
    $('cp-pause').textContent = run.paused ? 'Resume' : 'Pause';
    const st = run.paused ? 'Paused' : autoPaused ? 'Paused: start pedaling to continue' : '';
    if (st || !stateNote()) $('cp-state').textContent = st;
    const ahead = units === 'mi' ? KM_PER_MI * 1000 : 2000;
    drawProfile($('cp-profile'), course, { position: run.distance });
    drawProfile($('cp-ahead'), course, { from: Math.max(0, run.distance - ahead * 0.15), to: Math.min(course.distance, run.distance - ahead * 0.15 + ahead), position: run.distance });
    $('cp-ahead-label').textContent = units === 'mi' ? 'Next mile' : 'Next 2 km';
  }

  async function start() {
    if (!selected) return;
    course = selected.ele ? selected : await getCourse(selected.id);
    const p = loadProfile();
    run = new CourseRun(course, { difficulty: opts.difficulty, mode: opts.mode, ftp: p.ftp, effort: opts.effort, units: p.units });
    if (run.mode === 'sim' && !deps.trainer.canSimulate()) {
      $('course-msg').className = 'error-text';
      $('course-msg').textContent = 'Connect a trainer that supports simulation (FTMS) first, or choose ERG by grade.';
      run = null;
      return;
    }
    startedAt = Date.now(); lastSent = null; idleSince = null; autoPaused = false;
    $('cp-name').textContent = course.name;
    $('course-player').hidden = false;
    $('courses').hidden = true;
    deps.onRunChange(true);
    deps.keepScreenOn();
    sendToTrainer();
    setView(hasCoordinates(course) ? viewPrefs.view : 'profile', { remember: false });
    if (viewMode !== 'profile') setFull(true);
    render();
    let last = performance.now();
    timer = setInterval(() => {
      const now = performance.now();
      const dt = (now - last) / 1000; last = now;
      const r = deps.reading();
      const moving = (r.speed ?? 0) > 0.5 || (r.power ?? 0) > 0;
      if (!moving) idleSince ??= now; else idleSince = null;
      autoPaused = idleSince !== null && now - idleSince > 3000;
      if (!autoPaused) run.tick(dt, { at: Date.now(), power: r.power, cadence: r.cadence, heartRate: r.heartRate, speed: r.speed });
      sendToTrainer();
      render();
      if (run.done) finish();
    }, 1000);
  }

  async function finish() {
    clearInterval(timer); timer = null;
    deps.trainer.off();
    const p = loadProfile();
    const samples = run.samples;
    const sum = summarize(samples, run.ftp);
    sum.timeInZones = hrZoneRanges(p) ? timeInZones(samples, p) : null;
    sum.hrEfficiency = hrEfficiency(samples);
    const laps = lapsFromSamples(samples);
    const lapLen = p.units === 'mi' ? 5 : 10;
    const ride = {
      id: `ride-${startedAt}`, name: course.name, startedAt, ftp: run.ftp, samples, laps, summary: sum,
      ascent: Math.round(run.climbed), course: course.id,
      lapLabels: laps.map((l) => { const n = samples[l.startIndex].iv; return `${p.units === 'mi' ? 'Mile' : 'Km'} ${n * lapLen}–${(n + 1) * lapLen}`; }),
    };
    const done = run.done;
    close();
    if (samples.length < 60) { deps.onFinished(ride, 'Under a minute, so not saved.', false); return; }
    try {
      await saveRide(ride);
      deps.onFinished(ride, done ? 'Course complete! Saved to Ride history.' : 'Saved to Ride history.', true);
    } catch (err) {
      deps.onFinished(ride, `Couldn't save this ride: ${err.message}`, false);
    }
  }

  function close() {
    clearInterval(timer); timer = null;
    run = null;
    setFull(false);
    destroyView();
    document.body.classList.remove('cp-mapview');
    $('course-player').hidden = true;
    $('courses').hidden = false;
    deps.onRunChange(false);
    renderList();
  }

  $('start-course').addEventListener('click', () => start());
  $('cp-pause').addEventListener('click', () => { run.paused = !run.paused; sendToTrainer(); render(); });
  $('cp-easier').addEventListener('click', () => { run.adjustDifficulty(-0.1); sendToTrainer(); render(); });
  $('cp-harder').addEventListener('click', () => { run.adjustDifficulty(0.1); sendToTrainer(); render(); });
  $('cp-end').addEventListener('click', () => { if (run.samples.length < 60) { deps.trainer.off(); close(); } else finish(); });
  window.addEventListener('resize', () => { if (run) { render(); view?.resize(); } });

  renderOptions();
  renderList();
  refreshLibrary();
  return { refresh: renderList };
}
