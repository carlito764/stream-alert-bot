import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { commandData, handleCommand } from '../src/commands.js';
import { createStore } from '../src/store.js';

function makeInteraction(commandName, { strings = {}, channel = null, role = null, guildId = 'g1', guild = null, user = null, integers = {}, booleans = {} } = {}) {
  const it = {
    commandName,
    guildId,
    guild,
    user: user ?? { id: 'me', tag: 'me#0001' },
    channel: channel && typeof channel.send === 'function' ? channel : null,
    deferred: false,
    replied: false,
    edits: [],
    replies: [],
    options: {
      getString: (n) => (n in strings ? strings[n] : null),
      getChannel: () => channel,
      getRole: (n) => (n === 'remove' ? (role?.remove ?? null) : role),
      getUser: () => user,
      getInteger: (n) => (n in integers ? integers[n] : null),
      getBoolean: (n) => (n in booleans ? booleans[n] : null),
    },
    async deferReply() {
      it.deferred = true;
    },
    async editReply(payload) {
      it.edits.push(payload);
      it.replied = true;
    },
    async reply(payload) {
      it.replies.push(payload);
      it.replied = true;
    },
  };
  return it;
}

function textOf(payload) {
  if (typeof payload === 'string') return payload;
  return payload?.content ?? '';
}

function lastText(interaction) {
  return textOf([...interaction.edits, ...interaction.replies].at(-1));
}

function makeCtx({ checkers = {} } = {}) {
  const store = createStore(mkdtempSync(join(tmpdir(), 'stream-alert-cmd-')));
  const calls = { poll: 0 };
  return {
    store,
    checkers,
    config: {},
    calls,
    pollNow: async () => {
      calls.poll += 1;
      return { alerts: 0 };
    },
    log: { info() {}, warn() {}, error() {} },
  };
}

const fakeTwitch = {
  check: async () => ({ live: false }),
  resolveId: async (id) => id.toLowerCase(),
};

