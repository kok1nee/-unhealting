import {test} from 'node:test';
import assert from 'node:assert/strict';
import { activeTicketChoices, setTicketChoiceState } from '../src/services/ticket-options.js';
import { ticketPanelRow } from '../src/services/ticket-ui.js';
import { buildTicketOptionsCommand } from '../src/services/ticket-controls.js';
import { buildCommand, findHandler } from '../src/commands/index.js';
import { buildShortCommands } from '../src/commands/shortcuts.js';
import { parseStaffId, staffId } from '../src/commands/shortcut-core.js';
import { helpPages } from '../src/services/help-core.js';
import { cleanChatArchive, cleanChatPreview } from '../src/services/clean-chat-transcript.js';
import { encodeArchive, type ArchiveMessage, type ArchiveTicket } from '../src/services/transcript.js';

test('economy and casino no longer register or route; other modules remain',()=>{
 const commands=buildCommand().toJSON().options?.map(o=>o.name)??[];
 for(const n of ['economy','eco','balance','bal','casino','gambling']) {
  assert.ok(!commands.includes(n));assert.ok(!buildShortCommands().some(c=>c.name===n));assert.equal(findHandler(n,'balance'),undefined);
 }
 assert.ok(!Object.hasOwn(helpPages,'economy'));assert.ok(commands.includes('level'));assert.ok(commands.includes('music'));
});
test('ticket availability preserves category order, supports all closed, and is idempotent',()=>{
 const choices=['General Support','Staff Application','Other'];
 const disabled=setTicketChoiceState(choices,[],'Staff Application',false);
 assert.deepEqual(disabled,['Staff Application']);assert.deepEqual(activeTicketChoices(choices,disabled),['General Support','Other']);
 assert.deepEqual(setTicketChoiceState(choices,disabled,'Staff Application',false),disabled);
 assert.deepEqual(setTicketChoiceState(choices,disabled,'Staff Application',true),[]);
 assert.throws(()=>setTicketChoiceState(choices,disabled,'Fake',true));
 assert.deepEqual(activeTicketChoices(choices,choices),[]);
 const empty=ticketPanelRow([]).toJSON().components[0] as {disabled?:boolean;options?:{value:string}[]};
 assert.equal(empty.disabled,true);assert.equal(empty.options?.[0]?.value,'__closed__');
 const row=ticketPanelRow(activeTicketChoices(choices,disabled)).toJSON().components[0] as {options?:{value:string}[]};
 assert.deepEqual(row.options?.map(o=>o.value),['General Support','Other']);
});
test('context command is guild-only and restricted to Manage Server; staff shortcut is actor bound',()=>{
 const c=buildTicketOptionsCommand().toJSON();assert.equal(c.name,'Manage ticket options');assert.equal(c.type,3);assert.equal(c.default_member_permissions,'32');assert.deepEqual(c.contexts,[0]);
 const a='123456789012345678',b='123456789012345679';const id=staffId('quick','ticket-options',a);
 assert.deepEqual(parseStaffId(id,a),{kind:'quick',key:'ticket-options'});assert.equal(parseStaffId(id,b),null);
 assert.equal(typeof findHandler('ticket','options'),'function');
});
test('ticket transcript is plain text, readable, includes attachments and names, and keeps bot logs separate',()=>{
 const opener='123456789012345678',staff='123456789012345679';
 const m:ArchiveMessage={id:'123456789012345680',authorId:opener,name:'Nova',tag:'nova',bot:false,at:'2026-12-26T14:00:00.000Z',editedAt:null,replyTo:null,content:'Need help',attachments:[],embeds:[],mentions:{}};
 const t:ArchiveTicket={number:20,subject:'Support',openerId:opener,assigneeId:staff,closedBy:staff,openReason:'Need help',closeReason:'Fixed',createdAt:new Date(m.at),closedAt:new Date('2026-12-26T14:03:00Z'),status:'CLOSED',transcript:encodeArchive({version:2,capturedAt:'2026-12-26T14:03:00Z',guildName:'UNHEALING',channelName:'ticket-0020',limited:false,messages:[m,{...m,id:'123456789012345681',authorId:staff,name:'Atlas',tag:'atlas',content:'Hi <@'+opener+'>',mentions:{['<@'+opener+'>']:'@Nova'},replyTo:m.id,attachments:[{name:'proof.png',url:'https://cdn.discordapp.com/attachments/123/456/proof.png',size:25}]},{...m,id:'123456789012345682',authorId:'123456789012345683',name:'Bot',tag:'bot',bot:true,content:'',embeds:['Case information']}]})};
 const doc=cleanChatArchive(t,'UNHEALING')!;
 assert.match(doc,/\[14:00:00\] Nova \(Member\)\n  Need help/);assert.match(doc,/Atlas \(Staff\)/);assert.match(doc,/Hi @Nova/);assert.match(doc,/Reply to Nova/);assert.match(doc,/Attachment: proof.png/);assert.match(doc,/BOT \/ EMBED DETAILS/);assert.match(doc,/Case information/);assert.ok(!doc.includes('<!doctype html>'));assert.ok(!doc.split('RECORD DETAILS')[0].includes(opener));
 assert.ok(cleanChatPreview(t)?.includes('Need help'));assert.ok(!cleanChatPreview(t)?.includes('Case information'));assert.equal(cleanChatArchive({...t,transcript:null},'UNHEALING'),null);
});
