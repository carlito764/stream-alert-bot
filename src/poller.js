import { watcherKey } from './util.js';

export function createPoller({ store, checkers, onLive, log = console, now = () => new Date() }) {
  let timer = null;
  let running = false;
  let stopped = false;

  async function pollOnce() {
    if (running) return { skipped: true, alerts: 0 };
    running = true;
    try {
      const state = store.state;
      const wasInitialized = Boolean(state.initialized);
      const watchers = [...state.watchers];
      const watchedKeys = new Set(watchers.map((w) => watcherKey(w.platform, w.id)));

      const results = await Promise.allSettled(
        watchers.map(async (watcher) => {
          const checker = checkers[watcher.platform];
          if (!checker) throw new Error(`Platform "${watcher.platform}" is not configured`);
          return checker.check(watcher.id);
        }),
      );

      let dirty = !wasInitialized;
      state.initialized = true;
      const alerts = [];

      results.forEach((result, i) => {
        const watcher = watchers[i];
        const key = watcherKey(watcher.platform, watcher.id);

        if (result.status === 'rejected') {
          const message = result.reason?.message ?? String(result.reason);
          log.warn?.(`[poll] ${key}: ${message}`);
          return;
        }

        const info = result.value;
        const prev = state.live[key];
        // A watcher removed while this poll was in flight must not be resurrected.
        const stillWatched = watchedKeys.has(key) && store.hasWatcher(watcher.platform, watcher.id);
        if (!stillWatched) return;

        if (info?.live) {
          const isNewStream = !prev?.live || prev.streamId !== info.id;
          if (isNewStream) {
            state.live[key] = {
              live: true,
              streamId: info.id,
              startedAt: info.startedAt ?? null,
              title: info.title ?? null,
              checkedAt: now().toISOString(),
            };
            dirty = true;
            // The very first poll only records a baseline so restarts don't spam alerts.
            if (wasInitialized) alerts.push({ watcher, info });
          }
        } else if (prev) {
          delete state.live[key];
          dirty = true;
        }
      });

      if (dirty) store.save();

      for (const { watcher, info } of alerts) {
        try {
          await onLive(watcher, info);
        } catch (err) {
          log.error?.(`[poll] failed to announce ${watcherKey(watcher.platform, watcher.id)}: ${err?.message ?? err}`);
        }
      }

      return { skipped: false, alerts: alerts.length };
    } finally {
      running = false;
    }
  }

  function start(intervalMs) {
    if (timer) return;
    stopped = false;
    const tick = async () => {
      timer = null;
      try {
        await pollOnce();
      } catch (err) {
        log.error?.(`[poll] unexpected error: ${err?.message ?? err}`);
      }
      if (!stopped) timer = setTimeout(tick, intervalMs);
    };
    tick();
  }

  function stop() {
    stopped = true;
    if (timer) clearTimeout(timer);
    timer = null;
  }

  return { pollOnce, start, stop };
}
