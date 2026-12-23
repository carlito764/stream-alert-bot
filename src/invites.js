/** Invite tracking: which invite a joining member used, and who invited whom. */

export function snapshotInvites(invites) {
  const out = {};
  if (!invites) return out;
  for (const invite of invites.values?.() ?? invites) {
    if (!invite?.code) continue;
    out[invite.code] = {
      uses: invite.uses ?? 0,
      inviterId: invite.inviter?.id ?? null,
      channelId: invite.channelId ?? invite.channel?.id ?? null,
    };
  }
  return out;
}

/** The invite whose use count went up since the cached snapshot. */
export function findUsedInvite(before = {}, after = {}) {
  for (const [code, invite] of Object.entries(after)) {
    const prev = before[code];
    if (!prev) continue;
    if ((invite.uses ?? 0) > (prev.uses ?? 0)) return { code, invite };
  }
  return null;
}

export async function refreshInviteCache({ guild, store, log = console }) {
  try {
    const snapshot = snapshotInvites(await guild.invites.fetch());
    store.setInviteCache(guild.id, snapshot);
    return snapshot;
  } catch (err) {
    log.warn?.(`[invites] Could not read invites for ${guild.id}: ${err?.message ?? err}`);
    return null;
  }
}

export async function attributeJoin({ guild, store, log = console }) {
  let after;
  try {
    after = snapshotInvites(await guild.invites.fetch());
  } catch (err) {
    log.warn?.(`[invites] Could not read invites for ${guild.id}: ${err?.message ?? err}`);
    return null;
  }
  const used = findUsedInvite(store.state.inviteCache?.[guild.id] ?? {}, after);
  store.setInviteCache(guild.id, after);
  return used;
}

export function recordInviteCreate({ store, guildId, invite }) {
  const snapshot = { ...(store.state.inviteCache?.[guildId] ?? {}) };
  if (invite?.code) {
    snapshot[invite.code] = {
      uses: invite.uses ?? 0,
      inviterId: invite.inviter?.id ?? null,
      channelId: invite.channelId ?? invite.channel?.id ?? null,
    };
  }
  store.setInviteCache(guildId, snapshot);
}

export function recordInviteDelete({ store, guildId, code }) {
  const snapshot = store.state.inviteCache?.[guildId];
  if (!snapshot || !(code in snapshot)) return false;
  const next = { ...snapshot };
  delete next[code];
  store.setInviteCache(guildId, next);
  return true;
}

export function inviteStats(state, guildId, userId) {
  const map = state?.invitedBy?.[guildId] ?? {};
  const memberIds = Object.entries(map)
    .filter(([, data]) => data?.inviterId === userId)
    .map(([memberId]) => memberId);
  return { total: memberIds.length, memberIds };
}
