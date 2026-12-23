import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildLiveEmbed, truncate } from '../src/embed.js';

const twitchInfo = {
  live: true,
  id: 's1',
  title: 'Ranked grind to radiant',
  game: 'Valorant',
  viewers: 12345,
  startedAt: '2026-01-01T12:00:00.000Z',
  thumbnailUrl: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_shroud-1280x720.jpg',
  url: 'https://www.twitch.tv/shroud',
  name: 'shroud',
};

test('twitch embed has title, link, description, fields, image, timestamp, footer', () => {
  const embed = buildLiveEmbed('twitch', twitchInfo);
  assert.equal(embed.color, 0x9146ff);
  assert.equal(embed.title, '🔴 shroud is live on Twitch');
  assert.equal(embed.url, 'https://www.twitch.tv/shroud');
  assert.equal(embed.description, 'Ranked grind to radiant');
  assert.deepEqual(embed.fields, [
    { name: 'Category', value: 'Valorant', inline: true },
    { name: 'Viewers', value: '12,345', inline: true },
  ]);
  assert.equal(embed.image.url, twitchInfo.thumbnailUrl);
  assert.equal(embed.timestamp, '2026-01-01T12:00:00.000Z');
  assert.equal(embed.footer.text, 'Live alert • Twitch');
});

test('each platform gets its own label and color', () => {
  const info = { live: true, id: 'x', title: '', game: null, viewers: null, startedAt: null, thumbnailUrl: null, url: 'https://example.com', name: 'someone' };
  assert.equal(buildLiveEmbed('kick', info).color, 0x53fc18);
  assert.equal(buildLiveEmbed('kick', info).footer.text, 'Live alert • Kick');
  assert.equal(buildLiveEmbed('youtube', info).color, 0xff0000);
  assert.equal(buildLiveEmbed('tiktok', info).color, 0xfe2c55);
  assert.equal(buildLiveEmbed('tiktok', info).title, '🔴 someone is live on TikTok');
  assert.equal(buildLiveEmbed('tiktok', info).description, undefined);
  assert.equal(buildLiveEmbed('tiktok', info).fields, undefined);
  assert.equal(buildLiveEmbed('tiktok', info).image, undefined);
  assert.equal(buildLiveEmbed('tiktok', info).timestamp, undefined);
});

test('optional fields are omitted when absent', () => {
  const embed = buildLiveEmbed('kick', {
    live: true, id: 'k1', title: 'hello', game: null, viewers: 0, startedAt: null, thumbnailUrl: null, url: 'https://kick.com/x', name: 'x',
  });
  assert.deepEqual(embed.fields, [{ name: 'Viewers', value: '0', inline: true }]);
  assert.equal(embed.image, undefined);
  assert.equal(embed.timestamp, undefined);
});

test('invalid timestamps are ignored', () => {
  const embed = buildLiveEmbed('twitch', { ...twitchInfo, startedAt: 'not a date' });
  assert.equal(embed.timestamp, undefined);
});

test('long text is truncated to Discord limits', () => {
  const embed = buildLiveEmbed('twitch', {
    ...twitchInfo,
    title: 'x'.repeat(5000),
    game: 'g'.repeat(2000),
    name: 'n'.repeat(400),
  });
  assert.ok(embed.title.length <= 256);
  assert.ok(embed.description.length <= 4096);
  assert.ok(embed.fields[0].value.length <= 1024);
  assert.equal(truncate('hello', 10), 'hello');
  assert.equal(truncate('hello world', 5), 'hell…');
});

test('missing name falls back to "Streamer"', () => {
  const embed = buildLiveEmbed('kick', { ...twitchInfo, name: undefined });
  assert.equal(embed.title, '🔴 Streamer is live on Kick');
});
