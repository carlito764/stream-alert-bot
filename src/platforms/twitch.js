const TOKEN_URL = 'https://id.twitch.tv/oauth2/token';
const HELIX = 'https://api.twitch.tv/helix';

export function mapTwitchStream(stream, login) {
  if (!stream) return { live: false };
  return {
    live: true,
    id: String(stream.id),
    title: stream.title ?? '',
    game: stream.game_name || null,
    viewers: typeof stream.viewer_count === 'number' ? stream.viewer_count : null,
    startedAt: stream.started_at ?? null,
    thumbnailUrl: stream.thumbnail_url ? stream.thumbnail_url.replace('{width}x{height}', '1280x720') : null,
    url: `https://www.twitch.tv/${login}`,
    name: stream.user_name || login,
  };
}

export function createTwitchChecker({ clientId, clientSecret, fetchImpl = fetch }) {
  let token = null;
  let tokenExpiresAt = 0;
  const users = new Map(); // login -> { id, login }

  async function fetchToken() {
    const body = new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' });
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!res.ok) throw new Error(`Twitch token request failed (HTTP ${res.status})`);
    const data = await res.json();
    token = data.access_token;
    tokenExpiresAt = Date.now() + Math.max(0, Number(data.expires_in ?? 3600) - 60) * 1000;
    return token;
  }

  async function getToken() {
    if (!token || Date.now() >= tokenExpiresAt) await fetchToken();
    return token;
  }

  async function helix(path, params, retried = false) {
    const url = new URL(HELIX + path);
    for (const [key, value] of Object.entries(params ?? {})) url.searchParams.set(key, value);
    const res = await fetchImpl(url, {
      headers: { 'Client-Id': clientId, Authorization: `Bearer ${await getToken()}` },
    });
    if (res.status === 401 && !retried) {
      token = null;
      return helix(path, params, true);
    }
    if (!res.ok) throw new Error(`Twitch API ${path} failed (HTTP ${res.status})`);
    return res.json();
  }

  async function resolveUser(login) {
    const cached = users.get(login);
    if (cached) return cached;
    const data = await helix('/users', { login });
    const user = data.data?.[0];
    if (!user) throw new Error(`Twitch user not found: ${login}`);
    const entry = { id: user.id, login: user.login ?? login };
    users.set(login, entry);
    return entry;
  }

  async function check(login) {
    const user = await resolveUser(login);
    const data = await helix('/streams', { user_id: user.id });
    return mapTwitchStream(data.data?.[0], user.login);
  }

  async function resolveId(input) {
    return (await resolveUser(input)).login;
  }

  return { name: 'twitch', check, resolveId };
}
