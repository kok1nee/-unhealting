import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits as P } from 'discord.js';
import {
  JoinDetector, MessageDetector, matchAudit, planRestore, planTraitorResponse, planUnlock, phishingReason, suspiciousLink,
  type AuditEntryLite, type MessageCfg,
} from '../src/services/detectors.js';
import { aliasRewrite } from '../src/commands/prefix/handler.js';

const cfg: MessageCfg = { spamEnabled: true, raidEnabled: true, spamCount: 7, spamWindowSec: 8, repeatCount: 4, blockLinks: true, phishing: true, linkDenylist: [], coordUsers: 4, coordWindowSec: 30 };
const T = 1_000_000;

test('mass joins trip the detector at the threshold only', () => {
  const j = new JoinDetector(); const c = { raidJoinCount: 8, raidJoinWindowSec: 10 };
  let last;
  for (let i = 0; i < 7; i++) last = j.record('g', `u${i}`, 0, c, T + i * 100);
  assert.equal(last!.tripped, false);
  assert.equal(j.record('g', 'u7', 0, c, T + 800).tripped, true);
  // slow joins never trip
  const s = new JoinDetector();
  for (let i = 0; i < 20; i++) assert.equal(s.record('g', `s${i}`, 0, c, T + i * 5000).tripped, false);
});

test('message flood and repeat detected; normal chat is not', () => {
  const d = new MessageDetector(); let hit;
  for (let i = 0; i < 7; i++) hit = d.evaluate({ guildId: 'g', userId: 'a', content: `msg number ${i}`, now: T + i * 200 }, cfg);
  assert.equal(hit?.kind, 'flood');
  const r = new MessageDetector(); let rep;
  for (let i = 0; i < 4; i++) rep = r.evaluate({ guildId: 'g', userId: 'b', content: 'buy my stuff now', now: T + i * 10_000 }, cfg);
  assert.equal(rep?.kind, 'repeat');
  const n = new MessageDetector();
  for (let i = 0; i < 6; i++) assert.equal(n.evaluate({ guildId: 'g', userId: 'c', content: `hello ${i} friend`, now: T + i * 5000 }, cfg), null);
});

test('mentions never trigger anything, however many', () => {
  const d = new MessageDetector();
  const big = '@everyone @here ' + Array.from({ length: 60 }, (_, i) => `<@${100000 + i}> <@&${200000 + i}>`).join(' ');
  for (let i = 0; i < 30; i++) assert.equal(d.evaluate({ guildId: 'g', userId: 'staff', content: big, now: T + i * 2000 }, cfg), null, `message ${i}`);
  // announcement text posted by many users is not coordinated spam when only pings
  for (let u = 0; u < 10; u++) assert.equal(d.evaluate({ guildId: 'g', userId: `p${u}`, content: '@everyone', now: T }, cfg), null);
});

test('coordinated spam: same text from many distinct users', () => {
  const d = new MessageDetector(); let hit;
  for (let u = 0; u < 4; u++) hit = d.evaluate({ guildId: 'g', userId: `u${u}`, content: 'join our server for free stuff', now: T + u * 1000 }, cfg);
  assert.equal(hit?.kind, 'coordinated');
  assert.equal(hit?.userIds?.length, 4);
  const slow = new MessageDetector();
  for (let u = 0; u < 6; u++) assert.equal(slow.evaluate({ guildId: 'g', userId: `u${u}`, content: 'same text again here', now: T + u * 60_000 }, cfg), null);
});

test('phishing and malicious links', () => {
  assert.ok(phishingReason('free nitro https://discord-nitro-gift.com/claim'));
  assert.ok(phishingReason('https://dlscord.com/login'));
  assert.ok(phishingReason('https://steamcommunlty.com/x'));
  assert.equal(phishingReason('https://discord.com/channels/1/2 and https://support.discord.com'), null);
  assert.equal(phishingReason('steampunk is fun, see https://github.com/x/y'), null);
  assert.ok(suspiciousLink('http://192.168.1.5/x', []));
  assert.ok(suspiciousLink('see evil.example', ['evil.example']));
  assert.equal(suspiciousLink('see https://example.org', []), null);
});

const e = (o: Partial<AuditEntryLite>): AuditEntryLite => ({ id: 'e1', action: 12, targetId: 'c1', executorId: 'x', createdTimestamp: T, changes: [], ...o });
test('audit matching: exact, stale, wrong target, delayed, used, ambiguous', () => {
  const q = { action: 12, targetId: 'c1', eventAt: T + 500 };
  assert.equal(matchAudit([e({})], q).status, 'matched');
  assert.equal(matchAudit([e({ createdTimestamp: T - 60_000 })], q).status, 'none');           // stale unrelated entry
  assert.equal(matchAudit([e({ targetId: 'other' })], q).status, 'none');                      // latest unrelated target
  assert.equal(matchAudit([e({ action: 13 })], q).status, 'none');                             // wrong event type
  assert.equal(matchAudit([e({})], { ...q, usedIds: new Set(['e1']) }).status, 'none');        // already attributed
  assert.equal(matchAudit([e({ executorId: null })], q).status, 'none');
  assert.equal(matchAudit([e({ executorId: 'bot' })], { ...q, ignoreExecutorIds: ['bot'] }).status, 'none');
  const amb = matchAudit([e({ id: 'a', executorId: 'x' }), e({ id: 'b', executorId: 'y' })], q);
  assert.equal(amb.status, 'ambiguous');
  const same = matchAudit([e({ id: 'a', createdTimestamp: T - 3000 }), e({ id: 'b', createdTimestamp: T })], q);
  assert.equal(same.status === 'matched' && same.entry.id, 'b');                               // closest in time, same executor
  assert.equal(matchAudit([e({ createdTimestamp: T + 60_000 })], q).status, 'none');           // from the future
});

