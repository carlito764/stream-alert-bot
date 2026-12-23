import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'discord.js';
import { commandData, handleCommand } from '../src/commands.js';
import { createStore } from '../src/store.js';
import {
  CHECKIN_BUTTON_ID,
  CHECKIN_MODAL_ID,
  LIVE_NOW_BUTTON_ID,
  NOTIFY_BUTTON_ID,
  buildAnnouncementEmbed,
  buildCheckinModal,
  buildLiveNowEmbed,
  buildPanelPayload,
  clearAnnouncements,
  collectLiveNow,
  detectPlatform,
  handleComponent,
  nameFromUrl,
  postAnnouncement,
  postPanel,
  removeAnnouncement,
  streamKey,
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

function makeButtonInteraction(customId, { channel = makeChannel() } = {}) {
  const it = {
    customId,
    channel,
    channelId: channel.id,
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

test('streamKey is per-platform and case-insensitive for the same streamer', () => {
  assert.equal(streamKey({ platform: 'twitch', url: 'https://twitch.tv/XQC', name: 'XQC' }), 'twitch:xqc');
  assert.equal(streamKey({ platform: 'kick', url: 'https://kick.com/xqc', name: 'xqc' }), 'kick:xqc');
  assert.notEqual(
    streamKey({ platform: 'twitch', url: 'https://twitch.tv/xqc', name: 'xqc' }),
    streamKey({ platform: 'kick', url: 'https://kick.com/xqc', name: 'xqc' }),
  );
  assert.equal(
    streamKey({ platform: 'youtube', url: 'https://www.youtube.com/watch?v=abc' }),
    streamKey({ platform: 'youtube', url: 'https://www.youtube.com/watch?v=abc' }),
  );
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

test('buildPanelPayload has the branded embed, banner image, and check-in, live-now, notify and join buttons', () => {
  const payload = buildPanelPayload();
  const embed = payload.embeds[0];
  assert.match(embed.title, /ZERO TRACE/i);
  assert.match(embed.title, /LIVE STREAMS/i);
  assert.equal(embed.color, 0x00ff66);
  assert.deepEqual(embed.image, { url: 'attachment://banner.jpg' });
  assert.match(embed.footer.text, /STAY CONNECTED/i);
  assert.equal(embed.fields.length, 3);
  assert.ok(payload.files.some((f) => f.name === 'banner.jpg' && existsSync(f.attachment)), 'banner file exists on disk');

  const row = payload.components[0].toJSON();
  assert.deepEqual(row.components.map((c) => c.custom_id ?? c.url), [
    CHECKIN_BUTTON_ID,
    LIVE_NOW_BUTTON_ID,
    NOTIFY_BUTTON_ID,
    'https://discord.gg/2wkAv3MhX',
  ]);
  assert.match(row.components[0].label, /I'm going live/);
  assert.match(row.components[1].label, /Who's live/i);
  assert.equal(row.components[3].style, 5, 'join button is a link button');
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

test('postAnnouncement lets several different streamers be live at once', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const first = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  const second = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b', title: 'hi' });

  assert.equal(channel.sent.length, 2);
  assert.deepEqual(channel.deleted, []);
  const anns = store.state.announcements['chan-1'];
  assert.equal(anns['twitch:a'].messageId, first.id);
  assert.equal(anns['kick:b'].messageId, second.id);
  assert.equal(anns['kick:b'].title, 'hi');
  assert.equal(Object.keys(anns).length, 2);
});

test('a streamer checking in again replaces only their own announcement', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const a1 = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  const b = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b' });
  const a2 = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'A', title: 'new' });

  assert.deepEqual(channel.deleted, [a1.id]);
  assert.equal(channel.sent.length, 3);
  const anns = store.state.announcements['chan-1'];
  assert.equal(Object.keys(anns).length, 2);
  assert.equal(anns['twitch:a'].messageId, a2.id);
  assert.equal(anns['twitch:a'].title, 'new');
  assert.equal(anns['kick:b'].messageId, b.id);
});

test('postAnnouncement still posts when the old message is already gone', async () => {
  const store = makeStore();
  const channel = makeChannel();
  store.setAnnouncement('chan-1', 'kick:b', { messageId: 'gone' });
  const msg = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b' });
  assert.equal(channel.sent.length, 1);
  assert.equal(store.state.announcements['chan-1']['kick:b'].messageId, msg.id);
});

test('removeAnnouncement removes one streamer and leaves the others up', async () => {
  const store = makeStore();
  const channel = makeChannel();
  const a = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  const b = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b' });

  assert.equal(await removeAnnouncement({ store, channel, key: 'kick:missing' }), false);
  assert.equal(await removeAnnouncement({ store, channel, key: 'twitch:a' }), true);
  assert.deepEqual(channel.deleted, [a.id]);
  assert.equal(store.state.announcements['chan-1']['kick:b'].messageId, b.id);
  assert.equal(store.state.announcements['chan-1']['twitch:a'], undefined);
});

test('clearAnnouncements removes every message in the channel and returns a count', async () => {
  const store = makeStore();
  const channel = makeChannel();
  assert.equal(await clearAnnouncements({ store, channel }), 0);

  const a = await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  const b = await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b' });
  assert.equal(await clearAnnouncements({ store, channel }), 2);
  assert.deepEqual(channel.deleted.sort(), [a.id, b.id].sort());
  assert.deepEqual(store.state.announcements['chan-1'], {});
});

test('a single-announcement state from the old version loads as one entry per streamer', () => {
  const dir = mkdtempSync(join(tmpdir(), 'stream-alert-migrate-'));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({
    initialized: true,
    watchers: [],
    guilds: {},
    live: {},
    announcements: {
      'chan-1': { messageId: 'm1', url: 'https://twitch.tv/a', platform: 'twitch', name: 'a', title: 'old', userId: 'u1', postedAt: '2026-01-01T00:00:00.000Z' },
    },
    panels: {},
  }));
  const store = createStore(dir);
  const anns = store.state.announcements['chan-1'];
  assert.equal(anns['twitch:a'].messageId, 'm1');
  assert.equal(anns['twitch:a'].title, 'old');
});

test('collectLiveNow returns only the streamers who checked in on this server', () => {
  const state = {
    watchers: [{ platform: 'kick', id: 'xqc' }, { platform: 'twitch', id: 'shroud' }],
    live: {
      'kick:xqc': { live: true, streamId: 's1' },
      'twitch:shroud': { live: true, streamId: 's2' },
    },
    announcements: {
      'chan-1': {
        'twitch:a': { messageId: 'm2', url: 'https://twitch.tv/a', platform: 'twitch', name: 'a', title: null },
        'kick:zaza': { messageId: 'm1', url: 'https://kick.com/zaza', platform: 'kick', name: 'Zaza', title: 'Checked in' },
      },
    },
  };
  const announcements = collectLiveNow(state, 'chan-1');
  assert.equal(announcements.length, 2);
  assert.deepEqual(announcements.map((a) => a.name).sort(), ['Zaza', 'a']);
  assert.deepEqual(collectLiveNow(state, 'other-channel'), []);
});

test('buildLiveNowEmbed lists everyone who checked in and returns null when nobody did', () => {
  assert.equal(buildLiveNowEmbed({ announcements: [] }), null);

  const embed = buildLiveNowEmbed({
    announcements: [
      { url: 'https://kick.com/zaza', platform: 'kick', name: 'Zaza', title: 'Checked in' },
      { url: 'https://twitch.tv/a', platform: 'twitch', name: 'a', title: null },
    ],
  });
  assert.match(embed.title, /live right now/i);
  assert.match(embed.description, /\[Zaza\]\(https:\/\/kick\.com\/zaza\)/);
  assert.match(embed.description, /Kick/);
  assert.match(embed.description, /Checked in/);
  assert.match(embed.description, /\[a\]\(https:\/\/twitch\.tv\/a\)/);
  assert.match(embed.footer.text, /2/);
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

test('handleComponent: live-now button lists only streamers who checked in on this server', async () => {
  const store = makeStore();
  const channel = makeChannel();
  await postAnnouncement({ store, channel, url: 'https://kick.com/zaza', platform: 'kick', name: 'Zaza', title: 'Live now' });
  store.addWatcher('twitch', 'shroud');
  store.state.live['twitch:shroud'] = { live: true, streamId: 's1', title: 'Ranked' };

  const it = makeButtonInteraction(LIVE_NOW_BUTTON_ID, { channel });
  assert.equal(await handleComponent(it, { store }), true);
  const reply = it.replies[0];
  assert.equal(reply.embeds.length, 1);
  assert.match(reply.embeds[0].description, /Zaza/);
  assert.doesNotMatch(reply.embeds[0].description, /shroud/);
  assert.ok(reply.flags);
});

test('handleComponent: live-now button says when nobody is live', async () => {
  const store = makeStore();
  const it = makeButtonInteraction(LIVE_NOW_BUTTON_ID);
  assert.equal(await handleComponent(it, { store }), true);
  assert.match(textOf(it.replies[0]), /nobody from our team is live/i);
  assert.equal(it.replies[0].embeds, undefined);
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
  const anns = store.state.announcements[channel.id];
  assert.equal(Object.values(anns)[0].userId, 'u1');
  assert.ok(anns['twitch:xqc'], 'keyed by the stream link name');
  assert.match(textOf(it.edits.at(-1)), new RegExp(channel.id));
});

test('handleComponent: two streamers checking in are both announced', async () => {
  const store = makeStore();
  const channel = makeChannel();

  const one = makeModalInteraction(CHECKIN_MODAL_ID, { url: 'https://twitch.tv/a' }, { channel });
  const two = makeModalInteraction(CHECKIN_MODAL_ID, { url: 'https://kick.com/b' }, { channel });
  two.member = { displayName: 'Other', displayAvatarURL: () => 'https://cdn.example/b.png' };
  two.user = { id: 'u2', username: 'other' };

  await handleComponent(one, { store });
  await handleComponent(two, { store });
  assert.equal(channel.sent.length, 2);
  assert.equal(channel.deleted.length, 0);
  assert.equal(Object.keys(store.state.announcements[channel.id]).length, 2);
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

test('/golive with a blank link clears every announcement in the channel', async () => {
  const store = makeStore();
  const channel = makeChannel();
  await postAnnouncement({ store, channel, url: 'https://twitch.tv/a', platform: 'twitch', name: 'a' });
  await postAnnouncement({ store, channel, url: 'https://kick.com/b', platform: 'kick', name: 'b' });

  const it = makeCommandInteraction('golive', { strings: {}, channel });
  await handleCommand(it, { store });
  assert.equal(channel.deleted.length, 2);
  assert.deepEqual(store.state.announcements[channel.id], {});
  assert.match(textOf(it.replies.at(-1)), /2 announcements cleared/i);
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
  assert.deepEqual(row.components.map((c) => c.custom_id ?? c.url), [
    CHECKIN_BUTTON_ID,
    LIVE_NOW_BUTTON_ID,
    NOTIFY_BUTTON_ID,
    'https://discord.gg/2wkAv3MhX',
  ]);
  assert.ok(channel.sent[0].payload.files.some((f) => f.name === 'banner.jpg'));
  assert.equal(store.state.panels[channel.id], 'm1');
  assert.match(textOf(it.edits.at(-1)), new RegExp(channel.id));
});
