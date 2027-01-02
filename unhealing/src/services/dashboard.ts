import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { DashboardBrand, consoleAsset } from './dashboard-console.js';
import { verifiedScreen } from './dashboard-eye.js';
import type { Client, Guild } from 'discord.js';
import { PermissionFlagsBits as P } from 'discord.js';
import { prisma } from '../db.js';
import { getSettings, schemas, updateSection, type SectionName } from '../config/settings.js';
import { musicStatus, dashboardMusicRooms } from './music/player.js';
import { DashboardAuth, dashboardOrigin, escapeHtml as h, type DashboardIdentity } from './dashboard-auth.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { CSS, renderLogin, renderPanel, readView, viewUrl, liveView, parseFieldValue, type DashboardModel, type View } from './dashboard-ui.js';
import {CONTROL_CSS} from './control-dashboard.js';
import {safeMemberRole,requireSafeRole,replaceRewards} from './reward-roles.js';
const auth = new DashboardAuth();
// A one-time transition bound to a real server-side session, not a query parameter.
const verifiedTransitions = new WeakSet<object>();
const brand = new DashboardBrand();
const COOKIE='__Host-unhealing';
const sections:SectionName[]=(Object.keys(schemas) as SectionName[]).filter(s=>s!=='casino'&&s!=='economy');
const securityFields=['enabled','nukeChannelDeletes','channelDeleteWindowSec','nukeRoleDeletes','nukeBans','nukeWebhooks','nukeWindowSec','punishNukers','autoLockdown','lockdownMinutes','alertOwner','blockUnauthorizedBots','raidJoinCount','raidJoinWindowSec','spamCount','spamWindowSec','repeatCount','blockLinks','linkDenylist'] as const;
export function issueDashboardCode(guild:Guild, userId:string){
  if(userId!==guild.ownerId)throw new UserError('Only the server owner can access the web dashboard.');
  const origin=dashboardOrigin(process.env);if(!origin)throw new UserError('Web dashboard is disabled. Generate an HTTPS Railway domain and set DASHBOARD_URL to its origin.');
  return {url:`${origin}/dashboard?brand=${encodeURIComponent(brand.issue(guild.id))}`,code:auth.issue({guildId:guild.id,ownerId:userId})};
}
function headers(res:ServerResponse){res.setHeader('Cache-Control','no-store');res.setHeader('Content-Security-Policy',"default-src 'none'; img-src 'self'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');res.setHeader('Strict-Transport-Security','max-age=31536000');}
function html(res:ServerResponse,status:number,title:string,content:string,refresh=false,verified=false){headers(res);res.writeHead(status,{'Content-Type':'text/html; charset=utf-8'});res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${verified?'<meta http-equiv="refresh" content="4;url=/dashboard">':refresh?'<meta http-equiv="refresh" content="30">':''}<script src="/dashboard/media/eye-motion.js" defer></script><title>${h(title)} · OVERHYPE</title><style>${CSS}${CONTROL_CSS}</style></head><body>${content}</body></html>`);}
function redirect(res:ServerResponse,location='/dashboard'){headers(res);res.writeHead(303,{Location:location});res.end();}
function cookie(res:ServerResponse,value:string,age:number){res.setHeader('Set-Cookie',`${COOKIE}=${value}; Max-Age=${age}; Path=/; HttpOnly; Secure; SameSite=Strict`);}
function readCookie(req:IncomingMessage){return (req.headers.cookie??'').split(';').map(x=>x.trim()).find(x=>x.startsWith(`${COOKIE}=`))?.slice(COOKIE.length+1)??'';}
async function form(req:IncomingMessage){if(!req.headers['content-type']?.startsWith('application/x-www-form-urlencoded'))throw new Error('Unsupported form');let size=0;const chunks:Buffer[]=[];req.setTimeout(5000,()=>req.destroy());for await(const chunk of req){const b=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=b.length;if(size>16_384){req.destroy();throw new Error('Request too large');}chunks.push(b);}return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));}
function ownerGuild(client:Client,s:DashboardIdentity){if(!client.isReady())return null;const g=client.guilds.cache.get(s.guildId);return g?.available&&g.ownerId===s.ownerId?g:null;}
function login(res:ServerResponse,error='',client?:Client,hint:string|null=null){
  const guildId=brand.read(hint);
  const guild=guildId?client?.guilds.cache.get(guildId):undefined;
  html(res,error?401:200,'Owner login',renderLogin(error,guild?.available?guild.name:'UNHEALING',guild?.available?hint??'':''));
}
async function panel(client:Client,guild:Guild,csrf:string,res:ServerResponse,view:View='overview',notice='',error=false,live=false){
  const [settings,incidents,backups,trust,openTickets,closedTickets]=await Promise.all([getSettings(guild.id),prisma.securityIncident.findMany({where:{guildId:guild.id},orderBy:{createdAt:'desc'},take:20}),prisma.guildBackup.findFirst({where:{guildId:guild.id,reason:{not:'lockdown-state'}},orderBy:{createdAt:'desc'},select:{createdAt:true,id:true}}),prisma.trustedUser.count({where:{guildId:guild.id}}),prisma.ticket.count({where:{guildId:guild.id,status:'OPEN'}}).catch(()=>null),prisma.ticket.count({where:{guildId:guild.id,status:'CLOSED'}}).catch(()=>null)]);
  const me=guild.members.me;
  const required=[['View audit log',P.ViewAuditLog],['Manage roles',P.ManageRoles],['Moderate members',P.ModerateMembers],['Manage channels',P.ManageChannels]] as const;
  const rewardRoles=guild.roles.cache.filter(r=>safeMemberRole(guild,r)).sort((a,b)=>a.name.localeCompare(b.name)).map(r=>({id:r.id,name:r.name}));
  const model:DashboardModel={rewardRoles,console:{channelCount:guild.channels.cache.size,roleCount:Math.max(0,guild.roles.cache.size-1),openTickets,closedTickets,...dashboardMusicRooms(guild.id)},guildName:guild.name,memberCount:guild.memberCount,csrf,view,notice,error,live:live&&liveView(view),refreshedAt:new Date().toISOString(),
    settings:{security:settings.security,moderation:settings.moderation,welcome:settings.welcome,economy:settings.economy,leveling:settings.leveling,tickets:settings.tickets},
    allowedSecurity:securityFields,permissions:required.map(([label,p])=>({label,ok:!!me?.permissions.has(p)})),
    backupAt:backups?.createdAt.toISOString()??null,trusted:trust,locked:!!settings.lockdownUntil&&settings.lockdownUntil.getTime()>Date.now(),music:musicStatus(client),
    incidents:incidents.map(i=>({at:i.createdAt.toISOString().replace('T',' ').slice(0,19),kind:i.kind,severity:i.severity,actor:i.actorId,attributed:i.attributed,response:i.response}))};
  html(res,200,'Dashboard',renderPanel(model),model.live);
}
export async function serveDashboard(client:Client,req:IncomingMessage,res:ServerResponse){
  const origin=dashboardOrigin(process.env);if(!origin){html(res,404,'Disabled','<p>Dashboard is not configured.</p>');return;}
  const url=new URL(req.url??'/dashboard',origin);const path=url.pathname;
  // Public, fixed decorative assets only. No user paths, no session data, no external requests.
  const asset=consoleAsset(path);
  if(asset&&(req.method==='GET'||req.method==='HEAD')){
    const bytes=await readFile(new URL('../../assets/dashboard/'+asset,import.meta.url)).catch(()=>null);
    headers(res);
    if(!bytes){res.writeHead(404).end();return;}
    res.setHeader('Cache-Control','public, max-age=3600');
    res.writeHead(200,{'Content-Type':asset.endsWith('.gif')?'image/gif':asset.endsWith('.js')?'text/javascript; charset=utf-8':asset.endsWith('.jpg')?'image/jpeg':'image/png','Content-Length':bytes.length});
    res.end(req.method==='HEAD'?undefined:bytes);return;
  }
  if(req.method==='GET'&&path==='/dashboard/'){redirect(res);return;}
  if(req.method==='POST'&&req.headers.origin!==origin){html(res,403,'Forbidden','<p>Invalid request origin.</p>');return;}
  const secret=readCookie(req);let session=auth.get(secret);
  if(session&&!ownerGuild(client,session)){auth.revoke(secret);session=null;cookie(res,'',0);}
  if(req.method==='POST'&&path==='/dashboard/login'){
    const f=await form(req), result=auth.redeem((f.get('code')??'').trim());
    if(!result||!ownerGuild(client,result.session)){if(result)auth.revoke(result.token);login(res,'Invalid or expired code. Run the Discord command again.',client,f.get('brand'));return;}
    if(session)auth.revoke(secret);verifiedTransitions.add(result.session);cookie(res,result.token,3600);redirect(res,'/dashboard/verified');return;
  }
  if(req.method==='GET'&&path==='/dashboard/verified'){
    const guild=session?ownerGuild(client,session):null;
    if(!session||!guild||!verifiedTransitions.has(session)){redirect(res);return;}
    verifiedTransitions.delete(session);
    html(res,200,'Verification successful',verifiedScreen(guild.name),false,true);return;
  }
  if(req.method==='GET'&&path==='/dashboard'){if(!session){login(res,'',client,url.searchParams.get('brand'));return;}await panel(client,ownerGuild(client,session)!,session.csrf,res,readView(url.searchParams.get('view')),'',false,url.searchParams.get('live')==='1');return;}
  if(!session){html(res,401,'Sign in','<p>Sign in at <a href="/dashboard">the dashboard</a>.</p>');return;}
  if(req.method==='POST'&&['/dashboard/logout','/dashboard/settings','/dashboard/rewards'].includes(path)){
    const f=await form(req);if(f.get('csrf')!==session.csrf){html(res,403,'Forbidden','<p>Invalid session token.</p>');return;}
    const guild=ownerGuild(client,session);if(!guild){auth.revoke(secret);cookie(res,'',0);login(res,'Access revoked.');return;}
    if(path==='/dashboard/logout'){auth.revoke(secret);cookie(res,'',0);redirect(res);return;}
    if(path==='/dashboard/rewards'){
      try{const level=Number(f.get('level')),action=f.get('action');if(!Number.isInteger(level)||level<1||level>1000||!['set','remove'].includes(action??''))throw new Error('Invalid milestone');if(action==='set'){const role=guild.roles.cache.get(f.get('role')??'');requireSafeRole(guild,role);await replaceRewards(guild,rows=>[...rows.filter(r=>r.level!==level),{level,roleId:role!.id}]);}else await replaceRewards(guild,rows=>rows.filter(r=>r.level!==level));}
      catch{await panel(client,guild,session.csrf,res,'leveling','Reward could not be saved. Check role permissions, hierarchy and milestone limits.',true);return;}
      redirect(res,viewUrl('leveling'));return;
    }
    const section=f.get('section') as SectionName,key=f.get('key')??'';
    if(!sections.includes(section)||(section==='leveling'&&key==='roleRewards')||!Object.hasOwn(schemas[section].shape,key)||(section==='security'&&!(securityFields as readonly string[]).includes(key))){await panel(client,guild,session.csrf,res,readView(section),'Invalid setting.',true);return;}
    try{const value=parseFieldValue(f.get('value')??'',f.get('format'));await updateSection(guild.id,section,{[key]:value});}
    catch{await panel(client,guild,session.csrf,res,readView(section),'Invalid value or save failed. No successful change was confirmed.',true);return;}
    log.info('dashboard setting saved',{guild:guild.id,owner:session.ownerId,section,key});redirect(res,viewUrl(readView(section)));return;
  }
  html(res,404,'Not found','<p>Page not found. <a href="/dashboard">Dashboard</a></p>');
}
