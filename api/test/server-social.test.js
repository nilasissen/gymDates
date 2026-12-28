/* Social circles through the real server: the per-profile opt-in, authentication, invitations,
 * relationship privacy, roles and the persisted social.json. A fresh server per test keeps the
 * session minting and the synced module setting independent from the store unit tests. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { boundPort, assertMode } from './helpers.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SECRET = crypto.randomBytes(32).toString('hex');
const mint = uid => {
  const payload = `${uid}:${Date.now() + 86400000}:0`;
  return payload + '.' + crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
};

async function start(t, { on = ['a', 'b', 'c'] } = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-social-server-'));
  fs.writeFileSync(path.join(dataDir, 'secret'), SECRET, { mode: 0o600 });
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({
    users: [
      { id: 'a', name: 'Ada', created: new Date().toISOString() },
      { id: 'b', name: 'Ben', created: new Date().toISOString() },
      { id: 'c', name: 'Cy', created: new Date().toISOString() },
      { id: 'disabled', name: 'Disabled Dana', created: new Date().toISOString(), disabled: true },
    ],
    creds: [], subs: [], invites: [],
  }));
  for (const uid of ['a', 'b', 'c']) {
    fs.writeFileSync(path.join(dataDir, `state-${uid}.json`), JSON.stringify({
      unit: 'kg', workouts: [], routines: [], modules: on.includes(uid) ? { social: true } : {},
    }));
  }
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN: 'http://localhost:8080', RP_ID: 'localhost', MEDIA_UPLOADS: '0', AUDIT_LOG: '0' },
  });
  const h = { api: '', log: '', dataDir };
  child.stdout.on('data', d => { h.log += d; });
  child.stderr.on('data', d => { h.log += d; });
  t.after(() => { child.kill('SIGKILL'); fs.rmSync(dataDir, { recursive: true, force: true }); });
  h.port = await boundPort(child, () => h.log);
  h.api = `http://127.0.0.1:${h.port}`;
  h.call = async (uid, method, route, body) => {
    const headers = { Origin: 'http://localhost:8080' };
    if (uid) headers.Cookie = `gymsid=${mint(uid)}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const r = await fetch(h.api + route, { method, headers, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) });
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { /* non-JSON is a test failure whose body matters */ }
    return { status: r.status, body: data, text };
  };
  return h;
}

/** Change one profile through the real sync route, the way another device would. */
async function saveState(h, uid, patch) {
  const current = await h.call(uid, 'GET', '/api/data');
  assert.equal(current.status, 200);
  const saved = await h.call(uid, 'PUT', '/api/data', {
    state: { ...current.body.state, ...patch },
    baseRev: current.body.rev,
  });
  assert.equal(saved.status, 200, saved.text);
  return saved.body;
}

const sharedWorkouts = [
  {
    id: 'w-before', d: '2026-12-20', name: 'Before sharing', start: 1797757200000, end: 1797759000000,
    vol: 100, entries: [{ id: 'private-ex', sets: [{ w: 100, r: 5, done: true }] }],
  },
  {
    id: 'w-first', d: '2026-12-21', name: 'Leg day', start: 1797843600000, end: 1797846300000,
    vol: 600, note: 'private note', entries: [{ id: 'private-ex', sets: [{ w: 100, r: 5, done: true }] }],
  },
  {
    id: 'w-next', d: '2026-12-22', name: 'Upper day', start: 1797930000000, end: 1797932100000,
    vol: 400, entries: [{ id: 'private-ex', sets: [{ w: 110, r: 5, done: true }] }],
  },
];

