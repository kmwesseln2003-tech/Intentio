// Courses: GPX import, course list in Setup, and the course ride screen.
import { parseGpx, buildCourse, CourseRun, STEP_M } from './course.js?v=1796505209';
import { drawProfile, gradeColor } from './chart.js?v=1796505209';
import { saveCourse, listCourses, deleteCourse, getCourse, saveRide, lapsFromSamples, summarize } from './rides.js?v=1796505209';
import { loadProfile, distanceText, KM_PER_MI } from './profile.js?v=1796505209';
import { formatTime } from './workouts.js?v=1796505209';
import { listRepoCourses, loadRepoCourse } from './repo-courses.js?v=1796505209';
import { hrZoneRanges, timeInZones, hrEfficiency } from './zones.js?v=1796505209';

const $ = (id) => document.getElementById(id);
const OPTS_KEY = 'intentio.courseOptions';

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

function elevText(m, units) {
  return units === 'mi' ? `${Math.round(m * 3.28084).toLocaleString()} ft` : `${Math.round(m).toLocaleString()} m`;
}

// deps: { reading(), trainer: { setGrade(g), set(w), off(), canSimulate() }, onRunChange(running),
//         onTarget(w), keepScreenOn(), onFinished(ride, note, saved), showTab(name) }
export function setupCourses(deps) {
  let selected = null;
  let run = null, course = null, timer = null, startedAt = 0, lastSent = null, idleSince = null, autoPaused = false;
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
    const library = repoItems.map((item) => loaded.get(`repo-${item.sha}`) ?? { id: `repo-${item.sha}`, name: item.name, repo: true, pending: item });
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
    $('cp-time').textContent = formatTime(run.samples.length);
    $('cp-difficulty').textContent = `${Math.round(run.difficulty * 100)}%`;
    $('cp-pause').textContent = run.paused ? 'Resume' : 'Pause';
    $('cp-state').textContent = run.paused ? 'Paused' : autoPaused ? 'Paused: start pedaling to continue' : '';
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
  window.addEventListener('resize', () => (run ? render() : null));

  renderOptions();
  renderList();
  refreshLibrary();
  return { refresh: renderList };
}
