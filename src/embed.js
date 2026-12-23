export const PLATFORM_LABELS = { twitch: 'Twitch', kick: 'Kick', youtube: 'YouTube', tiktok: 'TikTok' };
export const PLATFORM_COLORS = { twitch: 0x9146ff, kick: 0x53fc18, youtube: 0xff0000, tiktok: 0xfe2c55 };
export const DEFAULT_COLOR = 0x5865f2;

export function truncate(text, max) {
  const s = String(text ?? '');
  if (s.length <= max) return s;
  return `${s.slice(0, max - 1)}…`;
}

export function buildLiveEmbed(platform, info) {
  const label = PLATFORM_LABELS[platform] ?? platform;
  const embed = {
    color: PLATFORM_COLORS[platform] ?? DEFAULT_COLOR,
    title: truncate(`🔴 ${info.name || 'Streamer'} is live on ${label}`, 256),
    url: info.url,
    footer: { text: `Live alert • ${label}` },
  };

  if (info.title) embed.description = truncate(info.title, 4096);

  const fields = [];
  if (info.game) fields.push({ name: 'Category', value: truncate(info.game, 1024), inline: true });
  if (typeof info.viewers === 'number' && Number.isFinite(info.viewers)) {
    fields.push({ name: 'Viewers', value: info.viewers.toLocaleString('en-US'), inline: true });
  }
  if (fields.length > 0) embed.fields = fields;

  if (info.startedAt) {
    const date = new Date(info.startedAt);
    if (!Number.isNaN(date.getTime())) embed.timestamp = date.toISOString();
  }
  if (info.thumbnailUrl) embed.image = { url: info.thumbnailUrl };

  return embed;
}
