import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activityEventId,
  deriveActivityEvents,
  isIsoDay,
  isoDayMs,
  socialActivityConsent,
} from '../social/activity.js';

const shared = (over = {}) => ({
  unit: 'kg',
  modules: { social: true },
  socialActivity: { share: true, version: 1, since: '2026-12-01' },
  workouts: [],
  customEx: [],
  ...over,
});

const workout = ({ id = 'w1', d = '2026-12-02', name = 'Leg day', start = 1764664800000, minutes = 45, vol = 600, entries = [], ...rest }) => ({
  id, d, name, start, end: start + minutes * 60000, vol, entries, ...rest,
});

const entry = (id = 'ex-a', sets = [{ w: 100, r: 5, done: true }], rest = {}) => ({ id, sets, ...rest });

test('sharing consent needs Social on, version 1 and a real starting day', () => {
  assert.deepEqual(socialActivityConsent(shared()), { since: '2026-12-01', version: 1 });
  assert.equal(socialActivityConsent(shared({ modules: {} })), null);
  assert.equal(socialActivityConsent(shared({ modules: { social: false } })), null);
  assert.equal(socialActivityConsent(shared({ socialActivity: { share: false, version: 1, since: '2026-12-01' } })), null);
  assert.equal(socialActivityConsent(shared({ socialActivity: { share: true, version: 2, since: '2026-12-01' } })), null);
  assert.equal(socialActivityConsent(shared({ socialActivity: { share: true, version: 1, since: '2026-02-30' } })), null);
  assert.equal(socialActivityConsent(shared({
    edited: { 'modules.social': 200 },
    socialActivity: { share: true, version: 1, since: '2026-12-01', at: 100 },
  })), null, 'Social switched on after this consent, so it is stale');
  assert.equal(socialActivityConsent(shared({
    edited: { 'modules.social': 200 },
    socialActivity: { share: true, version: 1, since: '2026-12-01', at: 200 },
  })).since, '2026-12-01', 'a consent written with the Social enable is valid');
  assert.equal(socialActivityConsent(null), null);
  assert.equal(isIsoDay('2028-02-29'), true);
  assert.equal(isIsoDay('2026-02-29'), false);
  assert.equal(isIsoDay('2026-12-1'), false);
  assert.equal(isoDayMs('2026-12-01'), Date.UTC(2026, 11, 1));
});

test('events start on the sharing day and never contain exercises, sets, notes or the raw workout id', () => {
  const state = shared({
    workouts: [
      workout({ id: 'before', d: '2026-11-30', name: 'Before sharing' }),
      workout({ id: 'bad-day', d: '2026-02-30', name: 'Never' }),
      workout({
        id: 'shared-1', d: '2026-12-01', name: '  Legs\n day  ', start: 1_764_542_400_000, minutes: 45, vol: 600,
        note: 'private note',
        entries: [entry('ex-a', [{ w: 100, r: 5, done: true }], { note: 'private exercise note' })],
      }),
      workout({ id: 'shared-2', d: '2026-12-02', name: 'Upper', start: 1_764_580_800_000, minutes: 30, vol: 250, entries: [] }),
    ],
  });
  const events = deriveActivityEvents('u1', state);
  assert.deepEqual(events.map(event => event.date), ['2026-12-01', '2026-12-02']);
  assert.equal(events[0].name, 'Legs day');
  assert.equal(events[0].duration, 45 * 60);
  assert.equal(events[0].volume, 600);
  assert.equal(events[0].improvement, 0);
  assert.equal(events[0].improvements, 0);
  assert.equal(events[0].order, 0);
  assert.match(events[0].id, /^a_[A-Za-z0-9_-]{22}$/);
  const published = JSON.stringify(events);
  for (const secret of ['private note', 'private exercise note', 'ex-a', 'shared-1', 'w:', 'before']) {
    assert.equal(published.includes(secret), false, secret);
  }
  assert.equal(deriveActivityEvents('u1', shared()).length, 0, 'sharing without workouts creates no event');
  assert.equal(deriveActivityEvents('u1', state).find(event => event.id === events[0].id).name, 'Legs day');
  assert.equal(activityEventId('u1', 'id:shared-1') === activityEventId('u2', 'id:shared-1'), false);
});

test('a missing workout id gets a stable event id, duplicate workout ids count once, and long names are bounded', () => {
  const noId = workout({ id: '', d: '2026-12-03', name: 'x'.repeat(120) });
  const events = deriveActivityEvents('u1', shared({ workouts: [noId, noId] }));
  assert.equal(events.length, 1);
  assert.equal(Array.from(events[0].name).length, 80);
  assert.deepEqual(deriveActivityEvents('u1', shared({ workouts: [noId] })), events);
  const duplicate = deriveActivityEvents('u1', shared({ workouts: [
    workout({ id: 'same', d: '2026-12-03', vol: 10 }),
    workout({ id: 'same', d: '2026-12-04', vol: 20 }),
  ] }));
  assert.equal(duplicate.length, 1);
});

