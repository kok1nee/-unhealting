import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ContainerBuilder, TextDisplayBuilder, SeparatorBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, type MessageCreateOptions, type ActionRowBuilder, type ButtonBuilder, type StringSelectMenuBuilder } from 'discord.js';
import { COLORS } from '../theme.js';
import { panelHeading } from './panel-core.js';
import { isWelcomeMedia } from './welcome-core.js';

export type PublicPanelKind = 'support'|'verification';
const assets = {support:'support.gif',verification:'verification.gif'} as const;
/** Only new public panels use V2. Existing messages and callbacks remain compatible. */
export function publicPanel(kind:PublicPanelKind,title:string,description:string,row:ActionRowBuilder<ButtonBuilder>|ActionRowBuilder<StringSelectMenuBuilder>,artwork=true, mediaUrl?:string|null):MessageCreateOptions {
  const name=assets[kind], file=fileURLToPath(new URL('../../assets/panels/'+name,import.meta.url));
  const custom=kind==='support'&&isWelcomeMedia(mediaUrl)?mediaUrl:null;
  const hasArt=!custom&&artwork&&existsSync(file);
  const c=new ContainerBuilder().setAccentColor(kind==='support'?COLORS.base:0x4de8f5);
  if(custom)c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL(custom).setDescription('Custom support banner')));
  if(hasArt)c.addMediaGalleryComponents(new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder().setURL('attachment://'+name).setDescription(kind==='support'?'UNHEALING Support center':'UNHEALING Member verification')));
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent('-# UNHEALING / AFTERHOURS  •  '+(kind==='support'?'01 PRIVATE SUPPORT':'02 MEMBER ACCESS')+'\n'+panelHeading(title)+'\n'+(description.trim()||'Choose an option below.').slice(0,1500)));
  c.addSeparatorComponents(new SeparatorBuilder().setDivider(true));
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(kind==='support'?'**01  /  SELECT CATEGORY**\nChoose the department that matches your request.\n**02  /  SUBMIT DETAILS**\nEnter your opening reason in the form.\n**03  /  STAFF RESPONSE**\nYour private case will be created for authorized staff.':'**01  /  VERIFY MEMBERSHIP**\nSelect the button below to receive the configured member role.\n**02  /  ENTER THE COMMUNITY**\nRead the server rules before participating.'));
  c.addActionRowComponents(row.toJSON());
  c.addTextDisplayComponents(new TextDisplayBuilder().setContent(kind==='support'?'-# UNHEALING / SUPPORT  •  Opening and closing reasons are required.':'-# UNHEALING / ACCESS  •  No external sign-in required.'));
  return { flags:MessageFlags.IsComponentsV2,components:[c],...(hasArt?{files:[{attachment:file,name}]}:{}),allowedMentions:{parse:[]} };
}
