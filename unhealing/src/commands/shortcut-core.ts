/** Fixed routes. No user-controlled handler names are accepted. */
export const direct = {
  suggest:['communityplus','suggest'],starboard:['communityplus','starboard'],embed:['studio','embed'],sticky:['studio','sticky'],autoresponder:['studio','autoresponder'],staffstats:['staffplus','stats'],note:['staffplus','note'],staffapplication:['staffplus','apply'],appeal:['staffplus','appeal'],jail:['staffplus','jail'],unjail:['staffplus','unjail'],schedule:['workflow','schedule'],automation:['workflow','automation'],access:['control','access'],sentinel:['control','sentinel'],rollback:['control','rollback'],analytics:['control','analytics'],serverstats:['control','analytics'],
  afk:['member','afk'],back:['member','back'],aura:['member','aura'],say:['manage','say'],servercheck:['manage','servercheck'],permissions:['manage','permissions'],backup:['security','backup'],
  ban:['mod','ban'],unban:['mod','unban'],kick:['mod','kick'],timeout:['mod','timeout'],untimeout:['mod','untimeout'],warn:['mod','warn'],warnings:['mod','warnings'],clearwarnings:['mod','clearwarnings'],purge:['mod','purge'],slowmode:['mod','slowmode'],cases:['mod','cases'],
  claim:['ticket','claim'],release:['ticket','release'],close:['ticket','close'],tickets:['ticket','history'],transcript:['ticket','inspect'],
  play:['music','play'],skip:['music','skip'],pause:['music','pause'],resume:['music','resume'],stop:['music','stop'],queue:['music','queue'],volume:['music','volume'],rooms:['music','rooms'],leave:['music','leave'],join:['music','join'],nowplaying:['music','nowplaying'],loop:['music','loop'],shuffle:['music','shuffle'],seek:['music','seek'],remove:['music','remove'],move:['music','move'],clear:['music','clear'],autoplay:['music','autoplay'],stay:['music','247'],
  announce:['welcome','announce'],dashboard:['admin','dashboard'],web:['admin','web'],lockdown:['security','lockdown'],unlock:['security','unlock'],security:['security','status'],incidents:['security','incidents'],help:['help','menu'],
} as const;
export const grouped = {
  rewards:['set','remove','list','progress','sync','enable'],voicemaster:['setup','panel','rename','limit','lock','unlock','hide','show','invite','kick','transfer'],rolepanel:['setup','remove'],communityplus:['suggest','review','starboard','starboardoff'],studio:['embed','sticky','autoresponder','responses'],staffplus:['stats','note','notes','apply','appeal','status','review','jailsetup','jail','unjail'],workflow:['schedule','scheduled','cancel','automation','automations'],control:['setup','access','accesslist','sentinel','alerts','rollback','analytics'],
  club:['setup','status','guide'],events:['create','movienight','tournament','contest','musicvote','poll','list','results','close','bracket'],games:['trivia','wyr','truthordare','counting'],birthday:['set','remove','status'],logs:['setup','status','settings','health','test','enable','disable','ignore','retention','search','timeline','filter','export','member'],
  ticket:['panel','setup','design','history','inspect','close','claim','release','options'],
  welcome:['setup','design','preview','goodbye','disable','autorole','verification','announce'],
  giveaway:['create','end','reroll','cancel','list'],
} as const;
export function shortRoute(name:string,sub:string|null):{group:string;sub:string}|null{
  if(Object.hasOwn(direct,name)&&sub===null){const [group,action]=direct[name as keyof typeof direct];return {group,sub:action};}
  if(Object.hasOwn(grouped,name)&&sub&&(grouped[name as keyof typeof grouped] as readonly string[]).includes(sub))return {group:name,sub};
  return null;
}
export function timeoutMinutes(raw:string):number|null{
  const match=/^(\d{1,5})\s*([mhdw])?$/i.exec(raw.trim());
  if(!match)return null;
  const unit=(match[2]||'m').toLowerCase();
  const multiplier=unit==='w'?10080:unit==='d'?1440:unit==='h'?60:1;
  const n=Number(match[1])*multiplier;
  return Number.isSafeInteger(n)&&n>=1&&n<=40320?n:null;
}
export const staffPages=['home','moderation','tickets','security','cases','giveaways','settings'] as const;
export type StaffPage=typeof staffPages[number];
export const targetActions=['warn','timeout','kick','ban','untimeout','warnings','cases'] as const;
export type TargetAction=typeof targetActions[number];
export const quickActions=['claim','release','close','history','status','incidents','giveaways','dashboard','web','transcript','create','ticket-options'] as const;
export type QuickAction=typeof quickActions[number];
const snowflake=(s:string|undefined):s is string=>!!s&&/^\d{15,25}$/.test(s);
export function staffId(kind:string,key:string,actor:string,target?:string){return `staff:${kind}:${key}:${actor}${target?':'+target:''}`;}
export function parseStaffId(value:string,actorId:string){
  const [ns,kind,key,actor,target,extra]=value.split(':');
  if(ns!=='staff'||actor!==actorId||!snowflake(actor)||extra!==undefined)return null;
  if(kind==='nav'&&key==='modules'&&target===undefined)return {kind,key};
  if(kind==='pick'&&targetActions.includes(key as TargetAction)&&target===undefined)return {kind,key};
  if(kind==='target'&&targetActions.includes(key as TargetAction)&&target===undefined)return {kind,key};
  if(kind==='quick'&&quickActions.includes(key as QuickAction)&&target===undefined)return {kind,key};
  if(kind==='form'&&(['warn','timeout','kick','ban','untimeout'] as string[]).includes(key)&&snowflake(target))return {kind,key,target};
  if(kind==='form'&&['transcript','create'].includes(key)&&target===undefined)return {kind,key};
  return null;
}
