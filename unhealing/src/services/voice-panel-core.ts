/** Pure permission and input helpers; never edits guild roles. */
export type ConnectSetting = boolean | null;
export type Overwrite = {id:string;type:0|1;allow:bigint;deny:bigint};
export type ConnectSnapshot = {id:string;type:0|1;value:ConnectSetting}[];
export function parseVoiceLimit(value:string):number|null {
  const raw=value.trim();
  if(!/^(?:0|[1-9][0-9]?)$/.test(raw))return null;
  return Number(raw);
}
export function roomName(value:string):string|null {
  const name=value.trim();return name.length>=1&&name.length<=70&&!/[\x00-\x1f\x7f]/.test(name)?name:null;
}
export function setting(o:Overwrite,bit:bigint):ConnectSetting {
  return (o.deny&bit)!==0n?false:(o.allow&bit)!==0n?true:null;
}
export function withBit(o:Overwrite,bit:bigint,value:ConnectSetting):Overwrite {
  return {...o,allow:(o.allow&~bit)|(value===true?bit:0n),deny:(o.deny&~bit)|(value===false?bit:0n)};
}
/** Capture the initial Connect bit only, including absent @everyone overwrite. */
export function closePlan(input:Overwrite[],everyone:string,exceptions:readonly string[],bit:bigint,prior?:ConnectSnapshot){
  const safe=new Set(exceptions);const map=new Map(input.map(o=>[o.id,{...o}]));
  if(!map.has(everyone))map.set(everyone,{id:everyone,type:0,allow:0n,deny:0n});
  const snapshot=new Map((prior??[]).map(o=>[o.id,o]));
  for(const o of map.values()){
    if(safe.has(o.id))continue;
    if(o.id!==everyone&&setting(o,bit)!==true&&!snapshot.has(o.id))continue;
    if(!snapshot.has(o.id))snapshot.set(o.id,{id:o.id,type:o.type,value:setting(o,bit)});
    map.set(o.id,withBit(o,bit,false));
  }
  return {overwrites:[...map.values()],snapshot:[...snapshot.values()]};
}
/** Restore only Connect, never unrelated permissions or removed overwrites. */
export function openPlan(input:Overwrite[],snapshot:ConnectSnapshot,bit:bigint):Overwrite[]{
  const old=new Map(snapshot.map(o=>[o.id,o]));
  return input.map(o=>{const saved=old.get(o.id);return saved&&saved.type===o.type&&setting(o,bit)===false?withBit(o,bit,saved.value):o;}).filter(o=>o.allow!==0n||o.deny!==0n||!old.has(o.id));
}
export function isClosed(input:Overwrite[],everyone:string,exceptions:readonly string[],bit:bigint):boolean {
  const all=input.find(o=>o.id===everyone);
  return !!all&&setting(all,bit)===false&&input.every(o=>exceptions.includes(o.id)||setting(o,bit)!==true);
}
export function occupancy(count:number,limit:number){return `${count}/${limit===0?'Unlimited':limit}`;}
