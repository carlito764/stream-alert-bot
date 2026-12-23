import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { truncate } from './embed.js';
import { buildVerifyEmbed, sendLog } from './logs.js';

export const VERIFY_BUTTON_ID = 'zerotrace:verify';
export const VERIFY_COLOR = 0x00ff66;

export function buildVerifyPanelPayload({ roleName }) {
  const embed = {
    color: VERIFY_COLOR,
    title: '⚡ ZERO TRACE • VERIFICATION',
    description: truncate([
      '**ONE CLICK AND YOU ARE IN.**',
      '',
      `Click the button below to verify yourself and receive the **${roleName}** role. This unlocks the rest of the server.`,
    ].join('\n'), 4096),
    footer: { text: 'ZERO TRACE • STAY CONNECTED' },
  };
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_BUTTON_ID)
      .setLabel('Verify me')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
  );
  return { embeds: [embed], components: [row] };
}

export async function postVerifyPanel({ channel, store, roleId, unverifiedRoleId = null, roleName = 'Verified', log = console }) {
  const prevId = store.state.verifyPanels?.[channel.id]?.messageId;
  const payload = buildVerifyPanelPayload({ roleName });
  if (prevId) {
    try {
      const existing = await channel.messages.fetch(prevId);
      await existing.edit(payload);
      store.setVerifyPanel(channel.id, { messageId: prevId, verifiedRoleId: roleId, unverifiedRoleId });
      return existing;
    } catch {
      // The old panel is gone; post a fresh one below.
    }
  }
  const message = await channel.send(payload);
  store.setVerifyPanel(channel.id, { messageId: message.id, verifiedRoleId: roleId, unverifiedRoleId });
  log.info?.(`[verify] Panel posted in ${channel.id}`);
  return message;
}

export async function handleVerifyButton(interaction, { store, log = console }) {
  if (interaction.customId !== VERIFY_BUTTON_ID) return false;

  const channelId = interaction.channelId ?? interaction.channel?.id;
  const panel = store.state.verifyPanels?.[channelId];
  if (!panel?.verifiedRoleId) {
    await interaction.reply({ content: '❌ This verification panel is no longer active. Ask an admin to post a new one.', flags: MessageFlags.Ephemeral });
    return true;
  }

  const member = interaction.member;
  if (member?.roles?.cache?.has?.(panel.verifiedRoleId)) {
    await interaction.reply({ content: '✅ You are already verified.', flags: MessageFlags.Ephemeral });
    return true;
  }

  try {
    await member.roles.add(panel.verifiedRoleId);
    if (panel.unverifiedRoleId && member.roles.cache.has(panel.unverifiedRoleId)) {
      await member.roles.remove(panel.unverifiedRoleId);
    }
  } catch (err) {
    log.error?.(`[verify] Could not grant role to ${interaction.user?.id}: ${err?.message ?? err}`);
    await interaction.reply({
      content: `❌ I couldn't give you the role: ${err?.message ?? err}. Ask an admin to check my role position.`,
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  await interaction.reply({ content: '✅ You are verified. Welcome to ZERO TRACE!', flags: MessageFlags.Ephemeral });

  try {
    const roleName = interaction.guild?.roles?.cache?.get?.(panel.verifiedRoleId)?.name ?? 'Verified';
    await sendLog({
      guild: interaction.guild,
      store,
      embed: buildVerifyEmbed({ user: interaction.user, roleName }),
      log,
    });
  } catch (err) {
    log.warn?.(`[verify] Could not log verification: ${err?.message ?? err}`);
  }
  return true;
}
