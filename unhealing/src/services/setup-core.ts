export const modules = {
 information:['rules','server-guide','announcements'],welcome:['welcome','introductions'],community:['chat','off-topic','suggestions','bot-commands'],media:['media','clips','art'],voice:['General','Hangout','Music','AFK'],events:['events','giveaways','Event Lounge'],roles:['roles'],tickets:['open-ticket','ticket-transcripts'],staff:['staff-chat','staff-announcements','Staff Room'],logs:['moderation-logs','security-logs','ticket-logs'],boosters:['booster-perks'],verification:['verify'],gaming:['gaming-chat','looking-for-group','game-clips','Squad 1','Squad 2'],competitive:['teams','scrims','tournaments','Team A','Team B'],creator:['showcase','collaborations','feedback'],
} as const;
export type ModuleId=keyof typeof modules;
export const moduleIds=Object.keys(modules) as ModuleId[];
export const templates={
 overhype:['information','welcome','community','media','voice','events','roles','tickets','staff','logs','boosters'],
 minimal:['information','welcome','community','voice'],gaming:['information','welcome','community','gaming','voice','events','tickets','staff','logs'],social:['information','welcome','community','media','voice','events','roles','tickets'],competitive:['information','community','gaming','competitive','voice','staff','logs'],creator:['information','welcome','community','media','creator','voice','roles','tickets'],custom:[],
} as const satisfies Record<string,readonly ModuleId[]>;
export type Template=keyof typeof templates;
export const templateIds=Object.keys(templates) as Template[];
export const isTemplate=(x:string):x is Template=>Object.hasOwn(templates,x);
export function selectModules(values:readonly string[]):ModuleId[]{if(values.some(v=>!Object.hasOwn(modules,v)))throw new Error('Unknown setup module');return moduleIds.filter(m=>values.includes(m));}
export function defaults(t:Template):ModuleId[]{return [...templates[t]];}
export interface ChannelSpec{name:string;voice:boolean;readOnly:boolean}
export interface CategorySpec{name:string;private:boolean;channels:ChannelSpec[]}
const readonlyNames=new Set(['rules','server-guide','announcements','welcome','roles','verify','open-ticket','booster-perks','staff-announcements']);
const category=(name:string,priv:boolean,channels:readonly string[]):CategorySpec=>({name:'OVERHYPE / '+name.toUpperCase(),private:priv,channels:channels.map(n=>({name:n,voice:/[A-Z]/.test(n),readOnly:readonlyNames.has(n)}))});
export function layout(values:readonly string[]):CategorySpec[]{return selectModules(values).flatMap(m=>m==='tickets'?[category('support',false,['open-ticket']),category('tickets',true,[]),category('ticket archive',true,['ticket-transcripts'])]:[category(m,m==='staff'||m==='logs',modules[m])]);}
export function newRoles(values:readonly string[],hasStaff:boolean,auto:boolean){const m=selectModules(values),r:string[]=[];if(!hasStaff&&m.some(x=>x==='staff'||x==='tickets'||x==='logs'))r.push('Overhype Staff');if(m.includes('roles')||m.includes('verification')||auto)r.push('Overhype Member');if(m.includes('roles'))r.push('Overhype Events','Overhype Gaming','Overhype Media');return r;}
