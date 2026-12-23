import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import { buildJoinEmbed, buildLeaveEmbed, buildVerifyEmbed, formatAge, resolveLogChannelId, sendLog } from '../src/logs.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-logs-')));
}

const now = new Date('2026-01-10T00:00:00.000Z');

test('formatAge reads naturally', () => {
  assert.equal(formatAge(3 * 86400000), '3 days');
  assert.equal(formatAge(86400000), '1 day');
  assert.equal(formatAge(5 * 3600000), '5 hours');
  assert.equal(formatAge(2 * 60000), '2 minutes');
  assert.equal(formatAge(5000), 'less than a minute');
});

test('buildJoinEmbed names the invite and inviter and flags new accounts', () => {
  const embed = buildJoinEmbed({
    user: { id: 'u1', tag: 'newbie#0001', bot: false, createdTimestamp: now.getTime() - 2 * 86400000 },
    invite: { code: 'abc', invite: { uses: 5, inviterId: 'u9' } },
    now,
  });
  assert.match(embed.title, /joined/i);
  const invite = embed.fields.find((f) => f.name === 'Invite used').value;
  assert.match(invite, /`abc`/);
  assert.match(invite, /<@u9>/);
  assert.match(invite, /\*\*5\*\* uses/);
  assert.ok(embed.fields.some((f) => /New account/.test(f.name)));
  assert.match(embed.footer.text, /u1/);
});

test('buildJoinEmbed explains an unknown invite and skips the warning for old accounts', () => {
  const embed = buildJoinEmbed({ user: { id: 'u2', tag: 'old#0001', bot: false, createdTimestamp: now.getTime() - 400 * 86400000 }, now });
  assert.match(embed.fields.find((f) => f.name === 'Invite used').value, /Unknown/i);
  assert.equal(embed.fields.some((f) => /New account/.test(f.name)), false);

  const bot = buildJoinEmbed({ user: { id: 'b1', tag: 'helper#0001', bot: true, createdTimestamp: now.getTime() - 400 * 86400000 }, now });
  assert.match(bot.title, /bot/i);
});

test('buildLeaveEmbed and buildVerifyEmbed describe what happened', () => {
  const leave = buildLeaveEmbed({ user: { id: 'u1', tag: 'gone#0001', bot: false }, now });
  assert.match(leave.title, /left/i);
  assert.match(leave.description, /gone#0001/);

  const verify = buildVerifyEmbed({ user: { id: 'u1', tag: 'zaza#0001' }, roleName: 'Verified', now });
  assert.match(verify.title, /verified/i);
  assert.match(verify.description, /<@u1>/);
  assert.match(verify.description, /Verified/);
});

test('resolveLogChannelId reads the guild setting', () => {
  assert.equal(resolveLogChannelId({ guilds: { g1: { logChannelId: 'log1' } } }, 'g1'), 'log1');
  assert.equal(resolveLogChannelId({ guilds: {} }, 'g1'), null);
  assert.equal(resolveLogChannelId({}, 'g1'), null);
});

test('sendLog posts in the configured channel and does nothing without one', async () => {
  const store = makeStore();
  const sent = [];
  const guild = {
    id: 'g1',
    channels: { async fetch(id) { return id === 'log1' ? { id, send: async (p) => sent.push(p) } : null; } },
  };

  assert.equal(await sendLog({ guild, store, embed: { title: 'x' } }), false);
  assert.equal(sent.length, 0);

  store.setGuild('g1', { logChannelId: 'log1' });
  assert.equal(await sendLog({ guild, store, embed: { title: 'x' } }), true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].embeds[0].title, 'x');
});

test('sendLog warns instead of throwing when the channel rejects the message', async () => {
  const store = makeStore();
  store.setGuild('g1', { logChannelId: 'log1' });
  const warns = [];
  const guild = { id: 'g1', channels: { async fetch() { return { id: 'log1', send: async () => { throw new Error('Missing Access'); } }; } } };

  assert.equal(await sendLog({ guild, store, embed: {}, log: { warn: (m) => warns.push(m) } }), false);
  assert.match(warns[0], /Missing Access/);
});
