import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Client, Events, GatewayDispatchEvents, GatewayIntentBits, ActivityType, PermissionFlagsBits as P, type GuildMember, type Guild, type User, type Message, type ButtonInteraction } from 'discord.js';
import { embed, sectionEmbed } from '../../theme.js';
import { displayText, progressBar, progressPercent, httpsArtwork, podium } from '../visual-core.js';
import { UserError } from '../../utils/errors.js';
import { log } from '../../utils/logger.js';
import { configuredNodes, duration, normalizeQuery, queueRoom, type MusicNode } from './options.js';
import { cleanNodeName, musicErrorReason } from '../guardian-core.js';
import type { Ctx } from '../../commands/util.js';
import { RoomDirectory, chooseWorker, companionTokenSlots, type RoomIdentity } from './multi-core.js';

// Riffy 1.0.12 is the same backend used by the previous bot. Keep its boundary isolated.
const require = createRequire(import.meta.url);
type Loop = 'none'|'track'|'queue';
type Track = { info: { title?: string; author?: string; length?: number; isStream?: boolean; isSeekable?: boolean; artworkUrl?: string; thumbnail?: string; uri?: string; requester?: User } };
interface Queue extends Array<Track> { add(t: Track): unknown; clear(): unknown; shuffle(): unknown; remove(index: number): unknown }
interface Player { guildId: string; voiceChannel: string; textChannel: string; current?: Track | null; queue: Queue; connected: boolean; playing: boolean; paused: boolean; position?: number; loop: Loop; connection: {resolve(): unknown}; play(): unknown; stop(): unknown; destroy(): unknown; pause(value:boolean): unknown; setVolume(value:number): unknown; setLoop(value:Loop): unknown; seek(ms:number): unknown; autoplay(p:Player): unknown }
interface Engine { players: Map<string,Player>; nodeMap: Map<string,{connected:boolean;sessionId?:string|null}>; init(id:string): unknown; on(event:string,handler:(...args:any[])=>void): unknown; updateVoiceState(packet:unknown): unknown; createConnection(o:{guildId:string;voiceChannel:string;textChannel:string;deaf:boolean}): Player; resolve(o:{query:string;requester:User}): Promise<{loadType:string;tracks?:Track[];playlistInfo?:{name?:string}}> }
interface Session extends RoomIdentity { id:string; player:Player; worker:Client; guild:Guild; textId:string; volume:number; loop:Loop; stay:boolean; autoplay:boolean; autoPaused:boolean; idle?:ReturnType<typeof setTimeout>; emptyIdle?:ReturnType<typeof setTimeout>; panel?:Message; update?:ReturnType<typeof setInterval>; closing:boolean }
const engines = new WeakMap<Client,Engine>();
export function musicStatus(client:Client){const e=engines.get(client);return {total:e?.nodeMap.size??0,connected:e?[...e.nodeMap.values()].filter(n=>n.connected).length:0};}
/** Owner web view: strictly scoped to the authenticated guild; no playback mutations. */
export function dashboardMusicRooms(guildId:string){
 const activeRooms=rooms.guild(guildId).filter(s=>!s.closing);
 return {roomCount:activeRooms.length,rooms:activeRooms.slice(0,20).map(s=>({
  channel:s.guild.channels.cache.get(s.voiceId)?.name??'Voice channel',worker:s.worker.user?.username??'Audio worker',
  track:String(s.player.current?.info.title??'Nothing playing').slice(0,180),
  status:s.player.paused?'Paused':s.player.playing?'Playing':'Idle',queued:s.player.queue.length
 }))};
}
async function probeNode(n:MusicNode){
  try {
    const response=await fetch((n.secure?'https://':'http://')+n.host+':'+n.port+'/v4/info',{headers:{Authorization:n.password},redirect:'error',signal:AbortSignal.timeout(8000)});
    log.info('music REST probe',{node:cleanNodeName(n),status:response.status,ok:response.ok});
    await response.body?.cancel().catch(()=>undefined);
  } catch(err){log.warn('music REST probe failed',{node:cleanNodeName(n),reason:musicErrorReason(err)});}
}
// Only the main client sends public panels and handles commands. Workers own voice and Lavalink only.
const rooms = new RoomDirectory<Session>();
const byPlayer = new WeakMap<Player,Session>();
const companions = new Set<Client>();
const releaseCooldown = new Map<string,number>();
let stopping = false;
let companionsStarted = false;
const releaseKey = (guildId:string,workerId:string)=>`${guildId}:${workerId}`;
function cooling(guildId:string,workerId:string){return (releaseCooldown.get(releaseKey(guildId,workerId))??0)>Date.now();}
function workerClients(primary:Client):Client[]{return [primary,...companions];}
function engineConnected(e:Engine|undefined){return !!e&&[...e.nodeMap.values()].some(n=>n.connected&&((process.env.LAVALINK_REST_VERSION||'v4')!=='v4'||!!n.sessionId));}
function workerName(worker:Client){return worker.user?.username??'Audio';}
function roomName(s:Session){return text(workerName(s.worker),60);}

