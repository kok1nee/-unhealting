import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { AuditLogEvent, PermissionFlagsBits as P } from 'discord.js';
import { prisma } from '../src/db.js';
import { updateSection, invalidate } from '../src/config/settings.js';
import * as sec from '../src/services/security.js';
import { tick } from '../src/jobs/scheduler.js';

/** All Discord objects are mocks: no real server is ever touched. */
const G = `sec-${Date.now()}`;
const OWNER = 'owner1', BOT = 'bot1';
let dbUp = false;

interface Calls { removed: string[]; timeouts: number[]; dms: number; kicked: string[]; edits: Record<string, any[]>; deletes: string[] }
function mkRole(id: string, position: number, perms: bigint, managed = false) { return { id, name: id, position, managed, permissions: { bitfield: perms } }; }

function mkMember(id: string, roles: ReturnType<typeof mkRole>[], c: Calls, opts: { moderatable?: boolean } = {}) {
  const m: any = {
    id, user: { id, bot: false },
    roles: {
      cache: new Map(roles.map((r) => [r.id, r])),
      get highest() { return [...m.roles.cache.values()].reduce((a: any, b: any) => (b.position > a.position ? b : a)); },
      remove: async (r: any) => { c.removed.push(r.id); m.roles.cache.delete(r.id); },
    },
    get permissions() { let p = 0n; for (const r of m.roles.cache.values()) p |= r.permissions.bitfield; return { has: (f: bigint) => (p & f) === f, bitfield: p }; },
    get moderatable() { return opts.moderatable ?? true; },
    timeout: async (ms: number) => { c.timeouts.push(ms); },
  };
  return m;
}

function mkGuild(entries: any[], members: Map<string, any>, c: Calls, botHighest = 20) {
  const everyone = mkRole(G, 0, 0n);
  const chans = new Map<string, any>();
  const guild: any = {
    id: G, ownerId: OWNER,
    client: { user: { id: BOT }, users: { fetch: async (id: string) => ({ id, tag: id }) } },
    roles: { everyone, cache: new Map() },
    channels: { cache: chans },
    members: {
      me: { id: BOT, permissions: { has: () => true }, roles: { highest: { position: botHighest } } },
      fetch: async (a: any) => { const id = typeof a === 'string' ? a : a.user; const m = members.get(id); if (!m) throw new Error('unknown'); return m; },
      ban: async () => undefined,
    },
    fetchOwner: async () => ({ send: async () => { c.dms++; } }),
    fetchAuditLogs: async ({ type }: any) => ({ entries: new Map(entries.filter((e) => e.action === type).map((e) => [e.id, e])) }),
  };
  return guild;
}
const entry = (id: string, action: number, targetId: string, executorId: string, extra: any = {}) => ({ id, action, targetId, executorId, createdTimestamp: Date.now(), changes: [], ...extra });
const newCalls = (): Calls => ({ removed: [], timeouts: [], dms: 0, kicked: [], edits: {}, deletes: [] });

const t = (name: string, fn: () => Promise<void>) => test(name, async (c) => { if (!dbUp) return c.skip('no database'); await fn(); });

before(async () => {
  try { await prisma.$queryRaw`SELECT 1`; dbUp = true; } catch { console.warn('DB unavailable: security integration tests skipped'); return; }
  sec.__setAuditDelays([0]);
});
beforeEach(async () => {
  if (!dbUp) return;
  sec.resetSecurityState(); sec.clearTrustCache(); invalidate(G);
  await prisma.securityIncident.deleteMany({ where: { guildId: G } });
  await prisma.processedEvent.deleteMany({ where: { key: { startsWith: 'audit:' + G } } });
  await prisma.modCase.deleteMany({ where: { guildId: G } });
  await updateSection(G, 'security', { traitorMode: 'monitor', nukeMode: 'strict', traitorThreshold: 2, nukeChannelDeletes: 3, autoLockdown: false, traitorEnabled: true, punishNukers: 'strip' });
});
after(async () => {
  if (dbUp) {
    await prisma.securityIncident.deleteMany({ where: { guildId: G } });
    await prisma.lockdown.deleteMany({ where: { guildId: G } });
    await prisma.scheduledTask.deleteMany({ where: { kind: 'LOCKDOWN_END', refId: G } });
    await prisma.modCase.deleteMany({ where: { guildId: G } });
    await prisma.guildConfig.deleteMany({ where: { guildId: G } });
  }
  await prisma.$disconnect();
});

