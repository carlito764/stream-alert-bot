import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTwitchChecker, mapTwitchStream } from '../src/platforms/twitch.js';
import { createKickChecker, mapKickChannel } from '../src/platforms/kick.js';
import { createYouTubeChecker, mapYouTubeVideo, isYouTubeLive } from '../src/platforms/youtube.js';
import { createTikTokChecker, mapTikTokLive } from '../src/platforms/tiktok.js';

function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = String(url);
    const method = (init.method ?? 'GET').toUpperCase();
    calls.push({ url: u, method, headers: init.headers ?? {}, body: init.body });
    const route = routes.find((r) => r.match(u, method, init));
    if (!route) throw new Error(`Unexpected fetch: ${method} ${u}`);
    const out = route.respond(u, init);
    const status = out.status ?? 200;
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => out.body,
      text: async () => (typeof out.body === 'string' ? out.body : JSON.stringify(out.body)),
    };
  };
  fn.calls = calls;
  return fn;
}

// ---------------------------------------------------------------- Twitch

const twitchStream = {
  id: 's1',
  user_name: 'shroud',
  title: 'Ranked grind',
  game_name: 'Valorant',
  viewer_count: 1234,
  started_at: '2026-01-01T00:00:00Z',
  thumbnail_url: 'https://img/{width}x{height}.jpg',
};

function twitchRoutes({ streams = () => ({ body: { data: [twitchStream] } }), users = () => ({ body: { data: [{ id: '100', login: 'shroud', display_name: 'shroud' }] } }) } = {}) {
  return [
    { match: (u, m) => u.startsWith('https://id.twitch.tv/oauth2/token') && m === 'POST', respond: () => ({ body: { access_token: 'tok-1', expires_in: 3600 } }) },
    { match: (u) => u.startsWith('https://api.twitch.tv/helix/users'), respond: users },
    { match: (u) => u.startsWith('https://api.twitch.tv/helix/streams'), respond: streams },
  ];
}

test('twitch: maps a live stream and sends the right auth', async () => {
  const fetchImpl = mockFetch(twitchRoutes());
  const twitch = createTwitchChecker({ clientId: 'cid', clientSecret: 'csec', fetchImpl });
  const info = await twitch.check('shroud');
  assert.deepEqual(info, {
    live: true,
    id: 's1',
    title: 'Ranked grind',
    game: 'Valorant',
    viewers: 1234,
    startedAt: '2026-01-01T00:00:00Z',
    thumbnailUrl: 'https://img/1280x720.jpg',
    url: 'https://www.twitch.tv/shroud',
    name: 'shroud',
  });
  const tokenCall = fetchImpl.calls.find((c) => c.url.includes('/oauth2/token'));
  assert.ok(tokenCall.body instanceof URLSearchParams);
  assert.equal(tokenCall.body.get('grant_type'), 'client_credentials');
  assert.equal(tokenCall.body.get('client_id'), 'cid');
  assert.equal(tokenCall.body.get('client_secret'), 'csec');
  const streamCall = fetchImpl.calls.find((c) => c.url.includes('/helix/streams'));
  assert.equal(streamCall.headers['Client-Id'], 'cid');
  assert.equal(streamCall.headers.Authorization, 'Bearer tok-1');
  assert.ok(streamCall.url.includes('user_id=100'));
});

test('twitch: returns offline when the streams list is empty', async () => {
  const fetchImpl = mockFetch(twitchRoutes({ streams: () => ({ body: { data: [] } }) }));
  const twitch = createTwitchChecker({ clientId: 'cid', clientSecret: 'csec', fetchImpl });
  assert.deepEqual(await twitch.check('shroud'), { live: false });
});

test('twitch: caches the app token and resolved user id between checks', async () => {
  const fetchImpl = mockFetch(twitchRoutes());
  const twitch = createTwitchChecker({ clientId: 'cid', clientSecret: 'csec', fetchImpl });
  await twitch.check('shroud');
  await twitch.check('shroud');
  const count = (part) => fetchImpl.calls.filter((c) => c.url.includes(part)).length;
  assert.equal(count('/oauth2/token'), 1);
  assert.equal(count('/helix/users'), 1);
  assert.equal(count('/helix/streams'), 2);
});

test('twitch: refreshes the token and retries once on 401', async () => {
  let streamCalls = 0;
  const fetchImpl = mockFetch(twitchRoutes({
    streams: () => {
      streamCalls += 1;
      return streamCalls === 1 ? { status: 401, body: {} } : { body: { data: [twitchStream] } };
    },
  }));
  const twitch = createTwitchChecker({ clientId: 'cid', clientSecret: 'csec', fetchImpl });
  const info = await twitch.check('shroud');
  assert.equal(info.live, true);
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('/oauth2/token')).length, 2);
});

