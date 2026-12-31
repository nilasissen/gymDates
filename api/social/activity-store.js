// The derived activity document behind circle leaderboards.
//
// DATA_DIR/social-activity.json is independent of circles and profile documents. It is only a
// cache of what each profile currently shares; the profile's workouts remain the source of
// truth. A missing file creates nothing. A corrupt or unsupported file is refused and never
// overwritten. Repeating a read with the same profile revision reuses the stored events.
import { atomicWrite } from '../durable.js';
import { storage } from '../storage/index.js';
import { deriveActivityEvents, SOCIAL_ACTIVITY_VERSION, socialActivityConsent } from './activity.js';
import { SocialError } from './store.js';

export const ACTIVITY_SCHEMA_VERSION = 1;

const clone = value => structuredClone(value);
const iso = ms => new Date(ms).toISOString();
const isMap = value => !!value && typeof value === 'object' && !Array.isArray(value);

/** A change of profile document invalidates the derived events exactly when its write id changes. */
function stateStamp(state) {
  const wid = typeof state?._wid === 'string' && state._wid ? `w:${state._wid}` : '';
  const rev = Number(state?._rev) || 0;
  return wid || (rev > 0 ? `r:${rev}` : '');
}

/** A store of derived shared-workout events, with explicit, synchronous mutations. */
export function createActivityStore({ file, now = () => Date.now() } = {}) {
  if (!file) throw new Error('activity store needs a file');
  let data = null;

  const blank = () => ({ schemaVersion: ACTIVITY_SCHEMA_VERSION, users: {} });

  function load() {
    if (data) return data;
    let raw;
    try {
      raw = storage.readText(file);
    } catch (e) {
      if (e.code === 'ENOENT') { data = blank(); return data; }
      throw new SocialError(503, 'social-activity-unreadable', 'shared activity data cannot be read');
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new SocialError(503, 'social-activity-unreadable', 'shared activity data cannot be read');
    }
    if (!isMap(parsed) || parsed.schemaVersion !== ACTIVITY_SCHEMA_VERSION || !isMap(parsed.users)
      || Object.values(parsed.users).some(record => !isMap(record) || !Array.isArray(record.events))) {
      throw new SocialError(503, 'social-activity-unreadable', 'shared activity data cannot be read');
    }
    data = parsed;
    return data;
  }

  function write(next) {
    atomicWrite(file, JSON.stringify(next), 0o600);
    data = next;
  }

  function remove(uid) {
    const current = load();
    if (!Object.hasOwn(current.users, uid)) return false;
    const next = clone(current);
    delete next.users[uid];
    write(next);
    return true;
  }

  return {
    /**
     * Bring one profile's cached events in line with its current sharing consent and workouts.
     * Returns whether the profile is sharing and the event list safe for leaderboard use.
     */
    sync(uid, state) {
      const consent = socialActivityConsent(state);
      const current = load();
      const existing = current.users[uid];
      if (!consent) {
        remove(uid);
        return { sharing: false, since: null, events: [] };
      }

      const stamp = stateStamp(state);
      if (existing && stamp && existing.stamp === stamp && existing.since === consent.since
        && existing.version === SOCIAL_ACTIVITY_VERSION) {
        return { sharing: true, since: existing.since, events: clone(existing.events) };
      }

      const events = deriveActivityEvents(uid, state);
      const next = clone(current);
      next.users[uid] = {
        version: SOCIAL_ACTIVITY_VERSION,
        since: consent.since,
        stamp,
        updatedAt: iso(now()),
        events,
      };
      write(next);
      return { sharing: true, since: consent.since, events: clone(events) };
    },

    /** Drop one profile's events on consent withdrawal, Social off, or a missing profile. */
    revokeIfOff(uid, state) {
      if (socialActivityConsent(state)) return false;
      return remove(uid);
    },

    /** Account deletion: no activity for an account that no longer exists. */
    removeUser(uid) {
      return remove(uid);
    },
  };
}
