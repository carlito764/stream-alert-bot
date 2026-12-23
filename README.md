# ZERO TRACE Bot

A Discord bot for the **𝒵𝐸𝑅𝒪 𝒯𝑅𝒜𝒞𝐸** server that watches streamers on **Twitch, Kick, YouTube, and TikTok** and posts a rich embed the moment one of them goes live — plus server-owner tools: invite manager, role gates, join logs, verify gate, and anti-nuke watch.

```
🔴 shroud is live on Twitch
Ranked grind to radiant
Category: Valorant    Viewers: 12,345
[stream thumbnail]
```

## Slash commands

| Command | What it does |
| --- | --- |
| `/watch <platform> <name>` | Start watching a streamer. Accepts a name, `@handle`, or a pasted channel link. |
| `/unwatch <platform> <name>` | Stop watching a streamer. |
| `/list` | Show everyone being watched and who is live right now. |
| `/check` | Poll all platforms immediately and post any new live alerts. |
| `/setchannel #channel` | Where alerts get posted (needs Manage Server). |
| `/setping @role` | Role to ping on alerts. Run without a role to turn pings off (needs Manage Server). |
| `/panel` | Post the **Live streams** check-in panel in the current channel (needs Manage Server). |
| `/golive [url]` | Announce a stream with its link; leave the link blank to clear all announcements (needs Manage Server). |
| `/setlogchannel #channel` | Where join, leave, verify and anti-nuke logs are posted (needs Manage Server). |
| `/verify-panel @role [@remove]` | Post the verification panel; clicking it grants the role and optionally removes another (needs Manage Server). |
| `/rolepanel roles:<...> [title] [label]` | Post a role picker; members click to add/remove roles (needs Manage Roles). |
| `/invites [@user]` | Show how many members someone has invited. |
| `/antinuke [action] [threshold] [seconds] [enabled]` | Configure anti-nuke (needs Administrator). |

Platforms: `twitch`, `kick`, `youtube`, `tiktok`.

The watch list is shared across every server the bot is in. Alerts go to each server's `/setchannel` channel, or to `ALERT_CHANNEL_ID` if no server has set one.

## Streamer check-in panel

Run `/panel` in your streams channel to post a persistent branded **⚡ ZERO TRACE • LIVE STREAMS** panel (neon-green embed with the ZERO TRACE banner image and a **💚 Join ZERO TRACE** link button) with three interactive buttons:

- **🔴 I'm going live** — when a streamer is about to go live they click the button, paste their stream URL (Twitch, Kick, YouTube, or TikTok) into the popup, and the bot posts the announcement for them. Several streamers can be live at the same time — each one gets their own announcement. If the same streamer checks in again, only their own previous announcement is replaced.
- **📡 Who's live now** — shows everyone from our team who has checked in (privately, only visible to the person who clicked).
- **🔔 How do I get notified?** — explains how to turn on channel notifications.

Admins can also post or clear announcements directly with `/golive url:https://twitch.tv/name` (leave the link blank to clear all announcements in the channel).

## Server-owner tools

Set a log channel first: `/setlogchannel #your-log-channel`. Everything below posts there.

| Feature | How to use it | What it does |
| --- | --- | --- |
| **Verify gate** | `/verify-panel role:@Verified remove:@Not verified` | Posts a **Verify me** button. Clicking it gives the member the verified role, removes the "not verified" role, and logs it. |
| **Role gates** | `/rolepanel roles:"Twitch Kick YouTube" title:"Pick your platforms"` | Posts one button per role. Clicking a button adds the role, clicking again removes it. Up to 20 roles; bot-managed roles are refused. Optional `label:"Twitch=Live alerts"` renames a button. |
| **Join logs** | automatic | Every join and leave is logged with the invite that was used, who created it, the account age, and a ⚠️ warning for accounts younger than 7 days. |
| **Invite manager** | `/invites [@user]` | Tracks which invite each member used and how many members someone has brought in. |
| **Anti-nuke watch** | `/antinuke action:Ban threshold:3 seconds:30` | Watches the audit log. A member who deletes 3 or more channels or roles within 30 seconds is **banned**, and the owner is pinged with a list of what was deleted. The server owner and the bot itself are never punished. |

Anti-nuke defaults: on, ban, 3 deletions within 30 seconds. Use `/antinuke enabled:false` to turn it off, or `action:Alert only` to be notified without punishing.

### Required bot setup

- **Intents**: enable **Server Members Intent** in the Developer Portal (Bot tab). The bot also uses the (non-privileged) ban and invite intents.
- **Permissions**: `View Channels`, `Send Messages`, `Embed Links`, `Read Message History`, `Manage Roles`, `Ban Members`, `Kick Members`, `View Audit Log`, `Manage Server` (for invite tracking).
- **Role order**: the bot's role must sit **above** every role it grants (verify and role-panel roles) and above everyone it may need to ban.

## 1. Create the Discord bot

1. Open the [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**, name it, create.
2. **Bot** tab → **Reset Token** → copy the token into `DISCORD_TOKEN`.
3. **Installation** tab (or **OAuth2 → URL Generator**) → scopes `bot` + `applications.commands`, permissions `View Channels`, `Send Messages`, `Embed Links` → open the generated URL and invite the bot to your server.

## 2. Platform credentials

| Platform | What you need | Where |
| --- | --- | --- |
| Twitch | Client ID + Client Secret | [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps) → Register Your Application (any redirect URL, category "Application Integration") → set `TWITCH_CLIENT_ID`, `TWITCH_CLIENT_SECRET` |
| YouTube | API key | [Google Cloud Console](https://console.cloud.google.com/) → enable **YouTube Data API v3** → Credentials → API key → set `YOUTUBE_API_KEY` |
| Kick | Nothing | Works out of the box via Kick's public web API |
| TikTok | Nothing (optional Euler Stream key) | Uses the unofficial `tiktok-live-connector` library. If TikTok blocks your host, set `TIKTOK_SIGN_API_KEY` |

Twitch and YouTube are skipped if their credentials are not set; Kick and TikTok are always enabled.

## 3. Run locally

Requires Node.js 22 or newer.

```bash
npm install
cp .env.example .env   # fill in DISCORD_TOKEN etc.
npm start
```

Optional: set `GUILD_ID` to your server ID so slash commands show up immediately (global commands can take up to an hour).

## 4. Deploy to Railway

1. Push this folder to a GitHub repository.
2. In Railway: **New Project → Deploy from GitHub repo** → pick the repo. Railpack detects Node and runs `npm start`.
3. **Variables** tab: add at least `DISCORD_TOKEN`. Add platform credentials and `GUILD_ID` as you like.
4. Optional but recommended: add a **Volume** mounted at `/data` and set `DATA_DIR=/data` so the watch list and live state survive redeploys.
5. In Discord, run `/setchannel #your-channel` in your server.

## How it works

- A poller checks every watched streamer every `POLL_INTERVAL_SECONDS` (default 60s).
- State lives in `DATA_DIR/state.json`: watched streamers, per-server settings, and the last known live status per streamer.
- Alerts fire only on an offline → live transition (or a new stream ID while live). The first poll after a fresh start records a silent baseline, so restarting the bot never re-announces streams that were already live.
- A failed check for one streamer is logged and skipped; the rest keep working.

## Tests

```bash
npm test
```

## Notes

- TikTok support is unofficial and can break when TikTok changes things. Room details (title, viewers, thumbnail) are best-effort; the alert still fires without them.
- YouTube checks use 3 cheap Data API calls per channel per poll (uploads playlist → recent videos → live details), not the expensive `search` endpoint.
- Discord needs the bot's role to be above any role it should ping in the channel.
