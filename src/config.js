import { existsSync } from 'node:fs';

export const PLATFORMS = ['twitch', 'kick', 'youtube', 'tiktok'];

export function loadEnvFile(path = '.env') {
  if (existsSync(path)) process.loadEnvFile(path);
}

/**
 * Cleans up user input into a canonical streamer id for a platform.
 * Twitch / Kick / TikTok ids are lowercase; YouTube keeps channel ids case-sensitive
 * and returns handles as "@handle".
 */
export function normalizeStreamerId(platform, raw) {
  if (!PLATFORMS.includes(platform)) throw new Error(`Unknown platform: ${platform}`);
  let id = String(raw ?? '').trim();

  if (platform === 'youtube') {
    const match = id.match(/^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(?:channel\/([^/?#]+)|(@[^/?#]+))/i);
    if (match) id = match[1] ?? match[2];
    id = id.trim();
    if (/^UC[\w-]+$/.test(id)) return id;
    id = id.replace(/^@+/, '');
    if (!id) throw new Error('Streamer name cannot be empty');
    return `@${id}`;
  }

  if (platform === 'twitch') {
    id = id.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\//i, '').split(/[/?#]/)[0];
  } else if (platform === 'kick') {
    id = id.replace(/^(?:https?:\/\/)?(?:www\.)?kick\.com\//i, '').split(/[/?#]/)[0];
  } else if (platform === 'tiktok') {
    id = id.replace(/^(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@?/i, '').split(/[/?#]/)[0];
  }

  id = id.replace(/^@+/, '').trim();
  if (!id) throw new Error('Streamer name cannot be empty');
  return id.toLowerCase();
}

/** Parses "twitch:shroud, kick:xqc, youtube:UC..., tiktok:@user" into a deduped watcher list. */
export function parseStreamers(value) {
  const out = [];
  const seen = new Set();
  for (const part of String(value ?? '').split(',')) {
    const item = part.trim();
    if (!item) continue;
    const sep = item.indexOf(':');
    if (sep === -1) throw new Error(`Invalid streamer entry "${item}" (expected platform:name)`);
    const platform = item.slice(0, sep).trim().toLowerCase();
    const raw = item.slice(sep + 1).trim();
    const id = normalizeStreamerId(platform, raw);
    const key = `${platform}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ platform, id });
  }
  return out;
}

export function loadConfig(env = process.env) {
  const discordToken = String(env.DISCORD_TOKEN ?? '').trim();
  if (!discordToken) throw new Error('DISCORD_TOKEN is required');

  const pollSeconds = env.POLL_INTERVAL_SECONDS ? Number(env.POLL_INTERVAL_SECONDS) : 60;
  if (!Number.isFinite(pollSeconds) || pollSeconds < 10) {
    throw new Error('POLL_INTERVAL_SECONDS must be a number of at least 10');
  }

  const twitchClientId = String(env.TWITCH_CLIENT_ID ?? '').trim();
  const twitchClientSecret = String(env.TWITCH_CLIENT_SECRET ?? '').trim();
  const youtubeApiKey = String(env.YOUTUBE_API_KEY ?? '').trim();

  return {
    discordToken,
    clientId: String(env.DISCORD_CLIENT_ID ?? '').trim() || null,
    guildId: String(env.GUILD_ID ?? '').trim() || null,
    alertChannelId: String(env.ALERT_CHANNEL_ID ?? '').trim() || null,
    pingRoleId: String(env.PING_ROLE_ID ?? '').trim() || null,
    logChannelId: String(env.LOG_CHANNEL_ID ?? '').trim() || null,
    pollIntervalMs: pollSeconds * 1000,
    dataDir: String(env.DATA_DIR ?? '').trim() || './data',
    port: env.PORT ? Number(env.PORT) : null,
    streamers: parseStreamers(env.STREAMERS),
    twitch: twitchClientId && twitchClientSecret ? { clientId: twitchClientId, clientSecret: twitchClientSecret } : null,
    youtube: youtubeApiKey ? { apiKey: youtubeApiKey } : null,
    tiktok: { apiKey: String(env.TIKTOK_SIGN_API_KEY ?? '').trim() || null },
  };
}
