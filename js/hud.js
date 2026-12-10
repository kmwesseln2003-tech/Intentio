// Movable ride numbers for the full-screen World view.
// The rider picks which numbers show, drags them anywhere, and sets their size.
// Tiles copy their values from the course player's own elements (kept up to date
// by courses.js), so this file only owns the layout. Saved per rider.
import { store } from './users.js?v=1796907567';

const KEY = 'intentio.hudLayout';

// id → where the value comes from and how it's labelled.
export const HUD_TILES = {
  power:   { name: 'Power',        src: 'cp-m-power',   unit: 'watts', cls: 'hud-power' },
  cadence: { name: 'Cadence',      src: 'cp-m-cadence', unit: 'rpm' },
  hr:      { name: 'Heart rate',   src: 'cp-m-hr',      unit: 'bpm', cls: 'hud-hr' },
  speed:   { name: 'Speed',        src: 'cp-m-speed',   unitSrc: 'cp-m-speed-unit' },
  time:    { name: 'Time',         src: 'cp-m-time',    unit: 'time' },
  kcal:    { name: 'Calories',     src: 'cp-m-kcal',    unit: 'kcal', cls: 'hud-kcal' },
  grade:   { name: 'Grade',        src: 'cp-o-grade',   unit: 'grade', copyColor: true },
  done:    { name: 'Distance done', src: 'cp-o-done',   unit: 'done' },
  left:    { name: 'Distance to go', src: 'cp-o-left',  unit: 'to go' },
  climbed: { name: 'Climbed',      src: 'cp-o-climbed', unit: 'climbed' },
  elev:    { name: 'Elevation',    src: 'cp-o-elev',    unit: 'elevation' },
  target:  { name: 'Target power', src: 'cp-o-target',  unit: 'target', rowSrc: 'cp-o-target-row' },
  finish:  { name: 'Finish time',  src: 'cp-o-finish',  unit: 'finish', rowSrc: 'cp-o-finish-row' },
  ghost:   { name: 'Ghost gap',    src: 'cp-o-ghost',   unit: 'ghost', rowSrc: 'cp-o-ghost-row' },
  pause:   { name: 'Pause button', button: 'cp-m-pause' },
  end:     { name: 'End button',   button: 'cp-m-end' },
};

export const HUD_PANELS = {
  figs:  { name: 'Grade & distance box', sel: '#cp-map-wrap .cp-overlay' },
  ahead: { name: 'Elevation ahead',      sel: '#cp-map-wrap .cp-m-ahead' },
  chart: { name: 'Power chart',          sel: '#cp-map-wrap .cp-m-chart' },
  map:   { name: 'Route map',            sel: '#cp-minimap' },
};

const DEFAULT = () => ({
  tiles: ['power', 'cadence', 'hr', 'speed', 'time', 'kcal', 'pause', 'end'].map((id) => ({ id, size: 'm', x: null, y: null })),
  panels: { figs: true, ahead: true, chart: true, map: true },
});

export function loadHud() {
  try {
    const l = JSON.parse(store.get(KEY));
    if (l && Array.isArray(l.tiles)) {
      const tiles = l.tiles.filter((t) => HUD_TILES[t.id]);
      for (const id of ['pause', 'end']) if (!tiles.some((t) => t.id === id)) tiles.push({ id, size: 'm', x: null, y: null });
      return { tiles, panels: { ...DEFAULT().panels, ...l.panels } };
    }
  } catch { /* default */ }
  return DEFAULT();
}
const saveHud = (l) => store.set(KEY, JSON.stringify(l));

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

