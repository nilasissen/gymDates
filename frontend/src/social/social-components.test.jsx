// @vitest-environment happy-dom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TextField } from '../components/ui.jsx'
import {
  SocialAvatar,
  SocialBadge,
  SocialButton,
  SocialCard,
  SocialEmptyState,
  SocialField,
  SocialNotice,
  SocialPersonRow,
} from './components/index.js'
import SocialDesignPreview from '../views/SocialDesignPreview.jsx'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

let host, root
beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const mount = async element => {
  await act(async () => {
    root.render(element)
  })
}

describe('Social design components', () => {
  it('renders each button variant, size, icon and disabled state', async () => {
    const onClick = vi.fn()
    await mount(
      <div>
        <SocialButton variant="primary" icon="plus" onClick={onClick}>Add friend</SocialButton>
        <SocialButton size="sm" variant="secondary" disabled>Pending</SocialButton>
        <SocialButton variant="danger" iconAfter="chevronRight">Block</SocialButton>
      </div>,
    )
    const buttons = host.querySelectorAll('button')
    expect(buttons).toHaveLength(3)
    expect(buttons[0].dataset.variant).toBe('primary')
    expect(buttons[0].querySelector('[data-icon="plus"]')).toBeTruthy()
    expect(buttons[1].dataset.size).toBe('sm')
    expect(buttons[1].disabled).toBe(true)
    expect(buttons[2].querySelector('[data-icon="chevronRight"]')).toBeTruthy()
    await act(async () => {
      buttons[0].click()
    })
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('renders an avatar fallback, image and accessible presence', async () => {
    await mount(<SocialAvatar name="Anna Smith" size="lg" status="online" statusLabel="Online" />)
    const avatar = host.querySelector('.social-avatar')
    expect(avatar.getAttribute('role')).toBe('img')
    expect(avatar.getAttribute('aria-label')).toBe('Anna Smith, Online')
    expect(avatar.getAttribute('data-size')).toBe('lg')
    expect(host.querySelector('.social-avatar-fallback').textContent).toBe('A')

    await mount(<SocialAvatar name="Miguel" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" status="offline" statusLabel="Offline" />)
    expect(host.querySelector('.social-avatar img').getAttribute('alt')).toBe('')
    expect(host.querySelector('.social-avatar').getAttribute('aria-label')).toBe('Miguel, Offline')

    await mount(<SocialAvatar name="Miguel" decorative />)
    expect(host.querySelector('.social-avatar').getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('.social-avatar').getAttribute('role')).toBeNull()
  })

  it('renders cards, badges and the status tones', async () => {
    await mount(
      <SocialCard as="section" tone="nested" padding="compact">
        <SocialBadge tone="accent" icon="lock">Friends only</SocialBadge>
        <SocialBadge tone="success" icon="check">Online</SocialBadge>
        <SocialBadge tone="warning" icon="clock">Pending</SocialBadge>
        <SocialBadge tone="danger" icon="shield">Blocked</SocialBadge>
      </SocialCard>,
    )
    const card = host.querySelector('section')
    expect(card.className).toContain('social-card')
    expect(card.dataset.tone).toBe('nested')
    expect(card.dataset.padding).toBe('compact')
    expect([...host.querySelectorAll('.social-badge')].map(b => b.dataset.tone)).toEqual(['accent', 'success', 'warning', 'danger'])
    expect(host.querySelector('.social-badge [data-icon="lock"]')).toBeTruthy()
  })

  it('associates labels, hints and errors with the child field', async () => {
    await mount(
      <SocialField label="Handle" hint="Shown to friends and in search.">
        <TextField defaultValue="anna" />
      </SocialField>,
    )
    let input = host.querySelector('input')
    const hint = host.querySelector('.social-field-hint')
    expect(host.querySelector('label').htmlFor).toBe(input.id)
    expect(input.getAttribute('aria-describedby')).toBe(hint.id)
    expect(hint.textContent).toContain('Shown to friends')

    await mount(
      <SocialField label="Handle" error="That handle is already taken.">
        <TextField defaultValue="anna" />
      </SocialField>,
    )
    input = host.querySelector('input')
    const error = host.querySelector('.social-field-error')
    expect(input.getAttribute('aria-describedby')).toBe(error.id)
    expect(input.getAttribute('aria-invalid')).toBe('true')
    expect(error.getAttribute('role')).toBe('alert')
  })

  it('renders notices, empty states and person rows', async () => {
    await mount(
      <div>
        <SocialNotice tone="warning" icon="warning" title="Pending request">
          You have one incoming friend request.
        </SocialNotice>
        <SocialEmptyState
          title="No friends yet"
          action={<SocialButton>Find people</SocialButton>}
        >
          Friends you add will appear here.
        </SocialEmptyState>
        <SocialPersonRow
          name="Anna Smith"
          meta="@anna"
          avatarStatus="online"
          avatarStatusLabel="Online"
        >
          <SocialButton size="sm">Add</SocialButton>
        </SocialPersonRow>
      </div>,
    )
    const notice = host.querySelector('.social-notice')
    expect(notice.dataset.tone).toBe('warning')
    expect(notice.textContent).toContain('Pending request')
    expect(host.querySelector('.social-empty h2').textContent).toBe('No friends yet')
    expect(host.querySelector('.social-empty-action button')).toBeTruthy()
    expect(host.querySelector('.social-person-name').textContent).toBe('Anna Smith')
    expect(host.querySelector('.social-person-row .social-avatar').getAttribute('aria-hidden')).toBe('true')
    expect(host.querySelector('.social-person-row .vh').textContent).toBe('Online')
    expect(host.querySelector('.social-person-actions button')).toBeTruthy()
  })

  it('falls back to the status value at the accessible presence label', async () => {
    await mount(<SocialPersonRow name="Sam" avatarStatus="online" />)
    expect(host.querySelector('.social-person-row .vh').textContent).toBe('online')
  })

  it('renders the full design preview', async () => {
    await mount(
      <MemoryRouter>
        <SocialDesignPreview />
      </MemoryRouter>,
    )
    expect(host.querySelector('h1').textContent).toBe('Social design system')
    const headings = [...host.querySelectorAll('h2')].map(heading => heading.textContent)
    expect(headings).toEqual(expect.arrayContaining([
      'Tokens',
      'Buttons',
      'Badges',
      'Avatars',
      'People',
      'Profile card',
      'Fields',
      'Notices',
      'Empty state',
    ]))
    for (const selector of [
      '.social-card',
      '.social-button',
      '.social-avatar',
      '.social-badge',
      '.social-field',
      '.social-notice',
      '.social-empty',
      '.social-person-row',
    ]) {
      expect(host.querySelector(selector), selector).toBeTruthy()
    }
  })
})
