// The server derives shared activity and the client writes its consent. The two copies of the
// version and calendar must agree, or the Settings switch can say on while the server ignores it.
import { describe, expect, it } from 'vitest'
import * as serverActivity from '../../../api/social/activity.js'
import { LEADERBOARD_PERIODS, leaderboardPeriodRange as serverPeriodRange } from '../../../api/social/leaderboard.js'
import {
  activitySharing, isIsoDay, leaderboardPeriodRange, SOCIAL_ACTIVITY_VERSION,
} from './social-activity.js'

const states = [
  {},
  { modules: {} },
  { modules: { social: true } },
  { modules: { social: true }, socialActivity: { share: false, version: 1, at: 1 } },
  { modules: { social: true }, socialActivity: { share: true, version: 1, since: '2026-12-21', at: 1 } },
  { modules: { social: false }, socialActivity: { share: true, version: 1, since: '2026-12-21', at: 1 } },
  { modules: { social: true }, socialActivity: { share: true, version: 2, since: '2026-12-21', at: 1 } },
  { modules: { social: true }, socialActivity: { share: true, version: 1, since: '2026-02-30', at: 1 } },
  { modules: { social: true }, edited: { 'modules.social': 200 }, socialActivity: { share: true, version: 1, since: '2026-12-21', at: 100 } },
]

describe('client and server shared-activity rules agree', () => {
  it('uses the same consent version', () => {
    expect(SOCIAL_ACTIVITY_VERSION).toBe(serverActivity.SOCIAL_ACTIVITY_VERSION)
  })

  it('accepts and refuses the same consent records', () => {
    for (const S of states) {
      expect(activitySharing(S), JSON.stringify(S)).toBe(!!serverActivity.socialActivityConsent(S))
    }
  })

  it('accepts the same real calendar days', () => {
    for (const day of ['2026-12-27', '2026-12-21', '2028-02-29', '2026-02-29', '2026-12-1', 'not-a-day']) {
      expect(isIsoDay(day), day).toBe(serverActivity.isIsoDay(day))
    }
  })

  it('uses the same Monday week and calendar month ranges', () => {
    for (const period of LEADERBOARD_PERIODS) {
      for (const day of ['2026-12-27', '2026-12-21', '2028-02-29', '2026-01-01', '2027-01-01']) {
        expect(leaderboardPeriodRange(period, day), period + ' ' + day).toEqual(serverPeriodRange(period, day))
      }
    }
  })
})
