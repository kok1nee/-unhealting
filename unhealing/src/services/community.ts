import { ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionFlagsBits as P, type GuildMember, type GuildTextBasedChannel, type PartialGuildMember } from 'discord.js';
import { getSettings } from '../config/settings.js';
import { sectionEmbed } from '../theme.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { classicWelcome, welcomePayload } from './welcome-card.js';

// ---------------- welcome / goodbye ----------------

export function renderTemplate(tpl: string, v: { user: string; username: string; server: string; count: number }): string {
  return tpl.replace(/\{(user|username|server|count)\}/g, (_m, k: keyof typeof v) => String(v[k]));
}

export async function handleJoin(member: GuildMember) {
  const s = (await getSettings(member.guild.id)).welcome;
  if (s.autoroleId && !member.user.bot) await member.roles.add(s.autoroleId, 'UNHEALING autorole').catch((e) => log.warn('autorole failed', { e }));
  if (!s.enabled || !s.channelId) return;
  const ch = member.guild.channels.cache.get(s.channelId);
  if (!ch?.isTextBased()) return;
  const channel=ch as GuildTextBasedChannel;
  const me=member.guild.members.me;
  const attach=!!me&&!!channel.permissionsFor(me)?.has(P.AttachFiles);
  const payload=await welcomePayload(member,s,attach);
  try{await channel.send(payload);}catch{if('files' in payload)await channel.send(classicWelcome(member,s)).catch(()=>undefined);}
}
export async function handleLeave(member: GuildMember | PartialGuildMember) {
  const s = (await getSettings(member.guild.id)).welcome;
  if (!s.goodbyeEnabled || !s.goodbyeChannelId) return;
  const ch = member.guild.channels.cache.get(s.goodbyeChannelId);
  if (!ch?.isTextBased()) return;
  const name = member.user?.username ?? 'A member';
  const text = renderTemplate(s.goodbyeMessage, { user: name, username: name, server: member.guild.name, count: member.guild.memberCount });
  await (ch as GuildTextBasedChannel).send({ embeds: [sectionEmbed('Community','Goodbye', text)], allowedMentions: { parse: [] } }).catch(() => undefined);
}

export const verifyRow = () => new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder().setCustomId('verify:go').setLabel('Verify membership').setStyle(ButtonStyle.Primary));
export async function verify(member: GuildMember) {
  const s = (await getSettings(member.guild.id)).welcome;
  if (!s.verificationRoleId) throw new UserError('Verification is not configured.');
  if (member.roles.cache.has(s.verificationRoleId)) throw new UserError('You are already verified.');
  await member.roles.add(s.verificationRoleId, 'UNHEALING verification').catch(() => { throw new UserError('I cannot assign the verification role. Check my role position.'); });
}

// Ticket support is maintained separately from welcomes.
export {ticketPanelRow,ticketControlRow,ticketOpenModal,ticketCloseModal,ticketStatusEmbed,ticketCategory,isTicketStaff,openTicket,claimTicket,releaseTicket,checkTicketClose,closeTicket,ticketHistory,ticketRecord,privateTranscriptChannel} from './ticket-service.js';
