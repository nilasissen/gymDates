// Social → Circles: the full list and the create form. Creating a circle is one of the few
// Social writes, and the server is the authority for the name, membership and role.
import { useCallback, useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import { socialEnabled } from '../lib/modules.js'
import { createCircle, listCircles, socialError } from '../lib/social-api.js'
import { socialCall } from '../social/social-call.js'
import { CircleCard } from '../social/circles-ui.jsx'
import {
  SocialButton, SocialCard, SocialEmptyState, SocialField, SocialNotice,
} from '../social/components/index.js'
import { TextArea, TextField } from '../components/ui.jsx'

export default function SocialCircles() {
  const nav = useNavigate()
  const loc = useLocation()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const on = socialEnabled(S) && !!user
  const [circles, setCircles] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [creating, setCreating] = useState(() => new URLSearchParams(loc.search).get('new') === '1')
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    if (!on) { setLoading(false); return }
    setLoading(true)
    setError('')
    try {
      const res = await socialCall(listCircles)
      setCircles(res.circles || [])
    } catch (e) {
      setError(socialError(e))
    } finally {
      setLoading(false)
    }
  }, [on])

  useEffect(() => { load() }, [load])

  const openCreate = () => {
    setCreating(true)
    setFormError('')
  }

  const closeCreate = () => {
    setCreating(false)
    setFormError('')
    setName('')
    setDescription('')
    if (new URLSearchParams(loc.search).has('new')) nav('/social/circles', { replace: true })
  }

  const submit = async e => {
    e.preventDefault()
    if (saving || !name.trim()) return
    setSaving(true)
    setFormError('')
    try {
      const res = await socialCall(() => createCircle({ name: name.trim(), description: description.trim() }))
      nav('/social/circles/' + encodeURIComponent(res.circle.id))
    } catch (err) {
      setFormError(socialError(err))
    } finally {
      setSaving(false)
    }
  }

  if (!user) {
    return <div className="social-page">
      <div className="social-page-top"><SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/settings/account')}>{t('Settings')}</SocialButton></div>
      <div className="hdr social-hdr"><div><h1>{t('Your circles')}</h1></div></div>
      <SocialEmptyState icon="personCircle" title={t('Circles need a signed-in profile.')} />
    </div>
  }

  if (!on) {
    return <div className="social-page">
      <div className="social-page-top"><SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/settings/social')}>{t('Settings')}</SocialButton></div>
      <div className="hdr social-hdr"><div><h1>{t('Your circles')}</h1></div></div>
      <SocialEmptyState icon="personCircle" title={t('Social is off.')}
        action={<SocialButton variant="primary" onClick={() => nav('/settings/social')}>{t('Settings')}</SocialButton>}>
        <p>{t('Social has to be turned on in Settings to use circles.')}</p>
      </SocialEmptyState>
    </div>
  }

  return <div className="social-page">
    <div className="social-page-top">
      <SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/social')}>{t('Social')}</SocialButton>
    </div>
    <div className="hdr social-hdr">
      <div><h1>{t('Your circles')}</h1></div>
      <div className="hdr-actions social-hdr-actions">
        <SocialButton variant="primary" icon="plus" onClick={openCreate}>{t('Create circle')}</SocialButton>
      </div>
    </div>

    {error && <SocialNotice tone="danger" icon="warning" role="alert">{error}
      <div className="social-retry"><SocialButton size="sm" onClick={load}>{t('Try again')}</SocialButton></div>
    </SocialNotice>}

    {creating && <SocialCard className="social-form-card">
      <h2 className="social-section-title">{t('Create circle')}</h2>
      <form onSubmit={submit} className="social-form">
        <SocialField label={t('Circle name')}>
          <TextField value={name} onChange={e => setName(e.target.value)} maxLength={60} autoComplete="off" autoFocus />
        </SocialField>
        <SocialField label={t('Description (optional)')}>
          <TextArea value={description} onChange={e => setDescription(e.target.value)} maxLength={320} rows={3} />
        </SocialField>
        {formError && <SocialNotice tone="danger" icon="warning" role="alert">{formError}</SocialNotice>}
        <div className="social-form-actions">
          <SocialButton type="submit" variant="primary" disabled={saving || !name.trim()}>{t('Create circle')}</SocialButton>
          <SocialButton onClick={closeCreate} disabled={saving}>{t('Cancel')}</SocialButton>
        </div>
      </form>
    </SocialCard>}

    {loading && !circles.length && <p className="social-loading" role="status">{t('Loading…')}</p>}

    {!loading && !error && !circles.length
      ? <SocialEmptyState icon="personCircle" title={t('No circles yet.')}
        action={<SocialButton variant="primary" icon="plus" onClick={openCreate}>{t('Create circle')}</SocialButton>}>
        <p>{t('A circle is a place for the people you train with on this server.')}</p>
      </SocialEmptyState>
      : <div className="social-grid">
        {circles.map(circle => <CircleCard key={circle.id} circle={circle} />)}
      </div>}
  </div>
}
