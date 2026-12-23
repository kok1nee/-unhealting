import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSocialText, socialShortcut, socialCaption, socialButtonId, parseSocialButton, parseGifResults, slashSocialAction, socialActions } from '../src/services/social-core.js';
import { buildCommand } from '../src/commands/index.js';
import { buildLegacyMusicCommand } from '../src/commands/music.js';
import { buildSocialCommand } from '../src/commands/social.js';
import { parseCommand, type GroupDef } from '../src/commands/prefix/parser.js';
const a='111111111111111111', b='222222222222222222';
test('recognizes all social prefix shortcuts without intercepting music or moderation', () => {
  for(const action of socialActions) assert.deepEqual(parseSocialText(`lowkey!${action} <@${b}>`), { action, target:b });
  assert.deepEqual(parseSocialText('UNHEALING! interaction cuddle'), {action:'cuddle',target:null});
  assert.equal(parseSocialText('lowkey! play track'), null);
  assert.equal(parseSocialText('unhealing! security status'), null);
  assert.ok(parseSocialText('lowkey!hug @everyone')?.error);
  assert.ok(parseSocialText(`lowkey!hug <@${a}> <@${b}>`)?.error);
  assert.equal(socialShortcut('hug'), 'interaction hug');
});
test('DM routing only admits social actions under the expected commands', () => {
  assert.equal(slashSocialAction('lowkey',null,'hug'),'hug');
  assert.equal(slashSocialAction('lowkey',null,'play'),null);
  assert.equal(slashSocialAction('unhealing','interaction','kiss'),'kiss');
  assert.equal(slashSocialAction('unhealing','mod','kiss'),null);
  assert.equal(slashSocialAction('interaction',null,'cuddle'),'cuddle');
});
test('captions and button IDs use only valid participant IDs', () => {
  assert.equal(socialCaption('hug',a,b),`<@${a}> hugged <@${b}>.`);
  assert.match(socialCaption('hug',a,a),/themselves/);
  assert.deepEqual(parseSocialButton(socialButtonId('kiss',a,b)), {action:'kiss',actor:a,target:b});
  assert.equal(parseSocialButton(`social:kiss:${a}:${b}:extra`),null);
  assert.equal(parseSocialButton('social:kiss:@everyone:bad'),null);
  assert.throws(()=>socialCaption('hug','@everyone',b));
});
test('validates provider URLs and deduplicates results', () => {
  const url='https://nekos.best/api/v2/hug/abc-123.gif';
  const results=[{url,anime_name:'Title'}, {url}, {url:'https://bad.example/api/v2/hug/abc.gif'}, {url:'https://nekos.best/api/v2/kiss/abc.gif'}, {url:'https://nekos.best/api/v2/hug/abc.png'}, {url:url+'?x=1'}];
  assert.deepEqual(parseGifResults('hug',{results}),[{url,anime:'Title'}]);
  assert.deepEqual(parseGifResults('hug',null),[]);
});
test('command schemas preserve old groups and music aliases; only social command supports user installs', () => {
  const main=buildCommand().toJSON(); const legacy=buildLegacyMusicCommand().toJSON();
  assert.ok(main.options?.some(o=>o.name==='music'));
  assert.ok(main.options?.some(o=>o.name==='security'));
  assert.ok(main.options?.some(o=>o.name==='interaction'));
  assert.ok(legacy.options?.some(o=>o.name==='play'));
  assert.ok(legacy.options?.some(o=>o.name==='hug'));
  assert.ok((legacy.options?.length??0)<=25);
  assert.deepEqual(main.contexts,[0,1]);
  assert.deepEqual(legacy.integration_types,[0]);
  assert.deepEqual(buildSocialCommand(false).toJSON().contexts,[0,1]);
  const personal=buildSocialCommand(true).toJSON();
  assert.deepEqual(personal.contexts,[0,1,2]);
  assert.deepEqual(personal.integration_types,[0,1]);
  assert.equal(personal.options?.length,socialActions.length);
  assert.equal(parseCommand(`hug <@${b}>`,main.options as unknown as GroupDef[]).raw.get('user'),`<@${b}>`);
});
