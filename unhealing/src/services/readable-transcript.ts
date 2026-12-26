import { archiveStats, decodeArchive, safeAttachmentUrl, type ArchiveTicket, type ArchiveMessage } from './transcript.js';
import { reasonOrLegacy } from './ticket-core.js';

type NameLookup = (id:string)=>string|undefined;
const line=(s:string)=>s.replace(/[\r\n\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
const date=(s:Date|string|null)=>{if(!s)return 'Not recorded'; const d=new Date(s);return Number.isFinite(d.getTime())?d.toISOString().slice(0,19).replace('T',' ')+' UTC':'Unknown time';};
const indent=(s:string)=>s.split(/\r?\n/).map(l=>'    '+l).join('\n');
const separator='--------------------------------------------------';
const marker='--- Conversation (up to 300 latest messages, oldest first) ---';
/** Readable export only: never alters the stored evidence or invents a historical identity. */
export function readableArchive(t:ArchiveTicket,guildName:string,lookup:NameLookup=()=>undefined):string|null{
 if(t.transcript===null)return null;
 const a=decodeArchive(t.transcript),stats=archiveStats(t);
 const people=new Map<string,ArchiveMessage>();
 for(const m of a?.messages??[])people.set(m.authorId,m);
 const person=(id:string|null,missing:string)=>{
  if(!id)return missing;
  const snap=people.get(id);
  if(snap)return line(snap.name||snap.tag)||'Unknown user';
  const current=lookup(id);
  return current?line(current)+' (current name)':'Unknown user (ID: '+id+')';
 };
 const resolve=(content:string,m?:ArchiveMessage)=>content.replace(/<(@!?|@&|#)(\d{15,25})>/g,(raw:string,kind:string,id:string)=>{
  if(m&&Object.hasOwn(m.mentions,raw))return line(m.mentions[raw]);
  if(kind==='@&')return '@Unknown role ('+id+')';
  if(kind==='#')return '#Unknown channel ('+id+')';
  return '@'+person(id,'Unknown user');
 });
 const reason=(s:string|null)=>indent(resolve(reasonOrLegacy(s)));
 const role=(m:ArchiveMessage)=>[m.bot?'BOT':'',m.authorId===t.openerId?'MEMBER / OPENER':'',m.authorId===t.assigneeId?'ASSIGNED STAFF':'',m.authorId===t.closedBy?'CLOSED CASE':''].filter(Boolean).join(' | ')||'PARTICIPANT';
 const heading=[`UNHEALING | TICKET #${String(t.number).padStart(4,'0')}`,line(a?.guildName||guildName)+' | '+line(t.subject||'General support'),t.status==='CLOSED'?'CLOSED CASE':line(t.status),'',separator,'CASE DETAILS',separator,`Opened by: ${person(t.openerId,'Unknown')}`,`Assigned staff: ${person(t.assigneeId,'Unassigned')}`,`Closed by: ${person(t.closedBy,'Not recorded')}`,`Opened: ${date(t.createdAt)}`,`Closed: ${date(t.closedAt)}`,`Duration: ${stats.duration}`,...(a?[`Messages: ${a.messages.length}${a.limited?' (capture limited)':''} | Participants: ${stats.participants}`]:[]),'','OPENING REASON',reason(t.openReason),'','CLOSING REASON',reason(t.closeReason),'',separator,'CONVERSATION | oldest first | UTC',separator,''];
 const rows:string[]=[];
 if(a){
  if(a.limited)rows.push('Note: older messages may be omitted by the capture limit.','');
  const byId=new Map(a.messages.map(m=>[m.id,m]));
  for(const m of a.messages){
   const name=line(m.name||m.tag)||'Unknown user',tag=line(m.tag);
   rows.push(`${date(m.at)} | ${name}${tag&&tag.toLowerCase()!==name.toLowerCase()?' (@'+tag+')':''} [${role(m)}]${m.editedAt?' (edited)':''}`);
   if(m.replyTo){const other=byId.get(m.replyTo);rows.push(indent(other?'Reply to '+line(other.name||other.tag):'Reply to an uncaptured message (ID: '+m.replyTo+')'));}
   if(m.content)rows.push(indent(resolve(m.content,m)));
   for(const e of m.embeds)rows.push(indent('Bot / embed details:\n'+resolve(e,m)));
   for(const f of m.attachments)rows.push(indent('Attachment: '+line(f.name)+(safeAttachmentUrl(f.url)?'\n'+f.url:' (link unavailable)')));
   if(!m.content&&!m.embeds.length&&!m.attachments.length)rows.push('    [No captured text or attachments]');
   rows.push('');
  }
  if(!a.messages.length)rows.push('No messages were captured.','');
 }else{
  rows.push('Legacy archive: names and message boundaries are based on saved text. Author IDs were not stored separately.','');
  const at=t.transcript.indexOf(marker),body=at<0?t.transcript:t.transcript.slice(at+marker.length).replace(/^\r?\n/,'');
  if(at<0){rows.push('Original record (no recognized conversation header):',indent(resolve(body)));}
  else for(const l of body.split('\n')){
   const hit=/^\[(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z)\] ([^:\r\n]{1,160}): (.*)$/.exec(l);
   if(hit)rows.push('',`${date(hit[1])} | ${line(hit[2])}`,indent(resolve(hit[3])));else rows.push(indent(resolve(l)));
  }
 }
 const directory=new Map<string,string>();for(const id of [t.openerId,t.assigneeId,t.closedBy])if(id)directory.set(id,person(id,'Unknown'));
 for(const [id,m] of people)directory.set(id,`${line(m.name||m.tag)} (@${line(m.tag)})`);
 return [...heading,...rows,'',separator,'IDENTITY REFERENCE | IDs for evidence only',separator,...Array.from(directory,([id,name])=>`${name} | ${id}`),'','Confidential staff record. Attachment links may expire. Deleted messages and previous edit versions are not recoverable.',''].join('\n');
}
