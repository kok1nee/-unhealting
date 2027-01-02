import {test} from 'node:test';
import assert from 'node:assert/strict';
import {commandSize,fitCommand} from '../src/services/command-budget.js';
import {buildRegisteredCommand} from '../src/commands/index.js';
import {buildShortCommands} from '../src/commands/shortcuts.js';
import {buildLegacyMusicCommand} from '../src/commands/music.js';
import {buildSocialCommand} from '../src/commands/social.js';

test('counts nested options and choices and longest localization',()=>{
 const c={name:'a',description:'x',description_localizations:{fr:'long'},options:[{name:'b',description:'q',choices:[{name:'c',value:'def'}]}]};
 assert.equal(commandSize(c),11);
 assert.equal(fitCommand(c),c);
});
function schemaOnly(v:unknown):unknown {
 if(Array.isArray(v))return v.map(schemaOnly);
 if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).filter(([k])=>k!=='description'&&k!=='description_localizations').map(([k,x])=>[k,schemaOnly(x)]));
 return v;
}
test('oversized command is compacted without altering option schemas or source',()=>{
 const c={name:'legacy',description:'Legacy',options:Array.from({length:16},(_,i)=>({name:'group'+i,description:'Group',type:2,options:Array.from({length:6},(_,j)=>({name:'cmd'+j,description:'A long description of this example command with useful explanatory text',type:1,options:[{name:'query',description:'Enter a value for this option, including a detailed example',type:3,required:true,choices:[{name:'Option',value:'abc'}]}]}))}))};
 assert.ok(commandSize(c)>8000);const fitted=fitCommand(c);
 assert.ok(commandSize(fitted)<=7900);assert.deepEqual(schemaOnly(c),schemaOnly(fitted));assert.ok(commandSize(c)>8000);
});
test('real slash schemas fit and keep every existing route',()=>{
 const commands=[buildRegisteredCommand(),buildLegacyMusicCommand().toJSON(),buildSocialCommand().toJSON(),...buildShortCommands()];
 for(const c of commands){const fitted=fitCommand(c);assert.ok(commandSize(fitted)<=7900,c.name);assert.deepEqual(schemaOnly(c),schemaOnly(fitted));}
});
