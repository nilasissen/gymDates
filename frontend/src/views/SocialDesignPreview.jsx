import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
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
} from '../social/components/index.js'

const COLOR_TOKENS = [
  ['--social-surface-page', 'Page surface'],
  ['--social-surface-card', 'Card surface'],
  ['--social-surface-nested', 'Nested surface'],
  ['--social-surface-control', 'Control surface'],
  ['--social-border', 'Border'],
  ['--social-text-primary', 'Primary text'],
  ['--social-text-secondary', 'Secondary text'],
  ['--social-accent', 'Accent'],
  ['--social-accent-ink', 'Accent ink'],
  ['--social-success-ink', 'Success ink'],
  ['--social-warning-ink', 'Warning ink'],
  ['--social-danger-ink', 'Danger ink'],
]

const TYPE_TOKENS = [
  ['--social-text-page', 'Page'],
  ['--social-text-title', 'Title'],
  ['--social-text-body', 'Body'],
  ['--social-text-footnote', 'Footnote'],
  ['--social-text-caption', 'Caption'],
]

const SPACE_TOKENS = [
  '--social-space-1',
  '--social-space-2',
  '--social-space-3',
  '--social-space-4',
  '--social-space-5',
  '--social-space-6',
  '--social-space-8',
]

/**
 * Internal Phase 0 design-system preview. It reads no social data and has no navigation entry.
 * The sample copy is intentionally English; product social strings arrive with Phase 1.
 */
