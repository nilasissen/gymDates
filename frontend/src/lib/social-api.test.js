import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ api: vi.fn() }))
vi.mock('./api.js', () => ({ api: mocks.api }))

import {
  acceptInvitation, createCircle, declineInvitation, deleteCircle, getCircle, getCircleLeaderboard,
  getSocialOverview,
  inviteToCircle, leaveCircle, listCircles, removeCircleMember, revokeInvitation, searchPeople,
  setCircleRole, socialError, transferCircle, updateCircle,
} from './social-api.js'

describe('Social API client', () => {
  beforeEach(() => {
    mocks.api.mockReset()
    mocks.api.mockResolvedValue({ ok: true })
  })

  it('talks to the namespaced circle routes with encoded ids', async () => {
    await getSocialOverview()
    await listCircles()
    await getCircle('c one')
    await getCircleLeaderboard('c one', { period: 'month', date: '2026-12-21' })
    await createCircle({ name: 'Crew' })
    await updateCircle('c1', { name: 'Crew', rev: 2 })
    await deleteCircle('c1')
    await inviteToCircle('c1', { userId: 'b' })
    await leaveCircle('c1')
    await transferCircle('c1', 'b')
    await setCircleRole('c1', 'b', 'admin')
    await removeCircleMember('c1', 'b')
    await revokeInvitation('c1', 'i1')
    await acceptInvitation('i1')
    await declineInvitation('i1')
    await searchPeople('Ann & Co')
    const calls = mocks.api.mock.calls
    expect(calls.map(c => c[0])).toEqual([
      '/api/social', '/api/social/circles', '/api/social/circles/c%20one',
      '/api/social/circles/c%20one/leaderboard?period=month&date=2026-12-21',
      '/api/social/circles', '/api/social/circles/c1', '/api/social/circles/c1',
      '/api/social/circles/c1/invite', '/api/social/circles/c1/leave', '/api/social/circles/c1/transfer',
      '/api/social/circles/c1/role', '/api/social/circles/c1/remove',
      '/api/social/circles/c1/invitations/i1/revoke', '/api/social/invitations/i1/accept',
      '/api/social/invitations/i1/decline', '/api/social/people?q=Ann%20%26%20Co',
    ])
    expect(calls[4][1]).toMatchObject({ method: 'POST', body: '{"name":"Crew"}' })
    expect(calls[6][1]).toMatchObject({ method: 'DELETE', body: '{}' })
    expect(calls[9][1]).toMatchObject({ method: 'POST', body: '{"userId":"b"}' })
  })

  it('turns circle refusals into the app’s words', () => {
    expect(socialError({ status: 401 })).toBe('Circles need a signed-in profile.')
    expect(socialError({ data: { code: 'social-off' } })).toBe('Social has to be turned on in Settings to use circles.')
    expect(socialError({ data: { code: 'circle-not-found' } })).toBe('That circle or invitation is no longer available.')
    expect(socialError({ data: { code: 'user-not-found' } })).toBe('No account with that name was found.')
    expect(socialError({ data: { code: 'forbidden' } })).toBe('This action is not allowed for your role.')
    expect(socialError({ data: { code: 'invite-pending' } })).toBe('They are already a member or already invited.')
    expect(socialError({ data: { code: 'circle-changed' } })).toBe('That circle changed. Reload and try again.')
    expect(socialError({ data: { code: 'social-unreadable' } })).toBe('Circle data could not be read. Ask the server admin to check it.')
    expect(socialError({ data: { code: 'social-activity-unreadable' } })).toBe('Shared activity data could not be read. Ask the server admin to check it.')
    expect(socialError({ data: { code: 'invalid-period' } })).toBe('That leaderboard request is not valid.')
    expect(socialError({ data: { code: 'invalid-date' } })).toBe('That leaderboard request is not valid.')
    expect(socialError({ data: { code: 'rate-limited' } })).toBe('Slow down a little. Try again in a moment.')
    expect(socialError(new Error('offline'))).toBe('offline')
  })
})
