import { PermissionFlagsBits as P } from 'discord.js';

/** Pure detection and planning logic. No Discord or database access: everything here is unit-testable. */

// ------------------------------------------------------------------ sliding window

export class WindowCounter {
  private hits = new Map<string, number[]>();
  hit(key: string, windowMs: number, now = Date.now()): number {
    const arr = (this.hits.get(key) ?? []).filter((t) => now - t < windowMs);
    arr.push(now);
    this.hits.set(key, arr);
    return arr.length;
  }
  reset(key: string) { this.hits.delete(key); }
  sweep(maxAgeMs = 600_000, now = Date.now()) {
    for (const [k, v] of this.hits) if (!v.length || now - v[v.length - 1]! > maxAgeMs) this.hits.delete(k);
  }
}

// ------------------------------------------------------------------ permissions

/**
 * Permissions treated as dangerous. MentionEveryone is deliberately absent: it is not destructive and
 * staff announcement roles must stay untouched.
 */
export const DANGEROUS_PERMS = [
  P.Administrator, P.ManageGuild, P.ManageRoles, P.ManageChannels, P.BanMembers, P.KickMembers, P.ManageWebhooks,
];
export const gainedDangerous = (oldPerms: bigint, newPerms: bigint): bigint[] =>
  DANGEROUS_PERMS.filter((p) => (newPerms & p) === p && (oldPerms & p) !== p);
export const hasDangerous = (perms: bigint): boolean => DANGEROUS_PERMS.some((p) => (perms & p) === p);
export const hasAdmin = (perms: bigint): boolean => (perms & P.Administrator) === P.Administrator;

// ------------------------------------------------------------------ audit log attribution

export interface AuditEntryLite {
  id: string; action: number; targetId: string | null; executorId: string | null; createdTimestamp: number;
  changes: { key: string; old?: unknown; new?: unknown }[];
}
export interface AuditQuery {
  action: number;
  targetId?: string;
  /** When the gateway event was received (ms). Entries must fall just before it. */
  eventAt: number;
  maxAgeMs?: number;
  futureSkewMs?: number;
  extra?: (e: AuditEntryLite) => boolean;
  /** Entry IDs already attributed to an earlier event. */
  usedIds?: ReadonlySet<string>;
  ignoreExecutorIds?: readonly string[];
}
export type AuditMatch =
  | { status: 'matched'; entry: AuditEntryLite }
  | { status: 'ambiguous'; executorIds: string[] }
  | { status: 'none' };

/**
 * Match an event to exactly one audit entry by action type, target, age window and optional predicate.
 * Different executors among candidates make the result `ambiguous`: callers must not punish anyone.
 */
export function matchAudit(entries: readonly AuditEntryLite[], q: AuditQuery): AuditMatch {
  const maxAge = q.maxAgeMs ?? 10_000, skew = q.futureSkewMs ?? 2_000;
  const candidates = entries.filter((e) =>
    e.action === q.action
    && (q.targetId === undefined || e.targetId === q.targetId)
    && e.executorId !== null
    && !q.ignoreExecutorIds?.includes(e.executorId)
    && !q.usedIds?.has(e.id)
    && e.createdTimestamp >= q.eventAt - maxAge
    && e.createdTimestamp <= q.eventAt + skew
    && (q.extra ? q.extra(e) : true));
  if (!candidates.length) return { status: 'none' };
  const executors = [...new Set(candidates.map((c) => c.executorId!))];
  if (executors.length > 1) return { status: 'ambiguous', executorIds: executors };
  const entry = candidates.reduce((a, b) => (Math.abs(b.createdTimestamp - q.eventAt) < Math.abs(a.createdTimestamp - q.eventAt) ? b : a));
  return { status: 'matched', entry };
}

// ------------------------------------------------------------------ anti-traitor planning

export interface RoleLite { id: string; name: string; position: number; managed: boolean; permissions: bigint; isEveryone?: boolean }
export interface TraitorPlanInput { isOwner: boolean; botHighest: number; memberHighest: number; roles: RoleLite[]; everyonePerms: bigint }
export interface TraitorPlan {
  canManage: boolean; removeRoleIds: string[]; blocked: { id: string; reason: string }[];
  remainingPerms: bigint; retainsAdmin: boolean; canTimeout: boolean; notes: string[];
}