export default function SocialDesignPreview() {
  const nav = useNavigate()

  return (
    <div className="social-preview">
      <div className="hdr">
        <button
          type="button"
          className="iconbtn"
          data-back="/home"
          onClick={() => nav('/home')}
          aria-label={t('Back')}
        >
          <Icon name="chevronLeft" />
        </button>
        <div style={{ flex: 1, marginInlineStart: 'var(--social-space-3)' }}>
          <h1>Social design system</h1>
          <div className="sub">Phase 0 preview. Theme and accent come from the active profile.</div>
        </div>
      </div>

      <SocialNotice tone="accent" icon="lock" title="Internal design preview">
        This page verifies the social tokens and components. It is not a product social screen.
      </SocialNotice>

      <section className="social-preview-section" aria-labelledby="social-preview-tokens">
        <h2 className="social-preview-heading" id="social-preview-tokens">Tokens</h2>
        <p className="social-preview-lede">
          Social colors alias the existing openGym theme. Switch theme or accent in Settings to
          verify the preview without changing this page.
        </p>
        <SocialCard>
          <div className="social-token-grid">
            {COLOR_TOKENS.map(([token, label]) => (
              <div className="social-token" key={token} title={token}>
                <span className="social-token-swatch" style={{ background: `var(${token})` }} />
                <span className="social-token-name">{token}</span>
                <span>{label}</span>
              </div>
            ))}
          </div>
        </SocialCard>
        <SocialCard>
          <div className="social-preview-stack">
            {TYPE_TOKENS.map(([token, label]) => (
              <div className="social-preview-row" key={token}>
                <span
                  style={{
                    fontSize: `var(${token})`,
                    lineHeight: 'var(--social-line-tight)',
                    fontWeight: token === '--social-text-page' ? 700 : 600,
                  }}
                >
                  Social type
                </span>
                <span className="social-preview-footer">{label} · {token}</span>
              </div>
            ))}
            <div className="social-preview-row" role="img" aria-label="Spacing scale">
              {SPACE_TOKENS.map(token => (
                <span
                  key={token}
                  title={token}
                  style={{
                    display: 'inline-block',
                    width: `var(${token})`,
                    height: 'var(--social-space-2)',
                    borderRadius: 'var(--social-radius-pill)',
                    background: 'var(--social-accent)',
                  }}
                />
              ))}
            </div>
          </div>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-buttons">
        <h2 className="social-preview-heading" id="social-preview-buttons">Buttons</h2>
        <SocialCard>
          <div className="social-preview-row">
            <SocialButton variant="primary" icon="check">Save profile</SocialButton>
            <SocialButton variant="secondary" icon="plus">Add friend</SocialButton>
            <SocialButton variant="quiet">Cancel</SocialButton>
            <SocialButton variant="danger" icon="shield">Block</SocialButton>
          </div>
          <div className="social-preview-row" style={{ marginTop: 'var(--social-space-3)' }}>
            <SocialButton size="sm" variant="primary" icon="check">Accept</SocialButton>
            <SocialButton size="sm" variant="secondary">Decline</SocialButton>
            <SocialButton size="sm" variant="secondary" disabled>Pending</SocialButton>
            <SocialButton variant="secondary" icon="more" aria-label="More actions" />
          </div>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-badges">
        <h2 className="social-preview-heading" id="social-preview-badges">Badges</h2>
        <SocialCard>
          <div className="social-preview-row">
            <SocialBadge>Friends</SocialBadge>
            <SocialBadge tone="accent" icon="lock">Friends only</SocialBadge>
            <SocialBadge tone="success" icon="check">Online</SocialBadge>
            <SocialBadge tone="warning" icon="clock">Pending</SocialBadge>
            <SocialBadge tone="danger" icon="shield">Blocked</SocialBadge>
          </div>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-avatars">
        <h2 className="social-preview-heading" id="social-preview-avatars">Avatars</h2>
        <SocialCard>
          <div className="social-preview-row">
            <SocialAvatar name="Anna Smith" size="sm" />
            <SocialAvatar name="Anna Smith" size="md" status="online" statusLabel="Online" />
            <SocialAvatar name="Miguel" size="lg" status="offline" statusLabel="Offline" />
            <SocialAvatar name="Sam" size="xl" />
            <SocialAvatar decorative />
          </div>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-people">
        <h2 className="social-preview-heading" id="social-preview-people">People</h2>
        <SocialCard padding="compact">
          <SocialPersonRow
            name="Anna Smith"
            meta="@anna · 12 friends"
            avatarStatus="online"
            avatarStatusLabel="Online"
          >
            <SocialButton size="sm" variant="secondary" icon="plus">Add</SocialButton>
          </SocialPersonRow>
          <SocialPersonRow name="Miguel Santos" meta="@miguel · 4 friends">
            <SocialBadge tone="warning">Pending</SocialBadge>
          </SocialPersonRow>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-card">
        <h2 className="social-preview-heading" id="social-preview-card">Profile card</h2>
        <SocialCard>
          <div className="social-profile-demo">
            <SocialAvatar name="Anna Smith" size="xl" />
            <div>
              <h3>Anna Smith</h3>
              <p>@anna</p>
            </div>
          </div>
          <div className="social-preview-actions">
            <SocialBadge tone="accent" icon="lock">Friends only</SocialBadge>
          </div>
          <p className="social-preview-lede" style={{ marginTop: 'var(--social-space-4)', marginBottom: 0 }}>
            A sample profile composition using the shared avatar, badge, card and button styles.
          </p>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-fields">
        <h2 className="social-preview-heading" id="social-preview-fields">Fields</h2>
        <SocialCard>
          <div className="social-preview-stack">
            <SocialField label="Display name" hint="Shown to friends and in search.">
              <TextField defaultValue="Anna Smith" />
            </SocialField>
            <SocialField label="Handle" error="That handle is already taken.">
              <TextField defaultValue="anna" />
            </SocialField>
          </div>
        </SocialCard>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-notices">
        <h2 className="social-preview-heading" id="social-preview-notices">Notices</h2>
        <div className="social-preview-stack">
          <SocialNotice tone="info" icon="info" title="Profile visibility">
            Only accepted friends can see your profile.
          </SocialNotice>
          <SocialNotice tone="accent" icon="lock" title="Friends only">
            Change who can find you and who can see your profile in privacy settings.
          </SocialNotice>
          <SocialNotice tone="warning" icon="warning" title="Pending request">
            You have one incoming friend request.
          </SocialNotice>
          <SocialNotice tone="danger" icon="flag" title="Report a profile">
            Reports go to the instance maintainer. The person is not notified.
          </SocialNotice>
        </div>
      </section>

      <section className="social-preview-section" aria-labelledby="social-preview-empty">
        <h2 className="social-preview-heading" id="social-preview-empty">Empty state</h2>
        <SocialEmptyState
          icon="person"
          title="No friends yet"
          action={<SocialButton variant="primary" icon="magnifier">Find people</SocialButton>}
        >
          Friends you add will appear here.
        </SocialEmptyState>
      </section>

      <p className="social-preview-footer">
        The authoritative token map and component scope live in
        docs/design/opengym-social-design.json.
      </p>
    </div>
  )
}
