import type { Message } from 'discord.js';
import { archiveHtml, archiveStats, archiveText, type ArchiveTicket, type ArchiveMessage } from './transcript.js';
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
 return {id:m.id,authorId:m.author.id,name:m.member?.displayName??m.author.globalName??m.author.username,tag:m.author.tag,bot:m.author.bot,at:m.createdAt.toISOString(),editedAt:m.editedAt?.toISOString()??null,content:m.content,replyTo:m.reference?.messageId??null,
   attachments:[...m.attachments.values()].map(a=>({name:a.name??'Attachment',url:a.url,size:a.size})),
   embeds:m.embeds.map(e=>[e.author?.name,e.title,e.description,...e.fields.map(f=>`${f.name}: ${f.value}`),e.footer?.text].filter(Boolean).join('\n')).filter(Boolean),mentions};
}
export function ticketArchivePayload(t:ArchiveTicket,guildName:string,format:'html'|'text'='html'){
 const e=ticketStatusEmbed(t), stats=archiveStats(t);
 const stem=`ticket-${String(t.number).padStart(4,'0')}`;
 let doc=format==='html'?archiveHtml(t,guildName):archiveText(t),ext=format==='html'?'html':'txt';
 if(doc&&Buffer.byteLength(doc)>7_000_000&&ext==='html'){doc=archiveText(t);ext='txt';}
 if(t.status==='CLOSED')e.addFields({name:'Case duration',value:stats.duration,inline:true},{name:'Messages captured',value:stats.messages===null?(doc?'Legacy record':'Not saved'):String(stats.messages)+(stats.limited?' (limited)':''),inline:true});
 e.addFields({name:'Transcript',value:doc?(ext==='html'?'Open the attached HTML file in your browser for the readable case archive.':format==='text'?'Plain-text record attached.':'Large record: plain-text export attached.'):'No saved transcript is available.'});
 e.setFooter({text:'UNHEALING / CASE ARCHIVE • CONFIDENTIAL'});
 return {embeds:[e],...(doc?{files:[{attachment:Buffer.from(doc,'utf8'),name:`${stem}.${ext}`}]}:{}),allowedMentions:{parse:[] as never[]}};
}
