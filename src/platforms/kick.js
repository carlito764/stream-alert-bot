const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function toIso(value) {
  if (typeof value !== 'string' || !value) return null;
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value) ? `${value.replace(' ', 'T')}Z` : value;
  const date = new Date(normalized);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function mapKickChannel(data, slug) {
  const livestream = data?.livestream;
  if (!livestream || livestream.is_live === false) return { live: false };

  const category = livestream.category?.name ?? livestream.categories?.[0]?.name ?? null;
  const thumb = typeof livestream.thumbnail === 'string' ? livestream.thumbnail : livestream.thumbnail?.url ?? null;

  return {
    live: true,
    id: String(livestream.id ?? `${slug}:${livestream.start_time ?? livestream.created_at ?? ''}`),
    title: livestream.session_title ?? '',
    game: category,
    viewers: typeof livestream.viewer_count === 'number' ? livestream.viewer_count : null,
    startedAt: toIso(livestream.start_time ?? livestream.created_at),
    thumbnailUrl: thumb,
    url: `https://kick.com/${slug}`,
    name: data?.user?.username ?? data?.slug ?? slug,
  };
}

export function createKickChecker({ fetchImpl = fetch } = {}) {
  async function fetchChannel(slug) {
    const res = await fetchImpl(`https://kick.com/api/v2/channels/${encodeURIComponent(slug)}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (res.status === 404) throw new Error(`Kick channel not found: ${slug}`);
    if (!res.ok) throw new Error(`Kick API request failed (HTTP ${res.status})`);
    return res.json();
  }

  async function check(slug) {
    return mapKickChannel(await fetchChannel(slug), slug);
  }

  async function resolveId(input) {
    const data = await fetchChannel(input);
    return String(data?.slug ?? input).toLowerCase();
  }

  return { name: 'kick', check, resolveId };
}
