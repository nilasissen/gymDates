/* Logical names for the documents the API keeps under DATA_DIR, and the two blob folders
 * that move to GridFS. The file backend still uses the paths themselves; MongoDB mode uses
 * exactly these keys, so a migration can move every JSON file without rewriting its contents.
 *
 * A name here is a whole JSON document, not a database row. openGym's profile sync is one
 * document per profile, and its stores are small whole-file documents. Keeping that shape
 * preserves every existing merge, revision and backup rule instead of inventing a second
 * data model beside the devices' sync protocol. */
import path from 'node:path';

const EXT = '(?:jpg|png|webp|gif|mp4|mov|webm|wav)';
const HASH = '[0-9a-f]{64}';
const FIXED = new Map([
  ['db.json', 'db'],
  ['db.json.bak', 'db.bak'],
  ['secret', 'secret'],
  ['vapid.json', 'vapid'],
  ['audit.log', 'audit'],
  ['org.json', 'org'],
  ['org.json.bak', 'org.bak'],
  ['social.json', 'social'],
  ['social-activity.json', 'social-activity'],
  ['coach.json', 'coach'],
  ['integrations/outbox.json', 'integrations-outbox'],
  ['shared/items.json', 'shared-items'],
  ['shared/items.json.bak', 'shared-items.bak'],
  ['shared/blocklist.json', 'shared-blocklist'],
]);
const FIXED_BY_KEY = new Map([...FIXED].map(([file, key]) => [key, file]));

function relative(file, dataDir) {
  const rel = path.relative(path.resolve(dataDir), path.resolve(file));
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) return null;
  return rel.split(path.sep).join('/');
}

/** The MongoDB `_id` for a persistent JSON document at `file`, or null for anything else. */
export function keyForFile(file, dataDir) {
  const rel = relative(file, dataDir);
  if (!rel) return null;
  if (FIXED.has(rel)) return FIXED.get(rel);
  let m = /^state-([A-Za-z0-9_-]+)\.json$/.exec(rel);
  if (m) return `state:${m[1]}`;
  m = /^watch-([A-Za-z0-9_-]+)\.json$/.exec(rel);
  if (m) return `watch:${m[1]}`;
  m = /^coach-auth-([A-Za-z0-9_-]+)\.json$/.exec(rel);
  if (m) return `coach-auth:${m[1]}`;
  m = /^coach\/([A-Za-z0-9_-]+)\.json$/.exec(rel);
  if (m) return `coach-job:${m[1]}`;
  m = /^integrations\/u-([A-Za-z0-9_-]+)\.json$/.exec(rel);
  if (m) return `integration:${m[1]}`;
  m = /^share\/([A-Za-z0-9_-]+)\.json$/.exec(rel);
  if (m) return `share:${m[1]}`;
  return null;
}

/** The legacy file path for a stored document key, or null for a key we do not own. */
export function fileForDocKey(key, dataDir) {
  if (FIXED_BY_KEY.has(key)) return path.join(dataDir, ...FIXED_BY_KEY.get(key).split('/'));
  const parts = [
    [/^state:([A-Za-z0-9_-]+)$/, uid => `state-${uid}.json`],
    [/^watch:([A-Za-z0-9_-]+)$/, uid => `watch-${uid}.json`],
    [/^coach-auth:([A-Za-z0-9_-]+)$/, uid => `coach-auth-${uid}.json`],
    [/^coach-job:([A-Za-z0-9_-]+)$/, uid => `coach/${uid}.json`],
    [/^integration:([A-Za-z0-9_-]+)$/, uid => `integrations/u-${uid}.json`],
    [/^share:([A-Za-z0-9_-]+)$/, uid => `share/${uid}.json`],
  ];
  for (const [re, rel] of parts) {
    const m = re.exec(key);
    if (m) return path.join(dataDir, ...rel(m[1]).split('/'));
  }
  return null;
}

/**
 * A custom-exercise upload or a shared-library file, named for GridFS. Derived bookkeeping
 * (`.gc.json`, temporary uploads, metadata backups) stays local: losing it can only extend a
 * grace period or repeat work, never lose a user's bytes.
 */
export function blobKeyForFile(file, dataDir) {
  const rel = relative(file, dataDir);
  if (!rel) return null;
  let m = new RegExp(`^uploads/([A-Za-z0-9_-]+)/(${HASH}\\.${EXT})$`).exec(rel);
  if (m) return `media/${m[1]}/${m[2]}`;
  m = new RegExp(`^shared/media/(${HASH}\\.${EXT})$`).exec(rel);
  if (m) return `shared/${m[1]}`;
  return null;
}

/** Where a blob lives in the local cache, or null for a name we did not write. */
export function localPathForBlob(key, dataDir) {
  let m = new RegExp(`^media/([A-Za-z0-9_-]+)/(${HASH}\\.${EXT})$`).exec(key);
  if (m) return path.join(dataDir, 'uploads', m[1], m[2]);
  m = new RegExp(`^shared/(${HASH}\\.${EXT})$`).exec(key);
  if (m) return path.join(dataDir, 'shared', 'media', m[1]);
  return null;
}
