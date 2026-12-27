import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCommand, findHandler, modules } from '../src/commands/index.js';
import { helpPages, readHelpPage } from '../src/services/help-core.js';
import { readView, settingsViews } from '../src/services/dashboard-ui.js';
import { PANEL_SECTIONS } from '../src/services/panel-core.js';

test('retired casino is absent from registered commands and admin choices',()=>{
 const json=buildCommand().toJSON();
 assert.equal(modules.some(m=>m.name==='casino'),false);
 assert.equal(findHandler('casino','blackjack'),undefined);
 assert.equal(findHandler('casino','slots'),undefined);
 assert.equal(findHandler('economy','profile'),undefined);
 assert.ok(findHandler('music','play'));
 assert.ok(findHandler('ticket','design'));
 assert.doesNotMatch(JSON.stringify(json),/"(?:name|value)":"casino"/i);
});
test('retired casino is absent from navigation and help',()=>{
 assert.equal(Object.hasOwn(helpPages,'casino'),false);
 assert.equal(Object.hasOwn(PANEL_SECTIONS,'casino'),false);
 assert.equal(readHelpPage('casino'),'home');
 assert.equal(readView('casino'),'overview');
 assert.ok(!Array.from<string>(settingsViews).includes('casino'));
 assert.equal(readView('economy'),'economy');
});