/** Decide what the bot may do to a staff member without bypassing owner protection or the role hierarchy. */
export function planTraitorResponse(i: TraitorPlanInput): TraitorPlan {
  const base = i.roles.filter((r) => !r.isEveryone);
  const all = base.reduce((a, r) => a | r.permissions, i.everyonePerms);
  if (i.isOwner) return { canManage: false, removeRoleIds: [], blocked: [], remainingPerms: all, retainsAdmin: hasAdmin(all), canTimeout: false, notes: ['target is the server owner: never moderated'] };
  if (i.memberHighest >= i.botHighest)
    return { canManage: false, removeRoleIds: [], blocked: [], remainingPerms: all, retainsAdmin: hasAdmin(all), canTimeout: false, notes: ['member role is equal to or above the bot: hierarchy forbids any action'] };
  const removable: string[] = [], blocked: { id: string; reason: string }[] = [];
  for (const r of base) {
    if (!hasDangerous(r.permissions)) continue;
    if (r.managed) blocked.push({ id: r.id, reason: 'managed (integration) role' });
    else if (r.position >= i.botHighest) blocked.push({ id: r.id, reason: 'role is equal to or above the bot' });
    else removable.push(r.id);
  }
  const remaining = base.filter((r) => !removable.includes(r.id)).reduce((a, r) => a | r.permissions, i.everyonePerms);
  const retainsAdmin = hasAdmin(remaining);
  const notes: string[] = [];
  if (retainsAdmin) notes.push('member keeps Administrator after revocation: Discord forbids timing out administrators');
  return { canManage: true, removeRoleIds: removable, blocked, remainingPerms: remaining, retainsAdmin, canTimeout: !retainsAdmin, notes };
}

// ------------------------------------------------------------------ lockdown restore planning

export interface LockRecord { id: string; hadOverwrite: boolean; origSend: 'allow' | 'neutral' }
export type UnlockPlan =
  | { action: 'skip'; reason: string }
  | { action: 'restore'; setSend: true | null; deleteOverwrite: boolean };

/**
 * Restore only what the bot changed. If staff altered the overwrite after the lockdown (the SendMessages deny
 * is gone) nothing is touched; other bits staff changed meanwhile are preserved.
 */
export function planUnlock(current: { allow: bigint; deny: bigint } | null, rec: LockRecord): UnlockPlan {
  if (!current) return { action: 'skip', reason: 'overwrite no longer exists' };
  if ((current.deny & P.SendMessages) === 0n) return { action: 'skip', reason: 'changed by staff since lockdown' };
  const setSend = rec.origSend === 'allow' ? (true as const) : null;
  const newDeny = current.deny & ~P.SendMessages;
  const newAllow = setSend ? current.allow | P.SendMessages : current.allow & ~P.SendMessages;
  return { action: 'restore', setSend, deleteOverwrite: !rec.hadOverwrite && newAllow === 0n && newDeny === 0n };
}

// ------------------------------------------------------------------ restore planning

export interface BackupRole { id: string; name: string; position: number }
export interface BackupChannel { id: string; name: string; type: number; parentId: string | null; position: number }
export const RESTORABLE_CHANNEL_TYPES = [0, 2, 4, 5]; // text, voice, category, announcement

export interface RestorePlan {
  rolesToCreate: BackupRole[]; channelsToCreate: BackupChannel[];
  presentRoles: number; presentChannels: number; unsupported: { name: string; type: number }[];
}
export function planRestore(
  data: { roles: BackupRole[]; channels: BackupChannel[] },
  live: { roleIds: ReadonlySet<string>; roleNames: ReadonlySet<string>; channelIds: ReadonlySet<string>; channelKeys: ReadonlySet<string> },
): RestorePlan {
  const rolesToCreate = data.roles.filter((r) => !live.roleIds.has(r.id) && !live.roleNames.has(r.name.toLowerCase()));
  const unsupported: RestorePlan['unsupported'] = [];
  const channelsToCreate: BackupChannel[] = [];
  for (const c of data.channels) {
    if (live.channelIds.has(c.id) || live.channelKeys.has(`${c.type}:${c.name.toLowerCase()}`)) continue;
    if (!RESTORABLE_CHANNEL_TYPES.includes(c.type)) { unsupported.push({ name: c.name, type: c.type }); continue; }
    channelsToCreate.push(c);
  }
  return {
    rolesToCreate, channelsToCreate, unsupported,
    presentRoles: data.roles.length - rolesToCreate.length,
    presentChannels: data.channels.length - channelsToCreate.length - unsupported.length,
  };
}

// ------------------------------------------------------------------ links / phishing

export function extractHosts(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/\b(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,}|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:\/[^\s]*)?/gi)) out.push(m[1]!.toLowerCase());
  return out;
}
export function suspiciousLink(text: string, denylist: string[]): string | null {
  for (const h of extractHosts(text)) {
    if (denylist.some((d) => h === d.toLowerCase() || h.endsWith('.' + d.toLowerCase()))) return `denylisted domain ${h}`;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return `raw IP link ${h}`;
    if (h.split('.').some((l) => l.startsWith('xn--'))) return `punycode domain ${h}`;
  }
  return null;
}

const OFFICIAL = ['discord.com', 'discord.gg', 'discordapp.com', 'discordapp.net', 'discord.media', 'discordstatus.com', 'discord.new', 'discord.gift', 'discord.gifts', 'steamcommunity.com', 'steampowered.com'];
const BRANDS = ['discord', 'discordapp', 'steamcommunity', 'steampowered'];
const BAIT = /(gift|nitro|free|promo|airdrop|giveaway|claim|verify|login|reward)/;

