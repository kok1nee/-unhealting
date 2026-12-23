import { createHash, randomBytes } from 'node:crypto';
const token = () => randomBytes(24).toString('base64url');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export interface DashboardIdentity { guildId: string; ownerId: string }
interface Timed extends DashboardIdentity { expires: number }
export interface DashboardSession extends Timed { csrf: string }
export class DashboardAuth {
  private codes = new Map<string, Timed>();
  private sessions = new Map<string, DashboardSession>();
  constructor(private now = () => Date.now()) {}
  sweep() { for (const map of [this.codes, this.sessions]) for (const [key, v] of map) if (v.expires <= this.now()) map.delete(key); }
  issue(identity: DashboardIdentity): string {
    this.sweep();
    for (const [key,v] of this.codes) if(v.ownerId===identity.ownerId && v.guildId===identity.guildId) this.codes.delete(key);
    if (this.codes.size >= 1000) throw new Error('Too many active login codes. Try again later.');
    const code = token(); this.codes.set(digest(code), {...identity,expires:this.now()+5*60_000}); return code;
  }
  redeem(code: string): { token: string; session: DashboardSession } | null {
    this.sweep(); if(!/^[A-Za-z0-9_-]{32}$/.test(code)) return null;
    const key=digest(code), identity=this.codes.get(key); if(!identity) return null;
    this.codes.delete(key); if(this.sessions.size>=1000) return null;
    const secret=token(); const session={guildId:identity.guildId,ownerId:identity.ownerId,expires:this.now()+60*60_000,csrf:token()};
    this.sessions.set(digest(secret),session); return {token:secret,session};
  }
  get(secret: string): DashboardSession | null {
    if(!/^[A-Za-z0-9_-]{32}$/.test(secret)) return null;
    const key=digest(secret), s=this.sessions.get(key); if(!s) return null;
    if(s.expires<=this.now()){this.sessions.delete(key);return null;} return s;
  }
  revoke(secret: string) { this.sessions.delete(digest(secret)); }
}
export function dashboardOrigin(env: Record<string,string|undefined>): string | null {
  const candidate = env.DASHBOARD_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '');
  if(!candidate) return null;
  try { const u = new URL(candidate); if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)return null; return u.origin; } catch{return null;}
}
export const escapeHtml = (value: unknown) => String(value ?? '').replace(/[&<>"']/g, ch=>(({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'} as Record<string,string>)[ch]!));
