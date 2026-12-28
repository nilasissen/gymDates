import { afterEach, describe, expect, it } from 'vitest'
import {
  isOn, moduleStates, onCount, presetModules, presetOf, setSocialEnabled, moduleBuilt, applyPreset, MODULE_IDS,
} from '../lib/modules.js'
import { setOfflineBuild, OFFLINE_OFF_MODULES } from '../lib/build-caps.js'

afterEach(() => setOfflineBuild(false))

describe('Social is an explicit opt-in', () => {
  it('is off when the key is missing and on only after an explicit true', () => {
    expect(isOn({}, 'social')).toBe(false)
    expect(isOn({ modules: {} }, 'social')).toBe(false)
    expect(isOn({ modules: { social: false } }, 'social')).toBe(false)
    expect(isOn({ modules: { social: true } }, 'social')).toBe(true)
    expect(moduleBuilt('social')).toBe(true)
  })

  it('writes its own synced key without disturbing other module choices', () => {
    const s = { modules: { seasonal: false } }
    setSocialEnabled(s, true)
    expect(s.modules).toEqual({ seasonal: false, social: true })
    expect(isOn(s, 'seasonal')).toBe(false)
    expect(isOn(s, 'social')).toBe(true)
    setSocialEnabled(s, false)
    expect(s.modules.social).toBe(false)
  })

  it('changes no existing module default, preset or count', () => {
    expect(moduleStates({}).social).toBeUndefined()
    expect(presetOf({})).toBe('all')
    expect(onCount({})).toBe(MODULE_IDS.length)
    for (const p of ['training', 'body', 'all']) expect(presetModules(p).social).toBeUndefined()
    for (const id of ['effort', 'plates', 'body', 'coach']) expect(isOn({}, id)).toBe(true)
  })

  it('survives a preset change, which never owns its key', () => {
    const s = { modules: { social: true } }
    applyPreset(s, 'training')
    expect(isOn(s, 'social')).toBe(true)
    expect(isOn(s, 'seasonal')).toBe(false)
  })

  it('turning Social off withdraws workout sharing, and returning does not revive it', () => {
    const s = {
      modules: { social: true },
      socialActivity: { share: true, version: 1, since: '2026-12-21', at: 1 },
    }
    setSocialEnabled(s, true)
    expect(s.socialActivity.share).toBe(true, 'a repeated on is not a consent change')
    setSocialEnabled(s, false)
    expect(s.socialActivity).toMatchObject({ share: false, version: 1 })
    expect(s.socialActivity.since).toBeUndefined()
    setSocialEnabled(s, true)
    expect(s.socialActivity.share).toBe(false)
  })

  it('is unavailable in openGym Offline, which has no network, without losing the choice', () => {
    expect(OFFLINE_OFF_MODULES).toContain('social')
    const s = { modules: { social: true } }
    setOfflineBuild(true)
    expect(isOn(s, 'social')).toBe(false)
    expect(moduleBuilt('social')).toBe(false)
    expect(s.modules.social).toBe(true)
  })
})
