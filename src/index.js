import { createServer } from 'node:http';
import { Client, Events, GatewayIntentBits, MessageFlags } from 'discord.js';
import { loadConfig, loadEnvFile } from './config.js';
import { createStore, resolveTargets } from './store.js';
import { buildCheckers } from './checkers.js';
import { createPoller } from './poller.js';
import { commandData, handleCommand } from './commands.js';
import { handleComponent } from './checkin.js';
import { registerGuildEvents } from './events.js';
import { handleRoleButton } from './roles.js';
import { handleVerifyButton } from './verify.js';
import { buildLiveEmbed } from './embed.js';
import { registerCommands } from './register.js';
import { resolveAndSeed } from './seed.js';
import { watcherKey } from './util.js';

loadEnvFile();
const config = loadConfig(process.env);
const log = console;

const store = createStore(config.dataDir);

const checkers = buildCheckers(config);
log.info(`[startup] Platforms enabled: ${Object.keys(checkers).join(', ')}`);

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.GuildInvites,
  ],
});

async function sendLiveAlert(watcher, info) {
  const embed = buildLiveEmbed(watcher.platform, info);
  const targets = resolveTargets(store.state, {
    defaultChannelId: config.alertChannelId,
    defaultPingRoleId: config.pingRoleId,
  });
  if (targets.size === 0) {
    log.warn('[alert] No alert channel configured. Use /setchannel in Discord or set ALERT_CHANNEL_ID.');
    return;
  }

  for (const [channelId, roleId] of targets) {
    try {
      const channel = await client.channels.fetch(channelId);
      if (!channel || typeof channel.send !== 'function') {
        log.warn(`[alert] Channel ${channelId} is not a text channel I can post in.`);
        continue;
      }
      const payload = { embeds: [embed] };
      if (roleId) {
        payload.content = `<@&${roleId}>`;
        payload.allowedMentions = { roles: [roleId] };
      }
      await channel.send(payload);
      log.info(`[alert] Announced ${watcherKey(watcher.platform, watcher.id)} in channel ${channelId}`);
    } catch (err) {
      log.error(`[alert] Failed to post in channel ${channelId}: ${err?.message ?? err}`);
    }
  }
}

const poller = createPoller({ store, checkers, onLive: sendLiveAlert, log });

client.once(Events.ClientReady, async (readyClient) => {
  log.info(`[discord] Logged in as ${readyClient.user.tag}`);
  try {
    const clientId = config.clientId ?? readyClient.user.id;
    await registerCommands({ token: config.discordToken, clientId, guildId: config.guildId, commands: commandData });
    log.info(`[discord] Registered ${commandData.length} slash commands ${config.guildId ? `in guild ${config.guildId}` : 'globally'}`);
  } catch (err) {
    log.error(`[discord] Command registration failed: ${err?.message ?? err}`);
  }
  try {
    const seeded = await resolveAndSeed({ store, streamers: config.streamers, checkers, log });
    if (seeded > 0) log.info(`[startup] Seeded ${seeded} streamer(s) from STREAMERS`);
  } catch (err) {
    log.error(`[startup] Seeding from STREAMERS failed: ${err?.message ?? err}`);
  }
  poller.start(config.pollIntervalMs);
  log.info(`[poll] Checking ${store.state.watchers.length} streamer(s) every ${config.pollIntervalMs / 1000}s`);
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      await handleCommand(interaction, { store, checkers, config, pollNow: () => poller.pollOnce(), log });
    } else if (interaction.isButton() || interaction.isModalSubmit()) {
      const ctx = { store, log, fallbackChannelId: config.logChannelId };
      if (await handleVerifyButton(interaction, ctx)) return;
      if (await handleRoleButton(interaction, ctx)) return;
      await handleComponent(interaction, ctx);
    }
  } catch (err) {
    const label = interaction.isChatInputCommand() ? `/${interaction.commandName}` : interaction.customId;
    log.error(`[interaction] ${label} failed: ${err?.message ?? err}`);
    try {
      const content = '❌ Something went wrong running that command.';
      if (interaction.deferred || interaction.replied) await interaction.editReply(content);
      else await interaction.reply({ content, flags: MessageFlags.Ephemeral });
    } catch {
      // Nothing else we can do if Discord won't accept the error reply.
    }
  }
});

client.on(Events.Error, (err) => log.error(`[discord] Client error: ${err?.message ?? err}`));

registerGuildEvents({ client, store, log, fallbackLogChannelId: config.logChannelId });

if (config.port) {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('ok');
  });
  server.listen(config.port, () => log.info(`[health] Listening on port ${config.port}`));
}

await client.login(config.discordToken);
