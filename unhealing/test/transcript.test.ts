import {test} from 'node:test';
import assert from 'node:assert/strict';
import { archiveHtml, archiveText, archiveStats, encodeArchive, decodeArchive, safeAttachmentUrl, type ArchiveMessage, type ArchiveCapture, type ArchiveTicket } from '../src/services/transcript.js';
const first:ArchiveMessage={id:'123456789012345680',authorId:'123456789012345678',name:'Nova',tag:'nova',bot:false,at:'2026-12-26T14:00:00.000Z',editedAt:null,replyTo:null,content:'I need help with verification.\nThank you.',attachments:[],embeds:[],mentions:{}};
const second:ArchiveMessage={...first,id:'123456789012345681',authorId:'123456789012345679',name:'Atlas',tag:'atlas',at:'2026-12-26T14:02:00.000Z',replyTo:first.id,editedAt:'2026-12-26T14:03:00.000Z',content:'Hi <@123456789012345678>, I can help.',mentions:{'<@123456789012345678>':'@Nova'},attachments:[{name:'guide.png',size:8192,url:'https://cdn.discordapp.com/attachments/123/456/guide.png?ex=1&is=2'}],embeds:['Support guide\nStep one']};
const cap:ArchiveCapture={version:2,capturedAt:'2026-12-26T14:08:00.000Z',guildName:'UNHEALING',channelName:'ticket-0020',limited:false,messages:[first,second]};
const sample:ArchiveTicket={number:20,subject:'General Support',openerId:first.authorId,assigneeId:second.authorId,openReason:'Unable to verify membership.',closeReason:'Verification completed successfully.',closedBy:second.authorId,createdAt:new Date(first.at),closedAt:new Date(cap.capturedAt),status:'CLOSED',transcript:encodeArchive(cap)};
test('structured archive round trip and human-readable metadata',()=>{
 assert.deepEqual(decodeArchive(sample.transcript),cap);assert.deepEqual(archiveStats(sample),{messages:2,participants:2,limited:false,duration:'8m 0s'});
 const html=archiveHtml(sample)!;for(const term of ['Case #0020','Nova','Atlas','OPENER','ASSIGNED','@Nova','8.0 KB','Opening reason','Closing reason','Reply to Nova','edited 2026-12-26','Open file','Conversation timeline'])assert.ok(html.includes(term),term);
 assert.match(html,/ex=1&amp;is=2/);assert.match(archiveText(sample)!,/\[Attachment\] guide.png/);assert.match(archiveText(sample)!,/Verification completed successfully/);
});
test('unsafe content stays inert, only approved attachment links become clickable',()=>{
 const evil='<script>alert(1)</script><img src=x onerror=alert(1)>';const m={...first,name:evil,content:evil,embeds:[evil],attachments:[{name:evil,url:'javascript:alert(1)',size:10}]};
 const html=archiveHtml({...sample,subject:evil,openReason:evil,transcript:encodeArchive({...cap,guildName:evil,messages:[m]})})!;
 assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img src=x'));assert.ok(!html.includes('href="javascript:'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes("default-src 'none'"));
 for(const u of ['http://cdn.discordapp.com/attachments/1/2/x.png','https://cdn.discordapp.com.evil.test/attachments/1/2/x.png','https://evil.test/attachments/1/2/x.png','https://a@cdn.discordapp.com/attachments/1/2/x.png','https://cdn.discordapp.com:8443/attachments/1/2/x.png'])assert.equal(safeAttachmentUrl(u),null);
});
test('legacy records remain byte-identical in plain-text export and render safely',()=>{
 const legacy='Old record\n--- Conversation (up to 300 latest messages, oldest first) ---\n[2026-12-26T14:00:00.000Z] Old user: <script>bad</script>\nsecond line';const t={...sample,transcript:legacy};assert.equal(archiveText(t),legacy);const html=archiveHtml(t)!;assert.match(html,/Legacy plain-text record/);assert.match(html,/Old user/);assert.match(html,/Original archived text/);assert.ok(!html.includes('<script>'));assert.equal(archiveStats(t).messages,null);
});
test('bounded archive retains latest complete rows and flags omissions',()=>{
 const messages=Array.from({length:310},(_,i)=>({...first,id:String(123456789012345680n+BigInt(i)),content:'<&"'.repeat(1400)}));const encoded=encodeArchive({...cap,messages});const result=decodeArchive(encoded)!;assert.ok(new TextEncoder().encode(encoded).length<=900_000);assert.ok(result.limited);assert.ok(result.messages.length<=300);assert.equal(result.messages.at(-1)?.id,messages.at(-1)?.id);assert.ok(result.messages.every(m=>m.content.length===4200));assert.match(archiveHtml({...sample,transcript:encoded})!,/older messages may be omitted/);
});
test('missing and malformed structured records have safe fallbacks',()=>{
 assert.equal(archiveHtml({...sample,transcript:null}),null);assert.equal(archiveText({...sample,transcript:null}),null);assert.equal(decodeArchive('UNHEALING_TRANSCRIPT_V2\n{}'),null);assert.ok(archiveHtml({...sample,transcript:'UNHEALING_TRANSCRIPT_V2\n{}'})?.includes('Legacy'));
});


test('chat-first view keeps case metadata and bot logs collapsible',()=>{
 const bot={...first,id:'123456789012345682',bot:true,name:'Bot',content:'System log',avatarUrl:'https://cdn.discordapp.com/avatars/123456789012345678/abc.png?size=128'};
 const html=archiveHtml({...sample,transcript:encodeArchive({...cap,messages:[first,second,bot]})})!;
 assert.match(html,/<details class="case-details"><summary>/);
 assert.match(html,/<article class="message member"/);
 assert.match(html,/<article class="message staff"/);
 assert.match(html,/<details class="bot-record"><summary>Show bot message/);
 assert.match(html,/class="avatar-image" src="https:\/\/cdn\.discordapp\.com\/avatars\/123456789012345678\/abc\.png\?size=64"/);
 assert.match(html,/<details class="messageid"><summary>Message details/);
 assert.match(html,/System log/);
 const unsafe=archiveHtml({...sample,transcript:encodeArchive({...cap,messages:[{...first,avatarUrl:'https://evil.example/avatars/123456789012345678/abc.png'}]})})!;
 assert.ok(!unsafe.includes('class="avatar-image"'));
});
