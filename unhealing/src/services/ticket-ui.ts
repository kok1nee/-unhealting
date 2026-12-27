import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } from 'discord.js';
import { sectionEmbed } from '../theme.js';
import { isWelcomeMedia } from './welcome-core.js';
import { DEFAULT_TICKET_CHOICES, ticketChoiceOptions } from './ticket-options.js';
import { MIN_REASON, MAX_REASON, openModalId, closeModalId, reasonOrLegacy, type TicketSummary } from './ticket-core.js';

export const ticketPanelRow=(choices:readonly string[]=DEFAULT_TICKET_CHOICES)=>new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId('tk:select').setPlaceholder(choices.length?'Choose your support department':'All departments are closed').setDisabled(choices.length===0).setMinValues(1).setMaxValues(1).addOptions(choices.length?ticketChoiceOptions(choices):[{label:'No departments open',value:'__closed__'}]));
export function ticketControlRow(assigned=false,closed=false){return new ActionRowBuilder<ButtonBuilder>().addComponents(
 new ButtonBuilder().setCustomId('tk:claim').setLabel('Claim case').setEmoji('📌').setStyle(ButtonStyle.Primary).setDisabled(assigned||closed),
 new ButtonBuilder().setCustomId('tk:release').setLabel('Release case').setEmoji('↩️').setStyle(ButtonStyle.Secondary).setDisabled(!assigned||closed),
 new ButtonBuilder().setCustomId('tk:close').setLabel('Close case').setEmoji('🔒').setStyle(ButtonStyle.Danger).setDisabled(closed));}
function reasonInput(label:string,placeholder:string){return new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('reason').setLabel(label).setPlaceholder(placeholder).setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(MIN_REASON).setMaxLength(MAX_REASON));}
export const ticketOpenModal=(category:string)=>new ModalBuilder().setCustomId(openModalId(category)).setTitle('UNHEALING | Open a ticket').addComponents(reasonInput('Why are you opening this ticket?','Describe the issue, request or appeal. Include useful details.'));
export const ticketCloseModal=(channelId:string)=>new ModalBuilder().setCustomId(closeModalId(channelId)).setTitle('UNHEALING | Close ticket').addComponents(reasonInput('Closing reason (visible to opener)','Explain the resolution or why the ticket is being closed.'));
export function ticketStatusEmbed(t:TicketSummary,mediaUrl?:string|null){const closed=t.status==='CLOSED';const e=sectionEmbed('Support / Private case',`CASE #${String(t.number).padStart(4,'0')}  |  ${closed?'CLOSED':t.assigneeId?'IN PROGRESS':'AWAITING STAFF'}`,closed?'**Case archived**\nThe record includes the opening and resolution reasons.':t.assigneeId?'**Staff assigned**\nContinue the conversation below. Close the case when finished.':'**Private support case**\nYour request is recorded. A staff member can claim it below.',closed?'ok':t.assigneeId?'ok':'base')
 .addFields({name:'Department',value:t.subject||'General support',inline:true},{name:'Opened by',value:`<@${t.openerId}>`,inline:true},{name:'Assigned staff',value:t.assigneeId?`<@${t.assigneeId}>`:'Unassigned',inline:true},{name:'Opening reason',value:reasonOrLegacy(t.openReason)},...(closed?[{name:'Closing reason',value:reasonOrLegacy(t.closeReason)},{name:'Closed by',value:t.closedBy?`<@${t.closedBy}>`:'Unknown',inline:true}]:[]))
 .setTimestamp(t.closedAt??t.createdAt).setFooter({text:'UNHEALING / SUPPORT  •  PRIVATE CASE RECORD'});
 if(!closed&&isWelcomeMedia(mediaUrl))e.setImage(mediaUrl);
 return e;
}
