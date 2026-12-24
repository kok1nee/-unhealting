import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type MessageCreateOptions, type ActionRowBuilder, type ButtonBuilder, type StringSelectMenuBuilder } from 'discord.js';
import { COLORS } from '../theme.js';
import { panelHeading } from './panel-core.js';

export type PublicPanelKind = 'support'|'verification';
const assets = {support:'support.png',verification:'verification.png'} as const;
/** Only new public panels use V2. Existing messages and callbacks remain compatible. */
export function publicPanel(kind:PublicPanelKind,title:string,description:string,row:ActionRowBuilder<ButtonBuilder>|ActionRowBuilder<StringSelectMenuBuilder>,artwork=true):MessageCreateOptions {
  const name=assets[kind], file=fileURLToPath(new URL('../../assets/panels/'+name,import.meta.url));
  const hasArt=artwork&&existsSync(file);
  const c=new ContainerBuilder().setAccentColor(COLORS.base);
  if(hasArt)c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://'+name).setDescription(kind==='support'?'UNHEALING Support center':'UNHEALING Member verification')));
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(panelHeading(title)+'\n'+(description.trim()||'Choose an option below.').slice(0,1500)));
  c.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(kind==='support'?'**Choose a category**\nYour ticket will be visible only to you and authorized staff.':'**Access the server**\nUse the button below to receive the verification role.'));
  c.addActionRowComponents(row.toJSON());
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(kind==='support'?'-# UNHEALING / SUPPORT  •  Please describe your request clearly.':'-# UNHEALING / ACCESS  •  No external sign-in required.'));
  return { flags:MessageFlags.IsComponentsV2,components:[c],...(hasArt?{files:[{attachment:file,name}]}:{}),allowedMentions:{parse:[]} };
}