test('command definitions expose the expected slash commands', () => {
  const byName = Object.fromEntries(commandData.map((c) => [c.name, c.toJSON()]));
  assert.deepEqual(Object.keys(byName).sort(), [
    'antinuke',
    'check',
    'golive',
    'invites',
    'list',
    'panel',
    'rolepanel',
    'setchannel',
    'setlogchannel',
    'setping',
    'unwatch',
    'verify-panel',
    'watch',
  ]);

  const watch = byName.watch;
  const platformOption = watch.options.find((o) => o.name === 'platform');
  assert.deepEqual(platformOption.choices.map((c) => c.value), ['twitch', 'kick', 'youtube', 'tiktok']);
  assert.equal(platformOption.required, true);
  assert.equal(watch.options.find((o) => o.name === 'name').required, true);

  assert.equal(byName.setchannel.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  assert.equal(byName.setping.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
});

test('every command puts required options before optional ones', () => {
  for (const command of commandData) {
    const options = command.toJSON().options ?? [];
    const firstOptional = options.findIndex((o) => !o.required);
    if (firstOptional === -1) continue;
    assert.equal(
      options.slice(firstOptional).some((o) => o.required),
      false,
      `/${command.name} has a required option after an optional one`,
    );
  }
});

test('/watch adds a normalized TikTok watcher and triggers a poll', async () => {
  const ctx = makeCtx({ checkers: { tiktok: { check: async () => ({ live: false }), resolveId: async (id) => id } } });
  const it = makeInteraction('watch', { strings: { platform: 'tiktok', name: '@SomeUser' } });
  await handleCommand(it, ctx);
  assert.deepEqual(ctx.store.state.watchers, [{ platform: 'tiktok', id: 'someuser' }]);
  assert.match(lastText(it), /Now watching \*\*someuser\*\* on TikTok/);
  assert.equal(ctx.calls.poll, 1);
});

test('/watch uses the checker resolveId result as the stored id', async () => {
  const ctx = makeCtx({ checkers: { twitch: { check: async () => ({ live: false }), resolveId: async () => 'shroud' } } });
  const it = makeInteraction('watch', { strings: { platform: 'twitch', name: 'Shroud' } });
  await handleCommand(it, ctx);
  assert.deepEqual(ctx.store.state.watchers, [{ platform: 'twitch', id: 'shroud' }]);
  assert.match(lastText(it), /shroud/);
});

test('/watch reports unconfigured platforms with setup hints', async () => {
  const ctx = makeCtx({ checkers: {} });
  const twitch = makeInteraction('watch', { strings: { platform: 'twitch', name: 'shroud' } });
  await handleCommand(twitch, ctx);
  assert.match(lastText(twitch), /TWITCH_CLIENT_ID/);

  const youtube = makeInteraction('watch', { strings: { platform: 'youtube', name: '@handle' } });
  await handleCommand(youtube, ctx);
  assert.match(lastText(youtube), /YOUTUBE_API_KEY/);

  assert.deepEqual(ctx.store.state.watchers, []);
});

test('/watch rejects duplicates', async () => {
  const ctx = makeCtx({ checkers: { twitch: fakeTwitch } });
  await handleCommand(makeInteraction('watch', { strings: { platform: 'twitch', name: 'shroud' } }), ctx);
  const dup = makeInteraction('watch', { strings: { platform: 'twitch', name: 'Shroud' } });
  await handleCommand(dup, ctx);
  assert.match(lastText(dup), /Already watching/);
  assert.equal(ctx.store.state.watchers.length, 1);
});

test('/watch reports resolve errors and does not add the watcher', async () => {
  const ctx = makeCtx({
    checkers: { kick: { check: async () => ({ live: false }), resolveId: async () => { throw new Error('Kick channel not found: ghost'); } } },
  });
  const it = makeInteraction('watch', { strings: { platform: 'kick', name: 'ghost' } });
  await handleCommand(it, ctx);
  assert.match(lastText(it), /Kick channel not found: ghost/);
  assert.deepEqual(ctx.store.state.watchers, []);
});

test('/unwatch removes a watcher and its live state', async () => {
  const ctx = makeCtx({ checkers: { twitch: fakeTwitch } });
  ctx.store.addWatcher('twitch', 'shroud');
  ctx.store.state.live['twitch:shroud'] = { live: true, streamId: 's1' };
  const it = makeInteraction('unwatch', { strings: { platform: 'twitch', name: 'shroud' } });
  await handleCommand(it, ctx);
  assert.deepEqual(ctx.store.state.watchers, []);
  assert.equal(ctx.store.state.live['twitch:shroud'], undefined);
  assert.match(lastText(it), /no longer watching/i);
});

test('/unwatch says when the streamer was not watched', async () => {
  const ctx = makeCtx();
  const it = makeInteraction('unwatch', { strings: { platform: 'twitch', name: 'nobody' } });
  await handleCommand(it, ctx);
  assert.match(lastText(it), /not watching/i);
});

test('/list shows live and offline watchers', async () => {
  const ctx = makeCtx();
  ctx.store.addWatcher('twitch', 'shroud');
  ctx.store.addWatcher('tiktok', 'someone');
  ctx.store.state.live['twitch:shroud'] = { live: true, streamId: 's1' };
  const it = makeInteraction('list');
  await handleCommand(it, ctx);
  const embed = it.replies.at(-1).embeds[0];
  assert.match(embed.description, /🔴 \*\*shroud\*\* — Twitch/);
  assert.match(embed.description, /⚪ \*\*someone\*\* — TikTok/);
});

test('/list explains what to do when nothing is watched', async () => {
  const ctx = makeCtx();
  const it = makeInteraction('list');
  await handleCommand(it, ctx);
  assert.match(lastText(it), /\/watch/);
});

test('/setchannel stores the guild alert channel', async () => {
  const ctx = makeCtx();
  const it = makeInteraction('setchannel', { channel: { id: 'chan-1', toString: () => '<#chan-1>' } });
  await handleCommand(it, ctx);
  assert.equal(ctx.store.state.guilds.g1.channelId, 'chan-1');
  assert.match(lastText(it), /chan-1/);
});

test('/setping stores and clears the ping role', async () => {
  const ctx = makeCtx();
  const set = makeInteraction('setping', { role: { id: 'role-1', toString: () => '<@&role-1>' } });
  await handleCommand(set, ctx);
  assert.equal(ctx.store.state.guilds.g1.pingRoleId, 'role-1');

  const clear = makeInteraction('setping', { role: null });
  await handleCommand(clear, ctx);
  assert.equal(ctx.store.state.guilds.g1.pingRoleId, null);
  assert.match(lastText(clear), /off/i);
});

test('/check runs a poll and reports statuses', async () => {
  const ctx = makeCtx();
  ctx.store.addWatcher('twitch', 'shroud');
  ctx.store.state.live['twitch:shroud'] = { live: true, streamId: 's1' };
  const it = makeInteraction('check');
  await handleCommand(it, ctx);
  assert.equal(ctx.calls.poll, 1);
  const payload = it.edits.at(-1);
  assert.match(textOf(payload), /shroud/);
});

test('unknown command names are ignored', async () => {
  const ctx = makeCtx();
  const it = makeInteraction('nonsense');
  await handleCommand(it, ctx);
  assert.equal(it.deferred, false);
  assert.equal(it.replied, false);
});

function makeSendChannel() {
  const sent = [];
  return {
    id: 'c1',
    sent,
    messages: { async fetch() { throw new Error('Unknown Message'); } },
    async send(payload) {
      sent.push(payload);
      return { id: `m${sent.length}` };
    },
  };
}

function makeRoleGuild(roles) {
  return {
    id: 'g1',
    roles: { cache: new Map(roles.map((r) => [r.id, r])) },
  };
}

test('/setlogchannel stores the log channel', async () => {
  const cmdCtx = makeCtx();
  const it = makeInteraction('setlogchannel', { channel: { id: 'log-1', toString: () => '<#log-1>' } });
  await handleCommand(it, cmdCtx);
  assert.equal(cmdCtx.store.state.guilds.g1.logChannelId, 'log-1');
  assert.match(lastText(it), /log-1/);
});

test('/verify-panel posts a panel for the chosen role and records the role to remove', async () => {
  const cmdCtx = makeCtx();
  const channel = makeSendChannel();
  const it = makeInteraction('verify-panel', {
    channel,
    role: { id: 'r1', name: 'Verified', remove: { id: 'unv', name: 'Not verified' } },
  });
  await handleCommand(it, cmdCtx);
  assert.equal(channel.sent.length, 1);
  assert.deepEqual(cmdCtx.store.state.verifyPanels.c1, { messageId: 'm1', verifiedRoleId: 'r1', unverifiedRoleId: 'unv' });
  assert.match(lastText(it), /<@&r1>/);
  assert.match(lastText(it), /<@&unv>/);
});

test('/rolepanel accepts ids, mentions and names and applies custom labels', async () => {
  const cmdCtx = makeCtx();
  const channel = makeSendChannel();
  const guild = makeRoleGuild([
    { id: '111111111111111111', name: 'Twitch', managed: false },
    { id: '222222222222222222', name: 'Kick', managed: false },
  ]);
  const it = makeInteraction('rolepanel', {
    channel,
    guild,
    strings: { title: 'Pick your platforms', roles: '<@&111111111111111111> Kick 111111111111111111', label: 'Twitch=Live alerts' },
  });
  await handleCommand(it, cmdCtx);

  const panel = cmdCtx.store.state.rolePanels.c1;
  assert.equal(panel.title, 'Pick your platforms');
  assert.deepEqual(panel.roles.map((r) => r.roleId), ['111111111111111111', '222222222222222222']);
  assert.deepEqual(panel.roles.map((r) => r.label), ['Live alerts', 'Kick']);
  assert.equal(channel.sent.length, 1);
  assert.match(lastText(it), /2 roles/);
});

test('/rolepanel refuses unknown and managed roles', async () => {
  const cmdCtx = makeCtx();
  const channel = makeSendChannel();
  const guild = makeRoleGuild([{ id: '111111111111111111', name: 'Bot role', managed: true }]);

  const unknown = makeInteraction('rolepanel', { channel, guild, strings: { roles: 'Ghosts' } });
  await handleCommand(unknown, cmdCtx);
  assert.match(lastText(unknown), /could not find/i);
  assert.equal(channel.sent.length, 0);

  const managed = makeInteraction('rolepanel', { channel, guild, strings: { roles: '111111111111111111' } });
  await handleCommand(managed, cmdCtx);
  assert.match(lastText(managed), /managed/i);
  assert.equal(channel.sent.length, 0);
});

test('/invites counts who someone brought in', async () => {
  const cmdCtx = makeCtx();
  cmdCtx.store.setInvitedBy('g1', 'm1', { inviterId: 'u9', code: 'abc' });
  cmdCtx.store.setInvitedBy('g1', 'm2', { inviterId: 'u9', code: 'abc' });
  cmdCtx.store.setInvitedBy('g1', 'm3', { inviterId: 'u8', code: 'xyz' });

  const it = makeInteraction('invites', { user: { id: 'u9', tag: 'inviter#0001' } });
  await handleCommand(it, cmdCtx);
  assert.match(lastText(it), /\*\*2\*\*/);
  assert.match(lastText(it), /<@m1>/);
  assert.doesNotMatch(lastText(it), /<@m3>/);

  const none = makeInteraction('invites');
  await handleCommand(none, cmdCtx);
  assert.match(lastText(none), /not invited anyone/i);
});

test('/antinuke stores settings and reports the result', async () => {
  const cmdCtx = makeCtx();

  const off = makeInteraction('antinuke', { booleans: { enabled: false } });
  await handleCommand(off, cmdCtx);
  assert.equal(cmdCtx.store.state.guilds.g1.antiNuke.enabled, false);
  assert.match(lastText(off), /off/i);

  const on = makeInteraction('antinuke', { strings: { action: 'kick' }, integers: { threshold: 4, seconds: 60 }, booleans: { enabled: true } });
  await handleCommand(on, cmdCtx);
  assert.deepEqual(cmdCtx.store.state.guilds.g1.antiNuke, { enabled: true, action: 'kick', threshold: 4, windowSeconds: 60 });
  assert.match(lastText(on), /kicked/);
  assert.match(lastText(on), /4 or more/);
  assert.match(lastText(on), /60 seconds/);

  const defaults = makeInteraction('antinuke');
  await handleCommand(defaults, makeCtx());
  assert.match(lastText(defaults), /banned/);
  assert.match(lastText(defaults), /3 or more/);
  assert.match(lastText(defaults), /30 seconds/);
});
