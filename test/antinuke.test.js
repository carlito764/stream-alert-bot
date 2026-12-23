import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuditLogEvent } from 'discord.js';
import { createStore } from '../src/store.js';
import {
  buildNukeEmbed,
  createNukeWatch,
  isNukeAction,
  nukeSettings,
  punish,
  targetName,
} from '../src/antinuke.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-nuke-')));
}

function makeGuild({ ownerId = 'owner', banThrows = null, kickThrows = null } = {}) {
  const bans = [];
  const kicks = [];
  const sent = [];
  const logChannel = { id: 'log1', send: async (payload) => sent.push(payload) };
  return {
    id: 'g1',
    ownerId,
    client: { user: { id: 'bot1' } },
    members: {
      me: { id: 'bot1' },
      async ban(id, options) {
        if (banThrows) throw new Error(banThrows);
        bans.push({ id, options });
      },
      async kick(id, reason) {
        if (kickThrows) throw new Error(kickThrows);
        kicks.push({ id, reason });
      },
    },
    channels: { async fetch(id) { return id === 'log1' ? logChannel : null; } },
    bans,
    kicks,
    sent,
  };
}

function entry(action, { executorId = 'u9', name = 'general', target = null } = {}) {
  return {
    action,
    executorId,
    target,
    changes: name === null ? [] : [{ key: 'name', old: name }],
  };
}

const silent = { warn() {}, error() {}, info() {} };

function watch(store, guild, overrides = {}) {
  return createNukeWatch({ store, log: silent, ...overrides });
}

test('only channel and role deletions count as nuke actions', () => {
  assert.equal(isNukeAction(AuditLogEvent.ChannelDelete), true);
  assert.equal(isNukeAction(AuditLogEvent.RoleDelete), true);
  assert.equal(isNukeAction(AuditLogEvent.ChannelCreate), false);
  assert.equal(isNukeAction(AuditLogEvent.MemberBanAdd), false);
  assert.equal(isNukeAction(undefined), false);
});

test('targetName prefers the live target and falls back to the audit change', () => {
  assert.equal(targetName(entry(AuditLogEvent.ChannelDelete, { target: { name: 'live-name' }, name: 'old' })), 'live-name');
  assert.equal(targetName(entry(AuditLogEvent.ChannelDelete, { name: '#general' })), '#general');
  assert.equal(targetName(entry(AuditLogEvent.ChannelDelete, { name: null })), null);
});

test('nukeSettings falls back to defaults and honours guild overrides', () => {
  const store = makeStore();
  assert.deepEqual(nukeSettings(store.state, 'g1'), { enabled: true, threshold: 3, windowMs: 30000, action: 'ban' });

  store.setGuild('g1', { antiNuke: { threshold: 2, windowSeconds: 10, action: 'kick', enabled: false } });
  assert.deepEqual(nukeSettings(store.state, 'g1'), { enabled: false, threshold: 2, windowMs: 10000, action: 'kick' });
});

test('deleting below the threshold does nothing', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  assert.equal((await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) })).triggered, false);
  assert.equal((await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) })).triggered, false);
  assert.equal(guild.bans.length, 0);
  assert.equal(guild.sent.length, 0);
});

test('reaching the threshold bans the executor and alerts the log channel', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { name: 'one' }) });
  await nuke.record({ guild, entry: entry(AuditLogEvent.RoleDelete, { name: 'two' }) });
  const result = await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { name: 'three' }) });

  assert.equal(result.triggered, true);
  assert.equal(result.count, 3);
  assert.equal(result.punished, 'ban');
  assert.deepEqual(guild.bans.map((b) => b.id), ['u9']);
  assert.match(guild.bans[0].options.reason, /anti-nuke/i);
  assert.equal(guild.sent.length, 1);
  assert.match(guild.sent[0].content, /<@owner>/);
  const embed = guild.sent[0].embeds[0];
  assert.match(embed.title, /mass deletion/i);
  assert.match(embed.fields.find((f) => f.name === 'Executor').value, /<@u9>/);
  assert.match(embed.fields.find((f) => f.name === 'Deleted').value, /one.*two.*three/s);
  assert.match(embed.fields.find((f) => f.name === 'Action taken').value, /banned/i);
});

test('channels and roles count together and only one alert fires per burst', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  for (let i = 0; i < 5; i += 1) {
    await nuke.record({ guild, entry: entry(i % 2 ? AuditLogEvent.RoleDelete : AuditLogEvent.ChannelDelete, { name: `x${i}` }) });
  }
  assert.equal(guild.bans.length, 1);
  assert.equal(guild.sent.length, 1);
});

