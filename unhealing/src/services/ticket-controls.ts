import { ActionRowBuilder, ApplicationCommandType, ApplicationIntegrationType, ContextMenuCommandBuilder, InteractionContextType, MessageFlags, PermissionFlagsBits as P, StringSelectMenuBuilder, type ButtonInteraction, type Guild, type Message, type MessageContextMenuCommandInteraction, type MessageEditOptions, type StringSelectMenuInteraction } from 'discord.js';
import type { Ctx } from '../commands/util.js';
import { getTicketSettings, mutateTicketSettings, type TicketSettings } from '../config/settings.js';
import { sectionEmbed } from '../theme.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { activeTicketChoices, setTicketChoiceState } from './ticket-options.js';
import { ticketPanelRow } from './ticket-ui.js';

export const TICKET_OPTIONS_COMMAND = 'Manage ticket options';
export const buildTicketOptionsCommand = () => new ContextMenuCommandBuilder()
  .setName(TICKET_OPTIONS_COMMAND).setType(ApplicationCommandType.Message)
  .setDefaultMemberPermissions(P.ManageGuild)
  .setIntegrationTypes(ApplicationIntegrationType.GuildInstall).setContexts(InteractionContextType.Guild);

type OpenInteraction = Ctx | ButtonInteraction<'cached'> | MessageContextMenuCommandInteraction<'cached'>;
type ControlInteraction = OpenInteraction | StringSelectMenuInteraction<'cached'>;
function requireHighStaff(i: ControlInteraction) {
  if (i.user.id !== i.guild.ownerId && !i.memberPermissions?.has(P.ManageGuild)) {
    throw new UserError('Only high staff with Manage Server permission can enable or disable ticket options.');
  }
}
type ComponentNode = {type?: number; custom_id?: string; components?: ComponentNode[]; [key: string]: unknown};
const panelAction = (node: ComponentNode) => node.custom_id === 'tk:select' || node.custom_id === 'tk:open';
const hasPanelAction = (node: ComponentNode): boolean => panelAction(node) || !!node.components?.some(hasPanelAction);
const nodes = (message: Message) => message.components.map(c => c.toJSON()) as unknown as ComponentNode[];
function isTicketPanel(message: Message, guild: Guild) {
  return message.guildId === guild.id && message.author.id === guild.client.user?.id && nodes(message).some(hasPanelAction);
}
function replacePanelRows(node: ComponentNode, row: ComponentNode): ComponentNode {
  if (node.type === 1 && node.components?.some(panelAction)) return row;
  return node.components ? {...node, components: node.components.map(c => replacePanelRows(c,row))} : node;
}

