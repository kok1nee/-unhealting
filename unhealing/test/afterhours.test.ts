import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags } from 'discord.js';
import { COLORS, VERSION, moduleColor, sectionEmbed } from '../src/theme.js';
import { publicPanel } from '../src/services/panel-ui.js';
import { ticketPanelRow } from '../src/services/ticket-ui.js';
import { panelArt } from '../src/services/afterhours-art.js';

test('Afterhours colors are module-specific and retain explicit severity',()=>{
 assert.equal(VERSION,'V6');
 assert.notEqual(moduleColor('Audio / player'),moduleColor('Support / Case'));
 assert.equal(sectionEmbed('Audio','Paused','Details','warn').toJSON().color,COLORS.warn);
 assert.equal(sectionEmbed('Support','Failure','Details','danger').toJSON().color,COLORS.danger);
});
test('bundled animated banners use GIF headers and remain small',()=>{
 for(const name of ['support.gif','verification.gif']){
  const b=readFileSync(new URL('../assets/panels/'+name,import.meta.url));
  assert.match(b.subarray(0,6).toString(),/^GIF8[79]a$/);assert.ok(b.length<1_500_000);
 }
});
test('custom media still overrides default artwork and native controls survive',()=>{
 const row=ticketPanelRow(['General Support','Report Staff']);
 const gif='https://media.tenor.com/example/retro.gif';
 const p=publicPanel('support','Custom title','Custom message',row,true,gif);
 const j=JSON.stringify(p.components);
 assert.ok(j.includes(gif));assert.match(j,/tk:select/);assert.match(j,/Report Staff/);assert.equal(p.files,undefined);
 assert.equal(p.flags,MessageFlags.IsComponentsV2);
 const standard=publicPanel('support','Custom title','Custom message',row,true);
 assert.match(JSON.stringify(standard.components),/attachment:\/\/support\.gif/);assert.equal(standard.files?.length,1);
 const verify=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('verify:go').setLabel('Verify').setStyle(ButtonStyle.Primary));
 const v=publicPanel('verification','Verify','Welcome',verify,true);
 assert.match(JSON.stringify(v.components),/attachment:\/\/verification\.gif/);assert.match(JSON.stringify(v.components),/verify:go/);
});
test('command banners are optional and leave native embed untouched',()=>{
 const e=sectionEmbed('Command center','Guide');
 const plain=panelArt(e,'command',false);
 assert.equal(plain.embeds[0].toJSON().image,undefined);
 const art=panelArt(e,'command',true);
 assert.equal(art.embeds[0].toJSON().image?.url,'attachment://command.png');
 assert.equal(e.toJSON().image,undefined);
});
