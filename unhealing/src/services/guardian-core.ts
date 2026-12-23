/** A unique, attributed Discord audit event; timestamps are the audit entry's creation time. */
export interface AuditHit { id: string; target: string; at: number }
export class AuditBurst {
  private readonly seen = new Map<string, number>();
  private readonly groups = new Map<string, AuditHit[]>();
  accept(key: string, hit: AuditHit, limit: number, windowMs: number, now = Date.now()): AuditHit[] | null {
    if (!hit.id || !hit.target || !Number.isFinite(hit.at) || hit.at > now + 2000 || now - hit.at > 60_000) return null;
    if (this.seen.has(hit.id)) return null;
    this.seen.set(hit.id, now);
    const old = this.groups.get(key) ?? [];
    const latest = Math.max(hit.at, ...old.map(x => x.at));
    const within = old.filter(x => latest - x.at < windowMs);
    if (latest - hit.at < windowMs && !within.some(x => x.target === hit.target)) within.push(hit);
    within.sort((a, b) => a.at - b.at);
    if (within.length >= limit) { this.groups.delete(key); return within; }
    this.groups.set(key, within);
    return null;
  }
  sweep(now = Date.now()) {
    for (const [id, at] of this.seen) if (now - at > 660_000) this.seen.delete(id);
    for (const [key, hits] of this.groups) if (!hits.length || now - hits[hits.length-1].at > 660_000) this.groups.delete(key);
  }
}
export const MAX_TIMEOUT_MS = 28 * 24 * 60 * 60 * 1000;
/** No attacker-controlled raw connection errors or credentials go into logs. */
export function musicErrorReason(err: unknown): string {
  const x = err && typeof err === 'object' ? err as {code?: unknown; message?: unknown; cause?: {code?:unknown;message?:unknown}} : {};
  const text = `${x.code ?? ''} ${x.cause?.code ?? ''} ${x.message ?? (typeof err === 'string' ? err : '')} ${x.cause?.message ?? ''}`;
  if (/401|403|unauthori[sz]ed|forbidden|authentication/i.test(text)) return 'authentication rejected';
  if (/ENOTFOUND|EAI_AGAIN|DNS/i.test(text)) return 'DNS lookup failed';
  if (/ECONNREFUSED/i.test(text)) return 'connection refused';
  if (/ETIMEDOUT|timeout|timed out|AbortError/i.test(text)) return 'connection timed out';
  if (/certificate|TLS|SSL/i.test(text)) return 'TLS verification failed';
  if (/404|unexpected server response/i.test(text)) return 'HTTP or WebSocket handshake rejected';
  if (/ECONNRESET|socket hang up/i.test(text)) return 'connection reset';
  return 'unknown connection failure';
}
export function cleanNodeName(node: unknown): string {
  const name = node && typeof node === 'object' && 'name' in node ? (node as {name:unknown}).name : undefined;
  return typeof name === 'string' && /^[a-zA-Z0-9 ._-]{1,60}$/.test(name) ? name : 'unknown';
}
