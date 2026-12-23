import { truncate } from './embed.js';

export const LOG_COLOR = { join: 0x00ff66, leave: 0xff5555, verify: 0x00ff66, nuke: 0xff0000 };
const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;

export function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 60000) return 'less than a minute';
  const minutes = Math.floor(ms / 60000);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

function accountAge(user, now) {
  if (!user?.createdTimestamp) return null;
  return now.getTime() - user.createdTimestamp;
}

function field(name, value, inline = true) {
  return { name, value: truncate(String(value), 1024), inline };
}

export function buildJoinEmbed({ user, invite = null, now = new Date() }) {
  const fields = [field('Member', `<@${user.id}> (${user.tag ?? user.username ?? user.id})`)];

  if (invite?.code) {
    const inviter = invite.invite?.inviterId ? `<@${invite.invite.inviterId}>` : 'unknown';
    const uses = invite.invite?.uses ?? 0;
    fields.push(field('Invite used', `\`${invite.code}\` by ${inviter} (**${uses}** uses)`));
  } else {
    fields.push(field('Invite used', 'Unknown (vanity URL, discovery, or the invite was created before I started watching)'));
  }

  const age = accountAge(user, now);
  if (age !== null) fields.push(field('Account age', formatAge(age)));
  if (age !== null && age < NEW_ACCOUNT_MS && !user.bot) {
    fields.push(field('⚠️ New account', 'This account was created less than 7 days ago.'));
  }

  return {
    color: LOG_COLOR.join,
    title: user.bot ? '🤖 A bot joined the server' : '📥 A member joined the server',
    fields,
    footer: { text: `ID: ${user.id}` },
    timestamp: now.toISOString(),
  };
}

export function buildLeaveEmbed({ user, now = new Date() }) {
  return {
    color: LOG_COLOR.leave,
    title: '📤 A member left the server',
    description: truncate(`**${user.tag ?? user.username ?? user.id}** (<@${user.id}>) is no longer in the server.`, 4096),
    footer: { text: `ID: ${user.id}` },
    timestamp: now.toISOString(),
  };
}

export function buildVerifyEmbed({ user, roleName, now = new Date() }) {
  return {
    color: LOG_COLOR.verify,
    title: '✅ A member verified',
    description: truncate(`<@${user.id}> (${user.tag ?? user.username ?? user.id}) now has the **${roleName}** role.`, 4096),
    footer: { text: `ID: ${user.id}` },
    timestamp: now.toISOString(),
  };
}

export function resolveLogChannelId(state, guildId, fallback = null) {
  const id = state?.guilds?.[guildId]?.logChannelId;
  return typeof id === 'string' && id ? id : (fallback || null);
}

export async function sendLog({ guild, store, embed, fallbackChannelId = null, log = console }) {
  const channelId = resolveLogChannelId(store.state, guild.id, fallbackChannelId);
  if (!channelId) return false;
  try {
    const channel = await guild.channels.fetch(channelId);
    if (!channel || typeof channel.send !== 'function') return false;
    await channel.send({ embeds: [embed] });
    return true;
  } catch (err) {
    log.warn?.(`[logs] Could not post in log channel ${channelId}: ${err?.message ?? err}`);
    return false;
  }
}
