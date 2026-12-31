/* Naming for the two MongoDB collections and the files they replace. These are pure mappings:
 * they must survive the round trip, and a path outside DATA_DIR must never become a document. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { keyForFile, fileForDocKey, blobKeyForFile, localPathForBlob } from '../storage/paths.js';

const ROOT = path.join(path.sep, 'srv', 'opengym', 'data');
const file = (...parts) => path.join(ROOT, ...parts);

test('each persistent file maps to a stable document key and back', () => {
  const uid = 'u_test-1';
  const hash = 'a'.repeat(64);
  const cases = [
    ['db.json', 'db'], ['db.json.bak', 'db.bak'], ['secret', 'secret'], ['vapid.json', 'vapid'],
    ['audit.log', 'audit'], ['org.json', 'org'], ['org.json.bak', 'org.bak'],
    ['social.json', 'social'], ['social-activity.json', 'social-activity'], ['coach.json', 'coach'],
    ['integrations/outbox.json', 'integrations-outbox'],
    ['shared/items.json', 'shared-items'], ['shared/items.json.bak', 'shared-items.bak'],
    ['shared/blocklist.json', 'shared-blocklist'],
    ['state-' + uid + '.json', 'state:' + uid], ['watch-' + uid + '.json', 'watch:' + uid],
    ['coach-auth-' + uid + '.json', 'coach-auth:' + uid],
    ['coach/' + uid + '.json', 'coach-job:' + uid],
    ['integrations/u-' + uid + '.json', 'integration:' + uid],
    ['share/' + uid + '.json', 'share:' + uid],
  ];
  for (const [rel, key] of cases) {
    assert.equal(keyForFile(file(...rel.split('/')), ROOT), key, rel);
    assert.equal(fileForDocKey(key, ROOT), file(...rel.split('/')), key);
  }
  assert.equal(blobKeyForFile(file('uploads', uid, hash + '.webp'), ROOT), `media/${uid}/${hash}.webp`);
  assert.equal(blobKeyForFile(file('shared', 'media', hash + '.wav'), ROOT), `shared/${hash}.wav`);
  assert.equal(localPathForBlob(`media/${uid}/${hash}.webp`, ROOT), file('uploads', uid, hash + '.webp'));
  assert.equal(localPathForBlob(`shared/${hash}.wav`, ROOT), file('shared', 'media', hash + '.wav'));
});

test('derived files and paths outside DATA_DIR are never migrated or resolved', () => {
  for (const rel of [
    'uploads/u1/.gc.json', 'uploads/u1/.tmp/abc', 'shared/items.json.tmp', 'health',
    'uploads/u1/' + 'a'.repeat(64) + '.jpg.tmp', 'shared/media/notahash.jpg',
  ]) assert.equal(keyForFile(file(...rel.split('/')), ROOT), null, rel);
  assert.equal(keyForFile(path.join(ROOT, '..', 'db.json'), ROOT), null);
  assert.equal(keyForFile(path.join(ROOT, 'x', '..', 'db.json'), ROOT), 'db');
  assert.equal(keyForFile('db.json', ROOT), null, 'a relative path is not inside ROOT');
  assert.equal(localPathForBlob('media/../../db.json', ROOT), null);
  assert.equal(localPathForBlob('shared/../secret', ROOT), null);
  assert.equal(blobKeyForFile(file('uploads', 'u1', 'a'.repeat(64) + '.exe'), ROOT), null);
});
