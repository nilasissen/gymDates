import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSocialStore, SocialError } from '../social/store.js';

const names = { a: 'Ada', b: 'Ben', c: 'Cy', d: 'Dee', e: 'Eli' };

function makeStore(file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gym-social-')), 'social.json')) {
  let clock = 1000, circle = 0, invite = 0;
  const store = createSocialStore({
    file,
    now: () => ++clock,
    newId: prefix => prefix === 'c' ? `c_${++circle}` : `i_${++invite}`,
    nameOf: id => names[id] || '',
  });
  return { store, file };
}

test('creating, listing and reading a circle stays inside its membership', () => {
  const { store } = makeStore();
  assert.deepEqual(store.list('a'), []);
  const circle = store.create('a', { name: '  Morning crew  ', description: '  After work\nand weekends.  ' });
  assert.equal(circle.name, 'Morning crew');
  assert.equal(circle.description, 'After work and weekends.');
  assert.equal(circle.role, 'owner');
  assert.equal(circle.members[0].name, 'Ada');
  assert.equal(circle.permissions.canDelete, true);
  assert.equal(circle.permissions.canLeave, false);
  assert.equal(store.list('a')[0].id, circle.id);
  assert.equal(store.list('b').length, 0);
  assert.throws(() => store.get('b', circle.id), e => e.code === 'circle-not-found' && e.status === 404);
});

test('invitations are private to invitees until accepted', () => {
  const { store } = makeStore();
  const circle = store.create('a', { name: 'Morning crew' });
  assert.throws(() => store.invite('b', circle.id, 'c'), e => e.code === 'circle-not-found', 'outsiders cannot tell the circle exists');
  assert.throws(() => store.invite('a', circle.id, 'a'), e => e.code === 'invite-self');
  const { id } = store.invite('a', circle.id, 'b');
  assert.equal(store.get('a', circle.id).invitations[0].user.name, 'Ben');
  assert.throws(() => store.get('b', circle.id), e => e.code === 'circle-not-found', 'the circle stays private before accepting');
  assert.equal(store.overview('b').invitations[0].circle.name, 'Morning crew');
  assert.equal(store.overview('b').stats.invitations, 1);
  assert.equal(store.accept('b', id).circleId, circle.id);
  assert.equal(store.get('b', circle.id).role, 'member');
  assert.equal(store.overview('b').invitations.length, 0);
  assert.throws(() => store.accept('b', id), e => e.code === 'invitation-not-found');
});

test('admins invite and remove members but only the owner changes roles or ownership', () => {
  const { store } = makeStore();
  const circle = store.create('a', { name: 'Morning crew' });
  const b = store.invite('a', circle.id, 'b').id;
  const c = store.invite('a', circle.id, 'c').id;
  store.accept('b', b);
  store.accept('c', c);
  store.setRole('a', circle.id, 'b', 'admin');
  const admin = store.get('b', circle.id);
  assert.equal(admin.role, 'admin');
  assert.equal(admin.permissions.canEdit, true);
  assert.equal(admin.permissions.canManageRoles, false);
  assert.equal(admin.permissions.canDelete, false);
  assert.throws(() => store.setRole('b', circle.id, 'c', 'admin'), e => e.code === 'forbidden');
  assert.throws(() => store.setRole('b', circle.id, 'c', 'member'), e => e.code === 'forbidden');
  assert.throws(() => store.removeMember('b', circle.id, 'a'), e => e.code === 'cannot-remove-owner');
  store.removeMember('b', circle.id, 'c');
  assert.equal(store.get('b', circle.id).members.length, 2);
  assert.throws(() => store.removeMember('a', circle.id, 'a'), e => e.code === 'cannot-remove-owner');
  assert.throws(() => store.removeMember('b', circle.id, 'b'), e => e.code === 'forbidden');
  store.setRole('a', circle.id, 'b', 'member');
  assert.throws(() => store.invite('b', circle.id, 'd'), e => e.code === 'forbidden');
  assert.throws(() => store.leave('a', circle.id), e => e.code === 'owner-transfer');
  const moved = store.transfer('a', circle.id, 'b');
  assert.equal(moved.ownerId, 'b');
  assert.equal(moved.role, 'admin', 'the old owner keeps an admin seat');
  assert.equal(moved.members.find(m => m.id === 'b').role, 'owner');
  assert.equal(store.get('b', circle.id).permissions.canDelete, true);
  store.leave('a', circle.id);
  assert.equal(store.get('b', circle.id).members.length, 1);
  store.remove('b', circle.id);
  assert.equal(store.list('b').length, 0);
});

test('validation and returned views do not leak the store’s objects', () => {
  const { store } = makeStore();
  assert.throws(() => store.create('a', { name: '   ' }), e => e.code === 'circle-name-required');
  assert.throws(() => store.create('a', { name: 'x'.repeat(61) }), e => e.code === 'circle-name-too-long');
  assert.throws(() => store.create('a', { name: 'A', description: 'x'.repeat(321) }), e => e.code === 'circle-description-too-long');
  const circle = store.create('a', { name: 'A' });
  const got = store.get('a', circle.id);
  got.name = 'mutated';
  assert.equal(store.get('a', circle.id).name, 'A');
  assert.throws(() => store.update('a', circle.id, { name: '' }), e => e.code === 'circle-name-required');
  assert.throws(() => store.update('a', circle.id, { name: 'B', rev: 99 }), e => e.code === 'circle-changed');
});

test('the store survives a restart, and a corrupt file is never overwritten', () => {
  const { store, file } = makeStore();
  const circle = store.create('a', { name: 'Persisted' });
  const again = createSocialStore({ file, nameOf: id => names[id], now: () => 9000, newId: () => 'unused' });
  assert.equal(again.list('a')[0].name, 'Persisted');
  assert.equal(again.get('a', circle.id).rev, 1);

  const broken = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gym-social-broken-')), 'social.json');
  fs.writeFileSync(broken, '{not json');
  const bad = createSocialStore({ file: broken, nameOf: id => names[id] });
  assert.throws(() => bad.list('a'), e => e instanceof SocialError && e.status === 503 && e.code === 'social-unreadable');
  assert.equal(fs.readFileSync(broken, 'utf8'), '{not json');
  assert.throws(() => bad.removeUser('a'), e => e.code === 'social-unreadable', 'a damaged file is left for an operator to recover');
});

test('deleting an account removes invitations and hands circles on', () => {
  const { store } = makeStore();
  const owned = store.create('a', { name: 'Owned circle' });
  const b = store.invite('a', owned.id, 'b').id;
  store.accept('b', b);
  const other = store.create('c', { name: 'Another circle' });
  const d = store.invite('c', other.id, 'a').id;
  store.accept('a', d);
  const invited = store.invite('c', other.id, 'd').id;
  store.accept('d', invited);
  store.setRole('c', other.id, 'a', 'admin');
  store.invite('a', other.id, 'e');
  store.removeUser('a');
  assert.equal(store.get('b', owned.id).ownerId, 'b', 'the remaining member owns it');
  assert.equal(store.get('b', owned.id).members.length, 1);
  const remaining = store.get('c', other.id);
  assert.equal(remaining.members.some(m => m.id === 'a'), false, 'their member row is gone');
  assert.equal(remaining.invitations.length, 0, 'their pending invitation is gone');
  assert.equal(remaining.ownerId, 'c');
  assert.equal(store.overview('b').stats.owned, 1);
});
