/** Allocation keys are scoped to a Discord guild. A worker may serve many guilds, but only one VC per guild. */
export interface RoomIdentity { guildId: string; voiceId: string; workerId: string }
const key = (a: string, b: string) => `${a}:${b}`;
export class RoomDirectory<T extends RoomIdentity> {
  private readonly byVoice = new Map<string,T>();
  private readonly byWorker = new Map<string,T>();
  get(guildId:string, voiceId:string): T | undefined { return this.byVoice.get(key(guildId,voiceId)); }
  worker(guildId:string, workerId:string): T | undefined { return this.byWorker.get(key(guildId,workerId)); }
  add(room:T):void {
    if(this.get(room.guildId,room.voiceId) || this.worker(room.guildId,room.workerId)) throw new Error('Music room or worker already reserved');
    this.byVoice.set(key(room.guildId,room.voiceId),room);
    this.byWorker.set(key(room.guildId,room.workerId),room);
  }
  /** Identity check makes late destroy/disconnect callbacks unable to release a replacement. */
  remove(room:T):boolean {
    if(this.get(room.guildId,room.voiceId)!==room || this.worker(room.guildId,room.workerId)!==room)return false;
    this.byVoice.delete(key(room.guildId,room.voiceId));
    this.byWorker.delete(key(room.guildId,room.workerId));
    return true;
  }
  all():T[] { return [...this.byVoice.values()]; }
  guild(guildId:string):T[] { return this.all().filter(room=>room.guildId===guildId); }
}
export interface WorkerAvailability { id:string; ready:boolean; joined:boolean; canJoin:boolean; busy:boolean; cooling:boolean; occupied:boolean }
/** Deterministic primary-first selection; never preempt a worker or steal a voice connection. */
export function chooseWorker<T extends WorkerAvailability>(workers:readonly T[]): T | undefined {
  return workers.find(w=>w.ready&&w.joined&&w.canJoin&&!w.busy&&!w.cooling&&!w.occupied);
}
export const MAX_COMPANIONS = 3;
/** Optional numbered slots, never output their secrets. Reject duplicates including the primary token. */
export function companionTokenSlots(env:Record<string,string|undefined>):{slot:number;token:string}[] {
  const seen=new Set<string>();
  if(env.DISCORD_TOKEN?.trim())seen.add(env.DISCORD_TOKEN.trim());
  const out:{slot:number;token:string}[]=[];
  for(let slot=1;slot<=MAX_COMPANIONS;slot++){
    const token=env[`MUSIC_BOT_TOKEN_${slot}`]?.trim();
    if(!token||token.length<20||seen.has(token))continue;
    seen.add(token);out.push({slot,token});
  }
  return out;
}
