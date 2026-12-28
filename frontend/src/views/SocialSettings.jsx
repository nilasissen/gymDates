// Settings → Social. Social is an explicit opt-in and off for every profile that has not chosen
// it. The switch is the only place that turns it on; the dedicated Social screens never do.
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { socialEnabled, setSocialEnabled } from '../lib/modules.js'
import { activitySharing, setActivitySharing } from '../lib/social-activity.js'
import { SocialButton, SocialNotice } from '../social/components/index.js'
import { Section, Row, Switch } from '../components/ui.jsx'

export default function SocialSettings() {
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const update = useStore(s => s.update)
  const pushState = useStore(s => s.pushState)
  const [busy, setBusy] = useState(false)
  const on = socialEnabled(S)
  const sharing = on && activitySharing(S)

  const flip = async value => {
    if (busy || value === on) return
    setBusy(true)
    update(s => setSocialEnabled(s, value))
    try { await pushState() } finally { setBusy(false) }
  }

  const flipSharing = async value => {
    if (busy || value === sharing) return
    setBusy(true)
    update(s => setActivitySharing(s, value))
    try { await pushState() } finally { setBusy(false) }
  }

  return <div className="social-page social-settings">
    <Section>
      <Row icon="personCircle" iconTint="var(--acc)" title={t('Social')} subtitle={t('Circles and invitations')}>
        <Switch checked={on} disabled={busy} onChange={flip} aria-label={t('Social')} />
      </Row>
    </Section>
    <SocialNotice tone={on ? 'accent' : 'info'} icon={on ? 'checkCircle' : 'info'}>
      {on ? t('Social is on.') : t('Social is off. Nothing is sent to the server until you turn it on.')}
    </SocialNotice>
    <Section>
      <Row icon="lock" iconTint="var(--acc)" title={t('Share workout activity')} subtitle={t('For circle leaderboards')}>
        <Switch checked={sharing} disabled={!on || busy} onChange={flipSharing} aria-label={t('Share workout activity')} />
      </Row>
    </Section>
    {on && <SocialNotice tone={sharing ? 'accent' : 'info'} icon="lock">
      <p>{t('Shared workouts show your workout name, date, duration, total volume and points. Sets, exercises and notes stay private.')}</p>
      <p>{t('The other members of each circle you belong to can see your shared workouts on that circle’s leaderboard.')}</p>
      <p>{t('Sharing starts on the day you turn it on. Turning it off removes your shared activity from the server.')}</p>
    </SocialNotice>}
    <div className="social-settings-actions">
      <SocialButton variant="primary" icon="personCircle" disabled={!on || busy}
        onClick={() => nav('/social')}>{t('Open Social')}</SocialButton>
    </div>
    <div className="social-settings-foot">
      <p>{t('Circles are private to their members')}</p>
      <p>{t('Turning Social off hides its screens and stops its server requests. Your circles, members and invitations stay on your server.')}</p>
      <p>{t('Turning Social off also turns off workout sharing.')}</p>
    </div>
  </div>
}
