import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../src/store.js';
import { createPoller } from '../src/poller.js';

function tempStore() {
  return createStore(mkdtempSync(join(tmpdir(), 'stream-alert-poller-')));
}

function liveInfo(id, extra = {}) {
  return {
    live: true, id, title: 'title', game: 'game', viewers: 10, startedAt: '2026-01-01T00:00:00.000Z',
    thumbnailUrl: null, url: 'https://example.com', name: 'name', ...extra,
  };
}

function fakeChecker(handler) {
  return { check: async (id) => handler(id) };
}

function quietLog() {
  const entries = [];
  return {
    entries,
    info: (...a) => entries.push(['info', ...a]),
    warn: (...a) => entries.push(['warn', ...a]),
    error: (...a) => entries.push(['error', ...a]),
  };
}

test('the first poll is a silent baseline: already-live streamers are recorded but not announced', async () => {
  const store = tempStore();
  store.addWatcher('twitch', 'shroud');
  const alerts = [];
  const poller = createPoller({
    store,
    checkers: { twitch: fakeChecker(() => liveInfo('s1')) },
    onLive: async (w, info) => alerts.push([w, info]),
    log: quietLog(),
  });

  const result = await poller.pollOnce();
  assert.equal(result.alerts, 0);
  assert.equal(alerts.length, 0);
  assert.equal(store.state.initialized, true);
  assert.equal(store.state.live['twitch:shroud'].live, true);
  assert.equal(store.state.live['twitch:shroud'].streamId, 's1');
});

test('offline -> live announces once; repeated live polls do not repeat the alert', async () => {
  const store = tempStore();
  store.addWatcher('twitch', 'shroud');
  let current = { live: false };
  const alerts = [];
  const poller = createPoller({
    store,
    checkers: { twitch: fakeChecker(() => current) },
    onLive: async (w, info) => alerts.push({ w, info }),
    log: quietLog(),
  });

  await poller.pollOnce();
  assert.equal(alerts.length, 0);

  current = liveInfo('s1');
  assert.equal((await poller.pollOnce()).alerts, 1);
  assert.equal(alerts.length, 1);
  assert.deepEqual(alerts[0].w, { platform: 'twitch', id: 'shroud' });
  assert.equal(alerts[0].info.id, 's1');

  assert.equal((await poller.pollOnce()).alerts, 0);
  assert.equal(alerts.length, 1);
});

test('going offline then live again announces the new stream', async () => {
  const store = tempStore();
  store.addWatcher('kick', 'xqc');
  let current = liveInfo('k1');
  const alerts = [];
  const poller = createPoller({
    store,
    checkers: { kick: fakeChecker(() => current) },
    onLive: async (w, info) => alerts.push(info.id),
    log: quietLog(),
  });

  await poller.pollOnce(); // baseline
  current = { live: false };
  await poller.pollOnce();
  assert.equal(store.state.live['kick:xqc'], undefined);
  current = liveInfo('k2');
  await poller.pollOnce();
  assert.deepEqual(alerts, ['k2']);
});

test('a different stream id while still live counts as a new stream', async () => {
  const store = tempStore();
  store.addWatcher('kick', 'xqc');
  let current = { live: false };
  const alerts = [];
  const poller = createPoller({
    store,
    checkers: { kick: fakeChecker(() => current) },
    onLive: async (w, info) => alerts.push(info.id),
    log: quietLog(),
  });
  await poller.pollOnce();
  current = liveInfo('k1');
  await poller.pollOnce();
  current = liveInfo('k2');
  await poller.pollOnce();
  assert.deepEqual(alerts, ['k1', 'k2']);
});

test('checker errors keep the previous state and do not alert', async () => {
  const store = tempStore();
  store.addWatcher('tiktok', 'someone');
  let mode = 'live';
  const alerts = [];
  const log = quietLog();
  const poller = createPoller({
    store,
    checkers: {
      tiktok: fakeChecker(() => {
        if (mode === 'throw') throw new Error('rate limited');
        return mode === 'live' ? liveInfo('t1') : { live: false };
      }),
    },
    onLive: async (w, info) => alerts.push(info.id),
    log,
  });

  await poller.pollOnce(); // baseline live
  mode = 'throw';
  await poller.pollOnce();
  assert.equal(store.state.live['tiktok:someone'].live, true);
  assert.equal(alerts.length, 0);
  assert.ok(log.entries.some(([level, msg]) => level === 'warn' && /tiktok:someone/.test(msg) && /rate limited/.test(msg)));

  mode = 'live';
  await poller.pollOnce();
  assert.equal(alerts.length, 0);

  mode = 'offline';
  await poller.pollOnce();
  assert.equal(store.state.live['tiktok:someone'], undefined);
});

