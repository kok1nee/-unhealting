import type { Prisma } from '@prisma/client';
import { prisma } from '../db.js';
import { UserError } from '../utils/errors.js';
const where=(guildId:string,kind:string,key:string)=>({guildId_kind_key:{guildId,kind,key}});
export async function getState<T>(guildId:string,kind:string,key:string):Promise<T|null>{const r=await prisma.ohState.findUnique({where:where(guildId,kind,key)});return r?r.data as unknown as T:null;}
export async function setState<T>(guildId:string,kind:string,key:string,data:T){const json=data as unknown as Prisma.InputJsonValue;await prisma.ohState.upsert({where:where(guildId,kind,key),create:{guildId,kind,key,data:json},update:{data:json,version:{increment:1}}});}
export async function changeState<T>(guildId:string,kind:string,key:string,initial:T,fn:(current:T)=>T|null):Promise<T|null>{
 for(let n=0;n<8;n++){
  const r=await prisma.ohState.findUnique({where:where(guildId,kind,key)});const next=fn(r?r.data as unknown as T:initial);if(next===null)return null;
  const data=next as unknown as Prisma.InputJsonValue;
  const changed=r?await prisma.ohState.updateMany({where:{guildId,kind,key,version:r.version},data:{data,version:{increment:1}}}):await prisma.ohState.createMany({data:[{guildId,kind,key,data}],skipDuplicates:true});
  if(changed.count===1)return next;
 }
 throw new UserError('Too many simultaneous updates. Try again.');
}
export async function removeState(guildId:string,kind:string,key:string){return prisma.ohState.deleteMany({where:{guildId,kind,key}});}
// Fail closed for setup locks; no reuse of the existing fail-open deduper.
export async function withSetupLock<T>(guildId:string,kind:string,fn:()=>Promise<T>):Promise<T>{
 const key=`ohclub:${kind}:${guildId}`;const r=await prisma.processedEvent.createMany({data:[{key}],skipDuplicates:true});if(!r.count)throw new UserError('Another setup is running (or its lock is stale). Try again later; do not run duplicate setups.');
 try{return await fn();}finally{await prisma.processedEvent.deleteMany({where:{key}}).catch(()=>undefined);}
}
