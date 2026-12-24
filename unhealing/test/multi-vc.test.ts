import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RoomDirectory, chooseWorker, companionTokenSlots, type WorkerAvailability } from '../src/services/music/multi-core.js';
const ready=(id:string,overrides:Partial<WorkerAvailability>={}):WorkerAvailability=>({id,ready:true,joined:true,canJoin:true,busy:false,cooling:false,occupied:false,...overrides});
const room=(guildId:string,voiceId:string,workerId:string)=>({guildId,voiceId,workerId,queue:[] as string[],volume:75});
test('separate rooms and independent queues in one guild',()=>{
  const d=new RoomDirectory<ReturnType<typeof room>>();const a=room('g','a','main'),b=room('g','b','worker');d.add(a);d.add(b);
  a.queue.push('track 1');b.queue.push('track 2');b.volume=20;
  assert.deepEqual(d.get('g','a')?.queue,['track 1']);assert.deepEqual(d.get('g','b')?.queue,['track 2']);assert.equal(a.volume,75);
  assert.equal(d.worker('g','worker'),b);assert.equal(d.guild('g').length,2);
});
test('one worker per guild and one session per voice channel',()=>{
  const d=new RoomDirectory();d.add(room('g','a','main'));
  assert.throws(()=>d.add(room('g','b','main')),/reserved/);
  assert.throws(()=>d.add(room('g','a','worker')),/reserved/);
  assert.doesNotThrow(()=>d.add(room('other','c','main')));
  assert.equal(d.all().length,2);
});
test('primary first, then free companions, never a busy or unavailable bot',()=>{
  assert.equal(chooseWorker([ready('main'),ready('one')])?.id,'main');
  assert.equal(chooseWorker([ready('main',{busy:true}),ready('one')])?.id,'one');
  assert.equal(chooseWorker([ready('one',{joined:false}),ready('two',{ready:false}),ready('three',{canJoin:false})]),undefined);
  assert.equal(chooseWorker([ready('main',{occupied:true}),ready('one',{cooling:true})]),undefined);
});
test('late cleanup cannot release a replacement or another guild',()=>{
  const d=new RoomDirectory();const old=room('g','a','main'),other=room('other','b','main');d.add(old);d.add(other);assert.equal(d.remove(old),true);
  const next=room('g','a','main');d.add(next);assert.equal(d.remove(old),false);assert.equal(d.get('g','a'),next);assert.equal(d.worker('other','main'),other);
});
test('stop releases only its own room; an idle worker can be allocated again',()=>{
  const d=new RoomDirectory();const a=room('g','a','main'),b=room('g','b','worker');d.add(a);d.add(b);d.remove(a);
  assert.equal(d.get('g','b'),b);assert.equal(chooseWorker([ready('main',{busy:!!d.worker('g','main')}),ready('worker',{busy:!!d.worker('g','worker')})])?.id,'main');
});
test('companion slots are optional, bounded, trimmed and deduplicated',()=>{
  const a='a'.repeat(60),b='b'.repeat(60),c='c'.repeat(60);
  assert.deepEqual(companionTokenSlots({DISCORD_TOKEN:a}),[]);
  assert.deepEqual(companionTokenSlots({DISCORD_TOKEN:a,MUSIC_BOT_TOKEN_1:a,MUSIC_BOT_TOKEN_2:' '+b+' ',MUSIC_BOT_TOKEN_3:c,MUSIC_BOT_TOKEN_4:'d'.repeat(60)}),[{slot:2,token:b},{slot:3,token:c}]);
  assert.deepEqual(companionTokenSlots({MUSIC_BOT_TOKEN_1:b,MUSIC_BOT_TOKEN_2:b,MUSIC_BOT_TOKEN_3:'short'}),[{slot:1,token:b}]);
});

test('quick play and room-list aliases remain available', async()=>{
  const {musicActions,musicShortcut}=await import('../src/services/music/options.js');
  assert.equal(musicShortcut('p Song name'),'music play Song name');
  assert.equal(musicShortcut('rooms'),'music rooms');
  assert.ok(musicActions.includes('rooms'));
  assert.ok(musicActions.length+3<=25,'legacy slash route must fit Discord command limits');
});