export function setupHud(wrap) {
  let layout = loadHud();
  let editing = false;
  const layer = document.createElement('div');
  layer.className = 'hud cp-full-only';
  layer.id = 'hud';
  const dock = document.createElement('div');
  dock.className = 'hud-dock';
  layer.append(dock);
  wrap.append(layer);
  document.body.classList.add('hud-on');

  const editBar = document.createElement('div');
  editBar.className = 'hud-edit';
  editBar.hidden = true;
  wrap.append(editBar);

  const els = new Map(); // id → tile element

  function makeTile(t) {
    const def = HUD_TILES[t.id];
    const el = document.createElement('div');
    el.className = `hud-tile ${def.cls ?? ''}`;
    el.dataset.id = t.id;
    if (def.button) {
      el.classList.add('hud-btn-tile');
      const btn = $(def.button);
      if (btn) el.append(btn);
    } else {
      el.innerHTML = '<span class="hud-v">--</span><span class="hud-k"></span>';
      el.querySelector('.hud-k').textContent = def.unit ?? '';
    }
    const tools = document.createElement('span');
    tools.className = 'hud-tools';
    tools.innerHTML = `<button class="hud-size" aria-label="Size">${{ s: 'S', m: 'M', l: 'L' }[t.size] ?? 'M'}</button>${def.button ? '' : '<button class="hud-x" aria-label="Hide">✕</button>'}`;
    el.append(tools);
    tools.querySelector('.hud-size').addEventListener('click', (e) => {
      e.stopPropagation();
      t.size = { s: 'm', m: 'l', l: 's' }[t.size] ?? 'm';
      saveHud(layout); render();
    });
    tools.querySelector('.hud-x')?.addEventListener('click', (e) => {
      e.stopPropagation();
      layout.tiles = layout.tiles.filter((x) => x !== t);
      saveHud(layout); render();
    });
    el.addEventListener('pointerdown', (e) => startDrag(e, t, el));
    return el;
  }

  function render() {
    // Keep the real pause button safe while tiles are rebuilt.
    for (const id of ['cp-m-pause', 'cp-m-end']) { const b = $(id); if (b) wrap.querySelector('.cp-metrics')?.append(b); }
    for (const el of els.values()) el.remove();
    els.clear();
    for (const t of layout.tiles) {
      const el = makeTile(t);
      el.classList.add(`hud-${t.size ?? 'm'}`);
      if (t.x === null || t.x === undefined) dock.append(el);
      else {
        el.classList.add('hud-free');
        el.style.left = `${t.x * 100}%`;
        el.style.top = `${t.y * 100}%`;
        layer.append(el);
      }
      els.set(t, el);
    }
    for (const [k, p] of Object.entries(HUD_PANELS)) document.body.classList.toggle(`hud-no-${k}`, !layout.panels[k]);
    copyAll();
    if (editing) renderEditBar();
  }

  // ---- Values: copy from the player's elements whenever they change ----
  function copy(t, el) {
    const def = HUD_TILES[t.id];
    if (!def.src) return;
    const src = $(def.src);
    const v = el.querySelector('.hud-v');
    if (!src || !v) return;
    v.textContent = src.textContent.trim() || '--';
    if (def.copyColor) v.style.color = src.style.color || '';
    if (def.unitSrc) el.querySelector('.hud-k').textContent = $(def.unitSrc)?.textContent ?? '';
    const row = def.rowSrc && $(def.rowSrc);
    el.classList.toggle('hud-na', !!row && row.hidden && !editing);
  }
  function copyAll() { for (const [t, el] of els) copy(t, el); }
  const watched = new Set(Object.values(HUD_TILES).flatMap((d) => [d.src, d.unitSrc, d.rowSrc]).filter(Boolean));
  const obs = new MutationObserver(() => copyAll());
  const observeAll = () => {
    for (const id of watched) {
      const node = $(id);
      if (node) obs.observe(node, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['style', 'hidden'] });
    }
  };
  observeAll();

  // ---- Dragging ----
  function startDrag(e, t, el) {
    if (!editing || e.target.closest('.hud-tools')) return;
    e.preventDefault();
    const box = wrap.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    // Docked tiles become free at the spot they're dragged from.
    if (t.x === null || t.x === undefined) {
      t.x = (r.left + r.width / 2 - box.left) / box.width;
      t.y = (r.top + r.height / 2 - box.top) / box.height;
      el.classList.add('hud-free');
      layer.append(el);
    }
    const offX = e.clientX - (box.left + t.x * box.width);
    const offY = e.clientY - (box.top + t.y * box.height);
    el.classList.add('hud-dragging');
    el.setPointerCapture?.(e.pointerId);
    const move = (ev) => {
      const w = el.offsetWidth / box.width / 2, h = el.offsetHeight / box.height / 2;
      t.x = clamp((ev.clientX - offX - box.left) / box.width, w, 1 - w);
      t.y = clamp((ev.clientY - offY - box.top) / box.height, h, 1 - h);
      // Snap to a 1% grid, and to the centre line.
      t.x = Math.abs(t.x - 0.5) < 0.012 ? 0.5 : Math.round(t.x * 100) / 100;
      t.y = Math.round(t.y * 200) / 200;
      el.style.left = `${t.x * 100}%`;
      el.style.top = `${t.y * 100}%`;
      layer.classList.toggle('hud-centre', t.x === 0.5);
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.classList.remove('hud-dragging');
      layer.classList.remove('hud-centre');
      saveHud(layout);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    move(e);
  }

  // ---- Edit bar ----
  function renderEditBar() {
    const shown = new Set(layout.tiles.map((t) => t.id));
    const hidden = Object.entries(HUD_TILES).filter(([id]) => !shown.has(id));
    editBar.innerHTML = `
      <div class="hud-e-head"><b>Arrange your screen</b><span class="muted small-text">Drag numbers anywhere. S/M/L changes size, ✕ hides one.</span></div>
      <div class="hud-e-row"><span class="hud-e-k">Add</span>${hidden.length ? hidden.map(([id, d]) => `<button class="hud-chip" data-add="${id}">+ ${d.name}</button>`).join('') : '<span class="muted small-text">Everything is on screen</span>'}</div>
      <div class="hud-e-row"><span class="hud-e-k">Show</span>${Object.entries(HUD_PANELS).map(([k, p]) => `<button class="hud-chip${layout.panels[k] ? ' on' : ''}" data-panel="${k}">${layout.panels[k] ? '✓ ' : ''}${p.name}</button>`).join('')}</div>
      <div class="hud-e-row hud-e-actions"><button class="secondary" data-act="dock">Line them up</button><button class="secondary" data-act="reset">Reset</button><button data-act="done">Done</button></div>`;
    editBar.querySelectorAll('[data-add]').forEach((b) => b.addEventListener('click', () => {
      layout.tiles.splice(Math.max(0, layout.tiles.findIndex((t) => t.id === 'pause')), 0, { id: b.dataset.add, size: 'm', x: null, y: null });
      saveHud(layout); render();
    }));
    editBar.querySelectorAll('[data-panel]').forEach((b) => b.addEventListener('click', () => {
      layout.panels[b.dataset.panel] = !layout.panels[b.dataset.panel];
      saveHud(layout); render();
    }));
    editBar.querySelector('[data-act=dock]').addEventListener('click', () => { for (const t of layout.tiles) { t.x = null; t.y = null; } saveHud(layout); render(); });
    editBar.querySelector('[data-act=reset]').addEventListener('click', () => { layout = DEFAULT(); saveHud(layout); render(); });
    editBar.querySelector('[data-act=done]').addEventListener('click', () => setEditing(false));
  }

  function setEditing(on) {
    editing = on;
    document.body.classList.toggle('hud-editing', on);
    editBar.hidden = !on;
    render();
  }

  render();
  return {
    toggleEdit: () => setEditing(!editing),
    setEditing,
    get editing() { return editing; },
    refresh: () => { observeAll(); copyAll(); },
  };
}
