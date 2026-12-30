import { ChannelType, PermissionFlagsBits as P, type GuildMember, type Guild, type TextChannel, type Message } from 'discord.js';
import { prisma } from '../db.js';
import { getSettings, getTicketSettings, ticketsSchema } from '../config/settings.js';
import { activeTicketChoices } from './ticket-options.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { sectionEmbed } from '../theme.js';
import { normalizeReason, canCloseTicket, reasonOrLegacy } from './ticket-core.js';
import { encodeArchive } from './transcript.js';
import { captureMessage, ticketArchivePayload } from './ticket-archive.js';
import { ticketStatusEmbed, ticketControlRow } from './ticket-ui.js';
export { ticketPanelRow, ticketControlRow, ticketOpenModal, ticketCloseModal, ticketStatusEmbed } from './ticket-ui.js';

function reason(raw:string){const v=normalizeReason(raw);if(!v)throw new UserError('Enter a reason between 5 and 1,000 characters.');return v;}
export async function isTicketStaff(member:GuildMember){const s=(await getSettings(member.guild.id)).tickets;return member.permissions.has(P.ManageChannels)||!!(s.staffRoleId&&member.roles.cache.has(s.staffRoleId));}

export async function ticketCategory(member:GuildMember,category?:string){
 const guild=member.guild,s=await getTicketSettings(guild.id);
 if(!s.staffRoleId||s.staffRoleId===guild.id||!guild.roles.cache.has(s.staffRoleId))throw new UserError('Ticket staff role is not configured correctly. Ask an admin to update ticket setup.');
 const selected=category??activeTicketChoices(s.choices,s.disabledChoices)[0];
 if(!selected)throw new UserError('All ticket departments are currently closed. Please try again later.');
 if(!s.choices.includes(selected))throw new UserError('This ticket panel is outdated. Use the newest panel.');
 if(s.disabledChoices.includes(selected))throw new UserError('This ticket department is currently closed. Please choose another option.');
 return selected;
}

/** The database reservation is serializable: parallel modal submissions cannot bypass the per-user limit. */
export async function openTicket(member:GuildMember,subject:string,rawReason:string){
 const opening=reason(rawReason),guild=member.guild;
 await ticketCategory(member,subject);
 const s=await getTicketSettings(guild.id),staffId=s.staffRoleId,bot=guild.members.me;
 if(!bot||!staffId||staffId===guild.id||!guild.roles.cache.has(staffId)||!activeTicketChoices(s.choices,s.disabledChoices).includes(subject))throw new UserError('Ticket configuration changed. Please try again.');
 for(let attempt=0;attempt<5;attempt++){
  let ticket;
  try{
   ticket=await prisma.$transaction(async tx=>{
    // A modal opened before a category was disabled cannot create a new ticket afterwards.
    const config=await tx.guildConfig.findUnique({where:{guildId:guild.id},select:{tickets:true}});
    const current=ticketsSchema.parse(config?.tickets??{});
    if(!activeTicketChoices(current.choices,current.disabledChoices).includes(subject))throw new UserError('This ticket department is currently closed or has changed.');
    if(current.staffRoleId!==staffId||current.categoryId!==s.categoryId)throw new UserError('Ticket configuration changed. Open the panel again.');
    const open=await tx.ticket.count({where:{guildId:guild.id,openerId:member.id,status:'OPEN'}});
    if(open>=current.maxOpenPerUser)throw new UserError('You already have the maximum number of open tickets.');
    const last=await tx.ticket.aggregate({where:{guildId:guild.id},_max:{number:true}});
    return tx.ticket.create({data:{guildId:guild.id,number:(last._max.number??0)+1,openerId:member.id,subject,openReason:opening}});
   },{isolationLevel:'Serializable'});
  }catch(e){if(['P2002','P2034'].includes((e as {code?:string})?.code??''))continue;throw e;}
  let channel:TextChannel|undefined;
  try{
   channel=await guild.channels.create({name:`ticket-${String(ticket.number).padStart(4,'0')}`,type:ChannelType.GuildText,parent:s.categoryId??undefined,topic:`Ticket #${ticket.number} · opener ${member.id}`,permissionOverwrites:[
    {id:guild.id,deny:[P.ViewChannel]},
    {id:member.id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.AttachFiles]},
    {id:bot.id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.ManageChannels,P.EmbedLinks,P.AttachFiles]},
    {id:staffId,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.ManageMessages]},
   ]});
   const saved=await prisma.ticket.update({where:{id:ticket.id},data:{channelId:channel.id}});
   await channel.send({content:`${member} <@&${staffId}>`,embeds:[ticketStatusEmbed(saved,s.mediaUrl)],components:[ticketControlRow()],allowedMentions:{parse:[],users:[member.id],roles:[staffId]}});
   return {ticket:saved,channel};
  }catch(e){
   if(channel){try{await channel.delete('Failed ticket initialization');}catch{log.warn('ticket initialization failed; private channel retained',{ticket:ticket.id});throw e;}}
   await prisma.ticket.delete({where:{id:ticket.id}}).catch(()=>undefined);throw e;
  }
 }
 throw new UserError('Could not allocate a ticket number. Please try again.');
}

