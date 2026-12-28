import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const repo = resolve(process.cwd(), '..')
const read = file => readFileSync(resolve(repo, file), 'utf8')
const design = JSON.parse(read('docs/design/opengym-social-design.json'))
const css = read('frontend/src/social/social.css').replace(/\/\*[\s\S]*?\*\//g, '')
const indexCss = read('frontend/src/index.css').replace(/\/\*[\s\S]*?\*\//g, '')
const app = read('frontend/src/App.jsx')
const main = read('frontend/src/main.jsx')

const declaredTokens = [...css.matchAll(/(--[a-z0-9-]+):/g)].map(match => match[1])
const socialTokens = new Set(declaredTokens.filter(token => token.startsWith('--social-')))
const existingTokens = new Set([...indexCss.matchAll(/(--[a-z0-9-]+):/g)].map(match => match[1]))
const expectedTokens = Object.fromEntries(
  Object.values(design.tokens).flatMap(group => Object.entries(group)),
)
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

describe('Social design system contract', () => {
  it('is parsed from the centralized design JSON', () => {
    expect(design.schemaVersion).toBe('1.0.0')
    expect(design.module.id).toBe('social')
    expect(design.module.optional).toBe(true)
    expect(design.module.defaultEnabled).toBe(false)
  })

  it('declares every design token with its JSON value', () => {
    for (const [name, value] of Object.entries(expectedTokens)) {
      const declaration = new RegExp(`--${escape(name)}:\\s*${escape(value)};`)
      expect(css, name).toMatch(declaration)
      expect(socialTokens.has(`--${name}`), name).toBe(true)
    }
    expect([...socialTokens].sort()).toEqual(Object.keys(expectedTokens).map(name => `--${name}`).sort())
  })

  it('only defines new social-prefixed variables', () => {
    for (const token of declaredTokens) expect(token.startsWith('--social-'), token).toBe(true)
  })

  it('uses tokens rather than hardcoded colors', () => {
    expect(css).not.toMatch(/(#[0-9a-f]{3,8}\b|rgba?\(|hsla?\()/i)
  })

  it('aliases only tokens declared by the existing theme', () => {
    const aliases = [...css.matchAll(/var\((--[a-z0-9-]+)/g)].map(match => match[1])
    for (const token of aliases) {
      if (token.startsWith('--social-')) continue
      expect(existingTokens.has(token), token).toBe(true)
    }
  })

  it('scopes every selector to the social layer', () => {
    const rules = [...css.matchAll(/([^{}]+)\{/g)]
      .map(match => match[1].trim())
      .filter(selector => !selector.startsWith('@'))
    for (const rule of rules) {
      for (const selector of rule.split(',').map(part => part.trim())) {
        expect(selector === ':root' || selector.startsWith('.social-'), selector).toBe(true)
      }
    }
  })

  it('lists a real source file for every component', () => {
    for (const component of design.components) {
      expect(existsSync(resolve(repo, component.file)), component.name).toBe(true)
    }
  })

  it('keeps the preview lazy and the existing routes intact', () => {
    expect(app).toContain("const SocialDesignPreview = lazyViewOf(() => import('./views/SocialDesignPreview.jsx'))")
    expect(app).toContain("{isOn(S, 'social') && <Route path=\"/social/design\" element={<SocialDesignPreview />} />}")
    for (const path of ['/home', '/plan', '/workout', '/stats', '/history', '/library', '/settings']) {
      expect(app).toContain(`<Route path="${path}"`)
    }
    expect(main).toContain("import './social/social.css'")
  })
})
