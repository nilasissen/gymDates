// Weekly and monthly circle rankings from already-derived shared activity.
//
// Everything here is a pure calculation. The route decides who is allowed to appear and which
// fields may leave the server; this file only turns safe events into totals and ranks them.
//
// Scoring, for one period:
//   consistency = 10 * active days + 2 * min(longest consecutive active days, 7)
//   improvement = the sum of each workout's improvement points
//   overall     = consistency + improvement
//
// The same points are attached to each event: 10 for the first shared workout of an active day,
// 2 more for the first workout of each day in the longest streak (up to 7 days), plus that
// workout's improvement points. The event list therefore adds up to the overall score.
import { ACTIVITY_NAME_MAX, isIsoDay, isoDayMs } from './activity.js';

export const LEADERBOARD_PERIODS = ['week', 'month'];
export const LEADERBOARD_POINTS = {
  activeDay: 10,
  streakDay: 2,
  streakDays: 7,
  eventLimit: 100,
};
const DAY_MS = 86400000;

const formatDay = ms => new Date(ms).toISOString().slice(0, 10);

/** The Monday-Sunday week or the calendar month containing a real YYYY-MM-DD day. */
export function leaderboardPeriodRange(period, anchor) {
  if (!LEADERBOARD_PERIODS.includes(period) || !isIsoDay(anchor)) return null;
  const start = isoDayMs(anchor);
  if (period === 'week') {
    const weekday = new Date(start).getUTCDay();       // Sunday = 0
    const monday = start - ((weekday + 6) % 7) * DAY_MS;
    return { kind: 'week', start: formatDay(monday), end: formatDay(monday + 6 * DAY_MS) };
  }
  const year = Number(anchor.slice(0, 4)), month = Number(anchor.slice(5, 7));
  const first = Date.UTC(year, month - 1, 1);
  const next = Date.UTC(year, month, 1);
  return { kind: 'month', start: formatDay(first), end: formatDay(next - DAY_MS) };
}

const safeName = value => {
  const clean = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(clean).slice(0, ACTIVITY_NAME_MAX).join('');
};

const compareName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' })
  || String(a.id).localeCompare(String(b.id));

function longestStreakDays(days) {
  if (!days.length) return { days: 0, bonus: [] };
  // The first day is already a one-day streak. Starting at zero made every tie of one-day
  // streaks pick the day after the first, shifting its bonus points away from the earliest run.
  let bestStart = 0, bestLength = 1, currentStart = 0, currentLength = 1;
  for (let i = 1; i < days.length; i += 1) {
    if (isoDayMs(days[i]) - isoDayMs(days[i - 1]) === DAY_MS) currentLength += 1;
    else { currentStart = i; currentLength = 1; }
    if (currentLength > bestLength) { bestStart = currentStart; bestLength = currentLength; }
  }
  return {
    days: bestLength,
    bonus: days.slice(bestStart, bestStart + Math.min(bestLength, LEADERBOARD_POINTS.streakDays)),
  };
}

function ranked(entries, category) {
  const sorted = [...entries].sort((a, b) => b[category] - a[category] || compareName(a, b));
  let rank = 0, previous = null;
  return sorted.map((entry, index) => {
    if (index === 0 || entry[category] !== previous) rank = index + 1;
    previous = entry[category];
    return { userId: entry.id, rank, points: entry[category] };
  });
}

/**
 * Build the leaderboard payload.
 *
 * `participants` contains only members this server decided may appear: they are enabled
 * accounts, belong to the circle, have Social on and gave the workout-sharing consent. Their
 * events have already been derived from their own profile.
 */
export function buildLeaderboard({
  circle,
  period,
  participants,
  viewerId,
  viewerSharing,
  viewerSince,
  eventLimit = LEADERBOARD_POINTS.eventLimit,
}) {
  const cap = Math.max(1, Math.min(500, Number(eventLimit) || LEADERBOARD_POINTS.eventLimit));
  const entries = [];
  const allEvents = [];

  for (const participant of Array.isArray(participants) ? participants : []) {
    const events = (Array.isArray(participant.events) ? participant.events : [])
      .filter(event => event && isIsoDay(event.date) && event.date >= period.start && event.date <= period.end)
      .map(event => ({
        id: String(event.id || ''),
        date: event.date,
        order: Number(event.order) || 0,
        name: safeName(event.name),
        duration: Math.max(0, Math.floor(Number(event.duration) || 0)),
        volume: Math.max(0, Number(event.volume) || 0),
        improvement: Math.max(0, Math.floor(Number(event.improvement) || 0)),
        improvements: Math.max(0, Math.floor(Number(event.improvements) || 0)),
      }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.id.localeCompare(b.id));

    const days = [...new Set(events.map(event => event.date))].sort();
    const streak = longestStreakDays(days);
    const firstOnDay = new Set();
    const bonusDays = new Set(streak.bonus);
    const scored = [];
    for (const event of events) {
      const first = !firstOnDay.has(event.date);
      if (first) firstOnDay.add(event.date);
      const consistency = (first ? LEADERBOARD_POINTS.activeDay : 0)
        + (first && bonusDays.has(event.date) ? LEADERBOARD_POINTS.streakDay : 0);
      scored.push({ ...event, consistency, points: consistency + event.improvement });
    }

    const improvement = scored.reduce((sum, event) => sum + event.improvement, 0);
    const consistency = days.length * LEADERBOARD_POINTS.activeDay + streak.bonus.length * LEADERBOARD_POINTS.streakDay;
    const volume = Math.min(1e12, scored.reduce((sum, event) => sum + event.volume, 0));
    entries.push({
      id: String(participant.id),
      name: String(participant.name || ''),
      isYou: participant.id === viewerId,
      overall: consistency + improvement,
      consistency,
      improvement,
      activeDays: days.length,
      longestStreak: streak.days,
      workouts: events.length,
      improvements: scored.reduce((sum, event) => sum + event.improvements, 0),
      volume,
      unit: participant.unit === 'lb' ? 'lb' : 'kg',
    });
    for (const event of scored) {
      allEvents.push({ ...event, userId: String(participant.id), unit: participant.unit === 'lb' ? 'lb' : 'kg' });
    }
  }

  // Stable alphabetical order inside ties, then the participant's rank in each category.
  const ordered = [...entries].sort((a, b) => b.overall - a.overall || compareName(a, b));
  const rankings = {
    overall: ranked(entries, 'overall'),
    consistency: ranked(entries, 'consistency'),
    improvement: ranked(entries, 'improvement'),
  };

  const newestFirst = allEvents
    .sort((a, b) => b.date.localeCompare(a.date) || b.order - a.order || b.id.localeCompare(a.id));
  return {
    circle: { id: circle.id, name: circle.name },
    period,
    viewer: {
      sharing: !!viewerSharing,
      since: viewerSharing && isIsoDay(viewerSince) ? viewerSince : null,
    },
    entries: ordered,
    rankings,
    events: newestFirst.slice(0, cap).map(event => ({
      id: event.id,
      userId: event.userId,
      date: event.date,
      name: event.name,
      duration: event.duration,
      volume: event.volume,
      unit: event.unit,
      consistency: event.consistency,
      improvement: event.improvement,
      points: event.points,
    })),
    eventsTruncated: newestFirst.length > cap,
    eventLimit: cap,
  };
}