export async function claimTicket(channelId:string,staff:GuildMember){
 if(!await isTicketStaff(staff))throw new UserError('Only staff can claim tickets.');
 const r=await prisma.ticket.updateMany({where:{guildId:staff.guild.id,channelId,status:'OPEN',assigneeId:null},data:{assigneeId:staff.id}});
 if(r.count!==1)throw new UserError('This ticket is already claimed or closed.');
 return prisma.ticket.findFirstOrThrow({where:{guildId:staff.guild.id,channelId}});
}
export async function releaseTicket(channelId:string,staff:GuildMember){
 if(!await isTicketStaff(staff))throw new UserError('Only staff can release tickets.');
 const override=staff.permissions.has(P.ManageChannels);
 const r=await prisma.ticket.updateMany({where:{guildId:staff.guild.id,channelId,status:'OPEN',assigneeId:override?{not:null}:staff.id},data:{assigneeId:null}});
 if(r.count!==1)throw new UserError('Only the assigned staff member or a channel manager can release this open ticket.');
 return prisma.ticket.findFirstOrThrow({where:{guildId:staff.guild.id,channelId}});
}
export async function checkTicketClose(channelId:string,closer:GuildMember){
 const t=await prisma.ticket.findFirst({where:{guildId:closer.guild.id,channelId,status:'OPEN'}});
 if(!t)throw new UserError('This is not an open ticket.');
 if(!canCloseTicket(t.openerId,closer.id,await isTicketStaff(closer)))throw new UserError('Only the opener or staff can close this ticket.');
 // UNHEALING booster close guard: use the staff review workflow before closing.
 const booster=await prisma.boosterRequest.findUnique({where:{ticketId:t.id},select:{status:true}});
 if(booster&&!['APPROVED','DENIED'].includes(booster.status))throw new UserError('Use the booster review buttons to approve or deny this request before closing.');
 return t;
}

