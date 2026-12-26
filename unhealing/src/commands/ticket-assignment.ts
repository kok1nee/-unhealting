import { ChannelType, type Message } from 'discord.js';
import { type Ctx, ephemeral } from './util.js';
import { claimTicket, releaseTicket, ticketStatusEmbed, ticketControlRow, ticketRecord } from '../services/ticket-service.js';
import { getSettings } from '../config/settings.js';
import { UserError } from '../utils/errors.js';
/** Same authorization and atomic assignment as the original ticket buttons. */
export async function ticketAssignment(i:Ctx,action:'claim'|'release'){
  const channel=i.channel;
  if(channel?.type!==ChannelType.GuildText)throw new UserError('Use this command inside an open ticket.');
  await i.deferReply({flags:ephemeral});
  const result=action==='claim'?await claimTicket(channel.id,i.member):await releaseTicket(channel.id,i.member);
  const text=action==='claim'?'Case assigned to you.':'Case returned to the support queue.';
  await i.editReply({content:text,allowedMentions:{parse:[]}});
  // Refresh the original bot-authored case card, never a user-authored message.
  try{
    const latest=await ticketRecord(i.guildId,result.number);
    if(!latest||latest.status!=='OPEN')return;
    const prefix=`CASE #${String(result.number).padStart(4,'0')}  |`;
    const isHeader=(m:Message)=>m.author.id===i.client.user.id&&!!m.embeds[0]?.title?.startsWith(prefix)&&m.components.length>0;
    let header=(await channel.messages.fetch({limit:100})).find(isHeader);
    if(!header)header=(await channel.messages.fetch({after:channel.id,limit:100})).find(isHeader);
    const media=header?.embeds[0]?.image?.url??(await getSettings(i.guildId)).tickets.mediaUrl;
    const payload={embeds:[ticketStatusEmbed(latest,media)],components:[ticketControlRow(!!latest.assigneeId)],allowedMentions:{parse:[] as never[]}};
    if(header)await header.edit(payload);
    else await channel.send(payload);
  }catch{/* Assignment is saved even if the card cannot be refreshed. */}
  await channel.send({content:`Staff member ${i.member} ${action==='claim'?'claimed':'released'} this case.`,allowedMentions:{parse:[]}}).catch(()=>undefined);
}
