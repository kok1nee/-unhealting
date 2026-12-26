import type { Guild, Message } from 'discord.js';
import { readableArchive } from './readable-transcript.js';
import { archiveHtml, archiveStats, decodeArchive, type ArchiveTicket, type ArchiveMessage } from './transcript.js';
import { ticketStatusEmbed } from './ticket-ui.js';

/** Capture snapshot data only; never fetch external media or attempt to recover deleted messages. */
export function captureMessage(m:Message):ArchiveMessage {
 const mentions:Record<string,string>={};
 for(const u of m.mentions.users.values()){
   const name=m.mentions.members?.get(u.id)?.displayName??u.globalName??u.username;
   mentions[`<@${u.id}>`]='@'+name; mentions[`<@!${u.id}>`]='@'+name;
 }
 for(const r of m.mentions.roles.values())mentions[`<@&${r.id}>`] = '@'+r.name;
 for(const c of m.mentions.channels.values())if('name' in c)mentions[`<#${c.id}>`]='#'+c.name;
 return {id:m.id,authorId:m.author.id,name:m.member?.displayName??m.author.globalName??m.author.username,tag:m.author.tag,bot:m.author.bot,avatarUrl:m.author.displayAvatarURL?.({extension:'png',size:64}),at:m.createdAt.toISOString(),editedAt:m.editedAt?.toISOString()??null,content:m.content,replyTo:m.reference?.messageId??null,
   attachments:[...m.attachments.values()].map(a=>({name:a.name??'Attachment',url:a.url,size:a.size})),
   embeds:m.embeds.map(e=>[e.author?.name,e.title,e.description,...e.fields.map(f=>`${f.name}: ${f.value}`),e.footer?.text].filter(Boolean).join('\n')).filter(Boolean),mentions};
}
// Resolve at most three case identities, prefer the captured name, and label current-name fallbacks.
async function caseNames(t:ArchiveTicket,guild:Guild){
 const captured=new Set(decodeArchive(t.transcript)?.messages.map(m=>m.authorId)??[]);
 const names=new Map<string,string>();
 const ids=[...new Set([t.openerId,t.assigneeId,t.closedBy].filter((id):id is string=>!!id))].filter(id=>!captured.has(id));
 await Promise.all(ids.map(async id=>{
  const cached=guild.members.cache.get(id)?.displayName??guild.client.users.cache.get(id)?.username;
  if(cached){names.set(id,cached);return;}
  let timer:ReturnType<typeof setTimeout>|undefined;
  try{const user=await Promise.race([guild.client.users.fetch(id).catch(()=>null),new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),2000);timer.unref();})]);if(user)names.set(id,user.globalName??user.username);}finally{if(timer)clearTimeout(timer);}
 }));
 return (id:string)=>names.get(id)??guild.members.cache.get(id)?.displayName??guild.client.users.cache.get(id)?.username;
}
export async function ticketArchivePayload(t:ArchiveTicket,guild:Guild,format:'html'|'text'='html'){
 const guildName=guild.name;
 const lookup=await caseNames(t,guild);
 const e=ticketStatusEmbed(t), stats=archiveStats(t);
 const stem=`ticket-${String(t.number).padStart(4,'0')}`;
 let doc=format==='html'?archiveHtml(t,guildName,lookup):readableArchive(t,guildName,lookup),ext=format==='html'?'html':'txt';
 if(doc&&Buffer.byteLength(doc)>7_000_000&&ext==='html'){doc=readableArchive(t,guildName,lookup);ext='txt';}
 if(t.status==='CLOSED')e.addFields({name:'Case duration',value:stats.duration,inline:true},{name:'Messages captured',value:stats.messages===null?(doc?'Legacy record':'Not saved'):String(stats.messages)+(stats.limited?' (limited)':''),inline:true});
 e.addFields({name:'Transcript',value:doc?(ext==='html'?'Open the attached HTML file in your browser to view the chat. Case details and bot logs can be expanded.':format==='text'?'Readable conversation attached. Open the text file to see names, roles and messages.':'Large record: readable text export attached.'):'No saved transcript is available.'});
 e.setFooter({text:'UNHEALING / CASE ARCHIVE • CONFIDENTIAL'});
 return {embeds:[e],...(doc?{files:[{attachment:Buffer.from(doc,'utf8'),name:`${stem}.${ext}`}]}:{}),allowedMentions:{parse:[] as never[]}};
}
