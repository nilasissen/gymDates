// Social home and circles dashboard. Circles are the only Phase 2 surface: no feed, no workout
// activity, and no background request while the profile's Social opt-in is off.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { socialEnabled } from '../lib/modules.js'
import {
  acceptInvitation, declineInvitation, getSocialOverview, socialError,
} from '../lib/social-api.js'
import { socialCall } from '../social/social-call.js'
import { CircleCard } from '../social/circles-ui.jsx'
import {
  SocialButton, SocialCard, SocialEmptyState, SocialNotice,
} from '../social/components/index.js'

export default function Social() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const on = socialEnabled(S) && !!user
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    if (!on) { setLoading(false); return }
    setLoading(true)
    setError('')
    try {
      setData(await socialCall(getSocialOverview))
    } catch (e) {
      setError(socialError(e))
    } finally {
      setLoading(false)
    }
  }, [on])

  useEffect(() => { load() }, [load])

  const act = async (id, run, after) => {
    setBusy(id)
    setError('')
    try {
      await socialCall(run)
      if (after) after()
      else await load()
    } catch (e) {
      setError(socialError(e))
    } finally {
      setBusy('')
    }
  }

  if (!user) {
    return <div className="social-page">
      <div className="hdr social-hdr"><div><h1>{t('Social')}</h1></div></div>
      <SocialEmptyState icon="personCircle" title={t('Circles need a signed-in profile.')}
        action={<SocialButton variant="primary" onClick={() => nav('/settings/account')}>{t('Settings')}</SocialButton>} />
    </div>
  }

  if (!on) {
    return <div className="social-page">
      <div className="hdr social-hdr"><div><h1>{t('Social')}</h1></div></div>
      <SocialEmptyState icon="personCircle" title={t('Social is off.')}
        action={<SocialButton variant="primary" onClick={() => nav('/settings/social')}>{t('Settings')}</SocialButton>}>
        <p>{t('Social has to be turned on in Settings to use circles.')}</p>
      </SocialEmptyState>
    </div>
  }

  return <div className="social-page">
    <div className="hdr social-hdr">
      <div>
        <h1>{t('Social')}</h1>
        <div className="sub">{t('Circles and invitations.')}</div>
      </div>
      <div className="hdr-actions social-hdr-actions">
        <SocialButton variant="primary" icon="plus" onClick={() => nav('/social/circles?new=1')}>{t('Create circle')}</SocialButton>
        <SocialButton icon="list" onClick={() => nav('/social/circles')}>{t('All circles')}</SocialButton>
      </div>
    </div>

    {error && <SocialNotice tone="danger" icon="warning" role="alert">{error}
      <div className="social-retry"><SocialButton size="sm" onClick={load}>{t('Try again')}</SocialButton></div>
    </SocialNotice>}

    {loading && !data && <p className="social-loading" role="status">{t('Loading…')}</p>}

    {data && <>
      <ul className="social-stats" aria-label={t('Circle dashboard')}>
        <li><strong>{data.stats.circles}</strong><span>{t('Circles')}</span></li>
        <li><strong>{data.stats.owned}</strong><span>{t('Owned')}</span></li>
        <li><strong>{data.stats.admin}</strong><span>{t('Admin')}</span></li>
        <li><strong>{data.stats.invitations}</strong><span>{t('Invitations')}</span></li>
      </ul>

      <section className="social-block" aria-labelledby="social-invitations-title">
        <h2 className="social-section-title" id="social-invitations-title">{t('Invitations')}</h2>
        {data.invitations.length ? <div className="social-list">
          {data.invitations.map(inv => <SocialCard key={inv.id} padding="compact" className="social-invitation">
            <div className="social-invitation-copy">
              <strong>{inv.circle.name}</strong>
              <span>{t('Invited by {0}', inv.invitedBy.name || t('Someone'))}</span>
              <span>{t('Members: {0}', inv.circle.memberCount)}</span>
            </div>
            <div className="social-invitation-actions">
              <SocialButton size="sm" variant="primary" disabled={busy === inv.id}
                onClick={() => act(inv.id, () => acceptInvitation(inv.id), () => nav('/social/circles/' + encodeURIComponent(inv.circle.id)))}>{t('Accept invitation')}</SocialButton>
              <SocialButton size="sm" disabled={busy === inv.id}
                onClick={() => act(inv.id, () => declineInvitation(inv.id))}>{t('Decline invitation')}</SocialButton>
            </div>
          </SocialCard>)}
        </div> : <p className="social-muted">{t('No invitations waiting.')}</p>}
      </section>

      <section className="social-block" aria-labelledby="social-circles-title">
        <h2 className="social-section-title" id="social-circles-title">{t('Your circles')}</h2>
        {data.circles.length ? <div className="social-grid">
          {data.circles.slice(0, 4).map(circle => <CircleCard key={circle.id} circle={circle} />)}
        </div> : <SocialEmptyState icon="personCircle" title={t('No circles yet.')}
          action={<SocialButton variant="primary" icon="plus" onClick={() => nav('/social/circles?new=1')}>{t('Create circle')}</SocialButton>}>
          <p>{t('A circle is a place for the people you train with on this server.')}</p>
        </SocialEmptyState>}
      </section>
    </>}
  </div>
}
