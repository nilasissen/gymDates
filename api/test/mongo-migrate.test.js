/* The file -> MongoDB importer and the MongoDB -> file rollback export, against a real mongod.
 * Set MONGODB_TEST_URI to run; otherwise the ordinary suite skips this file. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const URI = process.env.MONGODB_TEST_URI || '';
const skip = URI ? false : 'MONGODB_TEST_URI is not set';
const PREFIX = process.env.MONGODB_TEST_DB_PREFIX || 'opengym_test';
const run = (script, env) => spawnSync(process.execPath, [script], {
  cwd: API,
  env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: env.MONGODB_DB, DATA_DIR: env.DATA_DIR },
  encoding: 'utf8',
  timeout: 120000,
});

function seed(dir) {
  const put = (rel, content) => {
    const file = path.join(dir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { mode: 0o600 });
    return file;
  };
  const hash = h => h.repeat(64);
  put('secret', 's'.repeat(64));
  put('db.json', JSON.stringify({ users: [{ id: 'u1', name: 'Ana' }], creds: [], subs: [], invites: [] }));
  put('db.json.bak', '{"bak":true}');
  put('state-u1.json', '{"_rev":2,"workouts":[{"id":"w1"}]}');
  put('watch-u1.json', '{"box":1}');
  put('vapid.json', '{"publicKey":"pub","privateKey":"priv"}');
  put('audit.log', '{"id":1,"ev":"test"}\n');
  put('coach.json', '{"provider":"none"}');
  put('coach-auth-u1.json', '{"type":"test"}');
  put('coach/u1.json', '{"history":[]}');
  put('integrations/u-u1.json', '{"v":1,"connections":[]}');
  put('integrations/outbox.json', '{"jobs":[]}');
  put('share/u1.json', '{"log":[]}');
  put('social.json', '{"schemaVersion":1,"circles":[]}');
  put('social-activity.json', '{"schemaVersion":1,"users":{}}');
  put('org.json', '{"gym":[]}');
  put('shared/items.json', '{"items":[]}');
  put('shared/items.json.bak', '{"items":[],"bak":true}');
  put('shared/blocklist.json', '{"hashes":{}}');
  put(`uploads/u1/${hash('a')}.jpg`, Buffer.from('media bytes'));
  put(`shared/media/${hash('b')}.wav`, Buffer.from('shared bytes'));
  // Derived/local-only files that must not be imported.
  put('uploads/u1/.gc.json', '{"marks":{}}');
  put('uploads/u1/.tmp/junk', 'not user data');
  put('db.json.unreadable-1', 'diagnostic copy');
  put('notes-dev.txt', 'not part of the store');
  return dir;
}

test('migrate copies every mapped file and blob, guards a non-empty destination, and export restores files', { skip }, async t => {
  const dbName = `${PREFIX}_migrate_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'opengym-migrate-'));
  const src = path.join(root, 'src'); const dst = path.join(root, 'dst');
  fs.mkdirSync(src); fs.mkdirSync(dst);
  seed(src);
  const client = new MongoClient(URI);
  t.after(async () => { fs.rmSync(root, { recursive: true, force: true }); await client.connect().then(() => client.db(dbName).dropDatabase()).catch(() => {}); await client.close(); });
  await client.connect();
  await client.db(dbName).dropDatabase();

  // A dry run reports but leaves the target empty.
  let r = spawnSync(process.execPath, ['storage/migrate.js', '--dry-run'], { cwd: API, env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: src }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /19 document\(s\)/);
  assert.equal(await client.db(dbName).collection('opengym_documents').countDocuments(), 0);

  // Run it for real.
  const sourceFiles = fs.readdirSync(src, { recursive: true }).filter(x => fs.statSync(path.join(src, x)).isFile());
  const before = Object.fromEntries(sourceFiles.map(x => [x, crypto.createHash('sha256').update(fs.readFileSync(path.join(src, x))).digest('hex')]));
  r = spawnSync(process.execPath, ['storage/migrate.js'], { cwd: API, env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: src }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Migration complete/);
  const docs = await client.db(dbName).collection('opengym_documents').find({}).sort({ _id: 1 }).toArray();
  assert.equal(docs.length, 19);
  const map = new Map(docs.map(d => [d._id, d.text]));
  assert.equal(map.get('db'), fs.readFileSync(path.join(src, 'db.json'), 'utf8'));
  assert.equal(map.get('state:u1'), fs.readFileSync(path.join(src, 'state-u1.json'), 'utf8'));
  assert.equal(map.get('audit'), fs.readFileSync(path.join(src, 'audit.log'), 'utf8'));
  assert.equal(map.has('extra'), false);
  const blobs = await client.db(dbName).collection('opengym_blobs.files').find({}).sort({ filename: 1 }).toArray();
  assert.deepEqual(blobs.map(b => b.filename), [`media/u1/${'a'.repeat(64)}.jpg`, `shared/${'b'.repeat(64)}.wav`]);
  assert.deepEqual(blobs.map(b => b.length).sort((a, b) => a - b), [11, 12]);
  assert.equal((await client.db(dbName).collection('opengym_meta').findOne({ _id: 'file-import' }))?.complete, true);

  // A source file was not changed by the import.
  for (const rel of sourceFiles) {
    const h = crypto.createHash('sha256').update(fs.readFileSync(path.join(src, rel))).digest('hex');
    assert.equal(h, before[rel], rel);
  }

  // The non-empty-destination guard, then an explicit rerun.
  r = run('storage/migrate.js', { MONGODB_DB: dbName, DATA_DIR: src });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--force/);
  r = spawnSync(process.execPath, ['storage/migrate.js', '--force'], { cwd: API, env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: src }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /2 already present/);

  // Roll back to files into a fresh directory.
  r = spawnSync(process.execPath, ['storage/export.js'], { cwd: API, env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: dst }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /Export complete/);
  for (const rel of ['secret', 'db.json', 'db.json.bak', 'state-u1.json', 'watch-u1.json', 'coach/u1.json', 'share/u1.json', 'shared/items.json', `uploads/u1/${'a'.repeat(64)}.jpg`, `shared/media/${'b'.repeat(64)}.wav`]) {
    const out = path.join(dst, ...rel.split('/'));
    assert.equal(fs.readFileSync(out, 'utf8'), fs.readFileSync(path.join(src, ...rel.split('/')), 'utf8'), rel);
  }
  assert.equal(fs.existsSync(path.join(dst, 'uploads', 'u1', '.gc.json')), false);
  // Existing files need an explicit force, so a rollback cannot overwrite a live directory by accident.
  r = spawnSync(process.execPath, ['storage/export.js'], { cwd: API, env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: dst }, encoding: 'utf8', timeout: 120000 });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /--force/);
  // A forced export replaces the target: a stale deleted profile/store must not survive.
  fs.writeFileSync(path.join(dst, 'state-deleted.json'), '{"stale":true}');
  fs.rmSync(path.join(dst, 'state-u1.json'));
  r = spawnSync(process.execPath, ['storage/export.js', '--force'], { cwd: API, env: { ...process.env, MONGODB_URI: URI, MONGODB_DB: dbName, DATA_DIR: dst }, encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /removed 1 stale local file/);
  assert.equal(fs.existsSync(path.join(dst, 'state-deleted.json')), false);
  assert.equal(fs.readFileSync(path.join(dst, 'state-u1.json'), 'utf8'), fs.readFileSync(path.join(src, 'state-u1.json'), 'utf8'));
});
