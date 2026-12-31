/* Reverse of migrate.js: write the current MongoDB data back out as classic DATA_DIR files.
 *
 * This is the rollback path after MongoDB has become live. Stop the API first; otherwise the
 * exported db.json and states can be overwritten by the running server before it is stopped.
 * Existing local files are replaced, so --force is required when target data already exists.
 *
 *   docker compose run --rm api npm run export:mongo -- --force
 *
 * The database is never modified. Derived local files (upload GC marks, temp files, provider
 * runtime credential caches) are regenerated or re-created by their owners, not exported. */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { MongoClient, GridFSBucket } from 'mongodb';
import { fileForDocKey, localPathForBlob, keyForFile, blobKeyForFile } from './paths.js';
import { atomicWriteLocal } from './local.js';

const docsName = 'opengym_documents';
const bucketName = 'opengym_blobs';
const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const dryRun = args.has('--dry-run');
const dataDir = path.resolve(process.env.DATA_DIR || '/data');
const uri = String(process.env.MONGODB_URI || '').trim();
const dbName = String(process.env.MONGODB_DB || '').trim();

if (!uri || !dbName) {
  console.error('MONGODB_URI and MONGODB_DB are required.');
  process.exit(2);
}
if (!fs.existsSync(dataDir) || !fs.statSync(dataDir).isDirectory()) {
  console.error(`DATA_DIR does not exist: ${dataDir}`);
  process.exit(2);
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

const client = new MongoClient(uri, {
  appName: 'openGym-export',
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 15000,
});
let failed = false;
try {
  await client.connect();
  const db = client.db(dbName);
  const docs = db.collection(docsName);
  const bucket = new GridFSBucket(db, { bucketName });
  const files = db.collection(bucketName + '.files');

  const docRows = await docs.find({}, { projection: { _id: 1, text: 1 } }).toArray();
  const mapped = [];
  const unknown = [];
  for (const row of docRows) {
    if (!row || typeof row._id !== 'string') continue;
    const file = fileForDocKey(row._id, dataDir);
    if (!file) { unknown.push(row._id); continue; }
    mapped.push({ file, text: row.text ?? '' });
  }
  const blobRows = await files.find({}, { projection: { filename: 1, length: 1, uploadDate: 1 } })
    .sort({ uploadDate: -1, _id: -1 }).toArray();
  const latest = new Map();
  for (const row of blobRows) if (!latest.has(row.filename)) latest.set(row.filename, row);
  const blobs = [];
  for (const [key, row] of latest) {
    const dest = localPathForBlob(key, dataDir);
    if (dest) blobs.push({ key, row, dest });
    else unknown.push(key);
  }

  console.log(`MongoDB export from "${dbName}" to ${dataDir}`);
  console.log(`  ${mapped.length} document(s)`);
  console.log(`  ${blobs.length} media/library file(s)`);
  if (unknown.length) {
    console.log(`  ${unknown.length} internal or unknown key(s) skipped:`);
    for (const key of unknown.slice(0, 20)) console.log(`    ${key}`);
    if (unknown.length > 20) console.log(`    ... and ${unknown.length - 20} more`);
  }
  if (dryRun) {
    console.log('Dry run: nothing was written.');
    process.exit(0);
  }

  if (!force) {
    const existing = mapped.find(row => fs.existsSync(row.file)) || blobs.find(row => fs.existsSync(row.dest));
    if (existing) {
      throw new Error(`target data already exists (${path.relative(dataDir, existing.file || existing.dest)}); stop the API and rerun with --force`);
    }
  }

  // File mode used to hold this instance's data. With --force the export is a replacement, so
  // a profile/store deleted while MongoDB was live must not reappear from a stale local file.
  // Only mapped files are touched; upload temp/GC marks and other derived files are left alone.
  const keepDocs = new Set(mapped.map(row => keyForFile(row.file, dataDir)));
  const keepBlobs = new Set(blobs.map(row => row.key));
  let removed = 0;
  for (const full of walk(dataDir)) {
    const docKey = keyForFile(full, dataDir);
    const blobKey = docKey ? null : blobKeyForFile(full, dataDir);
    if ((docKey && !keepDocs.has(docKey)) || (blobKey && !keepBlobs.has(blobKey))) {
      try { fs.unlinkSync(full); removed++; } catch { /* already gone */ }
    }
  }
  if (removed) console.log(`  removed ${removed} stale local file(s) not present in MongoDB`);

  for (const row of mapped) {
    fs.mkdirSync(path.dirname(row.file), { recursive: true });
    atomicWriteLocal(row.file, row.text, 0o600);
  }
  console.log(`  wrote ${mapped.length} document(s)`);

  let done = 0;
  for (const row of blobs) {
    fs.mkdirSync(path.dirname(row.dest), { recursive: true, mode: 0o700 });
    const tmp = row.dest + '.mongo-export-' + process.pid;
    const out = fs.createWriteStream(tmp, { mode: 0o600 });
    try {
      await pipeline(bucket.openDownloadStream(row.row._id), out);
      try { fs.chmodSync(tmp, 0o600); } catch { /* host filesystem */ }
      fs.renameSync(tmp, row.dest);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch { /* never created */ }
      throw e;
    }
    done++;
    if (done % 25 === 0) console.log(`  media/library files: ${done}/${blobs.length}`);
  }
  console.log(`  wrote ${done} media/library file(s)`);
  console.log('Export complete. The MongoDB data was not changed. Start the file-backend API without MONGODB_URI to use this copy.');
} catch (e) {
  failed = true;
  console.error('Export failed:', e.message);
} finally {
  await client.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
