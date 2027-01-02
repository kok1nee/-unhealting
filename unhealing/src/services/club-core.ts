// Pure validation and state transitions; no Discord or database dependencies.
export const clubSections = {
  entertainment: ['events','movie-night','tournaments','contests','music-votes','polls'],
  arcade: ['trivia','would-you-rather','truth-or-dare','counting'],
  'social club': ['fun','birthdays','command-guide'],
} as const;
export const logKinds = ['message','member','voice','moderation','role','channel','boost','invite','staff'] as const;
export type LogKind = typeof logKinds[number];
export const eventKinds = ['event','movie','tournament','contest','music','poll','trivia','wyr'] as const;
export type EventKind = typeof eventKinds[number];
export const eventChannels: Record<EventKind,string> = {event:'events',movie:'movie-night',tournament:'tournaments',contest:'contests',music:'music-votes',poll:'polls',trivia:'trivia',wyr:'would-you-rather'};
export const idPattern = /^\d{15,25}$/;
export const eventIdPattern = /^[0-9a-f]{16}$/;
export interface ClubEvent {kind:EventKind; title:string; description:string; owner:string; channel:string; message:string; options:string[]; votes:Record<string,number>; ends:number; closed:boolean; correct?:number; starts?:number; reminded?:boolean}
export interface ClubConfig {categories:Record<string,string>; channels:Record<string,string>}
export interface AuditConfig {category:string; channels:Partial<Record<LogKind,string>>; staff:string; disabled:LogKind[]; ignore:string[]; retention:number}
export const blankClub = ():ClubConfig => ({categories:{},channels:{}});
export const parseBirthday = (month:number,day:number):string|null => Number.isInteger(month)&&Number.isInteger(day)&&month>=1&&month<=12&&day>=1&&day<=new Date(Date.UTC(2000,month,0)).getUTCDate()?`${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`:null;
export function parseStart(value:string,now=Date.now()):number|null { if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:Z|[+-]\d\d:\d\d)$/.test(value))return null;const n=Date.parse(value);if(!Number.isFinite(n)||n<=now||n>now+90*86400000)return null;const [y,m,d]=value.slice(0,10).split('-').map(Number);return m>=1&&m<=12&&d>=1&&d<=new Date(Date.UTC(y,m,0)).getUTCDate()?n:null; }
export function choices(raw:string):string[]|null {const a=raw.split('|').map(s=>s.trim());return a.length>=2&&a.length<=5&&a.every(s=>s.length>0&&s.length<=60)&&new Set(a.map(s=>s.toLowerCase())).size===a.length?a:null;}
export function vote(e:ClubEvent,user:string,index:number,now=Date.now()):ClubEvent|null {if(e.closed||e.ends<=now||!idPattern.test(user)||!Number.isInteger(index)||index< -1||index>=e.options.length)return null;const votes={...e.votes};if(index===-1)delete votes[user];else {if(!(user in votes)&&Object.keys(votes).length>=1000)return null;votes[user]=index;}return {...e,votes};}
export const results = (e:ClubEvent) => e.options.map((label,i)=>({label,count:Object.values(e.votes).filter(v=>v===i).length}));
export function countNext(previous:{value:number;user:string},user:string,text:string){if(!idPattern.test(user)||!/^\d{1,9}$/.test(text)||Number(text)!==previous.value+1||previous.user===user)return null;return {value:Number(text),user};}
export function dailyAura(guild:string,user:string,date:string):number {let h=2166136261;for(const c of `${guild}:${user}:${date}`)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0)%10001-5000;}
export const trivia = [
 {q:'Which planet is known as the Red Planet?',a:['Mars','Venus','Jupiter','Neptune'],correct:0},
 {q:'How many sides does a hexagon have?',a:['Five','Six','Seven','Eight'],correct:1},
 {q:'What is the largest ocean?',a:['Atlantic','Indian','Pacific','Arctic'],correct:2},
 {q:'In Minecraft, what tool is normally used to mine stone?',a:['Shovel','Axe','Shears','Pickaxe'],correct:3},
 {q:'Which instrument has keys, pedals and strings?',a:['Flute','Piano','Drums','Trumpet'],correct:1},
 {q:'What does CPU stand for?',a:['Central Processing Unit','Computer Power Utility','Core Program User','Central Pixel Unit'],correct:0},
 {q:'How many minutes are in two hours?',a:['60','100','120','180'],correct:2},
 {q:'Which number is prime?',a:['9','15','21','17'],correct:3},
 {q:'Which game series includes the Nether?',a:['Minecraft','Portal','Rocket League','Tetris'],correct:0},
 {q:'Which color is made by mixing blue and yellow paint?',a:['Purple','Green','Orange','Pink'],correct:1},
 {q:'What is the capital of Japan?',a:['Osaka','Seoul','Tokyo','Kyoto'],correct:2},
 {q:'What is H2O?',a:['Oxygen','Helium','Salt','Water'],correct:3},
] as const;
export const wyr = [['Never need to sleep','Never need to wait in queues'],['Always have perfect ping','Always have unlimited storage'],['Create amazing music','Create amazing animation'],['Explore space','Explore the deep ocean'],['Be great at every game','Speak every language'],['Free concert tickets','Free movie tickets'],['A cozy rainy day','A sunny beach day'],['Teleport anywhere','Pause time for one minute']] as const;
export const truths = ['What game could you replay forever?','What is your favorite underrated song?','What is a skill you want to learn?','What is the funniest harmless thing that happened to you in a game?','What is your favorite childhood cartoon?','What is your dream vacation?'];
export const dares = ['Draw a cat in 30 seconds and share it if you want.','Describe your day using three emojis.','Make up a silly movie title.','Recommend a song in five words.','Write a tiny fictional story in one sentence.','Try a tongue twister.'];