test('twitch: throws a clear error for unknown users', async () => {
  const fetchImpl = mockFetch(twitchRoutes({ users: () => ({ body: { data: [] } }) }));
  const twitch = createTwitchChecker({ clientId: 'cid', clientSecret: 'csec', fetchImpl });
  await assert.rejects(() => twitch.check('nobody'), /Twitch user not found: nobody/);
});

test('twitch: throws when the token request fails', async () => {
  const fetchImpl = mockFetch([{ match: () => true, respond: () => ({ status: 400, body: {} }) }]);
  const twitch = createTwitchChecker({ clientId: 'bad', clientSecret: 'bad', fetchImpl });
  await assert.rejects(() => twitch.check('shroud'), /Twitch token request failed \(HTTP 400\)/);
});

test('twitch: resolveId returns the canonical lowercase login', async () => {
  const fetchImpl = mockFetch(twitchRoutes({
    users: () => ({ body: { data: [{ id: '100', login: 'shroud', display_name: 'Shroud' }] } }),
  }));
  const twitch = createTwitchChecker({ clientId: 'cid', clientSecret: 'csec', fetchImpl });
  assert.equal(await twitch.resolveId('Shroud'), 'shroud');
});

test('twitch: mapTwitchStream handles missing fields', () => {
  const info = mapTwitchStream({ id: 5, user_name: 'x' }, 'x');
  assert.equal(info.id, '5');
  assert.equal(info.game, null);
  assert.equal(info.viewers, null);
  assert.equal(info.thumbnailUrl, null);
  assert.equal(info.title, '');
});

// ---------------------------------------------------------------- Kick

const kickLive = {
  id: 668,
  slug: 'xqc',
  user: { username: 'xQc' },
  livestream: {
    id: 9001,
    session_title: 'Just chatting',
    is_live: true,
    viewer_count: 25000,
    start_time: '2026-01-02 03:04:05',
    thumbnail: 'https://img/kick.jpg',
    categories: [{ id: 1, name: 'Just Chatting' }],
  },
};

test('kick: maps a live channel', () => {
  assert.deepEqual(mapKickChannel(kickLive, 'xqc'), {
    live: true,
    id: '9001',
    title: 'Just chatting',
    game: 'Just Chatting',
    viewers: 25000,
    startedAt: '2026-01-02T03:04:05.000Z',
    thumbnailUrl: 'https://img/kick.jpg',
    url: 'https://kick.com/xqc',
    name: 'xQc',
  });
});

test('kick: accepts an object thumbnail and a missing category', () => {
  const info = mapKickChannel({ ...kickLive, livestream: { ...kickLive.livestream, thumbnail: { url: 'https://img/kick2.jpg' }, categories: [] } }, 'xqc');
  assert.equal(info.thumbnailUrl, 'https://img/kick2.jpg');
  assert.equal(info.game, null);
});

test('kick: offline when livestream is null or is_live is false', () => {
  assert.deepEqual(mapKickChannel({ ...kickLive, livestream: null }, 'xqc'), { live: false });
  assert.deepEqual(mapKickChannel({ ...kickLive, livestream: { ...kickLive.livestream, is_live: false } }, 'xqc'), { live: false });
});

test('kick: check calls the public channel endpoint', async () => {
  const fetchImpl = mockFetch([{ match: (u) => u === 'https://kick.com/api/v2/channels/xqc', respond: () => ({ body: kickLive }) }]);
  const kick = createKickChecker({ fetchImpl });
  const info = await kick.check('xqc');
  assert.equal(info.live, true);
  assert.equal(info.url, 'https://kick.com/xqc');
  assert.ok(fetchImpl.calls[0].headers['User-Agent']);
});

test('kick: clear errors for 404 and other failures', async () => {
  const notFound = createKickChecker({ fetchImpl: mockFetch([{ match: () => true, respond: () => ({ status: 404, body: {} }) }]) });
  await assert.rejects(() => notFound.check('ghost'), /Kick channel not found: ghost/);
  const broken = createKickChecker({ fetchImpl: mockFetch([{ match: () => true, respond: () => ({ status: 500, body: {} }) }]) });
  await assert.rejects(() => broken.check('xqc'), /Kick API request failed \(HTTP 500\)/);
});

test('kick: resolveId returns the canonical slug', async () => {
  const fetchImpl = mockFetch([{ match: () => true, respond: () => ({ body: { ...kickLive, slug: 'xqc' } }) }]);
  const kick = createKickChecker({ fetchImpl });
  assert.equal(await kick.resolveId('XQC'), 'xqc');
});

// ---------------------------------------------------------------- YouTube

const YT_CHANNEL_ID = 'UCchannel1234567890abcd';

