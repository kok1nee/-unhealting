import {
  AuditLogEvent, ChannelType, OverwriteType, PermissionFlagsBits as P, PermissionsBitField,
  type Guild, type GuildAuditLogsEntry, type GuildMember, type Message, type Role, type User,
} from 'discord.js';
import { prisma } from '../db.js';
import { getSettings, type SecuritySettings } from '../config/settings.js';
import { embed } from '../theme.js';
import { log } from '../utils/logger.js';
import { createCase, postLog } from './moderation.js';
import { claimEvent } from './dedupe.js';
import {
  JoinDetector, MessageDetector, WindowCounter, gainedDangerous, hasDangerous, matchAudit, planRestore, planTraitorResponse, planUnlock,
  type AuditEntryLite, type AuditMatch, type LockRecord, type RestorePlan,
} from './detectors.js';

export { WindowCounter, gainedDangerous, hasDangerous, DANGEROUS_PERMS, suspiciousLink, extractHosts, phishingReason, repeatableContent, normalizeContent } from './detectors.js';

/** Discord's maximum timeout is 28 days; one minute is removed so clock skew cannot make the request invalid. */
export const TIMEOUT_28D_MS = 28 * 86_400_000 - 60_000;

const counters = new WindowCounter();
const messages = new MessageDetector();
const joins = new JoinDetector();
const cooldowns = new Map<string, number>();
setInterval(() => { counters.sweep(); messages.sweep(); for (const [k, t] of cooldowns) if (Date.now() > t) cooldowns.delete(k); }, 60_000).unref();

const onCooldown = (key: string, ms: number) => {
  const now = Date.now();
  if ((cooldowns.get(key) ?? 0) > now) return true;
  cooldowns.set(key, now + ms);
  return false;
};
export const resetSecurityState = () => { cooldowns.clear(); counters.sweep(0, Date.now() + 1e9); };

// ---------------------------------------------------------------- trusted users

const trustCache = new Map<string, { at: number; ids: Set<string> }>();
export async function isTrusted(guild: Guild, userId: string): Promise<boolean> {
  if (userId === guild.ownerId || userId === guild.client.user.id) return true;
  let c = trustCache.get(guild.id);
  if (!c || Date.now() - c.at > 30_000) {
    const rows = await prisma.trustedUser.findMany({ where: { guildId: guild.id } });
    c = { at: Date.now(), ids: new Set(rows.map((r) => r.userId)) };
    trustCache.set(guild.id, c);
  }
  return c.ids.has(userId);
}
export const addTrusted = async (guildId: string, userId: string, by: string) => {
  await prisma.trustedUser.upsert({ where: { guildId_userId: { guildId, userId } }, create: { guildId, userId, addedBy: by }, update: {} });
  trustCache.delete(guildId);
};
export const removeTrusted = async (guildId: string, userId: string) => {
  const r = await prisma.trustedUser.deleteMany({ where: { guildId, userId } });
  trustCache.delete(guildId);
  return r.count > 0;
};
export const clearTrustCache = () => trustCache.clear();

// ---------------------------------------------------------------- audit log attribution

