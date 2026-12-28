// /api/social: circles, membership, invitations and roles, on the signed-in person's account.
//
// Every route is inert unless that profile explicitly switched Social on in Settings. The
// server checks the synced S.modules.social value for every request; a missing value is off.
// No person outside a circle can read its members, and invitations are visible only to the
// invitee and the circle's owners/admins.
import { SocialError } from './store.js';
import { createWindow } from '../rate-limit.js';
import { nameKey } from '../password.js';
import { isIsoDay } from './activity.js';
import { buildLeaderboard, LEADERBOARD_PERIODS, leaderboardPeriodRange } from './leaderboard.js';

export function socialRoutes({
  json,
  readBody,
  readSession,
  store,
  on,
  activityStore,
  readState,
  userById,
  userByName,
  allUsers,
}) {
  // One small, memory-only budget per profile. The same map is emptied on restart; Social data
  // itself is on disk. A retry after a full response is cheap; a loop of searches is not.
  const searches = createWindow({ max: 90, windowMs: 60000 });
  const writes = createWindow({ max: 120, windowMs: 60000 });
  const sweep = setInterval(() => { searches.sweep(); writes.sweep(); }, 60000);
  sweep.unref();

  const fail = (res, e) => json(res, e.status, { error: e.message, code: e.code, ...(e.extra || {}) });

  const guard = ({ write = false, search = false } = {}, fn) => async (req, res) => {
    const user = readSession(req);
    if (!user) return json(res, 401, { error: 'not signed in' });
    if (!on(user)) return json(res, 404, { error: 'social is off', code: 'social-off' });
    const wait = (write ? writes.take(user.id) : 0) || (search ? searches.take(user.id) : 0);
    if (wait) {
      return json(res, 429, { error: 'slow down a little', code: 'rate-limited', retryAfter: wait }, { 'Retry-After': String(wait) });
    }
    try {
      await fn(req, res, user);
    } catch (e) {
      if (e instanceof SocialError) return fail(res, e);
      throw e;
    }
  };

  const visibleUser = target => target && !target.disabled ? target : null;

  return {
    'GET /api/social': guard({}, async (req, res, user) => {
      json(res, 200, store.overview(user.id));
    }),

    'GET /api/social/circles': guard({}, async (req, res, user) => {
      json(res, 200, { circles: store.list(user.id) });
    }),

    'POST /api/social/circles': guard({ write: true }, async (req, res, user) => {
      const body = await readBody(req);
      const circle = store.create(user.id, { name: body.name, description: body.description });
      json(res, 200, { circle });
    }),

    'GET /api/social/circles/{id}': guard({}, async (req, res, user) => {
      json(res, 200, { circle: store.get(user.id, req.circleId) });
    }),

    'PATCH /api/social/circles/{id}': guard({ write: true }, async (req, res, user) => {
      const body = await readBody(req);
      const circle = store.update(user.id, req.circleId, { name: body.name, description: body.description, rev: body.rev });
      json(res, 200, { circle });
    }),

    'DELETE /api/social/circles/{id}': guard({ write: true }, async (req, res, user) => {
      json(res, 200, store.remove(user.id, req.circleId));
    }),

    'POST /api/social/circles/{id}/invite': guard({ write: true }, async (req, res, user) => {
      const body = await readBody(req);
      // Settle the caller's relationship with this circle before resolving an account name or
      // id. Otherwise an outsider could use this route as an account oracle, one name at a time.
      const circle = store.get(user.id, req.circleId);
      if (circle.role === 'member') return json(res, 403, { error: 'not allowed', code: 'forbidden' });
      let target = null;
      if (typeof body.userId === 'string' && body.userId.trim()) target = userById(body.userId.trim());
      else if (typeof body.name === 'string' && body.name.trim()) target = userByName(body.name.trim());
      target = visibleUser(target);
      if (!target) return json(res, 404, { error: 'no such account', code: 'user-not-found' });
      store.invite(user.id, req.circleId, target.id);
      json(res, 200, { circle: store.get(user.id, req.circleId) });
    }),

    'POST /api/social/circles/{id}/leave': guard({ write: true }, async (req, res, user) => {
      json(res, 200, store.leave(user.id, req.circleId));
    }),

    'POST /api/social/circles/{id}/transfer': guard({ write: true }, async (req, res, user) => {
      const body = await readBody(req);
      const circle = store.transfer(user.id, req.circleId, String(body.userId || ''));
      json(res, 200, { circle });
    }),

    'POST /api/social/circles/{id}/role': guard({ write: true }, async (req, res, user) => {
      const body = await readBody(req);
      store.setRole(user.id, req.circleId, String(body.userId || ''), body.role);
      json(res, 200, { circle: store.get(user.id, req.circleId) });
    }),

    'POST /api/social/circles/{id}/remove': guard({ write: true }, async (req, res, user) => {
      const body = await readBody(req);
      store.removeMember(user.id, req.circleId, String(body.userId || ''));
      json(res, 200, { circle: store.get(user.id, req.circleId) });
    }),

    // The circle's weekly or monthly leaderboard. The membership check comes first, so an
    // outsider cannot probe query validation or learn whether anybody shares activity.
    'GET /api/social/circles/{id}/leaderboard': guard({}, async (req, res, user) => {
      const circle = store.get(user.id, req.circleId);
      const query = new URL(req.url, 'http://x').searchParams;
      const period = query.get('period') || 'week';
      const date = query.get('date');
      if (!LEADERBOARD_PERIODS.includes(period)) {
        throw new SocialError(400, 'invalid-period', 'period must be week or month');
      }
      if (!isIsoDay(date)) throw new SocialError(400, 'invalid-date', 'date must be a real YYYY-MM-DD day');
      const range = leaderboardPeriodRange(period, date);

      let viewer = { sharing: false, since: null };
      const participants = [];
      for (const member of circle.members) {
        const account = userById(member.id);
        if (!account || account.disabled) continue;
        const state = readState(member.id);
        const sharing = activityStore.sync(member.id, state);
        if (member.id === user.id) viewer = { sharing: sharing.sharing, since: sharing.since };
        if (!sharing.sharing) continue;
        participants.push({
          id: member.id,
          name: account.name || member.name || '',
          unit: state?.unit === 'lb' ? 'lb' : 'kg',
          events: sharing.events,
        });
      }

      json(res, 200, buildLeaderboard({
        circle: { id: circle.id, name: circle.name },
        period: range,
        participants,
        viewerId: user.id,
        viewerSharing: viewer.sharing,
        viewerSince: viewer.since,
      }));
    }),

    'POST /api/social/circles/{id}/invitations/{inviteId}/revoke': guard({ write: true }, async (req, res, user) => {
      store.revoke(user.id, req.circleId, req.inviteId);
      json(res, 200, { circle: store.get(user.id, req.circleId) });
    }),

    'POST /api/social/invitations/{inviteId}/accept': guard({ write: true }, async (req, res, user) => {
      const { circleId } = store.accept(user.id, req.inviteId);
      json(res, 200, { circle: store.get(user.id, circleId) });
    }),

    'POST /api/social/invitations/{inviteId}/decline': guard({ write: true }, async (req, res, user) => {
      json(res, 200, store.decline(user.id, req.inviteId));
    }),

    // The account directory invitations use. It deliberately returns only id and display name:
    // never an e-mail, sign-in state, workout, role or presence. A disabled account is not shown.
    'GET /api/social/people': guard({ search: true }, async (req, res, user) => {
      const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
      if (Array.from(q).length > 80) return json(res, 400, { error: 'query too long', code: 'query-too-long' });
      if (Array.from(q.trim()).length < 2) return json(res, 200, { people: [] });
      const needle = nameKey(q);
      const people = allUsers()
        .filter(u => !u.disabled && u.id !== user.id && nameKey(u.name).includes(needle))
        .sort((a, b) => Number(!nameKey(a.name).startsWith(needle)) - Number(!nameKey(b.name).startsWith(needle)) || a.name.localeCompare(b.name))
        .slice(0, 20)
        .map(u => ({ id: u.id, name: u.name }));
      json(res, 200, { people });
    }),
  };
}