function ytRoutes({ videos = [], channel = { id: YT_CHANNEL_ID, title: 'Cool Channel', uploads: 'UUuploads' } } = {}) {
  return [
    { match: (u) => u.includes('/channels?') && u.includes('forHandle='), respond: () => ({ body: { items: [{ id: channel.id }] } }) },
    { match: (u) => u.includes('/channels?') && u.includes('part=id&id='), respond: () => ({ body: { items: [{ id: channel.id }] } }) },
    { match: (u) => u.includes('/channels?') && u.includes('contentDetails'), respond: () => ({ body: { items: [{ id: channel.id, snippet: { title: channel.title }, contentDetails: { relatedPlaylists: { uploads: channel.uploads } } }] } }) },
    { match: (u) => u.includes('/playlistItems?'), respond: () => ({ body: { items: [{ contentDetails: { videoId: 'vid1' } }, { contentDetails: { videoId: 'vid2' } }] } }) },
    { match: (u) => u.includes('/videos?'), respond: () => ({ body: { items: videos } }) },
  ];
}

const ytLive = {
  id: 'vid1',
  snippet: { title: 'LIVE NOW', channelTitle: 'Cool Channel', thumbnails: { high: { url: 'https://i.ytimg.com/vi/vid1/hq.jpg' } } },
  liveStreamingDetails: { actualStartTime: '2026-01-01T10:00:00Z', concurrentViewers: '4321' },
};
const ytEnded = {
  id: 'vid2',
  snippet: { title: 'old', channelTitle: 'Cool Channel' },
  liveStreamingDetails: { actualStartTime: '2026-01-01T10:00:00Z', actualEndTime: '2026-01-01T11:00:00Z' },
};
const ytScheduled = {
  id: 'vid3',
  snippet: { title: 'upcoming', channelTitle: 'Cool Channel' },
  liveStreamingDetails: { scheduledStartTime: '2026-02-01T10:00:00Z' },
};

test('youtube: maps a live video', () => {
  assert.deepEqual(mapYouTubeVideo(ytLive, YT_CHANNEL_ID, 'Cool Channel'), {
    live: true,
    id: 'vid1',
    title: 'LIVE NOW',
    game: null,
    viewers: 4321,
    startedAt: '2026-01-01T10:00:00Z',
    thumbnailUrl: 'https://i.ytimg.com/vi/vid1/hq.jpg',
    url: 'https://www.youtube.com/watch?v=vid1',
    name: 'Cool Channel',
  });
});

test('youtube: ended and scheduled videos are not live', () => {
  assert.equal(isYouTubeLive(ytEnded), false);
  assert.equal(isYouTubeLive(ytScheduled), false);
  assert.equal(isYouTubeLive(ytLive), true);
  assert.equal(isYouTubeLive({}), false);
  assert.deepEqual(mapYouTubeVideo(ytEnded, YT_CHANNEL_ID), { live: false });
  assert.deepEqual(mapYouTubeVideo(ytScheduled, YT_CHANNEL_ID), { live: false });
});

test('youtube: check finds the live video among recent uploads', async () => {
  const fetchImpl = mockFetch(ytRoutes({ videos: [ytEnded, ytLive] }));
  const youtube = createYouTubeChecker({ apiKey: 'ytkey', fetchImpl });
  const info = await youtube.check(YT_CHANNEL_ID);
  assert.equal(info.live, true);
  assert.equal(info.id, 'vid1');
  assert.equal(info.name, 'Cool Channel');
  assert.ok(fetchImpl.calls.every((c) => c.url.includes('key=ytkey')));
  const videosCall = fetchImpl.calls.find((c) => c.url.includes('/videos?'));
  assert.ok(videosCall.url.includes('id=vid1%2Cvid2'));
});

test('youtube: check returns offline when nothing is live', async () => {
  const fetchImpl = mockFetch(ytRoutes({ videos: [ytEnded, ytScheduled] }));
  const youtube = createYouTubeChecker({ apiKey: 'ytkey', fetchImpl });
  assert.deepEqual(await youtube.check(YT_CHANNEL_ID), { live: false });
});

test('youtube: check returns offline when the uploads playlist is empty', async () => {
  const routes = ytRoutes();
  routes[3] = { match: (u) => u.includes('/playlistItems?'), respond: () => ({ body: { items: [] } }) };
  const youtube = createYouTubeChecker({ apiKey: 'ytkey', fetchImpl: mockFetch(routes) });
  assert.deepEqual(await youtube.check(YT_CHANNEL_ID), { live: false });
});

test('youtube: resolveId turns @handles into channel ids', async () => {
  const fetchImpl = mockFetch(ytRoutes());
  const youtube = createYouTubeChecker({ apiKey: 'ytkey', fetchImpl });
  assert.equal(await youtube.resolveId('@SomeHandle'), YT_CHANNEL_ID);
  assert.ok(fetchImpl.calls[0].url.includes('forHandle=SomeHandle'));
});