test('a member only appears on a circle leaderboard after explicit sharing, with no private fields', async t => {
  const h = await start(t, { on: ['a', 'b', 'c'] });
  const circle = (await h.call('a', 'POST', '/api/social/circles', { name: 'Morning crew' })).body.circle;
  const cid = circle.id;
  const invitation = (await h.call('a', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'b' })).body.circle.invitations[0];
  assert.equal((await h.call('b', 'POST', `/api/social/invitations/${invitation.id}/accept`, {})).status, 200);
  await saveState(h, 'b', { workouts: sharedWorkouts });

  const before = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.equal(before.status, 200);
  assert.deepEqual(before.body.entries, []);
  assert.deepEqual(before.body.events, []);
  assert.deepEqual(before.body.viewer, { sharing: false, since: null });
  assert.equal(fs.existsSync(path.join(h.dataDir, 'social-activity.json')), false, 'no sharing consent means no activity document');

  await saveState(h, 'b', {
    socialActivity: { share: true, version: 1, since: '2026-12-21' },
  });
  const first = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.equal(first.status, 200);
  assert.equal(first.body.circle.name, 'Morning crew');
  assert.deepEqual(first.body.period, { kind: 'week', start: '2026-12-21', end: '2026-12-27' });
  assert.equal(first.body.viewer.sharing, false);
  assert.equal(first.body.entries.length, 1);
  const entry = first.body.entries[0];
  assert.deepEqual(entry, {
    id: 'b', name: 'Ben', isYou: false,
    overall: 34, consistency: 24, improvement: 10,
    activeDays: 2, longestStreak: 2, workouts: 2, improvements: 1, volume: 1000, unit: 'kg',
  });
  assert.equal(first.body.events.length, 2);
  assert.deepEqual(first.body.events.map(item => item.date), ['2026-12-22', '2026-12-21']);
  const sent = JSON.stringify(first.body);
  for (const secret of ['private note', 'private-ex', 'w-first', 'w-before', 'sets']) {
    assert.equal(sent.includes(secret), false, secret);
  }
  assertMode(t, path.join(h.dataDir, 'social-activity.json'), 0o600);

  const activityFile = path.join(h.dataDir, 'social-activity.json');
  const beforeRepeat = fs.readFileSync(activityFile, 'utf8');
  const repeat = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.deepEqual(repeat.body, first.body, 'the same profile revision gives the same events and points');
  assert.equal(fs.readFileSync(activityFile, 'utf8'), beforeRepeat, 'a repeated leaderboard read does not rewrite the cache');

  // The event list and the entries are read-only views for an outsider, including query errors.
  assert.equal((await h.call('c', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`)).status, 404);
  assert.equal((await h.call('c', 'GET', `/api/social/circles/${cid}/leaderboard?period=year&date=2026-12-23`)).status, 404);

  // Withdrawing consent removes the derived record on the very sync that carries the change.
  await saveState(h, 'b', { socialActivity: { share: false, version: 1, at: Date.now() } });
  assert.equal(fs.readFileSync(activityFile, 'utf8').includes('"b"'), false);
  const after = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.deepEqual(after.body.entries, []);
  assert.deepEqual(after.body.events, []);
});

test('leaderboard periods validate their query and require Social on', async t => {
  const h = await start(t, { on: ['a', 'b'] });
  const cid = (await h.call('a', 'POST', '/api/social/circles', { name: 'Validation' })).body.circle.id;
  const invite = (await h.call('a', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'b' })).body.circle.invitations[0];
  await h.call('b', 'POST', `/api/social/invitations/${invite.id}/accept`, {});

  for (const query of ['period=year&date=2026-12-23', 'period=week', 'period=week&date=2026-02-30', 'period=month&date=2026-12-1']) {
    const bad = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?${query}`);
    assert.equal(bad.status, 400, query);
    assert.ok(['invalid-period', 'invalid-date'].includes(bad.body.code), query);
  }
  await saveState(h, 'b', { modules: { social: false } });
  const off = await h.call('b', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.equal(off.status, 404);
  assert.equal(off.body.code, 'social-off');
  assert.equal((await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=month&date=2026-12-23`)).status, 200);
});

test('a stale sharing consent cannot revive after Social is turned off and on again', async t => {
  const h = await start(t, { on: ['a', 'b'] });
  const cid = (await h.call('a', 'POST', '/api/social/circles', { name: 'Consent' })).body.circle.id;
  const invite = (await h.call('a', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'b' })).body.circle.invitations[0];
  await h.call('b', 'POST', `/api/social/invitations/${invite.id}/accept`, {});
  await saveState(h, 'b', { workouts: sharedWorkouts, socialActivity: { share: true, version: 1, since: '2026-12-21', at: 1 } });
  const shown = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.equal(shown.body.entries[0].id, 'b');
  const activityFile = path.join(h.dataDir, 'social-activity.json');
  assert.equal(fs.readFileSync(activityFile, 'utf8').includes('"b"'), true);

  // This is what an older client does: it turns Social off and on without touching the sharing
  // record it has never heard of. The newer Social enable makes that consent stale.
  const stale = await h.call('b', 'GET', '/api/data');
  assert.equal(stale.body.state.socialActivity.share, true);
  await saveState(h, 'b', { modules: { social: false } });
  const off = (await h.call('b', 'GET', '/api/data')).body.state;
  assert.equal(off.socialActivity.share, true, 'this old writer leaves the sharing record alone');
  assert.equal(fs.readFileSync(activityFile, 'utf8').includes('"b"'), false);
  await saveState(h, 'b', { modules: { social: true } });
  const back = (await h.call('b', 'GET', '/api/data')).body.state;
  assert.equal(back.modules.social, true);
  assert.equal(back.socialActivity.share, true);
  assert.equal(back.edited['modules.social'] > back.socialActivity.at, true);
  const after = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.deepEqual(after.body.entries, []);
  assert.deepEqual(after.body.events, []);

  // A fresh, explicit consent in the updated client carries a new timestamp and starts again.
  await saveState(h, 'b', { socialActivity: { share: true, version: 1, since: '2026-12-21', at: Date.now() } });
  const fresh = await h.call('a', 'GET', `/api/social/circles/${cid}/leaderboard?period=week&date=2026-12-23`);
  assert.equal(fresh.body.entries[0].id, 'b');
});

test('a profile without the Social opt-in gets no circles API and no data file', async t => {
  const h = await start(t, { on: ['a'] });
  assert.equal((await h.call(null, 'GET', '/api/social')).status, 401);
  const off = await h.call('b', 'GET', '/api/social');
  assert.equal(off.status, 404);
  assert.equal(off.body.code, 'social-off');
  assert.equal((await h.call('b', 'POST', '/api/social/circles', { name: 'No' })).status, 404);
  assert.equal(fs.existsSync(path.join(h.dataDir, 'social.json')), false, 'reading an off feature creates nothing');
  const on = await h.call('a', 'GET', '/api/social');
  assert.equal(on.status, 200);
  assert.deepEqual(on.body.stats, { circles: 0, owned: 0, admin: 0, invitations: 0 });
  assert.equal(fs.existsSync(path.join(h.dataDir, 'social.json')), false, 'an empty overview is not a write either');
});

test('search only returns enabled accounts and never the caller', async t => {
  const h = await start(t, { on: ['a'] });
  const found = await h.call('a', 'GET', '/api/social/people?q=an');
  assert.equal(found.status, 200);
  assert.deepEqual(found.body.people, [], 'a disabled matching account is never offered');
  const self = await h.call('a', 'GET', '/api/social/people?q=ada');
  assert.deepEqual(self.body.people, []);
  const one = await h.call('a', 'GET', '/api/social/people?q=b');
  assert.deepEqual(one.body.people, []);
  const ben = await h.call('a', 'GET', '/api/social/people?q=ben');
  assert.deepEqual(ben.body.people, [{ id: 'b', name: 'Ben' }]);
});

test('a cross-site Social write is refused before the circle is created', async t => {
  const h = await start(t, { on: ['a'] });
  const r = await fetch(h.api + '/api/social/circles', {
    method: 'POST',
    headers: {
      Cookie: `gymsid=${mint('a')}`,
      'Content-Type': 'application/json',
      Origin: 'https://evil.example',
    },
    body: JSON.stringify({ name: 'Not from this site' }),
  });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).code, 'origin-mismatch');
  assert.equal((await h.call('a', 'GET', '/api/social/circles')).body.circles.length, 0);
  assert.equal(fs.existsSync(path.join(h.dataDir, 'social.json')), false);
});

test('create, invite, accept, roles and privacy through the HTTP API', async t => {
  const h = await start(t, { on: ['a', 'b', 'c'] });
  const made = await h.call('a', 'POST', '/api/social/circles', { name: 'Morning crew', description: 'Early sessions' });
  assert.equal(made.status, 200);
  const cid = made.body.circle.id;
  assert.equal(made.body.circle.role, 'owner');
  assert.equal(made.body.circle.permissions.canDelete, true);
  assertMode(t, path.join(h.dataDir, 'social.json'), 0o600);

  const detail = await h.call('b', 'GET', `/api/social/circles/${cid}`);
  assert.equal(detail.status, 404, 'an outsider cannot see the circle or its members');
  const oracle = await h.call('b', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'disabled' });
  assert.equal(oracle.status, 404, 'an outsider cannot use an invitation to probe accounts');
  assert.equal(oracle.body.code, 'circle-not-found');
  const invite = await h.call('a', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'b' });
  assert.equal(invite.status, 200);
  const inviteId = invite.body.circle.invitations[0].id;
  assert.equal(invite.body.circle.invitations[0].user.name, 'Ben');

  const seen = await h.call('b', 'GET', '/api/social');
  assert.equal(seen.body.invitations.length, 1);
  assert.equal(seen.body.invitations[0].circle.name, 'Morning crew');
  assert.equal((await h.call('c', 'GET', '/api/social')).body.invitations.length, 0);
  assert.equal((await h.call('c', 'GET', `/api/social/circles/${cid}`)).status, 404);

  assert.equal((await h.call('b', 'POST', `/api/social/invitations/${inviteId}/accept`, {})).status, 200);
  const joined = await h.call('b', 'GET', `/api/social/circles/${cid}`);
  assert.equal(joined.body.circle.role, 'member');
  assert.equal(joined.body.circle.invitations.length, 0, 'a plain member sees no pending invitations');
  assert.equal((await h.call('b', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'c' })).status, 403);

  assert.equal((await h.call('a', 'POST', `/api/social/circles/${cid}/role`, { userId: 'b', role: 'admin' })).status, 200);
  assert.equal((await h.call('b', 'POST', `/api/social/circles/${cid}/invite`, { userId: 'c' })).status, 200);
  const cSeen = await h.call('c', 'GET', '/api/social');
  assert.equal((await h.call('c', 'POST', `/api/social/invitations/${cSeen.body.invitations[0].id}/accept`, {})).status, 200);
  assert.equal((await h.call('b', 'POST', `/api/social/circles/${cid}/role`, { userId: 'c', role: 'admin' })).status, 403);
  assert.equal((await h.call('b', 'POST', `/api/social/circles/${cid}/remove`, { userId: 'a' })).status, 409);
  assert.equal((await h.call('a', 'POST', `/api/social/circles/${cid}/leave`, {})).status, 409);
  assert.equal((await h.call('c', 'POST', `/api/social/circles/${cid}/remove`, { userId: 'c' })).status, 403, 'members organise nothing');

  assert.equal((await h.call('a', 'POST', `/api/social/circles/${cid}/transfer`, { userId: 'b' })).status, 200);
  const after = await h.call('b', 'GET', `/api/social/circles/${cid}`);
  assert.equal(after.body.circle.ownerId, 'b');
  assert.equal(after.body.circle.members.find(m => m.id === 'a').role, 'admin');
  const revoke = await h.call('a', 'POST', `/api/social/circles/${cid}/invitations/${inviteId}/revoke`, {});
  assert.equal(revoke.status, 404, 'an accepted invitation is not a revocable pending one');
  assert.equal((await h.call('a', 'POST', `/api/social/circles/${cid}/leave`, {})).status, 200);
  assert.equal((await h.call('a', 'GET', `/api/social/circles/${cid}`)).status, 404);
  assert.equal((await h.call('b', 'DELETE', `/api/social/circles/${cid}`)).status, 200);
  assert.equal((await h.call('b', 'GET', `/api/social/circles/${cid}`)).status, 404);
  assert.deepEqual((await h.call('b', 'GET', '/api/social')).body.invitations, []);
});

test('renaming validates lengths and stale circle revisions', async t => {
  const h = await start(t, { on: ['a'] });
  const made = await h.call('a', 'POST', '/api/social/circles', { name: 'Old name' });
  const cid = made.body.circle.id;
  const rev = made.body.circle.rev;
  assert.equal((await h.call('a', 'PATCH', `/api/social/circles/${cid}`, { name: '', rev })).status, 400);
  const renamed = await h.call('a', 'PATCH', `/api/social/circles/${cid}`, { name: 'New name', rev });
  assert.equal(renamed.status, 200);
  assert.equal(renamed.body.circle.name, 'New name');
  const stale = await h.call('a', 'PATCH', `/api/social/circles/${cid}`, { name: 'Other', rev });
  assert.equal(stale.status, 409);
  assert.equal(stale.body.code, 'circle-changed');
});
