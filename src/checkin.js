import { fileURLToPath } from 'node:url';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, ModalBuilder, TextInputBuilder, TextInputStyle } from 'discord.js';
import { DEFAULT_COLOR, PLATFORM_COLORS, PLATFORM_LABELS, truncate } from './embed.js';

export const CHECKIN_BUTTON_ID = 'livestreams:checkin';
export const LIVE_NOW_BUTTON_ID = 'livestreams:live-now';
export const NOTIFY_BUTTON_ID = 'livestreams:notify';
export const CHECKIN_MODAL_ID = 'livestreams:checkin-modal';

export const PANEL_COLOR = 0x00ff66;
export const PANEL_BANNER_NAME = 'banner.jpg';
export const PANEL_BANNER_FILE = fileURLToPath(new URL('../assets/banner.jpg', import.meta.url));
export const JOIN_URL = 'https://discord.gg/2wkAv3MhX';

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

export const NOBODY_LIVE = "⚪ Nobody from our team is live right now. Be the first — click **🔴 I'm going live**!";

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

/** One key per streamer per platform, so two streamers can be announced at the same time. */
export function streamKey({ platform, url, name }) {
  const handle = String(name ?? '').trim().toLowerCase();
  if (handle) return `${platform}:${handle}`;
  const bare = String(url ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
  return `${platform}:url:${bare}`;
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
    color: PANEL_COLOR,
    title: '⚡ ZERO TRACE • LIVE STREAMS',
    description: [
      '**STAY CONNECTED.**',
      '',
      'This is where streams get announced. When you are about to go live, check in and add your stream URL — your link gets posted right here, so nobody has to go looking for it. Several streamers can be live at the same time; each one gets their own announcement.',
    ].join('\n'),
    fields: [
      { name: '🔴 GOING LIVE?', value: "Click **I'm going live** and drop your stream link. Checking in again updates your announcement.", inline: true },
      { name: "📡 WHO'S STREAMING", value: "Click **Who's live now** to see everyone from our team who is live.", inline: true },
      { name: '🔔 STAY IN THE LOOP', value: 'Click **How do I get notified?** to turn on channel notifications.', inline: true },
    ],
    image: { url: `attachment://${PANEL_BANNER_NAME}` },
    footer: { text: 'ZERO TRACE • STAY CONNECTED' },
  };
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(CHECKIN_BUTTON_ID)
      .setLabel("I'm going live")
      .setEmoji('🔴')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId(LIVE_NOW_BUTTON_ID)
      .setLabel("Who's live now")
      .setEmoji('📡')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(NOTIFY_BUTTON_ID)
      .setLabel('How do I get notified?')
      .setEmoji('🔔')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setLabel('Join ZERO TRACE')
      .setEmoji('💚')
      .setStyle(ButtonStyle.Link)
      .setURL(JOIN_URL),
  );
  return {
    embeds: [embed],
    components: [row],
    files: [{ attachment: PANEL_BANNER_FILE, name: PANEL_BANNER_NAME }],
  };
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

/** The streamers who have checked in for this channel (our own team, not the /watch list). */
export function collectLiveNow(state, channelId) {
  return Object.values(state.announcements?.[channelId] ?? {});
}

export function buildLiveNowEmbed({ announcements = [], now = new Date() }) {
  if (announcements.length === 0) return null;
  const lines = announcements.map((a) => {
    const label = PLATFORM_LABELS[a.platform] ?? 'Stream';
    const name = a.name || nameFromUrl(a.url) || 'Streamer';
    const title = a.title ? ` — ${a.title}` : '';
    return `🔴 **[${name}](${a.url})** — ${label}${title}`;
  });
  const embed = {
    color: PANEL_COLOR,
    title: "📡 Who's live right now",
    description: truncate(lines.join('\n'), 4096),
    footer: { text: `${announcements.length} live now` },
    timestamp: now.toISOString(),
  };
  return embed;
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
  const key = streamKey({ platform, url, name: nameFromUrl(url) ?? name });
  const prev = store.state.announcements?.[channel.id]?.[key];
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
  store.setAnnouncement(channel.id, key, {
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

export async function removeAnnouncement({ channel, store, key, log = console }) {
  const prev = store.state.announcements?.[channel.id]?.[key];
  if (!prev) return false;
  try {
    const old = await channel.messages.fetch(prev.messageId);
    await old.delete();
  } catch (err) {
    log.warn?.(`[checkin] Could not remove announcement ${prev.messageId}: ${err?.message ?? err}`);
  }
  store.clearAnnouncement(channel.id, key);
  return true;
}

export async function clearAnnouncements({ channel, store, log = console }) {
  const entries = Object.entries(store.state.announcements?.[channel.id] ?? {});
  let removed = 0;
  for (const [key, prev] of entries) {
    try {
      const old = await channel.messages.fetch(prev.messageId);
      await old.delete();
    } catch (err) {
      log.warn?.(`[checkin] Could not remove announcement ${prev.messageId}: ${err?.message ?? err}`);
    }
    store.clearAnnouncement(channel.id, key);
    removed += 1;
  }
  return removed;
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

  const info = displayInfo(interaction);
  try {
    await postAnnouncement({
      channel,
      store,
      ...parsed,
      title,
      ...info,
      log,
    });
  } catch (err) {
    log.error?.(`[checkin] Failed to post announcement: ${err?.message ?? err}`);
    return interaction.editReply('❌ I couldn\'t post the announcement. Check that I can send messages in this channel.');
  }
  return interaction.editReply(`✅ You're live in <#${channel.id}> — your stream link is posted. Other streamers can check in too.`);
}

export async function handleComponent(interaction, ctx) {
  const { store, log = console } = ctx;
  if (interaction.customId === CHECKIN_BUTTON_ID) {
    await interaction.showModal(buildCheckinModal());
    return true;
  }
  if (interaction.customId === LIVE_NOW_BUTTON_ID) {
    const announcements = collectLiveNow(store.state, interaction.channelId ?? interaction.channel?.id);
    const embed = buildLiveNowEmbed({ announcements });
    if (!embed) {
      await interaction.reply({ content: NOBODY_LIVE, flags: MessageFlags.Ephemeral });
      return true;
    }
    await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
    return true;
  }
  if (interaction.customId === NOTIFY_BUTTON_ID) {
    await interaction.reply({ content: NOTIFY_HELP, flags: MessageFlags.Ephemeral });
    return true;
  }
  if (interaction.customId === CHECKIN_MODAL_ID) {
    await handleCheckinModal(interaction, { store, log });
    return true;
  }
  return false;
}
