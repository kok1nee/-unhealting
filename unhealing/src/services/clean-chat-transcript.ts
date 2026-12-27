import { archiveStats, decodeArchive, safeAttachmentUrl, type ArchiveTicket, type ArchiveMessage } from './transcript.js';
import { readableArchive } from './readable-transcript.js';
import { reasonOrLegacy } from './ticket-core.js';

type Lookup=(id:string)=>string|undefined;
const single=(s:string)=>s.replace(/[\r\n\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
const name=(m:ArchiveMessage)=>single(m.name||m.tag)||'Unknown user';
const time=(s:string|Date|null)=>s?new Date(s).toISOString().slice(0,19).replace('T',' ')+' UTC':'Not recorded';
const cleanContent=(s:string)=>s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,'');
const indent=(s:string)=>s.split(/\r?\n/).map(v=>'  '+v).join('\n');
function resolver(messages:ArchiveMessage[], lookup:Lookup){
  const byAuthor=new Map(messages.map(m=>[m.authorId,m]));
  const person=(id:string|null,fallback='Unknown user')=>id?(byAuthor.has(id)?name(byAuthor.get(id)!):lookup(id)?single(lookup(id)!)+' (current name)':fallback):fallback;
  const mentions=(s:string,m?:ArchiveMessage)=>cleanContent(s).replace(/<(@!?|@&|#)(\d{15,25})>/g,(raw:string,kind:string,id:string)=>{
    if(m&&Object.hasOwn(m.mentions,raw))return single(m.mentions[raw]);
    if(kind==='@&')return '@Unknown role';if(kind==='#')return '#Unknown channel';return '@'+person(id);
  });
  return {byAuthor,person,mentions};
}
function role(m:ArchiveMessage,t:ArchiveTicket){return m.bot?'Bot':m.authorId===t.openerId?'Member':m.authorId===t.assigneeId||m.authorId===t.closedBy?'Staff':'Participant';}

/** Plain text, conversation first. Keep stored evidence unchanged; put noisy embeds and IDs at the end. */
export function cleanChatArchive(t:ArchiveTicket,guildName:string,lookup:Lookup=()=>undefined):string|null {
  if(t.transcript===null)return null;
  const a=decodeArchive(t.transcript);
  if(!a)return readableArchive(t,guildName,lookup);
  const {byAuthor,person,mentions}=resolver(a.messages,lookup),byId=new Map(a.messages.map(m=>[m.id,m]));
  const lines=[`UNHEALING · Ticket #${String(t.number).padStart(4,'0')}`,`${single(a.guildName||guildName)} / ${single(t.subject||'General support')} / ${t.status==='CLOSED'?'Closed':t.status}`,`Opened by: ${person(t.openerId)}`,`Assigned staff: ${person(t.assigneeId,'Unassigned')}`,`Closed by: ${person(t.closedBy,'Not recorded')}`,`Opened: ${time(t.createdAt)}  |  Closed: ${time(t.closedAt)}`,`Opening reason: ${mentions(reasonOrLegacy(t.openReason))}`,`Closing reason: ${mentions(reasonOrLegacy(t.closeReason))}`,'','CHAT · UTC · oldest first',''];
  if(a.limited)lines.push('Some older messages were omitted by the capture limit.','');
  let day='';const appendix:string[]=[];
  for(const m of a.messages){
    const at=new Date(m.at).toISOString(),date=at.slice(0,10);
    if(day!==date){lines.push(`— ${date} —`,'');day=date;}
    // Skip system/embed-only noise in the chat; retain it verbatim in the appendix below.
    if(m.bot&&!m.content&&!m.attachments.length&&m.embeds.length){
      appendix.push(`[${time(m.at)}] ${name(m)} (Bot)`,...m.embeds.map(v=>indent(mentions(v,m))),'');continue;
    }
    lines.push(`[${at.slice(11,19)}] ${name(m)} (${role(m,t)})${m.editedAt?' [edited]':''}`);
    if(m.replyTo)lines.push(`  ↳ Reply to ${byId.has(m.replyTo)?name(byId.get(m.replyTo)!):'an uncaptured message'}`);
    if(m.content)lines.push(indent(mentions(m.content,m)));
    for(const f of m.attachments)lines.push(`  Attachment: ${single(f.name)}${safeAttachmentUrl(f.url)?' — '+f.url:' (link unavailable)'}`);
    if(m.embeds.length){lines.push('  [Embed details below]');appendix.push(`[${time(m.at)}] ${name(m)}`,...m.embeds.map(v=>indent(mentions(v,m))),'');}
    if(!m.content&&!m.attachments.length&&!m.embeds.length)lines.push('  [No captured text or attachments]');
    lines.push('');
  }
  if(!a.messages.length)lines.push('No messages captured.','');
  if(appendix.length)lines.push('BOT / EMBED DETAILS','',...appendix);
  const ids=new Set([t.openerId,t.assigneeId,t.closedBy,...byAuthor.keys()].filter((v):v is string=>!!v));
  lines.push('RECORD DETAILS',`Captured: ${time(a.capturedAt)} · ${a.messages.length} messages · ${archiveStats(t).duration}`,...[...ids].map(id=>`${person(id)}${byAuthor.has(id)?' (@'+single(byAuthor.get(id)!.tag)+')':''} · ${id}`),'','Confidential staff record. Attachment links may expire; deleted messages and old edits cannot be recovered.','');
  return lines.join('\n');
}

/** A compact preview for the Discord archive embed, not a replacement for the saved transcript. */
export function cleanChatPreview(t:ArchiveTicket,lookup:Lookup=()=>undefined):string|null{
  const a=decodeArchive(t.transcript);if(!a)return null;
  const {mentions}=resolver(a.messages,lookup);
  const rows=a.messages.filter(m=>!m.bot&&(m.content||m.attachments.length)).slice(-4).map(m=>{
    const text=single(mentions(m.content,m))||'[Attachment]';
    const label=`[${new Date(m.at).toISOString().slice(11,16)}] ${name(m).slice(0,60)}: `;
    // Prevent a captured user's markdown from masquerading as an archive heading or link.
    return (label+text.slice(0,130)+(text.length>130?'…':'')).replace(/([\\`*_~|<>\[\]])/g,'\\$1').replace(/@/g,'＠');
  });
  if(!rows.length)return null;
  return rows.join('\n').slice(0,950);
}
