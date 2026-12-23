/**
 * Adds the STREAMERS env list to the store, resolving each entry to its canonical id
 * (e.g. YouTube @handle -> channel id, Twitch display name -> login) before storing it.
 */
export async function resolveAndSeed({ store, streamers, checkers, log = console }) {
  let added = 0;
  for (const watcher of streamers ?? []) {
    const checker = checkers[watcher.platform];
    if (!checker) {
      log.warn?.(`[startup] Skipping ${watcher.platform}:${watcher.id}: platform is not configured`);
      continue;
    }
    let id = watcher.id;
    try {
      if (checker.resolveId) id = await checker.resolveId(id);
    } catch (err) {
      log.warn?.(`[startup] Skipping ${watcher.platform}:${watcher.id}: ${err?.message ?? err}`);
      continue;
    }
    if (store.addWatcher(watcher.platform, id)) added += 1;
  }
  return added;
}
