import { test } from 'node:test';
import assert from 'node:assert/strict';
import { welcomeStyles } from '../src/services/welcome-core.js';
import { welcomeSchema } from '../src/config/settings.js';
import { buildCommand } from '../src/commands/index.js';
import { buildShortCommands } from '../src/commands/shortcuts.js';

test('cat welcome is selectable without changing legacy style defaults',()=>{
  assert.ok(welcomeStyles.includes('cat-meme'));
  assert.equal(welcomeSchema.parse({}).cardStyle,'night-drive');
  for(const style of ['night-drive','classic','cat-meme'] as const)assert.equal(welcomeSchema.parse({cardStyle:style,enabled:true}).cardStyle,style);
  const g=buildCommand().toJSON().options?.find(o=>o.type===2&&o.name==='welcome');
  if(!g||g.type!==2)throw new Error('Welcome command missing');
  const alias=buildShortCommands().find(c=>c.name==='welcome');
  for(const source of [g.options,alias?.options])for(const name of ['setup','design']){
    const sub=source?.find(o=>o.type===1&&o.name===name);
    if(!sub||sub.type!==1)throw new Error('Welcome subcommand missing: '+name);
    const opt=sub.options?.find(o=>o.type===3&&o.name==='style');
    if(!opt||opt.type!==3)throw new Error('Welcome style option missing');
    assert.ok(opt.choices?.some(c=>c.value==='cat-meme'));
  }
});
