// Riders panel in Setup and the rider chip in the header.
import { listUsers, currentUser, currentUserName, switchUser, addUser, renameUser, removeUser, MAIN, rideUser } from './users.js?v=1796566394';
import { listRidesFull, deleteRide } from './rides.js?v=1796566394';

const $ = (id) => document.getElementById(id);

export function setupRiders({ isRiding, onShowSetup }) {
  const msg = (text, cls = 'muted small-text') => { $('rider-msg').className = cls; $('rider-msg').textContent = text; };
  let confirmRemove = null;

  function switchTo(id) {
    if (isRiding()) { msg('Finish or end the ride before switching riders.', 'error-text'); return; }
    switchUser(id);
    sessionStorage.setItem('intentio.tab', 'setup');
    location.reload(); // every screen reloads with the new rider's settings and rides
  }

  async function render() {
    $('rider-btn').textContent = currentUserName();
    const me = currentUser();
    const users = listUsers();
    let counts = {};
    try { for (const r of await listRidesFull({ allRiders: true })) counts[rideUser(r)] = (counts[rideUser(r)] ?? 0) + 1; } catch { counts = {}; }
    const list = $('rider-list');
    list.innerHTML = '';
    for (const u of users) {
      const li = document.createElement('li');
      li.className = u.id === me ? 'current' : '';
      const name = document.createElement('span'); name.className = 'rn'; name.textContent = u.name;
      const info = document.createElement('span'); info.className = 'muted small-text';
      info.textContent = `${counts[u.id] ?? 0} ride${counts[u.id] === 1 ? "" : "s"}${u.id === me ? ' · riding now' : ''}`;
      li.append(name, info);
      const rename = document.createElement('button'); rename.className = 'link'; rename.textContent = 'Rename';
      rename.addEventListener('click', () => {
        const input = document.createElement('input'); input.value = u.name; input.maxLength = 30; input.className = 'rn-edit';
        name.replaceWith(input); input.focus(); input.select();
        const done = () => { renameUser(u.id, input.value); render(); };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') done(); if (e.key === 'Escape') render(); });
        input.addEventListener('blur', done);
      });
      li.append(rename);
      if (u.id !== me) {
        if (u.id !== MAIN) {
          const rm = document.createElement('button'); rm.className = 'link';
          rm.textContent = confirmRemove === u.id ? `Tap again to delete ${u.name} and their ${counts[u.id] ?? 0} rides` : 'Remove';
          rm.addEventListener('click', async () => {
            if (confirmRemove !== u.id) { confirmRemove = u.id; render(); return; }
            confirmRemove = null;
            for (const r of await listRidesFull({ allRiders: true })) if (rideUser(r) === u.id) await deleteRide(r.id);
            removeUser(u.id);
            msg(`Removed ${u.name}.`);
            render();
          });
          li.append(rm);
        }
        const sw = document.createElement('button'); sw.textContent = 'Switch';
        sw.addEventListener('click', () => switchTo(u.id));
        li.append(sw);
      }
      list.append(li);
    }
  }

  $('rider-add').addEventListener('click', () => {
    const name = $('rider-name').value.trim();
    if (!name) { $('rider-name').focus(); msg('Type a name first.'); return; }
    const id = addUser(name);
    $('rider-name').value = '';
    msg(`Added ${name}. Tap Switch to ride as ${name}; they start with default settings, so set their FTP, heart rate and weight.`);
    render();
    return id;
  });
  $('rider-name').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('rider-add').click(); });
  $('rider-btn').addEventListener('click', () => { onShowSetup(); $('riders').scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  render();
}
