import { createHash, randomBytes } from 'node:crypto';
import { dashboardOrigin } from './dashboard-auth.js';

export type WebGrant = { requestId:string; guildId:string; userId:string; channelId:string; revision:number; expiresAt:number };
const grants=new Map<string,WebGrant>();
const lifetime=15*60_000;
const digest=(key:string)=>createHash('sha256').update(key).digest('hex');
export const boosterWebOrigin=()=>dashboardOrigin(process.env);
export function issueBoosterWebGrant(identity:Omit<WebGrant,'expiresAt'>, now=Date.now()):string|null {
  const origin=boosterWebOrigin(); if(!origin)return null;
  for(const [key,grant] of grants)if(grant.expiresAt<=now||grant.requestId===identity.requestId)grants.delete(key);
  if(grants.size>=1000)throw new Error('Too many active editor links. Try again later.');
  const secret=randomBytes(32).toString('base64url');
  grants.set(digest(secret),{...identity,expiresAt:now+lifetime});
  // Fragment is not transmitted in HTTP requests, access logs or referrers.
  return origin+'/booster-web#'+secret;
}
export function readBoosterWebGrant(secret:unknown, now=Date.now()):WebGrant|null {
  if(typeof secret!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(secret))return null;
  const key=digest(secret),grant=grants.get(key);
  if(!grant||grant.expiresAt<=now){grants.delete(key);return null;}
  return {...grant};
}
export function consumeBoosterWebGrant(secret:string){grants.delete(digest(secret));}
