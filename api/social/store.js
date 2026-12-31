// Social circles: the optional, isolated data layer behind /api/social.
//
// Circles live in DATA_DIR/social.json, apart from db.json and the per-profile state files. A
// profile with Social off never creates or touches the file. Every write is a versioned,
// atomic replacement of that one document; schemaVersion guards future migrations and an
// unreadable file is never overwritten.
//
// The server is the authority for every membership and role decision. Names are read live
// from the account table through nameOf(), so a rename is reflected without rewriting circles.
import crypto from 'node:crypto';
import { atomicWrite } from '../durable.js';
import { storage } from '../storage/index.js';

export const SOCIAL_SCHEMA_VERSION = 1;
export const SOCIAL_LIMITS = {
  circleName: 60,
  circleDescription: 320,
  ownedCircles: 50,
  memberships: 200,
  members: 200,
  pendingInvites: 100,
  invitesToUser: 20,
};

export class SocialError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const clone = value => structuredClone(value);
const iso = ms => new Date(ms).toISOString();

function textOf(value, max) {
  if (typeof value !== 'string') return { value: '', length: 0, ok: false };
  const clean = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  return { value: chars.slice(0, max).join(''), length: chars.length, ok: true };
}

const defaultNewId = prefix => `${prefix}_${crypto.randomBytes(10).toString('base64url')}`;

