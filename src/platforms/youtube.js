const API = 'https://www.googleapis.com/youtube/v3';

export function isYouTubeLive(video) {
  const details = video?.liveStreamingDetails;
  return Boolean(details?.actualStartTime) && !details?.actualEndTime;
}

export function mapYouTubeVideo(video, channelId, fallbackName) {
  if (!isYouTubeLive(video)) return { live: false };
  const snippet = video.snippet ?? {};
  const details = video.liveStreamingDetails;
  const viewers = details.concurrentViewers != null ? Number(details.concurrentViewers) : null;

  return {
    live: true,
    id: video.id,
    title: snippet.title ?? '',
    game: null,
    viewers: Number.isFinite(viewers) ? viewers : null,
    startedAt: details.actualStartTime,
    thumbnailUrl: snippet.thumbnails?.high?.url ?? snippet.thumbnails?.medium?.url ?? snippet.thumbnails?.default?.url ?? null,
    url: `https://www.youtube.com/watch?v=${video.id}`,
    name: snippet.channelTitle ?? fallbackName ?? channelId,
  };
}

export function createYouTubeChecker({ apiKey, fetchImpl = fetch }) {
  const uploadsPlaylists = new Map(); // channelId -> uploads playlist id
  const channelNames = new Map(); // channelId -> channel title

  async function api(path, params) {
    const url = new URL(API + path);
    url.searchParams.set('key', apiKey);
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
    const res = await fetchImpl(url);
    if (!res.ok) {
      let detail = '';
      try {
        const body = await res.json();
        if (body?.error?.message) detail = `: ${body.error.message}`;
      } catch {
        // ignore unparseable error bodies
      }
      throw new Error(`YouTube API ${path} failed (HTTP ${res.status})${detail}`);
    }
    return res.json();
  }

  async function resolveId(input) {
    if (/^UC[\w-]+$/.test(input)) {
      const data = await api('/channels', { part: 'id', id: input });
      if (!data.items?.length) throw new Error(`YouTube channel not found: ${input}`);
      return data.items[0].id;
    }
    const handle = input.replace(/^@/, '');
    const data = await api('/channels', { part: 'id', forHandle: handle });
    const id = data.items?.[0]?.id;
    if (!id) throw new Error(`YouTube channel not found: ${input}`);
    return id;
  }

  async function getUploadsPlaylist(channelId) {
    const cached = uploadsPlaylists.get(channelId);
    if (cached) return cached;
    const data = await api('/channels', { part: 'contentDetails,snippet', id: channelId });
    const channel = data.items?.[0];
    const playlistId = channel?.contentDetails?.relatedPlaylists?.uploads;
    if (!playlistId) throw new Error(`YouTube channel not found or has no uploads: ${channelId}`);
    uploadsPlaylists.set(channelId, playlistId);
    channelNames.set(channelId, channel.snippet?.title ?? channelId);
    return playlistId;
  }

  async function check(channelId) {
    const playlistId = await getUploadsPlaylist(channelId);
    const items = await api('/playlistItems', { part: 'contentDetails', playlistId, maxResults: '5' });
    const ids = (items.items ?? []).map((item) => item.contentDetails?.videoId).filter(Boolean);
    if (ids.length === 0) return { live: false };

    const videos = await api('/videos', { part: 'snippet,liveStreamingDetails', id: ids.join(',') });
    const liveVideo = (videos.items ?? []).find((video) => isYouTubeLive(video));
    if (!liveVideo) return { live: false };
    return mapYouTubeVideo(liveVideo, channelId, channelNames.get(channelId));
  }

  return { name: 'youtube', check, resolveId };
}
