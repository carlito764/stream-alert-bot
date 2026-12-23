import { Events } from 'discord.js';
import { createNukeWatch } from './antinuke.js';
import { attributeJoin, recordInviteCreate, recordInviteDelete, refreshInviteCache } from './invites.js';
import { buildJoinEmbed, buildLeaveEmbed, sendLog } from './logs.js';

function guard(name, log, handler) {
  return async (...args) => {
    try {
      await handler(...args);
    } catch (err) {
      log.error?.(`[events] ${name} failed: ${err?.message ?? err}`);
    }
  };
}

export function registerGuildEvents({ client, store, log = console, fallbackLogChannelId = null }) {
  const nuke = createNukeWatch({ store, log, fallbackChannelId: fallbackLogChannelId });

  client.on(Events.ClientReady, guard('invite cache', log, async (readyClient) => {
    for (const guild of readyClient.guilds.cache.values()) {
      await refreshInviteCache({ guild, store, log });
    }
  }));

  client.on(Events.GuildMemberAdd, guard('guildMemberAdd', log, async (member) => {
    const guild = member.guild;
    if (!guild) return;
    const user = member.user ?? { id: member.id };
    const invite = await attributeJoin({ guild, store, log });
    if (invite) {
      store.setInvitedBy(guild.id, user.id, { inviterId: invite.invite?.inviterId ?? null, code: invite.code });
    }
    await sendLog({ guild, store, embed: buildJoinEmbed({ user, invite }), fallbackChannelId: fallbackLogChannelId, log });
  }));

  client.on(Events.GuildMemberRemove, guard('guildMemberRemove', log, async (member) => {
    const guild = member.guild;
    if (!guild) return;
    const user = member.user ?? { id: member.id };
    store.removeInvitedBy(guild.id, user.id);
    await sendLog({ guild, store, embed: buildLeaveEmbed({ user }), fallbackChannelId: fallbackLogChannelId, log });
  }));

  client.on(Events.GuildBanAdd, guard('guildBanAdd', log, async (ban) => {
    if (!ban?.guild?.id || !ban.user?.id) return;
    store.removeInvitedBy(ban.guild.id, ban.user.id);
  }));

  client.on(Events.InviteCreate, guard('inviteCreate', log, async (invite) => {
    if (!invite?.guild?.id) return;
    recordInviteCreate({ store, guildId: invite.guild.id, invite });
  }));

  client.on(Events.InviteDelete, guard('inviteDelete', log, async (invite) => {
    if (!invite?.guild?.id || !invite.code) return;
    recordInviteDelete({ store, guildId: invite.guild.id, code: invite.code });
  }));

  client.on(Events.GuildAuditLogEntryCreate, guard('guildAuditLogEntryCreate', log, async (entry, guild) => {
    await nuke.record({ guild, entry });
  }));

  return { nuke };
}
