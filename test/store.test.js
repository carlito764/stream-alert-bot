import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, resolveTargets } from '../src/store.js';

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'stream-alert-test-'));
}

test('a fresh store starts uninitialized with no watchers', () => {
  const store = createStore(tempDir());
  assert.equal(store.state.initialized, false);
  assert.deepEqual(store.state.watchers, []);
  assert.deepEqual(store.state.live, {});
  assert.deepEqual(store.state.guilds, {});
});

test('addWatcher dedupes and persists across reloads', () => {
  const dir = tempDir();
  const store = createStore(dir);
  assert.equal(store.addWatcher('twitch', 'shroud'), true);
  assert.equal(store.addWatcher('twitch', 'shroud'), false);
  assert.equal(store.addWatcher('tiktok', 'someone'), true);
  assert.equal(store.hasWatcher('twitch', 'shroud'), true);
  assert.equal(store.hasWatcher('kick', 'xqc'), false);

  const reloaded = createStore(dir);
  assert.deepEqual(reloaded.state.watchers, [
    { platform: 'twitch', id: 'shroud' },
    { platform: 'tiktok', id: 'someone' },
  ]);
});

test('removeWatcher removes the watcher and its live state', () => {
  const dir = tempDir();
  const store = createStore(dir);
  store.addWatcher('twitch', 'shroud');
  store.state.live['twitch:shroud'] = { live: true, streamId: 's1' };
  store.save();

  assert.equal(store.removeWatcher('twitch', 'shroud'), true);
  assert.equal(store.hasWatcher('twitch', 'shroud'), false);
  assert.equal(store.state.live['twitch:shroud'], undefined);
  assert.equal(store.removeWatcher('twitch', 'shroud'), false);

  const reloaded = createStore(dir);
  assert.deepEqual(reloaded.state.watchers, []);
  assert.deepEqual(reloaded.state.live, {});
});

test('seedWatchers adds missing watchers and returns how many were added', () => {
  const store = createStore(tempDir());
  store.addWatcher('twitch', 'shroud');
  const added = store.seedWatchers([
    { platform: 'twitch', id: 'shroud' },
    { platform: 'kick', id: 'xqc' },
  ]);
  assert.equal(added, 1);
  assert.equal(store.state.watchers.length, 2);
});

test('seedWatchers ignores an empty list', () => {
  const store = createStore(tempDir());
  assert.equal(store.seedWatchers([]), 0);
});

test('setGuild merges settings per guild', () => {
  const store = createStore(tempDir());
  store.setGuild('g1', { channelId: 'c1' });
  store.setGuild('g1', { pingRoleId: 'r1' });
  store.setGuild('g2', { channelId: 'c2', pingRoleId: null });
  assert.deepEqual(store.state.guilds.g1, { channelId: 'c1', pingRoleId: 'r1' });
  assert.deepEqual(store.state.guilds.g2, { channelId: 'c2', pingRoleId: null });
});

test('a corrupt state file falls back to a fresh state', () => {
  const dir = tempDir();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'state.json'), '{not json');
  const store = createStore(dir);
  assert.deepEqual(store.state.watchers, []);
  assert.equal(store.state.initialized, false);
});

test('save writes valid JSON that reloads identically', () => {
  const dir = tempDir();
  const store = createStore(dir);
  store.addWatcher('kick', 'xqc');
  store.state.live['kick:xqc'] = { live: true, streamId: 'k1', startedAt: '2026-01-01T00:00:00.000Z', title: 'hi' };
  store.save();
  const onDisk = JSON.parse(readFileSync(join(dir, 'state.json'), 'utf8'));
  assert.deepEqual(onDisk, store.state);
  assert.deepEqual(createStore(dir).state, store.state);
});

test('resolveTargets uses per-guild channels and falls back to the env channel', () => {
  assert.deepEqual(
    resolveTargets({ guilds: {} }, { defaultChannelId: 'env-chan', defaultPingRoleId: 'env-role' }),
    new Map([['env-chan', 'env-role']]),
  );
  assert.equal(resolveTargets({ guilds: {} }, {}).size, 0);

  const state = {
    guilds: {
      g1: { channelId: 'c1', pingRoleId: 'r1' },
      g2: { channelId: 'c2' },
      g3: { pingRoleId: 'r3' },
    },
  };
  assert.deepEqual(resolveTargets(state, { defaultChannelId: 'env-chan' }), new Map([
    ['c1', 'r1'],
    ['c2', null],
  ]));
});

test('resolveTargets merges guilds sharing a channel without duplicating', () => {
  const state = {
    guilds: {
      g1: { channelId: 'c1', pingRoleId: 'r1' },
      g2: { channelId: 'c1', pingRoleId: 'r2' },
    },
  };
  assert.equal(resolveTargets(state).size, 1);
});
