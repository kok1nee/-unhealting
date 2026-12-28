import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AttachmentBuilder, type GuildMember } from 'discord.js';
import type { WelcomeSettings } from '../config/settings.js';
import { sectionEmbed } from '../theme.js';
import { clipText, isDiscordAvatar, isWelcomeMedia, welcomeText } from './welcome-core.js';
import { log } from '../utils/logger.js';

const script=fileURLToPath(new URL('../../assets/welcome/render.py',import.meta.url));
const catScript=fileURLToPath(new URL('../../assets/welcome/render-cat.py',import.meta.url));
let catRenders=0;
const MAX_OUTPUT=6_000_000;
let rendering=false;

/** Byte-capped downloads from validated media URLs; do not follow redirects. */
export async function getImage(url:string,maxBytes:number,allowed:(s:string)=>boolean):Promise<string|undefined>{
  if(!allowed(url))return undefined;
  try{
    const r=await fetch(url,{signal:AbortSignal.timeout(3000),redirect:'error',headers:{Accept:'image/gif,image/png,image/jpeg,image/webp'}});
    if(!r.ok||!r.body||!/^image\/(gif|png|jpeg|webp)(?:;|$)/i.test(r.headers.get('content-type')??'')||Number(r.headers.get('content-length')??0)>maxBytes){await r.body?.cancel().catch(()=>undefined);return undefined;}
    const reader=r.body.getReader(),parts:Buffer[]=[];let size=0;
    try{
      for(;;){const item=await reader.read();if(item.done)break;size+=item.value.byteLength;if(size>maxBytes){await reader.cancel().catch(()=>undefined);return undefined;}parts.push(Buffer.from(item.value));}
      return size>0?Buffer.concat(parts,size).toString('base64'):undefined;
    }finally{reader.releaseLock();}
  }catch{return undefined;}
}
function render(data:Record<string,unknown>,cat=false):Promise<Buffer|undefined>{
  return new Promise(resolve=>{
    const child=spawn('python3',['-I',cat?catScript:script],{stdio:['pipe','pipe','ignore'],env:{PATH:process.env.PATH,LANG:'C.UTF-8'}});
    let settled=false,size=0;const chunks:Buffer[]=[];
    const finish=(value?:Buffer)=>{if(settled)return;settled=true;clearTimeout(timer);resolve(value);};
    const stop=()=>{child.kill('SIGKILL');finish();};
    const timer=setTimeout(stop,10_000);timer.unref();
    child.on('error',()=>finish());child.stdin.on('error',stop);child.stdout.on('error',stop);
    child.stdout.on('data',(b:Buffer)=>{if(settled)return;size+=b.length;if(size>MAX_OUTPUT){stop();return;}chunks.push(b);});
    child.on('close',code=>{if(settled)return;const out=Buffer.concat(chunks,size);const valid=cat?out.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):out.subarray(0,3).toString()==='GIF';finish(code===0&&valid?out:undefined);});
    child.stdin.end(JSON.stringify(data));
  });
}
export function classicWelcome(member:GuildMember,s:WelcomeSettings){
  const vars={user:`${member}`,username:member.user.username,server:member.guild.name,count:member.guild.memberCount};
  const e=sectionEmbed('Welcome / Community',clipText(welcomeText(s.title,{...vars,user:member.displayName}),256)||'Welcome',clipText(welcomeText(s.message,vars),4096)).setThumbnail(member.displayAvatarURL({size:256})).addFields({name:'Member count',value:String(vars.count),inline:true}).setFooter({text:'UNHEALING • Community gateway'});
  if(s.mediaUrl&&isWelcomeMedia(s.mediaUrl))e.setImage(s.mediaUrl);
  return {embeds:[e],allowedMentions:{parse:[] as never[],users:[member.id]}};
}
/** Static cat cards are rendered independently of the animated renderer, with a bounded concurrency limit. */
async function catWelcomePayload(member:GuildMember,s:WelcomeSettings,allowFiles:boolean,preview:boolean){
  const fallback=(why:string)=>{
    log.warn('cat welcome unavailable; using classic welcome',{reason:why,guildId:member.guild.id});
    const payload=classicWelcome(member,s);
    return preview?{...payload,content:'Cat welcome fallback: '+why}:payload;
  };
  if(!allowFiles)return fallback('Attach Files permission is required.');
  if(catRenders>=6)return fallback('The renderer is busy; try the preview again.');
  catRenders++;
  try{
    const avatarUrl=member.displayAvatarURL({extension:'png',size:128,forceStatic:true});
    let avatar=await getImage(avatarUrl,256_000,isDiscordAvatar);
    if(!avatar){const other=member.user.displayAvatarURL({extension:'png',size:128,forceStatic:true});if(other!==avatarUrl)avatar=await getImage(other,256_000,isDiscordAvatar);}
    const image=await render({displayName:member.displayName,avatar},true);
    if(!image)return fallback('The PNG renderer could not complete. Check Python, Pillow and the packaged cat image.');
    const description=clipText(member.displayName+' — Follow the Discord ToS rules',500);
    return {content:preview?'Cat welcome preview.':`Welcome <@${member.id}>!`,files:[new AttachmentBuilder(image,{name:'welcome-cat.png',description})],allowedMentions:{parse:[] as never[],users:preview?[]:[member.id]}};
  }catch{return fallback('The cat welcome renderer failed.');}
  finally{catRenders--;}
}
/** One render at a time to protect the same Railway process from join bursts. */
export async function welcomePayload(member:GuildMember,s:WelcomeSettings,allowFiles=true,preview=false){
  if(s.cardStyle==='cat-meme')return catWelcomePayload(member,s,allowFiles,preview);
  const fallback=()=>classicWelcome(member,s);
  if(s.cardStyle==='classic'||!allowFiles||rendering)return fallback();
  rendering=true;
  try{
    const avatarUrl=member.displayAvatarURL({extension:'png',size:128,forceStatic:true});
    const [avatar,background]=await Promise.all([
      getImage(avatarUrl,256_000,isDiscordAvatar),
      s.mediaUrl?getImage(s.mediaUrl,3_000_000,isWelcomeMedia):Promise.resolve(undefined)
    ]);
    const vars={user:member.displayName,username:member.user.username,server:member.guild.name,count:member.guild.memberCount};
    const image=await render({displayName:member.displayName,username:vars.username,server:vars.server,count:vars.count,title:clipText(welcomeText(s.title,vars),500),message:clipText(welcomeText(s.message,vars),1800),avatar,background});
    if(!image){log.warn('welcome animation unavailable; using classic welcome');return fallback();}
    const textVars={...vars,user:`${member}`};
    // Preserve full configurable message as accessible plain Discord text; never allow mass mentions.
    const notice=preview&&s.mediaUrl&&!background?'\n-# Custom media could not be loaded; showing the built-in animation.':'';
    const text=clipText(welcomeText(s.message,textVars),1850)+notice;
    return {content:text||'Welcome!',files:[new AttachmentBuilder(image,{name:'welcome.gif',description:clipText(welcomeText(s.title,vars)+' — '+member.displayName+' — '+vars.count+' members',500)})],allowedMentions:{parse:[] as never[],users:preview?[]:[member.id]}};
  }catch{log.warn('welcome card failed; using classic welcome');return fallback();}
  finally{rendering=false;}
}
