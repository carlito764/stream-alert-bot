import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { commandData, handleCommand } from '../src/commands.js';
import { createStore } from '../src/store.js';
import {
  CHECKIN_BUTTON_ID,
  CHECKIN_MODAL_ID,
  NOTIFY_BUTTON_ID,
  buildAnnouncementEmbed,
  buildCheckinModal,
  buildPanelPayload,
  clearAnnouncement,
  detectPlatform,
  handleComponent,
  nameFromUrl,
  postAnnouncement,
  postPanel,
  validateStreamUrl,
} from '../src/checkin.js';

function makeStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-checkin-')));
}

function makeChannel(id = 'chan-1') {
  const channel = {
    id,
    sent: [],
    deleted: [],
    edited: [],
    messages: {
      byId: new Map(),
      async fetch(messageId) {
        const m = channel.messages.byId.get(messageId);
        if (!m) throw new Error('Unknown Message');
        return m;
      },
    },
    async send(payload) {
      const msg = {
        id: `m${channel.sent.length + 1}`,
        payload,
        async delete() {
          channel.deleted.push(msg.id);
        },
        async edit(p) {
          channel.edited.push({ id: msg.id, payload: p });
        },
      };
      channel.sent.push(msg);
      channel.messages.byId.set(msg.id, msg);
      return msg;
    },
  };
  return channel;
}

function makeButtonInteraction(customId, { channel = null } = {}) {
  const it = {
    customId,
    channel,
    channelId: channel?.id ?? 'chan-1',
    guildId: 'g1',
    shown: null,
    replies: [],
    async showModal(modal) {
      it.shown = modal;
    },
    async reply(payload) {
      it.replies.push(payload);
    },
  };
  return it;
}

function makeModalInteraction(customId, values, { channel = makeChannel() } = {}) {
  const it = {
    customId,
    channel,
    channelId: channel.id,
    guildId: 'g1',
    member: { displayName: 'Zaza', displayAvatarURL: () => 'https://cdn.example/a.png' },
    user: { id: 'u1', username: 'zaza' },
    deferred: false,
    edits: [],
    replies: [],
    fields: { getTextInputValue: (name) => values[name] ?? '' },
    async deferReply() {
      it.deferred = true;
    },
    async editReply(payload) {
      it.edits.push(payload);
    },
    async reply(payload) {
      it.replies.push(payload);
    },
  };
  return it;
}

function makeCommandInteraction(commandName, { strings = {}, channel = makeChannel() } = {}) {
  const it = {
    commandName,
    guildId: 'g1',
    channel,
    channelId: channel.id,
    deferred: false,
    edits: [],
    replies: [],
    member: { displayName: 'Zaza', displayAvatarURL: () => 'https://cdn.example/a.png' },
    user: { id: 'u1', username: 'zaza' },
    options: {
      getString: (n) => (n in strings ? strings[n] : null),
    },
    async deferReply() {
      it.deferred = true;
    },
    async editReply(payload) {
      it.edits.push(payload);
    },
    async reply(payload) {
      it.replies.push(payload);
    },
  };
  return it;
}

function textOf(payload) {
  if (typeof payload === 'string') return payload;
  return payload?.content ?? '';
}

test('validateStreamUrl accepts the four supported platforms', () => {
  assert.deepEqual(validateStreamUrl('https://www.twitch.tv/xqc'), { url: 'https://www.twitch.tv/xqc', platform: 'twitch' });
  assert.equal(validateStreamUrl('https://kick.com/xqc').platform, 'kick');
  assert.equal(validateStreamUrl('https://www.youtube.com/@handle/live').platform, 'youtube');
  assert.equal(validateStreamUrl('https://www.tiktok.com/@user/live').platform, 'tiktok');
  assert.equal(validateStreamUrl('https://youtu.be/abc123').platform, 'youtube');
  assert.equal(validateStreamUrl('https://m.twitch.tv/xqc').platform, 'twitch');
});

test('validateStreamUrl adds https:// when the scheme is missing', () => {
  assert.deepEqual(validateStreamUrl('twitch.tv/xqc'), { url: 'https://twitch.tv/xqc', platform: 'twitch' });
});