let auditDelays = [0, 1000, 2500, 4500]; // audit entries can lag the gateway event
export const __setAuditDelays = (d: number[]) => { auditDelays = d; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const toLite = (e: GuildAuditLogsEntry): AuditEntryLite => ({
  id: e.id, action: e.action, targetId: e.targetId ?? null, executorId: e.executorId ?? null, createdTimestamp: e.createdTimestamp,
  changes: (e.changes ?? []).map((c) => ({ key: String(c.key), old: c.old, new: c.new })),
});

export interface AttributionQuery { type: AuditLogEvent; targetId?: string; eventAt?: number; extra?: (e: AuditEntryLite) => boolean }
export type Attribution = AuditMatch | { status: 'unavailable'; reason: string };

/**
 * Attribute an event to its audit-log entry. Matches on event type, target, time window and entry-specific
 * changes; skips entries already used; retries for delayed entries. Anything other than `matched` means the
 * actor is uncertain and callers must not punish anyone.
 */
export async function attribute(guild: Guild, q: AttributionQuery): Promise<Attribution> {
  if (!guild.members.me?.permissions.has(P.ViewAuditLog)) return { status: 'unavailable', reason: 'bot lacks View Audit Log' };
  const eventAt = q.eventAt ?? Date.now();
  let waited = 0;
  for (const d of auditDelays) {
    if (d > waited) { await sleep(d - waited); waited = d; }
    const logs = await guild.fetchAuditLogs({ type: q.type, limit: 25 }).catch(() => null);
    if (!logs) return { status: 'unavailable', reason: 'audit log fetch failed' };
    const m = matchAudit([...logs.entries.values()].map(toLite), { action: q.type, targetId: q.targetId, eventAt, extra: q.extra, ignoreExecutorIds: [guild.client.user.id] });
    if (m.status !== 'none') return m;
  }
  return { status: 'none' };
}

/** Each audit entry may drive one decision per kind, across restarts and across instances. */
const claimEntry = (entryId: string, kind: string) => claimEvent(`audit:${entryId}:${kind}`);

// ---------------------------------------------------------------- incidents & alerts

export async function recordIncident(guild: Guild, i: { kind: string; severity: 'low' | 'medium' | 'high'; actorId?: string | null; attributed: boolean; evidence: object; response: string }) {
  const row = await prisma.securityIncident.create({
    data: { guildId: guild.id, kind: i.kind, severity: i.severity, actorId: i.actorId ?? null, attributed: i.attributed, evidence: i.evidence as any, response: i.response },
  });
  const s = await getSettings(guild.id);
  const e = embed(`Security · ${i.kind}`, undefined, i.severity === 'high' ? 'danger' : 'warn').addFields(
    { name: 'Severity', value: i.severity, inline: true },
    { name: 'Responsible', value: i.actorId ? `<@${i.actorId}> (${i.actorId})${i.attributed ? '' : ' — unverified'}` : 'Unknown (not attributed)', inline: true },
    { name: 'Response', value: i.response.slice(0, 1000) || 'Logged only' },
    { name: 'Evidence', value: '```json\n' + JSON.stringify(i.evidence).slice(0, 900) + '\n```' },
  ).setFooter({ text: `Incident ${row.id}` }).setTimestamp();
  await postLog(guild, s.secLogChannel, e);
  if (s.security.alertOwner && i.severity !== 'low') {
    const owner = await guild.fetchOwner().catch(() => null);
    await owner?.send({ embeds: [e] }).catch(() => undefined);
  }
  log.info('security incident', { guild: guild.id, kind: i.kind, actor: i.actorId });
  return row;
}

// ---------------------------------------------------------------- responses to an attributed actor

export type ActionKind = 'channelDelete' | 'roleDelete' | 'ban' | 'webhook' | 'permission' | 'botAdd';
const nukeLimit = (s: SecuritySettings, k: ActionKind): number | null =>
  ({ channelDelete: s.nukeChannelDeletes, roleDelete: s.nukeRoleDeletes, ban: s.nukeBans, webhook: s.nukeWebhooks, permission: null, botAdd: null } as const)[k];

async function stripDangerous(guild: Guild, member: GuildMember): Promise<string[]> {
  const me = guild.members.me!;
  const removed: string[] = [];
  for (const role of member.roles.cache.values()) {
    if (role.id === guild.id || role.managed) continue;
    if (hasDangerous(role.permissions.bitfield) && role.position < me.roles.highest.position) {
      if (await member.roles.remove(role, 'UNHEALING: anti-nuke').then(() => true).catch(() => false)) removed.push(role.name);
    }
  }
  return removed;
}

/** Anti-nuke response for any untrusted actor; never touches the owner or members at/above the bot. */
async function punishActor(guild: Guild, actorId: string, mode: SecuritySettings['punishNukers']): Promise<string> {
  if (mode === 'none') return 'Alert only (punishment disabled)';
  if (actorId === guild.ownerId) return 'Skipped: server owner is never moderated';
  const member = await guild.members.fetch(actorId).catch(() => null);
  if (!member) return 'Actor is no longer a member';
  const me = guild.members.me!;
  if (member.roles.highest.position >= me.roles.highest.position) return 'Cannot act: actor role is equal to or above the bot';
  const parts: string[] = [];
  const stripped = await stripDangerous(guild, member);
  if (stripped.length) parts.push(`removed roles: ${stripped.join(', ')}`);
  if (mode === 'kick' && await member.kick('UNHEALING anti-nuke').then(() => true).catch(() => false)) parts.push('kicked');
  if (mode === 'ban' && await guild.members.ban(actorId, { reason: 'UNHEALING anti-nuke' }).then(() => true).catch(() => false)) parts.push('banned');
  if (parts.length) await createCase(guild.id, { type: mode === 'ban' ? 'BAN' : mode === 'kick' ? 'KICK' : 'TIMEOUT', targetId: actorId, moderatorId: me.id, reason: 'Anti-nuke response', metadata: { parts } }).catch(() => undefined);
  return parts.join('; ') || 'No permitted action available';
}

/**
 * Anti-traitor strike: revoke manageable dangerous roles, then apply the 28-day timeout only if Discord permits it
 * (not the owner, below the bot, and no longer an Administrator after revocation).
 */
export async function traitorStrike(guild: Guild, memberIn: GuildMember): Promise<{ summary: string; removed: string[]; timedOut: boolean; notes: string[] }> {
  const me = guild.members.me!;
  const plan = planTraitorResponse({
    isOwner: memberIn.id === guild.ownerId, botHighest: me.roles.highest.position, memberHighest: memberIn.roles.highest.position,
    roles: [...memberIn.roles.cache.values()].map((r) => ({ id: r.id, name: r.name, position: r.position, managed: r.managed, permissions: r.permissions.bitfield, isEveryone: r.id === guild.id })),
    everyonePerms: guild.roles.everyone.permissions.bitfield,
  });
  const removed: string[] = [], notes = [...plan.notes];
  for (const id of plan.removeRoleIds) {
    const role = memberIn.roles.cache.get(id);
    if (role && await memberIn.roles.remove(role, 'UNHEALING anti-traitor').then(() => true).catch(() => false)) removed.push(role.name);
    else notes.push(`could not remove role ${role?.name ?? id}`);
  }
  for (const b of plan.blocked) notes.push(`kept role ${b.id}: ${b.reason}`);
  // Re-read the member: the timeout decision uses live state, not the plan alone.
  const fresh = await guild.members.fetch({ user: memberIn.id, force: true }).catch(() => memberIn);
  let timedOut = false;
  if (plan.canTimeout && fresh.moderatable && !fresh.permissions.has(P.Administrator)) {
    timedOut = await fresh.timeout(TIMEOUT_28D_MS, 'UNHEALING anti-traitor').then(() => true).catch(() => false);
    if (!timedOut) notes.push('timeout request failed');
  } else if (plan.canTimeout) notes.push('timeout not permitted by Discord for this member');
  if (removed.length || timedOut) await createCase(guild.id, { type: 'TIMEOUT', targetId: memberIn.id, moderatorId: me.id, reason: 'Anti-traitor response', metadata: { removed, timedOut } }).catch(() => undefined);
  const summary = [removed.length ? `revoked roles: ${removed.join(', ')}` : 'no roles revoked', timedOut ? 'timed out for 28 days' : 'no timeout applied'].join('; ');
  return { summary, removed, timedOut, notes };
}

/**
 * Register one destructive action by an attributed actor. Called only with a matched, de-duplicated audit entry.
 * Trusted users and the owner are ignored. Counts toward the anti-nuke thresholds and the anti-traitor threshold.
 */
export async function registerAction(guild: Guild, kind: ActionKind, actor: User, entryId: string, detail: object) {
  const s = (await getSettings(guild.id)).security;
  if (!s.enabled) return;
  if (await isTrusted(guild, actor.id)) return;
  if (!(await claimEntry(entryId, kind))) return; // this audit entry already drove a decision

  const evidence: Record<string, unknown> = { entryId, ...detail };
  const lim = nukeLimit(s, kind);
  let nukeTrip: number | null = null, traitorTrip: number | null = null;
  if (lim !== null) {
    const n = counters.hit(`nuke:${guild.id}:${kind}:${actor.id}`, s.nukeWindowSec * 1000);
    if (n >= lim) { nukeTrip = n; counters.reset(`nuke:${guild.id}:${kind}:${actor.id}`); }
  }
  if (s.traitorEnabled && s.traitorActions.includes(kind)) {
    const m = counters.hit(`traitor:${guild.id}:${actor.id}`, s.traitorWindowSec * 1000);
    if (m >= s.traitorThreshold) { traitorTrip = m; counters.reset(`traitor:${guild.id}:${actor.id}`); }
  }
  if (nukeTrip === null && traitorTrip === null) return;
  if (onCooldown(`resp:${guild.id}:${actor.id}`, 60_000)) return;

  const member = await guild.members.fetch(actor.id).catch(() => null);
  const staff = !!member && hasDangerous(member.permissions.bitfield);
  const response: string[] = [];
  let kindName = nukeTrip !== null ? `nuke:${kind}` : `traitor:${kind}`;
  let acted = false;

  if (traitorTrip !== null && staff && member) {
    kindName = `traitor:${kind}`;
    if (s.traitorMode === 'strict') {
      const r = await traitorStrike(guild, member);
      response.push(`Anti-traitor (strict): ${r.summary}`, ...(r.notes.length ? [`Notes: ${r.notes.join('; ')}`] : []));
      acted = true;
    } else response.push('Anti-traitor (monitor-only): staff member identified, no action taken');
  }
  if (nukeTrip !== null && !acted) {
    if (s.nukeMode === 'strict') { response.push(`Anti-nuke: ${await punishActor(guild, actor.id, s.punishNukers)}`); acted = true; }
    else response.push('Anti-nuke (monitor-only): no action taken');
  }
  if (nukeTrip !== null && s.nukeMode === 'strict' && s.autoLockdown) response.push(await lockdown(guild, `Anti-nuke: ${kind} burst by ${actor.id}`, s.lockdownMinutes, { auto: true }));

  await recordIncident(guild, {
    kind: kindName, severity: 'high', actorId: actor.id, attributed: true,
    evidence: { ...evidence, nukeCount: nukeTrip, traitorCount: traitorTrip, actorIsStaff: staff }, response: response.join(' | '),
  });
}

async function unattributed(guild: Guild, kind: string, result: Attribution, detail: object) {
  if (onCooldown(`unk:${guild.id}:${kind}`, 60_000)) return;
  const why = result.status === 'ambiguous' ? `ambiguous: ${result.executorIds.length} different executors in the window` : result.status === 'unavailable' ? result.reason : 'no matching audit entry';
  await recordIncident(guild, { kind: `${kind}-unattributed`, severity: 'low', attributed: false, evidence: { ...detail, why }, response: 'Uncertain attribution: no action taken against anyone' });
}

// ---------------------------------------------------------------- gateway handlers

async function handleMatched(guild: Guild, kind: ActionKind, type: AuditLogEvent, targetId: string, detail: object, extra?: AttributionQuery['extra'], eventAt = Date.now()) {
  const s = (await getSettings(guild.id)).security;
  if (!s.enabled) return;
  const r = await attribute(guild, { type, targetId, eventAt, extra });
  if (r.status !== 'matched') { await unattributed(guild, kind, r, detail); return; }
  const actor = await guild.client.users.fetch(r.entry.executorId!).catch(() => null);
  if (actor) await registerAction(guild, kind, actor, r.entry.id, detail);
}

export const onChannelDelete = (guild: Guild, channelId: string, name: string) =>
  handleMatched(guild, 'channelDelete', AuditLogEvent.ChannelDelete, channelId, { channelId, name });
export const onRoleDelete = (guild: Guild, roleId: string, name: string) =>
  handleMatched(guild, 'roleDelete', AuditLogEvent.RoleDelete, roleId, { roleId, name });

export async function onBanOrKick(guild: Guild, targetId: string, type: 'ban' | 'kick') {
  const eventAt = Date.now();
  if (type === 'kick') {
    // Member leaves are common: only an exact, fresh kick entry is evidence, and no entry means nothing happened.
    const r = await attribute(guild, { type: AuditLogEvent.MemberKick, targetId, eventAt });
    if (r.status !== 'matched') return;
    const actor = await guild.client.users.fetch(r.entry.executorId!).catch(() => null);
    if (actor) await registerAction(guild, 'ban', actor, r.entry.id, { targetId, type });
    return;
  }
  await handleMatched(guild, 'ban', AuditLogEvent.MemberBanAdd, targetId, { targetId, type }, undefined, eventAt);
}

export async function onWebhookUpdate(guild: Guild, channelId: string) {
  const eventAt = Date.now();
  const r = await attribute(guild, { type: AuditLogEvent.WebhookCreate, eventAt, extra: (e) => e.changes.some((c) => c.key === 'channel_id' && c.new === channelId) });
  if (r.status === 'none') return; // updates also fire for edits/deletes; no create entry means no create happened
  if (r.status !== 'matched') { await unattributed(guild, 'webhook', r, { channelId }); return; }
  const actor = await guild.client.users.fetch(r.entry.executorId!).catch(() => null);
  if (!actor || await isTrusted(guild, actor.id)) return;
  const s = (await getSettings(guild.id)).security;
  await registerAction(guild, 'webhook', actor, r.entry.id, { channelId, webhookId: r.entry.targetId });
  if (s.enabled && s.nukeMode === 'strict' && r.entry.targetId) {
    const n = counters.hit(`whdel:${guild.id}:${actor.id}`, s.nukeWindowSec * 1000);
    if (n >= s.nukeWebhooks) { const hooks = await guild.fetchWebhooks().catch(() => null); await hooks?.get(r.entry.targetId)?.delete('UNHEALING: webhook abuse').catch(() => undefined); }
  }
}

export async function onRoleUpdate(guild: Guild, oldRole: Role, newRole: Role) {
  const s = (await getSettings(guild.id)).security;
  if (!s.enabled) return;
  const gained = gainedDangerous(oldRole.permissions.bitfield, newRole.permissions.bitfield);
  if (!gained.length) return;
  const names = new PermissionsBitField(gained).toArray();
  // Entry must be a permissions change for this exact role; a rename by someone else cannot match.
  const r = await attribute(guild, { type: AuditLogEvent.RoleUpdate, targetId: newRole.id, extra: (e) => e.changes.some((c) => c.key === 'permissions') });
  if (r.status !== 'matched') { await unattributed(guild, 'permission-escalation', r, { role: newRole.id, gained: names }); return; }
  if (await isTrusted(guild, r.entry.executorId!)) return;
  let response = s.nukeMode === 'monitor' ? 'Monitor-only: no action taken' : 'Alert only';
  if (s.nukeMode === 'strict' && newRole.editable) response = await newRole.setPermissions(oldRole.permissions, 'UNHEALING: reverted unauthorized permission escalation').then(() => 'Reverted role permissions').catch(() => 'Revert failed');
  const actor = await guild.client.users.fetch(r.entry.executorId!).catch(() => null);
  await recordIncident(guild, { kind: 'permission-escalation', severity: 'high', actorId: r.entry.executorId, attributed: true, evidence: { entryId: r.entry.id, role: newRole.id, name: newRole.name, gained: names }, response });
  if (actor) await registerAction(guild, 'permission', actor, r.entry.id, { role: newRole.id, gained: names });
}

export async function onMemberRoleAdd(guild: Guild, member: GuildMember, added: Role[]) {
  const s = (await getSettings(guild.id)).security;
  if (!s.enabled) return;
  const risky = added.filter((r) => hasDangerous(r.permissions.bitfield) && !r.managed);
  if (!risky.length) return;
  const ids = risky.map((r) => r.id);
  const r = await attribute(guild, { type: AuditLogEvent.MemberRoleUpdate, targetId: member.id,
    extra: (e) => e.changes.some((c) => c.key === '$add' && Array.isArray(c.new) && (c.new as { id: string }[]).some((x) => ids.includes(x.id))) });
  if (r.status !== 'matched') { await unattributed(guild, 'dangerous-role-granted', r, { member: member.id, roles: ids }); return; }
  if (await isTrusted(guild, r.entry.executorId!)) return;
  const removed: string[] = [];
  if (s.nukeMode === 'strict') for (const role of risky) if (role.position < guild.members.me!.roles.highest.position && await member.roles.remove(role, 'UNHEALING: unauthorized dangerous role grant').then(() => true).catch(() => false)) removed.push(role.name);
  await recordIncident(guild, { kind: 'dangerous-role-granted', severity: 'high', actorId: r.entry.executorId, attributed: true, evidence: { entryId: r.entry.id, member: member.id, roles: risky.map((x) => x.name) },
    response: s.nukeMode === 'monitor' ? 'Monitor-only: no action taken' : removed.length ? `Removed roles: ${removed.join(', ')}` : 'Alert only (role not removable)' });
  const actor = await guild.client.users.fetch(r.entry.executorId!).catch(() => null);
  if (actor) await registerAction(guild, 'permission', actor, r.entry.id, { member: member.id, roles: ids });
}

// ---------------------------------------------------------------- anti-raid

export async function onMemberJoin(member: GuildMember) {
  const guild = member.guild;
  const s = (await getSettings(guild.id)).security;
  if (!s.enabled || !s.raidEnabled) return;
  if (member.user.bot) {
    if (!s.blockUnauthorizedBots) return;
    const r = await attribute(guild, { type: AuditLogEvent.BotAdd, targetId: member.id, eventAt: Date.now() });
    if (r.status === 'matched') {
      if (await isTrusted(guild, r.entry.executorId!)) return;
      const kicked = s.nukeMode === 'strict' ? await member.kick('UNHEALING: bot added by untrusted user').then(() => true).catch(() => false) : false;
      await recordIncident(guild, { kind: 'unauthorized-bot', severity: 'high', actorId: r.entry.executorId, attributed: true, evidence: { entryId: r.entry.id, bot: member.id, tag: member.user.tag },
        response: s.nukeMode === 'monitor' ? 'Monitor-only: bot left in place' : kicked ? 'Bot kicked' : 'Could not kick bot' });
      const actor = await guild.client.users.fetch(r.entry.executorId!).catch(() => null);
      if (actor) await registerAction(guild, 'botAdd', actor, r.entry.id, { bot: member.id });
    } else await recordIncident(guild, { kind: 'bot-added-unattributed', severity: 'medium', attributed: false, evidence: { bot: member.id, tag: member.user.tag, why: r.status }, response: 'Uncertain attribution: bot left in place, owner alerted' });
    return;
  }
  const d = joins.record(guild.id, member.id, member.user.createdTimestamp, s);
  if (!d.tripped || onCooldown(`raid:${guild.id}`, s.lockdownMinutes * 60_000)) return;
  // A burst of joins is not evidence against any individual: lockdown by default; quarantine only if the owner enabled it.
  const response: string[] = [];
  if (s.autoLockdown) response.push(await lockdown(guild, 'Mass join detected', s.lockdownMinutes, { auto: true }));
  if (s.raidQuarantine) response.push(await quarantineJoiners(guild, d.joiners, s));
  await recordIncident(guild, { kind: 'mass-join', severity: 'high', attributed: false, evidence: { joins: d.count, windowSec: s.raidJoinWindowSec, users: d.joiners.map((j) => j.id).slice(0, 25) }, response: response.join(' | ') || 'Alert only' });
}

async function quarantineJoiners(guild: Guild, joiners: { id: string; created: number }[], s: SecuritySettings): Promise<string> {
  const maxAge = s.quarantineMaxAccountAgeDays * 86_400_000;
  let done = 0, skipped = 0;
  for (const j of joiners) {
    if (Date.now() - j.created > maxAge) { skipped++; continue; }
    const m = await guild.members.fetch(j.id).catch(() => null);
    if (!m || !m.moderatable || await isTrusted(guild, m.id)) { skipped++; continue; }
    if (await m.timeout(s.quarantineMinutes * 60_000, 'UNHEALING raid quarantine').then(() => true).catch(() => false)) done++; else skipped++;
  }
  return `Quarantine: ${done} new-account joiners timed out for ${s.quarantineMinutes}m, ${skipped} skipped`;
}

// ---------------------------------------------------------------- anti-spam (author of the message is certain evidence)

export async function inspectMessage(msg: Message): Promise<boolean> {
  if (!msg.inGuild() || msg.author.bot || !msg.member) return false;
  const guild = msg.guild;
  const s = (await getSettings(guild.id)).security;
  if (!s.enabled || (!s.spamEnabled && !s.raidEnabled)) return false;
  if (msg.member.permissions.has(P.ManageMessages) || msg.member.permissions.has(P.Administrator)) return false;
  if (await isTrusted(guild, msg.author.id)) return false;
  // Mentions are never inspected: announcements and pings must work normally.
  const d = messages.evaluate({ guildId: guild.id, userId: msg.author.id, content: msg.content }, s);
  if (!d) return false;
  await msg.delete().catch(() => undefined);
  if (onCooldown(`msgoffence:${guild.id}:${msg.author.id}:${d.kind}`, 60_000)) return true;
  let response = 'Message deleted';
  const timeoutIt = d.kind !== 'coordinated' || s.raidQuarantine;
  if (timeoutIt && msg.member.moderatable) response += await msg.member.timeout(10 * 60_000, `UNHEALING: ${d.kind}`).then(() => '; timed out 10m').catch(() => '');
  await recordIncident(guild, { kind: `spam:${d.kind}`, severity: d.kind === 'phishing' || d.kind === 'coordinated' ? 'medium' : 'low', actorId: msg.author.id, attributed: true, evidence: { detail: d.detail, channel: msg.channelId, users: d.userIds }, response });
  return true;
}

// ---------------------------------------------------------------- lockdown

interface LockState { channels: LockRecord[] }

export async function getLockdown(guildId: string) { return prisma.lockdown.findUnique({ where: { guildId } }); }

export async function lockdown(guild: Guild, reason: string, minutes: number, opts: { auto?: boolean; by?: string } = {}): Promise<string> {
  if (await getLockdown(guild.id)) return 'Already in lockdown';
  const everyone = guild.roles.everyone;
  const state: LockState = { channels: [] };
  for (const ch of guild.channels.cache.values()) {
    if (ch.type !== ChannelType.GuildText && ch.type !== ChannelType.GuildAnnouncement) continue;
    const ow = ch.permissionOverwrites.cache.get(everyone.id);
    if (ow?.deny.has(P.SendMessages)) continue; // already locked by staff: not ours to restore
    const rec: LockRecord = { id: ch.id, hadOverwrite: !!ow, origSend: ow?.allow.has(P.SendMessages) ? 'allow' : 'neutral' };
    if (await ch.permissionOverwrites.edit(everyone, { SendMessages: false }, { reason: `UNHEALING lockdown: ${reason}` }).then(() => true).catch(() => false)) state.channels.push(rec);
  }
  const until = new Date(Date.now() + minutes * 60_000);
  await prisma.lockdown.create({ data: { guildId: guild.id, reason, auto: !!opts.auto, startedBy: opts.by ?? null, endsAt: until, state: state as any } });
  await prisma.scheduledTask.upsert({ where: { kind_refId: { kind: 'LOCKDOWN_END', refId: guild.id } }, create: { kind: 'LOCKDOWN_END', refId: guild.id, runAt: until }, update: { runAt: until, status: 'PENDING' } });
  if (!opts.auto) await recordIncident(guild, { kind: 'manual-lockdown', severity: 'medium', actorId: opts.by, attributed: !!opts.by, evidence: { reason, channels: state.channels.length }, response: `Locked ${state.channels.length} channels` });
  return `Lockdown: ${state.channels.length} channels locked until ${until.toISOString()}`;
}

/** Returns restored/skipped counts, or null when there was no lockdown. Only the bot's own changes are reverted. */
export async function unlock(guild: Guild, reason = 'unlock'): Promise<{ restored: number; skipped: { id: string; reason: string }[] } | null> {
  const rec = await getLockdown(guild.id);
  if (!rec) return null;
  const state = rec.state as unknown as LockState;
  let restored = 0;
  const skipped: { id: string; reason: string }[] = [];
  for (const c of state.channels) {
    const ch = guild.channels.cache.get(c.id);
    if (!ch || !('permissionOverwrites' in ch)) { skipped.push({ id: c.id, reason: 'channel no longer exists' }); continue; }
    const ow = ch.permissionOverwrites.cache.get(guild.roles.everyone.id);
    const plan = planUnlock(ow ? { allow: ow.allow.bitfield, deny: ow.deny.bitfield } : null, c);
    if (plan.action === 'skip') { skipped.push({ id: c.id, reason: plan.reason }); continue; }
    const ok = plan.deleteOverwrite
      ? await ch.permissionOverwrites.delete(guild.roles.everyone, `UNHEALING ${reason}`).then(() => true).catch(() => false)
      : await ch.permissionOverwrites.edit(guild.roles.everyone, { SendMessages: plan.setSend }, { reason: `UNHEALING ${reason}` }).then(() => true).catch(() => false);
    if (ok) restored++; else skipped.push({ id: c.id, reason: 'API refused the change' });
  }
  await prisma.lockdown.deleteMany({ where: { guildId: guild.id } });
  await prisma.scheduledTask.deleteMany({ where: { kind: 'LOCKDOWN_END', refId: guild.id } });
  return { restored, skipped };
}

// ---------------------------------------------------------------- structure backups


export interface BackupData {
  version: 1;
  roles: { id: string; name: string; color: number; hoist: boolean; mentionable: boolean; permissions: string; position: number }[];
  channels: { id: string; name: string; type: number; parentId: string | null; position: number; topic: string | null; nsfw: boolean; rateLimitPerUser: number;
    overwrites: { id: string; type: number; allow: string; deny: string }[] }[];
}

export async function createBackup(guild: Guild, reason = 'scheduled') {
  const data: BackupData = {
    version: 1,
    roles: guild.roles.cache.filter((r) => !r.managed && r.id !== guild.id).map((r) => ({
      id: r.id, name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: r.permissions.bitfield.toString(), position: r.position })),
    channels: guild.channels.cache.filter((c) => !c.isThread()).map((c: any) => ({
      id: c.id, name: c.name, type: c.type, parentId: c.parentId ?? null, position: c.position ?? 0, topic: c.topic ?? null, nsfw: !!c.nsfw, rateLimitPerUser: c.rateLimitPerUser ?? 0,
      overwrites: c.permissionOverwrites ? [...c.permissionOverwrites.cache.values()].map((o: any) => ({ id: o.id, type: o.type, allow: o.allow.bitfield.toString(), deny: o.deny.bitfield.toString() })) : [] })),
  };
  const row = await prisma.guildBackup.create({ data: { guildId: guild.id, reason, data: data as any } });
  const old = await prisma.guildBackup.findMany({ where: { guildId: guild.id, reason: { not: 'lockdown-state' } }, orderBy: { createdAt: 'desc' }, skip: 10, select: { id: true } });
  if (old.length) await prisma.guildBackup.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });
  return { id: row.id, roles: data.roles.length, channels: data.channels.length };
}