export function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)] as number[]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length]![b.length]!;
}

/** Heuristic phishing check: lookalike or bait domains imitating Discord/Steam. Returns a reason or null. */
export function phishingReason(text: string): string | null {
  for (const raw of extractHosts(text)) {
    const host = raw.replace(/^www\./, '');
    if (/^\d/.test(host)) continue;
    if (OFFICIAL.some((o) => host === o || host.endsWith('.' + o))) continue;
    const labels = host.split('.');
    const reg = labels[labels.length - 2] ?? '';
    if (labels.slice(0, -1).some((l) => BRANDS.some((b) => l.includes(b)) && BAIT.test(host))) return `phishing-style domain ${host}`;
    if (BRANDS.some((b) => reg !== b && levenshtein(reg, b) <= 2 && reg.length >= 6)) return `lookalike of an official domain: ${host}`;
    if (labels.slice(0, -2).some((l) => BRANDS.includes(l) || l === 'discord')) return `official name used as subdomain: ${host}`;
  }
  return null;
}

// ------------------------------------------------------------------ message detection (NO mention logic by design)

/** Text for repeat/coordination checks: pings removed, so ping-only messages are never evidence. */
export const repeatableContent = (s: string) => s.replace(/<(?:@[!&]?|#)\d+>|@everyone|@here/g, '').trim();
export const normalizeContent = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export interface MessageCfg {
  spamEnabled: boolean; raidEnabled: boolean; spamCount: number; spamWindowSec: number; repeatCount: number;
  blockLinks: boolean; phishing: boolean; linkDenylist: string[]; coordUsers: number; coordWindowSec: number;
}
export interface Detection { kind: 'flood' | 'repeat' | 'link' | 'phishing' | 'coordinated'; detail: string; userIds?: string[] }

export class MessageDetector {
  private counters = new WindowCounter();
  private last = new Map<string, string>();
  private coord = new Map<string, Map<string, number>>();

  evaluate(m: { guildId: string; userId: string; content: string; now?: number }, c: MessageCfg): Detection | null {
    const now = m.now ?? Date.now();
    const key = `${m.guildId}:${m.userId}`;
    const body = repeatableContent(m.content);
    if (c.spamEnabled && m.content) {
      if (c.blockLinks) { const l = suspiciousLink(m.content, c.linkDenylist); if (l) return { kind: 'link', detail: l }; }
      if (c.phishing) { const p = phishingReason(m.content); if (p) return { kind: 'phishing', detail: p }; }
    }
    if (c.raidEnabled && body.length >= 8) {
      const ck = `${m.guildId}:${normalizeContent(body)}`;
      const users = this.coord.get(ck) ?? new Map<string, number>();
      for (const [u, t] of users) if (now - t > c.coordWindowSec * 1000) users.delete(u);
      users.set(m.userId, now);
      this.coord.set(ck, users);
      if (users.size >= c.coordUsers) return { kind: 'coordinated', detail: `${users.size} users posted the same text within ${c.coordWindowSec}s`, userIds: [...users.keys()] };
    }
    if (!c.spamEnabled) return null;
    const rate = this.counters.hit(`spam:${key}`, c.spamWindowSec * 1000, now);
    if (rate >= c.spamCount) return { kind: 'flood', detail: `${rate} messages in ${c.spamWindowSec}s` };
    if (body.length > 3) {
      const norm = normalizeContent(body);
      const same = this.last.get(key) === norm ? this.counters.hit(`rep:${key}`, 60_000, now) : (this.counters.reset(`rep:${key}`), this.counters.hit(`rep:${key}`, 60_000, now));
      this.last.set(key, norm);
      if (same >= c.repeatCount) return { kind: 'repeat', detail: `${same} identical messages` };
    }
    return null;
  }
  sweep(now = Date.now()) {
    this.counters.sweep(600_000, now);
    for (const [k, u] of this.coord) { for (const [id, t] of u) if (now - t > 300_000) u.delete(id); if (!u.size) this.coord.delete(k); }
  }
}

export class JoinDetector {
  private joins = new Map<string, { t: number; id: string; created: number }[]>();
  record(guildId: string, userId: string, accountCreatedMs: number, cfg: { raidJoinCount: number; raidJoinWindowSec: number }, now = Date.now()) {
    const recent = (this.joins.get(guildId) ?? []).filter((j) => now - j.t < cfg.raidJoinWindowSec * 1000);
    recent.push({ t: now, id: userId, created: accountCreatedMs });
    this.joins.set(guildId, recent);
    return { tripped: recent.length >= cfg.raidJoinCount, count: recent.length, joiners: recent.map((j) => ({ id: j.id, created: j.created })) };
  }
}
