/* MongoDB operations for the synchronous storage adapter.
 *
 * The API's stores are synchronous by design: a mutation and its durable write happen in one
 * turn of the event loop, and the HTTP answer is only sent after that write returns. The
 * official driver is Promise-only, so its operations run here and the caller waits for the
 * result. This keeps the existing single-writer rules intact. It is deliberately one bridge
 * per API process; MongoDB mode is a single-API-instance deployment, just like file mode. */
import { workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import crypto from 'node:crypto';
import { MongoClient, GridFSBucket } from 'mongodb';

const { uri, dbName, port, signalBuffer, bucketName } = workerData;
const signal = new Int32Array(signalBuffer);
const docsName = 'opengym_documents';
// BSON documents can be 16 MiB. Leave room for field names, the text wrapper and driver
// overhead; the HTTP API caps a profile state at 5 MiB, so ordinary data is far below this.
const MAX_DOC_BYTES = 15 * 1024 * 1024;

let client;
let db;
let docs;
let bucket;
let files;
const bucketFile = name => name + '.files';

function reply(message) {
  port.postMessage(message);
  Atomics.add(signal, 0, 1);
  Atomics.notify(signal, 0, 1);
}

function errorOf(e) {
  return {
    name: e?.name || 'Error',
    message: String(e?.message || e),
    ...(e?.code != null ? { code: e.code } : {}),
  };
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function checkKey(key) {
  if (typeof key !== 'string' || !key || key.length > 300) throw new Error('invalid document key');
}

function checkText(text) {
  if (typeof text !== 'string') throw new Error('document text must be a string');
  if (Buffer.byteLength(text, 'utf8') > MAX_DOC_BYTES) {
    const e = new Error('document is too large for one MongoDB document');
    e.code = 'EDOCBIG';
    throw e;
  }
}

async function latestBlob(key) {
  return files.find({ filename: key }).sort({ uploadDate: -1, _id: -1 }).limit(1).next();
}

async function deleteFiles(rows, { strict = true } = {}) {
  let removed = 0;
  let firstError = null;
  for (const row of rows) {
    try { await bucket.delete(row._id); removed++; }
    catch (e) { firstError ||= e; }
  }
  if (strict && firstError) throw firstError;
  return removed;
}

async function handle(op, args) {
  switch (op) {
    case 'ping':
      return (await db.command({ ping: 1 })).ok === 1;

    case 'health': {
      // One write and its delete: a reachable server with a read-only or full database must
      // not answer the container health check with success.
      const key = 'health:' + process.pid + ':' + crypto.randomBytes(8).toString('hex');
      await docs.replaceOne({ _id: key }, { text: '', updatedAt: new Date() }, { upsert: true });
      await docs.deleteOne({ _id: key });
      return true;
    }

    case 'migrationComplete': {
      const row = await db.collection('opengym_meta').findOne(
        { _id: 'file-import' },
        { projection: { complete: 1 } },
      );
      return row?.complete === true;
    }

    case 'getDoc': {
      checkKey(args.key);
      const row = await docs.findOne({ _id: args.key }, { projection: { _id: 0, text: 1 } });
      return row ? row.text : null;
    }

    case 'hasDoc': {
      checkKey(args.key);
      return !!(await docs.findOne({ _id: args.key }, { projection: { _id: 1 } }));
    }

    case 'putDoc': {
      checkKey(args.key);
      checkText(args.text);
      await docs.replaceOne(
        { _id: args.key },
        { text: args.text, updatedAt: new Date() },
        { upsert: true },
      );
      return true;
    }

    case 'deleteDoc': {
      checkKey(args.key);
      return (await docs.deleteOne({ _id: args.key })).deletedCount || 0;
    }

    case 'listDocKeys': {
      const prefix = String(args.prefix || '');
      if (prefix.length > 120) throw new Error('document prefix is too long');
      const cursor = docs.find(
        { _id: { $regex: '^' + escapeRegex(prefix) } },
        { projection: { _id: 1 } },
      ).sort({ _id: 1 });
      return (await cursor.toArray()).map(row => row._id);
    }

    case 'docSize': {
      checkKey(args.key);
      const row = await docs.aggregate([
        { $match: { _id: args.key } },
        { $project: { size: { $strLenBytes: '$text' } } },
      ]).next();
      return row ? row.size : null;
    }

    case 'putBlob': {
      if (typeof args.key !== 'string' || !args.key) throw new Error('invalid blob key');
      if (typeof args.source !== 'string' || !args.source) throw new Error('blob source is required');
      const old = await files.find({ filename: args.key }).project({ _id: 1 }).toArray();
      const upload = bucket.openUploadStream(args.key, {
        metadata: args.metadata && typeof args.metadata === 'object' ? args.metadata : {},
      });
      await pipeline(fs.createReadStream(args.source), upload);
      const made = await files.findOne({ _id: upload.id }, { projection: { length: 1 } });
      // Remove old revisions after the new one exists. A crash between the two leaves an
      // older revision beside the newest one; readers always choose the newest.
      await deleteFiles(old, { strict: false });
      return { size: made?.length ?? 0 };
    }

    case 'getBlob': {
      if (typeof args.key !== 'string' || typeof args.dest !== 'string') throw new Error('invalid blob arguments');
      const f = await latestBlob(args.key);
      if (!f) return null;
      fs.mkdirSync(path.dirname(args.dest), { recursive: true, mode: 0o700 });
      const tmp = args.dest + '.mongo-' + process.pid + '-' + crypto.randomBytes(6).toString('hex');
      const out = fs.createWriteStream(tmp, { mode: 0o600 });
      try {
        await pipeline(bucket.openDownloadStream(f._id), out);
        try { fs.chmodSync(tmp, 0o600); } catch { /* host filesystem */ }
        fs.renameSync(tmp, args.dest);
      } catch (e) {
        try { fs.unlinkSync(tmp); } catch { /* never created */ }
        throw e;
      }
      return { size: f.length, uploadDate: f.uploadDate };
    }

    case 'deleteBlob': {
      if (typeof args.key !== 'string' || !args.key) throw new Error('invalid blob key');
      return deleteFiles(await files.find({ filename: args.key }).toArray());
    }

    case 'deleteBlobPrefix': {
      const prefix = String(args.prefix || '');
      if (!prefix) throw new Error('a blob prefix is required');
      const rows = await files.find({ filename: { $regex: '^' + escapeRegex(prefix) } }).toArray();
      return deleteFiles(rows);
    }

    case 'listBlobs': {
      const prefix = String(args.prefix || '');
      const rows = await files.find(
        { filename: { $regex: '^' + escapeRegex(prefix) } },
        { projection: { filename: 1, length: 1, uploadDate: 1 } },
      ).sort({ uploadDate: -1, _id: -1 }).toArray();
      const seen = new Set();
      const out = [];
      for (const row of rows) {
        if (seen.has(row.filename)) continue;
        seen.add(row.filename);
        out.push({ key: row.filename, size: row.length, uploadDate: row.uploadDate });
      }
      return out;
    }

    case 'hasBlob': {
      if (typeof args.key !== 'string' || !args.key) throw new Error('invalid blob key');
      return !!(await latestBlob(args.key));
    }

    default:
      throw new Error('unknown MongoDB operation: ' + op);
  }
}

async function start() {
  try {
    client = new MongoClient(uri, {
      appName: 'openGym',
      serverSelectionTimeoutMS: 15000,
      connectTimeoutMS: 15000,
      socketTimeoutMS: 300000,
      writeConcern: { w: 'majority' },
    });
    await client.connect();
    db = client.db(dbName);
    docs = db.collection(docsName);
    bucket = new GridFSBucket(db, { bucketName });
    files = db.collection(bucketFile(bucketName));
    reply({ ready: true });
  } catch (e) {
    reply({ ready: false, error: errorOf(e) });
    return;
  }
  port.on('message', async message => {
    try {
      const result = await handle(message.op, message.args || {});
      reply({ id: message.id, ok: true, result });
    } catch (e) {
      reply({ id: message.id, ok: false, error: errorOf(e) });
    }
  });
}

start();
