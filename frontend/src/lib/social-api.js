// The circles half of openGym Social. Calls are only made by screens that already checked the
// profile's opt-in; the server independently verifies the same synced setting.
import { api } from './api.js'
import { t } from './i18n.js'

const send = (method, path, body) => api(path, { method, body: JSON.stringify(body || {}) })

export const getSocialOverview = () => api('/api/social')
export const listCircles = () => api('/api/social/circles')
export const getCircle = id => api('/api/social/circles/' + encodeURIComponent(id))
export const getCircleLeaderboard = (id, { period = 'week', date = '' } = {}) => {
  const query = 'period=' + encodeURIComponent(period) + '&date=' + encodeURIComponent(date)
  return api('/api/social/circles/' + encodeURIComponent(id) + '/leaderboard?' + query)
}
export const createCircle = body => send('POST', '/api/social/circles', body)
export const updateCircle = (id, body) => send('PATCH', '/api/social/circles/' + encodeURIComponent(id), body)
export const deleteCircle = id => send('DELETE', '/api/social/circles/' + encodeURIComponent(id))
export const inviteToCircle = (id, body) => send('POST', '/api/social/circles/' + encodeURIComponent(id) + '/invite', body)
export const leaveCircle = id => send('POST', '/api/social/circles/' + encodeURIComponent(id) + '/leave')
export const transferCircle = (id, userId) => send('POST', '/api/social/circles/' + encodeURIComponent(id) + '/transfer', { userId })
export const setCircleRole = (id, userId, role) => send('POST', '/api/social/circles/' + encodeURIComponent(id) + '/role', { userId, role })
export const removeCircleMember = (id, userId) => send('POST', '/api/social/circles/' + encodeURIComponent(id) + '/remove', { userId })
export const revokeInvitation = (circleId, inviteId) => send('POST', '/api/social/circles/' + encodeURIComponent(circleId) + '/invitations/' + encodeURIComponent(inviteId) + '/revoke')
export const acceptInvitation = inviteId => send('POST', '/api/social/invitations/' + encodeURIComponent(inviteId) + '/accept')
export const declineInvitation = inviteId => send('POST', '/api/social/invitations/' + encodeURIComponent(inviteId) + '/decline')
export const searchPeople = q => api('/api/social/people?q=' + encodeURIComponent(q))

/** A circle-route refusal in the app's language. */
export function socialError(e) {
  const code = e?.data?.code || e?.code
  if (e?.status === 401) return t('Circles need a signed-in profile.')
  switch (code) {
    case 'social-off': return t('Social has to be turned on in Settings to use circles.')
    case 'circle-not-found':
    case 'invitation-not-found':
    case 'member-not-found': return t('That circle or invitation is no longer available.')
    case 'user-not-found': return t('No account with that name was found.')
    case 'forbidden': return t('This action is not allowed for your role.')
    case 'circle-name-required':
    case 'circle-name-too-long':
    case 'circle-description-too-long': return t('The name or description is not valid.')
    case 'circle-limit':
    case 'circle-membership-limit':
    case 'circle-full':
    case 'invitee-busy': return t('This circle or person has reached the server’s limit.')
    case 'circle-changed': return t('That circle changed. Reload and try again.')
    case 'invite-self':
    case 'already-member':
    case 'invite-pending': return t('They are already a member or already invited.')
    case 'owner-transfer':
    case 'cannot-change-owner':
    case 'cannot-remove-owner':
    case 'cannot-transfer-self': return t('Ownership has to be transferred before leaving or changing the owner.')
    case 'rate-limited': return t('Slow down a little. Try again in a moment.')
    case 'social-unreadable': return t('Circle data could not be read. Ask the server admin to check it.')
    case 'social-activity-unreadable': return t('Shared activity data could not be read. Ask the server admin to check it.')
    case 'invalid-period':
    case 'invalid-date': return t('That leaderboard request is not valid.')
    case 'query-too-long': return t('That search is too long.')
  }
  return e?.message || t('Something went wrong.')
}
