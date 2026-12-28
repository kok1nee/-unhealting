/** Welcome appearance helpers; deliberately independent of Discord and database. */
export const welcomeStyles = ['night-drive','classic','cat-meme'] as const;
export type WelcomeStyle = typeof welcomeStyles[number];
export type WelcomeVars = {user:string;username:string;server:string;count:number};
export function welcomeText(template:string,vars:WelcomeVars):string {
  return template.replace(/\{(user|username|server|count)\}/g,(_match,k:keyof WelcomeVars)=>String(vars[k]));
}
export function parseWelcomeMedia(raw:string):string|null {
  const value=raw.trim();
  if(/^(?:none|default|reset)$/i.test(value))return null;
  if(!isWelcomeMedia(value))throw new Error('Use a direct HTTPS image/GIF URL from Discord attachments, Tenor media or Giphy media, or type none to reset.');
  return value;
}
/** Restrict server-side downloads to known public media CDN paths. No arbitrary URLs or redirects. */
export function isWelcomeMedia(value:unknown):value is string {
  if(typeof value!=='string'||value.length>1500||/[\x00-\x20\x7f]/.test(value))return false;
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash)return false;
    const host=u.hostname.toLowerCase();
    if(host==='cdn.discordapp.com'||host==='media.discordapp.net')return /^\/attachments\/\d+\/\d+\/[^/]+$/i.test(u.pathname);
    if(host==='media.tenor.com')return /^\/[^/]+\/.+\.(?:gif|png|jpe?g|webp)$/i.test(u.pathname);
    if(/^media[0-4]?\.giphy\.com$/.test(host))return /^\/media\/.+\.(?:gif|png|jpe?g|webp)$/i.test(u.pathname);
    return false;
  }catch{return false;}
}
export function isDiscordAvatar(value:string):boolean {
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&['cdn.discordapp.com','media.discordapp.net'].includes(u.hostname)&&/^\/(?:avatars\/\d+\/[^/]+|guilds\/\d+\/users\/\d+\/avatars\/[^/]+|embed\/avatars\/\d+\.png)$/i.test(u.pathname);}catch{return false;}
}
export function clipText(value:string,max:number):string{
  if(value.length<=max)return value;
  let out=value.slice(0,max-1);if(/[\uD800-\uDBFF]$/.test(out))out=out.slice(0,-1);return out+'…';
}
