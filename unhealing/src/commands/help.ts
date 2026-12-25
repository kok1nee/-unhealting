import { ActionRowBuilder, StringSelectMenuBuilder, MessageFlags, type StringSelectMenuInteraction } from 'discord.js';
import { sectionEmbed } from '../theme.js';
import { panelArt } from '../services/afterhours-art.js';
import { PermissionFlagsBits } from 'discord.js';
import { helpPages, readHelpPage, type HelpPage } from '../services/help-core.js';
import type { Module } from './util.js';

export function helpPayload(raw: unknown, userId: string, artwork=false) {
  const key = readHelpPage(raw), p = helpPages[key];
  const e = sectionEmbed('Command center', p.label, '-# MODULE '+String(Object.keys(helpPages).indexOf(key)+1).padStart(2,'0')+' / '+String(Object.keys(helpPages).length).padStart(2,'0')+'\n'+p.description+'\n\n**Choose a module below**').setFooter({ text: 'UNHEALING / COMMAND DIRECTORY' });
  for (const [name, value] of p.items) e.addFields({ name: name.startsWith('/')||name.startsWith('lowkey!')?`\`${name}\``:name, value });
  const options = (Object.keys(helpPages) as HelpPage[]).map(value => ({ label: helpPages[value].label, value, emoji: { name: helpPages[value].icon }, default: key === value }));
  const row = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(`help:select:${userId}`).setPlaceholder('Navigate to a module').setMinValues(1).setMaxValues(1).addOptions(options));
  return { ...panelArt(e,'command',artwork), components:[row], allowedMentions:{parse:[] as never[]} };
}
export const help: Module = {
  name: 'help',
  build: g => g.setName('help').setDescription('Explore the command center').addSubcommand(c => c.setName('menu').setDescription('Open the interactive command guide')),
  handlers: { async menu(i) { await i.reply({ ...helpPayload('home', i.user.id, i.appPermissions?.has(PermissionFlagsBits.AttachFiles)===true), flags: MessageFlags.Ephemeral }); } },
};
export async function helpSelect(i: StringSelectMenuInteraction<'cached'>) {
  if (i.customId !== `help:select:${i.user.id}`) { await i.reply({ content: 'Open your own command center with /unhealing help menu.', flags: MessageFlags.Ephemeral }); return; }
  await i.update({...helpPayload(i.values[0],i.user.id,i.appPermissions?.has(PermissionFlagsBits.AttachFiles)===true),attachments:[]});
}
