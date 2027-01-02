import {randomBytes} from 'node:crypto';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,ChannelType,MessageFlags,PermissionFlagsBits as P,type ButtonInteraction,type Client,type Guild,type Message,type TextChannel} from 'discord.js';
import {prisma} from '../db.js';
import {sectionEmbed} from '../theme.js';
import {UserError} from '../utils/errors.js';
import {log} from '../utils/logger.js';
import {allow} from '../utils/rateLimit.js';
import {requireOwner,requirePerm,type Ctx,type Module} from './util.js';
import {blankClub,clubSections,eventChannels,eventIdPattern,parseBirthday,parseStart,choices,vote,results,countNext,dailyAura,trivia,wyr,truths,dares,type ClubConfig,type ClubEvent,type EventKind} from '../services/club-core.js';
import {getState,setState,changeState,removeState,withSetupLock} from '../services/club-store.js';
const flags=MessageFlags.Ephemeral;
const mentions={parse:[] as never[],repliedUser:false};
const HOUR=3600000,DAY=24*HOUR;
const random=<T>(a:readonly T[]):T=>a[Math.floor(Math.random()*a.length)]!;
const isoDay=(date=new Date())=>date.toISOString().slice(0,10);
const stamp=(n:number)=>`<t:${Math.floor(n/1000)}:F>`;
const isPrefix=(i:Ctx)=>(i as Ctx & {isPrefix?:boolean}).isPrefix===true;
const e=(title:string,desc:string)=>sectionEmbed('Social Club',title,desc).setFooter({text:'OVERHYPE / SOCIAL CLUB'});
const reply=async(i:Ctx,title:string,desc:string)=>{await i.reply({embeds:[e(title,desc)],flags,allowedMentions:mentions});};
const has=(i:Ctx,perm:bigint)=>i.memberPermissions?.has(perm)===true;
function eventStaff(i:Ctx){requirePerm(i,P.ManageEvents);}
async function configured(guild:Guild,name:string):Promise<TextChannel|null>{const config=await getState<ClubConfig>(guild.id,'club','config');const id=config?.channels[name];if(!id)return null;const ch=await guild.channels.fetch(id).catch(()=>null);return ch?.type===ChannelType.GuildText?ch:null;}
async function target(i:Ctx,name:string):Promise<TextChannel>{const ch=await configured(i.guild,name);if(!ch)throw new UserError(`No #${name} channel configured. Ask the owner to run /club setup confirm:true.`);const me=i.guild.members.me;if(!me||!ch.permissionsFor(me)?.has([P.ViewChannel,P.SendMessages,P.EmbedLinks])||!ch.permissionsFor(i.member)?.has([P.ViewChannel,P.SendMessages]))throw new UserError(`You and the bot must be able to view and send messages in #${name}.`);return ch;}
export const clubGuide=[
 ['Events','`/events create` — title + start time (ISO 8601, with timezone).\n`/events movienight` — title + films separated by |.\n`/events tournament` — title + start time; members RSVP.\n`/events contest` — title + start time; members RSVP.\n`/events musicvote` — title + songs separated by |.\n`/events poll` — title + choices separated by |.\n`/events list` — see open events.\n`/events results id` — show current totals.\n`/events close id` — host/staff ends an event.\n`/events bracket id` — first-round pairings for a closed tournament.'],
 ['Games','`/games trivia` — answer a one-minute quiz.\n`/games wyr` — vote on a Would You Rather question.\n`/games truthordare` — choose truth or dare (optional).\n`/games counting` — see the next number. Count in #counting; alternate users.'],
 ['Fun interactions','`L!highfive @user`, `L!punch @user`, `L!dance @user`, `L!stare @user`, `L!cry`, `L!laugh`, `L!wave @user`, `L!gift @user`.\n`/interaction` has the same GIF reactions.\n`/aura` or `L!aura` — your fictional daily score.'],
 ['Member features','`/afk reason:brb` or `L!afk brb` — set AFK, clears on your next ordinary message.\n`/back` — manually clear.\n`/birthday set month:5 day:12` — opt in to UTC birthday announcements.\n`/birthday remove` — opt out and erase date.\n`/birthday status` — view your saved month/day.'],
 ['Administration','`/club setup` — preview channel plan; `confirm:true` creates missing channels only.\n`/club status` — view configured channels.\n`/logs setup staff_role:@Staff` — owner previews private audit setup; confirm:true applies.\n`/logs status` — health and access.\n`/say` — staff send a message via the bot.\n`/servercheck` — owner-only permission inspection.\n`/help` — full categorized guide.'],
] as const;
function sectionNames(section:string){return Object.entries(clubSections).filter(([k])=>section==='all'||k===section);}
async function setup(i:Ctx){
 requireOwner(i);if(isPrefix(i))throw new UserError('Use /club setup for the private preview.');
 const section=i.options.getString('section')??'all';const groups=sectionNames(section);if(!groups.length)throw new UserError('Invalid section.');
 const confirm=i.options.getBoolean('confirm')===true;
 await i.deferReply({flags});
 const perform=async()=>{
  const g=i.guild;const current=await getState<ClubConfig>(g.id,'club','config')??blankClub();const config:ClubConfig={categories:{...current.categories},channels:{...current.channels}};
  const channels=await g.channels.fetch();const me=await g.members.fetchMe();
  const lines:string[]=[];const errors:string[]=[];
  if(!me.permissions.has([P.ManageChannels,P.ViewChannel,P.SendMessages,P.EmbedLinks]))errors.push('Bot needs Manage Channels, View Channel, Send Messages and Embed Links.');
  let extra=0;
  for(const [key,names] of groups){
   const catName='OVERHYPE / '+key.toUpperCase();const saved=channels.get(config.categories[key]??'');
   if(saved&&saved.type!==ChannelType.GuildCategory)errors.push(`Saved category ${catName} is no longer a category.`);
   if(!saved){if(channels.some(c=>c?.name.toLowerCase()===catName.toLowerCase()))errors.push(`Unmanaged category ${catName} exists. Rename it or choose another section.`);else extra++;}
   lines.push(`**${catName}**`);
   for(const name of names){
    const known=channels.get(config.channels[name]??'');
    if(known){if(known.type!==ChannelType.GuildText||!known.permissionsFor(me)?.has([P.ViewChannel,P.SendMessages,P.EmbedLinks]))errors.push(`Saved #${name} is not writable.`);else lines.push(`Reuse <#${known.id}>`);continue;}
    const matches=channels.filter(c=>c?.name.toLowerCase()===name);
    if(matches.size){const c=matches.first();if(matches.size===1&&c?.type===ChannelType.GuildText&&c.permissionsFor(g.roles.everyone)?.has(P.ViewChannel)&&c.permissionsFor(me)?.has([P.ViewChannel,P.SendMessages,P.EmbedLinks])){config.channels[name]=c.id;lines.push(`Reuse <#${c.id}> (unchanged)`);}else errors.push(`Conflicting or private #${name}; resolve it first.`);}
    else{extra++;lines.push(`Create #${name}`);}
   }
  }
  if(channels.size+extra>500)errors.push('This setup would exceed the server channel limit.');
  if(errors.length||!confirm){await i.editReply({embeds:[e(errors.length?'Setup blocked':'Channel setup preview',`${lines.join('\n')}\n\n${errors.length?errors.join('\n'):'Nothing changed. Run /club setup with confirm:true and the same section to create the missing channels.'}`.slice(0,4000))]});return;}
  const created:string[]=[];
  try{
   for(const [key,names] of groups){
    // No changes to existing channels or role permissions. New categories inherit server defaults.
    if(!channels.get(config.categories[key]??'')){const cat=await g.channels.create({name:'OVERHYPE / '+key.toUpperCase(),type:ChannelType.GuildCategory,reason:'Overhype Social Club setup'});config.categories[key]=cat.id;created.push(cat.name);await setState(g.id,'club','config',config);}
    for(const name of names){if(config.channels[name]&&channels.get(config.channels[name]))continue;const ch=await g.channels.create({name,type:ChannelType.GuildText,parent:config.categories[key],reason:'Overhype Social Club setup'});config.channels[name]=ch.id;created.push('#'+name);await setState(g.id,'club','config',config);}
   }
   await setState(g.id,'club','config',config);
   let guide='';const ch=await configured(g,'command-guide');
   if(ch){const old=await getState<{id:string;channel:string}>(g.id,'club','guide');const payload={embeds:[e('Command directory','Use the commands below. Every feature has its own category and setup.' ).addFields(clubGuide.map(([name,value])=>({name,value})))],allowedMentions:mentions};try{const msg=old?.channel===ch.id?await ch.messages.fetch(old.id).catch(()=>null):null;if(msg?.author.id===i.client.user.id)await msg.edit(payload);else{const sent=await ch.send(payload);await setState(g.id,'club','guide',{id:sent.id,channel:ch.id});}guide=`\nGuide: <#${ch.id}>`;}catch{guide='\nGuide could not be posted; review channel permissions.';}}
   await i.editReply({embeds:[e('Social Club ready',`Created ${created.length} resources. Existing channels and roles were not modified.${guide}\nRun /help to browse the commands.`)]});
  }catch(err){log.error('club setup failed',{err});await i.editReply({embeds:[e('Setup stopped',`Created: ${created.join(', ')||'None'}\nSaved channel IDs were retained. Check permissions and retry the preview.`.slice(0,3900))]});}
 };
 if(confirm)await withSetupLock(i.guildId,'setup',perform);else await perform();
}
export const club:Module={name:'club',build:g=>g.setName('club').setDescription('Social Club channel setup and help')
 .addSubcommand(c=>c.setName('setup').setDescription('Owner: preview or create missing activity channels').addStringOption(o=>o.setName('section').setDescription('Which channel category').addChoices({name:'All',value:'all'},{name:'Entertainment',value:'entertainment'},{name:'Arcade',value:'arcade'},{name:'Social Club',value:'social club'})).addBooleanOption(o=>o.setName('confirm').setDescription('True to create the previewed channels')))
 .addSubcommand(c=>c.setName('status').setDescription('View the channels already configured'))
 .addSubcommand(c=>c.setName('guide').setDescription('See the usage guide')),
 handlers:{setup,async status(i){const cfg=await getState<ClubConfig>(i.guildId,'club','config');const visible=Object.entries(cfg?.channels??{}).filter(([,id])=>i.guild.channels.cache.get(id)?.permissionsFor(i.member)?.has(P.ViewChannel));await reply(i,'Social Club channels',visible.map(([name,id])=>`${name}: <#${id}>`).join('\n')||'No visible channels configured. Owner: /club setup.');},async guide(i){await i.reply({embeds:[e('Social Club commands','Usage and categories').addFields(clubGuide.map(([name,value])=>({name,value})))],flags,allowedMentions:mentions});}}};
