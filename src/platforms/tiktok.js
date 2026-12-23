async function defaultConnectionFactory(uniqueId, options) {
  const { TikTokLiveConnection } = await import('tiktok-live-connector');
  return new TikTokLiveConnection(uniqueId, { ...options, fetchRoomInfoOnConnect: false });
}

export function mapTikTokLive(roomInfo, username) {
  const info = roomInfo ?? {};
  const cover = info.cover?.url_list?.[0] ?? null;
  const viewersRaw = info.user_count ?? info.stats?.total_user ?? null;
  const viewers = viewersRaw != null && Number.isFinite(Number(viewersRaw)) ? Number(viewersRaw) : null;

  const startRaw = info.start_time || info.create_time || null;
  let startedAt = null;
  if (startRaw) {
    const date = new Date(Number(startRaw) * 1000);
    if (!Number.isNaN(date.getTime()) && date.getFullYear() > 2000) startedAt = date.toISOString();
  }

  const roomId = info.id_str ?? info.id ?? username;
  return {
    live: true,
    id: `${roomId}:${startRaw ?? ''}`,
    title: info.title ?? '',
    game: null,
    viewers,
    startedAt,
    thumbnailUrl: cover,
    url: `https://www.tiktok.com/@${username}/live`,
    name: info.owner?.nickname ?? username,
  };
}

export function createTikTokChecker({ apiKey = null, connectionFactory = defaultConnectionFactory } = {}) {
  async function check(username) {
    const connection = await connectionFactory(username, apiKey ? { apiKey } : {});
    let live;
    try {
      live = await connection.fetchIsLive(username);
    } catch (err) {
      throw new Error(`TikTok check failed for ${username}: ${err?.message ?? err}`);
    }
    if (!live) return { live: false };

    let roomInfo = null;
    try {
      roomInfo = await connection.fetchRoomInfo();
    } catch {
      // Room info is only enrichment; the alert still fires without it.
    }
    return mapTikTokLive(roomInfo, username);
  }

  async function resolveId(input) {
    return input;
  }

  return { name: 'tiktok', check, resolveId };
}
