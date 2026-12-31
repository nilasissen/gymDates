/* One storage backend per API process.
 *
 * No MONGODB_URI: every persisted JSON document is exactly the file it always was. With
 * MONGODB_URI and MONGODB_DB: the same document text lives in the `opengym_documents`
 * collection, keyed by the names in paths.js. Uploaded and shared media use GridFS, with the
 * existing DATA_DIR files as a local cache: they are restored when missing and every successful
 * write is copied to GridFS before the HTTP answer is sent.
 *
 * MongoDB mode is one API process, matching the file backend's existing single-writer model.
 * It is deliberately not a multi-replica coordination layer. */
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteLocal } from './local.js';
import { keyForFile, localPathForBlob } from './paths.js';
import { MongoBridge } from './mongo-client.js';

function enoent(file) {
  const e = new Error(`no such document: ${file}`);
  e.code = 'ENOENT';
  return e;
}

function validFileSize(value) {
  return Number.isFinite(value) && value >= 0;
}

export function createStorage({ env = process.env, dataDir = env.DATA_DIR || '/data', bridge = null } = {}) {
  const uri = String(env.MONGODB_URI || '').trim();
  const dbName = String(env.MONGODB_DB || '').trim();
  const mode = uri ? 'mongodb' : 'file';
  const root = path.resolve(dataDir);
  if (uri && !dbName) throw new Error('MONGODB_DB is required when MONGODB_URI is set');
  if (uri && /[<>]/.test(uri)) throw new Error('MONGODB_URI still contains a placeholder. Replace it with the connection string from Atlas.');
  const mongo = uri ? (bridge || new MongoBridge({ uri, dbName, bucketName: 'opengym_blobs' })) : null;

  function keyOf(file) { return keyForFile(file, root); }

  function readText(file) {
    if (mongo) {
      const key = keyOf(file);
      if (key) {
        const text = mongo.call('getDoc', { key });
        if (text == null) throw enoent(file);
        return text;
      }
    }
    return fs.readFileSync(file, 'utf8');
  }

  /** Durable write. In MongoDB mode a mapped document is written only to MongoDB; local
   *  files remain the file backend's format and are not maintained as a second copy. */
  function writeText(file, text, mode) {
    if (mongo) {
      const key = keyOf(file);
      if (key) { mongo.call('putDoc', { key, text }); return; }
    }
    atomicWriteLocal(file, text, mode);
  }

  function remove(file) {
    if (mongo) {
      const key = keyOf(file);
      if (key) {
        const removed = mongo.call('deleteDoc', { key });
        if (!removed) throw enoent(file);
        return;
      }
    }
    fs.unlinkSync(file);
  }

  /** Append to a text document. MongoDB has no in-place append, so this is read + replace; it
   *  is used only by the audit log, which is compacted on a size budget. */
  function appendText(file, suffix) {
    if (mongo) {
      const key = keyOf(file);
      if (key) {
        // No broad catch here: a failed read must leave the existing log untouched. Only a
        // missing document (getDoc returns null) starts an empty one.
        const before = mongo.call('getDoc', { key }) ?? '';
        mongo.call('putDoc', { key, text: before + suffix });
        return;
      }
    }
    fs.appendFileSync(file, suffix);
  }

  function exists(file) {
    if (mongo) {
      const key = keyOf(file);
      if (key) return mongo.call('hasDoc', { key });
    }
    return fs.existsSync(file);
  }

  function sizeOf(file) {
    if (mongo) {
      const key = keyOf(file);
      if (key) {
        const n = mongo.call('docSize', { key });
        if (n == null) throw enoent(file);
        return n;
      }
    }
    return fs.statSync(file).size;
  }

  function listDocKeys(prefix) {
    if (!mongo) throw new Error('listDocKeys is only available in MongoDB mode');
    return mongo.call('listDocKeys', { prefix });
  }

  function fromKey(key) {
    if (!mongo) throw new Error('key access is only available in MongoDB mode');
    return mongo.call('getDoc', { key });
  }

  function toKey(key, text) {
    if (!mongo) throw new Error('key access is only available in MongoDB mode');
    mongo.call('putDoc', { key, text });
  }

  function listStateIds() {
    if (mongo) return listDocKeys('state:').map(key => key.slice(6));
    try {
      return fs.readdirSync(root)
        .filter(name => /^state-[A-Za-z0-9_-]+\.json$/.test(name))
        .map(name => name.slice(6, -5));
    } catch { return []; }
  }

  function listCoachJobIds() {
    if (mongo) return listDocKeys('coach-job:').map(key => key.slice(10));
    try {
      return fs.readdirSync(path.join(root, 'coach'))
        .filter(name => /^[A-Za-z0-9_-]+\.json$/.test(name))
        .map(name => name.slice(0, -5));
    } catch { return []; }
  }

  function ping() {
    if (mongo) return mongo.call('ping');
    try { return fs.statSync(root).isDirectory(); } catch { return false; }
  }

  function health() {
    if (mongo) return mongo.call('health');
    try { return fs.statSync(root).isDirectory(); } catch { return false; }
  }

  function migrationComplete() {
    return mongo ? mongo.call('migrationComplete') : true;
  }

  const blobs = mongo ? {
    put(key, sourcePath) {
      return mongo.call('putBlob', { key, source: path.resolve(sourcePath) });
    },
    get(key, destPath) {
      return mongo.call('getBlob', { key, dest: path.resolve(destPath) });
    },
    delete(key) {
      return mongo.call('deleteBlob', { key });
    },
    deletePrefix(prefix) {
      return mongo.call('deleteBlobPrefix', { prefix });
    },
    list(prefix = '') {
      return mongo.call('listBlobs', { prefix });
    },
    has(key) {
      return mongo.call('hasBlob', { key });
    },
  } : null;

  /** A fresh container has no local upload cache. Rebuild it from GridFS before the media and
   *  library stores scan their folders. Metadata alone decides which files are live; this only
   *  copies bytes the database already owns. */
  function restoreBlobCache() {
    if (!blobs) return { restored: 0, present: 0 };
    let restored = 0, present = 0;
    for (const row of blobs.list('')) {
      const dest = localPathForBlob(row.key, root);
      if (!dest) continue;
      let localSize = null;
      try { localSize = fs.statSync(dest).size; } catch { /* missing */ }
      if (validFileSize(localSize) && localSize === row.size) { present++; continue; }
      blobs.get(row.key, dest);
      restored++;
    }
    if (restored) console.log(`mongo: restored ${restored} media file(s) to the local cache`);
    return { restored, present };
  }

  return {
    mode, usingMongo: !!mongo, root, bridge: mongo,
    keyOf, readText, writeText, appendText, remove, exists, sizeOf, ping, health, migrationComplete,
    listDocKeys, listStateIds, listCoachJobIds, fromKey, toKey,
    blobs, restoreBlobCache,
    close: () => mongo?.close?.(),
  };
}

export const storage = createStorage();