const locks = new Map<string,Promise<unknown>>();
const delays = (ms:number) => new Promise<void>(r=>setTimeout(r,ms));
const safe = (label:string, task:()=>unknown) => { void Promise.resolve().then(task).catch(()=>log.warn(`music ${label} failed`)); };
async function serial<T>(guildId:string, work:()=>Promise<T>):Promise<T> {
  const previous = locks.get(guildId) ?? Promise.resolve();
  const next = previous.catch(()=>undefined).then(work);
  locks.set(guildId,next);
  try { return await next; } finally { if (locks.get(guildId)===next) locks.delete(guildId); }
}
function active(p:Player) { const s=byPlayer.get(p); return s&&!s.closing&&rooms.get(s.guildId,s.voiceId)===s?s:undefined; }
function clearIdle(s:Session) { if(s.idle) clearTimeout(s.idle); s.idle=undefined; }
function clearEmptyIdle(s:Session){if(s.emptyIdle)clearTimeout(s.emptyIdle);s.emptyIdle=undefined;}
function hasListeners(s:Session):boolean {
  const ch=s.guild.channels.cache.get(s.voiceId);
  // Count unknown voice members conservatively rather than disconnecting someone whose cache is incomplete.
  if(!s.guild.available||!ch||ch.type!==ChannelType.GuildVoice)return true;
  return s.guild.voiceStates.cache.some(v=>v.channelId===s.voiceId&&(v.member?.user??s.guild.client.users.cache.get(v.id))?.bot!==true&&v.id!==s.workerId);
}
function startEmptyIdle(s:Session){
  if(s.emptyIdle||s.stay||s.closing)return;
  s.emptyIdle=setTimeout(()=>safe('empty room cleanup',()=>serial(s.guildId,async()=>{
    s.emptyIdle=undefined;
    if(active(s.player)===s&&!s.stay&&!hasListeners(s))await close(s);
  })),120_000);s.emptyIdle.unref?.();
}
function startIdle(s:Session) {
  clearIdle(s); if(s.stay||s.closing) return;
  s.idle=setTimeout(()=>safe('idle cleanup',()=>serial(s.guild.id,async()=>{ if(active(s.player)===s&&!s.stay&&!s.player.playing&&!s.player.paused&&!s.player.queue.length) await close(s); })),30_000);
  s.idle.unref?.();
}
function clearUpdates(s:Session){if(s.update)clearInterval(s.update);s.update=undefined;}
function release(s:Session){
  if(!rooms.remove(s))return;
  byPlayer.delete(s.player);s.closing=true;clearIdle(s);clearEmptyIdle(s);clearUpdates(s);
  // Riffy's destroy sends a voice disconnect and Lavalink REST deletion. Avoid immediate reuse while those settle.
  releaseCooldown.set(releaseKey(s.guildId,s.workerId),Date.now()+2500);
}
async function close(s:Session) {
  if(s.closing)return;
  release(s);
  try {
    // Riffy may already have destroyed the player after a gateway disconnect. Never destroy its replacement.
    if(engines.get(s.worker)?.players.get(s.guildId)===s.player)await s.player.destroy();
  }finally{if(s.panel)await s.panel.edit({components:[]}).catch(()=>undefined);}
}
function engine(client:Client) { const e=engines.get(client); if(!e) throw new UserError('Music is not configured. Ask the bot host to configure Lavalink.'); return e; }
function connected(e:Engine) { if(!engineConnected(e)) throw new UserError('Music server unavailable. Check the Lavalink node and try again.'); }
function text(s:unknown, max=120) { return displayText(s,max); }
function trackName(t?:Track|null) { return `${text(t?.info.title,90)} — ${text(t?.info.author,60)}`; }
function controls(s:Session) {
  const p=s.player;
  const b=(id:string,label:string,emoji:string,style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(`music:${s.id}:${id}`).setLabel(label).setEmoji(emoji).setStyle(style);
  return [new ActionRowBuilder<ButtonBuilder>().addComponents(b(p.paused?'resume':'pause',p.paused?'Resume':'Pause',p.paused?'▶️':'⏸️',ButtonStyle.Primary),b('skip','Skip','⏭️'),b('stop','Stop','⏹️',ButtonStyle.Danger),b('queue','Queue','📋'),b('shuffle','Shuffle','🔀')),
    new ActionRowBuilder<ButtonBuilder>().addComponents(b('loop','Loop','🔁'),b('down','Vol −','🔉'),b('up','Vol +','🔊'),b('leave','Leave','🚪'))];
}
function nowPlaying(s:Session) {
  const p=s.player,t=p.current; if(!t) return {embeds:[sectionEmbed('Audio','Nothing playing','Use /unhealing music play to start.')],components:[]};
  const length=t.info.length??0, pos=p.position??0;
  const position=Number.isFinite(pos)?Math.max(0,pos):0, total=Number.isFinite(length)?Math.max(0,length):0;
  const e=sectionEmbed('Audio / AFTERHOURS FM',text(t.info.title,120),'**'+text(t.info.author,100)+'**\n\n'+(p.paused?'⏸  **PAUSED**':'▶  **NOW PLAYING**')+'  ·  <#'+s.voiceId+'>',p.paused?'warn':'base').addFields(
    {name:'PLAYBACK / TIMELINE',value:t.info.isStream?'🔴 Live stream':`**${duration(position)}** / ${duration(total)}  ·  ${progressPercent(position,total)}%\n\`${progressBar(position,total,22)}\``} ,
    {name:'Volume',value:`${s.volume}%`,inline:true},{name:'Loop',value:s.loop==='none'?'Off':s.loop==='track'?'Track':'Queue',inline:true},{name:'Up next',value:`${p.queue.length} track(s)`,inline:true},
    {name:'Assigned player',value:roomName(s),inline:true},{name:'Mode',value:`Autoplay ${s.autoplay?'on':'off'} · 24/7 ${s.stay?'on':'off'}`});
  const requester=t.info.requester?.id;if(requester&&/^\d{15,25}$/.test(requester))e.addFields({name:'Requested by',value:'<@'+requester+'>',inline:true});
  const cover=httpsArtwork(t.info.artworkUrl),thumb=httpsArtwork(t.info.thumbnail);if(cover||thumb){try{if(cover)e.setImage(cover);else if(thumb)e.setThumbnail(thumb);}catch{/* ignore invalid artwork */}}
  e.setFooter({text:'AFTERHOURS FM  /  YOUR ROOM • YOUR QUEUE'});
  return {embeds:[e],components:controls(s)};
}
function queueView(s:Session,page=1) {
  const p=s.player,pages=Math.max(1,Math.ceil(p.queue.length/10));
  if(page<1||page>pages) throw new UserError(`Choose a page from 1 to ${pages}.`);
  const lines=p.queue.slice((page-1)*10,page*10).map((t,i)=>`\`${podium((page-1)*10+i)}\`  ${trackName(t)}`);
  return sectionEmbed('Audio / Queue','Queue / Up next',`<#${s.voiceId}> · ${roomName(s)}\n\n**Now playing**\n${p.current?trackName(p.current):'Nothing'}\n\n${lines.join('\n')||'Queue is empty.'}`).setFooter({text:`UNHEALING AUDIO • Page ${page}/${pages} • ${p.queue.length} queued`});
}
async function refresh(s:Session, create=false) {
  if(active(s.player)!==s||!s.player.current) return;
  const payload=nowPlaying(s);
  if(s.panel) { try{await s.panel.edit(payload);return;}catch{s.panel=undefined;} }
  if(!create) return;
  const ch=s.guild.channels.cache.get(s.textId);
  if(ch?.isTextBased()&&'send' in ch) s.panel=await ch.send(payload);
}
function registerPlayerEvents(client:Client,e:Engine,primary:boolean) {
  e.on('nodeConnect',(node)=>log.info('music node connected',{node:cleanNodeName(node)}));
  e.on('nodeError',(node,err)=>log.warn('music node error',{node:cleanNodeName(node),reason:musicErrorReason(err??node)}));
  e.on('nodeDisconnect',(node)=>log.warn('music node disconnected',{node:cleanNodeName(node)}));
  e.on('playerError',()=>log.warn('music player error'));
  e.on('error',()=>log.warn('music backend error'));
  e.on('trackError',()=>log.warn('music track failed'));
  e.on('trackStart',(p:Player)=>safe('track start',()=>serial(p.guildId,async()=>{const s=active(p);if(!s)return;clearIdle(s);clearUpdates(s);if(p.loop!==s.loop)await p.setLoop(s.loop);await refresh(s,true).catch(()=>undefined);s.update=setInterval(()=>safe('progress',()=>serial(p.guildId,async()=>{if(active(p)===s)await refresh(s);})),15_000);s.update.unref?.();})));
  e.on('queueEnd',(p:Player)=>safe('queue end',()=>serial(p.guildId,async()=>{const s=active(p);if(!s)return;clearUpdates(s);if(s.autoplay){try{await p.autoplay(p);if(p.playing||p.queue.length)return;}catch{log.warn('music autoplay failed');}}if(s.panel){await s.panel.edit({embeds:[embed('Music','Queue ended.')],components:[]}).catch(()=>undefined);s.panel=undefined;}startIdle(s);} )));
  const disconnected=(p:Player)=>safe('disconnect',()=>serial(p.guildId,async()=>{
    const s=active(p);if(!s||s.worker!==client)return;release(s);
    if(s.panel)await s.panel.edit({components:[]}).catch(()=>undefined);
  }));
  e.on('playerDisconnect',disconnected);
  e.on('playerDestroy',disconnected);
  e.on('playerMove',(p:Player,_from:string,to:string)=>safe('worker moved',()=>serial(p.guildId,async()=>{
    const s=active(p);if(s&&s.worker===client&&to!==s.voiceId)await close(s);
  })));
  client.on(Events.GuildDelete,g=>safe('music guild removed',()=>serial(g.id,async()=>{
    const list=primary?rooms.guild(g.id):rooms.guild(g.id).filter(s=>s.worker===client);
    for(const s of list)await close(s).catch(()=>undefined);
  })));
}
function registerVoiceMonitor(primary:Client){
  primary.on(Events.VoiceStateUpdate,(oldState,newState)=>safe('voice state',()=>serial(newState.guild.id,async()=>{
    for(const s of rooms.guild(newState.guild.id)){
      if(s.closing)continue;
      if(newState.id===s.workerId&&oldState.channelId===s.voiceId&&newState.channelId!==s.voiceId){
        const actual=s.worker.guilds.cache.get(s.guildId)?.voiceStates.cache.get(s.workerId)?.channelId;
        if(actual!==s.voiceId){await close(s);continue;}
      }
      if(oldState.channelId!==s.voiceId&&newState.channelId!==s.voiceId)continue;
      if(!hasListeners(s)){
        startEmptyIdle(s);
        if(s.player.playing&&!s.player.paused){s.autoPaused=true;await s.player.pause(true);await refresh(s);}
      }else{
        clearEmptyIdle(s);
        if(s.autoPaused&&s.player.paused){s.autoPaused=false;await s.player.pause(false);await refresh(s);}
      }
    }
  })));
}
export function initMusic(client:Client, primary=true):boolean {
  try {
    let fallback:unknown=[];
    if(!process.env.LAVALINK_NODES&&!process.env.LAVALINK_HOST&&process.env.LAVALINK_USE_LEGACY_NODES!=='false') {try{fallback=JSON.parse(readFileSync(process.env.LAVALINK_NODES_FILE||'lavalink/nodes.json','utf8'));}catch{/* optional */}}
    const nodes=configuredNodes(process.env,fallback);
    if(!nodes.length){log.warn('music disabled: no valid Lavalink nodes');return false;}
    const {Riffy}=require('riffy');
    const e:Engine=new Riffy(client,nodes,{send:(packet:any)=>{const guild=client.guilds.cache.get(packet.d?.guild_id);guild?.shard.send(packet);},defaultSearchPlatform:process.env.LAVALINK_SEARCH_PLATFORM||'ytmsearch',restVersion:process.env.LAVALINK_REST_VERSION||'v4',bypassChecks:{nodeFetchInfo:true}});
    engines.set(client,e); registerPlayerEvents(client,e,primary);if(primary)registerVoiceMonitor(client);
    client.on('raw',packet=>{if(packet.t===GatewayDispatchEvents.VoiceStateUpdate||packet.t===GatewayDispatchEvents.VoiceServerUpdate)safe('gateway',()=>e.updateVoiceState(packet));});
    log.info('music configured',{nodes:nodes.length,role:primary?'main':'companion'});
    if(primary)for(const node of nodes) void probeNode(node);
    return true;
  }catch{log.warn('music initialization failed; other systems remain available');return false;}
}
export function musicReady(client:Client) {const e=engines.get(client);if(e&&client.user)safe('ready',()=>e.init(client.user!.id));}
/** Optional worker accounts use separate gateway and Riffy instances, not separate Railway services. */
export async function startMusicCompanions(primary:Client, env:Record<string,string|undefined>=process.env){
  if(companionsStarted||stopping||!engines.has(primary))return;
  companionsStarted=true;
  const slots=companionTokenSlots(env);
  for(const {slot,token} of slots){
    if(stopping)break;
    const worker=new Client({intents:[GatewayIntentBits.Guilds,GatewayIntentBits.GuildVoiceStates],allowedMentions:{parse:[]}});
    companions.add(worker);
    worker.on(Events.Error,()=>log.warn('audio companion gateway error',{slot}));
    if(!initMusic(worker,false)){companions.delete(worker);await worker.destroy().catch(()=>undefined);continue;}
    worker.once(Events.ClientReady,c=>{
      if(stopping)return;
      // A second token for an already connected identity would steal its voice session. Do not initialize it.
      if(c.user.id===primary.user?.id||[...companions].some(w=>w!==worker&&w.user?.id===c.user.id)){
        companions.delete(worker);void worker.destroy().catch(()=>undefined);log.warn('duplicate audio bot identity',{slot});return;
      }
      musicReady(c);
      c.user.setPresence({activities:[{name:'UNHEALING AUDIO',type:ActivityType.Listening}]});
      log.info('audio companion ready',{slot,guilds:c.guilds.cache.size});
    });
    // Never expose the token or raw authentication errors in logs.
    try{await worker.login(token);}catch{companions.delete(worker);await worker.destroy().catch(()=>undefined);log.warn('audio companion login failed',{slot});}
  }
}
export async function stopMusic(client:Client){
  stopping=true;
  await Promise.allSettled(rooms.all().filter(s=>s.guild.client===client).map(s=>serial(s.guildId,()=>close(s))));
  await Promise.allSettled([...companions].map(w=>w.destroy()));companions.clear();
}
function voice(member:GuildMember) {
  const ch=member.voice.channel;
  if(!ch||ch.type!==ChannelType.GuildVoice)throw new UserError('Join a regular voice channel first.');
  return ch;
}
function sameVoice(member:GuildMember,s:Session){if(member.voice.channelId!==s.voiceId)throw new UserError('Join the same voice channel as the player to control music.');}
function currentSession(member:GuildMember){
  const ch=voice(member),s=rooms.get(member.guild.id,ch.id);
  if(!s||s.closing||!s.worker.isReady()||s.player.voiceChannel!==s.voiceId||engines.get(s.worker)?.players.get(s.guildId)!==s.player)throw new UserError('No active music session in your voice channel. Use /unhealing music play.');
  sameVoice(member,s);return s;
}
interface WorkerChoice{worker:Client;engine:Engine;voiceId:string;workerId:string}
function selectWorker(i:Ctx):WorkerChoice {
  if(stopping)throw new UserError('The music system is restarting. Try again shortly.');
  const ch=voice(i.member),existing=rooms.get(i.guildId,ch.id);
  if(existing){
    const e=engine(existing.worker);connected(e);
    if(existing.closing||!existing.worker.isReady()||existing.player.voiceChannel!==ch.id||e.players.get(i.guildId)!==existing.player)throw new UserError('This voice session is ending. Try again shortly.');
    return {worker:existing.worker,engine:e,voiceId:ch.id,workerId:existing.workerId};
  }
  for(const [k,until] of releaseCooldown)if(until<=Date.now())releaseCooldown.delete(k);
  const available=workerClients(i.client).map(worker=>{
    const id=worker.user?.id??'',g=worker.guilds.cache.get(i.guildId),target=g?.channels.cache.get(ch.id),e=engines.get(worker),me=g?.members.me;
    const joined=!!g?.available&&!!me;
    const canJoin=!!me&&target?.type===ChannelType.GuildVoice&&!!target.permissionsFor(me)?.has([P.ViewChannel,P.Connect,P.Speak])&&target.joinable;
    return {worker,e,id,ready:worker.isReady()&&engineConnected(e),joined,canJoin,busy:!!rooms.worker(i.guildId,id)||!!e?.players.has(i.guildId),cooling:cooling(i.guildId,id),occupied:!!g?.voiceStates.cache.get(id)?.channelId};
  });
  const chosen=chooseWorker(available);
  if(chosen?.e)return {worker:chosen.worker,engine:chosen.e,voiceId:ch.id,workerId:chosen.id};
  if(!available.some(w=>w.ready))throw new UserError('Music server unavailable. Check the Lavalink node and try again.');
  if(!available.some(w=>w.ready&&w.joined&&w.canJoin))throw new UserError('No ready audio bot can join this voice channel. Check View Channel, Connect, Speak and channel capacity.');
  throw new UserError('All available audio bots are busy or disconnecting. Try again shortly, or ask the owner to add another UNHEALING audio companion.');
}
function roomView(i:Ctx){
  const visible=rooms.guild(i.guildId).filter(s=>!s.closing&&i.guild.channels.cache.get(s.voiceId)?.permissionsFor(i.member)?.has(P.ViewChannel));
  const joined=workerClients(i.client).filter(w=>w.isReady()&&w.guilds.cache.get(i.guildId)?.available&&engineConnected(engines.get(w))).length;
  const e=sectionEmbed('Audio / Network','Voice rooms',`**${joined}** ready audio instance(s) in this server.\nEach voice channel has its own player and queue.`);
  if(!visible.length)e.addFields({name:'Your visible rooms',value:'No active music rooms.'});
  for(const s of visible)e.addFields({name:roomName(s),value:`<#${s.voiceId}> · ${s.player.paused?'Paused':s.player.playing?'Playing':'Idle'} · ${s.player.queue.length} queued`,inline:false});
  return e.setFooter({text:'UNHEALING AUDIO • Only channels you can view are listed'});
}
async function connection(p:Player) {
  if(p.connected)return;
  safe('voice resolve',()=>p.connection.resolve());
  for(let i=0;i<48&&!p.connected;i++) await delays(250);
  if(!p.connected)throw new UserError('Voice connection timed out. Check Lavalink and the bot’s Connect/Speak permissions.');
}
async function ensure(i:Ctx,choice=selectWorker(i)):Promise<Session> {
  if(stopping)throw new UserError('The music system is restarting. Try again shortly.');
  const {worker,engine:e,voiceId,workerId}=choice;
  if(voice(i.member).id!==voiceId)throw new UserError('You changed voice channels. Run the command again in your new room.');
  const old=rooms.get(i.guildId,voiceId);
  if(old){if(old.worker!==worker||old.closing||!worker.isReady()||old.player.voiceChannel!==voiceId||e.players.get(i.guildId)!==old.player)throw new UserError('The room changed. Try again.');sameVoice(i.member,old);clearIdle(old);clearEmptyIdle(old);return old;}
  connected(e);
  const wg=worker.guilds.cache.get(i.guildId),ch=wg?.channels.cache.get(voiceId),me=wg?.members.me;
  if(!worker.isReady()||!wg?.available||!me||ch?.type!==ChannelType.GuildVoice||!ch.permissionsFor(me)?.has([P.ViewChannel,P.Connect,P.Speak])||!ch.joinable)throw new UserError('The assigned audio bot cannot join your voice channel. Try again or check permissions.');
  if(rooms.worker(i.guildId,workerId)||e.players.has(i.guildId)||cooling(i.guildId,workerId)||wg.voiceStates.cache.get(workerId)?.channelId)throw new UserError('That audio bot is no longer available. Try again.');
  let player:Player;
  try{player=e.createConnection({guildId:i.guildId,voiceChannel:voiceId,textChannel:i.channelId,deaf:true});}
  catch(err){const orphan=e.players.get(i.guildId);if(orphan&&!rooms.worker(i.guildId,workerId)){try{await orphan.destroy();}catch{/* logged by backend */}}releaseCooldown.set(releaseKey(i.guildId,workerId),Date.now()+2500);throw err;}
  const s:Session={id:randomUUID(),player,worker,workerId,voiceId,guildId:i.guildId,guild:i.guild,textId:i.channelId,volume:75,loop:'none',stay:false,autoplay:false,autoPaused:false,closing:false};
  rooms.add(s);byPlayer.set(player,s);
  try{await connection(player);if(stopping||player.voiceChannel!==voiceId||voice(i.member).id!==voiceId)throw new UserError('Voice session changed. Run the command again.');await player.setVolume(s.volume);startIdle(s);return s;}catch(err){await close(s).catch(()=>undefined);throw err;}
}
async function play(i:Ctx,raw:string) {
  let query:string;try{query=normalizeQuery(raw);}catch(e){throw new UserError((e as Error).message);}
  const choice=selectWorker(i);
  const result=await choice.engine.resolve({query,requester:i.user});
  const type=String(result.loadType).toLowerCase(), candidates=Array.isArray(result.tracks)?result.tracks:[];
  if(!candidates.length||!['track','search','playlist','track_loaded','search_result','playlist_loaded'].includes(type))throw new UserError('No playable results found on the configured music server. Try another song name.');
  const s=await ensure(i,choice),p=s.player;
  const tracks=type.includes('playlist')?candidates:candidates.slice(0,1);
  const selected=tracks.slice(0,queueRoom(p.queue.length,tracks.length));
  if(!selected.length){startIdle(s);throw new UserError('Queue is full (100 tracks).');}
  for(const t of selected){t.info.requester=i.user;p.queue.add(t);}
  clearIdle(s);
  if(!p.playing&&!p.paused){try{await connection(p);await p.play();}catch(err){await close(s).catch(()=>undefined);throw err;}}
  return sectionEmbed('Audio / Queue','Added to your room',(selected.length===1?`**${trackName(selected[0])}**`:`${selected.length} track(s)${selected.length<tracks.length?' (queue limit reached)':''}`)+`\n\n<#${s.voiceId}> · ${roomName(s)}`);
}
async function act(s:Session,action:string,opts?:Ctx['options']) {
  const p=s.player;
  const needTrack=()=>{if(!p.current)throw new UserError('Nothing is playing.');};
  const pos=(n:number)=>{if(n<1||n>p.queue.length)throw new UserError('Invalid queue position.');return n-1;};
  let message='';
  switch(action){
    case 'pause':needTrack();s.autoPaused=false;await p.pause(true);message='Paused.';break;
    case 'resume':needTrack();s.autoPaused=false;await p.pause(false);message='Resumed.';break;
    case 'skip':needTrack();if(p.loop==='track')await p.setLoop('none');await p.stop();message='Skipped current track.';break;
    case 'stop':case 'leave':await close(s);return embed('Music',action==='stop'?'Playback stopped and queue cleared.':'Disconnected.');
    case 'shuffle':if(p.queue.length<2)throw new UserError('At least two queued tracks are needed.');await p.queue.shuffle();message='Queue shuffled.';break;
    case 'loop':{const mode=(opts?.getString('mode')??(s.loop==='none'?'track':s.loop==='track'?'queue':'none')) as Loop;if(!['none','track','queue'].includes(mode))throw new UserError('Choose none, track or queue.');s.loop=mode;await p.setLoop(mode);message=`Loop: ${mode}.`;break;}
    case 'volume':case 'up':case 'down':{const v=action==='volume'?opts!.getInteger('level',true):s.volume+(action==='up'?10:-10);s.volume=Math.max(0,Math.min(100,v));await p.setVolume(s.volume);message=`Volume ${s.volume}%.`;break;}
    case 'seek':{needTrack();const ms=opts!.getInteger('seconds',true)*1000;if(p.current!.info.isStream||p.current!.info.isSeekable===false||ms<0||ms>(p.current!.info.length??0))throw new UserError('This position is not seekable.');await p.seek(ms);message=`Seeked to ${duration(ms)}.`;break;}
    case 'remove':{const t=p.queue[pos(opts!.getInteger('position',true))];p.queue.remove(pos(opts!.getInteger('position',true)));message=`Removed ${trackName(t)}.`;break;}
    case 'move':{const from=pos(opts!.getInteger('from',true)),to=pos(opts!.getInteger('to',true)),t=p.queue[from];p.queue.remove(from);p.queue.splice(to,0,t);message=`Moved ${trackName(t)} to #${to+1}.`;break;}
    case 'clear':p.queue.clear();message='Queued tracks cleared.';break;
    case '247':s.stay=opts!.getBoolean('enabled',true);if(s.stay){clearIdle(s);clearEmptyIdle(s);}else{if(!p.playing&&!p.paused)startIdle(s);if(!hasListeners(s))startEmptyIdle(s);}message=`24/7 mode ${s.stay?'enabled':'disabled'}.`;break;
    case 'autoplay':s.autoplay=opts!.getBoolean('enabled',true);message=`Autoplay ${s.autoplay?'enabled':'disabled'}. Availability depends on the music node.`;break;
    case 'queue':return queueView(s,opts?.getInteger('page')??1);
    default:throw new UserError('Unknown music control.');
  }
  await refresh(s).catch(()=>undefined);return embed('Music',message);
}
export async function runMusic(i:Ctx,action:string) {
  const requestedVoice=action==='rooms'?null:voice(i.member).id;
  await i.deferReply(action==='rooms'?{flags:64}:{});
  const payload=await serial(i.guildId,async()=>{
    if(action==='rooms')return {embeds:[roomView(i)]};
    if(stopping)throw new UserError('The music system is restarting. Try again shortly.');
    if(voice(i.member).id!==requestedVoice)throw new UserError('You changed voice channels. Run the command again in your new room.');
    if(action==='play')return {embeds:[await play(i,i.options.getString('query',true))]};
    if(action==='join'){const s=await ensure(i);if(!s.player.playing&&!s.player.paused)startIdle(s);return {embeds:[sectionEmbed('Audio / Network','Connected',`<#${s.voiceId}> · ${roomName(s)}`)]};}
    const s=currentSession(i.member);
    if(action==='nowplaying')return nowPlaying(s);
    return {embeds:[await act(s,action,i.options)]};
  });
  await i.editReply(payload);
}
export async function musicButton(i:ButtonInteraction<'cached'>) {
  const [,id,action]=i.customId.split(':');
  // Only listeners in the current voice session may operate its controls.
  const s=currentSession(i.member);if(s.id!==id)throw new UserError('This player panel belongs to another or expired voice room.');
  await i.deferReply({flags:64});
  const result=await serial(i.guildId,async()=>{const current=currentSession(i.member);if(current!==s)throw new UserError('This player panel has expired.');return act(s,action);});
  await i.editReply({embeds:[result]});
}
