// Riders: several people can share the app on one device. No passwords.
// Each rider has their own settings, workouts and rides; courses are shared.
// The first rider ("main") keeps the original storage keys, so data from
// before riders existed stays theirs with no migration.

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
  saveUsers(listUsers().filter((u) => u.id !== id));
  const prefix = `intentio.u.${id}.`;
  for (const k of Object.keys(localStorage)) if (k.startsWith(prefix)) localStorage.removeItem(k);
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
