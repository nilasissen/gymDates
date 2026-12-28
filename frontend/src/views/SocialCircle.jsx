// Social → one circle: its dashboard, members, role controls, invitations and edit form.
// Everything here calls the circles API; the server decides every role and membership change.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useStore } from '../store/useStore.js'
import { t } from '../lib/i18n.js'
import {
  deleteCircle, getCircle, inviteToCircle, leaveCircle, removeCircleMember, revokeInvitation,
  searchPeople, setCircleRole, socialError, transferCircle, updateCircle,
} from '../lib/social-api.js'
import { socialCall } from '../social/social-call.js'
import { CircleRoleBadge, roleLabel } from '../social/circles-ui.jsx'
import { confirmSheet } from '../sheets.jsx'
import {
  SocialButton, SocialCard, SocialEmptyState, SocialField, SocialNotice, SocialPersonRow,
} from '../social/components/index.js'
import { TextArea, TextField } from '../components/ui.jsx'

export default function SocialCircle() {
  const { id } = useParams()
  const nav = useNavigate()
  const S = useStore(s => s.S)
  const user = useStore(s => s.user)
  const [circle, setCircle] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState('')
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState([])
  const [searching, setSearching] = useState(false)
  const [searchError, setSearchError] = useState('')

  const load = useCallback(async () => {
    if (!id) return
    setLoading(true)
    setError('')
    try {
      const res = await socialCall(() => getCircle(id))
      setCircle(res.circle)
    } catch (e) {
      setError(socialError(e))
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => { load() }, [load])

  // Search stops while typing and only covers accounts the circle does not already hold.
  useEffect(() => {
    if (!circle?.permissions.canInvite) { setResults([]); setSearching(false); return }
    const q = query.trim()
    if (q.length < 2) { setResults([]); setSearching(false); setSearchError(''); return }
    let live = true
    setSearching(true)
    setSearchError('')
    setResults([])
    const tm = setTimeout(async () => {
      try {
        const res = await socialCall(() => searchPeople(q))
        if (!live) return
        const taken = new Set([
          ...circle.members.map(m => m.id),
          ...circle.invitations.map(i => i.user.id),
        ])
        setResults((res.people || []).filter(p => !taken.has(p.id)))
      } catch (e) {
        if (live) setSearchError(socialError(e))
      } finally {
        if (live) setSearching(false)
      }
    }, 250)
    return () => { clearTimeout(tm); live = false }
  }, [query, circle])

  const run = async (key, fn, done) => {
    if (busy) return
    setBusy(key)
    setError('')
    setNotice('')
    try {
      const res = await socialCall(fn)
      if (res?.circle) setCircle(res.circle)
      if (done) done(res)
    } catch (e) {
      setError(socialError(e))
    } finally {
      setBusy('')
    }
  }

  const startEdit = () => {
    setName(circle.name)
    setDescription(circle.description || '')
    setEditing(true)
    setNotice('')
  }

  const saveEdit = async e => {
    e.preventDefault()
    if (!name.trim() || busy) return
    setBusy('edit')
    setError('')
    try {
      const res = await socialCall(() => updateCircle(id, { name: name.trim(), description: description.trim(), rev: circle.rev }))
      setCircle(res.circle)
      setEditing(false)
    } catch (err) {
      setError(socialError(err))
    } finally {
      setBusy('')
    }
  }

  const invite = async person => {
    setBusy('invite:' + person.id)
    setError('')
    setNotice('')
    try {
      const res = await socialCall(() => inviteToCircle(id, { userId: person.id }))
      setCircle(res.circle)
      setNotice(t('Invite sent to {0}.', person.name))
      setQuery('')
      setResults([])
    } catch (e) {
      setError(socialError(e))
    } finally {
      setBusy('')
    }
  }

  const removeMember = member => confirmSheet({
    title: t('Remove {0}?', member.name || t('Someone')),
    confirmText: t('Remove'),
    onConfirm: () => run('remove:' + member.id, () => removeCircleMember(id, member.id)),
  })

  const makeOwner = member => confirmSheet({
    title: t('Set {0} as owner?', member.name || t('Someone')),
    message: t('{0} will own the circle and can delete it. You will stay as an admin.', member.name || t('Someone')),
    confirmText: t('Set as owner'),
    onConfirm: () => run('owner:' + member.id, () => transferCircle(id, member.id)),
  })

  const removeMyself = () => confirmSheet({
    title: t('Leave {0}?', circle.name),
    confirmText: t('Leave'),
    onConfirm: () => run('leave', () => leaveCircle(id), () => nav('/social/circles')),
  })

  const removeCircle = () => confirmSheet({
    title: t('Delete circle'),
    message: t('This deletes {0} for everyone. Its members and invitations go with it.', circle.name),
    confirmText: t('Delete'),
    onConfirm: () => run('delete', () => deleteCircle(id), () => nav('/social/circles')),
  })

  if (!S || !user) {
    return <div className="social-page"><div className="social-page-top">
      <SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/social/circles')}>{t('Circles')}</SocialButton>
    </div>
      <SocialEmptyState icon="personCircle" title={t('Circles need a signed-in profile.')} /></div>
  }

  if (loading && !circle) return <div className="social-page">
    <div className="social-page-top"><SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/social/circles')}>{t('Circles')}</SocialButton></div>
    <p className="social-loading" role="status">{t('Loading…')}</p>
  </div>

  if (!circle) return <div className="social-page">
    <div className="social-page-top"><SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/social/circles')}>{t('Circles')}</SocialButton></div>
    <SocialEmptyState icon="warning" title={t('Something went wrong.')}
      action={<SocialButton variant="primary" onClick={load}>{t('Try again')}</SocialButton>}>
      <p>{error || t('Something went wrong.')}</p>
    </SocialEmptyState>
    <div className="social-center"><SocialButton variant="quiet" onClick={() => nav('/social/circles')}>{t('Circles')}</SocialButton></div>
  </div>

  const members = circle.members
  const invitations = circle.invitations
  const manager = circle.role === 'owner' || circle.role === 'admin'
  const owner = circle.role === 'owner'

  return <div className="social-page social-circle">
    <div className="social-page-top">
      <SocialButton variant="quiet" icon="chevronLeft" onClick={() => nav('/social/circles')}>{t('Circles')}</SocialButton>
    </div>

    <div className="hdr social-hdr social-circle-hdr">
      <div>
        <h1>{circle.name}</h1>
        {circle.description && <div className="sub">{circle.description}</div>}
        <div className="social-role-row">
          <CircleRoleBadge role={circle.role} />
          <span className="social-muted">{t('Members: {0}', circle.counts.members)}</span>
          {manager && <span className="social-muted">{t('Pending invitations: {0}', circle.counts.pendingInvitations)}</span>}
        </div>
      </div>
      <div className="hdr-actions social-hdr-actions">
        <SocialButton icon="chart" onClick={() => nav('/social/circles/' + id + '/leaderboard')}>{t('Leaderboard')}</SocialButton>
        {circle.permissions.canEdit && <SocialButton icon="pencil" onClick={startEdit}>{t('Edit')}</SocialButton>}
        {circle.permissions.canLeave && <SocialButton variant="danger" icon="signOut" onClick={removeMyself}>{t('Leave circle')}</SocialButton>}
        {circle.permissions.canDelete && <SocialButton variant="danger" icon="trash" onClick={removeCircle}>{t('Delete circle')}</SocialButton>}
      </div>
    </div>

    {error && <SocialNotice tone="danger" icon="warning" role="alert">{error}
      <div className="social-retry"><SocialButton size="sm" onClick={load}>{t('Try again')}</SocialButton></div>
    </SocialNotice>}
    {notice && <SocialNotice tone="accent" icon="checkCircle" role="status">{notice}</SocialNotice>}

    {editing && <SocialCard className="social-form-card">
      <h2 className="social-section-title">{t('Edit')}</h2>
      <form onSubmit={saveEdit} className="social-form">
        <SocialField label={t('Circle name')}>
          <TextField value={name} onChange={e => setName(e.target.value)} maxLength={60} autoComplete="off" />
        </SocialField>
        <SocialField label={t('Description (optional)')}>
          <TextArea value={description} onChange={e => setDescription(e.target.value)} maxLength={320} rows={3} />
        </SocialField>
        <div className="social-form-actions">
          <SocialButton type="submit" variant="primary" disabled={busy === 'edit' || !name.trim()}>{t('Save')}</SocialButton>
          <SocialButton onClick={() => setEditing(false)} disabled={busy === 'edit'}>{t('Cancel')}</SocialButton>
        </div>
      </form>
    </SocialCard>}

    <SocialNotice icon="lock">{t('Only the people in this circle can see its members. Invitations stay private.')}</SocialNotice>

    <section className="social-block" aria-labelledby="social-members-title">
      <h2 className="social-section-title" id="social-members-title">{t('Members')}</h2>
      <SocialCard padding="compact">
        {members.map(m => {
          const canRemove = manager && m.role !== 'owner'
            && (owner || m.role === 'member')
          const canPromote = owner && m.role === 'member'
          const canDemote = owner && m.role === 'admin'
          const actions = !m.isYou && (canRemove || canPromote || canDemote)
          return <SocialPersonRow key={m.id} name={m.name || t('Someone')}
            meta={[roleLabel(m.role), m.isYou ? t('You') : null].filter(Boolean).join(' · ')}>
            {actions && <>
              {canPromote && <SocialButton size="sm" onClick={() => run('role:' + m.id, () => setCircleRole(id, m.id, 'admin'))}>{t('Set as admin')}</SocialButton>}
              {canDemote && <SocialButton size="sm" onClick={() => run('role:' + m.id, () => setCircleRole(id, m.id, 'member'))}>{t('Set as member')}</SocialButton>}
              {owner && m.role !== 'owner' && <SocialButton size="sm" onClick={() => makeOwner(m)}>{t('Set as owner')}</SocialButton>}
              {canRemove && <SocialButton size="sm" variant="danger" onClick={() => removeMember(m)}>{t('Remove')}</SocialButton>}
            </>}
          </SocialPersonRow>
        })}
      </SocialCard>
    </section>

    {manager && <section className="social-block" aria-labelledby="social-pending-title">
      <h2 className="social-section-title" id="social-pending-title">{t('Pending invitations')}</h2>
      <SocialCard padding="compact">
        {invitations.length ? invitations.map(inv => <SocialPersonRow key={inv.id}
          name={inv.user.name || t('Someone')}
          meta={t('Invited by {0}', inv.invitedBy.name || t('Someone'))}>
          <SocialButton size="sm" disabled={busy === 'revoke:' + inv.id}
            onClick={() => run('revoke:' + inv.id, () => revokeInvitation(id, inv.id))}>{t('Revoke')}</SocialButton>
        </SocialPersonRow>) : <p className="social-muted social-pad">{t('No invitations waiting.')}</p>}
      </SocialCard>
    </section>}

    {circle.permissions.canInvite && <section className="social-block" aria-labelledby="social-invite-title">
      <h2 className="social-section-title" id="social-invite-title">{t('Invite people')}</h2>
      <SocialCard padding="compact">
        <div className="social-invite-search">
          <SocialField label={t('Search')}>
            <TextField value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" inputMode="search" />
          </SocialField>
          {searchError && <SocialNotice tone="danger" icon="warning" role="alert">{searchError}</SocialNotice>}
          {searching && <p className="social-muted">{t('Searching…')}</p>}
          {!searching && query.trim().length >= 2 && !searchError && !results.length &&
            <p className="social-muted">{t('No matching accounts.')}</p>}
          {results.length > 0 && <div className="social-results">
            {results.map(person => <SocialPersonRow key={person.id} name={person.name}>
              <SocialButton size="sm" type="button" disabled={busy === 'invite:' + person.id}
                onClick={() => invite(person)}>{t('Invite')}</SocialButton>
            </SocialPersonRow>)}
          </div>}
        </div>
      </SocialCard>
    </section>}
  </div>
}