function eventPayload(id:string,event:ClubEvent){
 const counts=results(event);const summary=event.closed?counts.map(x=>`${x.label}: **${x.count}**`).join('\n'):event.options.map((x,n)=>`**${n+1}.** ${x}`).join('\n');
 const body=[event.description,event.starts?`Starts: ${stamp(event.starts)}`:'',event.closed?'Voting closed.':`Closes: ${stamp(event.ends)}`,summary,event.closed&&event.correct!==undefined?`Correct answer: **${event.options[event.correct]}**`:'',`Host: <@${event.owner}>`,`ID: \`${id}\``].filter(Boolean).join('\n\n');
 const row=new ActionRowBuilder<ButtonBuilder>();
 if(event.options.length===1){row.addComponents(new ButtonBuilder().setCustomId(`ohclub:vote:${id}:0`).setLabel('Join').setStyle(ButtonStyle.Primary).setDisabled(event.closed),new ButtonBuilder().setCustomId(`ohclub:vote:${id}:-1`).setLabel('Leave').setStyle(ButtonStyle.Secondary).setDisabled(event.closed));}
 else{for(let n=0;n<event.options.length;n++)row.addComponents(new ButtonBuilder().setCustomId(`ohclub:vote:${id}:${n}`).setLabel(`${n+1}. ${event.options[n]}`.slice(0,80)).setStyle(ButtonStyle.Secondary).setDisabled(event.closed));}
 return {embeds:[e(event.title,body.slice(0,4000))],components:[row],allowedMentions:mentions};
}
async function createEvent(i:Ctx,kind:EventKind,title:string,options:string[],description:string,ends:number,starts?:number,correct?:number){
 await i.deferReply({flags});const ch=await target(i,eventChannels[kind]);
 const id=randomBytes(8).toString('hex');const event:ClubEvent={kind,title,description,owner:i.user.id,channel:ch.id,message:'',options,votes:{},ends,closed:false,...(starts!==undefined?{starts}:{}),...(correct!==undefined?{correct}:{})};
 // Limit simultaneous active games; serialize create to avoid overlap during redeploy.
 await withSetupLock(i.guildId,'event-create',async()=>{
  const active=await prisma.ohState.count({where:{guildId:i.guildId,kind:'club-event',data:{path:['closed'],equals:false}}});if(active>=75)throw new UserError('There are too many open activities. Close old events first.');
  if(kind==='trivia'||kind==='wyr'){const latest=await prisma.ohState.findFirst({where:{guildId:i.guildId,kind:'club-event',data:{path:['kind'],equals:kind}},orderBy:{updatedAt:'desc'}});if(latest&&Date.now()-latest.updatedAt.getTime()<30_000)throw new UserError('A game was started recently. Try again in 30 seconds.');}
  await setState(i.guildId,'club-event',id,event);
  try{const msg=await ch.send(eventPayload(id,event));await setState(i.guildId,'club-event',id,{...event,message:msg.id});await i.editReply({content:`Posted in <#${ch.id}>. [Open activity](${msg.url}) · ID: \`${id}\``,allowedMentions:mentions});}
  catch(err){const record=await getState<ClubEvent>(i.guildId,'club-event',id);if(!record?.message)await removeState(i.guildId,'club-event',id);throw err;}
 });
}
async function scheduled(i:Ctx,kind:EventKind){eventStaff(i);const start=parseStart(i.options.getString('starts_at',true));if(start===null)throw new UserError('Use a future ISO date with timezone, within 90 days. Example: 2027-02-01T20:00:00+01:00.');await createEvent(i,kind,i.options.getString('title',true),['Attending'],i.options.getString('description')??'',start,start);}
async function poll(i:Ctx,kind:EventKind){eventStaff(i);const a=choices(i.options.getString('choices',true));if(!a)throw new UserError('Enter 2–5 distinct choices separated by | (max 60 characters each).');await createEvent(i,kind,i.options.getString('title',true),a,i.options.getString('description')??'',Date.now()+60_000*(i.options.getInteger('minutes')??60));}
async function visibleEvent(i:Ctx,id:string){if(!eventIdPattern.test(id))throw new UserError('Use the activity ID printed on its message.');const x=await getState<ClubEvent>(i.guildId,'club-event',id);if(!x)throw new UserError('Activity not found.');const ch=await i.guild.channels.fetch(x.channel).catch(()=>null);if(ch?.type!==ChannelType.GuildText||!ch.permissionsFor(i.member)?.has(P.ViewChannel))throw new UserError('Activity not found or inaccessible.');return x;}
async function publishClosed(g:Guild,id:string,x:ClubEvent){const ch=await g.channels.fetch(x.channel).catch(()=>null);if(ch?.type!==ChannelType.GuildText||!x.message)return;const m=await ch.messages.fetch(x.message).catch(()=>null);if(m?.author.id===g.client.user.id)await m.edit(eventPayload(id,x));}
async function close(g:Guild,id:string){const x=await changeState<ClubEvent|null>(g.id,'club-event',id,null,s=>s&&!s.closed?{...s,closed:true}:null);if(x)await publishClosed(g,id,x).catch(err=>log.warn('event message update failed',{err}));return x;}
export const events:Module={name:'events',build:g=>{
 g.setName('events').setDescription('Community events, contests and voting');
 for(const [name,desc] of [['create','Host a community event'],['tournament','Create a tournament signup'],['contest','Create a contest signup']] as const)g.addSubcommand(c=>c.setName(name).setDescription(desc).addStringOption(o=>o.setName('title').setDescription('Activity title').setRequired(true).setMaxLength(100)).addStringOption(o=>o.setName('starts_at').setDescription('Future ISO date with timezone, e.g. 2027-02-01T20:00:00Z').setRequired(true).setMaxLength(35)).addStringOption(o=>o.setName('description').setDescription('Details and rules').setMaxLength(1000)));
 for(const [name,desc] of [['movienight','Vote for a movie'],['musicvote','Vote on tracks (does not queue them automatically)'],['poll','Create a community poll']] as const)g.addSubcommand(c=>c.setName(name).setDescription(desc).addStringOption(o=>o.setName('title').setDescription('Poll title').setRequired(true).setMaxLength(100)).addStringOption(o=>o.setName('choices').setDescription('2–5 choices separated by |').setRequired(true).setMaxLength(310)).addIntegerOption(o=>o.setName('minutes').setDescription('Voting duration (default 60 minutes)').setMinValue(1).setMaxValue(10080)).addStringOption(o=>o.setName('description').setDescription('Optional details').setMaxLength(1000)));
 for(const [name,desc] of [['results','View activity results'],['close','Host or staff: close an activity'],['bracket','First-round pairings for a closed tournament']] as const)g.addSubcommand(c=>c.setName(name).setDescription(desc).addStringOption(o=>o.setName('id').setDescription('Activity ID from its message').setRequired(true).setMaxLength(16)));
 return g.addSubcommand(c=>c.setName('list').setDescription('List active visible activities'));
},handlers:{create:i=>scheduled(i,'event'),tournament:i=>scheduled(i,'tournament'),contest:i=>scheduled(i,'contest'),movienight:i=>poll(i,'movie'),musicvote:i=>poll(i,'music'),poll:i=>poll(i,'poll'),async results(i){const id=i.options.getString('id',true),x=await visibleEvent(i,id);await reply(i,x.title,results(x).map(v=>`${v.label}: **${v.count}**`).join('\n')+(x.closed&&x.correct!==undefined?`\nCorrect answer: ${x.options[x.correct]}`:''));},async close(i){const id=i.options.getString('id',true),x=await visibleEvent(i,id);if(x.owner!==i.user.id&&!has(i,P.ManageEvents))throw new UserError('Only the host or event staff can close this activity.');if(x.kind==='trivia'&&!has(i,P.ManageEvents)&&x.ends>Date.now())throw new UserError('Trivia closes automatically after one minute.');await i.deferReply({flags});const done=await close(i.guild,id);await i.editReply({content:done?'Activity closed.':'Activity was already closed.'});},async bracket(i){const id=i.options.getString('id',true),x=await visibleEvent(i,id);if(x.kind!=='tournament'||!x.closed)throw new UserError('Close a tournament signup first.');if(x.owner!==i.user.id&&!has(i,P.ManageEvents))throw new UserError('Only the host or event staff can create pairings.');const players=Object.keys(x.votes).sort();if(players.length<2)throw new UserError('At least two signups are required.');const lines:string[]=[];for(let n=0;n<players.length;n+=2)lines.push(`<@${players[n]}> vs ${players[n+1]?`<@${players[n+1]}>`:'BYE'}`);await reply(i,'First-round pairings',lines.join('\n').slice(0,3800)+'\nPairings are deterministic by member ID; later rounds are managed manually.');},async list(i){const rows=await prisma.ohState.findMany({where:{guildId:i.guildId,kind:'club-event',data:{path:['closed'],equals:false}},take:75,orderBy:{updatedAt:'desc'}});const lines=rows.flatMap(r=>{const x=r.data as unknown as ClubEvent;const ch=i.guild.channels.cache.get(x.channel);return x.ends>Date.now()&&ch?.permissionsFor(i.member)?.has(P.ViewChannel)?[`${x.title} · <#${x.channel}> · \`${r.key}\``]:[];});await reply(i,'Open activities',lines.join('\n').slice(0,3900)||'No active visible activities.');}}};
export async function clubButton(i:ButtonInteraction<'cached'>){
 const match=/^ohclub:vote:([a-f0-9]{16}):(-1|[0-4])$/.exec(i.customId);if(!match)throw new UserError('Invalid activity button.');const id=match[1],index=Number(match[2]);
 await i.deferReply({flags});
 const next=await changeState<ClubEvent|null>(i.guildId,'club-event',id,null,x=>x&&x.channel===i.channelId&&x.message===i.message.id&&i.message.author.id===i.client.user.id&&(!i.user.bot)&&(index!==-1||x.options.length===1)?vote(x,i.user.id,index):null);
 if(!next)throw new UserError('This activity is closed, full or unavailable.');await i.editReply({content:index===-1?'Your RSVP was removed.':`Saved: ${next.options[index]}. You can change your selection before closing.`,allowedMentions:mentions});
}
export const games:Module={name:'games',build:g=>g.setName('games').setDescription('Trivia, Would You Rather and counting')
 .addSubcommand(c=>c.setName('trivia').setDescription('Start a one-minute multiple-choice quiz'))
 .addSubcommand(c=>c.setName('wyr').setDescription('Start a Would You Rather vote'))
 .addSubcommand(c=>c.setName('truthordare').setDescription('Get a safe, optional truth or dare prompt').addStringOption(o=>o.setName('choice').setDescription('Truth or dare').addChoices({name:'Truth',value:'truth'},{name:'Dare',value:'dare'})))
 .addSubcommand(c=>c.setName('counting').setDescription('See the next number and counting rules')),
 handlers:{async trivia(i){const q=random(trivia);await createEvent(i,'trivia',q.q,[...q.a],'Pick one answer before time runs out.',Date.now()+60_000,undefined,q.correct);},async wyr(i){await createEvent(i,'wyr','Would you rather?', [...random(wyr)],'Choose your answer.',Date.now()+5*60_000);},async truthordare(i){const ch=await target(i,'truth-or-dare');const choice=i.options.getString('choice')??random(['truth','dare'] as const);if(!allow(`oh-truth:${i.guildId}`,3,60_000))throw new UserError('Too many prompts in this server. Try again in a minute.');await i.deferReply({flags});await ch.send({embeds:[e(choice==='truth'?'Truth':'Dare',random<string>(choice==='truth'?truths:dares)+'\n\nParticipation is optional; skip any prompt.')],allowedMentions:mentions});await i.editReply({content:`Posted in <#${ch.id}>.`});},async counting(i){const ch=await configured(i.guild,'counting');if(!ch||!ch.permissionsFor(i.member)?.has(P.ViewChannel))throw new UserError('Counting is not configured or is not visible.');const state=await getState<{value:number;user:string}>(i.guildId,'counting',ch.id);await reply(i,'Counting',`Next number: **${(state?.value??0)+1}** in <#${ch.id}>.\nOnly numbers; no consecutive turns by the same member. Mistakes do not reset the count.`);}}};
