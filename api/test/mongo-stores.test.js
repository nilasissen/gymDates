/* The standalone stores that sit beside the profile document, tested through the real MongoDB
 * adapter. Set MONGODB_TEST_URI to run. They share the API's global storage singleton, so the
 * database environment is set before the dynamic imports. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MongoClient } from 'mongodb';

const URI = process.env.MONGODB_TEST_URI || '';
const skip = URI ? false : 'MONGODB_TEST_URI is not set';
const PREFIX = process.env.MONGODB_TEST_DB_PREFIX || 'opengym_test';
const dbName = `${PREFIX}_stores_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mongo-stores-'));

test('Social, org, sharing, integrations, files and Coach stores persist through MongoDB', { skip }, async t => {
  process.env.DATA_DIR = dataDir;
  process.env.MONGODB_URI = URI;
  process.env.MONGODB_DB = dbName;
  const admin = new MongoClient(URI);
  await admin.connect();
  await admin.db(dbName).dropDatabase();
  const { storage } = await import('../storage/index.js');
  const { createSocialStore } = await import('../social/store.js');
  const { createOrgStore } = await import('../trainers/org-store.js');
  const { createShareLog } = await import('../share-log.js');
  const { createStore } = await import('../integrations/store.js');
  const { createOutbox } = await import('../integrations/outbox.js');
  const { deriveKey } = await import('../integrations/crypto.js');
  const { createLibraryStore } = await import('../library/store.js');
  const coachConfig = await import('../coach/config.js');
  t.after(async () => {
    storage.close();
    await admin.db(dbName).dropDatabase().catch(() => {});
    await admin.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  // Social: the store reads and writes its one document without creating a local social.json.
  const social = createSocialStore({ file: path.join(dataDir, 'social.json'), nameOf: () => 'Ana' });
  const circle = social.create('u1', { name: 'Mongo circle' });
  assert.equal(circle.name, 'Mongo circle');
  assert.equal(JSON.parse(storage.fromKey('social')).circles.length, 1);
  assert.equal(fs.existsSync(path.join(dataDir, 'social.json')), false);

  // Trainers: a gym and a membership code.
  const org = createOrgStore({ file: path.join(dataDir, 'org.json') });
  const gym = org.createGym({ name: 'Mongo Gym', contact: 'x' });
  assert.ok(org.gym(gym.id)?.name === 'Mongo Gym');
  assert.equal(JSON.parse(storage.fromKey('org')).gyms.length, 1);
  assert.equal(fs.existsSync(path.join(dataDir, 'org.json')), false);

  // Sharing logs: append, inbox and removal in the same per-profile document.
  const share = createShareLog({ dir: path.join(dataDir, 'share') });
  share.append('u1', { ev: 'grant.create', msg: 'ok' });
  share.addInbox('u1', { type: 'note', text: 'hello' });
  assert.equal(share.list('u1').log.length, 1);
  assert.equal(JSON.parse(storage.fromKey('share:u1')).inbox.length, 1);
  share.remove('u1');
  assert.equal(storage.exists(path.join(dataDir, 'share', 'u1.json')), false);
  assert.equal(fs.existsSync(path.join(dataDir, 'share', 'u1.json')), false);

  // Integrations: the secret is sealed before the JSON document reaches MongoDB; the outbox is
  // its own durable document.
  const key = deriveKey('a'.repeat(64));
  const conns = createStore({ dir: path.join(dataDir, 'integrations'), key });
  const conn = conns.add('u1', { id: 'c1', provider: 'webhook', label: 'Home', events: ['x'], info: { url: 'https://example.test' }, secrets: { secret: conns.seal('u1', 'c1', 'secret', 'top-secret') } });
  assert.equal(conns.reveal('u1', conn, 'secret'), 'top-secret');
  assert.match(storage.fromKey('integration:u1'), /"connections"/);
  assert.equal(fs.existsSync(path.join(dataDir, 'integrations', 'u-u1.json')), false);
  const outbox = createOutbox({ file: path.join(dataDir, 'integrations', 'outbox.json'), deliver: async () => ({ defer: 60_000 }) });
  assert.equal(outbox.enqueue({ id: 'j1', key: 'test:j1', uid: 'u1', conn: 'c1', provider: 'webhook', ev: 'x', payload: { n: 1 } }), 'queued');
  assert.match(storage.fromKey('integrations-outbox'), /"test:j1"/);
  outbox.stop();

  // Shared library: items metadata in opengym_documents, the file in GridFS and its local cache.
  const dir = path.join(dataDir, 'shared');
  fs.mkdirSync(dir, { recursive: true });
  const lib = createLibraryStore({ dir, catalogue: new Set(), blobs: storage.blobs });
  const hash = crypto.createHash('sha256').update('shared file').digest('hex');
  const src = path.join(dataDir, 'source.bin');
  fs.writeFileSync(src, 'shared file');
  lib.put(hash, src, 'wav');
  assert.ok(lib.file(hash));
  assert.equal(storage.blobs.has(`shared/${hash}.wav`), true);
  lib.add({ id: 's_' + 'a'.repeat(16), owner: 'u1', status: 'withdrawn', media: [hash], updatedAt: 0 });
  assert.equal(lib.sweep({ graceDays: 0 }).removed, 1);
  assert.equal(lib.file(hash), null);
  assert.equal(storage.blobs.has(`shared/${hash}.wav`), false);
  assert.equal(fs.existsSync(path.join(dir, 'items.json')), false);

  // Coach configuration is a single document too.
  const saved = coachConfig.save({ maxOutputTokens: 2048 });
  assert.equal(saved.maxOutputTokens, 2048);
  assert.match(storage.fromKey('coach'), /"maxOutputTokens": 2048/);
  assert.equal(fs.existsSync(path.join(dataDir, 'coach.json')), false);
  coachConfig.reset();
});
