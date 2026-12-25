import {test} from 'node:test';
import assert from 'node:assert/strict';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,StringSelectMenuBuilder,MessageFlags} from 'discord.js';
import {publicPanel} from '../src/services/panel-ui.js';
import {categoryHint,panelHeading,panelSettingValue,settingsSnapshot} from '../src/services/panel-core.js';
test('settings are readable, bounded, and neutralize markdown and mentions',()=>{
 assert.equal(panelSettingValue(true),'On');assert.equal(panelSettingValue(false),'Off');assert.equal(panelSettingValue(null),'Not set');
 assert.equal(panelSettingValue('`@everyone\nhello'),'ˋ＠everyone hello');assert.ok(panelSettingValue('x'.repeat(1000)).length<=150);
 assert.ok(settingsSnapshot(Object.fromEntries(Array.from({length:200},(_,i)=>['field'+i,'x'.repeat(300)]))).length<=3500);
});
test('panel copy preserves custom category values and handles unusual keys',()=>{
 assert.equal(categoryHint('Report a Member'),'Report a rule violation');assert.equal(categoryHint('Custom'),undefined);assert.equal(categoryHint('__proto__'),undefined);
 assert.equal(panelHeading(' My\nPanel '),'## My Panel');
});
test('verification panel uses V2 only and preserves the current button ID',()=>{
 const row=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('verify:go').setStyle(ButtonStyle.Primary).setLabel('Verify'));
 const p=publicPanel('verification','Verify','Welcome',row,false);
 assert.equal(p.flags,MessageFlags.IsComponentsV2);assert.equal(p.embeds,undefined);assert.equal(p.content,undefined);assert.equal(p.files,undefined);
 const json=JSON.stringify(p.components);assert.match(json,/verify:go/);assert.match(json,/Welcome/);
});
test('ticket V2 panel preserves exact select values and disables pings',()=>{
 const row=new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId('tk:select').addOptions({label:'Custom',value:'Custom'}));
 const p=publicPanel('support','Custom title','Custom message',row,true);
 assert.equal(p.flags,MessageFlags.IsComponentsV2);assert.deepEqual(p.allowedMentions,{parse:[]});assert.equal(p.embeds,undefined);
 const json=JSON.stringify(p.components);assert.match(json,/tk:select/);assert.match(json,/Custom title/);assert.match(json,/Custom message/);assert.match(json,/"value":"Custom"/);assert.match(json,/attachment:\/\/support.gif/);
 assert.equal(p.files?.length,1);
});