test('youtube: resolveId validates channel ids', async () => {
  const fetchImpl = mockFetch(ytRoutes());
  const youtube = createYouTubeChecker({ apiKey: 'ytkey', fetchImpl });
  assert.equal(await youtube.resolveId(YT_CHANNEL_ID), YT_CHANNEL_ID);
});

test('youtube: unknown channels and API errors throw readable errors', async () => {
  const missing = createYouTubeChecker({
    apiKey: 'ytkey',
    fetchImpl: mockFetch([{ match: () => true, respond: () => ({ body: { items: [] } }) }]),
  });
  await assert.rejects(() => missing.resolveId('@nobody'), /YouTube channel not found: @nobody/);

  const quota = createYouTubeChecker({
    apiKey: 'ytkey',
    fetchImpl: mockFetch([{ match: () => true, respond: () => ({ status: 403, body: { error: { message: 'quota exceeded' } } }) }]),
  });
  await assert.rejects(() => quota.check(YT_CHANNEL_ID), /YouTube API .* failed \(HTTP 403\): quota exceeded/);
});

// ---------------------------------------------------------------- TikTok

const tiktokRoom = {
  id_str: '7137682087200557829',
  title: 'come hang',
  create_time: 1661871149,
  user_count: 1136,
  cover: { url_list: ['https://p16.tiktokcdn.com/cover.jpg'] },
  owner: { nickname: 'Someone' },
};

function fakeTikTokFactory(behavior = {}) {
  const calls = [];
  const factory = async (uniqueId, options) => {
    calls.push({ uniqueId, options });
    return {
      async fetchIsLive() {
        if (behavior.liveError) throw behavior.liveError;
        return behavior.live ?? true;
      },
      async fetchRoomInfo() {
        if (behavior.infoError) throw behavior.infoError;
        return behavior.roomInfo ?? null;
      },
    };
  };
  factory.calls = calls;
  return factory;
}

test('tiktok: maps live room info', () => {
  const info = mapTikTokLive(tiktokRoom, 'someone');
  assert.deepEqual(info, {
    live: true,
    id: '7137682087200557829:1661871149',
    title: 'come hang',
    game: null,
    viewers: 1136,
    startedAt: new Date(1661871149 * 1000).toISOString(),
    thumbnailUrl: 'https://p16.tiktokcdn.com/cover.jpg',
    url: 'https://www.tiktok.com/@someone/live',
    name: 'Someone',
  });
});

test('tiktok: falls back gracefully when room info is missing', () => {
  const info = mapTikTokLive(null, 'someone');
  assert.equal(info.live, true);
  assert.equal(info.name, 'someone');
  assert.equal(info.title, '');
  assert.equal(info.viewers, null);
  assert.equal(info.startedAt, null);
  assert.equal(info.thumbnailUrl, null);
  assert.equal(info.url, 'https://www.tiktok.com/@someone/live');
  assert.equal(info.id, 'someone:');
});

test('tiktok: check reports live with enrichment', async () => {
  const factory = fakeTikTokFactory({ live: true, roomInfo: tiktokRoom });
  const tiktok = createTikTokChecker({ connectionFactory: factory });
  const info = await tiktok.check('someone');
  assert.equal(info.live, true);
  assert.equal(info.title, 'come hang');
  assert.equal(factory.calls[0].uniqueId, 'someone');
});

test('tiktok: check reports offline', async () => {
  const tiktok = createTikTokChecker({ connectionFactory: fakeTikTokFactory({ live: false }) });
  assert.deepEqual(await tiktok.check('someone'), { live: false });
});

test('tiktok: still reports live when room info fails', async () => {
  const tiktok = createTikTokChecker({ connectionFactory: fakeTikTokFactory({ live: true, infoError: new Error('nope') }) });
  const info = await tiktok.check('someone');
  assert.equal(info.live, true);
  assert.equal(info.name, 'someone');
});

test('tiktok: surfaces fetchIsLive errors with context', async () => {
  const tiktok = createTikTokChecker({ connectionFactory: fakeTikTokFactory({ liveError: new Error('blocked') }) });
  await assert.rejects(() => tiktok.check('someone'), /TikTok check failed for someone: blocked/);
});

test('tiktok: passes the Euler Stream API key through when configured', async () => {
  const factory = fakeTikTokFactory({ live: false });
  const tiktok = createTikTokChecker({ apiKey: 'euler-key', connectionFactory: factory });
  await tiktok.check('someone');
  assert.equal(factory.calls[0].options.apiKey, 'euler-key');

  const factory2 = fakeTikTokFactory({ live: false });
  const tiktok2 = createTikTokChecker({ connectionFactory: factory2 });
  await tiktok2.check('someone');
  assert.equal(factory2.calls[0].options.apiKey, undefined);
});
