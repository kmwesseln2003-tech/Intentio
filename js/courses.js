// Courses: GPX import, course list in Setup, and the course ride screen.
import { parseGpx, buildCourse, CourseRun, STEP_M, elevationAt, DESCENTS, DESCENT_DEFAULT } from './course.js?v=1796909026';
import { drawProfile, gradeColor, drawPowerHr } from './chart.js?v=1796909026';
import { saveCourse, listCourses, deleteCourse, getCourse, saveRide, listRidesFull, lapsFromSamples, summarize, savePhotos } from './rides.js?v=1796909026';
import { loadProfile, distanceText, elevText, systemMass, KM_PER_MI } from './profile.js?v=1796909026';
import { formatTime } from './workouts.js?v=1796909026';
import { showEnergy, confirmEnd } from './ui.js?v=1796909026';
import { saveCheckpoint, clearCheckpoint, saveCheckpointCourse, loadCheckpointCourse } from './recovery.js?v=1796909026';
import { listRepoCourses, loadRepoCourse, repoCourseId } from './repo-courses.js?v=1796909026';
import { createWorldView, TIMES, TIME_LABELS, WEATHERS, WEATHER_LABELS } from './worldview.js?v=1796909026';
import { detectClimbs, climbStatus, predictTime, pacingWatts, pickGhost, ghostDistanceAt, ghostTimeAt } from './race.js?v=1796909026';
import { unlock, say, beep } from './audio.js?v=1796909026';
import { hrZoneRanges, timeInZones, hrEfficiency, effortZone } from './zones.js?v=1796909026';
import { store, listUsers, currentUser, userLook } from './users.js?v=1796909026';
import { setupHud } from './hud.js?v=1796909026';
import { loadKit } from './kit.js?v=1796909026';
import { courseSegments, segmentBoard, liveGap, segmentTime, segmentResult } from './segments.js?v=1796909026';
import { createMomentTracker } from './moments.js?v=1796909026';
import { loadAero, virtualRoad, airDensity } from './aero.js?v=1796909026';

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
  const hud = setupHud(document.getElementById('cp-map-wrap')); // movable ride numbers (full screen)
  let climbs = [], ghost = null, cued = new Set(), finishEta = null, etaAt = 0;
  let moments = createMomentTracker(() => null); // best-moment photos (moments.js)
  let segs = [], board = null, segFlash = null; // segment PBs: board = { segId: efforts fastest first }
  const viewPrefs = (() => { try { return { view: 'world', base: 'satellite', ...JSON.parse(store.get(VIEW_KEY)) }; } catch { return { view: 'world', base: 'satellite' }; } })();
  // Two ride visuals now: the World, or no world (just the numbers and the profile).
  // Map, 3D and Google 3D were retired.
  if (viewPrefs.view !== 'profile') viewPrefs.view = 'world';
  const saveViewPrefs = () => store.set(VIEW_KEY, JSON.stringify(viewPrefs));

  const opts = { difficulty: 0.5, mode: 'sim', effort: 0.7, pace: null, descent: DESCENT_DEFAULT, ...(JSON.parse(store.get(OPTS_KEY) || '{}')) };
  const saveOpts = () => store.set(OPTS_KEY, JSON.stringify(opts));

  // ---- Setup panel ----
  function renderOptions() {
    $('course-difficulty').value = Math.round(opts.difficulty * 100);
    $('course-difficulty-v').textContent = `${Math.round(opts.difficulty * 100)}%`;
    $('course-mode').value = opts.mode;
    $('course-descent').value = DESCENTS[opts.descent] ? opts.descent : DESCENT_DEFAULT;
    $('course-descent-wrap').hidden = opts.mode !== 'sim';
    $('course-effort').value = Math.round(opts.effort * 100);
    $('course-effort-wrap').hidden = opts.mode !== 'erg' || !!opts.pace;
    $('course-pace').value = opts.pace ?? '';
    const ftpNow = loadProfile().ftp;
    $('course-pace-if').textContent = opts.pace ? `${Math.round((opts.pace / ftpNow) * 100)}% of FTP${opts.mode === 'erg' ? ', ERG follows the plan' : ''}` : `try ${Math.round(ftpNow * 0.75)} for a 70.3`;
    $('course-difficulty-wrap').hidden = false;
  }
  $('course-difficulty').addEventListener('input', () => { opts.difficulty = Number($('course-difficulty').value) / 100; saveOpts(); renderOptions(); });
  $('course-descent').addEventListener('change', () => { opts.descent = $('course-descent').value; saveOpts(); renderOptions(); });
  $('course-mode').addEventListener('change', () => { opts.mode = $('course-mode').value; saveOpts(); renderOptions(); });
  $('course-pace').addEventListener('change', () => {
    const v = Number($('course-pace').value);
    opts.pace = v >= 50 && v <= 600 ? Math.round(v) : null;
    saveOpts(); renderOptions(); renderList();
  });
  window.addEventListener('intentio:profile', () => { renderOptions(); renderList(); });
  $('course-effort').addEventListener('change', () => {
    const v = Number($('course-effort').value);
    if (v >= 40 && v <= 120) opts.effort = v / 100;
    saveOpts(); renderOptions();
  });

  // Your CdA / tyres for predictions, with the air density at each point's altitude.
  const courseAir = () => { const a = loadAero(); return { road: virtualRoad(a), rhoAt: (e) => airDensity(a.tempC, e) }; };
  // "· 7 climbs · about 3:05 at 180 W" for the course list.
  const hm = (sec) => { const m = Math.round(sec / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
  const extrasCache = new Map();
  function courseExtras(c) {
    if (!c.ele) return '';
    const p = loadProfile();
    const watts = opts.pace ?? Math.round(p.ftp * 0.75);
    const key = `${c.id}|${watts}|${p.weight}|${opts.difficulty}`;
    if (!extrasCache.has(key)) {
      const n = detectClimbs(c).length;
      const t = predictTime(c, watts, { mass: systemMass(p), difficulty: opts.difficulty, ...courseAir() });
      extrasCache.set(key, ` · ${n} climb${n === 1 ? '' : 's'} · about ${hm(t)} at ${watts} W`);
    }
    return extrasCache.get(key);
  }

  // Folders: library sub-folders from the repo plus "My imports"; open/closed is remembered.
  const FOLDER_KEY = 'intentio.courseFolders';
  const MINE = 'My imports';
  const FOLDER_ORDER = ['IRONMAN', 'IRONMAN 70.3', 'Famous climbs', 'Classic rides', 'Scenic rides', 'Library'];
  const openFolders = new Set((() => { try { return JSON.parse(store.get(FOLDER_KEY)) ?? [MINE]; } catch { return [MINE]; } })());
  const saveFolders = () => store.set(FOLDER_KEY, JSON.stringify([...openFolders]));
  const folderRank = (f) => (f === MINE ? 1000 : FOLDER_ORDER.includes(f) ? FOLDER_ORDER.indexOf(f) : 100);
  const folderOf = (c) => (c.sample ? MINE : c.repo ? (c.folder ?? c.pending?.folder ?? 'Library') : (c.folder || MINE));
  // Shortest first; courses still loading go last.
  const byLength = (a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity) || a.name.localeCompare(b.name);

  async function renderList() {
    const units = loadProfile().units;
    let courses = [];
    try { courses = await listCourses(); } catch { /* storage unavailable */ }
    const loaded = new Map(courses.filter((c) => c.repo).map((c) => [c.id, c]));
    // Library entries from the repo: show processed details once loaded.
    const library = repoItems.map((item) => {
      const c = loaded.get(repoCourseId(item));
      return c ? { ...c, folder: item.folder } : { id: repoCourseId(item), name: item.name, repo: true, folder: item.folder, pending: item };
    });
    const own = courses.filter((c) => !c.repo);
    const all = [...library, ...own, sampleCourse()];
    if (selected) openFolders.add(folderOf(selected));
    const folders = new Map();
    for (const c of all) {
      const f = folderOf(c);
      if (!folders.has(f)) folders.set(f, []);
      folders.get(f).push(c);
    }
    const names = [...folders.keys()].sort((a, b) => folderRank(a) - folderRank(b) || a.localeCompare(b));
    const ownFolders = [...new Set([MINE, ...own.map((c) => c.folder).filter(Boolean)])];
    const list = $('course-list');
    list.innerHTML = '';
    const wanted = [];
    for (const f of names) {
      const items = folders.get(f).sort(byLength);
      const open = openFolders.has(f);
      const h = document.createElement('li');
      h.className = 'wl-group cl-folder' + (open ? ' open' : '');
      h.innerHTML = '<button class="cl-toggle"><span class="cl-arrow"></span><span class="cl-name"></span> <span class="muted small-text cl-count"></span></button>';
      h.querySelector('.cl-name').textContent = f;
      h.querySelector('.cl-count').textContent = `${items.length} course${items.length === 1 ? '' : 's'}`;
      h.querySelector('button').addEventListener('click', () => {
        if (openFolders.has(f)) openFolders.delete(f); else openFolders.add(f);
        saveFolders(); renderList();
      });
      list.appendChild(h);
      if (!open) continue;
      for (const c of items) {
        if (c.pending) wanted.push(c);
        list.appendChild(courseItem(c, units, ownFolders));
      }
    }
    $('start-course').disabled = !selected || !!selected.pending;
    loadPending(wanted);
    $('start-course').textContent = selected ? `▶ Ride ${selected.name}` : 'Pick a course';
    $('courses').classList.toggle('picked', !!selected); // difficulty, mode and pacing show once there's a course
  }

  function courseItem(c, units, ownFolders) {
    const li = document.createElement('li');
    li.className = 'workout-item' + (selected?.id === c.id ? ' selected' : '');
    li.innerHTML = `<div class="wi-head"><span class="wi-name"></span></div><canvas class="wi-chart"></canvas><div class="wi-desc"></div>`;
    li.querySelector('.wi-name').textContent = c.name;
    li.querySelector('.wi-desc').textContent = c.pending ? 'Library · loading…'
      : `${c.repo ? 'Library · ' : ''}${distanceText(c.distance / 1000, units)} · ${elevText(c.gain, units)} of climbing${courseExtras(c)}`;
    if (!c.sample && !c.repo) {
      // Your own imports can be filed into folders of your own.
      const move = document.createElement('select');
      move.className = 'cl-move';
      move.title = 'Move to folder';
      for (const f of [...ownFolders, 'New folder…']) {
        const o = document.createElement('option');
        o.value = o.textContent = f;
        o.selected = f === (c.folder || MINE);
        move.append(o);
      }
      move.addEventListener('click', (e) => e.stopPropagation());
      const fileInto = async (f) => {
        if (f && f !== (c.folder || MINE)) {
          const stored = await getCourse(c.id);
          await saveCourse({ ...stored, folder: f === MINE ? undefined : f });
          openFolders.add(f); saveFolders();
          if (selected?.id === c.id) selected = { ...selected, folder: f };
        }
        renderList();
      };
      move.addEventListener('change', () => {
        if (move.value !== 'New folder…') { fileInto(move.value); return; }
        // Type the new folder's name in place (prompt() isn't reliable in iPad browsers).
        const input = document.createElement('input');
        input.type = 'text'; input.placeholder = 'Folder name'; input.className = 'cl-move';
        input.addEventListener('click', (e) => e.stopPropagation());
        let done = false;
        const finish = () => { if (!done) { done = true; fileInto(input.value.trim()); } };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') finish(); if (e.key === 'Escape') { done = true; renderList(); } });
        input.addEventListener('blur', finish);
        move.replaceWith(input);
        input.focus();
      });
      const del = document.createElement('button');
      del.className = 'link'; del.textContent = 'Remove';
      del.addEventListener('click', async (e) => {
        e.stopPropagation();
        await deleteCourse(c.id);
        if (selected?.id === c.id) selected = null;
        renderList();
      });
      li.querySelector('.wi-head').append(move, del);
    }
    li.addEventListener('click', () => { selected = c; renderList(); });
    if (!c.pending) requestAnimationFrame(() => drawProfile(li.querySelector('canvas'), c));
    return li;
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
        if (selected?.id === course.id) selected = { ...course, folder: c.pending.folder };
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
  // The library refreshes itself the first time Courses is opened in a session (no "Check library" button).
  let checked = false;
  window.addEventListener('intentio:pick-kind', (e) => { if (e.detail === 'courses' && !checked) { checked = true; refreshLibrary(true); } });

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
      const g = run.trainerGrade;
      if (lastSent !== `g${g}`) { deps.trainer.setGrade(g); lastSent = `g${g}`; }
      deps.onTarget(run.paceTarget); // colours the watts tile against the pacing plan
    }
  }

  // ---- Course views: Profile / Map / 3D ----
  function mapMsg(text) {
    $('cp-map-msg').innerHTML = '';
    if (text) { const span = document.createElement('span'); span.textContent = text; $('cp-map-msg').append(span); }
  }

  function setView(mode, { remember = true } = {}) {
    if (mode !== 'profile') mode = 'world';
    if (remember) { viewPrefs.view = mode; saveViewPrefs(); }
    viewMode = mode;
    for (const b of document.querySelectorAll('#cp-views button, #cp-views-full button')) b.classList.toggle('on', b.dataset.view === mode);
    const onMap = mode === 'world';
    document.body.classList.toggle('cp-mapview', onMap);
    document.body.classList.toggle('cp-world', onMap);
    $('cp-map-wrap').hidden = !onMap;
    if (!onMap) { setFull(false); destroyView(); if (run) render(); return; }
    if (view) { view.resize(); if (run) render(); return; }
    mapMsg('Building the world…');
    const users = listUsers();
    const me = Math.max(0, users.findIndex((u) => u.id === currentUser()));
    const v = createWorldView($('cp-map'), course, {
      zoom: viewPrefs.zoom,
      units: loadProfile().units ?? 'mi',
      color: userLook(users[me] ?? { name: '?' }, me).color,
      time: store.get('intentio.worldTime') || 'auto',
      weather: store.get('intentio.worldWeather') || 'clear',
      kit: loadKit(),
      bots: store.get('intentio.worldBots') !== 'off',
      onZoom: (m, z) => { viewPrefs.zoom = { ...viewPrefs.zoom, [m]: z }; saveViewPrefs(); },
    });
    view = v;
    v.setMinimap?.($('cp-minimap'));
    if (full) requestAnimationFrame(() => v.setBottomInset(metricsInset()));
    if (run) render();
    v.ready.then(() => { if (view === v) mapMsg(''); }).catch((err) => {
      if (view !== v) return;
      console.warn('World failed', err);
      fallBack("The 3D world couldn't start on this device, so here are just the numbers.");
    });
  }

  const stateNote = () => /world|map|profile|numbers/i.test($('cp-state').textContent);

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
    if (!on) hud.setEditing(false);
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
  $('cp-layout').addEventListener('click', () => hud.toggleEdit());
  $('cp-full').addEventListener('click', () => setFull(true));
  $('cp-exit-full').addEventListener('click', () => setFull(false));
  $('cp-zoom-in').addEventListener('click', () => view?.zoomBy(0.5));
  // Time of day: Now (follows the clock) → Day → Golden hour → Dusk → Night.
  const todLabel = () => { $('cp-tod').textContent = TIME_LABELS[store.get('intentio.worldTime') || 'auto']; };
  todLabel();
  // Other riders (steady W/kg pacers) on or off.
  const botsLabel = () => { $('cp-bots').textContent = store.get('intentio.worldBots') === 'off' ? '👥 Off' : '👥 On'; };
  botsLabel();
  $('cp-bots').addEventListener('click', () => {
    const on = store.get('intentio.worldBots') === 'off';
    store.set('intentio.worldBots', on ? 'on' : 'off'); botsLabel();
    view?.setBots?.(on);
  });
  // Weather: Clear → Cloudy → Fog → Rain.
  const wxLabel = () => { $('cp-wx').textContent = WEATHER_LABELS[store.get('intentio.worldWeather') || 'clear'] ?? WEATHER_LABELS.clear; };
  wxLabel();
  $('cp-wx').addEventListener('click', () => {
    const cur = store.get('intentio.worldWeather') || 'clear';
    const next = WEATHERS[(WEATHERS.indexOf(cur) + 1) % WEATHERS.length];
    store.set('intentio.worldWeather', next); wxLabel();
    view?.setWeather?.(next);
  });
  $('cp-tod').addEventListener('click', () => {
    const cur = store.get('intentio.worldTime') || 'auto';
    const next = TIMES[(TIMES.indexOf(cur) + 1) % TIMES.length];
    store.set('intentio.worldTime', next); todLabel();
    view?.setTime?.(next);
  });
  $('cp-zoom-out').addEventListener('click', () => view?.zoomBy(-0.5));
  $('cp-m-pause').addEventListener('click', () => $('cp-pause').click());
  $('cp-m-end').addEventListener('click', () => $('cp-end').click());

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

  // ---- Climbs, pacing, ghost ----
  const segFor = (c) => segs.find((sg) => sg.kind === 'climb' && sg.climb.index === c.index);
  const ghostAt = () => (ghost ? ghostDistanceAt(ghost.samples, run.elapsed) : null);
  const clock = (sec) => formatTime(Math.round(sec));

  function setClimbBanner(el, html, on, fill) {
    el.hidden = !html;
    if (!html) return;
    el.classList.toggle('on', on);
    el.querySelector('.cp-climb-text').textContent = html;
    el.querySelector('.cp-climb-bar span').style.width = `${Math.round((fill ?? 0) * 100)}%`;
  }

  function renderRace(units) {
    const st = climbStatus(climbs, run.distance);
    const near = units === 'mi' ? KM_PER_MI * 1000 : 1500; // show the next climb within a mile / 1.5 km
    const cueAt = units === 'mi' ? KM_PER_MI * 200 : 300;  // spoken heads-up ~0.2 mi / 300 m before
    let text = '', on = false, fill = 0;
    if (st?.climb) {
      const c = st.climb;
      on = true; fill = st.done;
      text = `Climb ${st.number} of ${st.total} · ${distanceText(st.toTop / 1000, units)} to the top · ${c.avgGrade.toFixed(1)}% avg`;
      const seg = segFor(c), best = seg && board?.[seg.id]?.[0];
      if (best) {
        const gap = liveGap(best, seg, run.samples, run.distance, run.elapsed);
        if (gap !== null) text += ` · PB ${Math.abs(gap) < 1 ? 'level' : `${clock(Math.abs(gap))} ${gap > 0 ? 'behind' : 'ahead'}`}`;
      }
      if (!cued.has(`top${c.index}`) && st.toTop < 50) { cued.add(`top${c.index}`); beep(1320, 200); say('Top of the climb. Recover.'); }
    } else if (st?.next && st.until < near) {
      const c = st.next;
      text = `Climb ${st.number} of ${st.total} in ${distanceText(st.until / 1000, units)}: ${distanceText(c.length / 1000, units)} at ${c.avgGrade.toFixed(1)}%, ${elevText(c.gain, units)} up`;
      const best = board?.[segFor(c)?.id]?.[0];
      if (best) text += ` · your PB ${clock(best.seconds)}`;
      if (!cued.has(`in${c.index}`) && st.until < cueAt) {
        cued.add(`in${c.index}`);
        beep(990, 150);
        const lenWords = units === 'mi' ? `${(c.length / (KM_PER_MI * 1000)).toFixed(1)} miles` : `${(c.length / 1000).toFixed(1)} kilometers`;
        say(`Climb ${st.number} of ${st.total} coming up: ${lenWords} at ${c.avgGrade.toFixed(0)} percent${run.pace ? `. Hold about ${pacingWatts(run.pace, c.avgGrade * run.difficulty)} watts` : ''}.`);
      }
    }
    // Just topped a climb: how it compares with your best (shown for 12 s).
    const lastClimb = climbs.filter((c) => c.end <= run.distance).pop();
    if (lastClimb && !cued.has(`seg${lastClimb.index}`)) {
      cued.add(`seg${lastClimb.index}`);
      const seg = segFor(lastClimb), others = board?.[seg.id] ?? [];
      const secs = segmentTime(run.samples, seg);
      if (secs && board) {
        const res = segmentResult(secs, others);
        const n = lastClimb.index + 1;
        if (!others.length) segFlash = { text: `Climb ${n}: ${clock(secs)}. First time up, that's your PB to beat next time.`, until: run.elapsed + 12 };
        else if (res.pb) {
          const by = -res.delta < 1 ? 'under a second' : clock(-res.delta);
          segFlash = { text: `🏆 New PB on climb ${n}: ${clock(secs)}, ${by} faster than your best`, until: run.elapsed + 12 };
          beep(1568, 300); say(`New personal best on climb ${n}, by ${-res.delta < 1.5 ? 'a second' : `${Math.round(-res.delta)} seconds`}!`);
        }
        else { segFlash = { text: `Climb ${n}: ${clock(secs)}, ${clock(res.delta)} off your PB (${res.rank} of ${res.of})`, until: run.elapsed + 12 }; say(`Climb ${n} done, ${Math.round(res.delta)} seconds off your best.`); }
      }
    }
    if (segFlash && run.elapsed < segFlash.until && !on) { text = segFlash.text; fill = 1; }
    setClimbBanner($('cp-climb'), text, on, fill);
    setClimbBanner($('cp-o-climb'), viewMode !== 'profile' ? text : '', on, fill);

    // Pacing target and predicted finish (refreshed every 5 s; physics model from your pace or current power).
    const parts = [];
    const tgt = run.paceTarget;
    if (tgt) parts.push(`Target ${tgt} W`);
    const now = performance.now();
    if (now - etaAt > 5000 || finishEta === null) {
      etaAt = now;
      const p = loadProfile();
      const avg = run.samples.slice(-120).reduce((a, x) => a + (x.power ?? 0), 0) / Math.max(1, Math.min(120, run.samples.length));
      const watts = run.pace ?? (avg > 50 ? avg : p.ftp * 0.7);
      finishEta = run.elapsed + predictTime(course, watts, { from: run.distance, difficulty: run.difficulty, mass: systemMass(p), ...courseAir() });
    }
    parts.push(`Finish ≈ ${clock(finishEta)}`);
    let ghostText = '';
    if (ghost) {
      const gt = ghostTimeAt(ghost.samples, run.distance);
      if (gt !== null) {
        const gap = run.elapsed - gt; // + = you're slower
        ghostText = Math.abs(gap) < 1 ? 'level' : `${clock(Math.abs(gap))} ${gap > 0 ? 'behind' : 'ahead'}`;
      } else ghostText = 'ahead of your best';
      parts.push(`Ghost ${ghostText}`);
    }
    $('cp-race').hidden = false;
    $('cp-race').textContent = parts.join(' · ');
    $('cp-o-target-row').hidden = !tgt; $('cp-o-target').textContent = tgt ? `${tgt} W` : '';
    $('cp-o-finish-row').hidden = false; $('cp-o-finish').textContent = clock(finishEta);
    $('cp-o-ghost-row').hidden = !ghost; $('cp-o-ghost').textContent = ghostText;
    view?.setGhost(ghost ? ghostAt() : null);
  }

  function render() {
    const units = loadProfile().units;
    showEnergy(run.samples);
    deps.setGrade?.(run.grade, run.altitude); // virtual speed follows the real road grade (and its altitude, for air density)
    const g = run.mode === 'sim' ? run.trainerGrade : run.effectiveGrade;
    $('cp-grade').textContent = `${g.toFixed(1)}%`;
    $('cp-grade').style.color = gradeColor(g);
    const softened = run.mode === 'sim' && run.grade < 0 && g !== run.effectiveGrade;
    $('cp-grade-label').textContent = run.mode === 'erg'
      ? `grade · ERG ${run.target} W`
      : softened ? `grade (real ${run.grade.toFixed(1)}%, ${run.descent} downhill)`
        : `grade (${Math.round(run.difficulty * 100)}% of real ${run.grade.toFixed(1)}%)`;
    renderDescent();
    $('cp-done').textContent = distanceText(run.distance / 1000, units);
    $('cp-left').textContent = distanceText(run.remaining / 1000, units);
    $('cp-climbed').textContent = `${elevText(run.climbed, units)} / ${elevText(course.gain, units)}`;
    renderRace(units);
    if (viewMode !== 'profile') {
      $('cp-o-grade').textContent = `${g.toFixed(1)}%`;
      $('cp-o-grade').style.color = gradeColor(g);
      $('cp-o-done').textContent = $('cp-done').textContent;
      $('cp-o-left').textContent = $('cp-left').textContent;
      $('cp-o-climbed').textContent = elevText(run.climbed, units);
      $('cp-o-elev').textContent = elevText(elevationAt(course, run.distance), units);
      // Paused: the rider stops dead (no gliding on, no pedalling) even if watts still come in.
      const still = run.paused || autoPaused;
      view?.update(run.distance, still ? 0 : deps.reading().speed, still ? 0 : deps.reading().cadence, effortZone(loadProfile(), deps.reading()));
      if (full) {
        $('cp-m-time').textContent = formatTime(run.samples.length);
        $('cp-m-pause').textContent = run.paused ? 'Resume' : 'Pause';
        // About the next 3 minutes at the current speed (1–6 km), in 500 m steps so it doesn't jitter.
        const mps = (deps.reading().speed ?? 0) / 3.6;
        const stepM = units === 'mi' ? KM_PER_MI * 500 : 500; // half-mile or 500 m steps
        const next = Math.min(stepM * 12, Math.max(stepM * 2, Math.round((mps * 180) / stepM) * stepM));
        const from = Math.max(0, run.distance - next * 0.1);
        const to = Math.min(course.distance, from + next * 1.1);
        drawProfile($('cp-m-profile'), course, { from, to, position: run.distance, ghost: ghostAt(), climbs });
        $('cp-m-ahead-label').textContent = `Next ${distanceText(next / 1000, units)}${mps > 1 ? ` · about ${Math.round(next / mps / 60)} min` : ''}`;
        const prof = loadProfile();
        drawPowerHr($('cp-m-chart'), run.samples, { ftp: prof.ftp, maxHr: prof.maxHr, windowSec: 600, now: run.samples[run.samples.length - 1]?.at ?? Date.now() });
        syncMetrics();
      }
    }
    $('cp-time').textContent = formatTime(run.samples.length);
    $('cp-difficulty').textContent = `${Math.round(run.difficulty * 100)}%`;
    $('cp-pause').textContent = run.paused ? 'Resume' : 'Pause';
    const st = run.paused ? (run.resumed ? 'Picked up where you left off. Tap Trainer at the top to reconnect, then Resume.' : 'Paused') : autoPaused ? 'Paused: start pedaling to continue' : '';
    if (st || !stateNote()) $('cp-state').textContent = st;
    const ahead = units === 'mi' ? KM_PER_MI * 1000 : 2000;
    drawProfile($('cp-profile'), course, { position: run.distance, ghost: ghostAt(), climbs });
    drawProfile($('cp-ahead'), course, { from: Math.max(0, run.distance - ahead * 0.15), to: Math.min(course.distance, run.distance - ahead * 0.15 + ahead), position: run.distance, ghost: ghostAt(), climbs });
    $('cp-ahead-label').textContent = units === 'mi' ? 'Next mile' : 'Next 2 km';
  }

  // resumeFrom: a checkpoint (see recovery.js) to carry on from after a refresh or crash.
  async function start(resumeFrom = null) {
    if (!selected && !resumeFrom) return;
    unlock();
    course = resumeFrom ? (loadCheckpointCourse(resumeFrom.courseId) ?? await getCourse(resumeFrom.courseId))
      : selected.ele ? selected : await getCourse(selected.id);
    if (!course) return false;
    const p = loadProfile();
    const o = resumeFrom?.opts ?? opts;
    run = new CourseRun(course, { difficulty: o.difficulty, mode: o.mode, ftp: resumeFrom?.ftp ?? p.ftp, effort: o.effort, units: p.units, pace: o.pace, descent: o.descent ?? opts.descent });
    if (resumeFrom) {
      run.samples = resumeFrom.samples;
      run.distance = resumeFrom.distance ?? 0;
      run.elapsed = resumeFrom.elapsed ?? run.samples.length;
      run.paused = true; run.resumed = true; // reconnect the trainer, then press Resume
      if (run.mode === 'sim' && !deps.trainer.canSimulate()) run.mode = 'erg'; // trainer not back yet: ERG until it is
    }
    if (!resumeFrom && run.mode === 'sim' && !deps.trainer.canSimulate()) {
      $('course-msg').className = 'error-text';
      $('course-msg').textContent = 'Connect a trainer that supports simulation (FTMS) first, or choose ERG by grade.';
      run = null;
      return;
    }
    startedAt = resumeFrom?.startedAt ?? Date.now(); lastSent = null; idleSince = null; autoPaused = false; lastCheckpoint = 0;
    saveCheckpointCourse(course);
    climbs = detectClimbs(course); cued = new Set(); finishEta = null; etaAt = 0;
    ghost = null;
    moments = createMomentTracker(() => (viewMode === 'world' ? view : null));
    segs = courseSegments(course, climbs); board = null; segFlash = null;
    listRidesFull().then((rides) => {
      if (run?.course !== course) return;
      ghost = pickGhost(rides, course);
      board = segmentBoard(rides, course, segs);
    }).catch(() => {});
    $('cp-name').textContent = course.name;
    $('course-player').hidden = false;
    $('courses').hidden = true;
    deps.onRunChange(true);
    deps.keepScreenOn();
    sendToTrainer();
    setView(viewPrefs.view, { remember: false });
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
      moments.sample({ t: run.samples.length, power: r.power, speed: r.speed, heartRate: r.heartRate, cadence: r.cadence, grade: run.grade, distance: run.distance, moving: !autoPaused && !run.paused });
      sendToTrainer();
      render();
      if (run.samples.length - lastCheckpoint >= 5) checkpoint();
      if (run.done) finish();
    }, 1000);
    return true;
  }

  // Copy the ride so far to this device every 5 s ridden (see recovery.js).
  let lastCheckpoint = 0;
  function checkpoint() {
    if (!run || run.samples.length < 10) return;
    lastCheckpoint = run.samples.length;
    saveCheckpoint({
      kind: 'course', user: currentUser(), name: course.name, startedAt, ftp: run.ftp, courseId: course.id,
      distance: run.distance, elapsed: run.elapsed, climbed: run.climbed, samples: run.samples,
      opts: { difficulty: run.difficulty, mode: run.mode, effort: run.effort, pace: run.pace, descent: run.descent },
    });
  }
  window.addEventListener('intentio:checkpoint', checkpoint);

  async function finish() {
    if (!run || run.finishing) return;
    run.finishing = true;
    clearInterval(timer); timer = null;
    deps.trainer.off();
    // A photo as you cross the line, then whatever best moments were caught.
    const last = run.samples[run.samples.length - 1] ?? {};
    if (run.done) moments.finish({ t: run.samples.length, title: 'Course complete', stats: { power: last.power, speed: last.speed, heartRate: last.heartRate, cadence: last.cadence, distance: run.distance } });
    const caught = await moments.result();
    const p = loadProfile();
    const samples = run.samples;
    const sum = summarize(samples, run.ftp);
    sum.timeInZones = hrZoneRanges(p) ? timeInZones(samples, p) : null;
    sum.hrEfficiency = hrEfficiency(samples);
    const laps = lapsFromSamples(samples);
    const lapLen = p.units === 'mi' ? 5 : 10;
    const ride = {
      id: `ride-${startedAt}`, name: course.name, startedAt, ftp: run.ftp, samples, laps, summary: sum,
      ascent: Math.round(run.climbed), course: course.id, difficulty: run.difficulty,
      lapLabels: laps.map((l) => { const n = samples[l.startIndex].iv; return `${p.units === 'mi' ? 'Mile' : 'Km'} ${n * lapLen}–${(n + 1) * lapLen}`; }),
    };
    if (caught.moments.length) ride.moments = caught.moments;
    const done = run.done;
    close({ keepCheckpoint: true }); // until the ride is safely saved
    if (samples.length < 60) { clearCheckpoint(); deps.onFinished(ride, 'Under a minute, so not saved.', false); return; }
    try {
      await saveRide(ride);
      await savePhotos(ride.id, caught.photos).catch((err) => console.warn('Moment photos not saved', err));
      clearCheckpoint();
      deps.onFinished(ride, done ? 'Course complete! Saved to Ride history.' : 'Saved to Ride history.', true);
    } catch (err) {
      deps.onFinished(ride, `Couldn't save this ride: ${err.message}`, false);
    }
  }

  function close({ keepCheckpoint = false } = {}) {
    clearInterval(timer); timer = null;
    if (!keepCheckpoint) clearCheckpoint();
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
  window.addEventListener('intentio:pause-ride', () => { if (run && !run.paused) $('cp-pause').click(); });
  $('cp-pause').addEventListener('click', () => { run.paused = !run.paused; run.resumed = false; sendToTrainer(); render(); });
  // Downhills button on the ride screen: cycles gentle → real → flat, and a tip while descending.
  const DESC_ORDER = ['gentle', 'real', 'flat'];
  const DESC_SHORT = { gentle: 'gentle', real: 'real', flat: 'flat' };
  function renderDescent() {
    if (!run) return;
    $('cp-descent').hidden = run.mode !== 'sim';
    $('cp-descent').textContent = `Downhills: ${DESC_SHORT[run.descent]}`;
    $('cp-descent-w').hidden = run.mode !== 'sim';
    $('cp-descent-w').textContent = `⛰️ ${DESC_SHORT[run.descent][0].toUpperCase()}${DESC_SHORT[run.descent].slice(1)}`;
    // Coaching tip on real descents (sim only): what to do with the gears.
    const tip = run.mode === 'sim' && run.grade <= -3
      ? (run.descent === 'flat' ? 'Downhill: the trainer stays like a flat road, so keep your flat-road gear.'
        : 'Downhill: shift up only as far as feels natural, then soft-pedal or coast. Your speed comes from the hill, not the gear.')
      : '';
    $('cp-descent-tip').textContent = tip;
    $('cp-descent-tip').hidden = !tip;
    $('cp-o-tip').textContent = tip;
    $('cp-o-tip').hidden = !tip;
  }
  const cycleDescent = () => {
    if (!run) return;
    run.descent = DESC_ORDER[(DESC_ORDER.indexOf(run.descent) + 1) % DESC_ORDER.length];
    opts.descent = run.descent; saveOpts(); renderOptions();
    sendToTrainer(); render();
  };
  $('cp-descent').addEventListener('click', cycleDescent);
  $('cp-descent-w').addEventListener('click', cycleDescent);
  $('cp-easier').addEventListener('click', () => { run.adjustDifficulty(-0.1); sendToTrainer(); render(); });
  $('cp-harder').addEventListener('click', () => { run.adjustDifficulty(0.1); sendToTrainer(); render(); });
  $('cp-end').addEventListener('click', async () => {
    if (!run) return;
    const short = run.samples.length < 60;
    if (!(await confirmEnd(short ? 'Under a minute ridden, so it won\u2019t be saved.' : `${formatTime(run.samples.length)} ridden. It will be saved to Ride history.`))) return;
    if (!run) return;
    if (short) { deps.trainer.off(); close(); } else finish();
  });
  window.addEventListener('resize', () => { if (run) { render(); view?.resize(); } });

  renderOptions();
  renderList();
  refreshLibrary();
  return {
    refresh: renderList,
    resume: async (cp) => (!run && cp.kind === 'course' ? !!(await start(cp)) : false),
  };
}
