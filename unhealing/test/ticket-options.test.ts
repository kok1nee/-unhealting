import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_TICKET_CHOICES, parseTicketChoices, validTicketChoices, ticketChoiceOptions } from '../src/services/ticket-options.js';
import { ticketsSchema } from '../src/config/settings.js';
import { ticketPanelRow } from '../src/services/community.js';

test('ticket choices default and normalize', () => {
  assert.deepEqual(parseTicketChoices('default'), [...DEFAULT_TICKET_CHOICES]);
  assert.deepEqual(parseTicketChoices(' Help , Reports, Appeals '), ['Help', 'Reports', 'Appeals']);
  assert.equal(parseTicketChoices('Help,help'), null);
  assert.equal(parseTicketChoices('Help,'), null);
  assert.equal(parseTicketChoices(''), null);
  assert.equal(parseTicketChoices('a'.repeat(81)), null);
  assert.equal(validTicketChoices(Array.from({length:11}, (_,i)=>String(i))), false);
});
test('old guild settings receive new defaults without losing their staff role', () => {
  const s = ticketsSchema.parse({ staffRoleId:'123456789012345678', transcripts:false });
  assert.equal(s.staffRoleId, '123456789012345678');
  assert.equal(s.transcripts, false);
  assert.equal(s.panelTitle, 'How can we assist you?');
  assert.deepEqual(s.choices, [...DEFAULT_TICKET_CHOICES]);
  assert.equal(ticketsSchema.safeParse({ choices: ['Help', 'help'] }).success, false);
});
test('menu contains a single selection and the exact category labels', () => {
  const options = ticketChoiceOptions(['Help','Report a Member']);
  assert.equal(options[0].value, 'Help');
  assert.equal(options[1].emoji?.name, '🚨');
  const row = ticketPanelRow(['Help','Report a Member']).toJSON();
  const menu = row.components[0];
  assert.equal(menu.type, 3);
  if (menu.type !== 3) throw new Error('Expected a string select menu');
  assert.equal(menu.custom_id,'tk:select');
  assert.equal(menu.max_values,1);
  assert.deepEqual(menu.options.map(o => o.value), ['Help','Report a Member']);
});
