import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditLogEvent } from 'discord.js';
import { createStore } from '../src/store.js';
import { registerGuildEvents } from '../src/events.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-events-')));
}

const silent = { warn() {}, error() {}, info() {} };

function makeHandler({ fetchThrows = null } = {}) {
  const handlers = new Map();
  return {
    handlers,
    on(event, handler) {
      handlers.set(event, handler);
    },
    async fire(event, ...args) {
      const handler = handlers.get(event);
      if (!handler) throw new Error(`no handler for ${event}`);
      return handler(...args);
    },
    members: {
      async fetch() {
        if (fetchThrows) throw new Error(fetchThrows);
        return {};
      },
    },
  };
}

function makeGuild({ ownerId = 'owner', invitesThrows = null } = {}) {
  const bans = [];
  const sent = [];
  const logChannel = { id: 'log1', send: async (payload) => sent.push(payload) };
  return {
    id: 'g1',
    ownerId,
    client: { user: { id: 'bot1' } },
    members: {
      me: { id: 'bot1' },
      async ban(id, options) {
        bans.push({ id, options });
      },
    },
    invites: {
      async fetch() {
        if (invitesThrows) throw new Error(invitesThrows);
        return new Map();
      },
    },
    channels: { async fetch(id) { return id === 'log1' ? logChannel : null; } },
    bans,
    sent,
  };
}

function auditEntry(action, { executorId = 'u9', name = 'general' } = {}) {
  return { action, executorId, target: null, changes: [{ key: 'name', old: name }] };
}

test('a join is attributed, recorded and logged', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  store.setInviteCache('g1', { abc: { uses: 4, inviterId: 'u8' } });
  const client = makeHandler();
  const guild = makeGuild();
  guild.invites.fetch = async () => new Map([['abc', { code: 'abc', uses: 5, inviter: { id: 'u8' }, channelId: 'c1' }]]);
  registerGuildEvents({ client, store, log: silent });

  await client.fire('guildMemberAdd', { id: 'u1', user: { id: 'u1', tag: 'newbie#0001', bot: false, createdTimestamp: Date.now() }, guild });

  assert.deepEqual(store.state.invitedBy.g1.u1, { inviterId: 'u8', code: 'abc' });
  assert.equal(guild.sent.length, 1);
  assert.match(guild.sent[0].embeds[0].fields.find((f) => f.name === 'Invite used').value, /`abc`/);
});

test('a leave forgets the invite attribution and logs it', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  store.setInvitedBy('g1', 'u1', { inviterId: 'u8', code: 'abc' });
  const client = makeHandler();
  const guild = makeGuild();
  registerGuildEvents({ client, store, log: silent });

  await client.fire('guildMemberRemove', { id: 'u1', user: { id: 'u1', tag: 'gone#0001' }, guild });

  assert.equal(store.state.invitedBy.g1.u1, undefined);
  assert.equal(guild.sent.length, 1);
  assert.match(guild.sent[0].embeds[0].title, /left/i);
});

test('a ban forgets the invite attribution', async () => {
  const store = makeStore();
  store.setInvitedBy('g1', 'u1', { inviterId: 'u8', code: 'abc' });
  const client = makeHandler();
  registerGuildEvents({ client, store, log: silent });

  await client.fire('guildBanAdd', { guild: { id: 'g1' }, user: { id: 'u1' } });
  assert.equal(store.state.invitedBy.g1.u1, undefined);
});

test('invite create and delete keep the cache current', async () => {
  const store = makeStore();
  store.setInviteCache('g1', { abc: { uses: 1, inviterId: 'u8' } });
  const client = makeHandler();
  registerGuildEvents({ client, store, log: silent });

  await client.fire('inviteCreate', { guild: { id: 'g1' }, code: 'xyz', uses: 0, inviter: { id: 'u9' }, channelId: 'c1' });
  assert.equal(store.state.inviteCache.g1.xyz.inviterId, 'u9');

  await client.fire('inviteDelete', { guild: { id: 'g1' }, code: 'abc' });
  assert.equal(store.state.inviteCache.g1.abc, undefined);
});

test('a burst of audit-log deletions bans the executor', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const client = makeHandler();
  const guild = makeGuild();
  registerGuildEvents({ client, store, log: silent });

  for (let i = 0; i < 3; i += 1) {
    await client.fire('guildAuditLogEntryCreate', auditEntry(i % 2 ? AuditLogEvent.RoleDelete : AuditLogEvent.ChannelDelete, { name: `x${i}` }), guild);
  }
  assert.deepEqual(guild.bans.map((b) => b.id), ['u9']);
  assert.equal(guild.sent.length, 1);
});

test('other audit-log entries are ignored', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const client = makeHandler();
  const guild = makeGuild();
  registerGuildEvents({ client, store, log: silent });

  for (let i = 0; i < 5; i += 1) {
    await client.fire('guildAuditLogEntryCreate', auditEntry(AuditLogEvent.ChannelCreate), guild);
  }
  assert.equal(guild.bans.length, 0);
  assert.equal(guild.sent.length, 0);
});

test('a handler failure is logged and never throws', async () => {
  const store = makeStore();
  const errors = [];
  const client = makeHandler();
  registerGuildEvents({ client, store, log: { ...silent, error: (m) => errors.push(m) } });

  await client.fire('guildMemberAdd', { id: 'u1', user: { id: 'u1', tag: 'x#0001' }, get guild() { throw new Error('boom'); } });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /guildMemberAdd/);
  assert.match(errors[0], /boom/);
});

test('caching invites for every guild never throws', async () => {
  const store = makeStore();
  const client = makeHandler();
  registerGuildEvents({ client, store, log: silent });
  const guild = makeGuild({ invitesThrows: 'Missing Permissions' });

  await client.fire('clientReady', { guilds: { cache: new Map([['g1', guild]]) } });
  assert.deepEqual(store.state.inviteCache, {});
});