const incidents = () => prisma.securityIncident.findMany({ where: { guildId: G }, orderBy: { createdAt: 'asc' } });

/** Fire N channel deletions with matching audit entries. */
async function deleteChannels(guild: any, ids: string[], executor: string, prefix = 'e') {
  for (const [i, id] of ids.entries()) await sec.onChannelDelete(guild, id, `ch${i}`);
}
const staffRoles = (c: Calls) => [mkRole('admins', 10, P.ManageChannels | P.BanMembers), mkRole('chat', 1, P.SendMessages)];

t('compromised staff, strict traitor mode: roles revoked, 28-day timeout, incident, owner DM', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', nukeChannelDeletes: 50 });
  const c = newCalls();
  const attacker = mkMember('evil', staffRoles(c), c);
  const entries = ['a', 'b'].map((k) => entry(`${G}-${k}`, AuditLogEvent.ChannelDelete, `ch-${k}`, 'evil'));
  const guild = mkGuild(entries, new Map([['evil', attacker]]), c);
  await sec.onChannelDelete(guild, 'ch-a', 'a');
  assert.equal(c.timeouts.length, 0, 'first action is below threshold');
  await sec.onChannelDelete(guild, 'ch-b', 'b');
  assert.deepEqual(c.removed, ['admins']);
  assert.equal(c.timeouts.length, 1);
  assert.equal(c.timeouts[0], sec.TIMEOUT_28D_MS);
  assert.ok(c.timeouts[0]! < 28 * 864e5);
  assert.ok(c.dms >= 1);
  const inc = await incidents();
  assert.equal(inc.length, 1);
  assert.equal(inc[0]!.actorId, 'evil'); assert.equal(inc[0]!.attributed, true); assert.match(inc[0]!.kind, /^traitor:/);
});

t('monitor mode: incident recorded, nobody punished', async () => {
  const c = newCalls();
  const attacker = mkMember('evil', staffRoles(c), c);
  const entries = ['a', 'b'].map((k) => entry(`${G}-m${k}`, AuditLogEvent.ChannelDelete, `ch-${k}`, 'evil'));
  const guild = mkGuild(entries, new Map([['evil', attacker]]), c);
  await sec.onChannelDelete(guild, 'ch-a', 'a'); await sec.onChannelDelete(guild, 'ch-b', 'b');
  assert.deepEqual(c.removed, []); assert.equal(c.timeouts.length, 0);
  const inc = await incidents();
  assert.equal(inc.length, 1); assert.match(inc[0]!.response, /monitor-only/);
});

t('ambiguous audit entries: no punishment, low-severity unattributed incident', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', traitorThreshold: 1 });
  const c = newCalls();
  const m1 = mkMember('x', staffRoles(c), c), m2 = mkMember('y', staffRoles(c), c);
  const entries = [entry(`${G}-am1`, AuditLogEvent.ChannelDelete, 'ch', 'x'), entry(`${G}-am2`, AuditLogEvent.ChannelDelete, 'ch', 'y')];
  const guild = mkGuild(entries, new Map([['x', m1], ['y', m2]]), c);
  await sec.onChannelDelete(guild, 'ch', 'general');
  assert.deepEqual(c.removed, []); assert.equal(c.timeouts.length, 0);
  const inc = await incidents();
  assert.equal(inc.length, 1); assert.equal(inc[0]!.attributed, false); assert.equal(inc[0]!.severity, 'low'); assert.equal(inc[0]!.actorId, null);
  assert.match(inc[0]!.kind, /unattributed/);
});

t('unrelated latest audit entry (different target) is never used', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', traitorThreshold: 1 });
  const c = newCalls();
  const innocent = mkMember('innocent', staffRoles(c), c);
  const guild = mkGuild([entry(`${G}-un1`, AuditLogEvent.ChannelDelete, 'some-other-channel', 'innocent')], new Map([['innocent', innocent]]), c);
  await sec.onChannelDelete(guild, 'ch', 'general');
  assert.equal(c.timeouts.length, 0); assert.deepEqual(c.removed, []);
  assert.equal((await incidents())[0]!.attributed, false);
});

