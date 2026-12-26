import {test} from 'node:test';
import assert from 'node:assert/strict';
import { direct,grouped,shortRoute,timeoutMinutes,staffId,parseStaffId } from '../src/commands/shortcut-core.js';
import { buildShortCommands } from '../src/commands/shortcuts.js';
import { buildCommand,findHandler } from '../src/commands/index.js';
import type { Ctx } from '../src/commands/util.js';

test('short routes are exact, fixed, and reject unknown subcommands and prototype keys',()=>{
  for(const [name,[group,sub]] of Object.entries(direct))assert.deepEqual(shortRoute(name,null),{group,sub});
  for(const [group,subs] of Object.entries(grouped))for(const sub of subs)assert.deepEqual(shortRoute(group,sub),{group,sub});
  for(const n of ['constructor','__proto__','casino','staff','unhealing','lowkey','interaction'])assert.equal(shortRoute(n,null),null);
  assert.equal(shortRoute('warn','ban'),null);assert.equal(shortRoute('ticket','constructor'),null);
});
test('duration shorthand is whole minutes, bounded to Discord 28-day limit',()=>{
  for(const [raw,n] of [['10m',10],['2h',120],['7d',10080],['28d',40320],['4w',40320],['60',60],[' 2 H ',120]] as const)assert.equal(timeoutMinutes(raw),n);
  for(const raw of ['','0m','29d','5w','1.5h','1s','1h30m','-1','Infinity','999999999999','1e2'])assert.equal(timeoutMinutes(raw),null);
});
test('staff controls are bound to the invoker and validate form targets',()=>{
  const a='123456789012345678',b='123456789012345679';
  const id=staffId('form','timeout',a,b);assert.ok(id.length<=100);assert.deepEqual(parseStaffId(id,a),{kind:'form',key:'timeout',target:b});assert.equal(parseStaffId(id,b),null);
  for(const bad of [staffId('form','ban',a,'evil'),staffId('quick','constructor',a),staffId('form','transcript',a,b),staffId('pick','root',a),id+':extra'])assert.equal(parseStaffId(bad,a),null);
});
test('every alias registers once, reuses real handlers and keeps canonical schemas',()=>{
 const original=buildCommand().toJSON();const commands=buildShortCommands();const names=commands.map(c=>c.name);
 assert.equal(new Set(names).size,names.length);assert.ok(names.length+3<=100);assert.ok(names.includes('staff'));assert.ok(!names.includes('casino'));
 for(const [name,[group,sub]] of Object.entries(direct)){
   assert.equal(typeof findHandler(group,sub),'function');const c=commands.find(x=>x.name===name)!;
   const g=original.options?.find(x=>x.type===2&&x.name===group);if(!g||g.type!==2)throw new Error('Missing group '+group);
   const canonical=(g.options??[]).find(x=>x.name===sub)!;assert.ok(canonical);
   if(name==='timeout'){
     assert.deepEqual(c.options?.map(x=>x.name),['user','duration','reason']);
     assert.equal(c.options?.find(x=>x.name==='duration')?.type,3);
     assert.equal(canonical.options?.find(x=>x.name==='minutes')?.type,4);
   }else assert.deepEqual(c.options,canonical.options??[]);
   assert.deepEqual(c.contexts,[0]);assert.deepEqual(c.integration_types,[0]);
 }
 for(const [group,subs] of Object.entries(grouped)){
   const c=commands.find(x=>x.name===group)!;
   assert.deepEqual(c.options?.map(x=>x.name).sort(),[...subs].sort());
   for(const sub of subs)assert.equal(typeof findHandler(group,sub),'function');
 }
});

// The actual installed handlers, not the UI, decide who can execute privileged aliases.
test('privileged aliases retain the original server permission and owner checks',async()=>{
 const actor={id:'123456789012345678'};
 const denied={user:actor,guild:{ownerId:'123456789012345679'},memberPermissions:{has:()=>false}} as unknown as Ctx;
 for(const name of ['ban','kick','warn','timeout','purge','lockdown','dashboard','unlock','web'] as const){
   const {group,sub}=shortRoute(name,null)!;const handler=findHandler(group,sub)!;
   await assert.rejects(handler(denied),/lack the permission|Only the server owner/,name);
 }
});
