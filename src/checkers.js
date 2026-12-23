import { createTwitchChecker } from './platforms/twitch.js';
import { createKickChecker } from './platforms/kick.js';
import { createYouTubeChecker } from './platforms/youtube.js';
import { createTikTokChecker } from './platforms/tiktok.js';

export function buildCheckers(config, { fetchImpl = fetch, tiktokConnectionFactory } = {}) {
  const checkers = {
    kick: createKickChecker({ fetchImpl }),
    tiktok: createTikTokChecker({
      apiKey: config.tiktok?.apiKey ?? null,
      ...(tiktokConnectionFactory ? { connectionFactory: tiktokConnectionFactory } : {}),
    }),
  };
  if (config.twitch) checkers.twitch = createTwitchChecker({ ...config.twitch, fetchImpl });
  if (config.youtube) checkers.youtube = createYouTubeChecker({ ...config.youtube, fetchImpl });
  return checkers;
}
