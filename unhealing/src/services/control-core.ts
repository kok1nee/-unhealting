/** Pure rules shared by the Discord and owner-web control surfaces. */
export const sections = {
  community: ['suggestions','starboard'],
  staff: ['staff-applications','moderation-appeals'],
  studio: ['scheduled-announcements'],
} as const;
export const safeRolePermissionNames = ['CreateInstantInvite','ViewChannel','SendMessages','SendTTSMessages','EmbedLinks','AttachFiles','ReadMessageHistory','UseExternalEmojis','UseExternalStickers','AddReactions','Connect','Speak','Stream','UseVAD','ChangeNickname','UseApplicationCommands','CreatePublicThreads','CreatePrivateThreads','SendMessagesInThreads','UseEmbeddedActivities','UseSoundboard','UseExternalSounds','SendVoiceMessages','SendPolls','UseExternalApps','UseActivities'] as const;
export type Reward = {level:number;roleId:string};
export function normalizeRewards(rows:readonly Reward[]):Reward[]{
  if(rows.length>25)throw new Error('Maximum 25 level milestones.');
  const levels=new Set<number>();
  for(const r of rows){if(!Number.isInteger(r.level)||r.level<1||r.level>1000||!/^\d{15,25}$/.test(r.roleId)||levels.has(r.level))throw new Error('Each reward must use a distinct level (1–1000) and a valid role ID.');levels.add(r.level);}
  return [...rows].sort((a,b)=>a.level-b.level);
}
export function rewardIds(rows:readonly Reward[],level:number):string[]{return [...new Set(rows.filter(r=>r.level<=level).map(r=>r.roleId))];}
export function parseFuture(raw:string,now=Date.now()):number|null{
  if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)$/.test(raw))return null;
  const n=Date.parse(raw);return Number.isFinite(n)&&n>now&&n<=now+90*86400000?n:null;
}
export function exactKeyword(raw:string){return raw.trim().replace(/\s+/g,' ').toLowerCase();}
export function privateText(raw:string,max=1000){return raw.trim().slice(0,max).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'');}
export function nextVote(votes:Record<string,number>,user:string,choice:number){const next={...votes};if(next[user]===choice)delete next[user];else next[user]=choice;return next;}
export function safeColor(input:string|null){return input&&/^#?[a-f0-9]{6}$/i.test(input)?Number.parseInt(input.replace('#',''),16):null;}
export const restrictedRoutes=['manage/say','studio/embed','studio/sticky','studio/autoresponder','workflow/schedule','communityplus/review','staffplus/note','staffplus/notes','staffplus/review','staffplus/stats','staffplus/jail','staffplus/unjail'] as const;
export const isRestrictedRoute=(x:string)=> (restrictedRoutes as readonly string[]).includes(x);
