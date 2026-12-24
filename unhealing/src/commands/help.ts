import { ActionRowBuilder, StringSelectMenuBuilder, MessageFlags, type StringSelectMenuInteraction } from 'discord.js';
import { sectionEmbed } from '../theme.js';
import { helpPages, readHelpPage, type HelpPage } from '../services/help-core.js';
import type { Module } from './util.js';

export function helpPayload(raw: unknown, userId: string) {
  const key = readHelpPage(raw), p = helpPages[key];
  const e = sectionEmbed('Command center', p.label, p.description+'\n\n-# Choose a module using the menu.').setFooter({ text: 'UNHEALING / COMMAND DIRECTORY' });
  for (const [name, value] of p.items) e.addFields({ name, value });
  const options = (Object.keys(helpPages) as HelpPage[]).map(value => ({ label: helpPages[value].label, value, emoji: { name: helpPages[value].icon }, default: key === value }));
  const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(`help:select:${userId}`).setPlaceholder('Navigate to a module').setMinValues(1).setMaxValues(1).addOptions(options));
  return { embeds: [e], components: [row], allowedMentions: { parse: [] as never[] } };
}
export const help: Module = {
  name: 'help',
  build: g => g.setName('help').setDescription('Explore the command center').addSubcommand(c => c.setName('menu').setDescription('Open the interactive command guide')),
  handlers: { async menu(i) { await i.reply({ ...helpPayload('home', i.user.id), flags: MessageFlags.Ephemeral }); } },
};
export async function helpSelect(i: StringSelectMenuInteraction<'cached'>) {
  if (i.customId !== `help:select:${i.user.id}`) { await i.reply({ content: 'Open your own command center with /unhealing help menu.', flags: MessageFlags.Ephemeral }); return; }
  await i.update(helpPayload(i.values[0], i.user.id));
}
