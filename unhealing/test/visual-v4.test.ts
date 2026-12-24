import { test } from 'node:test';
import assert from 'node:assert/strict';
import { progressBar, progressPercent, displayText, podium, httpsArtwork } from '../src/services/visual-core.js';
import { helpPages, readHelpPage } from '../src/services/help-core.js';
import { renderPanel, liveView, type DashboardModel } from '../src/services/dashboard-ui.js';

test('visual progress clamps invalid and extreme data', () => {
  assert.equal(progressBar(50, 100, 10), '━━━━━╌╌╌╌╌');
  assert.equal(progressBar(-1, 1), '╌'.repeat(16));
  assert.equal(progressBar(200, 100), '━'.repeat(16));
  assert.equal(progressBar(0, 0), '╌'.repeat(16));
  assert.equal(progressPercent(NaN, 12), 0);
  assert.equal(progressPercent(5, 9), 56);
});
test('visual display neutralizes formatting and unsafe artwork', () => {
  assert.equal(displayText('@everyone\n*x*'), '＠everyone \\*x\\*');
  assert.equal(httpsArtwork('javascript:alert(1)'), undefined);
  assert.equal(httpsArtwork('https://user:pass@example.com/'), undefined);
  assert.equal(httpsArtwork('https://example.com/cover.png'), 'https://example.com/cover.png');
  assert.equal(podium(9), '10');
});
test('command center pages are fixed and do not accept injected keys', () => {
  assert.equal(readHelpPage('music'), 'music'); assert.equal(readHelpPage('__proto__'), 'home');
  assert.ok(Object.keys(helpPages).length <= 25);
  for (const p of Object.values(helpPages)) assert.ok(p.items.length <= 25);
});
test('refresh mode applies only to read-only views', () => {
  for (const v of ['overview','music','incidents'] as const) assert.ok(liveView(v));
  for (const v of ['security','tickets','welcome','economy','casino'] as const) assert.equal(liveView(v), false);
});
const model: DashboardModel = { guildName: 'Test', memberCount: 15, csrf: 'test-token', view: 'tickets', settings: { security: {}, moderation: {}, welcome: {}, economy: {}, casino: {}, leveling: {}, tickets: { panelTitle: '<script>bad</script>', panelMessage: '<b>test</b>', choices: ['General Support', '<img src=x>'] } }, allowedSecurity: [], permissions: [], backupAt: null, trusted: 0, locked: false, music: { connected: 1, total: 1 }, incidents: [] };
test('ticket preview escapes custom values and retains settings forms', () => {
  const html = renderPanel(model); assert.match(html, /Ticket panel preview/); assert.match(html, /&lt;script&gt;bad&lt;\/script&gt;/); assert.ok(!html.includes('<img src=x>')); assert.match(html, /name="csrf" value="test-token"/);
});