async function loadBackup(guild: Guild, backupId?: string) {
  return backupId
    ? prisma.guildBackup.findFirst({ where: { id: backupId, guildId: guild.id } })
    : prisma.guildBackup.findFirst({ where: { guildId: guild.id, reason: { not: 'lockdown-state' } }, orderBy: { createdAt: 'desc' } });
}

/** Read-only preview of what a restore would recreate. Changes nothing. */
export async function previewRestore(guild: Guild, backupId?: string): Promise<{ backupId: string; createdAt: Date; plan: RestorePlan } | null> {
  const rec = await loadBackup(guild, backupId);
  if (!rec) return null;
  const data = rec.data as unknown as BackupData;
  const plan = planRestore(data, {
    roleIds: new Set(guild.roles.cache.keys()), roleNames: new Set([...guild.roles.cache.values()].map((r) => r.name.toLowerCase())),
    channelIds: new Set(guild.channels.cache.keys()),
    channelKeys: new Set([...guild.channels.cache.values()].map((c) => `${c.type}:${c.name.toLowerCase()}`)),
  });
  return { backupId: rec.id, createdAt: rec.createdAt, plan };
}

/**
 * Recreate roles and channels that no longer exist (per planRestore). New objects get NEW Discord IDs and no
 * messages or member role assignments are restored. Existing roles/channels are never modified.
 */