test('a failing onLive handler does not stop other alerts or throw', async () => {
  const store = tempStore();
  store.addWatcher('twitch', 'a');
  store.addWatcher('twitch', 'b');
  let phase = 'offline';
  const delivered = [];
  const log = quietLog();
  const poller = createPoller({
    store,
    checkers: { twitch: fakeChecker((id) => (phase === 'offline' ? { live: false } : liveInfo(`s-${id}`))) },
    onLive: async (w, info) => {
      if (w.id === 'a') throw new Error('discord down');
      delivered.push(info.id);
    },
    log,
  });

  await poller.pollOnce();
  phase = 'live';
  const result = await poller.pollOnce();
  assert.equal(result.alerts, 2);
  assert.deepEqual(delivered, ['s-b']);
  assert.ok(log.entries.some(([level, msg]) => level === 'error' && /discord down/.test(msg)));
});

test('unconfigured platforms are logged and skipped', async () => {
  const store = tempStore();
  store.addWatcher('youtube', 'UC123');
  const log = quietLog();
  const poller = createPoller({ store, checkers: {}, onLive: async () => {}, log });
  const result = await poller.pollOnce();
  assert.equal(result.alerts, 0);
  assert.ok(log.entries.some(([level, msg]) => level === 'warn' && /youtube/.test(msg) && /not configured/i.test(msg)));
  assert.equal(store.state.live['youtube:UC123'], undefined);
});

test('a watcher removed while a poll is in flight is not resurrected', async () => {
  const store = tempStore();
  store.addWatcher('twitch', 'shroud');
  let phase = 'offline';
  const alerts = [];
  const poller = createPoller({
    store,
    checkers: {
      twitch: fakeChecker(async () => {
        if (phase === 'live') {
          store.removeWatcher('twitch', 'shroud');
          return liveInfo('s1');
        }
        return { live: false };
      }),
    },
    onLive: async (w, info) => alerts.push(info.id),
    log: quietLog(),
  });

  await poller.pollOnce();
  phase = 'live';
  await poller.pollOnce();
  assert.deepEqual(store.state.watchers, []);
  assert.equal(store.state.live['twitch:shroud'], undefined);
  assert.equal(alerts.length, 0);
});

test('live state persists across restarts so a restart does not re-announce', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'stream-alert-poller-'));
  const first = createStore(dir);
  first.addWatcher('twitch', 'shroud');
  let current = { live: false };
  const alerts = [];
  const checker = { twitch: fakeChecker(() => current) };

  const poller1 = createPoller({ store: first, checkers: checker, onLive: async (w, i) => alerts.push(i.id), log: quietLog() });
  await poller1.pollOnce();
  current = liveInfo('s1');
  await poller1.pollOnce();
  assert.deepEqual(alerts, ['s1']);

  const second = createStore(dir);
  const poller2 = createPoller({ store: second, checkers: checker, onLive: async (w, i) => alerts.push(i.id), log: quietLog() });
  await poller2.pollOnce();
  assert.deepEqual(alerts, ['s1']);
});

test('a newly watched streamer who is already live is announced on the next poll', async () => {
  const store = tempStore();
  const alerts = [];
  const poller = createPoller({
    store,
    checkers: { kick: fakeChecker(() => liveInfo('k1')) },
    onLive: async (w, i) => alerts.push(i.id),
    log: quietLog(),
  });
  await poller.pollOnce(); // baseline with nobody watched
  store.addWatcher('kick', 'xqc');
  await poller.pollOnce();
  assert.deepEqual(alerts, ['k1']);
});

test('start() polls immediately and stop() halts the timer', async () => {
  const store = tempStore();
  store.addWatcher('kick', 'xqc');
  let calls = 0;
  const poller = createPoller({
    store,
    checkers: { kick: fakeChecker(() => { calls += 1; return { live: false }; }) },
    onLive: async () => {},
    log: quietLog(),
  });
  poller.start(20);
  await new Promise((r) => setTimeout(r, 90));
  poller.stop();
  const seen = calls;
  assert.ok(seen >= 2, `expected at least 2 polls, got ${seen}`);
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls, seen);
});