export const members:Module={name:'member',build:g=>g.setName('member').setDescription('AFK status and fictional daily aura')
 .addSubcommand(c=>c.setName('afk').setDescription('Set your guild-local AFK status').addStringOption(o=>o.setName('reason').setDescription('Public AFK reason shown on mentions').setMaxLength(120)))
 .addSubcommand(c=>c.setName('back').setDescription('Clear AFK status'))
 .addSubcommand(c=>c.setName('aura').setDescription('Get a fictional daily aura score')),
 handlers:{async afk(i){await setState(i.guildId,'afk',i.user.id,{reason:i.options.getString('reason')?.trim()||'Away',since:Date.now()});await i.reply({embeds:[e('AFK enabled','Your public AFK reason appears when members mention you. Your next ordinary message clears it; /back also clears it.')],...(isPrefix(i)?{}:{flags}),allowedMentions:mentions});},async back(i){const r=await removeState(i.guildId,'afk',i.user.id);await i.reply({embeds:[e('AFK',r.count?'Your AFK status was cleared.':'You were not AFK.')],...(isPrefix(i)?{}:{flags}),allowedMentions:mentions});},async aura(i){await i.reply({embeds:[e('Daily aura',`<@${i.user.id}> · **${dailyAura(i.guildId,i.user.id,isoDay())}** aura\nJust a fictional daily score for fun. No currency or rewards.`)],allowedMentions:mentions});}}};
