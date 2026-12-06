// Small UI helpers for a smoother feel: gliding numbers and flashes.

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
export function flash(el, cls = 'flash', ms = 900) {
  if (!el) return;
  el.classList.remove(cls);
  void el.offsetWidth; // restart CSS animation
  el.classList.add(cls);
  clearTimeout(el._flashT);
  el._flashT = setTimeout(() => el.classList.remove(cls), ms);
}