t('same audit entry is counted once, even if the event is delivered twice', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', traitorThreshold: 2, nukeChannelDeletes: 50 });
  const c = newCalls();
  const attacker = mkMember('evil', staffRoles(c), c);
  const guild = mkGuild([entry(`${G}-dup`, AuditLogEvent.ChannelDelete, 'ch', 'evil')], new Map([['evil', attacker]]), c);
  await sec.onChannelDelete(guild, 'ch', 'a'); await sec.onChannelDelete(guild, 'ch', 'a');
  assert.equal(c.timeouts.length, 0, 'duplicate delivery must not reach the threshold of 2');
  assert.equal((await incidents()).length, 0);
});

t('owner and trusted users are never punished', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', traitorThreshold: 1, nukeChannelDeletes: 1 });
  const c = newCalls();
  const owner = mkMember(OWNER, staffRoles(c), c);
  const guild = mkGuild([entry(`${G}-ow`, AuditLogEvent.ChannelDelete, 'ch', OWNER)], new Map([[OWNER, owner]]), c);
  await sec.onChannelDelete(guild, 'ch', 'a');
  assert.equal(c.timeouts.length, 0); assert.deepEqual(c.removed, []); assert.equal((await incidents()).length, 0);
  await sec.addTrusted(G, 'friend', OWNER);
  const friend = mkMember('friend', staffRoles(c), c);
  const g2 = mkGuild([entry(`${G}-fr`, AuditLogEvent.ChannelDelete, 'ch2', 'friend')], new Map([['friend', friend]]), c);
  await sec.onChannelDelete(g2, 'ch2', 'b');
  assert.equal(c.timeouts.length, 0); assert.equal((await incidents()).length, 0);
  await prisma.trustedUser.deleteMany({ where: { guildId: G } });
});

t('role hierarchy failure: staff above the bot is not touched, incident still recorded', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', traitorThreshold: 1 });
  const c = newCalls();
  const boss = mkMember('boss', [mkRole('godrole', 50, P.Administrator)], c);
  const guild = mkGuild([entry(`${G}-hf`, AuditLogEvent.ChannelDelete, 'ch', 'boss')], new Map([['boss', boss]]), c, 20);
  await sec.onChannelDelete(guild, 'ch', 'a');
  assert.deepEqual(c.removed, []); assert.equal(c.timeouts.length, 0);
  const inc = await incidents();
  assert.equal(inc.length, 1); assert.match(inc[0]!.response, /hierarchy/);
});

t('staff who keeps Administrator through an unremovable role is not timed out', async () => {
  await updateSection(G, 'security', { traitorMode: 'strict', traitorThreshold: 1 });
  const c = newCalls();
  const m = mkMember('adm', [mkRole('integration', 5, P.Administrator, true), mkRole('mod', 4, P.BanMembers)], c);
  const guild = mkGuild([entry(`${G}-ad`, AuditLogEvent.ChannelDelete, 'ch', 'adm')], new Map([['adm', m]]), c);
  await sec.onChannelDelete(guild, 'ch', 'a');
  assert.deepEqual(c.removed, ['mod']); assert.equal(c.timeouts.length, 0);
  assert.match((await incidents())[0]!.response, /Administrator/);
});

t('anti-nuke burst in strict mode strips roles; monitor mode only alerts', async () => {
  const c = newCalls();
  const attacker = mkMember('nuker', staffRoles(c), c);
  const mk = (p: string) => mkGuild([1, 2, 3].map((n) => entry(`${G}-${p}${n}`, AuditLogEvent.ChannelDelete, `c${n}`, 'nuker')), new Map([['nuker', attacker]]), c);
  await updateSection(G, 'security', { nukeMode: 'monitor', traitorEnabled: false });
  let g = mk('nm');
  for (const n of [1, 2, 3]) await sec.onChannelDelete(g, `c${n}`, 'x');
  assert.deepEqual(c.removed, []);
  assert.match((await incidents())[0]!.response, /monitor-only/);
  sec.resetSecurityState(); await prisma.securityIncident.deleteMany({ where: { guildId: G } });
  await updateSection(G, 'security', { nukeMode: 'strict' });
  g = mk('ns');
  for (const n of [1, 2, 3]) await sec.onChannelDelete(g, `c${n}`, 'x');
  assert.deepEqual(c.removed, ['admins']);
});

