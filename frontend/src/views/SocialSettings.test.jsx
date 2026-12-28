// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  S: null, navs: [], busy: 0,
}))

vi.mock('../store/useStore.js', () => {
  const snapshot = () => ({
    S: mocks.S,
    update: mut => { const next = structuredClone(mocks.S); mut(next); mocks.S = next },
    pushState: async () => { mocks.busy += 1 },
  })
  const useStore = selector => selector ? selector(snapshot()) : snapshot()
  useStore.getState = snapshot
  return { useStore }
})

vi.mock('react-router-dom', async importOriginal => ({
  ...(await importOriginal()),
  useNavigate: () => (...args) => mocks.navs.push(args),
}))

import SocialSettings from './SocialSettings.jsx'
import { bindUI } from '../components/ui.jsx'
import { todayISO } from '../lib/format.ts'

let host, root
beforeEach(() => {
  mocks.S = { modules: {} }
  mocks.navs = []
  mocks.busy = 0
  bindUI({ getState: () => ({ openSheet: () => ({ close: () => {} }) }) })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => { act(() => root.unmount()); host.remove() })

const mount = async () => { await act(async () => { root.render(<SocialSettings />) }) }
const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text)

describe('Settings → Social', () => {
  it('is off by default, needs an explicit switch, and pushes that choice', async () => {
    await mount()
    expect(mocks.S.modules.social).toBeUndefined()
    expect(host.querySelector('[role="switch"]').getAttribute('aria-checked')).toBe('false')
    expect(host.querySelector('[aria-label="Share workout activity"]').disabled).toBe(true)
    expect(button('Open Social').disabled).toBe(true)
    expect(host.textContent).toContain('Social is off. Nothing is sent to the server until you turn it on.')

    await act(async () => {
      host.querySelector('[role="switch"]').click()
      await Promise.resolve()
    })
    expect(mocks.S.modules.social).toBe(true)
    expect(mocks.busy).toBe(1)
    await mount()
    expect(host.querySelector('[role="switch"]').getAttribute('aria-checked')).toBe('true')
    expect(button('Open Social').disabled).toBe(false)
    expect(host.textContent).toContain('Social is on.')
    expect(host.querySelector('[aria-label="Share workout activity"]').disabled).toBe(false)

    act(() => button('Open Social').click())
    expect(mocks.navs).toEqual([['/social']])
  })

  it('turns off again without deleting any other choice', async () => {
    mocks.S = { modules: { social: true, seasonal: false } }
    await mount()
    await act(async () => {
      host.querySelector('[role="switch"]').click()
      await Promise.resolve()
    })
    expect(mocks.S.modules).toEqual({ social: false, seasonal: false })
    expect(mocks.busy).toBe(1)
  })

  it('turns workout sharing on for today only after Social is on, and off again with the explanation visible', async () => {
    mocks.S = { modules: { social: true } }
    await mount()
    const share = () => host.querySelector('[aria-label="Share workout activity"]')
    expect(share().disabled).toBe(false)
    expect(share().getAttribute('aria-checked')).toBe('false')
    expect(host.textContent).toContain('Shared workouts show your workout name, date, duration, total volume and points. Sets, exercises and notes stay private.')
    expect(host.textContent).toContain('The other members of each circle you belong to can see your shared workouts on that circle’s leaderboard.')
    expect(host.textContent).toContain('Sharing starts on the day you turn it on. Turning it off removes your shared activity from the server.')

    await act(async () => {
      share().click()
      await Promise.resolve()
    })
    expect(mocks.S.socialActivity).toMatchObject({ share: true, version: 1, since: todayISO() })
    expect(mocks.busy).toBe(1)
    await mount()
    expect(share().getAttribute('aria-checked')).toBe('true')

    await act(async () => {
      share().click()
      await Promise.resolve()
    })
    expect(mocks.S.socialActivity.share).toBe(false)
    expect(mocks.S.socialActivity.since).toBeUndefined()
    expect(mocks.busy).toBe(2)
  })

  it('turning Social off also withdraws workout sharing and disables its switch', async () => {
    mocks.S = {
      modules: { social: true },
      socialActivity: { share: true, version: 1, since: '2026-12-21', at: 1 },
    }
    await mount()
    expect(host.querySelector('[aria-label="Share workout activity"]').getAttribute('aria-checked')).toBe('true')
    await act(async () => {
      host.querySelector('[role="switch"]').click()
      await Promise.resolve()
    })
    expect(mocks.S.modules.social).toBe(false)
    expect(mocks.S.socialActivity).toMatchObject({ share: false, version: 1 })
    expect(mocks.S.socialActivity.since).toBeUndefined()
    await mount()
    expect(host.querySelector('[aria-label="Share workout activity"]').disabled).toBe(true)
    expect(host.querySelector('[aria-label="Share workout activity"]').getAttribute('aria-checked')).toBe('false')
  })
})