test('improvement uses the earlier shared best, scores whole percent gains and caps exercise and workout points', () => {
  const state = shared({ workouts: [
    workout({ id: 'w5', d: '2026-12-05', entries: [entry('ex-a', [{ w: 200, r: 5, done: true }])] }),
    workout({ id: 'w1', d: '2026-12-01', entries: [entry('ex-a', [{ w: 100, r: 5, done: true }])] }),
    workout({ id: 'w2', d: '2026-12-02', entries: [entry('ex-a', [{ w: 110, r: 5, done: true }])] }),
    workout({ id: 'w3', d: '2026-12-03', entries: [entry('ex-a', [{ w: 110, r: 5, done: true }])] }),
  ] });
  const events = deriveActivityEvents('u1', state);
  assert.deepEqual(events.map(event => [event.date, event.improvement, event.improvements]), [
    ['2026-12-01', 0, 0],
    ['2026-12-02', 10, 1],
    ['2026-12-03', 0, 0],
    ['2026-12-05', 20, 1],
  ]);

  const many = id => Array.from({ length: 7 }, (_, i) => entry('ex-' + i, [{ w: 100, r: 5, done: true }]));
  const all = shared({ workouts: [
    workout({ id: 'base', d: '2026-12-01', entries: many() }),
    workout({ id: 'up', d: '2026-12-02', entries: many().map((e, i) => entry('ex-' + i, [{ w: 200, r: 5, done: true }])) }),
  ] });
  const capped = deriveActivityEvents('u1', all);
  assert.equal(capped[1].improvement, 30, 'seven 20 point exercises are capped at 30 for the workout');
  assert.equal(capped[1].improvements, 7);
});

test('warm-ups, timed sets and assisted exercises give no improvement points', () => {
  const warm = shared({ workouts: [
    workout({ id: 'warm', d: '2026-12-01', entries: [entry('ex-a', [{ w: 100, r: 5, done: true, phase: 'warmup' }])] }),
    workout({ id: 'work1', d: '2026-12-02', entries: [entry('ex-a', [{ w: 100, r: 5, done: true }])] }),
    workout({ id: 'timed', d: '2026-12-03', entries: [entry('ex-a', [{ w: 200, r: 5, done: true, mode: 'time' }])] }),
  ] });
  assert.deepEqual(deriveActivityEvents('u1', warm).map(event => event.improvement), [0, 0, 0]);

  const assisted = shared({ workouts: [
    workout({ id: 'a1', d: '2026-12-01', entries: [entry('0017', [{ w: 100, r: 5, done: true }])] }),
    workout({ id: 'a2', d: '2026-12-02', entries: [entry('0017', [{ w: 200, r: 5, done: true }])] }),
    workout({ id: 'custom1', d: '2026-12-03', entries: [entry('custom-assist', [{ w: 100, r: 5, done: true }])] }),
    workout({ id: 'custom2', d: '2026-12-04', entries: [entry('custom-assist', [{ w: 200, r: 5, done: true }])] }),
  ], customEx: [{ id: 'custom-assist', assisted: true }] });
  assert.deepEqual(deriveActivityEvents('u1', assisted).map(event => event.improvement), [0, 0, 0, 0]);
});

test('rest-pause and cluster sets estimate from their activation or biggest mini-set, not the inflated total', () => {
  const restPause = {
    w: 150, r: 15, done: true, type: 'restpause',
    clusters: [{ r: 8 }, { r: 4 }, { r: 3 }],
  };
  const state = shared({ workouts: [
    workout({ id: 'base', d: '2026-12-01', entries: [entry('ex-a', [{ w: 100, r: 8, done: true }])] }),
    workout({ id: 'rest', d: '2026-12-02', entries: [entry('ex-a', [restPause])] }),
  ] });
  const events = deriveActivityEvents('u1', state);
  assert.equal(events[0].improvement, 0);
  assert.equal(events[1].improvement, 20, 'the activation set is 8 reps and the estimate is 170 kg, not an invalid 15 rep total');

  const timedTarget = shared({ workouts: [
    workout({ id: 'first', d: '2026-12-01', entries: [entry('ex-a', [{ w: 100, r: 8, done: true }])] }),
    workout({ id: 'timed', d: '2026-12-02', entries: [entry('ex-a', [{ w: 150, r: 8, done: true }], { target: { mode: 'time' } })] }),
  ] });
  assert.deepEqual(deriveActivityEvents('u1', timedTarget).map(event => event.improvement), [0, 0]);
});

test('side sets count as completed reps and every full completion is retired only once', () => {
  const side = { w: 20, r: 5, done: true, sides: { L: { w: 20, r: 5, done: true }, R: { w: 20, r: 5, done: true } } };
  const state = shared({ workouts: [
    workout({ id: 's1', d: '2026-12-01', entries: [entry('ex-side', [side])] }),
    workout({ id: 's2', d: '2026-12-02', entries: [entry('ex-side', [{ ...side, sides: { L: { w: 22, r: 5, done: true }, R: { w: 22, r: 5, done: true } } }])] }),
  ] });
  const first = deriveActivityEvents('u1', state);
  assert.equal(first[0].improvement, 0);
  assert.equal(first[1].improvement, 10);
  assert.deepEqual(deriveActivityEvents('u1', state), first, 'recomputing the same profile changes nothing');
});
