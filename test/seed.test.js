import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import { resolveAndSeed } from '../src/seed.js';

function tempStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-seed-')));
}

function quietLog() {
  const entries = [];
  return {
    entries,
    warn: (...a) => entries.push(a.join(' ')),
    info: () => {},
    error: (...a) => entries.push(a.join(' ')),
  };
}

test('resolveAndSeed resolves ids through the platform checker before storing', async () => {
  const store = tempStore();
  const checkers = {
    youtube: { resolveId: async (id) => (id === '@SomeHandle' ? 'UC1234567890abcdefghijklmn' : id) },
    tiktok: { resolveId: async (id) => id },
  };
  const added = await resolveAndSeed({
    store,
    streamers: [
      { platform: 'youtube', id: '@SomeHandle' },
      { platform: 'tiktok', id: 'someone' },
    ],
    checkers,
    log: quietLog(),
  });
  assert.equal(added, 2);
  assert.deepEqual(store.state.watchers, [
    { platform: 'youtube', id: 'UC1234567890abcdefghijklmn' },
    { platform: 'tiktok', id: 'someone' },
  ]);
});

test('resolveAndSeed skips entries for unconfigured platforms and logs why', async () => {
  const store = tempStore();
  const log = quietLog();
  const added = await resolveAndSeed({
    store,
    streamers: [{ platform: 'twitch', id: 'shroud' }],
    checkers: {},
    log,
  });
  assert.equal(added, 0);
  assert.deepEqual(store.state.watchers, []);
  assert.ok(log.entries.some((line) => /twitch:shroud/.test(line) && /not configured/i.test(line)));
});

test('resolveAndSeed skips entries that fail to resolve and keeps going', async () => {
  const store = tempStore();
  const log = quietLog();
  const added = await resolveAndSeed({
    store,
    streamers: [
      { platform: 'twitch', id: 'ghost' },
      { platform: 'kick', id: 'xqc' },
    ],
    checkers: {
      twitch: { resolveId: async () => { throw new Error('Twitch user not found: ghost'); } },
      kick: { resolveId: async () => 'xqc' },
    },
    log,
  });
  assert.equal(added, 1);
  assert.deepEqual(store.state.watchers, [{ platform: 'kick', id: 'xqc' }]);
  assert.ok(log.entries.some((line) => /twitch:ghost/.test(line) && /not found/.test(line)));
});

test('resolveAndSeed does not double-count streamers that are already watched', async () => {
  const store = tempStore();
  store.addWatcher('kick', 'xqc');
  const added = await resolveAndSeed({
    store,
    streamers: [{ platform: 'kick', id: 'xqc' }],
    checkers: { kick: { resolveId: async () => 'xqc' } },
    log: quietLog(),
  });
  assert.equal(added, 0);
  assert.equal(store.state.watchers.length, 1);
});

test('resolveAndSeed handles an empty list', async () => {
  const store = tempStore();
  assert.equal(await resolveAndSeed({ store, streamers: [], checkers: {}, log: quietLog() }), 0);
});
