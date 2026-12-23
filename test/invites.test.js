import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import {
  attributeJoin,
  findUsedInvite,
  inviteStats,
  recordInviteCreate,
  recordInviteDelete,
  refreshInviteCache,
  snapshotInvites,
} from '../src/invites.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-invites-')));
}

function makeInvite(code, uses, inviterId = 'u9') {
  return { code, uses, inviter: { id: inviterId }, channelId: 'c1' };
}

function makeGuild(invites, { throws = null } = {}) {
  return {
    id: 'g1',
    invites: {
      async fetch() {
        if (throws) throw new Error(throws);
        return new Map(invites.map((i) => [i.code, i]));
      },
    },
  };
}

const silent = { warn() {}, error() {}, info() {} };

test('snapshotInvites records the code, uses and inviter', () => {
  const snap = snapshotInvites(new Map([['abc', makeInvite('abc', 4, 'u9')]]));
  assert.deepEqual(snap, { abc: { uses: 4, inviterId: 'u9', channelId: 'c1' } });
  assert.deepEqual(snapshotInvites([]), {});
  assert.deepEqual(snapshotInvites(undefined), {});
});

test('findUsedInvite picks the invite whose uses went up', () => {
  const before = { abc: { uses: 4 }, xyz: { uses: 1 } };
  const after = { abc: { uses: 4 }, xyz: { uses: 2, inviterId: 'u8' } };
  assert.deepEqual(findUsedInvite(before, after), { code: 'xyz', invite: after.xyz });
});

test('findUsedInvite returns null when nothing changed or the invite was never cached', () => {
  const before = { abc: { uses: 4 } };
  assert.equal(findUsedInvite(before, { abc: { uses: 4 } }), null);
  assert.equal(findUsedInvite(before, { abc: { uses: 4 }, new: { uses: 3 } }), null);
  assert.equal(findUsedInvite({}, {}), null);
});

test('attributeJoin names the invite used and refreshes the cache', async () => {
  const store = makeStore();
  store.setInviteCache('g1', { abc: { uses: 4, inviterId: 'u9' }, xyz: { uses: 1, inviterId: 'u8' } });
  const guild = makeGuild([makeInvite('abc', 5, 'u9'), makeInvite('xyz', 1, 'u8')]);

  const used = await attributeJoin({ guild, store, log: silent });
  assert.equal(used.code, 'abc');
  assert.equal(used.invite.inviterId, 'u9');
  assert.equal(store.state.inviteCache.g1.abc.uses, 5);
});

test('attributeJoin returns null without Manage Server and keeps the old cache', async () => {
  const store = makeStore();
  store.setInviteCache('g1', { abc: { uses: 4, inviterId: 'u9' } });
  const guild = makeGuild([], { throws: 'Missing Permissions' });

  assert.equal(await attributeJoin({ guild, store, log: silent }), null);
  assert.equal(store.state.inviteCache.g1.abc.uses, 4);
});

test('refreshInviteCache warns instead of throwing when invites cannot be read', async () => {
  const warns = [];
  const snap = await refreshInviteCache({ guild: makeGuild([], { throws: 'Missing Permissions' }), store: makeStore(), log: { warn: (m) => warns.push(m) } });
  assert.equal(snap, null);
  assert.match(warns[0], /Missing Permissions/);
});

test('invite create and delete events update the cache', () => {
  const store = makeStore();
  store.setInviteCache('g1', { abc: { uses: 4, inviterId: 'u9' } });

  recordInviteCreate({ store, guildId: 'g1', invite: makeInvite('xyz', 0, 'u8') });
  assert.equal(store.state.inviteCache.g1.xyz.inviterId, 'u8');

  assert.equal(recordInviteDelete({ store, guildId: 'g1', code: 'abc' }), true);
  assert.equal(store.state.inviteCache.g1.abc, undefined);
  assert.equal(recordInviteDelete({ store, guildId: 'g1', code: 'abc' }), false);
});

test('inviteStats lists the members a user brought in', () => {
  const state = {
    invitedBy: {
      g1: {
        m1: { inviterId: 'u9', code: 'abc' },
        m2: { inviterId: 'u9', code: 'abc' },
        m3: { inviterId: 'u8', code: 'xyz' },
      },
    },
  };
  assert.deepEqual(inviteStats(state, 'g1', 'u9'), { total: 2, memberIds: ['m1', 'm2'] });
  assert.deepEqual(inviteStats(state, 'g1', 'nobody'), { total: 0, memberIds: [] });
  assert.deepEqual(inviteStats({}, 'g1', 'u9'), { total: 0, memberIds: [] });
});
