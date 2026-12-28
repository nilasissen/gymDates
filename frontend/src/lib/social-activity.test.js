import { describe, expect, it } from 'vitest'
import {
  activitySharing, disableActivitySharing, isIsoDay,
  leaderboardPeriodRange, setActivitySharing, shiftLeaderboardPeriod, SOCIAL_ACTIVITY_VERSION,
} from './social-activity.js'

const social = (over = {}) => ({
  modules: { social: true },
  socialActivity: { share: true, version: SOCIAL_ACTIVITY_VERSION, since: '2026-12-21', at: 1 },
  ...over,
})

describe('workout-sharing consent', () => {
  it('is off by default and requires Social, the current version and a real start day', () => {
    expect(activitySharing({})).toBe(false)
    expect(activitySharing({ modules: { social: true } })).toBe(false)
    expect(activitySharing({ modules: {}, socialActivity: { share: true, version: 1, since: '2026-12-21' } })).toBe(false)
    expect(activitySharing(social({ socialActivity: { share: false, version: 1, at: 1 } }))).toBe(false)
    expect(activitySharing(social({ socialActivity: { share: true, version: 2, since: '2026-12-21' } }))).toBe(false)
    expect(activitySharing(social({ socialActivity: { share: true, version: 1, since: '2026-02-30' } }))).toBe(false)
    expect(isIsoDay('2028-02-29')).toBe(true)
    expect(isIsoDay('2026-02-29')).toBe(false)
  })

  it('turns on from the given day and keeps that day on a repeated on', () => {
    const S = { modules: { social: true } }
    expect(setActivitySharing(S, true, '2026-12-21', 100)).toBe(S)
    expect(S.socialActivity).toEqual({ share: true, version: 1, since: '2026-12-21', at: 100 })
    setActivitySharing(S, true, '2026-12-28', 200)
    expect(S.socialActivity.since).toBe('2026-12-21')
    expect(S.socialActivity.at).toBe(100)
  })

  it('does not turn sharing on while Social is off', () => {
    const S = { modules: { social: false } }
    setActivitySharing(S, true, '2026-12-21', 100)
    expect(S.socialActivity).toBeUndefined()
  })

  it('turns off with a syncable record and when turned on again starts on the new day', () => {
    const S = social()
    setActivitySharing(S, false, '2026-12-28', 300)
    expect(S.socialActivity).toEqual({ share: false, version: 1, at: 300 })
    expect(activitySharing(S)).toBe(false)
    setActivitySharing(S, true, '2026-12-28', 400)
    expect(S.socialActivity).toEqual({ share: true, version: 1, since: '2026-12-28', at: 400 })
  })

  it('ignores consent older than the latest Social enable, and replaces it when sharing is turned on', () => {
    const S = social({ edited: { 'modules.social': 200 }, socialActivity: { share: true, version: 1, since: '2026-12-21', at: 100 } })
    expect(activitySharing(S)).toBe(false)
    setActivitySharing(S, true, '2026-12-28', 300)
    expect(S.socialActivity.since).toBe('2026-12-28', 'a stale consent does not keep its old day')
    expect(S.socialActivity.at).toBe(300)
    expect(activitySharing(S)).toBe(true)
  })

  it('leaves other profile data untouched', () => {
    const S = { modules: { social: true, seasonal: false }, workouts: [{ id: 'w' }], socialActivity: { share: false, version: 1, at: 1 } }
    setActivitySharing(S, true, '2026-12-21', 100)
    expect(S.modules).toEqual({ social: true, seasonal: false })
    expect(S.workouts).toEqual([{ id: 'w' }])
    disableActivitySharing(S, 200)
    expect(S.socialActivity).toEqual({ share: false, version: 1, at: 200 })
    expect(S.workouts).toEqual([{ id: 'w' }])
  })
})

describe('leaderboard calendar', () => {
  it('uses Monday weeks and calendar months, matching the server', () => {
    expect(leaderboardPeriodRange('week', '2026-12-27')).toEqual({ kind: 'week', start: '2026-12-21', end: '2026-12-27' })
    expect(leaderboardPeriodRange('week', '2026-12-21')).toEqual({ kind: 'week', start: '2026-12-21', end: '2026-12-27' })
    expect(leaderboardPeriodRange('month', '2028-02-29')).toEqual({ kind: 'month', start: '2028-02-01', end: '2028-02-29' })
    expect(leaderboardPeriodRange('month', '2026-12-15')).toEqual({ kind: 'month', start: '2026-12-01', end: '2026-12-31' })
    expect(leaderboardPeriodRange('year', '2026-12-27')).toBeNull()
    expect(leaderboardPeriodRange('week', '2026-02-30')).toBeNull()
  })

  it('moves one week or month at a time, across year end', () => {
    expect(shiftLeaderboardPeriod('week', '2026-12-21', 1)).toBe('2026-12-28')
    expect(shiftLeaderboardPeriod('week', '2026-12-21', -1)).toBe('2026-12-14')
    expect(shiftLeaderboardPeriod('month', '2026-12-01', 1)).toBe('2027-01-01')
    expect(shiftLeaderboardPeriod('month', '2026-01-01', -1)).toBe('2025-12-01')
    expect(shiftLeaderboardPeriod('month', '2026-03-15', -2)).toBe('2026-01-01')
  })
})