export const birthday:Module={name:'birthday',build:g=>g.setName('birthday').setDescription('Opt-in birthday announcements (UTC)')
 .addSubcommand(c=>c.setName('set').setDescription('Opt in; saves month and day, never year').addIntegerOption(o=>o.setName('month').setDescription('Month (1–12)').setRequired(true).setMinValue(1).setMaxValue(12)).addIntegerOption(o=>o.setName('day').setDescription('Day (1–31)').setRequired(true).setMinValue(1).setMaxValue(31)))
 .addSubcommand(c=>c.setName('remove').setDescription('Opt out and delete your birthday'))
 .addSubcommand(c=>c.setName('status').setDescription('View your private saved birthday')),
 handlers:{async set(i){const date=parseBirthday(i.options.getInteger('month',true),i.options.getInteger('day',true));if(!date)throw new UserError('Invalid month and day.');await setState(i.guildId,'birthday',i.user.id,{date});await reply(i,'Birthday saved',`Month/day: ${date}. You opted in to a public birthday announcement in this server, on the matching UTC date. /birthday remove opts out. Feb 29 is celebrated on leap years only.`);},async remove(i){await removeState(i.guildId,'birthday',i.user.id);await reply(i,'Birthday removed','Your saved month/day was deleted.');},async status(i){const x=await getState<{date:string}>(i.guildId,'birthday',i.user.id);await reply(i,'Your birthday',x?`Saved: ${x.date} (month/day, UTC).`:'No birthday saved. Use /birthday set.');}}};
