// Riders: several people can share the app on one device. No passwords.
// Each rider has their own settings, workouts and rides; courses are shared.
// The first rider ("main") keeps the original storage keys, so data from
// before riders existed stays theirs with no migration.

import { storageKeys } from './env.js?v=1796908651';

const USERS_KEY = 'intentio.users';
const ACTIVE_KEY = 'intentio.activeUser';
export const MAIN = 'main';

export function listUsers() {
  try {
    const u = JSON.parse(localStorage.getItem(USERS_KEY));
    if (Array.isArray(u) && u.length) return u;
  } catch { /* fall through */ }
  return [{ id: MAIN, name: 'Rider 1' }];
}
const saveUsers = (users) => localStorage.setItem(USERS_KEY, JSON.stringify(users));

export function currentUser() {
  const id = localStorage.getItem(ACTIVE_KEY) || MAIN;
  return listUsers().some((u) => u.id === id) ? id : MAIN;
}
export const currentUserName = () => listUsers().find((u) => u.id === currentUser())?.name ?? 'Rider 1';

export function switchUser(id) { localStorage.setItem(ACTIVE_KEY, id); }

export function addUser(name) {
  const users = listUsers();
  const id = `u${Date.now().toString(36)}`;
  users.push({ id, name: name.trim().slice(0, 30) || `Rider ${users.length + 1}` });
  saveUsers(users);
  return id;
}

export function renameUser(id, name) {
  const users = listUsers();
  const u = users.find((x) => x.id === id);
  if (u && name.trim()) { u.name = name.trim().slice(0, 30); saveUsers(users); }
}

/** Remove a rider's profile and settings (rides are deleted by the caller). */
export function removeUser(id) {
  if (id === MAIN) return;
  markDeleted('users', id);
  saveUsers(listUsers().filter((u) => u.id !== id));
  const prefix = `intentio.u.${id}.`;
  for (const k of storageKeys()) if (k.startsWith(prefix)) localStorage.removeItem(k);
  if (currentUser() === id) switchUser(MAIN);
}

/** The storage key for this rider's copy of a setting. */
export function userKey(key, user = currentUser()) {
  return user === MAIN ? key : key.replace(/^intentio\./, `intentio.u.${user}.`);
}

/** Per-rider localStorage. */
export const store = {
  get: (key) => localStorage.getItem(userKey(key)),
  set: (key, value) => localStorage.setItem(userKey(key), value),
};

/** Which rider a saved ride belongs to (rides from before riders existed are the first rider's). */
export const rideUser = (ride) => ride.user ?? MAIN;

/** Change a rider's look: { avatar, color }. */
export function updateUser(id, patch) {
  const users = listUsers();
  const u = users.find((x) => x.id === id);
  if (!u) return;
  if (typeof patch.avatar === 'string') u.avatar = patch.avatar.slice(0, 8);
  if (typeof patch.color === 'string' && /^#[0-9a-f]{6}$/i.test(patch.color)) u.color = patch.color;
  saveUsers(users);
}

export const AVATAR_COLORS = ['#3b82f6', '#f97316', '#22c55e', '#a855f7', '#ef4444', '#eab308', '#14b8a6', '#ec4899'];
export const AVATARS = ['🚴', '🚵', '⚡', '🔥', '🏔️', '🦅', '🐺', '🦊', '🐻', '🦈', '🚀', '⭐', '🏆', '💪', '🌊', '🌲'];

/** Initials unless the rider picked an emoji; colour from their pick or their place in the list. */
export function userLook(u, index = 0) {
  const initials = u.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0].toUpperCase()).join('') || '?';
  return { text: u.avatar || initials, emoji: !!u.avatar, color: u.color || AVATAR_COLORS[index % AVATAR_COLORS.length] };
}

// Deleted rides, courses and riders, remembered so sync deletes them on your other devices
// instead of bringing them back: { rides: { id: time }, courses: {...}, users: {...} }.
export const TOMB_KEY = 'intentio.sync.deleted';
export function readTombs() {
  try { return JSON.parse(localStorage.getItem(TOMB_KEY)) ?? {}; } catch { return {}; }
}
export function markDeleted(kind, id) {
  if (typeof localStorage === 'undefined') return;
  const t = readTombs();
  (t[kind] ??= {})[id] = Date.now();
  localStorage.setItem(TOMB_KEY, JSON.stringify(t));
}
