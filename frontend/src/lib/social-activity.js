// Workout-sharing consent and the leaderboard calendar, without touching React or the store.
//
// This is the client half of api/social/activity.js. Sharing is off unless Social is on and the
// profile carries a current, explicit consent record with a real starting day. Turning it on
// starts on the person's local day; turning it off removes the start day, so turning it on again
// cannot silently share the time it was off.
export const SOCIAL_ACTIVITY_VERSION = 1

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/
const DAY_MS = 86400000

/** A real calendar day written as YYYY-MM-DD. */
export function isIsoDay(value) {
  const match = typeof value === 'string' ? ISO_DAY.exec(value) : null
  if (!match) return false
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  if (year < 1 || year > 9999) return false
  const date = new Date(0)
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function localToday() {
  const d = new Date()
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

function dayMs(day) {
  const [year, month, date] = day.split('-').map(Number)
  return Date.UTC(year, month - 1, date)
}

const dayIso = ms => new Date(ms).toISOString().slice(0, 10)

/** Whether the profile has an effective, explicit workout-sharing consent. */
export function activitySharing(S) {
  const sharing = S?.socialActivity
  const socialEdited = Number(S?.edited?.['modules.social']) || 0
  return S?.modules?.social === true
    && sharing?.share === true
    && sharing.version === SOCIAL_ACTIVITY_VERSION
    && isIsoDay(sharing.since)
    // A later Social enable is a new decision. Consent written before it is stale, even if a
    // device that does not know the sharing field brought it back.
    && !(socialEdited > 0 && !(Number(sharing.at) >= socialEdited))
}

/** Mark sharing off without implying anything about the workouts themselves. */
export function disableActivitySharing(S, now = Date.now()) {
  if (S?.socialActivity?.share === true) {
    S.socialActivity = { share: false, version: SOCIAL_ACTIVITY_VERSION, at: now }
  }
  return S
}

/**
 * Turn workout sharing on or off for this profile. On starts today, or keeps the existing start
 * day if it is already on. Off clears the start day. The server checks the same record.
 */
export function setActivitySharing(S, on, today = localToday(), now = Date.now()) {
  if (!S || typeof S !== 'object') return S
  if (on) {
    if (S.modules?.social !== true || activitySharing(S)) return S
    S.socialActivity = {
      share: true,
      version: SOCIAL_ACTIVITY_VERSION,
      since: isIsoDay(today) ? today : localToday(),
      at: now,
    }
    return S
  }
  return disableActivitySharing(S, now)
}

/** The Monday-Sunday week or the calendar month containing a real YYYY-MM-DD day. */
export function leaderboardPeriodRange(period, anchor) {
  if (!['week', 'month'].includes(period) || !isIsoDay(anchor)) return null
  const start = dayMs(anchor)
  if (period === 'week') {
    const weekday = new Date(start).getUTCDay()
    const monday = start - ((weekday + 6) % 7) * DAY_MS
    return { kind: 'week', start: dayIso(monday), end: dayIso(monday + 6 * DAY_MS) }
  }
  const year = Number(anchor.slice(0, 4)), month = Number(anchor.slice(5, 7))
  const first = Date.UTC(year, month - 1, 1)
  const next = Date.UTC(year, month, 1)
  return { kind: 'month', start: dayIso(first), end: dayIso(next - DAY_MS) }
}

/** Move to the previous (-1) or next (+1) period, anchored on any day of the current one. */
export function shiftLeaderboardPeriod(period, anchor, steps) {
  if (!['week', 'month'].includes(period) || !isIsoDay(anchor)) return anchor
  const n = Number.isFinite(Number(steps)) ? Math.trunc(Number(steps)) : 0
  if (period === 'week') return dayIso(dayMs(anchor) + n * 7 * DAY_MS)
  const year = Number(anchor.slice(0, 4)), month = Number(anchor.slice(5, 7))
  return dayIso(Date.UTC(year, month - 1 + n, 1))
}
