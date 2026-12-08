// Small UI helpers for a smoother feel: gliding numbers and flashes.
import { energyOf } from './workouts.js?v=1796768237';

const state = new WeakMap(); // el -> { from, to, start, raf, decimals }
const ease = (t) => 1 - (1 - t) ** 3;

/**
 * Show `value` in `el`, gliding from the previous value over ~350 ms.
 * Non-numbers (like "--") are set straight away.
 */
export function animateNumber(el, value, { decimals = 0, duration = 350 } = {}) {
  if (!el) return;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    const s = state.get(el); if (s) cancelAnimationFrame(s.raf);
    state.delete(el);
    el.textContent = value ?? '--';
    return;
  }
  const fmt = (v) => v.toFixed(decimals);
  const s = state.get(el);
  const shown = s ? s.current : Number.parseFloat(el.textContent);
  if (!Number.isFinite(shown) || document.hidden || Math.abs(value - shown) < 10 ** -decimals) {
    if (s) cancelAnimationFrame(s.raf);
    state.set(el, { current: value });
    el.textContent = fmt(value);
    return;
  }
  if (s?.raf) cancelAnimationFrame(s.raf);
  const st = { from: shown, to: value, start: performance.now(), current: shown };
  state.set(el, st);
  const step = () => {
    const t = Math.min(1, (performance.now() - st.start) / duration);
    st.current = st.from + (st.to - st.from) * ease(t);
    const text = fmt(st.current);
    if (el.textContent !== text) el.textContent = text;
    st.raf = t < 1 ? requestAnimationFrame(step) : 0;
  };
  st.raf = requestAnimationFrame(step);
}

/** Briefly add a class (for flashes), restarting the animation if it's running. */
// Live calories during any ride (workout, free ride, course, race): the kcal
// tile beside the numbers, plus the full-screen World rows.
export function showEnergy(samples) {
  const { kj, kcal } = energyOf(samples);
  const el = document.getElementById('kcal');
  if (el && el.textContent !== String(kcal)) animateNumber(el, kcal, { duration: 600 });
  const k = document.getElementById('kj');
  if (k) k.textContent = `· ${kj} kJ`;
  for (const id of ['pw-m-kcal', 'cp-m-kcal']) { const m = document.getElementById(id); if (m) m.textContent = String(kcal); }
}

export function flash(el, cls = 'flash', ms = 900) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // restart CSS animation
  el.classList.add(cls);
  clearTimeout(el._flashT);
  el._flashT = setTimeout(() => el.classList.remove(cls), ms);
}

// "End this ride?" sheet, so a stray tap on End doesn't finish a workout.
// Resolves true to end, false to keep riding. text: what happens on End.
export function confirmEnd(text = '', { title = 'End this ride?', yes = 'End ride', no = 'Keep riding' } = {}) {
  const sheet = document.getElementById('confirm-sheet');
  if (!sheet) return Promise.resolve(true);
  document.getElementById('confirm-text').textContent = text;
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-yes').textContent = yes;
  document.getElementById('confirm-no').textContent = no;
  sheet.hidden = false;
  document.getElementById('confirm-no').focus();
  return new Promise((resolve) => {
    const done = (v) => {
      sheet.hidden = true;
      sheet.removeEventListener('click', onBackdrop);
      document.getElementById('confirm-yes').onclick = null;
      document.getElementById('confirm-no').onclick = null;
      resolve(v);
    };
    const onBackdrop = (e) => { if (e.target === sheet) done(false); };
    sheet.addEventListener('click', onBackdrop);
    document.getElementById('confirm-yes').onclick = () => done(true);
    document.getElementById('confirm-no').onclick = () => done(false);
  });
}
