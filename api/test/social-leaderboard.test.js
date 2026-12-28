import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaderboardPeriodRange, buildLeaderboard, LEADERBOARD_POINTS } from '../social/leaderboard.js';

const event = (id, date, over = {}) => ({
  id, date, order: 0, name: 'Workout', duration: 1800, volume: 100,
  improvement: 0, improvements: 0, ...over,
});

const participant = (id, name, events, unit = 'kg') => ({ id, name, unit, events });
const period = { kind: 'week', start: '2026-12-21', end: '2026-12-27' };
const build = over => buildLeaderboard({
  circle: { id: 'c1', name: 'Morning crew' },
  period,
  participants: [],
  viewerId: 'a',
  viewerSharing: true,
  viewerSince: '2026-12-01',
  ...over,
});

test('periods are calendar weeks starting Monday and calendar months', () => {
  assert.deepEqual(leaderboardPeriodRange('week', '2026-12-27'), { kind: 'week', start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(leaderboardPeriodRange('week', '2026-12-21'), { kind: 'week', start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(leaderboardPeriodRange('month', '2028-02-29'), { kind: 'month', start: '2028-02-01', end: '2028-02-29' });
  assert.deepEqual(leaderboardPeriodRange('month', '2026-12-15'), { kind: 'month', start: '2026-12-01', end: '2026-12-31' });
  assert.equal(leaderboardPeriodRange('year', '2026-12-27'), null);
  assert.equal(leaderboardPeriodRange('week', '2026-02-30'), null);
});

test('activity totals, streaks, event points and category ranks agree', () => {
  const result = build({
    participants: [
      participant('a', 'Ada', [
        event('a3', '2026-12-24', { improvement: 0, volume: 50 }),
        event('a1', '2026-12-21', { improvement: 5, improvements: 1, volume: 100 }),
        event('a2', '2026-12-22', { improvement: 3, improvements: 1, volume: 200 }),
        event('outside', '2026-12-20', { improvement: 99 }),
      ]),
      participant('b', 'Ben', [
        event('b1', '2026-12-21', { improvement: 0, volume: 75 }),
      ]),
      participant('c', 'Cy', [], 'lb'),
    ],
  });

  assert.deepEqual(result.period, period);
  assert.equal(result.circle.name, 'Morning crew');
  assert.deepEqual(result.viewer, { sharing: true, since: '2026-12-01' });
  assert.deepEqual(result.entries.map(entry => [entry.id, entry.overall, entry.consistency, entry.improvement]), [
    ['a', 42, 34, 8],
    ['b', 12, 12, 0],
    ['c', 0, 0, 0],
  ]);
  const a = result.entries[0];
  assert.deepEqual({
    activeDays: a.activeDays, longestStreak: a.longestStreak, workouts: a.workouts,
    improvements: a.improvements, volume: a.volume, unit: a.unit, isYou: a.isYou,
  }, {
    activeDays: 3, longestStreak: 2, workouts: 3,
    improvements: 2, volume: 350, unit: 'kg', isYou: true,
  });
  assert.equal(result.entries[2].unit, 'lb');
  assert.equal(result.entries[1].isYou, false);

  assert.deepEqual(result.rankings.overall, [
    { userId: 'a', rank: 1, points: 42 },
    { userId: 'b', rank: 2, points: 12 },
    { userId: 'c', rank: 3, points: 0 },
  ]);
  assert.deepEqual(result.rankings.consistency, [
    { userId: 'a', rank: 1, points: 34 },
    { userId: 'b', rank: 2, points: 12 },
    { userId: 'c', rank: 3, points: 0 },
  ]);
  assert.deepEqual(result.rankings.improvement, [
    { userId: 'a', rank: 1, points: 8 },
    { userId: 'b', rank: 2, points: 0 },
    { userId: 'c', rank: 2, points: 0 },
  ]);

  assert.deepEqual(result.events.map(item => [item.id, item.userId, item.points]), [
    ['a3', 'a', 10],
    ['a2', 'a', 15],
    ['b1', 'b', 12],
    ['a1', 'a', 17],
  ]);
  assert.equal(result.events.reduce((sum, item) => sum + item.points, 0), result.entries.reduce((sum, entry) => sum + entry.overall, 0));
  assert.deepEqual(Object.keys(result.events[0]).sort(), [
    'consistency', 'date', 'duration', 'id', 'improvement', 'name', 'points', 'unit', 'userId', 'volume',
  ]);
  assert.equal(result.events.some(item => item.date === '2026-12-20'), false, 'events outside the period are absent');
  assert.equal(result.eventsTruncated, false);
  assert.equal(result.eventLimit, LEADERBOARD_POINTS.eventLimit);
});

test('the same day gets its base points once, on its first shared workout', () => {
  const result = build({
    participants: [participant('a', 'Ada', [
      event('later', '2026-12-21', { order: 200 }),
      event('earlier', '2026-12-21', { order: 100 }),
    ])],
  });
  assert.equal(result.entries[0].consistency, 12);
  assert.deepEqual(result.events.map(item => [item.id, item.consistency]), [['later', 0], ['earlier', 12]]);
});

test('equal one-day streaks keep the bonus on the earliest day', () => {
  const result = build({
    participants: [participant('a', 'Ada', [
      event('later', '2026-12-25'),
      event('middle', '2026-12-23'),
      event('earlier', '2026-12-21'),
    ])],
  });
  assert.equal(result.entries[0].activeDays, 3);
  assert.equal(result.entries[0].longestStreak, 1);
  assert.equal(result.entries[0].consistency, 32);
  assert.deepEqual(result.events.map(item => [item.id, item.consistency]), [
    ['later', 10], ['middle', 10], ['earlier', 12],
  ]);
});

test('the streak bonus follows the longest streak, is capped at seven days and is split across events', () => {
  const days = Array.from({ length: 10 }, (_, i) => `2026-12-${String(21 + i).padStart(2, '0')}`);
  // The second week of December is used so all ten days fit one month.
  const monthPeriod = { kind: 'month', start: '2026-12-01', end: '2026-12-31' };
  const result = build({
    period: monthPeriod,
    participants: [participant('a', 'Ada', days.map((date, i) => event('e' + i, date, { order: i })))],
  });
  const entry = result.entries[0];
  assert.equal(entry.activeDays, 10);
  assert.equal(entry.longestStreak, 10);
  assert.equal(entry.consistency, 114, '10 days at 10 points, plus 7 streak days at 2');
  assert.equal(entry.overall, 114);
  assert.equal(result.events.reduce((sum, item) => sum + item.points, 0), 114);
});

test('ties share a rank and are listed by name', () => {
  const tied = name => participant(name.toLowerCase(), name, [event('e-' + name, '2026-12-21')]);
  const result = build({
    viewerId: 'ada',
    participants: [tied('Cy'), tied('Ada'), tied('Ben')],
  });
  assert.deepEqual(result.rankings.overall, [
    { userId: 'ada', rank: 1, points: 12 },
    { userId: 'ben', rank: 1, points: 12 },
    { userId: 'cy', rank: 1, points: 12 },
  ]);
  assert.deepEqual(result.entries.map(entry => entry.name), ['Ada', 'Ben', 'Cy']);
  assert.equal(result.rankings.overall.every(row => row.rank === 1), true);
});

test('the event list is capped without changing totals or ranks', () => {
  const events = Array.from({ length: 5 }, (_, i) => event('e' + i, `2026-12-${String(21 + i).padStart(2, '0')}`));
  const result = build({
    participants: [participant('a', 'Ada', events)],
    eventLimit: 2,
  });
  assert.equal(result.entries[0].activeDays, 5);
  assert.equal(result.entries[0].consistency, 60);
  assert.equal(result.entries[0].workouts, 5);
  assert.equal(result.events.length, 2);
  assert.deepEqual(result.events.map(item => item.date), ['2026-12-25', '2026-12-24']);
  assert.equal(result.eventsTruncated, true);
  assert.equal(result.eventLimit, 2);
});

test('a viewer who does not share is reported off while other sharers still appear', () => {
  const result = build({
    viewerId: 'viewer',
    viewerSharing: false,
    viewerSince: '2026-12-01',
    participants: [participant('a', 'Ada', [event('a1', '2026-12-21')])],
  });
  assert.deepEqual(result.viewer, { sharing: false, since: null });
  assert.deepEqual(result.entries.map(entry => entry.id), ['a']);
});
