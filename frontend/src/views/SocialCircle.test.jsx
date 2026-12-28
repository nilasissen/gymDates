// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: null, user: null, circle: null, navs: [], confirms: [] }))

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
vi.mock('../sheets.jsx', () => ({ confirmSheet: opts => { mocks.confirms.push(opts) } }))
vi.mock('../lib/social-api.js', () => ({
  getCircle: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  inviteToCircle: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  searchPeople: vi.fn(() => Promise.resolve({ people: [{ id: 'u4', name: 'Dana' }] })),
  setCircleRole: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  removeCircleMember: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  transferCircle: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  revokeInvitation: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  updateCircle: vi.fn(() => Promise.resolve({ circle: mocks.circle })),
  leaveCircle: vi.fn(() => Promise.resolve({ ok: true })),
  deleteCircle: vi.fn(() => Promise.resolve({ ok: true })),
  socialError: e => e?.message || 'error',
}))
vi.mock('../social/social-call.js', () => ({ socialCall: fn => fn() }))

import SocialCircle from './SocialCircle.jsx'
import { inviteToCircle, searchPeople, setCircleRole, getCircle } from '../lib/social-api.js'

const ownerCircle = {
  id: 'c1', name: 'Morning crew', description: 'Early sessions', role: 'owner', ownerId: 'u1', rev: 2,
  counts: { members: 2, admins: 0, pendingInvitations: 1 },
  permissions: { canEdit: true, canInvite: true, canManageRoles: true, canRemoveMembers: true, canDelete: true, canLeave: false, canTransfer: true },
  members: [
    { id: 'u1', name: 'Ada', role: 'owner', isYou: true },
    { id: 'u2', name: 'Ben', role: 'member', isYou: false },
  ],
  invitations: [{ id: 'i1', user: { id: 'u3', name: 'Cy' }, invitedBy: { id: 'u1', name: 'Ada' }, role: 'member' }],
}

const memberCircle = {
  ...ownerCircle,
  role: 'member',
  counts: { members: 2, admins: 0 },
  permissions: { canEdit: false, canInvite: false, canManageRoles: false, canRemoveMembers: false, canDelete: false, canLeave: true, canTransfer: false },
  invitations: [],
}

let host, root
beforeEach(() => {
  mocks.S = { modules: { social: true } }
  mocks.user = { id: 'u1', name: 'Ada' }
  mocks.circle = ownerCircle
  mocks.navs = []
  mocks.confirms = []
  for (const fn of [getCircle, inviteToCircle, searchPeople, setCircleRole]) fn.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const flush = () => act(() => new Promise(r => setTimeout(r, 0)))
const mount = async () => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={['/social/circles/c1']}><Routes>
      <Route path="/social/circles/:id" element={<SocialCircle />} />
    </Routes></MemoryRouter>)
  })
  await flush()
}
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)
const typeInto = (labelText, value) => {
  const label = [...host.querySelectorAll('label')].find(l => l.textContent.trim() === labelText)
  const input = label && document.getElementById(label.htmlFor)
  const proto = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Circle detail', () => {
  it('shows the owner the dashboard, members, invitations and role controls', async () => {
    await mount()
    expect(host.textContent).toContain('Morning crew')
    expect(host.textContent).toContain('Early sessions')
    expect(host.textContent).toContain('Pending invitations: 1')
    expect(host.textContent).toContain('Invited by Ada')
    expect(button('Set as admin')).toBeTruthy()
    expect(button('Set as owner')).toBeTruthy()
    expect(button('Remove')).toBeTruthy()
    expect(button('Delete circle')).toBeTruthy()
    expect(host.querySelector('#social-invite-title')).toBeTruthy()
  })

  it('opens the circle leaderboard without changing membership controls', async () => {
    await mount()
    act(() => button('Leaderboard').click())
    expect(mocks.navs).toEqual([['/social/circles/c1/leaderboard']])
    expect(button('Set as admin')).toBeTruthy()
  })

  it('promotes a member through the role endpoint', async () => {
    await mount()
    const promoted = {
      ...ownerCircle,
      members: ownerCircle.members.map(m => m.id === 'u2' ? { ...m, role: 'admin' } : m),
      counts: { ...ownerCircle.counts, admins: 1 },
    }
    setCircleRole.mockResolvedValueOnce({ circle: promoted })
    await act(async () => {
      button('Set as admin').click()
      await Promise.resolve()
    })
    await flush()
    expect(setCircleRole).toHaveBeenCalledWith('c1', 'u2', 'admin')
    expect(button('Set as member')).toBeTruthy()
  })

  it('searches accounts and sends an invitation from the result', async () => {
    await mount()
    await act(async () => { typeInto('Search', 'Da') })
    await act(async () => { await new Promise(r => setTimeout(r, 320)) })
    await flush()
    expect(searchPeople).toHaveBeenCalledWith('Da')
    expect(host.textContent).toContain('Dana')
    await act(async () => {
      button('Invite').click()
      await Promise.resolve()
    })
    await flush()
    expect(inviteToCircle).toHaveBeenCalledWith('c1', { userId: 'u4' })
    expect(host.textContent).toContain('Invite sent to Dana.')
  })

  it('keeps a plain member read-only', async () => {
    mocks.circle = memberCircle
    await mount()
    expect(host.textContent).toContain('Ben')
    expect(host.textContent).not.toContain('Invite people')
    expect(host.textContent).not.toContain('Pending invitations')
    expect(button('Set as admin')).toBeUndefined()
    expect(button('Set as owner')).toBeUndefined()
    expect(button('Remove')).toBeUndefined()
    expect(button('Leave circle')).toBeTruthy()
    expect(button('Delete circle')).toBeUndefined()
  })
})