test('validateStreamUrl rejects empty, non-platform, and non-http links', () => {
  assert.throws(() => validateStreamUrl(''), /URL/i);
  assert.throws(() => validateStreamUrl('   '), /URL/i);
  assert.throws(() => validateStreamUrl('https://example.com/live'), /Twitch, Kick, YouTube, or TikTok/);
  assert.throws(() => validateStreamUrl('javascript:alert(1)'), /https:\/\//i);
  assert.throws(() => validateStreamUrl('ftp://twitch.tv/xqc'), /https:\/\//i);
});

test('detectPlatform understands subdomains and unknown hosts', () => {
  assert.equal(detectPlatform('https://clips.twitch.tv/abc'), 'twitch');
  assert.equal(detectPlatform('https://vm.tiktok.com/abc'), 'tiktok');
  assert.equal(detectPlatform('https://example.com'), null);
  assert.equal(detectPlatform('not a url'), null);
});

test('nameFromUrl pulls a readable streamer name from a link', () => {
  assert.equal(nameFromUrl('https://www.twitch.tv/xqc'), 'xqc');
  assert.equal(nameFromUrl('https://kick.com/xqc'), 'xqc');
  assert.equal(nameFromUrl('https://www.tiktok.com/@user/live'), '@user');
  assert.equal(nameFromUrl('https://www.youtube.com/@handle/live'), '@handle');
  assert.equal(nameFromUrl('https://www.youtube.com/watch?v=abc'), null);
  assert.equal(nameFromUrl('https://www.twitch.tv/'), null);
});

test('buildAnnouncementEmbed links the stream and carries the title', () => {
  const embed = buildAnnouncementEmbed({
    url: 'https://twitch.tv/xqc',
    platform: 'twitch',
    name: 'xqc',
    title: 'Just chatting',
    avatarUrl: 'https://cdn.example/a.png',
  });
  assert.equal(embed.url, 'https://twitch.tv/xqc');
  assert.match(embed.title, /xqc/);
  assert.match(embed.title, /Twitch/);
  assert.equal(embed.description, 'Just chatting');
  assert.equal(embed.thumbnail.url, 'https://cdn.example/a.png');
  assert.equal(embed.color, 0x9146ff);
});

test('buildPanelPayload has an embed and the check-in + notify buttons', () => {
  const payload = buildPanelPayload();
  assert.match(payload.embeds[0].title, /Live streams/);
  const row = payload.components[0].toJSON();
  assert.deepEqual(row.components.map((c) => c.custom_id), [CHECKIN_BUTTON_ID, NOTIFY_BUTTON_ID]);
  assert.match(row.components[0].label, /I'm going live/);
});

test('buildCheckinModal asks for a required URL and an optional title', () => {
  const modal = buildCheckinModal().toJSON();
  assert.equal(modal.custom_id, CHECKIN_MODAL_ID);
  assert.equal(modal.title, "I'm going live");
  const inputs = modal.components.flatMap((row) => row.components);
  const url = inputs.find((c) => c.custom_id === 'url');
  const title = inputs.find((c) => c.custom_id === 'title');
  assert.equal(url.required, true);
  assert.equal(title.required, false);
});

test('postAnnouncement posts once, then replaces the previous announcement', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const first = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  assert.equal(channel.sent.length, 1);
  assert.equal(store.state.announcements['chan-1'].messageId, first.id);

  const second = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b', title: 'hi' });
  assert.deepEqual(channel.deleted, [first.id]);
  assert.equal(channel.sent.length, 2);
  assert.equal(store.state.announcements['chan-1'].messageId, second.id);
  assert.equal(store.state.announcements['chan-1'].platform, 'kick');
  assert.equal(store.state.announcements['chan-1'].title, 'hi');
});

test('postAnnouncement still posts when the old message is already gone', async () => {
  const store = makeStore();
  const channel = makeChannel();
  store.setAnnouncement('chan-1', { messageId: 'gone' });
  const msg = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b' });
  assert.equal(channel.sent.length, 1);
  assert.equal(store.state.announcements['chan-1'].messageId, msg.id);
});

test('clearAnnouncement removes the message and clears state', async () => {
  const store = makeStore();
  const channel = makeChannel();
  assert.equal(await clearAnnouncement({ store, channel }), false);

  const msg = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  assert.equal(await clearAnnouncement({ store, channel }), true);
  assert.deepEqual(channel.deleted, [msg.id]);
  assert.equal(store.state.announcements['chan-1'], undefined);
});

test('postPanel posts once and edits the existing panel on re-run', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const first = await postPanel({ store, channel });
  assert.equal(channel.sent.length, 1);
  assert.equal(store.state.panels['chan-1'], first.id);

  await postPanel({ store, channel });
  assert.equal(channel.sent.length, 1);
  assert.equal(channel.edited.length, 1);
  assert.equal(channel.edited[0].id, first.id);
});

test('handleComponent: check-in button opens the modal', async () => {
  const store = makeStore();
  const it = makeButtonInteraction(CHECKIN_BUTTON_ID);
  assert.equal(await handleComponent(it, { store }), true);
  assert.equal(it.shown.toJSON().custom_id, CHECKIN_MODAL_ID);
});

test('handleComponent: notify button explains how to turn on notifications', async () => {
  const store = makeStore();
  const it = makeButtonInteraction(NOTIFY_BUTTON_ID);
  assert.equal(await handleComponent(it, { store }), true);
  assert.match(textOf(it.replies[0]), /Notification/i);
  assert.ok(it.replies[0].flags);
});

test('handleComponent: modal submit validates the URL and posts the announcement', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const it = makeModalInteraction(CHECKIN_MODAL_ID, { url: 'https://www.twitch.tv/xqc', title: 'Just chatting' }, { channel });
  assert.equal(await handleComponent(it, { store }), true);
  assert.equal(channel.sent.length, 1);
  const embed = channel.sent[0].payload.embeds[0];
  assert.equal(embed.url, 'https://www.twitch.tv/xqc');
  assert.match(embed.title, /Zaza/);
  assert.equal(embed.description, 'Just chatting');
  assert.equal(store.state.announcements[channel.id].userId, 'u1');
  assert.match(textOf(it.edits.at(-1)), new RegExp(channel.id));
});

