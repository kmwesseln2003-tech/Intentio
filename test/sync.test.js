import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, mergeUsers, mergeTombs, planShard, encode, decode, syncable, rideShard } from '../js/sync.js';

test('settings: newest change wins, removals travel, first sync takes the cloud', () => {
  const local = { 'intentio.ftp': { v: '250', t: 5 }, 'intentio.smooth': { v: '3', t: 1 }, 'intentio.kit': { v: null, t: 9 } };
  const remote = { 'intentio.ftp': { v: '240', t: 3 }, 'intentio.smooth': { v: '0', t: 4 }, 'intentio.kit': { v: '{}', t: 2 }, 'intentio.hudLayout': { v: 'x', t: 1 } };
  const m = mergeSettings(local, remote);
  assert.equal(m['intentio.ftp'].v, '250');
  assert.equal(m['intentio.smooth'].v, '0');
  assert.equal(m['intentio.kit'].v, null);
  assert.equal(m['intentio.hudLayout'].v, 'x');
  assert.equal(mergeSettings(local, remote, { remoteFirst: true })['intentio.ftp'].v, '240');
});

test('device-only keys and the token never sync', () => {
  for (const k of ['intentio.sync.token', 'intentio.sync.deleted', 'intentio.activeUser', 'intentio.gfx', 'intentio.repoCourses', 'other']) assert.equal(syncable(k), false, k);
  for (const k of ['intentio.ftp', 'intentio.users', 'intentio.u.u1.profile']) assert.equal(syncable(k), true, k);
});

test('riders: both devices keep riders added on each, removed riders stay gone', () => {
  const a = [{ id: 'main', name: 'Zappa' }, { id: 'u1', name: 'Sam' }];
  const b = [{ id: 'main', name: 'Rider 1' }, { id: 'u2', name: 'Alex' }, { id: 'u3', name: 'Gone' }];
  const m = mergeUsers(a, b, { localT: 10, remoteT: 5, removed: { u3: 7 } });
  assert.deepEqual(m.map((u) => u.id), ['main', 'u1', 'u2']);
  assert.equal(m[0].name, 'Zappa');
});

test('deleted ids merge as a union', () => {
  assert.deepEqual(mergeTombs({ rides: { a: 1 } }, { rides: { a: 3, b: 2 }, users: { u: 1 } }), { rides: { a: 3, b: 2 }, users: { u: 1 } });
});

test('shard plan: union of rides, deletions win, edits go the right way', () => {
  const local = { r1: 's1', r2: 's2', r4: 'new', r5: 'mine' };
  const remote = { r1: 's1', r3: 's3', r4: 'old', r5: 'theirs', r6: 'x' };
  const base = { r1: 's1', r4: 'old', r5: 'base' };
  const p = planShard(local, remote, base, { r6: 1 });
  assert.deepEqual(p.fetch, ['r3']);
  assert.deepEqual(p.upload.sort(), ['r2', 'r4']);
  assert.deepEqual(p.conflict, ['r5']);
  assert.deepEqual(p.drop, ['r6']);
  // Changed only in the cloud: take theirs.
  assert.deepEqual(planShard({ a: 'old' }, { a: 'new' }, { a: 'old' }).fetch, ['a']);
});

test('rides round-trip through the gzip encoding', async () => {
  const ride = { id: 'ride-1', startedAt: Date.UTC(2026, 11, 7), samples: Array.from({ length: 3600 }, (_, i) => ({ t: i, power: 200 + (i % 7), heartRate: 140 })) };
  const text = await encode(ride);
  assert.ok(text.startsWith('gz1:'));
  assert.ok(text.length < JSON.stringify(ride).length / 4, 'compressed');
  assert.deepEqual(await decode(text), ride);
  assert.deepEqual(await decode(`json:${JSON.stringify({ a: 1 })}`), { a: 1 });
  assert.equal(rideShard(ride), '2026-12');
});

test('pasted tokens are cleaned and checked', async () => {
  const { cleanToken } = await import('../js/sync.js');
  const good = 'ghp_' + 'a'.repeat(36);
  assert.deepEqual(cleanToken(` ${good}​\n`), { tok: good, problem: null });
  assert.match(cleanToken(good.slice(0, 30)).problem, /40/);
  assert.match(cleanToken('hello').problem, /ghp_/);
  assert.match(cleanToken('').problem, /Paste/);
});

test('big uploads go in pieces', async () => {
  const { batches } = await import('../js/sync.js');
  const files = { a: { content: 'x'.repeat(2e6) }, b: { content: 'x'.repeat(2e6) }, c: null };
  assert.deepEqual(batches(files).map((b) => Object.keys(b)), [['a'], ['b', 'c']]);
  assert.deepEqual(batches({}), [{}]);
});
