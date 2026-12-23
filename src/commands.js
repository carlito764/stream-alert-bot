import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { normalizeStreamerId } from './config.js';
import { watcherKey } from './util.js';
import { clearAnnouncements, nameFromUrl, postAnnouncement, postPanel, validateStreamUrl } from './checkin.js';
import { inviteStats } from './invites.js';
import { buildRolePanelPayload, postRolePanel } from './roles.js';
import { postVerifyPanel } from './verify.js';
import { nukeSettings } from './antinuke.js';

const LABELS = { twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube', tiktok: 'TikTok' };

const platformOption = (option) => option
  .setName('platform')
  .setDescription('Where they stream')
  .setRequired(true)
  .addChoices(
    { name: 'Twitch', value: 'twitch' },
    { name: 'Kick', value: 'kick' },
    { name: 'YouTube', value: 'youtube' },
    { name: 'TikTok', value: 'tiktok' },
  );

const nameOption = (option) => option
  .setName('name')
  .setDescription('Channel name, @handle, or a link to their channel')
  .setRequired(true);

export const commandData = [
  new SlashCommandBuilder()
    .setName('watch')
    .setDescription('Add a streamer to the live alert list')
    .setContexts(InteractionContextType.Guild)
    .addStringOption(platformOption)
    .addStringOption(nameOption),
  new SlashCommandBuilder()
    .setName('unwatch')
    .setDescription('Remove a streamer from the live alert list')
    .setContexts(InteractionContextType.Guild)
    .addStringOption(platformOption)
    .addStringOption(nameOption),
  new SlashCommandBuilder()
    .setName('list')
    .setDescription('Show the streamers being watched and who is live')
    .setContexts(InteractionContextType.Guild),
  new SlashCommandBuilder()
    .setName('check')
    .setDescription('Check everyone right now and post live alerts')
    .setContexts(InteractionContextType.Guild),
  new SlashCommandBuilder()
    .setName('setchannel')
    .setDescription('Choose where live alerts are posted')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((option) => option
      .setName('channel')
      .setDescription('Text channel for live alerts')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('setping')
    .setDescription('Choose a role to ping when someone goes live')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addRoleOption((option) => option
      .setName('role')
      .setDescription('Role to ping (leave empty to turn pings off)')),
  new SlashCommandBuilder()
    .setName('golive')
    .setDescription('Admin: Announce a stream with its link — leave the link blank to clear all announcements')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addStringOption((option) => option
      .setName('url')
      .setDescription('Stream link to announce (leave empty to clear the announcement)')
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('panel')
    .setDescription('Post the Live streams check-in panel in this channel')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder()
    .setName('setlogchannel')
    .setDescription('Choose where join, leave, verify and anti-nuke logs are posted')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((option) => option
      .setName('channel')
      .setDescription('Text channel for server logs')
      .addChannelTypes(ChannelType.GuildText)
      .setRequired(true)),
  new SlashCommandBuilder()
    .setName('verify-panel')
    .setDescription('Post the verification panel in this channel')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addRoleOption((option) => option
      .setName('role')
      .setDescription('Role granted when a member verifies')
      .setRequired(true))
    .addRoleOption((option) => option
      .setName('remove')
      .setDescription('Role taken away when a member verifies (optional)')),
  new SlashCommandBuilder()
    .setName('rolepanel')
    .setDescription('Post a role picker panel in this channel')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
    .addStringOption((option) => option
      .setName('roles')
      .setDescription('Roles members can pick, separated by spaces, commas or mentions (up to 20)')
      .setRequired(true))
    .addStringOption((option) => option
      .setName('title')
      .setDescription('Title shown on the panel')
      .setRequired(false))
    .addStringOption((option) => option
      .setName('label')
      .setDescription('Optional: label to show for one role, as "role=Label"')
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('invites')
    .setDescription('Show how many members someone has invited')
    .setContexts(InteractionContextType.Guild)
    .addUserOption((option) => option
      .setName('user')
      .setDescription('Who to check (defaults to you)')
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('antinuke')
    .setDescription('Configure anti-nuke: alert and punish mass channel or role deletion')
    .setContexts(InteractionContextType.Guild)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
    .addStringOption((option) => option
      .setName('action')
      .setDescription('What to do to the member who mass-deletes')
      .setRequired(false)
      .addChoices(
        { name: 'Ban', value: 'ban' },
        { name: 'Kick', value: 'kick' },
        { name: 'Alert only', value: 'alert' },
      ))
    .addIntegerOption((option) => option
      .setName('threshold')
      .setDescription('How many deletions count as an attack (default 3)')
      .setMinValue(2)
      .setMaxValue(20)
      .setRequired(false))
    .addIntegerOption((option) => option
      .setName('seconds')
      .setDescription('Time window in seconds (default 30)')
      .setMinValue(5)
      .setMaxValue(300)
      .setRequired(false))
    .addBooleanOption((option) => option
      .setName('enabled')
      .setDescription('Turn anti-nuke on or off')
      .setRequired(false)),
];

function notConfiguredMessage(platform) {
  if (platform === 'twitch') return 'Twitch is not configured yet. Set TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET, then restart the bot.';
  if (platform === 'youtube') return 'YouTube is not configured yet. Set YOUTUBE_API_KEY, then restart the bot.';
  return `${LABELS[platform] ?? platform} is not configured.`;
}

function replyEphemeral(interaction, content) {
  return interaction.reply({ content, flags: MessageFlags.Ephemeral });
}

async function handleWatch(interaction, ctx) {
  const { store, checkers, pollNow } = ctx;
  const platform = interaction.options.getString('platform');
  const rawName = interaction.options.getString('name');
  const checker = checkers[platform];
  if (!checker) return replyEphemeral(interaction, `❌ ${notConfiguredMessage(platform)}`);

  let id;
  try {
    id = normalizeStreamerId(platform, rawName);
  } catch (err) {
    return replyEphemeral(interaction, `❌ ${err.message}`);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    if (checker.resolveId) id = await checker.resolveId(id);
  } catch (err) {
    return interaction.editReply(`❌ ${err.message}`);
  }

  const label = LABELS[platform] ?? platform;
  if (!store.addWatcher(platform, id)) {
    return interaction.editReply(`👀 Already watching **${id}** on ${label}.`);
  }
  await interaction.editReply(`✅ Now watching **${id}** on ${label}. I'll post an alert when they go live.`);
  try {
    await pollNow?.();
  } catch {
    // The poller logs its own failures.
  }
}

async function handleUnwatch(interaction, ctx) {
  const { store } = ctx;
  const platform = interaction.options.getString('platform');
  const rawName = interaction.options.getString('name');
  let id;
  try {
    id = normalizeStreamerId(platform, rawName);
  } catch (err) {
    return replyEphemeral(interaction, `❌ ${err.message}`);
  }
  const label = LABELS[platform] ?? platform;
  if (!store.removeWatcher(platform, id)) {
    return replyEphemeral(interaction, `🤷 I'm not watching **${id}** on ${label}.`);
  }
  return replyEphemeral(interaction, `✅ I'm no longer watching **${id}** on ${label}.`);
}

function describeWatchers(state, { withTitles = false } = {}) {
  return state.watchers.map((watcher) => {
    const live = state.live[watcherKey(watcher.platform, watcher.id)];
    const label = LABELS[watcher.platform] ?? watcher.platform;
    if (live?.live) {
      const title = withTitles && live.title ? ` — ${live.title}` : '';
      return `🔴 **${watcher.id}** — ${label}${title}`;
    }
    return `⚪ **${watcher.id}** — ${label}`;
  });
}

async function handleList(interaction, ctx) {
  const { store } = ctx;
  if (store.state.watchers.length === 0) {
    return replyEphemeral(interaction, '👀 Nobody is being watched yet. Add someone with `/watch`.');
  }
  return interaction.reply({
    embeds: [{
      title: 'Watched streamers',
      description: describeWatchers(store.state).join('\n').slice(0, 4096),
      color: 0x5865f2,
    }],
  });
}

async function handleCheck(interaction, ctx) {
  const { store, pollNow } = ctx;
  await interaction.deferReply();
  try {
    await pollNow?.();
  } catch {
    // The poller logs its own failures.
  }
  if (store.state.watchers.length === 0) {
    return interaction.editReply('👀 Nobody is being watched yet. Add someone with `/watch`.');
  }
  return interaction.editReply(describeWatchers(store.state, { withTitles: true }).join('\n').slice(0, 2000));
}

async function handleSetchannel(interaction, ctx) {
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const channel = interaction.options.getChannel('channel');
  ctx.store.setGuild(interaction.guildId, { channelId: channel.id });
  return replyEphemeral(interaction, `✅ Live alerts will be posted in <#${channel.id}>.`);
}

async function handleSetping(interaction, ctx) {
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const role = interaction.options.getRole('role');
  ctx.store.setGuild(interaction.guildId, { pingRoleId: role?.id ?? null });
  if (!role) return replyEphemeral(interaction, '✅ Role pings are off. Live alerts will be posted without a ping.');
  return replyEphemeral(interaction, `✅ I'll ping <@&${role.id}> when someone goes live.`);
}

function memberInfo(interaction) {
  const member = interaction.member;
  const user = interaction.user;
  const name = member?.displayName ?? user?.globalName ?? user?.username ?? 'Streamer';
  const avatarUrl = (member?.displayAvatarURL ? member.displayAvatarURL() : user?.displayAvatarURL?.()) ?? null;
  return { name, avatarUrl, userId: user?.id ?? null };
}

async function handleGoLive(interaction, ctx) {
  const { store, log } = ctx;
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const channel = interaction.channel;
  if (!channel || typeof channel.send !== 'function') {
    return replyEphemeral(interaction, '❌ I can\'t post in this channel.');
  }

  const raw = interaction.options.getString('url');
  if (!raw || !raw.trim()) {
    const cleared = await clearAnnouncements({ channel, store, log });
    return replyEphemeral(interaction, cleared ? `🧹 ${cleared} announcement${cleared === 1 ? '' : 's'} cleared.` : '🤷 There is no announcement to clear.');
  }

  let parsed;
  try {
    parsed = validateStreamUrl(raw);
  } catch (err) {
    return replyEphemeral(interaction, `❌ ${err.message}`);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { name, avatarUrl, userId } = memberInfo(interaction);
  try {
    await postAnnouncement({
      channel,
      store,
      ...parsed,
      name: nameFromUrl(parsed.url) ?? name,
      avatarUrl,
      userId,
      log,
    });
  } catch (err) {
    log?.error?.(`[golive] Failed to post announcement: ${err?.message ?? err}`);
    return interaction.editReply('❌ I couldn\'t post the announcement. Check that I can send messages in this channel.');
  }
  return interaction.editReply(`✅ Announcement posted in <#${channel.id}>. It stays up alongside other streamers who checked in.`);
}

async function handlePanel(interaction, ctx) {
  const { store, log } = ctx;
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const channel = interaction.channel;
  if (!channel || typeof channel.send !== 'function') {
    return replyEphemeral(interaction, '❌ I can\'t post in this channel.');
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await postPanel({ channel, store, log });
  } catch (err) {
    log?.error?.(`[panel] Failed to post panel: ${err?.message ?? err}`);
    return interaction.editReply('❌ I couldn\'t post the panel. Check that I can send messages in this channel.');
  }
  return interaction.editReply(`✅ Live streams panel posted in <#${channel.id}>. Streamers can click “I'm going live” to check in and add their URL.`);
}

async function handleSetlogchannel(interaction, ctx) {
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const channel = interaction.options.getChannel('channel');
  ctx.store.setGuild(interaction.guildId, { logChannelId: channel.id });
  return replyEphemeral(interaction, `✅ Join, leave, verify and anti-nuke logs will be posted in <#${channel.id}>.`);
}

/** Turns "Twitch @Mods, <@&123>" into role entries, rejecting anything that is not a role. */
async function resolvePanelRoles(interaction, raw) {
  const tokens = String(raw ?? '').split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  if (tokens.length === 0) return { error: 'Name at least one role for the panel.' };

  const roles = interaction.guild?.roles;
  if (!roles) return { error: 'I could not read the roles in this server.' };

  const entries = [];
  const seen = new Set();
  const missing = [];
  for (const token of tokens) {
    const id = /^\d{15,25}$/.test(token) ? token : (token.match(/^<@&(\d{15,25})>$/) ?? [])[1] ?? null;
    let role = id ? (roles.cache?.get?.(id) ?? null) : null;
    if (!role) {
      const lower = token.replace(/^@/, '').toLowerCase();
      role = [...(roles.cache?.values?.() ?? [])].find((r) => r.name?.toLowerCase() === lower) ?? null;
    }
    if (!role) {
      missing.push(token);
      continue;
    }
    if (seen.has(role.id)) continue;
    seen.add(role.id);
    entries.push({ roleId: role.id, label: role.name, managed: role.managed === true });
  }

  if (missing.length > 0) return { error: `I could not find these roles: ${missing.join(', ')}.` };
  if (entries.length === 0) return { error: 'Name at least one role for the panel.' };
  return { entries };
}

/** Parses "Twitch=Live notifications, <@&123>=Announcements" into a roleId → label map. */
function parseRoleLabels(raw, entries) {
  const labels = new Map();
  if (!raw || !String(raw).trim()) return labels;
  const byId = new Map(entries.map((e) => [e.roleId, e]));
  const byName = new Map(entries.map((e) => [e.label.toLowerCase(), e]));
  for (const part of String(raw).split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const label = part.slice(eq + 1).trim();
    if (!key || !label) continue;
    const id = /^\d{15,25}$/.test(key) ? key : (key.match(/^<@&(\d{15,25})>$/) ?? [])[1] ?? null;
    const entry = (id && byId.get(id)) ?? byName.get(key.replace(/^@/, '').toLowerCase()) ?? null;
    if (entry) labels.set(entry.roleId, label.slice(0, 80));
  }
  return labels;
}

async function handleRolepanel(interaction, ctx) {
  const { store, log } = ctx;
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const channel = interaction.channel;
  if (!channel || typeof channel.send !== 'function') {
    return replyEphemeral(interaction, '❌ I can\'t post in this channel.');
  }

  const { entries, error } = await resolvePanelRoles(interaction, interaction.options.getString('roles'));
  if (error) return replyEphemeral(interaction, `❌ ${error}`);

  const labels = parseRoleLabels(interaction.options.getString('label'), entries);
  const roles = entries.map((entry) => ({ ...entry, label: labels.get(entry.roleId) ?? entry.label }));
  const title = String(interaction.options.getString('title') ?? '').trim() || '🎭 Pick your roles';

  try {
    buildRolePanelPayload({ title, roles });
  } catch (err) {
    return replyEphemeral(interaction, `❌ ${err.message}`);
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await postRolePanel({ channel, store, title, roles, log });
  } catch (err) {
    log?.error?.(`[rolepanel] Failed to post panel: ${err?.message ?? err}`);
    return interaction.editReply('❌ I couldn\'t post the role panel. Check that I can send messages in this channel.');
  }
  return interaction.editReply(`✅ Role panel posted in <#${channel.id}> with ${roles.length} role${roles.length === 1 ? '' : 's'}.`);
}

async function handleVerifyPanel(interaction, ctx) {
  const { store, log } = ctx;
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const channel = interaction.channel;
  if (!channel || typeof channel.send !== 'function') {
    return replyEphemeral(interaction, '❌ I can\'t post in this channel.');
  }

  const role = interaction.options.getRole('role');
  if (!role) return replyEphemeral(interaction, '❌ Pick the role members get when they verify.');
  const remove = interaction.options.getRole('remove');

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  try {
    await postVerifyPanel({
      channel,
      store,
      roleId: role.id,
      unverifiedRoleId: remove?.id ?? null,
      roleName: role.name,
      log,
    });
  } catch (err) {
    log?.error?.(`[verify-panel] Failed to post panel: ${err?.message ?? err}`);
    return interaction.editReply('❌ I couldn\'t post the verification panel. Check that I can send messages in this channel.');
  }
  const extra = remove ? ` Members will also lose <@&${remove.id}>.` : '';
  return interaction.editReply(`✅ Verification panel posted in <#${channel.id}>. Members get <@&${role.id}> when they click it.${extra}`);
}

async function handleInvites(interaction, ctx) {
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const target = interaction.options.getUser?.('user') ?? interaction.user;
  const stats = inviteStats(ctx.store.state, interaction.guildId, target.id);
  if (stats.total === 0) {
    const who = target.id === interaction.user?.id ? 'You have' : `<@${target.id}> has`;
    return replyEphemeral(interaction, `📨 ${who} not invited anyone that I have seen yet.`);
  }
  const shown = stats.memberIds.slice(0, 20).map((id) => `<@${id}>`).join(', ');
  const more = stats.total > 20 ? ` and ${stats.total - 20} more` : '';
  return replyEphemeral(interaction, `📨 <@${target.id}> has invited **${stats.total}** member${stats.total === 1 ? '' : 's'}: ${shown}${more}.`);
}

async function handleAntinuke(interaction, ctx) {
  if (!interaction.guildId) return replyEphemeral(interaction, '❌ Use this command in a server.');
  const action = interaction.options.getString?.('action') ?? null;
  const threshold = interaction.options.getInteger?.('threshold') ?? null;
  const seconds = interaction.options.getInteger?.('seconds') ?? null;
  const enabled = interaction.options.getBoolean?.('enabled') ?? null;

  const current = ctx.store.state.guilds?.[interaction.guildId]?.antiNuke ?? {};
  const next = { ...current };
  if (action !== null) next.action = action;
  if (threshold !== null) next.threshold = threshold;
  if (seconds !== null) next.windowSeconds = seconds;
  if (enabled !== null) next.enabled = enabled;
  ctx.store.setGuild(interaction.guildId, { antiNuke: next });

  const settings = nukeSettings(ctx.store.state, interaction.guildId);
  if (!settings.enabled) {
    return replyEphemeral(interaction, '🛡️ Anti-nuke is **off**. Mass channel or role deletion will not be punished.');
  }
  const verb = settings.action === 'ban' ? 'banned' : settings.action === 'kick' ? 'kicked' : 'only alerted on';
  return replyEphemeral(
    interaction,
    `🛡️ Anti-nuke is **on**. A member who deletes ${settings.threshold} or more channels or roles within ${Math.round(settings.windowMs / 1000)} seconds will be ${verb}.`,
  );
}

export async function handleCommand(interaction, ctx) {
  switch (interaction.commandName) {
    case 'watch':
      return handleWatch(interaction, ctx);
    case 'unwatch':
      return handleUnwatch(interaction, ctx);
    case 'list':
      return handleList(interaction, ctx);
    case 'check':
      return handleCheck(interaction, ctx);
    case 'setchannel':
      return handleSetchannel(interaction, ctx);
    case 'setping':
      return handleSetping(interaction, ctx);
    case 'golive':
      return handleGoLive(interaction, ctx);
    case 'panel':
      return handlePanel(interaction, ctx);
    case 'setlogchannel':
      return handleSetlogchannel(interaction, ctx);
    case 'verify-panel':
      return handleVerifyPanel(interaction, ctx);
    case 'rolepanel':
      return handleRolepanel(interaction, ctx);
    case 'invites':
      return handleInvites(interaction, ctx);
    case 'antinuke':
      return handleAntinuke(interaction, ctx);
    default:
      return undefined;
  }
}
