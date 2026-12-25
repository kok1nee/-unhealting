import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ModalBuilder, TextInputBuilder, TextInputStyle, StringSelectMenuBuilder } from 'discord.js';
import { sectionEmbed } from '../theme.js';
import { isWelcomeMedia } from './welcome-core.js';
import { DEFAULT_TICKET_CHOICES, ticketChoiceOptions } from './ticket-options.js';
import { MIN_REASON, MAX_REASON, openModalId, closeModalId, reasonOrLegacy, type TicketSummary } from './ticket-core.js';

export const ticketPanelRow=(choices:readonly string[]=DEFAULT_TICKET_CHOICES)=>new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId('tk:select').setPlaceholder('Select a category to begin').setMinValues(1).setMaxValues(1).addOptions(ticketChoiceOptions(choices)));
export function ticketControlRow(assigned=false,closed=false){return new ActionRowBuilder<ButtonBuilder>().addComponents(
 new ButtonBuilder().setCustomId('tk:claim').setLabel('Claim').setStyle(ButtonStyle.Primary).setDisabled(assigned||closed),
 new ButtonBuilder().setCustomId('tk:release').setLabel('Release').setStyle(ButtonStyle.Secondary).setDisabled(!assigned||closed),
 new ButtonBuilder().setCustomId('tk:close').setLabel('Close ticket').setStyle(ButtonStyle.Danger).setDisabled(closed));}
function reasonInput(label:string,placeholder:string){return new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId('reason').setLabel(label).setPlaceholder(placeholder).setStyle(TextInputStyle.Paragraph).setRequired(true).setMinLength(MIN_REASON).setMaxLength(MAX_REASON));}
export const ticketOpenModal=(category:string)=>new ModalBuilder().setCustomId(openModalId(category)).setTitle('UNHEALING | Open a ticket').addComponents(reasonInput('Why are you opening this ticket?','Describe the issue, request or appeal. Include useful details.'));
export const ticketCloseModal=(channelId:string)=>new ModalBuilder().setCustomId(closeModalId(channelId)).setTitle('UNHEALING | Close ticket').addComponents(reasonInput('Closing reason (visible to opener)','Explain the resolution or why the ticket is being closed.'));
export function ticketStatusEmbed(t:TicketSummary,mediaUrl?:string|null){const closed=t.status==='CLOSED';const e=sectionEmbed('Support / Private case',`CASE #${String(t.number).padStart(4,'0')}  |  ${closed?'CLOSED':t.assigneeId?'IN PROGRESS':'AWAITING STAFF'}`,closed?'Case resolved or closed. The conversation is saved when transcripts are enabled.':'Your private support workspace. Staff can claim the case; use Close ticket when finished.',closed?'ok':t.assigneeId?'ok':'base')
 .addFields({name:'Category',value:t.subject||'General support',inline:true},{name:'Opened by',value:`<@${t.openerId}>`,inline:true},{name:'Assigned staff',value:t.assigneeId?`<@${t.assigneeId}>`:'Unassigned',inline:true},{name:'Opening reason',value:reasonOrLegacy(t.openReason)},...(closed?[{name:'Closing reason',value:reasonOrLegacy(t.closeReason)},{name:'Closed by',value:t.closedBy?`<@${t.closedBy}>`:'Unknown',inline:true}]:[]))
 .setTimestamp(t.closedAt??t.createdAt).setFooter({text:'UNHEALING / SUPPORT  •  PRIVATE CASE RECORD'});
 if(!closed&&isWelcomeMedia(mediaUrl))e.setImage(mediaUrl);
 return e;
}
