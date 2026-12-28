// Social uses the existing per-module sync stamp, so turning it on or off on one device never
// touches another device's module choices and a newer Social choice beats an older one.
import { describe, expect, it } from 'vitest'
import { mergeStates, stampEdits } from '../lib/sync-merge.ts'
import { stampPut } from '../../../api/sync-stamps.js'
import { isOn } from '../lib/modules.js'

const clone = v => JSON.parse(JSON.stringify(v))

describe('Social sync', () => {
  it('keeps Social on while another device switches a different module', () => {
    const base = { _ts: 100, unit: 'kg', workouts: [], routines: [], modules: {} }
    const phone = clone(base); phone.modules = { social: true }; phone._ts = 200
    stampEdits(base, phone, 200)
    const laptop = clone(base); laptop.modules = { seasonal: false }; laptop._ts = 300
    stampEdits(base, laptop, 300)
    for (const out of [mergeStates(phone, laptop), mergeStates(laptop, phone)]) {
      expect(isOn(out, 'social')).toBe(true)
      expect(isOn(out, 'seasonal')).toBe(false)
    }
  })

  it('the later Social choice wins, off included, and the server stamps per key', () => {
    const base = { _ts: 100, unit: 'kg', workouts: [], routines: [], modules: { social: true }, edited: { 'modules.social': 100 } }
    const off = clone(base); off.modules.social = false; off._ts = 150
    stampEdits(base, off, 300)
    const out = mergeStates(base, off)
    expect(isOn(out, 'social')).toBe(false)
    expect(out.modules.seasonal).toBeUndefined()

    const before = { _ts: 10, modules: { social: true, seasonal: true }, edited: { 'modules.social': 10, 'modules.seasonal': 10 } }
    const after = structuredClone(before)
    after.modules.social = false
    stampPut(before, after, { overRead: true, now: 100 })
    expect(after.edited['modules.social']).toBe(100)
    expect(after.edited['modules.seasonal']).toBe(10)
  })
})
