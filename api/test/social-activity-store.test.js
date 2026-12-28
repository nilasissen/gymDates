import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createActivityStore } from '../social/activity-store.js';
import { SocialError } from '../social/store.js';
import { assertMode } from './helpers.mjs';

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gym-activity-'));
const fileIn = root => path.join(root, 'social-activity.json');

const workout = (id, d, vol = 100) => ({
  id, d, name: 'Workout ' + id, start: 1000, end: 1000 + 30 * 60000, vol,
  entries: [{ id: 'ex-a', sets: [{ w: 100, r: 5, done: true }] }],
});

const shared = (wid, over = {}) => ({
  unit: 'kg',
  modules: { social: true },
  socialActivity: { share: true, version: 1, since: '2026-12-01' },
  _wid: wid,
  workouts: [workout('a', '2026-12-01'), workout('b', '2026-12-02')],
  ...over,
});

test('a profile that does not share creates no activity document', () => {
  const root = dir();
  const file = fileIn(root);
  let clock = 10;
  const store = createActivityStore({ file, now: () => ++clock });
  assert.deepEqual(store.sync('u1', { modules: { social: true }, workouts: [] }), { sharing: false, since: null, events: [] });
  assert.deepEqual(store.sync('u1', { modules: {}, socialActivity: { share: true, version: 1, since: '2026-12-01' } }), { sharing: false, since: null, events: [] });
  assert.equal(fs.existsSync(file), false);
  assert.equal(store.revokeIfOff('u1', null), false);
  assert.equal(fs.existsSync(file), false);
});

test('sharing derives a versioned, private, repeatable document with 0600 permissions', t => {
  const root = dir();
  const file = fileIn(root);
  const store = createActivityStore({ file, now: () => 42 });
  const state = shared('w1');
  const first = store.sync('u1', state);
  assert.equal(first.sharing, true);
  assert.equal(first.since, '2026-12-01');
  assert.deepEqual(first.events.map(event => event.date), ['2026-12-01', '2026-12-02']);
  assertMode(t, file, 0o600);
  const raw = fs.readFileSync(file, 'utf8');
  const saved = JSON.parse(raw);
  assert.equal(saved.schemaVersion, 1);
  assert.equal(saved.users.u1.version, 1);
  assert.equal(saved.users.u1.stamp, 'w:w1');
  assert.equal(saved.users.u1.events.length, 2);
  assert.equal(raw.includes('"entries"'), false);
  assert.equal(raw.includes('"workoutId"'), false);
  assert.equal(raw.includes('ex-a'), false);

  // A stale same-revision read cannot accumulate copies, and mutating a returned list cannot
  // mutate the stored cache.
  first.events.push({ id: 'invented' });
  const again = store.sync('u1', state);
  assert.equal(again.events.length, 2);
  assert.equal(fs.readFileSync(file, 'utf8'), raw);
  assert.deepEqual(again.events.map(event => event.id), store.sync('u1', state).events.map(event => event.id));

  // A new profile revision replaces the projection rather than appending to it.
  const edited = shared('w2', { workouts: [workout('b', '2026-12-02')] });
  const changed = store.sync('u1', edited);
  assert.deepEqual(changed.events.map(event => event.date), ['2026-12-02']);
  const after = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(after.users.u1.stamp, 'w:w2');
  assert.equal(after.users.u1.events.length, 1);
});

test('turning sharing or Social off, changing the start day and deleting the account withdraw data', () => {
  const root = dir();
  const file = fileIn(root);
  const store = createActivityStore({ file });
  store.sync('u1', shared('w1'));
  store.sync('u2', shared('w1'));
  assert.equal(fs.readFileSync(file, 'utf8').includes('"u2"'), true);

  const off = { ...shared('w2'), socialActivity: { share: false, version: 1, at: 1 } };
  assert.equal(store.revokeIfOff('u1', off), true, 'an ordinary write with sharing off withdraws at once');
  assert.equal(fs.readFileSync(file, 'utf8').includes('"u1"'), false);
  assert.equal(store.revokeIfOff('u1', off), false, 'a repeated off is a no-op');

  const socialOff = { ...shared('w3'), modules: { social: false } };
  assert.equal(store.revokeIfOff('u2', socialOff), true);
  assert.equal(fs.readFileSync(file, 'utf8').includes('"u2"'), false);

  store.sync('u3', shared('w1'));
  const later = shared('w2', {
    socialActivity: { share: true, version: 1, since: '2026-12-02' },
  });
  assert.deepEqual(store.sync('u3', later).events.map(event => event.date), ['2026-12-02'], 'the new sharing day hides older workouts');
  assert.equal(store.removeUser('u3'), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).users, {});
});

test('a corrupt or unsupported document is refused and never overwritten', () => {
  const root = dir(), file = fileIn(root);
  fs.writeFileSync(file, '{not json', { mode: 0o600 });
  const store = createActivityStore({ file });
  assert.throws(() => store.sync('u1', shared('w1')), e => e instanceof SocialError && e.status === 503 && e.code === 'social-activity-unreadable');
  assert.equal(fs.readFileSync(file, 'utf8'), '{not json');

  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 2, users: {} }), { mode: 0o600 });
  const newer = createActivityStore({ file });
  assert.throws(() => newer.removeUser('u1'), e => e.code === 'social-activity-unreadable');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).schemaVersion, 2);
});