test('deletions spread outside the window do not trigger', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  let clock = 1000;
  const nuke = watch(store, guild, { windowMs: 10000, now: () => clock });

  await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  clock += 20000;
  const result = await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(result.triggered, false);
  assert.equal(guild.bans.length, 0);
});

test('a later burst triggers again', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  let clock = 1000;
  const nuke = watch(store, guild, { windowMs: 10000, now: () => clock });

  for (let i = 0; i < 3; i += 1) await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  clock += 20000;
  for (let i = 0; i < 3; i += 1) await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(guild.bans.length, 2);
  assert.equal(guild.sent.length, 2);
});

test('each executor is counted separately', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { executorId: 'u1' }) });
  await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { executorId: 'u2' }) });
  const result = await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { executorId: 'u1' }) });
  assert.equal(result.triggered, false);
  assert.equal(guild.bans.length, 0);
});

test('other audit actions, my own deletions and unknown executors are ignored', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  for (let i = 0; i < 5; i += 1) {
    assert.equal((await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelCreate) })).triggered, false);
    assert.equal((await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { executorId: 'bot1' }) })).triggered, false);
    assert.equal((await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete, { executorId: null }) })).triggered, false);
  }
  assert.equal(guild.bans.length, 0);
  assert.equal(guild.sent.length, 0);
});

test('the server owner is alerted but never banned', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild({ ownerId: 'u9' });
  const nuke = watch(store, guild);

  for (let i = 0; i < 3; i += 1) await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(guild.bans.length, 0);
  assert.equal(guild.sent.length, 1);
  assert.match(guild.sent[0].embeds[0].fields.find((f) => f.name === 'Action taken').value, /owner/i);
});

test('the alert-only and kick modes do not ban', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });

  const alertGuild = makeGuild();
  const alertWatch = watch(store, alertGuild, { action: 'alert' });
  for (let i = 0; i < 3; i += 1) await alertWatch.record({ guild: alertGuild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(alertGuild.bans.length, 0);
  assert.equal(alertGuild.sent.length, 1);

  const kickGuild = makeGuild();
  const kickWatch = watch(store, kickGuild, { action: 'kick' });
  for (let i = 0; i < 3; i += 1) await kickWatch.record({ guild: kickGuild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.deepEqual(kickGuild.kicks.map((k) => k.id), ['u9']);
  assert.equal(kickGuild.bans.length, 0);
});

test('a failed ban still alerts and reports the error', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const guild = makeGuild({ banThrows: 'Missing Permissions' });
  const nuke = watch(store, guild);

  let result;
  for (let i = 0; i < 3; i += 1) result = await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(result.triggered, true);
  assert.equal(result.punished, null);
  assert.match(result.error, /Missing Permissions/);
  assert.equal(guild.sent.length, 1);
  assert.match(guild.sent[0].embeds[0].fields.find((f) => f.name === 'Action taken').value, /Missing Permissions/);
});

test('anti-nuke can be switched off per guild', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1', antiNuke: { enabled: false } });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  for (let i = 0; i < 5; i += 1) await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(guild.bans.length, 0);
  assert.equal(guild.sent.length, 0);
});

test('without a log channel the alert falls back to the live alert channel', async () => {
  const store = makeStore();
  store.setGuild('g1', { channelId: 'log1' });
  const guild = makeGuild();
  const nuke = watch(store, guild);

  for (let i = 0; i < 3; i += 1) await nuke.record({ guild, entry: entry(AuditLogEvent.ChannelDelete) });
  assert.equal(guild.sent.length, 1);
});

test('punish skips the owner and the bot itself', async () => {
  const guild = makeGuild();
  assert.deepEqual(await punish({ guild, executorId: 'owner', action: 'ban', reason: 'x' }), { action: null, skipped: 'owner' });
  assert.deepEqual(await punish({ guild, executorId: 'bot1', action: 'ban', reason: 'x' }), { action: null, skipped: 'self' });
  assert.deepEqual(await punish({ guild, executorId: 'u9', action: 'alert', reason: 'x' }), { action: null });
  assert.equal(guild.bans.length, 0);
});

test('buildNukeEmbed lists what was removed', () => {
  const embed = buildNukeEmbed({
    executorId: 'u9',
    names: ['#general', 'Mods'],
    count: 3,
    windowSeconds: 30,
    punishment: { action: 'ban' },
  });
  assert.equal(embed.color, 0xff0000);
  assert.match(embed.title, /mass deletion/i);
  assert.match(embed.fields.find((f) => f.name === 'Deleted').value, /#general/);
  assert.match(embed.fields.find((f) => f.name === 'Deleted').value, /Mods/);
  assert.match(embed.footer.text, /u9/);
});
