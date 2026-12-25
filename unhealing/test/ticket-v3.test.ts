import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReason, openModalId, closeModalId, parseTicketModal, reasonOrLegacy, canCloseTicket, transcriptHeader } from '../src/services/ticket-core.js';
import { ticketOpenModal, ticketCloseModal, ticketControlRow, ticketStatusEmbed } from '../src/services/ticket-ui.js';
const sample={number:9,subject:'Report a Member',openerId:'123456789012345678',assigneeId:null,openReason:'I need help with a report',closeReason:'Issue resolved by staff',closedBy:'123456789012345679',createdAt:new Date('2026-12-25T10:00:00Z'),closedAt:new Date('2026-12-25T11:00:00Z'),status:'CLOSED'};
test('reason required and bounded',()=>{assert.equal(normalizeReason('  '),null);assert.equal(normalizeReason('abc'),null);assert.equal(normalizeReason('x'.repeat(1001)),null);assert.equal(normalizeReason('  fixed it  '),'fixed it');});
test('modal category round trips, including punctuation; malformed IDs rejected',()=>{assert.deepEqual(parseTicketModal(openModalId('Report: staff / member')),{kind:'open',category:'Report: staff / member'});assert.ok(openModalId('x'.repeat(80)).length<=100);assert.deepEqual(parseTicketModal(closeModalId(sample.openerId)),{kind:'close',channelId:sample.openerId});assert.equal(parseTicketModal(closeModalId('evil')),null);assert.equal(parseTicketModal('tk:openreason:'),null);});
test('closure authorization and legacy records',()=>{assert.ok(canCloseTicket('a','a',false));assert.ok(canCloseTicket('a','b',true));assert.ok(!canCloseTicket('a','b',false));assert.match(reasonOrLegacy(null),/legacy/);});
test('transcript includes both reasons and identities',()=>{const h=transcriptHeader(sample);for(const v of [sample.openReason,sample.closeReason,sample.openerId,sample.closedBy,'Ticket #9'])assert.ok(h.includes(v));});
test('both native forms require a bounded paragraph reason',()=>{for(const m of [ticketOpenModal('General Support'),ticketCloseModal(sample.openerId)]){const j=m.toJSON();const row=j.components[0];if(!row||!('components' in row))throw new Error('Expected action row');const input=row.components[0] as {required?:boolean;min_length?:number;max_length?:number;custom_id?:string};assert.equal(input.required,true);assert.equal(input.min_length,5);assert.equal(input.max_length,1000);assert.equal(input.custom_id,'reason');}});
test('case header includes both reasons and control states are appropriate',()=>{const j=JSON.stringify(ticketStatusEmbed(sample).toJSON());assert.ok(j.includes(sample.openReason));assert.ok(j.includes(sample.closeReason));assert.match(j,/CLOSED/);const open=ticketControlRow(false).toJSON().components;assert.equal(open[0].disabled,false);assert.equal(open[1].disabled,true);assert.ok(ticketControlRow(true,true).toJSON().components.every(x=>x.disabled));});

import { publicPanel } from '../src/services/panel-ui.js';
import { ticketPanelRow } from '../src/services/ticket-ui.js';
import { parseWelcomeMedia } from '../src/services/welcome-core.js';
const gif='https://media.tenor.com/example/retro.gif';
test('custom support GIF replaces built-in artwork without an attachment or fetch',()=>{
 const p=publicPanel('support','Support','Choose a category',ticketPanelRow(),true,gif);
 assert.ok(JSON.stringify(p.components).includes(gif));assert.equal(p.files,undefined);
 const verify=publicPanel('verification','Verify','Welcome',ticketControlRow(),false,gif);
 assert.ok(!JSON.stringify(verify.components).includes(gif));
 const invalid=publicPanel('support','Support','Choose a category',ticketPanelRow(),false,'http://localhost/x.gif');
 assert.ok(!JSON.stringify(invalid.components).includes('localhost'));
});
test('open ticket headers preserve GIF; closed records never include remote media',()=>{
 assert.equal(ticketStatusEmbed({...sample,status:'OPEN'},gif).toJSON().image?.url,gif);
 assert.equal(ticketStatusEmbed(sample,gif).toJSON().image,undefined);
 assert.equal(ticketStatusEmbed({...sample,status:'OPEN'},'http://localhost/x.gif').toJSON().image,undefined);
 assert.equal(parseWelcomeMedia('none'),null);assert.equal(parseWelcomeMedia(gif),gif);
 assert.throws(()=>parseWelcomeMedia('https://tenor.com/view/example'));
});
