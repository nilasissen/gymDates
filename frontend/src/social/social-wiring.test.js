import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const read = file => readFileSync(resolve(process.cwd(), '..', file), 'utf8')

describe('Social wiring stays optional', () => {
  it('guards every product Social route with the same opt-in', () => {
    const app = read('frontend/src/App.jsx')
    for (const route of ['/social', '/social/circles', '/social/circles/:id', '/social/circles/:id/leaderboard']) {
      expect(app).toContain(`{isOn(S, 'social') && <Route path="${route}"`)
    }
    for (const name of ['Social', 'SocialCircles', 'SocialCircle', 'SocialCircleLeaderboard']) {
      expect(app).toContain(`<${name} key={user?.id || 'guest'} />`)
    }
    expect(app).toContain("const Social = lazyViewOf(() => import('./views/Social.jsx'))")
    expect(app).toContain("const SocialCircles = lazyViewOf(() => import('./views/SocialCircles.jsx'))")
    expect(app).toContain("const SocialCircle = lazyViewOf(() => import('./views/SocialCircle.jsx'))")
    expect(app).toContain("const SocialCircleLeaderboard = lazyViewOf(() => import('./views/SocialCircleLeaderboard.jsx'))")
  })

  it('registers the Settings opt-in page and row independent of the feature state', () => {
    const pages = read('frontend/src/views/settings-pages.js')
    const settings = read('frontend/src/views/Settings.jsx')
    expect(pages).toContain("social: { title: 'Social'")
    expect(pages).toContain("if (page === 'social') return !!ctx.user && !ctx.demo && !ctx.offline")
    expect(pages).toMatch(/ids: \[[^\]]*'social'/)
    expect(settings).toContain("import SocialSettings from './SocialSettings.jsx'")
    expect(settings).toContain('social: () => <SocialSettings />')
  })

  it('keeps the screens lazy and adds no Social tab', () => {
    const app = read('frontend/src/App.jsx')
    const tab = read('frontend/src/components/TabBar.jsx')
    expect(app).toContain('const Social = lazyViewOf(')
    expect(tab).not.toContain("switchTab('/social')")
    expect(tab).not.toContain("icon=\"personCircle\"")
    expect(tab).toContain("social: 'home'")
  })

  it('does not import Social business data into an existing feature view', () => {
    for (const file of [
      'frontend/src/views/Home.jsx',
      'frontend/src/views/Workout.jsx',
      'frontend/src/views/Stats.jsx',
      'frontend/src/views/Plan.jsx',
    ]) {
      expect(read(file), file).not.toMatch(/from ['"][^'"]*social(?:\/|-api)/)
    }
  })
})
