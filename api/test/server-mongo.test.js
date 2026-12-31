/* The real API in MongoDB mode, against a real mongod. Set MONGODB_TEST_URI to run.
 *
 * Registers with a password (no authenticator needed), writes a profile state, creates a
 * Social circle and uploads media. Then wipes the whole local DATA_DIR and restarts: the same
 * cookie, state, circle and uploaded bytes must come back from MongoDB/GridFS. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MongoClient } from 'mongodb';
import { boundPort } from './helpers.mjs';
import { jpeg } from './media-samples.mjs';

const API = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const URI = process.env.MONGODB_TEST_URI || '';
const skip = URI ? false : 'MONGODB_TEST_URI is not set';
const PREFIX = process.env.MONGODB_TEST_DB_PREFIX || 'opengym_test';
const ORIGIN = 'http://localhost:8080';
const GOOD = 'correct horse battery staple';

async function startServer(t, { dataDir, dbName }) {
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost',
      MONGODB_URI: URI, MONGODB_DB: dbName, PASSWORD_LOGIN: '1', TRUST_PROXY: '1',
      AUDIT_LOG: '1', FIRST_USER_ADMIN: '1', MEDIA_MIN_FREE_MB: '0' }
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  const h = { child, log: () => log, port: await boundPort(child, () => log) };
  h.stop = async () => {
    if (child.exitCode !== null) return;
    child.kill('SIGTERM');
    await Promise.race([
      new Promise(r => child.once('exit', r)),
      new Promise(r => setTimeout(() => { child.kill('SIGKILL'); r(); }, 4000)),
    ]);
  };
  async function req(method, p, { body, raw, cookie, headers = {} } = {}) {
    const r = await fetch(`http://127.0.0.1:${h.port}${p}`, {
      method,
      headers: { ...(raw ? { 'Content-Type': 'image/jpeg' } : { 'Content-Type': 'application/json' }),
        Origin: ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '198.51.100.10',
        ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
    });
    const ct = r.headers.get('content-type') || '';
    const out = ct.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer());
    const setCookie = (r.headers.getSetCookie?.() || []).find(c => c.startsWith('gymsid=') && !c.startsWith('gymsid=;'));
    return { status: r.status, body: out, cookie: setCookie ? setCookie.split(';')[0] : null, headers: r.headers };
  }
  h.req = req;
  return h;
}

test('API in MongoDB mode: state, Social and media survive a wiped local cache and restart', { skip }, async t => {
  const dbName = `${PREFIX}_server_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mongo-server-'));
  const admin = new MongoClient(URI);
  await admin.connect();
  await admin.db(dbName).dropDatabase();
  let server;
  t.after(async () => {
    await server?.stop();
    await admin.db(dbName).dropDatabase().catch(() => {});
    await admin.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  server = await startServer(t, { dataDir, dbName });
  const reg = await server.req('POST', '/api/register/password', { body: { name: 'Zero', password: GOOD } });
  assert.equal(reg.status, 200, server.log());
  assert.ok(reg.cookie);
  const cookie = reg.cookie;
  const state = {
    _ts: 100, unit: 'kg', modules: { social: true },
    workouts: [{ id: 'w1', d: '2026-12-01', name: 'Mongo workout' }], routines: [],
  };
  let r = await server.req('PUT', '/api/data', { cookie, body: { state, baseRev: 0 } });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  r = await server.req('GET', '/api/data', { cookie });
  assert.equal(r.body.state.workouts[0].name, 'Mongo workout');

  r = await server.req('POST', '/api/social/circles', { cookie, body: { name: 'Mongo Circle', description: 'test' } });
  assert.equal(r.status, 200, JSON.stringify(r.body));

  const bytes = jpeg(1200);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  r = await server.req('PUT', `/api/media/${hash}`, { cookie, raw: bytes });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  r = await server.req('GET', `/api/media/${hash}`, { cookie });
  assert.equal(r.status, 200);
  assert.ok(r.body.equals(bytes));

  const docs = await admin.db(dbName).collection('opengym_documents').find({}).project({ _id: 1 }).toArray();
  const keys = docs.map(d => d._id).sort();
  assert.ok(keys.includes('db') && keys.includes('secret') && keys.includes('social') && keys.some(k => k.startsWith('state:')));
  const files = await admin.db(dbName).collection('opengym_blobs.files').find({}).toArray();
  assert.equal(files.length, 1);
  assert.equal(files[0].filename, `media/${reg.body.user.id}/${hash}.jpg`);
  // File mode's documents are not written beside the database.
  assert.deepEqual(fs.readdirSync(dataDir).filter(n => n !== 'uploads'), []);

  // Wipe every local byte, including the uploaded file, then restart with the same DB.
  await server.stop();
  fs.rmSync(dataDir, { recursive: true, force: true });
  fs.mkdirSync(dataDir, { recursive: true });
  // The real cutover leaves the old DATA_DIR files in place. A completed file import marker
  // lets the API start while that local copy still exists (and still has its upload cache).
  fs.writeFileSync(path.join(dataDir, 'db.json'), JSON.stringify({ stale: 'legacy copy' }));
  await admin.db(dbName).collection('opengym_meta').replaceOne(
    { _id: 'file-import' },
    { complete: true, version: 1, at: new Date(), documents: 1, blobs: 1 },
    { upsert: true },
  );
  server = await startServer(t, { dataDir, dbName });
  r = await server.req('GET', '/api/data', { cookie });
  assert.equal(r.status, 200, server.log());
  assert.equal(r.body.state.workouts[0].name, 'Mongo workout');
  r = await server.req('GET', '/api/social/circles', { cookie });
  assert.equal(r.body.circles.length, 1);
  r = await server.req('GET', `/api/media/${hash}`, { cookie });
  assert.equal(r.status, 200);
  assert.ok(r.body.equals(bytes), 'the media bytes were restored from GridFS into the new cache');

  // The media sweep deletes from GridFS too, not only from the local cache.
  r = await server.req('POST', '/api/media/sweep', { cookie, body: {} });
  assert.equal(r.status, 200);
  assert.equal(r.body.removed, 1, JSON.stringify(r.body));
  r = await server.req('GET', `/api/media/${hash}`, { cookie });
  assert.equal(r.status, 404);
  assert.equal(await admin.db(dbName).collection('opengym_blobs.files').countDocuments(), 0);
});

test('MongoDB mode refuses to start on an empty database while local JSON data still exists', { skip }, async t => {
  const dbName = `${PREFIX}_guard_${process.pid}_${crypto.randomBytes(4).toString('hex')}`;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gym-mongo-guard-'));
  const admin = new MongoClient(URI);
  await admin.connect();
  await admin.db(dbName).dropDatabase();
  fs.writeFileSync(path.join(dataDir, 'secret'), 'a'.repeat(64));
  fs.writeFileSync(path.join(dataDir, 'db.json'), '{"users":[],"creds":[],"subs":[],"invites":[]}');
  t.after(async () => { await admin.db(dbName).dropDatabase().catch(() => {}); await admin.close(); fs.rmSync(dataDir, { recursive: true, force: true }); });
  const child = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost',
      MONGODB_URI: URI, MONGODB_DB: dbName, PASSWORD_LOGIN: '1', AUDIT_LOG: '0' }
  });
  let log = '';
  child.stdout.on('data', d => log += d);
  child.stderr.on('data', d => log += d);
  const code = await new Promise(resolve => child.once('exit', resolve));
  assert.notEqual(code, 0);
  assert.match(log, /Run the MongoDB migration/);

  // With the documents present but no completed-import marker, local data still blocks startup.
  await admin.db(dbName).collection('opengym_documents').insertMany([
    { _id: 'db', text: fs.readFileSync(path.join(dataDir, 'db.json'), 'utf8') },
    { _id: 'secret', text: fs.readFileSync(path.join(dataDir, 'secret'), 'utf8') },
  ]);
  const second = spawn(process.execPath, ['server.js'], {
    cwd: API, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PORT: '0', DATA_DIR: dataDir, ORIGIN, RP_ID: 'localhost',
      MONGODB_URI: URI, MONGODB_DB: dbName, PASSWORD_LOGIN: '1', AUDIT_LOG: '0' }
  });
  let secondLog = '';
  second.stdout.on('data', d => secondLog += d);
  second.stderr.on('data', d => secondLog += d);
  const secondCode = await new Promise(resolve => second.once('exit', resolve));
  assert.notEqual(secondCode, 0);
  assert.match(secondLog, /import has not completed/);
});
