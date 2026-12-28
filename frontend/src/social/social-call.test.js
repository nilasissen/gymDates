import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ pushed: 0, uid: 'a' }))
vi.mock('../store/useStore.js', () => ({
  useStore: { getState: () => ({ user: { id: mocks.uid }, pushState: async () => { mocks.pushed += 1 } }) },
}))

import { socialCall } from './social-call.js'

describe('socialCall', () => {
  beforeEach(() => { mocks.pushed = 0; mocks.uid = 'a' })

  it('passes an ordinary answer through and never pushes', async () => {
    await expect(socialCall(async () => ({ circles: [] }))).resolves.toEqual({ circles: [] })
    expect(mocks.pushed).toBe(0)
  })

  it('pushes the freshly enabled setting once, then retries a social-off answer', async () => {
    let calls = 0
    const result = await socialCall(async () => {
      calls += 1
      if (calls === 1) throw Object.assign(new Error('off'), { data: { code: 'social-off' } })
      return { ok: true }
    })
    expect(result).toEqual({ ok: true })
    expect(calls).toBe(2)
    expect(mocks.pushed).toBe(1)
  })

  it('does not retry unrelated refusals', async () => {
    const error = Object.assign(new Error('forbidden'), { data: { code: 'forbidden' } })
    await expect(socialCall(async () => { throw error })).rejects.toBe(error)
    expect(mocks.pushed).toBe(0)
  })

  it('does not push or retry as an account that took over while the call was waiting', async () => {
    const off = Object.assign(new Error('off'), { data: { code: 'social-off' } })
    await expect(socialCall(async () => {
      mocks.uid = 'b'
      throw off
    })).rejects.toBe(off)
    expect(mocks.pushed).toBe(0)
  })
})
