import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeStreamerId, parseStreamers, loadConfig } from '../src/config.js';

test('normalizeStreamerId lowercases Twitch/Kick/TikTok names and strips @', () => {
  assert.equal(normalizeStreamerId('twitch', '  @Shroud '), 'shroud');
  assert.equal(normalizeStreamerId('kick', '@xQc'), 'xqc');
  assert.equal(normalizeStreamerId('tiktok', '@SomeUser'), 'someuser');
});

test('normalizeStreamerId accepts pasted channel URLs', () => {
  assert.equal(normalizeStreamerId('twitch', 'https://www.twitch.tv/shroud?foo=1'), 'shroud');
  assert.equal(normalizeStreamerId('kick', 'https://kick.com/xqc/videos'), 'xqc');
  assert.equal(normalizeStreamerId('tiktok', 'https://www.tiktok.com/@someuser/live'), 'someuser');
  assert.equal(
    normalizeStreamerId('youtube', 'https://www.youtube.com/channel/UC1234567890abcdefghijklmn'),
    'UC1234567890abcdefghijklmn',
  );
  assert.equal(normalizeStreamerId('youtube', 'https://www.youtube.com/@SomeHandle'), '@SomeHandle');
});

test('normalizeStreamerId keeps YouTube channel IDs case-sensitive', () => {
  assert.equal(normalizeStreamerId('youtube', 'UCAbCdEfGhIjKlMnOpQrStUv'), 'UCAbCdEfGhIjKlMnOpQrStUv');
  assert.equal(normalizeStreamerId('youtube', '@MyHandle'), '@MyHandle');
});

test('normalizeStreamerId rejects empty input and unknown platforms', () => {
  assert.throws(() => normalizeStreamerId('twitch', '   '), /empty/i);
  assert.throws(() => normalizeStreamerId('myspace', 'tom'), /unknown platform/i);
});

test('parseStreamers parses, normalizes and dedupes', () => {
  const out = parseStreamers(' twitch:Shroud , kick:xQc, youtube:UCabc, tiktok:@Someone, twitch:shroud ');
  assert.deepEqual(out, [
    { platform: 'twitch', id: 'shroud' },
    { platform: 'kick', id: 'xqc' },
    { platform: 'youtube', id: 'UCabc' },
    { platform: 'tiktok', id: 'someone' },
  ]);
});

test('parseStreamers handles empty input', () => {
  assert.deepEqual(parseStreamers(undefined), []);
  assert.deepEqual(parseStreamers('  ,  '), []);
});

test('parseStreamers rejects malformed entries', () => {
  assert.throws(() => parseStreamers('shroud'), /platform:name/);
  assert.throws(() => parseStreamers('twitch:'), /empty/i);
  assert.throws(() => parseStreamers('myspace:tom'), /unknown platform/i);
});

test('loadConfig requires a Discord token', () => {
  assert.throws(() => loadConfig({}), /DISCORD_TOKEN/);
});

test('loadConfig applies defaults', () => {
  const config = loadConfig({ DISCORD_TOKEN: 'abc' });
  assert.equal(config.discordToken, 'abc');
  assert.equal(config.pollIntervalMs, 60000);
  assert.equal(config.dataDir, './data');
  assert.equal(config.twitch, null);
  assert.equal(config.youtube, null);
  assert.deepEqual(config.streamers, []);
  assert.deepEqual(config.tiktok, { apiKey: null });
});

test('loadConfig picks up optional credentials and settings', () => {
  const config = loadConfig({
    DISCORD_TOKEN: 'abc',
    TWITCH_CLIENT_ID: 'id',
    TWITCH_CLIENT_SECRET: 'secret',
    YOUTUBE_API_KEY: 'ytkey',
    TIKTOK_SIGN_API_KEY: 'tkey',
    POLL_INTERVAL_SECONDS: '30',
    STREAMERS: 'twitch:shroud, tiktok:someone',
    GUILD_ID: 'g1',
    ALERT_CHANNEL_ID: 'c1',
    PING_ROLE_ID: 'r1',
    DATA_DIR: '/tmp/data',
    PORT: '8080',
  });
  assert.deepEqual(config.twitch, { clientId: 'id', clientSecret: 'secret' });
  assert.deepEqual(config.youtube, { apiKey: 'ytkey' });
  assert.deepEqual(config.tiktok, { apiKey: 'tkey' });
  assert.equal(config.pollIntervalMs, 30000);
  assert.equal(config.guildId, 'g1');
  assert.equal(config.alertChannelId, 'c1');
  assert.equal(config.pingRoleId, 'r1');
  assert.equal(config.dataDir, '/tmp/data');
  assert.equal(config.port, 8080);
  assert.equal(config.streamers.length, 2);
});

test('loadConfig rejects an invalid poll interval', () => {
  assert.throws(() => loadConfig({ DISCORD_TOKEN: 'abc', POLL_INTERVAL_SECONDS: 'abc' }), /POLL_INTERVAL_SECONDS/);
  assert.throws(() => loadConfig({ DISCORD_TOKEN: 'abc', POLL_INTERVAL_SECONDS: '5' }), /POLL_INTERVAL_SECONDS/);
});
