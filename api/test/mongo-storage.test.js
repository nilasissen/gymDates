/* The synchronous MongoDB adapter against a real mongod. Set MONGODB_TEST_URI (and optionally
 * MONGODB_TEST_DB_PREFIX) to run these; the ordinary suite has no database and skips them.
 * They cover the properties the API relies on: writes return only after the document is in
 * MongoDB, no shadow document is kept in DATA_DIR, counters/keys round-trip, and GridFS bytes
 * can rebuild a lost local cache. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { MongoClient } from 'mongodb';
import { createStorage } from '../storage/index.js';

const URI = process.env.MONGODB_TEST_URI || '';
const skip = URI ? false : 'MONGODB_TEST_URI is not set';
const PREFIX = process.env.MONGODB_TEST_DB_PREFIX || 'opengym_test';
const dbFor = label => `${PREFIX}_${label}_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;

async function drop(dbName) {
  const c = new MongoClient(URI);
  try { await c.connect(); await c.db(dbName).dropDatabase(); } finally { await c.close(); }
}

test('MongoDB documents are the only copy, and round-trip synchronously', { skip }, async t => {
  const dbName = dbFor('docs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-mongo-docs-'));
  await drop(dbName);
  const s = createStorage({ env: { MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: dir }, dataDir: dir });
  t.after(async () => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); await drop(dbName); });

  const db = path.join(dir, 'db.json');
  assert.throws(() => s.readText(db), e => e.code === 'ENOENT');
  const value = JSON.stringify({ users: [{ id: 'u1', name: 'Ana' }], creds: [], subs: [], invites: [] });
  s.writeText(db, value, 0o600);
  assert.equal(s.readText(db), value);
  assert.equal(s.exists(db), true);
  assert.equal(s.sizeOf(db), Buffer.byteLength(value, 'utf8'));
  assert.equal(fs.existsSync(db), false, 'MongoDB mode does not leave a JSON shadow in DATA_DIR');

  const state = path.join(dir, 'state-u1.json');
  s.writeText(state, '{"_rev":1}', 0o600);
  s.writeText(path.join(dir, 'coach', 'u1.json'), '{"history":[]}', 0o600);
  s.writeText(path.join(dir, 'integrations', 'u-u1.json'), '{"v":1,"connections":[]}', 0o600);
  assert.deepEqual(s.listDocKeys(''), ['coach-job:u1', 'db', 'integration:u1', 'state:u1']);
  assert.deepEqual(s.listStateIds(), ['u1']);
  assert.deepEqual(s.listCoachJobIds(), ['u1']);
  s.appendText(path.join(dir, 'audit.log'), '{"id":1}\n');
  s.appendText(path.join(dir, 'audit.log'), '{"id":2}\n');
  assert.equal(s.readText(path.join(dir, 'audit.log')), '{"id":1}\n{"id":2}\n');
  s.remove(state);
  assert.equal(s.exists(state), false);
  assert.equal(await s.health(), true);
  assert.equal(await s.ping(), true);
  assert.equal(fs.readdirSync(dir).some(n => n.includes('db.json') || n.includes('state-')), false);
});

test('GridFS stores media and shared blobs, replaces revisions, and restores a wiped cache', { skip }, async t => {
  const dbName = dbFor('blobs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-mongo-blobs-'));
  await drop(dbName);
  const s = createStorage({ env: { MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: dir }, dataDir: dir });
  t.after(async () => { s.close(); fs.rmSync(dir, { recursive: true, force: true }); await drop(dbName); });

  const hash = crypto.createHash('sha256').update('picture').digest('hex');
  const mediaDir = path.join(dir, 'uploads', 'u1');
  const sharedDir = path.join(dir, 'shared', 'media');
  fs.mkdirSync(mediaDir, { recursive: true }); fs.mkdirSync(sharedDir, { recursive: true });
  const mediaPath = path.join(mediaDir, hash + '.jpg');
  const sharedPath = path.join(sharedDir, hash + '.jpg');
  fs.writeFileSync(mediaPath, 'picture', { mode: 0o600 });
  fs.writeFileSync(sharedPath, 'picture-shared', { mode: 0o600 });
  const mediaKey = `media/u1/${hash}.jpg`;
  const sharedKey = `shared/${hash}.jpg`;

  assert.deepEqual(s.blobs.put(mediaKey, mediaPath), { size: 7 });
  assert.deepEqual(s.blobs.put(sharedKey, sharedPath), { size: 14 });
  assert.equal(s.blobs.has(mediaKey), true);
  assert.equal(s.blobs.list('media/').length, 1);
  assert.equal(s.blobs.list('shared/')[0].size, 14);

  // A second write of the same key is a newer GridFS revision; readers must choose the newest.
  fs.writeFileSync(sharedPath, 'picture-shared-v2', { mode: 0o600 });
  s.blobs.put(sharedKey, sharedPath);
  assert.equal(s.blobs.list('shared/')[0].size, 17);
  const shown = path.join(dir, 'shown.jpg');
  s.blobs.get(mediaKey, shown);
  assert.equal(fs.readFileSync(shown, 'utf8'), 'picture');

  fs.rmSync(path.join(dir, 'uploads'), { recursive: true, force: true });
  fs.rmSync(path.join(dir, 'shared'), { recursive: true, force: true });
  const r = s.restoreBlobCache();
  assert.equal(r.restored, 2);
  assert.equal(fs.readFileSync(mediaPath, 'utf8'), 'picture');
  assert.equal(fs.readFileSync(sharedPath, 'utf8'), 'picture-shared-v2');

  assert.equal(s.blobs.delete(mediaKey), 1);
  assert.equal(s.blobs.has(mediaKey), false);
  assert.equal(s.blobs.has(sharedKey), true, 'the same hash under the shared namespace is a different blob');
  await s.blobs.deletePrefix('shared/');
  assert.equal(s.blobs.has(sharedKey), false);
});