test('handleComponent: modal submit rejects a bad URL without posting', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const it = makeModalInteraction(CHECKIN_MODAL_ID, { url: 'https://example.com/nope' }, { channel });
  await handleComponent(it, { store });
  assert.equal(channel.sent.length, 0);
  assert.match(textOf(it.replies.at(-1)), /Twitch, Kick, YouTube, or TikTok/);
});

test('handleComponent ignores unknown custom ids', async () => {
  const store = makeStore();
  assert.equal(await handleComponent(makeButtonInteraction('someone:else'), { store }), false);
});

test('/golive and /panel are admin-only commands', () => {
  const byName = Object.fromEntries(commandData.map((c) => [c.name, c.toJSON()]));
  assert.equal(byName.golive.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  assert.equal(byName.panel.default_member_permissions, String(PermissionFlagsBits.ManageGuild));
  const urlOption = byName.golive.options.find((o) => o.name === 'url');
  assert.equal(urlOption.required ?? false, false);
});

test('/golive posts an announcement for the link', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const it = makeCommandInteraction('golive', { strings: { url: 'https://www.twitch.tv/xqc' }, channel });
  await handleCommand(it, { store });
  assert.equal(channel.sent.length, 1);
  assert.equal(channel.sent[0].payload.embeds[0].url, 'https://www.twitch.tv/xqc');
  assert.match(textOf(it.edits.at(-1)), /Announcement posted/);
});

test('/golive with a blank link clears the announcement', async () => {
  const store = makeStore();
  const channel = makeChannel();
  await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });

  const it = makeCommandInteraction('golive', { strings: {}, channel });
  await handleCommand(it, { store });
  assert.equal(channel.deleted.length, 1);
  assert.equal(store.state.announcements[channel.id], undefined);
  assert.match(textOf(it.replies.at(-1)), /cleared/i);
});

test('/golive rejects a bad link', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const it = makeCommandInteraction('golive', { strings: { url: 'https://example.com/x' }, channel });
  await handleCommand(it, { store });
  assert.equal(channel.sent.length, 0);
  assert.match(textOf(it.replies.at(-1)), /Twitch, Kick, YouTube, or TikTok/);
});

test('/panel posts the check-in panel in the current channel', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const it = makeCommandInteraction('panel', { channel });
  await handleCommand(it, { store });
  assert.equal(channel.sent.length, 1);
  const row = channel.sent[0].payload.components[0].toJSON();
  assert.deepEqual(row.components.map((c) => c.custom_id), [CHECKIN_BUTTON_ID, NOTIFY_BUTTON_ID]);
  assert.equal(store.state.panels[channel.id], 'm1');
  assert.match(textOf(it.edits.at(-1)), new RegExp(channel.id));
});