// ------------------------------------------------------------ lockdown & restart recovery

function mkChannel(id: string, ow: { allow: bigint; deny: bigint } | null, log: string[]) {
  const store = new Map<string, { allow: { bitfield: bigint; has: (f: bigint) => boolean }; deny: { bitfield: bigint; has: (f: bigint) => boolean } }>();
  const set = (a: bigint, d: bigint) => store.set(G, { allow: { bitfield: a, has: (f) => (a & f) === f }, deny: { bitfield: d, has: (f) => (d & f) === f } });
  if (ow) set(ow.allow, ow.deny);
  const ch: any = {
    id, type: 0,
    permissionOverwrites: {
      cache: store,
      edit: async (_r: any, p: { SendMessages: boolean | null }) => {
        const cur = store.get(G); let a = cur?.allow.bitfield ?? 0n, d = cur?.deny.bitfield ?? 0n;
        a &= ~P.SendMessages; d &= ~P.SendMessages;
        if (p.SendMessages === true) a |= P.SendMessages; else if (p.SendMessages === false) d |= P.SendMessages;
        set(a, d); log.push(`${id}:edit`);
      },
      delete: async () => { store.delete(G); log.push(`${id}:delete`); },
    },
  };
  return ch;
}

t('lockdown then unlock restores only the bot changes and preserves later staff edits', async () => {
  const c = newCalls(), log: string[] = [];
  const guild = mkGuild([], new Map(), c);
  const a = mkChannel('a', null, log), b = mkChannel('b', { allow: 0n, deny: P.AddReactions }, log), cc = mkChannel('c', null, log);
  for (const ch of [a, b, cc]) guild.channels.cache.set(ch.id, ch);
  await sec.lockdown(guild, 'test', 15);
  assert.ok(await sec.getLockdown(G));
  assert.ok(a.permissionOverwrites.cache.get(G).deny.has(P.SendMessages));
  // staff later unlocks channel c manually and tweaks b's other bits
  await cc.permissionOverwrites.edit(null, { SendMessages: null });
  cc.permissionOverwrites.cache.set(G, { allow: { bitfield: P.SendMessages, has: () => true }, deny: { bitfield: 0n, has: () => false } });
  const res = await sec.unlock(guild);
  assert.equal(res!.restored, 2);
  assert.deepEqual(res!.skipped.map((s) => s.id), ['c']);
  assert.equal(a.permissionOverwrites.cache.get(G), undefined, 'bot-created overwrite is removed');
  const bo = b.permissionOverwrites.cache.get(G);
  assert.ok(bo.deny.has(P.AddReactions) && !bo.deny.has(P.SendMessages), 'unrelated deny bit preserved');
  assert.ok(cc.permissionOverwrites.cache.get(G).allow.bitfield & P.SendMessages, "staff's change untouched");
  assert.equal(await sec.getLockdown(G), null);
  assert.equal(await sec.unlock(guild), null, 'second unlock is a no-op');
});

t('recovery after restart: overdue LOCKDOWN_END task unlocks from the persisted row', async () => {
  const c = newCalls(), log: string[] = [];
  const guild = mkGuild([], new Map(), c);
  const a = mkChannel('a', null, log);
  guild.channels.cache.set('a', a);
  await sec.lockdown(guild, 'before crash', 15);
  // simulate crash: in-memory state is gone, task is overdue
  sec.resetSecurityState();
  await prisma.scheduledTask.update({ where: { kind_refId: { kind: 'LOCKDOWN_END', refId: G } }, data: { runAt: new Date(Date.now() - 1000) } });
  const client: any = { guilds: { cache: new Map([[G, guild]]) }, channels: { fetch: async () => null } };
  await tick(client);
  assert.equal(await sec.getLockdown(G), null, 'lockdown cleared after restart');
  assert.equal(a.permissionOverwrites.cache.get(G), undefined);
  assert.equal((await prisma.scheduledTask.findUnique({ where: { kind_refId: { kind: 'LOCKDOWN_END', refId: G } } })), null);
});
