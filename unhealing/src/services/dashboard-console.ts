import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { escapeHtml as h } from './dashboard-auth.js';
import type { DashboardModel } from './dashboard-ui.js';

// Display-only, expiring brand hints. Never accepted as credentials or used to select an authenticated guild.
export class DashboardBrand {
  private readonly secret = randomBytes(32);
  constructor(private readonly now = () => Date.now()) {}
  private mac(value: string) { return createHmac('sha256', this.secret).update('dashboard-brand:'+value).digest('base64url'); }
  issue(guildId: string): string {
    const value = `${guildId}.${this.now()+300_000}`;
    return `${value}.${this.mac(value)}`;
  }
  read(raw: string|null): string|null {
    if (!raw || !/^\d{15,25}\.\d{1,16}\.[A-Za-z0-9_-]{43}$/.test(raw)) return null;
    const [guildId, expiry, signature] = raw.split('.');
    if (Number(expiry) <= this.now() || Number(expiry) > this.now()+300_000) return null;
    const expected = this.mac(`${guildId}.${expiry}`);
    if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
    return guildId;
  }
}
export interface ConsoleSnapshot {
  channelCount: number;
  roleCount: number;
  openTickets: number|null;
  closedTickets: number|null;
  rooms: {channel:string; worker:string; track:string; status:string; queued:number}[];
  roomCount:number;
}
export const CONSOLE_ASSETS = {
  '/dashboard/media/access.gif':'access.gif',
  '/dashboard/media/access.png':'access.png',
  '/dashboard/media/insignia.gif':'insignia.gif',
  '/dashboard/media/insignia.png':'insignia.png',
} as const;
export function consoleAsset(path:string): string|undefined {
  return Object.hasOwn(CONSOLE_ASSETS,path)?CONSOLE_ASSETS[path as keyof typeof CONSOLE_ASSETS]:undefined;
}
function image(kind:'access'|'insignia',cls:string) {
  const path='/dashboard/media/'+kind;
  return `<picture class="${cls}"><source media="(prefers-reduced-motion: reduce)" srcset="${path}.png"><img src="${path}.gif" alt="" ${kind==='insignia'?'loading="lazy"':''} decoding="async"></picture>`;
}
export function accessGate(error='', guildName='UNHEALING', brandHint='') {
  const brand=h(guildName||'UNHEALING');
  return `<main class="gate" id="gate" tabindex="-1"><div class="gate-top"><span><i></i> UNHEALING // NETWORK OPERATIONS</span><span>ACCESS GATE / 07</span></div><div class="gate-grid"><section class="gate-visual" aria-label="UNHEALING identity"><div class="gate-coord">SYS.07 // AUTHENTICATION</div>${image('access','gate-picture')}<div class="gate-sign"><span>SERVER-LINKED CONTROL</span><strong>${brand}</strong><small>PRIVATE OWNER WORKSPACE</small></div><div class="gate-visual-foot"><span>01 / IDENTITY</span><span>02 / AUTHORIZATION</span></div></section><section class="gate-content"><div class="gate-kicker">// AUTHORIZATION REQUIRED</div><h1>ACCESS<br><span>GATE</span></h1><p class="gate-lead">Control your Discord server through the UNHEALING network. A private, one-time access code is required.</p><div class="gate-instructions"><h2>ACCESS INSTRUCTIONS <span>01–03</span></h2><div><b>01</b><p>Run <code>/unhealing admin web</code> in your server as its owner.</p></div><div><b>02</b><p>Copy the private code from the bot's response.</p></div><div><b>03</b><p>Paste the code below to enter the command center.</p></div></div>${error?`<p class="gate-error" role="alert">${h(error)}</p>`:''}<form class="gate-form" method="post" action="/dashboard/login"><input type="hidden" name="brand" value="${h(brandHint)}"><label for="code">ONE-TIME ACCESS CODE</label><input id="code" name="code" type="password" autocomplete="off" autocapitalize="none" spellcheck="false" minlength="32" maxlength="32" required placeholder="Paste private access code"><button class="gate-enter" type="submit">AUTHENTICATE <span>→</span></button></form><p class="gate-note">Code expires in 5 minutes and works once. Never share your code. Only the server owner can enter.</p></section></div><footer class="gate-bottom"><span><i></i> AWAITING AUTHORIZATION</span><span>SESSION / 60 MINUTES</span><span>NO DISCORD PASSWORD REQUIRED</span></footer>${error?'':`<div class="gate-intro">${image('access','intro-picture')}<strong>${brand}</strong><span>INITIALIZING ACCESS GATE</span><div class="intro-meter"><b></b></div><a href="#gate">Skip intro →</a></div>`}</main>`;
}
const fmt=(value:number|null|undefined)=>value==null?'—':value.toLocaleString('en-US');
const label=(v:unknown,on='Enabled',off='Disabled')=>v===true?on:v===false?off:'Not configured';
function state(name:string,v:unknown){return `<div class="ops-state"><span>${h(name)}</span><b class="${v===true?'is-on':v===false?'is-off':'is-unknown'}">${h(label(v,'ON','OFF'))}</b></div>`;}
function tile(title:string,value:string|number,sub:string,accent='cyan'){return `<div class="ops-metric ${accent}"><span>${h(title)}</span><strong>${h(value)}</strong><small>${h(sub)}</small></div>`;}
function card(title:string,code:string,body:string,link?:string){return `<section class="ops-card"><header><span class="ops-slashes">//</span><h2>${h(title)}</h2><small>${h(code)}</small></header><div class="ops-card-body">${body}</div>${link?`<a class="ops-card-link" href="/dashboard?view=${link}">OPEN MODULE <span>→</span></a>`:''}</section>`;}
export function consoleOverview(m:DashboardModel) {
  const s=m.settings.security, w=m.settings.welcome,t=m.settings.tickets, data=m.console;
  const count=m.permissions.filter(p=>p.ok).length;
  const security=s.enabled===true;
  const stateText=m.locked?'LOCKDOWN ACTIVE':security?'PROTECTION ENABLED':'PROTECTION PAUSED';
  const latest=m.incidents.slice(0,5);
  const choices=Array.isArray(t.choices)?t.choices.filter((v):v is string=>typeof v==='string').slice(0,4):[];
  const nodes=`${m.music.connected} / ${m.music.total}`;
  const status=card('Protection','01',`<div class="ops-radar" aria-hidden="true"><span></span><b>+</b></div>${state('Guardian',s.enabled)}${state('Auto lockdown',s.autoLockdown)}${state('Block unauthorized bots',s.blockUnauthorizedBots)}${state('Link filtering',s.blockLinks)}<p class="ops-muted">${count}/${m.permissions.length} required permissions · check role hierarchy</p>`,'security');
  const feed=card('Incident feed','02',latest.length?`<div class="ops-feed">${latest.map(i=>`<div><span class="feed-severity ${i.severity==='high'?'sev-high':i.severity==='medium'?'sev-medium':''}"></span><div><strong>${h(i.kind)}</strong><small>${h(i.at)} UTC · ${h(i.response||'Logged')}</small></div></div>`).join('')}</div>`:'<p class="ops-empty">No recorded incidents in this snapshot.</p>','incidents');
  const tickets=card('Support cases','03',`<div class="ops-pair"><div><small>OPEN</small><strong>${fmt(data?.openTickets)}</strong></div><div><small>CLOSED</small><strong>${fmt(data?.closedTickets)}</strong></div></div><div class="ops-state"><span>Reasons required</span><b class="is-on">ON</b></div>${choices.length?`<div class="ops-category">${choices.map(c=>`<span>${h(c)}</span>`).join('')}</div>`:'<p class="ops-muted">No saved categories in this snapshot.</p>'}`,'tickets');
  const welcome=card('Welcome & access','04',`${state('Welcome messages',w.enabled)}${state('Verification role',!!w.verificationRoleId)}<div class="ops-state"><span>Card style</span><b>${h(w.cardStyle==='night-drive'?'ANIMATED':w.cardStyle==='classic'?'CLASSIC':'DEFAULT')}</b></div><div class="ops-state"><span>Media</span><b>${w.mediaUrl?'CUSTOM':'BUILT-IN'}</b></div><p class="ops-muted">Edit GIFs, welcome text and role settings.</p>`,'welcome');
  const music=card('Audio network','05',`<div class="ops-audio" aria-hidden="true">${Array.from({length:29},(_,i)=>`<i style="--i:${i};--amplitude:${18+((i*29)%62)}%"></i>`).join('')}</div><div class="ops-state"><span>Music nodes</span><b>${h(nodes)}</b></div><div class="ops-state"><span>Active server rooms</span><b>${fmt(data?.roomCount)}</b></div>${data?.rooms.length?`<div class="ops-feed ops-rooms">${data.rooms.slice(0,2).map(r=>`<div><span class="feed-severity"></span><div><strong>${h(r.channel)} · ${h(r.status)}</strong><small>${h(r.track)} · ${h(r.queued)} queued</small></div></div>`).join('')}</div>`:'<p class="ops-muted">No room details in this snapshot.</p>'}`,'music');
  const identity=card('Server identity','06',`<div class="ops-identity">${image('insignia','ops-insignia')}<div><strong>${h(m.guildName)}</strong><small>OWNER AUTHORIZED</small><p class="ops-muted">Server-scoped command center</p></div></div><div class="ops-state"><span>Structure backup</span><b>${m.backupAt?'SAVED':'MISSING'}</b></div><div class="ops-state"><span>Trusted users</span><b>${fmt(m.trusted)}</b></div>`);
  return `<section class="ops-console"><div class="ops-hero"><div><div class="ops-kicker">NETWORK OPERATIONS // 07</div><h2>COMMAND CENTER</h2><div class="ops-status ${m.locked||!security?'ops-alert':''}"><i></i>${stateText}</div><p>Authenticated workspace for ${h(m.guildName)}. Metrics are server snapshots, not a live threat assessment.</p><div class="ops-hero-links"><a href="/dashboard?view=security">SECURITY CONTROL →</a><a href="/dashboard?view=incidents">INCIDENT HISTORY →</a></div></div><div class="ops-globe" aria-hidden="true"><div class="globe-orbit"></div><div class="globe-grid"></div><div class="globe-center">+</div><span>SERVER LINK</span></div></div><div class="ops-metrics">${tile('Members',fmt(m.memberCount),'Current server membership')}${tile('Channels',fmt(data?.channelCount),'Cached channels')}${tile('Permissions',`${count}/${m.permissions.length}`,'Guardian access')}${tile('Tickets',fmt(data?.openTickets),'Open cases','red')}${tile('Audio rooms',fmt(data?.roomCount),'This server')}</div><div class="ops-grid">${status}${feed}${tickets}${welcome}${music}${identity}</div></section>`;
}
export function consoleRoomList(m:DashboardModel){const data=m.console;if(!data)return '';return card('Active voice rooms','SERVER SCOPED',data.rooms.length?`<div class="ops-room-list">${data.rooms.map(r=>`<div><strong>${h(r.channel)}</strong><span>${h(r.worker)} · ${h(r.status)}</span><p>${h(r.track)} · ${h(r.queued)} queued</p></div>`).join('')}</div>${data.roomCount>data.rooms.length?`<p class="ops-muted">Showing ${data.rooms.length} of ${data.roomCount} rooms.</p>`:''}`:'<p class="ops-empty">No active audio rooms in this server.</p>');}
