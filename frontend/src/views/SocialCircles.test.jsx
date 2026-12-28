// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ S: null, user: null, circles: [], navs: [] }))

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
  listCircles: vi.fn(() => Promise.resolve({ circles: mocks.circles })),
  createCircle: vi.fn(() => Promise.resolve({ circle: { id: 'c9', name: 'Friday crew' } })),
  socialError: e => e?.message || 'error',
}))
vi.mock('../social/social-call.js', () => ({ socialCall: fn => fn() }))

import SocialCircles from './SocialCircles.jsx'
import { createCircle } from '../lib/social-api.js'

let host, root
beforeEach(() => {
  mocks.S = { modules: { social: true } }
  mocks.user = { id: 'u1', name: 'Ada' }
  mocks.circles = []
  mocks.navs = []
  createCircle.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })
const flush = () => act(() => new Promise(r => setTimeout(r, 0)))
const mount = async (path = '/social/circles') => {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[path]}><SocialCircles /></MemoryRouter>)
  })
  await flush()
}
const setValue = (el, value) => {
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
  el.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('Social circles list', () => {
  it('lists the circles and offers the create form', async () => {
    mocks.circles = [{ id: 'c1', name: 'Morning crew', role: 'owner', memberCount: 3 }]
    await mount()
    expect(host.textContent).toContain('Morning crew')
    expect(host.textContent).toContain('Members: 3')
    expect(host.textContent).not.toContain('No circles yet.')
  })

  it('creates a circle and opens it', async () => {
    await mount('/social/circles?new=1')
    expect(host.querySelector('form')).toBeTruthy()
    const input = host.querySelector('form input.field')
    const area = host.querySelector('form textarea.field')
    await act(async () => { setValue(input, 'Friday crew'); setValue(area, 'After work') })
    await act(async () => {
      host.querySelector('form button[type="submit"]').click()
      await Promise.resolve()
    })
    await flush()
    expect(createCircle).toHaveBeenCalledWith({ name: 'Friday crew', description: 'After work' })
    expect(mocks.navs).toEqual([['/social/circles/c9']])
  })
})
