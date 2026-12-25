import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { AttachmentBuilder, EmbedBuilder, type User } from 'discord.js';
import { getImage } from './welcome-card.js';
import { isDiscordAvatar } from './welcome-core.js';

const script=fileURLToPath(new URL('../../assets/welcome/identity.py',import.meta.url));
let busy=false;
export type IdentityData={guild:string;level:string;rank:string;xp:string;balance?:string;current:string;target:string;progress:number};
/** Optional decoration; native fields always remain available, even on slow hosts. */
export async function identityCard(e:EmbedBuilder,u:User,stats:IdentityData,allowFiles:boolean){
 const basic={embeds:[e],allowedMentions:{parse:[] as never[]}};
 if(!allowFiles||busy||!existsSync(script))return basic;
 busy=true;
 try{
  const avatar=await getImage(u.displayAvatarURL({extension:'png',size:128,forceStatic:true}),256_000,isDiscordAvatar);
  const input=JSON.stringify({...stats,name:u.globalName||u.username,handle:u.username,avatar});
  const png=await new Promise<Buffer|undefined>(resolve=>{
   const child=execFile('python3',['-I',script],{encoding:'buffer',timeout:5000,maxBuffer:1_500_000,env:{PATH:process.env.PATH,LANG:'C.UTF-8'}},(err,stdout)=>{
    resolve(!err&&Buffer.isBuffer(stdout)&&stdout.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?stdout:undefined);
   });
   child.stdin?.on('error',()=>undefined);child.stdin?.end(input);
  });
  if(!png)return basic;
  const decorated=new EmbedBuilder(e.toJSON()).setImage('attachment://identity.png');
  return {...basic,embeds:[decorated],files:[new AttachmentBuilder(png,{name:'identity.png',description:'Member identity, level, rank and XP progress'})]};
 }catch{return basic;}finally{busy=false;}
}
