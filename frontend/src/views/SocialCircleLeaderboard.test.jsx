// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { leaderboardPeriodRange, shiftLeaderboardPeriod } from '../lib/social-activity.js'
import { todayISO } from '../lib/format.ts'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: null, user: null, data: null, navs: [] }))

vi.mock('../store/useStore.js', () => {
  const snapshot = () => ({ S: mocks.S, user: mocks.user })
  const useStore = selector => selector ? selector(snapshot()) : snapshot()
  useStore.getState = snapshot
  return { useStore }
})
vi.mock('react-router-dom', async importOriginal => ({
  ...(await importOriginal()),
  useNavigate: () => (...args) => mocks.navs.push(args),
}))
vi.mock('../lib/social-api.js', () => ({
  getCircleLeaderboard: vi.fn(),
  socialError: e => e?.message || 'error',
}))
vi.mock('../social/social-call.js', () => ({ socialCall: fn => fn() }))

import SocialCircleLeaderboard from './SocialCircleLeaderboard.jsx'
import { getCircleLeaderboard } from '../lib/social-api.js'

const rows = [
  {
    id: 'u1', name: 'Ada', isYou: true, overall: 34, consistency: 24, improvement: 10,
    activeDays: 2, longestStreak: 2, workouts: 2, improvements: 1, volume: 600, unit: 'kg',
  },
  {
    id: 'u2', name: 'Ben', isYou: false, overall: 52, consistency: 22, improvement: 30,
    activeDays: 2, longestStreak: 1, workouts: 3, improvements: 3, volume: 1000, unit: 'kg',
  },
]

const ranked = key => rows.slice().sort((a, b) => b[key] - a[key]).map((entry, i) => ({
  userId: entry.id, rank: i + 1, points: entry[key],
}))

function result({ sharing = true } = {}) {
  const period = leaderboardPeriodRange('week', todayISO())
  return {
    circle: { id: 'c1', name: 'Morning crew' },
    period,
    viewer: { sharing, since: sharing ? '2026-12-01' : null },
    entries: sharing ? rows : rows.filter(entry => !entry.isYou),
    rankings: {
      overall: sharing ? ranked('overall') : [{ userId: 'u2', rank: 1, points: 52 }],
      consistency: sharing ? ranked('consistency') : [{ userId: 'u2', rank: 1, points: 22 }],
      improvement: sharing ? ranked('improvement') : [{ userId: 'u2', rank: 1, points: 30 }],
    },
    events: [{
      id: 'a_event', userId: 'u2', date: period.start, name: 'Upper day', duration: 5400,
      volume: 400, unit: 'kg', consistency: 12, improvement: 10, points: 22,
    }],
    eventsTruncated: false,
    eventLimit: 100,
  }
}

let host, root
beforeEach(() => {
  mocks.S = { modules: { social: true } }
  mocks.user = { id: 'u1', name: 'Ada' }
  mocks.data = result()
  mocks.navs = []
  getCircleLeaderboard.mockReset()
  getCircleLeaderboard.mockImplementation((id, { period, date }) => Promise.resolve({
    ...mocks.data,
    period: leaderboardPeriodRange(period, date),
  }))
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const flush = () => act(() => new Promise(r => setTimeout(r, 0)))
const mount = async () => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={['/social/circles/c1/leaderboard']}><Routes>
      <Route path="/social/circles/:id/leaderboard" element={<SocialCircleLeaderboard />} />
      <Route path="/social/circles/:id" element={<div>circle</div>} />
    </Routes></MemoryRouter>)
  })
  await flush()
}
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const names = () => [...host.querySelectorAll('.social-leaderboard-name-text')].map(node => node.textContent.trim())

describe('Circle leaderboard', () => {
  it('shows the period, the selected ranking, each score breakdown and the shared workouts', async () => {
    await mount()
    expect(getCircleLeaderboard).toHaveBeenCalledWith('c1', { period: 'week', date: todayISO() })
    expect(host.textContent).toContain('Leaderboard')
    expect(host.textContent).toContain('Morning crew')
    expect(host.textContent).toContain('This week')
    expect(names()).toEqual(['Ben', 'Ada'])
    expect(host.textContent).toContain('52 points')
    expect(host.textContent).toContain('Overall 52 · Consistency 22 · Improvement 30')
    expect(host.textContent).toContain('Active days')
    expect(host.textContent).toContain('Streak')
    expect(host.textContent).toContain('Workouts')
    expect(host.textContent).toContain('Improvements')
    expect(host.textContent).toContain('1,000 kg')
    expect(host.textContent).toContain('Shared workouts')
    expect(host.textContent).toContain('Upper day')
    expect(host.textContent).toContain('400 kg')
    expect(host.textContent).toContain('22 points')
    expect(host.textContent).toContain('Each whole percent of improvement is worth one point.')
    expect(host.textContent).not.toContain('You are not sharing workout activity')
    expect(host.querySelector('[aria-label="Next"]').disabled).toBe(true)
  })

  it('switches ranking category without a new request and changes period through the server range', async () => {
    await mount()
    await act(async () => { button('Consistency').click() })
    expect(getCircleLeaderboard).toHaveBeenCalledTimes(1)
    expect(names()).toEqual(['Ada', 'Ben'])
    expect(host.textContent).toContain('24 points')
    expect(host.textContent).not.toContain('52 points')

    await act(async () => {
      button('Month').click()
      await Promise.resolve()
    })
    await flush()
    const firstPeriod = leaderboardPeriodRange('week', todayISO())
    const second = getCircleLeaderboard.mock.calls[1]
    expect(second).toEqual(['c1', { period: 'month', date: firstPeriod.start }])

    await act(async () => {
      host.querySelector('[aria-label="Previous"]').click()
      await Promise.resolve()
    })
    await flush()
    const afterBack = getCircleLeaderboard.mock.calls[2]
    expect(afterBack).toEqual(['c1', {
      period: 'month',
      date: shiftLeaderboardPeriod('month', leaderboardPeriodRange('month', firstPeriod.start).start, -1),
    }])
  })

  it('explains a viewer who is not sharing and links to the Settings switch', async () => {
    mocks.data = result({ sharing: false })
    await mount()
    expect(host.textContent).toContain('You are not sharing workout activity')
    expect(host.textContent).toContain('You can still see members who share.')
    expect(names()).toEqual(['Ben'])
    await act(async () => { button('Open Settings').click() })
    expect(mocks.navs).toEqual([['/settings/social']])
  })

  it('does not call the API while Social is off and retries a failed load', async () => {
    mocks.S = { modules: {} }
    await mount()
    expect(getCircleLeaderboard).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Social has to be turned on in Settings to use circles.')
    act(() => root.unmount())
    root = createRoot(host)
    mocks.S = { modules: { social: true } }
    getCircleLeaderboard.mockRejectedValueOnce(new Error('Leaderboard unavailable'))
      .mockResolvedValueOnce(mocks.data)
    await mount()
    expect(host.textContent).toContain('Leaderboard unavailable')
    await act(async () => {
      button('Try again').click()
      await Promise.resolve()
    })
    await flush()
    expect(getCircleLeaderboard).toHaveBeenCalledTimes(2)
    expect(host.textContent).toContain('This week')
  })
})