/** Only actual bot-authored support panels may be tracked or edited. */
export async function rememberTicketPanel(guild: Guild, message: Message) {
  if (!isTicketPanel(message,guild)) throw new UserError('Select an UNHEALING ticket panel message, not an ordinary message.');
  return mutateTicketSettings(guild.id, s => ({panelRefs:[...s.panelRefs.filter(p=>p.messageId!==message.id),{channelId:message.channelId,messageId:message.id}].slice(-25)}));
}
async function refreshTicketPanels(guild: Guild, s: TicketSettings) {
  const results = await Promise.all(s.panelRefs.map(async ref => {
    try {
      const channel = await guild.channels.fetch(ref.channelId);
      if (!channel?.isTextBased()) return false;
      const msg = await channel.messages.fetch(ref.messageId);
      if (!isTicketPanel(msg,guild)) return false;
      // Preserve the original banner, container, text, and attachments. Only replace the support action row.
      const latest=await getTicketSettings(guild.id);
      const row=ticketPanelRow(activeTicketChoices(latest.choices,latest.disabledChoices)).toJSON() as unknown as ComponentNode;
      const components=nodes(msg).map(c=>replacePanelRows(c,row));
      await msg.edit({components:components as unknown as MessageEditOptions['components'],allowedMentions:{parse:[]}});
      return true;
    } catch (err) { log.warn('ticket panel refresh failed',{guild:guild.id,message:ref.messageId,err}); return false; }
  }));
  return {updated:results.filter(Boolean).length,failed:results.filter(v=>!v).length};
}
function settingsPayload(s: TicketSettings, actor: string, notice?:string) {
  const active=new Set(activeTicketChoices(s.choices,s.disabledChoices));
  const menu=new StringSelectMenuBuilder().setCustomId(`tkcfg:${actor}`).setPlaceholder('Select a category to change its status')
    .setMinValues(1).setMaxValues(1).addOptions(s.choices.map(label=>({label,value:(active.has(label)?'disable:':'enable:')+label,description:active.has(label)?'OPEN - select to disable':'CLOSED - select to enable',emoji:{name:active.has(label)?'🟢':'🔴'}})));
  const text=s.choices.map(c=>`${active.has(c)?'🟢 Open':'🔴 Closed'} — ${c.replace(/[\r\n]/g,' ')}`).join('\n');
  const e=sectionEmbed('Support / High staff','Ticket availability',`${notice?notice+'\n\n':''}${text}\n\nChoose a category below to open or close it. Existing tickets are not affected.\n-# Private settings • Manage Server required.`);
  return {embeds:[e],components:[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu)],allowedMentions:{parse:[] as never[]}};
}
export async function openTicketOptions(i:OpenInteraction, target?:Message) {
  requireHighStaff(i);
  if ('isPrefix' in i && i.isPrefix) throw new UserError('Use /ticket options in Discord for private interactive controls.');
  if (target && !isTicketPanel(target,i.guild)) throw new UserError('Right-click or hold an UNHEALING ticket panel message.');
  await i.deferReply({flags:MessageFlags.Ephemeral});
  const s=target?await rememberTicketPanel(i.guild,target):await getTicketSettings(i.guildId);
  // Register and refresh an existing pre-update panel as soon as high staff select it.
  const result=target?await refreshTicketPanels(i.guild,s):null;
  const notice=result?`Panel sync: ${result.updated} updated${result.failed?', '+result.failed+' could not be refreshed':''}.`:s.panelRefs.length?'Settings apply to all ticket requests and tracked panels.':'No panel is tracked yet. Right-click or hold your existing ticket panel and use Apps → Manage ticket options, or repost it once.';
  await i.editReply(settingsPayload(s,i.user.id,notice));
}
export async function handleTicketOptions(i:StringSelectMenuInteraction<'cached'>) {
  requireHighStaff(i);
  if(i.customId!==`tkcfg:${i.user.id}`)throw new UserError('Open your own staff settings.');
  const value=i.values[0]??'',sep=value.indexOf(':'),action=value.slice(0,sep),label=value.slice(sep+1);
  if(sep<0 || (action!=='enable'&&action!=='disable'))throw new UserError('Invalid ticket action.');
  await i.deferUpdate();
  const s=await mutateTicketSettings(i.guildId,current=>{
    if(!current.choices.includes(label))throw new UserError('This category no longer exists. Open the settings again.');
    return {disabledChoices:setTicketChoiceState(current.choices,current.disabledChoices,label,action==='enable')};
  });
  log.info('ticket option availability changed',{guild:i.guildId,actor:i.user.id,category:label,enabled:action==='enable'});
  const r=await refreshTicketPanels(i.guild,s),latest=await getTicketSettings(i.guildId);
  const notice=`${label} is ${latest.disabledChoices.includes(label)?'closed':'open'}. ${r.updated} panel(s) refreshed.${r.failed?` ${r.failed} panel(s) could not refresh; disabled requests are still blocked by the server.`:''}${!s.panelRefs.length?' Register the old panel from its Apps menu or repost once to update its displayed options.':''}`;
  await i.editReply(settingsPayload(latest,i.user.id,notice));
}
