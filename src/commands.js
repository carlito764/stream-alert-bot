import { ChannelType, InteractionContextType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { normalizeStreamerId } from './config.js';
import { watcherKey } from './util.js';
import { clearAnnouncements, nameFromUrl, postAnnouncement, postPanel, validateStreamUrl } from './checkin.js';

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
    default:
      return undefined;
  }
}
