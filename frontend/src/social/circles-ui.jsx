// Small circle pieces shared by the dashboard and the circle list.
import { useNavigate } from 'react-router-dom'
import { t } from '../lib/i18n.js'
import Icon from '../components/Icon.jsx'
import { SocialBadge, SocialCard } from './components/index.js'

export const roleLabel = role => role === 'owner' ? t('Owner') : role === 'admin' ? t('Admin') : t('Member')

export function CircleRoleBadge({ role }) {
  return <SocialBadge tone={role === 'owner' ? 'accent' : undefined}
    icon={role === 'owner' ? 'crown' : role === 'admin' ? 'shield' : undefined}>{roleLabel(role)}</SocialBadge>
}

export function CircleCard({ circle, onOpen }) {
  const nav = useNavigate()
  const open = onOpen || (() => nav('/social/circles/' + encodeURIComponent(circle.id)))
  return <SocialCard padding="compact" className="social-circle-card">
    <button type="button" className="social-circle-main" onClick={open}>
      <span className="social-circle-mark" aria-hidden="true"><Icon name="personCircle" /></span>
      <span className="social-circle-copy">
        <span className="social-circle-name">{circle.name}</span>
        <span className="social-circle-meta">
          {circle.role && <CircleRoleBadge role={circle.role} />}
          <span>{t('Members: {0}', circle.memberCount)}</span>
        </span>
      </span>
      <Icon name="chevronRight" className="social-circle-arrow" />
    </button>
    {circle.description && <p className="social-circle-desc">{circle.description}</p>}
  </SocialCard>
}
