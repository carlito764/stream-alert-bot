import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { watcherKey } from './util.js';

function defaultState() {
  return {
    initialized: false,
    watchers: [],
    guilds: {},
    live: {},
    announcements: {},
    panels: {},
    rolePanels: {},
    verifyPanels: {},
    inviteCache: {},
    invitedBy: {},
  };
}

function objectOrEmpty(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function announcementKey(entry) {
  const platform = entry?.platform ?? 'stream';
  const handle = String(entry?.name ?? '').trim().toLowerCase();
  if (handle) return `${platform}:${handle}`;
  const bare = String(entry?.url ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return `${platform}:url:${bare}`;
}

/** State from older versions stored one announcement per channel; newer versions keep a map keyed per streamer. */
function normalizeAnnouncements(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [channelId, value] of Object.entries(raw)) {
    if (!value || typeof value !== 'object') continue;
    if (typeof value.messageId === 'string') {
      out[channelId] = { [announcementKey(value)]: value };
      continue;
    }
    const map = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry && typeof entry === 'object') map[key] = entry;
    }
    out[channelId] = map;
  }
  return out;
}

function loadState(file) {
  if (!existsSync(file)) return defaultState();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return {
      ...defaultState(),
      ...parsed,
      watchers: Array.isArray(parsed.watchers) ? parsed.watchers : [],
      guilds: parsed.guilds && typeof parsed.guilds === 'object' ? parsed.guilds : {},
      live: parsed.live && typeof parsed.live === 'object' ? parsed.live : {},
      announcements: normalizeAnnouncements(parsed.announcements),
      panels: objectOrEmpty(parsed.panels),
      rolePanels: objectOrEmpty(parsed.rolePanels),
      verifyPanels: objectOrEmpty(parsed.verifyPanels),
      inviteCache: objectOrEmpty(parsed.inviteCache),
      invitedBy: objectOrEmpty(parsed.invitedBy),
    };
  } catch (err) {
    console.warn(`[store] Could not read ${file} (${err.message}); starting with a fresh state.`);
    return defaultState();
  }
}

export function createStore(dataDir) {
  const file = join(dataDir, 'state.json');
  const state = loadState(file);

  const store = {
    file,
    state,
    save() {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      writeFileSync(tmp, JSON.stringify(state, null, 2));
      renameSync(tmp, file);
    },
    hasWatcher(platform, id) {
      return state.watchers.some((w) => w.platform === platform && w.id === id);
    },
    addWatcher(platform, id) {
      if (store.hasWatcher(platform, id)) return false;
      state.watchers.push({ platform, id });
      store.save();
      return true;
    },
    removeWatcher(platform, id) {
      const before = state.watchers.length;
      state.watchers = state.watchers.filter((w) => !(w.platform === platform && w.id === id));
      const removed = state.watchers.length !== before;
      const key = watcherKey(platform, id);
      if (removed || state.live[key] !== undefined) {
        delete state.live[key];
        store.save();
      }
      return removed;
    },
    seedWatchers(watchers) {
      let added = 0;
      for (const w of watchers ?? []) {
        if (store.addWatcher(w.platform, w.id)) added += 1;
      }
      return added;
    },
    setGuild(guildId, patch) {
      state.guilds[guildId] = { ...(state.guilds[guildId] ?? {}), ...patch };
      store.save();
    },
    setAnnouncement(channelId, key, data) {
      if (!state.announcements[channelId]) state.announcements[channelId] = {};
      state.announcements[channelId][key] = data;
      store.save();
    },
    clearAnnouncement(channelId, key) {
      const map = state.announcements[channelId];
      if (!map || !(key in map)) return false;
      delete map[key];
      store.save();
      return true;
    },
    setPanel(channelId, messageId) {
      state.panels[channelId] = messageId;
      store.save();
    },
    setRolePanel(channelId, data) {
      state.rolePanels[channelId] = data;
      store.save();
    },
    removeRolePanel(channelId) {
      if (!(channelId in state.rolePanels)) return false;
      delete state.rolePanels[channelId];
      store.save();
      return true;
    },
    setVerifyPanel(channelId, data) {
      state.verifyPanels[channelId] = data;
      store.save();
    },
    removeVerifyPanel(channelId) {
      if (!(channelId in state.verifyPanels)) return false;
      delete state.verifyPanels[channelId];
      store.save();
      return true;
    },
    setInviteCache(guildId, snapshot) {
      state.inviteCache[guildId] = snapshot;
      store.save();
    },
    setInvitedBy(guildId, memberId, data) {
      if (!state.invitedBy[guildId]) state.invitedBy[guildId] = {};
      state.invitedBy[guildId][memberId] = data;
      store.save();
    },
    removeInvitedBy(guildId, memberId) {
      const map = state.invitedBy[guildId];
      if (!map || !(memberId in map)) return false;
      delete map[memberId];
      store.save();
      return true;
    },
  };

  return store;
}

/** Works out which channels get alerts: per-guild settings win, env channel is the fallback. */
export function resolveTargets(state, { defaultChannelId = null, defaultPingRoleId = null } = {}) {
  const targets = new Map();
  for (const guild of Object.values(state.guilds ?? {})) {
    if (guild?.channelId) targets.set(guild.channelId, guild.pingRoleId ?? null);
  }
  if (targets.size === 0 && defaultChannelId) targets.set(defaultChannelId, defaultPingRoleId ?? null);
  return targets;
}
