// Rider screen (opened from the rider chip in the header): who's riding, their
// profile settings and stats, and the list of riders on this device.
import { listUsers, currentUser, switchUser, addUser, renameUser, removeUser, updateUser, userLook, MAIN, rideUser, AVATARS, AVATAR_COLORS } from './users.js?v=1796582291';
import { listRidesFull, deleteRide, POWER_ZONES } from './rides.js?v=1796582291';
import { loadProfile, distanceText, elevText, LB_PER_KG } from './profile.js?v=1796582291';
import { hrZoneRanges } from './zones.js?v=1796582291';
import { loadKit, saveKit, KIT_OPTIONS, kitPreview } from './kit.js?v=1796582291';

const $ = (id) => document.getElementById(id);

export function paintAvatar(el, u, index) {
  const look = userLook(u, index);
  el.textContent = look.text;
  el.classList.toggle('emoji', look.emoji);
  el.style.setProperty('--av', look.color);
}

export function setupRiders({ isRiding, onShowRider }) {
  const msg = (text, cls = 'muted small-text') => { $('rider-msg').className = cls; $('rider-msg').textContent = text; };
  let confirmRemove = null;
  let rides = [];

  function switchTo(id) {
    if (isRiding()) { msg('Finish or end the ride before switching riders.', 'error-text'); return; }
    switchUser(id);
    sessionStorage.setItem('intentio.tab', 'rider');
    location.reload(); // every screen reloads with the new rider's settings and rides
  }

  const me = () => listUsers().find((u) => u.id === currentUser()) ?? listUsers()[0];
  const indexOf = (id) => Math.max(0, listUsers().findIndex((u) => u.id === id));

  function renderChip() {
    const u = me();
    paintAvatar($('rider-chip-av'), u, indexOf(u.id));
    $('rider-chip-name').textContent = u.name;
  }

  function renderHero() {
    const u = me();
    const p = loadProfile();
    paintAvatar($('rh-avatar'), u, indexOf(u.id));
    $('rider-hero').style.setProperty('--av', userLook(u, indexOf(u.id)).color);
    $('rh-name').textContent = u.name;
    const mine = rides.filter((r) => rideUser(r) === u.id);
    const first = mine.reduce((a, r) => Math.min(a, r.startedAt), Infinity);
    $('rh-sub').textContent = mine.length ? `Riding with Intentio since ${new Date(first).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}` : 'No rides yet. Your stats fill in as you ride.';
    const sec = mine.reduce((a, r) => a + (r.summary?.duration ?? 0), 0);
    const km = mine.reduce((a, r) => a + (r.summary?.distanceKm ?? 0), 0);
    const up = mine.reduce((a, r) => a + (r.ascent ?? 0), 0);
    const kj = mine.reduce((a, r) => a + (r.summary?.kilojoules ?? 0), 0);
    const longest = mine.reduce((a, r) => Math.max(a, r.summary?.duration ?? 0), 0);
    const stat = (icon, v, k) => `<div class="rh-stat"><span class="rh-si">${icon}</span><span class="rh-sv">${v}</span><span class="rh-sk">${k}</span></div>`;
    $('rh-stats').innerHTML = [
      stat('🚴', mine.length, mine.length === 1 ? 'ride' : 'rides'),
      stat('⏱️', `${(sec / 3600).toFixed(1)}`, 'hours'),
      stat('🛣️', distanceText(km, p.units).replace(/ (mi|km)$/, ''), p.units === 'mi' ? 'miles' : 'km'),
      stat('⛰️', elevText(up, p.units).replace(/ (ft|m)$/, ''), p.units === 'mi' ? 'feet climbed' : 'm climbed'),
      stat('🔥', Math.round(kj).toLocaleString(), 'kJ (≈ kcal)'),
      stat('🏁', longest ? `${Math.floor(longest / 3600)}:${String(Math.floor((longest % 3600) / 60)).padStart(2, '0')}` : '–', 'longest ride'),
    ].join('');
    const badges = [`⚡ FTP ${p.ftp} W`];
    if (p.weight) badges.push(`${(p.ftp / p.weight).toFixed(2)} W/kg`);
    if (p.maxHr) badges.push(`❤️ max ${p.maxHr}`);
    if (u.id === MAIN) badges.push('Main rider');
    $('rh-badges').innerHTML = badges.map((b) => `<span class="rh-badge">${b}</span>`).join('');
  }

  function renderProfileExtras() {
    const p = loadProfile();
    $('pf-wkg').textContent = p.weight ? `${(p.ftp / p.weight).toFixed(2)} W/kg at FTP` : 'Used for climbing speed';
    $('pf-ftp-hint').textContent = 'Ramp test or Progress can suggest it';
    let lo = 0;
    $('pf-power-zones').innerHTML = POWER_ZONES.map((z) => {
      const hi = z.upTo === Infinity ? null : Math.round(p.ftp * z.upTo);
      const txt = hi === null ? `${lo}+` : `${lo}–${hi - 1}`;
      lo = hi;
      return `<span class="pf-zone p${z.zone}" title="${z.name}"><b>Z${z.zone}</b>${txt}<i>${z.name}</i></span>`;
    }).join('');
    const hz = hrZoneRanges(p);
    $('pf-hr-zones').innerHTML = hz ? hz.map((r) => `<span class="pf-zone z${r.zone}"><b>Z${r.zone}</b>${r.high === null ? `${r.low}+` : r.low === 0 ? `<${r.high}` : `${r.low}–${r.high - 1}`}</span>`).join('') : '';
    $('zones-text').hidden = !!hz;
    const wp = $('wp-profile');
    if (wp) wp.innerHTML = `<span class="avatar sm" id="wp-av"></span> FTP ${p.ftp} W${p.maxHr ? ` · max HR ${p.maxHr}` : ''}${p.weight ? ` · ${Math.round(p.units === 'mi' ? p.weight * LB_PER_KG : p.weight)} ${p.units === 'mi' ? 'lb' : 'kg'}` : ''} <span class="muted">· Edit profile ›</span>`;
    if ($('wp-av')) paintAvatar($('wp-av'), me(), indexOf(me().id));
  }

  function renderPicker() {
    const u = me();
    const look = userLook(u, indexOf(u.id));
    $('ap-emoji').innerHTML = '';
    const initialsBtn = document.createElement('button');
    initialsBtn.className = `ap-pick${u.avatar ? '' : ' on'}`;
    initialsBtn.textContent = userLook({ ...u, avatar: '' }).text;
    initialsBtn.title = 'Initials';
    initialsBtn.addEventListener('click', () => { updateUser(u.id, { avatar: '' }); refresh(); });
    $('ap-emoji').append(initialsBtn);
    for (const a of AVATARS) {
      const b = document.createElement('button');
      b.className = `ap-pick${u.avatar === a ? ' on' : ''}`;
      b.textContent = a;
      b.addEventListener('click', () => { updateUser(u.id, { avatar: a }); refresh(); });
      $('ap-emoji').append(b);
    }
    $('ap-colors').innerHTML = '';
    for (const c of AVATAR_COLORS) {
      const b = document.createElement('button');
      b.className = `ap-color${look.color === c ? ' on' : ''}`;
      b.style.background = c;
      b.setAttribute('aria-label', 'Colour');
      b.addEventListener('click', () => { updateUser(u.id, { color: c }); refresh(); });
      $('ap-colors').append(b);
    }
  }

  function renderList() {
    const cur = currentUser();
    const counts = {};
    for (const r of rides) counts[rideUser(r)] = (counts[rideUser(r)] ?? 0) + 1;
    const list = $('rider-list');
    list.innerHTML = '';
    listUsers().forEach((u, i) => {
      const li = document.createElement('li');
      li.className = u.id === cur ? 'current' : '';
      const av = document.createElement('span'); av.className = 'avatar md';
      paintAvatar(av, u, i);
      const text = document.createElement('span'); text.className = 'rl-text';
      const name = document.createElement('span'); name.className = 'rn'; name.textContent = u.name;
      const info = document.createElement('span'); info.className = 'muted small-text';
      info.textContent = `${counts[u.id] ?? 0} ride${counts[u.id] === 1 ? '' : 's'}${u.id === cur ? ' · riding now' : ''}`;
      text.append(name, info);
      li.append(av, text);
      if (u.id !== cur) {
        if (u.id !== MAIN) {
          const rm = document.createElement('button'); rm.className = 'link danger-link';
          rm.textContent = confirmRemove === u.id ? `Tap again to delete ${u.name} and their ${counts[u.id] ?? 0} rides` : 'Remove';
          rm.addEventListener('click', async () => {
            if (confirmRemove !== u.id) { confirmRemove = u.id; renderList(); return; }
            confirmRemove = null;
            for (const r of await listRidesFull({ allRiders: true })) if (rideUser(r) === u.id) await deleteRide(r.id);
            removeUser(u.id);
            msg(`Removed ${u.name}.`);
            await load();
          });
          li.append(rm);
        }
        const sw = document.createElement('button'); sw.textContent = 'Switch';
        sw.addEventListener('click', () => switchTo(u.id));
        li.append(sw);
      }
      list.append(li);
    });
  }

  // Bike and kit: colour rows plus a turning 3D preview (three.js loads only once the panel is on screen).
  let preview = null;
  const kitColor = () => userLook(me(), indexOf(me().id)).color;
  function renderKit() {
    const kit = loadKit();
    const rows = $('kit-rows');
    rows.innerHTML = '';
    for (const [part, { label, colors }] of Object.entries(KIT_OPTIONS)) {
      const row = document.createElement('div');
      row.className = 'kit-row';
      row.innerHTML = `<span class="kit-k">${label}</span>`;
      for (const c of colors) {
        const b = document.createElement('button');
        b.className = `ap-color${kit[part] === c ? ' on' : ''}`;
        b.style.background = c;
        b.setAttribute('aria-label', `${label} colour`);
        b.addEventListener('click', () => { saveKit({ ...loadKit(), [part]: c }); renderKit(); });
        row.append(b);
      }
      rows.append(row);
    }
    preview?.rebuild(kitColor(), kit);
  }
  new IntersectionObserver((entries, obs) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    obs.disconnect();
    preview = kitPreview($('kit-preview'));
    preview.rebuild(kitColor(), loadKit());
    preview.ready.catch(() => { $('kit-preview').hidden = true; });
  }).observe($('kit-preview'));

  function refresh() { renderChip(); renderHero(); renderPicker(); renderProfileExtras(); renderKit(); renderList(); }
  async function load() {
    try { rides = (await listRidesFull({ allRiders: true })).map(({ samples, ...r }) => r); } catch { rides = []; }
    refresh();
  }

  $('rh-avatar').addEventListener('click', () => { $('avatar-picker').hidden = !$('avatar-picker').hidden; });
  $('rh-rename').addEventListener('click', () => {
    const u = me();
    const name = $('rh-name');
    const input = document.createElement('input'); input.value = u.name; input.maxLength = 30; input.className = 'rn-edit';
    name.replaceWith(input); input.focus(); input.select();
    let finished = false;
    const done = (save) => { if (finished) return; finished = true; if (save) renameUser(u.id, input.value); input.replaceWith(name); refresh(); };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
    input.addEventListener('blur', () => done(true));
  });
  $('rider-add').addEventListener('click', () => {
    const name = $('rider-name').value.trim();
    if (!name) { $('rider-name').focus(); msg('Type a name first.'); return; }
    addUser(name);
    $('rider-name').value = '';
    msg(`Added ${name}. Tap Switch to ride as ${name}; they start with default settings, so set their FTP, heart rate and weight.`);
    renderList();
  });
  $('rider-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('rider-add').click(); });
  $('rider-btn').addEventListener('click', () => onShowRider());
  $('wp-profile')?.addEventListener('click', () => onShowRider());
  // Profile fields are wired in app.js / player.js; refresh the extras when they change.
  for (const id of ['ftp', 'lthr', 'maxhr', 'weight', 'units']) $(id).addEventListener('change', () => setTimeout(refresh, 0));
  window.addEventListener('intentio:profile', () => setTimeout(refresh, 0));
  load();
  return { reload: load };
}
