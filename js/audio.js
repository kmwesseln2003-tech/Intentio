// Audio cues: short beeps and spoken announcements (Web Audio + speech).
// iPad needs a tap before sound can play, so call unlock() from a button handler.
import { loadProfile } from './profile.js?v=1796819012';

let ctx = null;
const enabled = () => loadProfile().audio !== false;

export function unlock() {
  try {
    ctx = ctx ?? new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
    // Speak an empty phrase so iOS allows speech later without a tap.
    if (window.speechSynthesis && !unlock.spoke) {
      const u = new SpeechSynthesisUtterance(' ');
      u.volume = 0;
      speechSynthesis.speak(u);
      unlock.spoke = true;
    }
  } catch { /* no audio */ }
}

export function beep(freq = 880, ms = 120, volume = 0.15) {
  if (!ctx || !enabled()) return;
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.value = freq; g.gain.value = volume;
  o.connect(g).connect(ctx.destination);
  o.start(); o.stop(ctx.currentTime + ms / 1000);
}

export function say(text) {
  if (!enabled() || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.05;
  speechSynthesis.speak(u);
}

// Speech-friendly durations: "3 minutes", "90 seconds", "1 hour 5 minutes".
export function spokenDuration(sec) {
  sec = Math.round(sec);
  if (sec < 120 && sec % 60) return `${sec} seconds`;
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  const parts = [];
  if (h) parts.push(`${h} hour${h > 1 ? 's' : ''}`);
  if (m) parts.push(`${m} minute${m > 1 ? 's' : ''}`);
  return parts.join(' ') || `${sec} seconds`;
}