export async function clubMessage(m:Message<true>){
 if(m.author.bot||m.webhookId)return;
 const gone=await removeState(m.guildId,'afk',m.author.id);if(gone.count)await m.reply({content:'Welcome back! Your AFK status was cleared.',allowedMentions:mentions}).catch(()=>undefined);
 const ids=[...m.mentions.users.keys()].filter(x=>x!==m.author.id).slice(0,5);
 if(ids.length&&allow(`oh-afk-mentions:${m.guildId}:${m.author.id}`,3,60_000)){
  const rows=await prisma.ohState.findMany({where:{guildId:m.guildId,kind:'afk',key:{in:ids}}});const text=rows.map(r=>{const s=r.data as unknown as {reason:string;since:number};return `<@${r.key}> is AFK: ${s.reason} (<t:${Math.floor(s.since/1000)}:R>)`;});if(text.length)await m.reply({content:text.join('\n').slice(0,1900),allowedMentions:mentions}).catch(()=>undefined);
 }
 if(/^\d{1,9}$/.test(m.content.trim())){const ch=await configured(m.guild,'counting');if(ch?.id===m.channelId){const claimed=await prisma.processedEvent.createMany({data:[{key:'ohcount:'+m.id}],skipDuplicates:true});if(!claimed.count)return;const next=await changeState<{value:number;user:string}>(m.guildId,'counting',ch.id,{value:0,user:''},x=>countNext(x,m.author.id,m.content.trim()));if(next)await m.react(next.value%100===0?'🎉':'✅').catch(()=>undefined);else if(allow(`oh-count:${m.guildId}:${m.author.id}`,2,15_000)){const current=await getState<{value:number;user:string}>(m.guildId,'counting',ch.id);await m.reply({content:`Next: ${(current?.value??0)+1}. ${current?.user===m.author.id?'Wait for another member.':'Try the next number.'}`,allowedMentions:mentions}).catch(()=>undefined);}}}
}
let tickBusy=false,lastBirthday=0;
export async function clubTick(client:Client){if(tickBusy)return;tickBusy=true;try{
 const now=Date.now();const checkBirthdays=now-lastBirthday>=HOUR;if(checkBirthdays)lastBirthday=now;
 for(const g of client.guilds.cache.values()){
  try{
   const open=await prisma.ohState.findMany({where:{guildId:g.id,kind:'club-event',data:{path:['closed'],equals:false}},take:75});
   for(const r of open){const x=r.data as unknown as ClubEvent;if(x.ends<=now){await close(g,r.key);continue;}if(x.starts&&x.starts-now<=10*60_000&&!x.reminded&&x.message){const y=await changeState<ClubEvent|null>(g.id,'club-event',r.key,null,s=>s&&!s.closed&&!s.reminded?{...s,reminded:true}:null);if(y){const ch=await g.channels.fetch(y.channel).catch(()=>null);if(ch?.type===ChannelType.GuildText)await ch.send({embeds:[e('Event reminder',`${y.title} starts ${stamp(y.starts!)}.`)],allowedMentions:mentions}).catch(()=>undefined);}}}
   if(checkBirthdays){const ch=await configured(g,'birthdays');if(ch){const date=isoDay(new Date(now));const rows=await prisma.ohState.findMany({where:{guildId:g.id,kind:'birthday',data:{path:['date'],equals:date.slice(5)}},take:1000});for(const row of rows){const member=await g.members.fetch(row.key).catch(()=>null);if(!member||member.user.bot)continue;const key=`ohbirthday:${g.id}:${row.key}:${date}`;const claimed=await prisma.processedEvent.createMany({data:[{key}],skipDuplicates:true});if(!claimed.count)continue;try{await ch.send({embeds:[e('Happy birthday!',`Happy birthday, <@${row.key}>! Have an amazing day.`)],allowedMentions:mentions});}catch{await prisma.processedEvent.deleteMany({where:{key}}).catch(()=>undefined);}}}}
   if(checkBirthdays)await prisma.ohState.deleteMany({where:{guildId:g.id,kind:'club-event',updatedAt:{lt:new Date(now-30*DAY)},data:{path:['closed'],equals:true}}});
  }catch(err){log.warn('club tick guild failed',{guild:g.id,err});}
 }
 }finally{tickBusy=false;}}

export async function clearClubMember(guildId:string,userId:string){await prisma.ohState.deleteMany({where:{guildId,key:userId,kind:{in:['birthday','afk']}}});}