const role = (id: string, pos: number, perms: bigint, extra = {}) => ({ id, name: id, position: pos, managed: false, permissions: perms, ...extra });
test('traitor plan: owner is never touched', () => {
  const p = planTraitorResponse({ isOwner: true, botHighest: 10, memberHighest: 3, roles: [role('a', 3, P.Administrator)], everyonePerms: 0n });
  assert.equal(p.canManage, false); assert.deepEqual(p.removeRoleIds, []); assert.equal(p.canTimeout, false);
});
test('traitor plan: hierarchy failure blocks everything', () => {
  for (const memberHighest of [10, 11]) {
    const p = planTraitorResponse({ isOwner: false, botHighest: 10, memberHighest, roles: [role('a', memberHighest, P.Administrator)], everyonePerms: 0n });
    assert.equal(p.canManage, false); assert.deepEqual(p.removeRoleIds, []); assert.equal(p.canTimeout, false);
  }
});
test('traitor plan: revokes manageable roles then allows timeout', () => {
  const p = planTraitorResponse({ isOwner: false, botHighest: 10, memberHighest: 5, roles: [role('mod', 5, P.BanMembers | P.KickMembers), role('chat', 2, P.SendMessages)], everyonePerms: 0n });
  assert.deepEqual(p.removeRoleIds, ['mod']); assert.equal(p.canTimeout, true); assert.equal(p.retainsAdmin, false);
});
test('traitor plan: keeps Administrator via managed or high role means no timeout', () => {
  const managed = planTraitorResponse({ isOwner: false, botHighest: 10, memberHighest: 5, roles: [role('bot', 5, P.Administrator, { managed: true })], everyonePerms: 0n });
  assert.deepEqual(managed.removeRoleIds, []); assert.equal(managed.retainsAdmin, true); assert.equal(managed.canTimeout, false);
  const everyone = planTraitorResponse({ isOwner: false, botHighest: 10, memberHighest: 5, roles: [role('mod', 5, P.BanMembers)], everyonePerms: P.Administrator });
  assert.equal(everyone.canTimeout, false);
  const above = planTraitorResponse({ isOwner: false, botHighest: 10, memberHighest: 9, roles: [role('x', 9, P.Administrator), role('y', 12, P.Administrator)], everyonePerms: 0n });
  assert.equal(above.retainsAdmin, true);
});

test('unlock plan restores only the bot changes', () => {
  const rec = { id: 'c', hadOverwrite: true, origSend: 'neutral' as const };
  assert.equal(planUnlock(null, rec).action, 'skip');
  assert.equal(planUnlock({ allow: 0n, deny: 0n }, rec).action, 'skip');                          // staff already unlocked
  const r = planUnlock({ allow: 0n, deny: P.SendMessages | P.AddReactions }, rec);
  assert.deepEqual(r, { action: 'restore', setSend: null, deleteOverwrite: false });
  const created = planUnlock({ allow: 0n, deny: P.SendMessages }, { id: 'c', hadOverwrite: false, origSend: 'neutral' });
  assert.deepEqual(created, { action: 'restore', setSend: null, deleteOverwrite: true });
  const allow = planUnlock({ allow: 0n, deny: P.SendMessages }, { id: 'c', hadOverwrite: true, origSend: 'allow' });
  assert.deepEqual(allow, { action: 'restore', setSend: true, deleteOverwrite: false });
});

test('restore plan: only missing, recoverable structures', () => {
  const data = {
    roles: [{ id: 'r1', name: 'Mod', position: 1 }, { id: 'r2', name: 'Gone', position: 2 }],
    channels: [{ id: 'c1', name: 'general', type: 0, parentId: null, position: 0 }, { id: 'c2', name: 'lost', type: 0, parentId: null, position: 1 },
      { id: 'c3', name: 'forum', type: 15, parentId: null, position: 2 }, { id: 'c4', name: 'Voice', type: 2, parentId: null, position: 3 }],
  };
  const p = planRestore(data, { roleIds: new Set(['r1']), roleNames: new Set(['mod']), channelIds: new Set(['c1']), channelKeys: new Set(['2:voice']) });
  assert.deepEqual(p.rolesToCreate.map((r) => r.id), ['r2']);
  assert.deepEqual(p.channelsToCreate.map((c) => c.id), ['c2']);
  assert.deepEqual(p.unsupported.map((c) => c.name), ['forum']);
});

test('text aliases map to security subcommands', () => {
  assert.equal(aliasRewrite('antiraid on'), 'security antiraid on');
  assert.equal(aliasRewrite('Lockdown 30 raid'), 'security Lockdown 30 raid');
  assert.equal(aliasRewrite('economy balance'), 'economy balance');
});