/** A circle store with explicit, synchronous mutations. */
export function createSocialStore({
  file,
  now = () => Date.now(),
  newId = defaultNewId,
  nameOf = () => '',
} = {}) {
  if (!file) throw new Error('social store needs a file');
  let state = null;

  const blank = () => ({ schemaVersion: SOCIAL_SCHEMA_VERSION, circles: [] });

  function load() {
    if (state) return state;
    let raw;
    try {
      raw = storage.readText(file);
    } catch (e) {
      if (e.code === 'ENOENT') { state = blank(); return state; }
      throw new SocialError(503, 'social-unreadable', 'social data cannot be read');
    }
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      throw new SocialError(503, 'social-unreadable', 'social data cannot be read');
    }
    if (!data || data.schemaVersion !== SOCIAL_SCHEMA_VERSION || !Array.isArray(data.circles)) {
      throw new SocialError(503, 'social-unreadable', 'social data cannot be read');
    }
    state = data;
    return state;
  }

  function write(next) {
    atomicWrite(file, JSON.stringify(next), 0o600);
    state = next;
  }

  const person = id => ({ id, name: nameOf(id) || '' });
  const memberOf = (circle, uid) => circle.members.find(m => m.userId === uid) || null;

  function missing() {
    throw new SocialError(404, 'circle-not-found', 'circle not found');
  }

  function memberCircle(circle, uid) {
    const member = memberOf(circle, uid);
    if (!member) missing();
    return member;
  }

  function managerCircle(circle, uid) {
    const member = memberCircle(circle, uid);
    if (member.role === 'member') throw new SocialError(403, 'forbidden', 'not allowed');
    return member;
  }

  function ownerCircle(circle, uid) {
    const member = managerCircle(circle, uid);
    if (member.role !== 'owner') throw new SocialError(403, 'forbidden', 'not allowed');
    return member;
  }

  const circlesFor = (data, uid) => data.circles.filter(c => memberOf(c, uid));
  const membershipsOf = (data, uid) => circlesFor(data, uid).length;
  const pendingFor = (data, uid) => data.circles.reduce(
    (n, c) => n + c.invitations.filter(i => i.userId === uid).length, 0,
  );

  function uniqueId(next, prefix) {
    for (let tries = 0; tries < 100; tries++) {
      const id = newId(prefix);
      const used = prefix === 'c'
        ? next.circles.some(c => c.id === id)
        : next.circles.some(c => c.invitations.some(i => i.id === id));
      if (!used) return id;
    }
    throw new SocialError(503, 'social-id-failed', 'could not make an id');
  }

  function summary(circle, uid) {
    const viewer = memberOf(circle, uid);
    const pending = circle.invitations.length;
    return {
      id: circle.id,
      name: circle.name,
      description: circle.description,
      createdAt: circle.createdAt,
      updatedAt: circle.updatedAt,
      rev: circle.rev,
      owner: person(circle.ownerId),
      ownerId: circle.ownerId,
      role: viewer ? viewer.role : null,
      memberCount: circle.members.length,
      ...(viewer && viewer.role !== 'member' ? { pendingInviteCount: pending } : {}),
    };
  }

  function listFor(data, uid) {
    return circlesFor(data, uid)
      .slice()
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)) || a.name.localeCompare(b.name))
      .map(c => summary(c, uid));
  }

  function detail(circle, uid) {
    const viewer = memberCircle(circle, uid);
    const sortedMembers = [...circle.members].sort((a, b) => {
      const order = { owner: 0, admin: 1, member: 2 };
      return order[a.role] - order[b.role] || String(a.joinedAt).localeCompare(String(b.joinedAt));
    });
    const invitations = viewer.role === 'member' ? [] : [...circle.invitations]
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
      .map(i => ({
        id: i.id,
        user: person(i.userId),
        invitedBy: person(i.invitedBy),
        createdAt: i.createdAt,
        role: i.role,
      }));
    return {
      id: circle.id,
      name: circle.name,
      description: circle.description,
      createdAt: circle.createdAt,
      updatedAt: circle.updatedAt,
      rev: circle.rev,
      owner: person(circle.ownerId),
      ownerId: circle.ownerId,
      role: viewer.role,
      members: sortedMembers.map(m => ({
        ...person(m.userId),
        role: m.role,
        joinedAt: m.joinedAt,
        isYou: m.userId === uid,
      })),
      invitations,
      counts: {
        members: circle.members.length,
        admins: circle.members.filter(m => m.role === 'admin').length,
        ...(viewer.role !== 'member' ? { pendingInvitations: circle.invitations.length } : {}),
      },
      permissions: {
        canEdit: viewer.role !== 'member',
        canInvite: viewer.role !== 'member' && circle.members.length + circle.invitations.length < SOCIAL_LIMITS.members,
        canManageRoles: viewer.role === 'owner',
        canRemoveMembers: viewer.role !== 'member',
        canDelete: viewer.role === 'owner',
        canLeave: viewer.role !== 'owner',
        canTransfer: viewer.role === 'owner' && circle.members.length > 1,
      },
    };
  }

  function invitationFor(circle, uid) {
    return circle.invitations.filter(i => i.userId === uid).map(i => ({
      id: i.id,
      circle: {
        id: circle.id,
        name: circle.name,
        description: circle.description,
        owner: person(circle.ownerId),
        memberCount: circle.members.length,
        createdAt: circle.createdAt,
        updatedAt: circle.updatedAt,
      },
      invitedBy: person(i.invitedBy),
      createdAt: i.createdAt,
      role: i.role,
    }));
  }

  return {
    /** Circles the profile belongs to, newest activity first. */
    list(uid) {
      return listFor(load(), uid);
    },

    /** The Social landing dashboard: memberships, roles and waiting invitations. */
    overview(uid) {
      const data = load();
      const circles = listFor(data, uid);
      const invitations = data.circles
        .filter(c => c.invitations.some(i => i.userId === uid))
        .flatMap(c => invitationFor(c, uid));
      return {
        stats: {
          circles: circles.length,
          owned: circles.filter(c => c.role === 'owner').length,
          admin: circles.filter(c => c.role === 'admin').length,
          invitations: invitations.length,
        },
        circles,
        invitations,
      };
    },

    get(uid, id) {
      const circle = load().circles.find(c => c.id === id);
      if (!circle) missing();
      return detail(circle, uid);
    },

    create(uid, input = {}) {
      const data = load();
      const name = textOf(input.name, SOCIAL_LIMITS.circleName);
      if (!name.ok || !name.value) throw new SocialError(400, 'circle-name-required', 'circle name required');
      if (name.length > SOCIAL_LIMITS.circleName) throw new SocialError(400, 'circle-name-too-long', 'circle name too long');
      const desc = textOf(input.description ?? '', SOCIAL_LIMITS.circleDescription);
      if (!desc.ok || desc.length > SOCIAL_LIMITS.circleDescription) throw new SocialError(400, 'circle-description-too-long', 'description too long');
      const next = clone(data);
      if (next.circles.filter(c => c.ownerId === uid).length >= SOCIAL_LIMITS.ownedCircles) {
        throw new SocialError(409, 'circle-limit', 'too many owned circles');
      }
      if (membershipsOf(next, uid) >= SOCIAL_LIMITS.memberships) {
        throw new SocialError(409, 'circle-membership-limit', 'too many circles');
      }
      const at = iso(now());
      const circle = {
        id: uniqueId(next, 'c'),
        name: name.value,
        description: desc.value,
        ownerId: uid,
        createdAt: at,
        updatedAt: at,
        rev: 1,
        members: [{ userId: uid, role: 'owner', joinedAt: at }],
        invitations: [],
      };
      next.circles.push(circle);
      write(next);
      return detail(circle, uid);
    },

    update(uid, id, input = {}) {
      const data = load();
      const next = clone(data);
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      managerCircle(circle, uid);
      if (input.rev != null && Number(input.rev) !== circle.rev) {
        throw new SocialError(409, 'circle-changed', 'the circle changed');
      }
      if (input.name !== undefined) {
        const name = textOf(input.name, SOCIAL_LIMITS.circleName);
        if (!name.ok || !name.value) throw new SocialError(400, 'circle-name-required', 'circle name required');
        if (name.length > SOCIAL_LIMITS.circleName) throw new SocialError(400, 'circle-name-too-long', 'circle name too long');
        circle.name = name.value;
      }
      if (input.description !== undefined) {
        const desc = textOf(input.description ?? '', SOCIAL_LIMITS.circleDescription);
        if (!desc.ok || desc.length > SOCIAL_LIMITS.circleDescription) throw new SocialError(400, 'circle-description-too-long', 'description too long');
        circle.description = desc.value;
      }
      circle.updatedAt = iso(now());
      circle.rev += 1;
      write(next);
      return detail(circle, uid);
    },

    remove(uid, id) {
      const next = clone(load());
      const index = next.circles.findIndex(c => c.id === id);
      if (index < 0) missing();
      ownerCircle(next.circles[index], uid);
      next.circles.splice(index, 1);
      write(next);
      return { ok: true };
    },

    invite(uid, id, userId) {
      if (userId === uid) throw new SocialError(400, 'invite-self', 'you are already in this circle');
      const data = load();
      const next = clone(data);
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      managerCircle(circle, uid);
      if (memberOf(circle, userId)) throw new SocialError(409, 'already-member', 'already a member');
      if (circle.invitations.some(i => i.userId === userId)) {
        throw new SocialError(409, 'invite-pending', 'an invitation is already waiting');
      }
      if (circle.members.length + circle.invitations.length >= SOCIAL_LIMITS.members) {
        throw new SocialError(409, 'circle-full', 'this circle is full');
      }
      if (circle.invitations.length >= SOCIAL_LIMITS.pendingInvites) {
        throw new SocialError(409, 'circle-full', 'this circle is full');
      }
      if (pendingFor(next, userId) >= SOCIAL_LIMITS.invitesToUser) {
        throw new SocialError(409, 'invitee-busy', 'that person has too many invitations waiting');
      }
      const at = iso(now());
      circle.invitations.push({ id: uniqueId(next, 'i'), userId, invitedBy: uid, role: 'member', createdAt: at });
      circle.updatedAt = at;
      circle.rev += 1;
      write(next);
      return { id: circle.invitations[circle.invitations.length - 1].id };
    },

    /** Accept one of my invitations. Idempotent once the circle already has me as a member. */
    accept(uid, invitationId) {
      const next = clone(load());
      let found = null;
      for (const circle of next.circles) {
        const i = circle.invitations.findIndex(x => x.id === invitationId && x.userId === uid);
        if (i >= 0) { found = { circle, i }; break; }
      }
      if (!found) throw new SocialError(404, 'invitation-not-found', 'invitation not found');
      const { circle, i } = found;
      const at = iso(now());
      if (!memberOf(circle, uid)) {
        if (circle.members.length >= SOCIAL_LIMITS.members) throw new SocialError(409, 'circle-full', 'this circle is full');
        if (membershipsOf(next, uid) >= SOCIAL_LIMITS.memberships) {
          throw new SocialError(409, 'circle-membership-limit', 'too many circles');
        }
        circle.members.push({ userId: uid, role: 'member', joinedAt: at });
      }
      circle.invitations.splice(i, 1);
      circle.updatedAt = at;
      circle.rev += 1;
      write(next);
      return { circleId: circle.id };
    },

    decline(uid, invitationId) {
      const next = clone(load());
      for (const circle of next.circles) {
        const i = circle.invitations.findIndex(x => x.id === invitationId && x.userId === uid);
        if (i >= 0) {
          circle.invitations.splice(i, 1);
          circle.updatedAt = iso(now());
          circle.rev += 1;
          write(next);
          return { ok: true };
        }
      }
      throw new SocialError(404, 'invitation-not-found', 'invitation not found');
    },

    revoke(uid, id, invitationId) {
      const next = clone(load());
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      managerCircle(circle, uid);
      const i = circle.invitations.findIndex(x => x.id === invitationId);
      if (i < 0) throw new SocialError(404, 'invitation-not-found', 'invitation not found');
      circle.invitations.splice(i, 1);
      circle.updatedAt = iso(now());
      circle.rev += 1;
      write(next);
      return { ok: true };
    },

    leave(uid, id) {
      const next = clone(load());
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      const me = memberCircle(circle, uid);
      if (me.role === 'owner') throw new SocialError(409, 'owner-transfer', 'transfer ownership before leaving');
      circle.members = circle.members.filter(m => m.userId !== uid);
      circle.updatedAt = iso(now());
      circle.rev += 1;
      write(next);
      return { ok: true };
    },

    setRole(uid, id, targetId, role) {
      if (!['admin', 'member'].includes(role)) throw new SocialError(400, 'invalid-role', 'role must be admin or member');
      const next = clone(load());
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      ownerCircle(circle, uid);
      const target = memberOf(circle, targetId);
      if (!target) throw new SocialError(404, 'member-not-found', 'member not found');
      if (target.role === 'owner') throw new SocialError(409, 'cannot-change-owner', 'the owner role changes by transfer only');
      target.role = role;
      circle.updatedAt = iso(now());
      circle.rev += 1;
      write(next);
      return { ok: true };
    },

    removeMember(uid, id, targetId) {
      const next = clone(load());
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      const actor = managerCircle(circle, uid);
      const target = memberOf(circle, targetId);
      if (!target) throw new SocialError(404, 'member-not-found', 'member not found');
      if (target.role === 'owner') throw new SocialError(409, 'cannot-remove-owner', 'the owner cannot be removed');
      if (actor.role === 'admin' && target.role !== 'member') {
        throw new SocialError(403, 'forbidden', 'not allowed');
      }
      circle.members = circle.members.filter(m => m.userId !== targetId);
      circle.updatedAt = iso(now());
      circle.rev += 1;
      write(next);
      return { ok: true };
    },

    transfer(uid, id, targetId) {
      if (targetId === uid) throw new SocialError(400, 'cannot-transfer-self', 'you already own this circle');
      const next = clone(load());
      const circle = next.circles.find(c => c.id === id);
      if (!circle) missing();
      ownerCircle(circle, uid);
      const target = memberOf(circle, targetId);
      if (!target) throw new SocialError(404, 'member-not-found', 'member not found');
      target.role = 'owner';
      const old = memberOf(circle, uid);
      old.role = 'admin';
      circle.ownerId = targetId;
      circle.updatedAt = iso(now());
      circle.rev += 1;
      write(next);
      return detail(circle, uid);
    },

    /**
     * Remove a deleted account from Social. Their pending invitations go, circles they own are
     * handed to the oldest admin or member (or deleted when nobody is left). Used by removeAccount.
     */
    removeUser(uid) {
      const data = load();
      const next = clone(data);
      let changed = false;
      const kept = [];
      for (const circle of next.circles) {
        const before = circle.members.length + circle.invitations.length;
        circle.invitations = circle.invitations.filter(i => i.userId !== uid && i.invitedBy !== uid);
        circle.members = circle.members.filter(m => m.userId !== uid);
        if (circle.ownerId === uid) {
          const nextOwner = circle.members.slice().sort((a, b) => {
            const order = { owner: 0, admin: 1, member: 2 };
            return order[a.role] - order[b.role] || String(a.joinedAt).localeCompare(String(b.joinedAt));
          })[0];
          if (!nextOwner) { changed = true; continue; }
          nextOwner.role = 'owner';
          circle.ownerId = nextOwner.userId;
        }
        if (circle.members.length + circle.invitations.length !== before) {
          circle.updatedAt = iso(now());
          circle.rev += 1;
          changed = true;
        }
        kept.push(circle);
      }
      next.circles = kept;
      if (changed) write(next);
      return changed;
    },
  };
}