export async function restoreMissing(guild: Guild, backupId?: string) {
  const rec = await loadBackup(guild, backupId);
  if (!rec) return null;
  const data = rec.data as unknown as BackupData;
  const prev = (await previewRestore(guild, rec.id))!.plan;
  const wantRoles = new Set(prev.rolesToCreate.map((r) => r.id)), wantCh = new Set(prev.channelsToCreate.map((c) => c.id));
  const roleMap = new Map<string, string>();
  const chMap = new Map<string, string>();
  for (const r of data.roles) if (guild.roles.cache.has(r.id)) roleMap.set(r.id, r.id);
  for (const c of data.channels) if (guild.channels.cache.has(c.id)) chMap.set(c.id, c.id);
  let rolesMade = 0, channelsMade = 0, failed = 0;
  for (const r of data.roles.filter((x) => wantRoles.has(x.id)).sort((a, b) => a.position - b.position)) {
    const made = await guild.roles.create({ name: r.name, color: r.color, hoist: r.hoist, mentionable: r.mentionable, permissions: BigInt(r.permissions), reason: 'UNHEALING restore' }).catch(() => null);
    if (made) { roleMap.set(r.id, made.id); rolesMade++; } else failed++;
  }
  const ordered = data.channels.filter((c) => wantCh.has(c.id))
    .sort((a, b) => (a.type === ChannelType.GuildCategory ? -1 : 1) - (b.type === ChannelType.GuildCategory ? -1 : 1) || a.position - b.position);
  for (const c of ordered) {
    const overwrites = c.overwrites.filter((o) => o.type === OverwriteType.Role ? (o.id === guild.id || roleMap.has(o.id)) : true)
      .map((o) => ({ id: o.type === OverwriteType.Role ? (roleMap.get(o.id) ?? o.id) : o.id, type: o.type, allow: BigInt(o.allow), deny: BigInt(o.deny) }));
    const made = await guild.channels.create({
      name: c.name, type: c.type as any, topic: c.topic ?? undefined, nsfw: c.nsfw, rateLimitPerUser: c.rateLimitPerUser || undefined,
      parent: c.parentId ? chMap.get(c.parentId) ?? null : null, permissionOverwrites: overwrites, reason: 'UNHEALING restore',
    }).catch(() => null);
    if (made) { chMap.set(c.id, made.id); channelsMade++; } else failed++;
  }
  return { backupId: rec.id, createdAt: rec.createdAt, rolesMade, channelsMade, failed };
}
