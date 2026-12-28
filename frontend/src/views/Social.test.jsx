// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  S: null, user: null, navs: [], overview: null,
}))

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
  getSocialOverview: vi.fn(() => Promise.resolve(mocks.overview)),
  acceptInvitation: vi.fn(() => Promise.resolve({ circle: { id: 'c2' } })),
  declineInvitation: vi.fn(() => Promise.resolve({ ok: true })),
  socialError: e => e?.message || 'error',
}))
vi.mock('../social/social-call.js', () => ({ socialCall: fn => fn() }))

import Social from './Social.jsx'
import { getSocialOverview, acceptInvitation } from '../lib/social-api.js'

let host, root
beforeEach(() => {
  mocks.S = { modules: {} }
  mocks.user = { id: 'u1', name: 'Ada' }
  mocks.navs = []
  mocks.overview = null
  getSocialOverview.mockClear()
  acceptInvitation.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const flush = () => act(() => new Promise(r => setTimeout(r, 0)))
const mount = async () => { await act(async () => { root.render(<Social />) }); await flush() }
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

describe('Social dashboard', () => {
  it('never calls the API while Social is off', async () => {
    await mount()
    expect(getSocialOverview).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Social is off.')
    expect(host.textContent).toContain('Social has to be turned on in Settings to use circles.')
  })

  it('shows counts, circles and the caller’s own pending invitations', async () => {
    mocks.S = { modules: { social: true } }
    mocks.overview = {
      stats: { circles: 1, owned: 1, admin: 0, invitations: 1 },
      circles: [{ id: 'c1', name: 'Morning crew', description: 'Early sessions', role: 'owner', memberCount: 3 }],
      invitations: [{ id: 'i1', circle: { id: 'c2', name: 'Weekend', memberCount: 4 }, invitedBy: { id: 'u2', name: 'Ben' }, role: 'member' }],
    }
    await mount()
    expect(getSocialOverview).toHaveBeenCalledTimes(1)
    expect(host.textContent).toContain('Morning crew')
    expect(host.textContent).toContain('Weekend')
    expect(host.textContent).toContain('Invited by Ben')
    expect(host.textContent).toContain('Members: 4')
    expect(host.textContent).toContain('Invitations')
    expect(button('Accept invitation')).toBeTruthy()
    expect(button('Decline invitation')).toBeTruthy()
  })

  it('accepting takes the person into the circle', async () => {
    mocks.S = { modules: { social: true } }
    mocks.overview = {
      stats: { circles: 0, owned: 0, admin: 0, invitations: 1 },
      circles: [],
      invitations: [{ id: 'i1', circle: { id: 'c2', name: 'Weekend', memberCount: 4 }, invitedBy: { id: 'u2', name: 'Ben' }, role: 'member' }],
    }
    await mount()
    await act(async () => {
      button('Accept invitation').click()
      await Promise.resolve()
    })
    await flush()
    expect(acceptInvitation).toHaveBeenCalledWith('i1')
    expect(mocks.navs).toEqual([['/social/circles/c2']])
  })
})
