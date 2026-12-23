import { REST, Routes } from 'discord.js';

export async function registerCommands({ token, clientId, guildId, commands, rest = new REST({ version: '10' }).setToken(token) }) {
  const body = commands.map((command) => (typeof command.toJSON === 'function' ? command.toJSON() : command));
  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body });
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body });
  }
}
