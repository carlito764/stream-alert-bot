import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { truncate } from './embed.js';

export const ROLE_BUTTON_PREFIX = 'zerotrace:role:';
export const ROLE_PANEL_COLOR = 0x00ff66;
export const MAX_PANEL_ROLES = 20;

export function roleButtonId(roleId) {
  return `${ROLE_BUTTON_PREFIX}${roleId}`;
}

export function parseRoleButtonId(customId) {
  if (typeof customId !== 'string' || !customId.startsWith(ROLE_BUTTON_PREFIX)) return null;
  const roleId = customId.slice(ROLE_BUTTON_PREFIX.length);
  return roleId || null;
}

export function buildRolePanelPayload({ title, roles }) {
  if (!Array.isArray(roles) || roles.length === 0) throw new Error('Pick at least one role for the panel.');
  if (roles.length > MAX_PANEL_ROLES) throw new Error(`A panel can hold at most ${MAX_PANEL_ROLES} roles.`);
  for (const role of roles) {
    if (role?.managed) throw new Error(`"${role.label ?? role.roleId}" is managed by another app and cannot be self-assigned.`);
  }

  const embed = {
    color: ROLE_PANEL_COLOR,
    title: truncate(title || '🎭 Pick your roles', 256),
    description: truncate('Click a button to add that role. Click it again to remove it.', 4096),
    footer: { text: 'ZERO TRACE • STAY CONNECTED' },
  };

  const buttons = roles.map((role) => {
    const button = new ButtonBuilder()
      .setCustomId(roleButtonId(role.roleId))
      .setLabel(truncate(role.label || 'Role', 80))
      .setStyle(ButtonStyle.Secondary);
    if (role.emoji) button.setEmoji(role.emoji);
    return button;
  });

  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) {
    rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
  }
  return { embeds: [embed], components: rows };
}

export async function postRolePanel({ channel, store, title, roles, log = console }) {
  const payload = buildRolePanelPayload({ title, roles });
  const prevId = store.state.rolePanels?.[channel.id]?.messageId;
  if (prevId) {
    try {
      const existing = await channel.messages.fetch(prevId);
      await existing.edit(payload);
      store.setRolePanel(channel.id, { messageId: prevId, title, roles });
      return existing;
    } catch {
      // The old panel is gone; post a fresh one below.
    }
  }
  const message = await channel.send(payload);
  store.setRolePanel(channel.id, { messageId: message.id, title, roles });
  log.info?.(`[roles] Panel with ${roles.length} role(s) posted in ${channel.id}`);
  return message;
}

export async function handleRoleButton(interaction, { store, log = console }) {
  const roleId = parseRoleButtonId(interaction.customId);
  if (!roleId) return false;

  const channelId = interaction.channelId ?? interaction.channel?.id;
  const panel = store.state.rolePanels?.[channelId];
  const entry = panel?.roles?.find((r) => r.roleId === roleId);
  if (!entry) {
    await interaction.reply({ content: '❌ That role button is no longer active. Ask an admin to post a fresh panel.', flags: MessageFlags.Ephemeral });
    return true;
  }

  const member = interaction.member;
  const has = member?.roles?.cache?.has?.(roleId) ?? false;
  try {
    if (has) await member.roles.remove(roleId);
    else await member.roles.add(roleId);
  } catch (err) {
    log.error?.(`[roles] Could not change role ${roleId} for ${interaction.user?.id}: ${err?.message ?? err}`);
    await interaction.reply({
      content: `❌ I couldn't change that role: ${err?.message ?? err}. Ask an admin to check my role position.`,
      flags: MessageFlags.Ephemeral,
    });
    return true;
  }

  const name = entry.label ?? interaction.guild?.roles?.cache?.get?.(roleId)?.name ?? 'the role';
  await interaction.reply({
    content: has ? `➖ Removed **${name}**.` : `➕ Added **${name}**.`,
    flags: MessageFlags.Ephemeral,
  });
  return true;
}
