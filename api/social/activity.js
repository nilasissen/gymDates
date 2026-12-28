// What a profile offers to circle leaderboards.
//
// Sharing is a separate, explicit consent on top of the Social opt-in. Workouts are not
// published: the leaderboard derives a small event from a saved workout each time the profile
// changes, and keeps only the fields named here. Exercises, sets, notes, photos and the raw
// workout id never enter the activity store.
//
// One finished workout gives one event. Its id is derived from the owner and the workout id, so
// recomputing the same state gives the same id and cannot count a workout twice.
import crypto from 'node:crypto';

export const SOCIAL_ACTIVITY_VERSION = 1;
export const ACTIVITY_NAME_MAX = 80;
const ACTIVITY_NUMBER_MAX = 1e12;

// Copied from the catalogue rule in frontend/src/lib/exercises.ts: a leverage machine whose name
// says "assisted" carries part of the body weight, so a smaller number is the harder set. These
// stay out of improvement scoring, where a rising Epley estimate would otherwise look like
// progress while the person needed more help. Entries with their own assisted flag override it.
const ASSISTED_CATALOGUE_IDS = new Set([
  '0009', '0015', '0017', '0019', '0572', '1027', '1431', '1432', '2364', '2749',
]);

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const objectOf = value => value && typeof value === 'object' && !Array.isArray(value) ? value : null;
const finite = value => {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

/** A real calendar day written as YYYY-MM-DD. */
export function isIsoDay(value) {
  const match = typeof value === 'string' ? ISO_DAY.exec(value) : null;
  if (!match) return false;
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  if (year < 1 || year > 9999) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Midnight UTC of a real YYYY-MM-DD day, or null. Calendar arithmetic only, never local time. */
export function isoDayMs(day) {
  if (!isIsoDay(day)) return null;
  const [year, month, date] = day.split('-').map(Number);
  return Date.UTC(year, month - 1, date);
}

/**
 * The effective workout-sharing consent in a profile, or null. Social itself must be on; the
 * sharing record must have this schema version, a real starting day and an at time no older
 * than the latest Social change.
 */
export function socialActivityConsent(state) {
  const S = objectOf(state);
  if (!S || !S.modules || S.modules.social !== true) return null;
  const sharing = objectOf(S.socialActivity);
  if (!sharing || sharing.share !== true || sharing.version !== SOCIAL_ACTIVITY_VERSION) return null;
  if (!isIsoDay(sharing.since)) return null;
  // Social has been switched on since this consent was written (a device that predates the
  // sharing field can turn Social off and on without touching it). That is a new Social
  // decision, not a renewal of workout sharing, so the old consent is stale.
  const socialEdited = Number(S.edited?.['modules.social']) || 0;
  if (socialEdited > 0 && !(Number(sharing.at) >= socialEdited)) return null;
  return { since: sharing.since, version: sharing.version };
}

function cleanName(value) {
  const clean = String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(clean).slice(0, ACTIVITY_NAME_MAX).join('');
}

function boundedNumber(value, max = ACTIVITY_NUMBER_MAX) {
  const n = finite(value);
  return n === null ? 0 : Math.min(max, Math.max(0, n));
}

function isWarmupRow(set) {
  if (set.phase === 'warmup' || set.phase === 'work') return set.phase === 'warmup';
  return set.warmup === true;
}

function isSideSet(set) {
  return !!(objectOf(set.sides)?.L && objectOf(set.sides)?.R);
}

function completedRows(set) {
  if (isSideSet(set)) {
    return [set.sides.L, set.sides.R].filter(row => row?.done === true);
  }
  return set?.done === true ? [set] : [];
}

// Mirror frontend/src/lib/onerm.ts oneRmRepsOf. A rest-pause row's own reps include its bursts,
// so its activation set is what estimates a one-rep max; a cluster set uses its biggest mini-set.
// Reading the whole total would inflate the estimate, exactly as it once inflated openGym's own
// records before issue #155's fix.
function oneRmRepsOf(row) {
  const total = finite(row?.r) || 0;
  const clusters = row?.type === 'restpause' && Array.isArray(row.clusters) ? row.clusters : [];
  if (!clusters.length) return total;
  const parts = clusters.map(cluster => finite(cluster?.r) || 0);
  const biggest = Math.max(0, ...parts);
  if (row.cluster === true) return Math.min(total, biggest) || total;
  const before = total - parts.reduce((sum, part) => sum + part, 0);
  return before > 0 ? before : Math.min(total, biggest) || total;
}

function isAssisted(entry, customById) {
  if (typeof entry.assisted === 'boolean') return entry.assisted;
  if (typeof entry.target?.assisted === 'boolean') return entry.target.assisted;
  const custom = customById.get(entry.id);
  if (custom && typeof custom.assisted === 'boolean') return custom.assisted;
  return ASSISTED_CATALOGUE_IDS.has(entry.id);
}

/** Best Epley estimate in one entry, from completed working sets of 1 to 12 reps. */
function entryBest(entry, customById) {
  if (!entry || typeof entry.id !== 'string' || !entry.id) return null;
  if (isAssisted(entry, customById)) return null;
  const targetMode = typeof entry.target?.mode === 'string' ? entry.target.mode : null;
  let best = 0;
  for (const set of Array.isArray(entry.sets) ? entry.sets : []) {
    if (!objectOf(set) || isWarmupRow(set)) continue;
    // A set that says it is timed or cardio is not a rep set even if a stray r is present. The
    // entry's target mode decides when the row itself is silent, as modeForSet does.
    const mode = typeof set.mode === 'string' ? set.mode : targetMode;
    if (mode && mode !== 'reps') continue;
    for (const row of completedRows(set)) {
      const weight = finite(row?.w), reps = oneRmRepsOf(row);
      if (weight === null || weight <= 0 || reps === null || reps < 1 || reps > 12) continue;
      const estimate = weight * (1 + reps / 30);
      if (Number.isFinite(estimate) && estimate > best) best = estimate;
    }
  }
  return best > 0 ? { id: entry.id, best } : null;
}

function workoutStamp(workout) {
  const start = finite(workout.start);
  return start !== null ? start : 0;
}

function workoutDuration(workout) {
  const start = finite(workout.start), end = finite(workout.end);
  if (start === null || end === null) return 0;
  return Math.round(boundedNumber((end - start) / 1000));
}

function workoutVolume(workout) {
  return boundedNumber(workout.vol);
}

/**
 * Stable, opaque event id. It does not reveal the raw workout id, and recomputing the same
 * workout always produces the same value.
 */
export function activityEventId(uid, key) {
  return 'a_' + crypto.createHash('sha256').update(`${uid}\0${key}`).digest('base64url').slice(0, 22);
}

/**
 * Derive every shared event for a profile, oldest first. No event exists before the recorded
 * sharing day, regardless of the workouts still in the profile.
 */
export function deriveActivityEvents(uid, state) {
  const S = objectOf(state);
  const consent = socialActivityConsent(S);
  if (!S || !consent) return [];

  const customById = new Map();
  for (const custom of Array.isArray(S.customEx) ? S.customEx : []) {
    if (custom && typeof custom.id === 'string') customById.set(custom.id, custom);
  }

  const workouts = [];
  const seen = new Set();
  for (const workout of Array.isArray(S.workouts) ? S.workouts : []) {
    if (!objectOf(workout) || !isIsoDay(workout.d) || workout.d < consent.since) continue;
    const start = workoutStamp(workout);
    const key = workout.id != null && String(workout.id)
      ? `id:${String(workout.id)}`
      : `no-id:${workout.d}|${start}|${cleanName(workout.name)}|${workoutVolume(workout)}|${workoutDuration(workout)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    workouts.push({ workout, key, start });
  }
  workouts.sort((a, b) => a.workout.d.localeCompare(b.workout.d)
    || a.start - b.start
    || a.key.localeCompare(b.key));

  const previousBest = new Map();
  const events = [];
  for (const { workout, key } of workouts) {
    const bestByExercise = new Map();
    for (const entry of Array.isArray(workout.entries) ? workout.entries : []) {
      const best = entryBest(entry, customById);
      if (!best) continue;
      const current = bestByExercise.get(best.id) || 0;
      if (best.best > current) bestByExercise.set(best.id, best.best);
    }

    let gained = 0;
    let improvements = 0;
    for (const [id, current] of [...bestByExercise].sort(([a], [b]) => a.localeCompare(b))) {
      const previous = previousBest.get(id) || 0;
      if (previous > 0 && current > previous) {
        // Whole percent, rounded down, up to 20 for this exercise. The tiny epsilon keeps an
        // exact 10 percent from becoming 9 through floating-point subtraction.
        const percent = ((current - previous) / previous) * 100;
        const points = Math.min(20, Math.max(0, Math.floor(percent + 1e-9)));
        if (points > 0) {
          gained += points;
          improvements += 1;
        }
      }
      if (current > previous) previousBest.set(id, current);
    }

    events.push({
      id: activityEventId(uid, key),
      date: workout.d,
      order: events.length,
      name: cleanName(workout.name),
      duration: workoutDuration(workout),
      volume: workoutVolume(workout),
      improvement: Math.min(30, gained),
      improvements,
    });
  }
  return events;
}
