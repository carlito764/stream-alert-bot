import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { DEFAULT_COLOR, PLATFORM_COLORS, PLATFORM_LABELS, truncate } from './embed.js';

export const CHECKIN_BUTTON_ID = 'livestreams:checkin';
export const NOTIFY_BUTTON_ID = 'livestreams:notify';
export const CHECKIN_MODAL_ID = 'livestreams:checkin-modal';

const PLATFORM_HOSTS = {
  twitch: ['twitch.tv'],
  kick: ['kick.com'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
};

const RESERVED_SEGMENTS = new Set(['watch', 'shorts', 'live', 'video', 'videos', 'directory', 'search', 'channel', 'c', 'user']);

export const NOTIFY_HELP = [
  '🔔 **Get notified when someone goes live:**',
  'Right-click (or long-press) this channel, open **Notification Settings**, and choose **All Messages**.',
  'Then every stream announcement posted here will ping you.',
].join('\n');

export function detectPlatform(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  for (const [platform, domains] of Object.entries(PLATFORM_HOSTS)) {
    if (domains.some((domain) => host === domain || host.endsWith(`.${domain}`))) return platform;
  }
  return null;
}

export function validateStreamUrl(raw) {
  let value = String(raw ?? '').trim();
  if (!value) throw new Error('Paste your stream URL first.');
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = `https://${value}`;

  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error('That does not look like a link. Paste your full stream URL, e.g. https://twitch.tv/yourname');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Your link needs to start with https://');
  }
  if (parsed.href.length > 2000) throw new Error('That link is too long.');

  const platform = detectPlatform(parsed.href);
  if (!platform) {
    throw new Error('That link is not Twitch, Kick, YouTube, or TikTok. Paste your channel or stream URL from one of those.');
  }
  return { url: parsed.href, platform };
}

export function nameFromUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const segments = parsed.pathname.split('/').filter(Boolean);
  const first = segments[0] ? decodeURIComponent(segments[0]) : '';
  if (!first || RESERVED_SEGMENTS.has(first.toLowerCase())) return null;
  return first;
}

export function buildAnnouncementEmbed({ url, platform, name, title, avatarUrl, now = new Date() }) {
  const label = PLATFORM_LABELS[platform] ?? 'Stream';
  const embed = {
    color: PLATFORM_COLORS[platform] ?? DEFAULT_COLOR,
    title: truncate(`🔴 ${name || 'Someone'} is live on ${label}`, 256),
    url,
    footer: { text: `Live announcement • ${label}` },
    timestamp: now.toISOString(),
  };
  if (title) embed.description = truncate(title, 4096);
  if (avatarUrl) embed.thumbnail = { url: avatarUrl };
  return embed;
}

export function buildPanelPayload() {
  const embed = {
    color: DEFAULT_COLOR,
    title: '📺 Live streams',
    description: [
      '**This is where streams get announced.**',
      'When you are about to go live, check in and add your stream URL — your link gets posted right here, so nobody has to go looking for it. There is only ever one announcement up, and it is the current one.',
      '',
      "**🔴 I'm going live** — before you start, click the button below and paste your stream URL. It replaces the previous announcement.",
    ].join('\n'),
  };
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(CHECKIN_BUTTON_ID)
      .setLabel("I'm going live")
      .setEmoji('🔴')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(NOTIFY_BUTTON_ID)
      .setLabel('How do I get notified?')
      .setEmoji('🔔')
      .setStyle(ButtonStyle.Secondary),
  );
  return { embeds: [embed], components: [row] };
}

export function buildCheckinModal() {
  const urlInput = new TextInputBuilder()
    .setCustomId('url')
    .setLabel('Stream URL')
    .setPlaceholder('https://twitch.tv/yourname')
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(500);
  const titleInput = new TextInputBuilder()
    .setCustomId('title')
    .setLabel('Stream title (optional)')
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(200);
  return new ModalBuilder()
    .setCustomId(CHECKIN_MODAL_ID)
    .setTitle("I'm going live")
    .addComponents(new ActionRowBuilder().addComponents(urlInput), new ActionRowBuilder().addComponents(titleInput));
}