/** An explicit transcript channel must be hidden from @everyone and readable by ticket staff. */
export function privateTranscriptChannel(guild:Guild,id:string|null,staffId:string|null){
 const ch=id?guild.channels.cache.get(id):null,me=guild.members.me,staff=staffId?guild.roles.cache.get(staffId):null;
 if(!ch||ch.type!==ChannelType.GuildText||!me||!staff||staff.id===guild.id)return null;
 if(ch.permissionsFor(guild.roles.everyone).has(P.ViewChannel)||!ch.permissionsFor(staff).has(P.ViewChannel)||!ch.permissionsFor(me).has([P.ViewChannel,P.SendMessages,P.AttachFiles,P.EmbedLinks]))return null;
 return ch;
}
async function conversation(channel:TextChannel){
 const me=channel.guild.members.me;
 if(!me||!channel.permissionsFor(me).has([P.ViewChannel,P.ReadMessageHistory]))throw new Error('Missing history permission');
 const messages:Message[]=[];let before:string|undefined;
 // Fail closed if history cannot be read: never delete an enabled-transcript ticket without saving its history.
 for(let page=0;page<3;page++){
  const batch=await channel.messages.fetch({limit:100,...(before?{before}:{})});
  const items=[...batch.values()].sort((a,b)=>b.createdTimestamp-a.createdTimestamp||(BigInt(a.id)>BigInt(b.id)?-1:1));
  messages.push(...items);if(items.length<100)break;before=items[items.length-1].id;
 }
 return encodeArchive({version:2,capturedAt:new Date().toISOString(),guildName:channel.guild.name,channelName:channel.name,limited:messages.length>=300,messages:messages.reverse().map(captureMessage)});
}
export async function closeTicket(channel:TextChannel,closer:GuildMember,rawReason:string){
 const closing=reason(rawReason),t=await checkTicketClose(channel.id,closer);
 if(channel.guild.id!==closer.guild.id)throw new UserError('This ticket is not in your server.');
 const settings=await getSettings(channel.guild.id),s=settings.tickets;
 let chat:string|null=null;
 if(s.transcripts||t.subject==='Booster / Custom Role Request'){try{chat=await conversation(channel);}catch{throw new UserError('Could not read ticket history. Check Read Message History permission and retry. Ticket stays open.');}}
 const closedAt=new Date();
 // Claim/release and close cannot change a closed ticket. Use the latest assignee for the final record.
 const saved=await prisma.$transaction(async tx=>{
  const r=await tx.ticket.updateMany({where:{id:t.id,status:'OPEN'},data:{status:'CLOSED',closedAt,closedBy:closer.id,closeReason:closing}});
  if(r.count!==1)throw new UserError('This ticket is already closed.');
  const current=await tx.ticket.findUniqueOrThrow({where:{id:t.id}});
  if(chat!==null)return tx.ticket.update({where:{id:t.id},data:{transcript:chat}});
  return current;
 });
 // Persist first, then deliver best-effort notifications. No reason or transcript goes into a public log.
 await channel.permissionOverwrites.edit(saved.openerId,{SendMessages:false}).catch(()=>undefined);
 await channel.send({embeds:[ticketStatusEmbed(saved)],components:[ticketControlRow(!!saved.assigneeId,true)],allowedMentions:{parse:[]}}).catch(()=>undefined);
 const logCh=privateTranscriptChannel(channel.guild,s.transcriptChannelId,s.staffRoleId);
 if(logCh&&logCh.id!==channel.id){await ticketArchivePayload(saved,channel.guild).then(payload=>logCh.send(payload)).catch(()=>log.warn('private ticket transcript delivery failed',{ticket:saved.id}));}
 const opener=await channel.client.users.fetch(saved.openerId).catch(()=>null);
 if(opener)await opener.send({embeds:[sectionEmbed('Support / Case closed',`Ticket #${saved.number} closed in ${channel.guild.name}`,'Your ticket has been closed.','ok').addFields({name:'Category',value:saved.subject||'General support'},{name:'Closing reason',value:reasonOrLegacy(saved.closeReason)})],allowedMentions:{parse:[]}}).catch(()=>undefined);
 setTimeout(()=>void channel.delete(`Ticket #${saved.number} closed by ${closer.user.tag}`).catch(()=>log.warn('closed ticket channel cleanup failed',{ticket:saved.id})),8000).unref();
 return saved;
}
export const ticketHistory=(guildId:string,userId?:string)=>prisma.ticket.findMany({where:{guildId,...(userId?{openerId:userId}:{})},orderBy:{number:'desc'},take:10});
export const ticketRecord=(guildId:string,number:number)=>prisma.ticket.findUnique({where:{guildId_number:{guildId,number}}});
