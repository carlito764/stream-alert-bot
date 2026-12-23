import { AuditLogEvent } from 'discord.js';
import { truncate } from './embed.js';
import { resolveLogChannelId } from './logs.js';

export const DEFAULT_THRESHOLD = 3;
export const DEFAULT_WINDOW_MS = 30000;
export const DEFAULT_ACTION = 'ban';
export const NUKE_COLOR = 0xff0000;

const NUKE_ACTIONS = new Set([AuditLogEvent.ChannelDelete, AuditLogEvent.RoleDelete]);
const MAX_TRACKED_NAMES = 25;

export function isNukeAction(action) {
  return NUKE_ACTIONS.has(action);
}

/** The name of the deleted channel/role: the live target if we still have it, otherwise the audit-log change. */
export function targetName(entry) {
  if (entry?.target?.name) return entry.target.name;
  const change = (entry?.changes ?? []).find((c) => c?.key === 'name');
  return change?.old ?? null;
}

export function nukeSettings(state, guildId) {
  const raw = state?.guilds?.[guildId]?.antiNuke ?? {};
  const threshold = Number(raw.threshold);
  const windowSeconds = Number(raw.windowSeconds);
  return {
    enabled: raw.enabled !== false,
    threshold: Number.isFinite(threshold) && threshold >= 2 ? Math.floor(threshold) : DEFAULT_THRESHOLD,
    windowMs: Number.isFinite(windowSeconds) && windowSeconds >= 5 ? windowSeconds * 1000 : DEFAULT_WINDOW_MS,
    action: ['ban', 'kick', 'alert'].includes(raw.action) ? raw.action : DEFAULT_ACTION,
  };
}

export function buildNukeEmbed({ executorId, names = [], count, windowSeconds, punishment }) {
  const action = punishment?.action;
  let taken;
  if (action === 'ban') taken = '🔨 Banned the executor.';
  else if (action === 'kick') taken = '👢 Kicked the executor.';
  else if (punishment?.skipped === 'owner') taken = '⚠️ Not punished — the executor is the server owner.';
  else if (punishment?.skipped === 'self') taken = '⚠️ Not punished — the executor is me.';
  else if (punishment?.error) taken = `❌ Could not punish: ${punishment.error}`;
  else taken = '👀 Alert only — no action taken.';

  const listed = names.filter(Boolean).map((name) => `• ${name}`).join('\n') || '• (names unavailable)';
  return {
    color: NUKE_COLOR,
    title: '🚨 Anti-nuke: mass deletion detected',
    description: truncate(`<@${executorId}> deleted **${count}** channels or roles within **${windowSeconds} seconds**.`, 4096),
    fields: [
      { name: 'Executor', value: `<@${executorId}> (\`${executorId}\`)`, inline: true },
      { name: 'Count', value: String(count), inline: true },
      { name: 'Deleted', value: truncate(listed, 1024), inline: false },
      { name: 'Action taken', value: truncate(taken, 1024), inline: false },
    ],
    footer: { text: `ZERO TRACE anti-nuke • ID: ${executorId}` },
  };
}

export async function punish({ guild, executorId, action, reason, log = console }) {
  if (guild?.ownerId && executorId === guild.ownerId) return { action: null, skipped: 'owner' };
  const selfId = guild?.client?.user?.id ?? guild?.members?.me?.id ?? null;
  if (selfId && executorId === selfId) return { action: null, skipped: 'self' };
  if (action !== 'ban' && action !== 'kick') return { action: null };

  try {
    if (action === 'ban') await guild.members.ban(executorId, { reason, deleteMessageSeconds: 0 });
    else await guild.members.kick(executorId, reason);
    return { action };
  } catch (err) {
    const message = err?.message ?? String(err);
    log.error?.(`[antinuke] Could not ${action} ${executorId}: ${message}`);
    return { action: null, error: message };
  }
}

export function createNukeWatch({ store, log = console, now = () => Date.now(), threshold, windowMs, action, fallbackChannelId = null } = {}) {
  const buffers = new Map();

  function settingsFor(guildId) {
    const base = nukeSettings(store.state, guildId);
    return {
      enabled: base.enabled,
      threshold: Number.isFinite(threshold) ? threshold : base.threshold,
      windowMs: Number.isFinite(windowMs) ? windowMs : base.windowMs,
      action: action ?? base.action,
    };
  }

  return {
    settingsFor,

    /** Records one audit-log entry; returns what happened. */
    async record({ guild, entry }) {
      if (!guild || !entry || !isNukeAction(entry.action)) return { triggered: false, count: 0 };

      const settings = settingsFor(guild.id);
      if (!settings.enabled) return { triggered: false, count: 0 };

      const executorId = entry.executorId ?? entry.executor?.id ?? null;
      if (!executorId) return { triggered: false, count: 0 };
      const selfId = guild.client?.user?.id ?? guild.members?.me?.id ?? null;
      if (selfId && executorId === selfId) return { triggered: false, count: 0 };

      const at = now();
      const key = `${guild.id}:${executorId}`;
      const recent = (buffers.get(key) ?? []).filter((item) => at - item.at <= settings.windowMs);
      recent.push({ at, name: targetName(entry) });
      if (recent.length > MAX_TRACKED_NAMES) recent.splice(0, recent.length - MAX_TRACKED_NAMES);

      if (recent.length < settings.threshold) {
        buffers.set(key, recent);
        return { triggered: false, count: recent.length };
      }

      // Triggered: clear the buffer so one burst produces exactly one punishment and one alert.
      buffers.delete(key);
      const count = recent.length;
      const reason = `ZERO TRACE anti-nuke: mass deletion of ${count} channels/roles`;
      const punishment = await punish({ guild, executorId, action: settings.action, reason, log });

      await alert({
        guild,
        store,
        fallbackChannelId,
        embed: buildNukeEmbed({
          executorId,
          names: recent.map((item) => item.name),
          count,
          windowSeconds: Math.round(settings.windowMs / 1000),
          punishment,
        }),
        log,
      });

      log.warn?.(`[antinuke] ${executorId} deleted ${count} channels/roles in ${guild.id}; action=${punishment.action ?? punishment.skipped ?? 'none'}`);
      return { triggered: true, count, punished: punishment.action ?? null, error: punishment.error ?? null };
    },
  };
}

async function alert({ guild, store, embed, log, fallbackChannelId = null }) {
  const guildSettings = store.state.guilds?.[guild.id] ?? {};
  const channelId = resolveLogChannelId(store.state, guild.id, fallbackChannelId) ?? guildSettings.channelId ?? null;
  if (!channelId) {
    log.warn?.('[antinuke] No log or alert channel is configured; the alert was not posted.');
    return false;
  }
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || typeof channel.send !== 'function') return false;
    await channel.send({
      content: guild.ownerId ? `<@${guild.ownerId}>` : undefined,
      embeds: [embed],
      allowedMentions: { users: guild.ownerId ? [guild.ownerId] : [] },
    });
    return true;
  } catch (err) {
    log.error?.(`[antinuke] Could not post the alert in ${channelId}: ${err?.message ?? err}`);
    return false;
  }
}