export async function postPanel({ channel, store, log = console }) {
  const payload = buildPanelPayload();
  const prevId = store.state.panels?.[channel.id];
  if (prevId) {
    try {
      const existing = await channel.messages.fetch(prevId);
      await existing.edit(payload);
      return existing;
    } catch {
      // The old panel is gone; post a fresh one below.
    }
  }
  const message = await channel.send(payload);
  store.setPanel(channel.id, message.id);
  return message;
}

export async function postAnnouncement({
  channel,
  store,
  url,
  platform,
  name,
  title = null,
  avatarUrl = null,
  userId = null,
  now = new Date(),
  log = console,
}) {
  const prev = store.state.announcements?.[channel.id];
  if (prev?.messageId) {
    try {
      const old = await channel.messages.fetch(prev.messageId);
      await old.delete();
    } catch (err) {
      log.warn?.(`[checkin] Could not remove previous announcement ${prev.messageId}: ${err?.message ?? err}`);
    }
  }
  const embed = buildAnnouncementEmbed({ url, platform, name, title, avatarUrl, now });
  const message = await channel.send({ embeds: [embed] });
  store.setAnnouncement(channel.id, {
    messageId: message.id,
    url,
    platform,
    title,
    name,
    userId,
    postedAt: now.toISOString(),
  });
  return message;
}

export async function clearAnnouncement({ channel, store, log = console }) {
  const prev = store.state.announcements?.[channel.id];
  if (!prev) return false;
  try {
    const old = await channel.messages.fetch(prev.messageId);
    await old.delete();
  } catch (err) {
    log.warn?.(`[checkin] Could not remove announcement ${prev.messageId}: ${err?.message ?? err}`);
  }
  store.clearAnnouncement(channel.id);
  return true;
}

function displayInfo(interaction) {
  const member = interaction.member;
  const user = interaction.user;
  const name = member?.displayName ?? user?.globalName ?? user?.username ?? 'Streamer';
  const avatarUrl = (member?.displayAvatarURL ? member.displayAvatarURL() : user?.displayAvatarURL?.()) ?? null;
  return { name, avatarUrl, userId: user?.id ?? null };
}

async function handleCheckinModal(interaction, { store, log = console }) {
  let parsed;
  try {
    parsed = validateStreamUrl(interaction.fields.getTextInputValue('url'));
  } catch (err) {
    return interaction.reply({ content: `❌ ${err.message}`, flags: MessageFlags.Ephemeral });
  }

  const title = String(interaction.fields.getTextInputValue('title') ?? '').trim() || null;
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const channel = interaction.channel ?? (await interaction.client?.channels?.fetch(interaction.channelId));
  if (!channel || typeof channel.send !== 'function') {
    return interaction.editReply('❌ I can\'t post in this channel. Ask an admin to check my permissions.');
  }

  try {
    await postAnnouncement({ channel, store, ...parsed, title, ...displayInfo(interaction), log });
  } catch (err) {
    log.error?.(`[checkin] Failed to post announcement: ${err?.message ?? err}`);
    return interaction.editReply('❌ I couldn\'t post the announcement. Check that I can send messages in this channel.');
  }
  return interaction.editReply(`✅ You're live in <#${channel.id}> — your stream link is posted. It replaced the previous announcement.`);
}

export async function handleComponent(interaction, ctx) {
  if (interaction.customId === CHECKIN_BUTTON_ID) {
    await interaction.showModal(buildCheckinModal());
    return true;
  }
  if (interaction.customId === NOTIFY_BUTTON_ID) {
    await interaction.reply({ content: NOTIFY_HELP, flags: MessageFlags.Ephemeral });
    return true;
  }
  if (interaction.customId === CHECKIN_MODAL_ID) {
    await handleCheckinModal(interaction, ctx);
    return true;
  }
  return false;
}
