/* One-way copy of a classic openGym DATA_DIR into MongoDB.
 *
 * Stop the API first: this captures one moment of db.json, the profile states and the separate
 * stores. Every source file stays untouched as the rollback copy. Documents go to
 * opengym_documents exactly as JSON text; upload and shared-library bytes go to the GridFS
 * bucket opengym_blobs. A second run is possible after `--force` (the target is replaced by
 * key), which is also how an interrupted migration is resumed.
 *
 *   docker compose run --rm api npm run migrate:mongo
 *   docker compose run --rm api npm run migrate:mongo -- --force
 *   docker compose run --rm api npm run migrate:mongo -- --dry-run
 *
 * MONGODB_URI and MONGODB_DB select the destination; DATA_DIR holds the source (in compose,
 * /data mounted from ./data). */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { MongoClient, GridFSBucket } from 'mongodb';
import { keyForFile, blobKeyForFile } from './paths.js';

const docsName = 'opengym_documents';
const bucketName = 'opengym_blobs';
const MAX_DOC_BYTES = 15 * 1024 * 1024;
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
    if (entry.isSymbolicLink()) continue;   // do not follow a link out of the data directory
    if (entry.isDirectory()) walk(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function collect() {
  const docs = [];
  const blobs = [];
  const ignored = [];
  const seenDoc = new Map();
  const seenBlob = new Map();
  for (const full of walk(dataDir).sort()) {
    const rel = path.relative(dataDir, full).split(path.sep).join('/');
    const key = keyForFile(full, dataDir);
    if (key) {
      if (seenDoc.has(key)) throw new Error(`two source files map to document ${key}: ${seenDoc.get(key)} and ${rel}`);
      seenDoc.set(key, rel);
      docs.push({ key, full, rel });
      continue;
    }
    const blobKey = blobKeyForFile(full, dataDir);
    if (blobKey) {
      if (seenBlob.has(blobKey)) throw new Error(`two source files map to blob ${blobKey}: ${seenBlob.get(blobKey)} and ${rel}`);
      seenBlob.set(blobKey, rel);
      blobs.push({ key: blobKey, full, rel });
      continue;
    }
    // The GC marks, temp files, health probes and the unreadable-file asides are derived or
    // diagnostic. Everything else is listed so an unexpectedly placed document is noticed
    // rather than silently left behind.
    if (!/(^|\/)(\.gc\.json|\.health-[^/]+)$/.test(rel)
      && !/(^|\/).*\.tmp(?:-[^/]*)?$/.test(rel)
      && !/(^|\/)\.tmp\//.test(rel)
      && !/\.unreadable-\d+$/.test(rel)) {
      ignored.push(rel);
    }
  }
  return { docs, blobs, ignored };
}

const collected = collect();
for (const d of collected.docs) {
  const size = fs.statSync(d.full).size;
  if (size > MAX_DOC_BYTES) {
    console.error(`${d.rel} is ${size} bytes, over the ${MAX_DOC_BYTES}-byte MongoDB document budget.`);
    process.exit(2);
  }
}

console.log(`Source: ${dataDir}`);
console.log(`  ${collected.docs.length} document(s)`);
console.log(`  ${collected.blobs.length} media/library file(s)`);
if (collected.ignored.length) {
  console.log(`  ${collected.ignored.length} unclassified file(s) left local:`);
  for (const rel of collected.ignored.slice(0, 20)) console.log(`    ${rel}`);
  if (collected.ignored.length > 20) console.log(`    ... and ${collected.ignored.length - 20} more`);
}
if (dryRun) {
  console.log('Dry run: nothing was written.');
  process.exit(0);
}

const client = new MongoClient(uri, {
  appName: 'openGym-migrate',
  serverSelectionTimeoutMS: 15000,
  connectTimeoutMS: 15000,
  writeConcern: { w: 'majority' },
});
let failed = false;
try {
  await client.connect();
  const db = client.db(dbName);
  const docs = db.collection(docsName);
  const meta = db.collection('opengym_meta');
  const bucket = new GridFSBucket(db, { bucketName });
  const files = db.collection(bucketName + '.files');

  const existingDocs = await docs.estimatedDocumentCount();
  const existingBlobs = await files.estimatedDocumentCount();
  if ((existingDocs || existingBlobs) && !force) {
    throw new Error(`the destination already has ${existingDocs} document(s) and ${existingBlobs} blob file(s); rerun with --force to replace by key`);
  }
  // From here until verification succeeds, a half-copied database must not look like a completed
  // import to the API's startup guard.
  await meta.deleteOne({ _id: 'file-import' });

  // Documents first: a successful document import is the marker that the source was readable.
  let doneDocs = 0;
  for (const source of collected.docs) {
    const text = fs.readFileSync(source.full, 'utf8');
    if (Buffer.byteLength(text, 'utf8') > MAX_DOC_BYTES) throw new Error(`${source.rel} grew past the MongoDB document limit during import`);
    await docs.replaceOne(
      { _id: source.key },
      { text, updatedAt: new Date(), source: source.rel },
      { upsert: true },
    );
    doneDocs++;
    if (doneDocs % 100 === 0) console.log(`  documents: ${doneDocs}/${collected.docs.length}`);
  }
  console.log(`  documents: ${doneDocs}/${collected.docs.length}`);

  let doneBlobs = 0, skippedBlobs = 0;
  for (const source of collected.blobs) {
    const stat = fs.statSync(source.full);
    const latest = await files.find({ filename: source.key }).sort({ uploadDate: -1, _id: -1 }).limit(1).next();
    if (force && latest && latest.length === stat.size) {
      // A resumed run only re-copies what is missing or has the wrong length.
      skippedBlobs++;
      continue;
    }
    const old = await files.find({ filename: source.key }).project({ _id: 1 }).toArray();
    const upload = bucket.openUploadStream(source.key, { metadata: { source: source.rel } });
    await pipeline(fs.createReadStream(source.full), upload);
    for (const row of old) {
      try { await bucket.delete(row._id); } catch { /* already gone or superseded */ }
    }
    doneBlobs++;
    if (doneBlobs % 25 === 0) console.log(`  blobs: ${doneBlobs}/${collected.blobs.length}`);
  }
  console.log(`  blobs: ${doneBlobs} copied, ${skippedBlobs} already present`);

  // Read back every document and compare bytes. A successful upsert is not proof that what
  // landed is what was read when character encodings, truncation or a wrong file were involved.
  for (const source of collected.docs) {
    const row = await docs.findOne({ _id: source.key }, { projection: { text: 1 } });
    const expected = fs.readFileSync(source.full, 'utf8');
    if (!row || row.text !== expected) throw new Error(`verification failed for ${source.rel}`);
  }
  for (const source of collected.blobs) {
    const latest = await files.find({ filename: source.key }).sort({ uploadDate: -1, _id: -1 }).limit(1).next();
    if (!latest || latest.length !== fs.statSync(source.full).size) throw new Error(`verification failed for ${source.rel}`);
  }

  const fingerprint = crypto.createHash('sha256').update(collected.docs.map(d => d.key + ':' + d.rel + ':' + fs.statSync(d.full).size).join('\n')).digest('hex');
  await meta.replaceOne(
    { _id: 'file-import' },
    { complete: true, version: 1, at: new Date(), documents: collected.docs.length, blobs: collected.blobs.length, sourceFingerprint: fingerprint },
    { upsert: true },
  );
  console.log(`Migration complete into database "${dbName}": ${collected.docs.length} document(s), ${collected.blobs.length} blob file(s).`);
  console.log('The source files under DATA_DIR were not changed. Stop the API before this run and keep that copy until the MongoDB instance is verified.');
  console.log(`source fingerprint: ${fingerprint.slice(0, 16)}`);
} catch (e) {
  failed = true;
  console.error('Migration failed:', e.message);
} finally {
  await client.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
