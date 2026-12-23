import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Client, Guild } from 'discord.js';
import { PermissionFlagsBits as P } from 'discord.js';
import { prisma } from '../db.js';
import { getSettings, schemas, updateSection, type SectionName } from '../config/settings.js';
import { musicStatus } from './music/player.js';
import { DashboardAuth, dashboardOrigin, escapeHtml as h, type DashboardIdentity } from './dashboard-auth.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
const auth = new DashboardAuth();
const COOKIE='__Host-unhealing';
const sections=Object.keys(schemas) as SectionName[];
const securityFields=['enabled','nukeChannelDeletes','channelDeleteWindowSec','nukeRoleDeletes','nukeBans','nukeWebhooks','nukeWindowSec','punishNukers','autoLockdown','lockdownMinutes','alertOwner','blockUnauthorizedBots','raidJoinCount','raidJoinWindowSec','spamCount','spamWindowSec','repeatCount','blockLinks','linkDenylist'] as const;
const CSS=`:root{color-scheme:dark;font-family:system-ui,sans-serif;background:#0b0c0e;color:#f3f4f6}*{box-sizing:border-box}body{max-width:1120px;margin:auto;padding:28px 18px 48px}header{display:flex;justify-content:space-between;align-items:center;gap:14px;flex-wrap:wrap;border-bottom:1px solid #30333a;padding:0 0 18px}h1,h2,h3,p{margin:0 0 12px}h1{font-size:30px;letter-spacing:.09em}h2{font-size:20px}h3{font-size:15px}small,.muted{color:#a7abb5}section,article{border:1px solid #30333a;background:#111318;border-radius:12px;padding:18px;margin:16px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.grid article{margin:0}.stat{font-size:25px;font-weight:650;margin:6px 0;color:#fff}label{display:block;margin:14px 0 5px;color:#cbd0d9;font-size:13px}input,textarea,select,button{font:inherit;color:#f3f4f6;border:1px solid #424650;border-radius:7px;background:#0b0c0e;padding:10px;width:100%}textarea{min-height:100px}button{width:auto;background:#f4f4f5;color:#101114;font-weight:650;cursor:pointer;margin-top:12px}a{color:#e0e2e7}table{border-collapse:collapse;width:100%;font-size:13px}td,th{text-align:left;border-bottom:1px solid #30333a;padding:10px 7px;overflow-wrap:anywhere;vertical-align:top}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px;line-height:1.5}details{border-bottom:1px solid #30333a;padding:12px 0}summary{cursor:pointer}nav a{margin-right:12px}.scroll{overflow:auto}.notice{border-left:3px solid #c7cad2;padding-left:12px}.warn{color:#f4c97f}.login{max-width:440px;margin:12vh auto}.pill{border:1px solid #424650;padding:4px 8px;border-radius:5px;font-size:12px}`;
export function issueDashboardCode(guild:Guild, userId:string){
  if(userId!==guild.ownerId)throw new UserError('Only the server owner can access the web dashboard.');
  const origin=dashboardOrigin(process.env);if(!origin)throw new UserError('Web dashboard is disabled. Generate an HTTPS Railway domain and set DASHBOARD_URL to its origin.');
  return {url:`${origin}/dashboard`,code:auth.issue({guildId:guild.id,ownerId:userId})};
}
function headers(res:ServerResponse){res.setHeader('Cache-Control','no-store');res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Strict-Transport-Security','max-age=31536000');}
function html(res:ServerResponse,status:number,title:string,content:string){headers(res);res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${h(title)} · UNHEALING</title><style>${CSS}</style></head><body>${content}</body></html>`);}
function redirect(res:ServerResponse,location='/dashboard'){headers(res);res.writeHead(303,{Location:location});res.end();}
function cookie(res:ServerResponse,value:string,age:number){res.setHeader('Set-Cookie',`${COOKIE}=${value}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Strict`);}
function readCookie(req:IncomingMessage){return (req.headers.cookie??'').split(';').map(x=>x.trim()).find(x=>x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length+1)??'';}
async function form(req:IncomingMessage){if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))throw new Error('Unsupported form');let size=0;const chunks:Buffer[]=[];req.setTimeout(5000,()=>req.destroy());for await(const chunk of req){const b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=b.length;if(size>16_384){req.destroy();throw new Error('Request too large');}chunks.push(b);}return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));}
function ownerGuild(client:Client,s:DashboardIdentity){if(!client.isReady())return null;const g=client.guilds.cache.get(s.guildId);return g?.available&&g.ownerId===s.ownerId?g:null;}
function login(res:ServerResponse,error=''){html(res,error?401:200,'Owner login',`<main class="login"><h1>UNHEALING</h1><p class="muted">SERVER CONTROL · OWNER ACCESS</p><section><h2>Sign in with Discord</h2><p>Run <strong>/unhealing admin web</strong> in your server, then paste the private one-time code.</p>${error?`<p class="warn">${h(error)}</p>`:''}<form method="post" action="/dashboard/login"><label for="code">Access code</label><input id="code" name="code" type="password" autocomplete="off" maxlength="32" required><button>Open dashboard</button></form><small>Codes expire after 5 minutes. Never share them.</small></section></main>`);}
async function panel(client:Client,guild:Guild,csrf:string,res:ServerResponse,notice=''){
  const [settings,incidents,backups,trust]=await Promise.all([getSettings(guild.id),prisma.securityIncident.findMany({where:{guildId:guild.id},orderBy:{createdAt:'desc'},take:20}),prisma.guildBackup.findFirst({where:{guildId:guild.id,reason:{not:'lockdown-state'}},orderBy:{createdAt:'desc'},select:{createdAt:true,id:true}}),prisma.trustedUser.count({where:{guildId:guild.id}})]);
  const x=settings.security,m=musicStatus(client),me=guild.members.me;
  const missing=[['View audit log',P.ViewAuditLog],['Manage roles',P.ManageRoles],['Moderate members',P.ModerateMembers],['Manage channels',P.ManageChannels]] as const;
  const needed=missing.filter(([,p])=>!me?.permissions.has(p)).map(([label])=>label);
  const stat=(label:string,value:unknown,sub:string)=>`<article><small>${h(label)}</small><div class="stat">${h(value)}</div><small>${h(sub)}</small></article>`;
  const rows=incidents.map(i=>`<tr><td>${h(i.createdAt.toISOString().replace('T',' ').slice(0,19))}</td><td>${h(i.kind)}<br><small>${h(i.severity)}</small></td><td>${h(i.actorId??'Unknown')}${i.attributed?'':' (unverified)'}</td><td>${h(i.response)}</td></tr>`).join('');
  const csrfField=`<input type="hidden" name="csrf" value="${h(csrf)}">`;
  const sectionForms=sections.map(section=>{const value=settings[section] as Record<string,unknown>;return `<details ${section==='security'?'open':''}><summary>${h(section.toUpperCase())}</summary><form method="post" action="/dashboard/settings">${csrfField}<input type="hidden" name="section" value="${h(section)}"><label>Setting</label><select name="key">${Object.keys(value).filter(key=>section!=='security'||(securityFields as readonly string[]).includes(key)).map(key=>`<option value="${h(key)}">${h(key)}</option>`).join('')}</select><label>New value (JSON: number, boolean, quoted text, array or null)</label><textarea name="value" maxlength="5000" required placeholder="20"></textarea><button>Save validated setting</button></form><pre>${h(JSON.stringify(value,null,2))}</pre></details>`;}).join('');
  html(res,200,'Dashboard',`<header><div><h1>UNHEALING</h1><small>SECURITY CONTROL CENTER · ${h(guild.name)}</small></div><form method="post" action="/dashboard/logout">${csrfField}<button>Sign out</button></form></header><nav><a href="/dashboard">Overview</a><a href="#config">Configuration</a><a href="#incidents">Incidents</a><a href="/dashboard">Refresh</a></nav>${notice?`<p class="notice">${h(notice)}</p>`:''}<section><h2>Live overview</h2><div class="grid">${stat('Members',guild.memberCount,'Current server')}${stat('Protection',x.enabled?'Enabled':'Disabled',`${x.nukeChannelDeletes} channel deletes / ${x.channelDeleteWindowSec}s`)}${stat('Music nodes',`${m.connected}/${m.total}`,m.connected?'Connected':'Unavailable')}${stat('Lockdown',settings.lockdownUntil&&settings.lockdownUntil.getTime()>Date.now()?'Active':'Off','Current state')}${stat('Trusted users',trust,'Plus owner and bot')}${stat('Backup',backups?'Saved':'Missing',backups?.createdAt.toISOString()??'Run /unhealing security backup')}</div><p class="notice ${needed.length?'warn':''}">${needed.length?'Missing permissions: '+h(needed.join(', ')):'Required protection permissions detected.'} Role hierarchy still limits enforcement. Keep the bot above staff roles.</p></section><section id="config"><h2>Configuration</h2><p class="muted">Server-owner access only. Changes are validated and saved to the existing database.</p>${sectionForms}</section><section id="incidents"><h2>Recent security incidents</h2><div class="scroll"><table><thead><tr><th>UTC</th><th>Event</th><th>Actor</th><th>Response</th></tr></thead><tbody>${rows||'<tr><td colspan="4">No incidents recorded.</td></tr>'}</tbody></table></div></section><small>UNHEALING · YOUR SERVER. OUR PROTECTION. · Owner session expires after one hour.</small>`);
}
export async function serveDashboard(client:Client,req:IncomingMessage,res:ServerResponse){
  const origin=dashboardOrigin(process.env);if(!origin){html(res,404,'Disabled','<p>Dashboard is not configured.</p>');return;}
  const url=new URL(req.url??'/dashboard',origin);const path=url.pathname;
  if(req.method==='GET'&&path==='/dashboard/'){redirect(res);return;}
  if(req.method==='POST'&&req.headers.origin!==origin){html(res,403,'Forbidden','<p>Invalid request origin.</p>');return;}
  const secret=readCookie(req);let session=auth.get(secret);
  if(session&&!ownerGuild(client,session)){auth.revoke(secret);session=null;cookie(res,'',0);}
  if(req.method==='POST'&&path==='/dashboard/login'){
    const f=await form(req), result=auth.redeem((f.get('code')??'').trim());
    if(!result||!ownerGuild(client,result.session)){if(result)auth.revoke(result.token);login(res,'Invalid or expired code. Run the Discord command again.');return;}
    if(session)auth.revoke(secret);cookie(res,result.token,3600);redirect(res);return;
  }
  if(req.method==='GET'&&path==='/dashboard'){if(!session){login(res);return;}await panel(client,ownerGuild(client,session)!,session.csrf,res);return;}
  if(!session){html(res,401,'Sign in','<p>Sign in at <a href="/dashboard">the dashboard</a>.</p>');return;}
  if(req.method==='POST'&&['/dashboard/logout','/dashboard/settings'].includes(path)){
    const f=await form(req);if(f.get('csrf')!==session.csrf){html(res,403,'Forbidden','<p>Invalid session token.</p>');return;}
    const guild=ownerGuild(client,session);if(!guild){auth.revoke(secret);cookie(res,'',0);login(res,'Access revoked.');return;}
    if(path==='/dashboard/logout'){auth.revoke(secret);cookie(res,'',0);redirect(res);return;}
    const section=f.get('section') as SectionName,key=f.get('key')??'';
    if(!sections.includes(section)||!Object.hasOwn(schemas[section].shape,key)||(section==='security'&&!(securityFields as readonly string[]).includes(key))){await panel(client,guild,session.csrf,res,'Invalid setting.');return;}
    try{const value=JSON.parse(f.get('value')??'');await updateSection(guild.id,section,{[key]:value});}
    catch{await panel(client,guild,session.csrf,res,'Invalid value or save failed. No successful change was confirmed.');return;}
    log.info('dashboard setting saved',{guild:guild.id,owner:session.ownerId,section,key});redirect(res);return;
  }
  html(res,404,'Not found','<p>Page not found. <a href="/dashboard">Dashboard</a></p>');
}
