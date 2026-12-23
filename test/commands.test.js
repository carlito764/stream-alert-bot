import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { commandData, handleCommand } from '../src/commands.js';
import { createStore } from '../src/store.js';

function makeInteraction(commandName, { strings = {}, channel = null, role = null, guildId = 'g1' } = {}) {
  const it = {
    commandName,
    guildId,
    deferred: false,
    replied: false,
    edits: [],
    replies: [],
    options: {
      getString: (n) => (n in strings ? strings[n] : null),
      getChannel: () => channel,
      getRole: () => role,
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
  assert.deepEqual(Object.keys(byName).sort(), ['check', 'golive', 'list', 'panel', 'setchannel', 'setping', 'unwatch', 'watch']);

  const watch = byName.watch;
  const platformOption = watch.options.find((o) => o.name === 'platform');
  assert.deepEqual(platformOption.choices.map((c) => c.value), ['twitch', 'kick', 'youtube', 'tiktok']);
  assert.equal(platformOption.required, true);
  assert.equal(watch.options.find((o) => o.name === 'name').required, true);

  assert.equal(byName.setchannel.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  assert.equal(byName.setping.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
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
