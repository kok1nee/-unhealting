import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, Events, ModalBuilder,
  TextInputBuilder, TextInputStyle, UserSelectMenuBuilder, PermissionFlagsBits as P,
  type Guild, type GuildMember, type VoiceChannel, type VoiceState, type ButtonInteraction,
  type ModalSubmitInteraction, type UserSelectMenuInteraction, type Client, type OverwriteResolvable,
} from 'discord.js';
import {prisma} from '../db.js';
import {type Module,type Ctx} from './util.js';
import {getState,setState,removeState,withSetupLock} from '../services/club-store.js';
import {owner,respond,flags,mentions,slashOnly} from '../services/control-shared.js';
import {UserError} from '../utils/errors.js';
import {log} from '../utils/logger.js';
import {sectionEmbed} from '../theme.js';
import {closePlan,openPlan,isClosed,occupancy,parseVoiceLimit,roomName,type ConnectSnapshot,type Overwrite} from '../services/voice-panel-core.js';

type VoiceConfig={category:string;join:string;panel:string};
type Room={owner:string;created:number;view?:boolean|null;connect?:boolean|null;closed?:ConnectSnapshot;panel?:{channel:string;message:string}};
type RoomAction='lock'|'unlock'|'hide'|'show'|'rename'|'limit'|'invite'|'kick'|'transfer';
const cfg=(g:Guild)=>getState<VoiceConfig>(g.id,'voiceplus','config');
async function voice(g:Guild,id:string,force=false):Promise<VoiceChannel|null>{const c=await g.channels.fetch(id,{force}).catch(()=>null);return c?.type===ChannelType.GuildVoice?c:null;}
const overwrites=(ch:VoiceChannel):Overwrite[]=>ch.permissionOverwrites.cache.map(o=>({id:o.id,type:o.type,allow:o.allow.bitfield,deny:o.deny.bitfield}));
const except=(ch:VoiceChannel,row:Room)=>[row.owner,ch.client.user.id];
const reallyClosed=(ch:VoiceChannel,row:Room)=>isClosed(overwrites(ch),ch.guild.id,except(ch,row),P.Connect);
const roomLock=<T>(g:Guild,id:string,fn:()=>Promise<T>)=>withSetupLock(g.id,'voice-room-'+id,fn);
function panelRows(id:string){
 const button=(action:string,label:string,style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(`ohvc:${id}:${action}`).setLabel(label).setStyle(style);
 return [
  new ActionRowBuilder<ButtonBuilder>().addComponents(button('lock','Close / Lock',ButtonStyle.Danger),button('unlock','Open',ButtonStyle.Success),button('hide','Hide'),button('show','Show')),
  new ActionRowBuilder<ButtonBuilder>().addComponents(button('limit','User limit',ButtonStyle.Primary),button('rename','Rename'),button('refresh','Refresh')),
  new ActionRowBuilder<ButtonBuilder>().addComponents(button('invite','Invite'),button('kick','Disconnect'),button('transfer','Transfer')),
 ];
}
function panelPayload(ch:VoiceChannel,row:Room){
 const everyone=ch.permissionOverwrites.cache.get(ch.guild.id);
 const status=reallyClosed(ch,row)?'Closed':row.closed?'Close needs repair':'Normal access';
 const visibility=everyone?.deny.has(P.ViewChannel)?'Hidden by default':'Normal visibility';
 const e=sectionEmbed('VoiceMaster','YOUR ROOM / CONTROL PANEL',`Welcome to your personal voice room, <@${row.owner}>.\nUse the buttons below to manage it — no commands required.`)
 .setColor(0x8b80f9).addFields(
 {name:'Room',value:`<#${ch.id}>`,inline:true},
 {name:'Capacity',value:occupancy(ch.members.size,ch.userLimit),inline:true},
 {name:'Access',value:status,inline:true},
 {name:'Visibility',value:visibility,inline:true},
 {name:'Room settings',value:'Close blocks new ordinary joins. Open restores previous join permissions. Set any limit from **1–99**, or **0** for unlimited. Invite and transfer are available when open. Admins can bypass restrictions.'},
 ).setFooter({text:'OVERHYPE / VOICEMASTER • Owner-only controls'});
 return {embeds:[e],components:panelRows(ch.id),allowedMentions:mentions};
}
async function controlled(member:GuildMember,id?:string){
 const g=member.guild,roomId=id??member.voice.channelId;
 if(!roomId||member.voice.channelId!==roomId)throw new UserError('Join your temporary voice room first.');
 const c=await cfg(g),channel=await voice(g,roomId,true);
 if(!c||!channel||channel.parentId!==c.category||channel.id===c.join||member.voice.channelId!==channel.id)throw new UserError('Join your temporary voice room first.');
 const row=await getState<Room>(g.id,'voice-room',channel.id);
 if(!row||row.owner!==member.id)throw new UserError('Only the current room owner can use these controls.');
 return {channel,row};
}
async function panelDestination(room:VoiceChannel,row:Room){
 const g=room.guild,me=g.members.me,member=g.members.cache.get(row.owner)??await g.members.fetch(row.owner).catch(()=>null);
 if(!me||!member)return null;
 const usable=(ch:VoiceChannel|import('discord.js').TextChannel)=>ch.permissionsFor(me)?.has([P.ViewChannel,P.SendMessages,P.EmbedLinks,P.ReadMessageHistory])&&ch.permissionsFor(member)?.has(P.ViewChannel);
 if(usable(room))return room;
 const c=await cfg(g);const fallback=c?await g.channels.fetch(c.panel).catch(()=>null):null;
 return fallback?.type===ChannelType.GuildText&&usable(fallback)?fallback:null;
}
async function refreshPanel(room:VoiceChannel,row:Room){
 if(!row.panel)return;
 const ch=await room.guild.channels.fetch(row.panel.channel).catch(()=>null);
 if(!ch||(ch.type!==ChannelType.GuildText&&ch.type!==ChannelType.GuildVoice))return;
 const msg=await ch.messages.fetch(row.panel.message).catch(()=>null);
 if(msg?.author.id!==room.client.user.id)return;
 await msg.edit({...panelPayload(room,row),content:`Room owner: <@${row.owner}> · <#${room.id}>`});
}
async function safeRefresh(room:VoiceChannel,row:Room){await refreshPanel(room,row).catch(err=>log.warn('voice panel refresh failed',{err}));}
async function ensurePanel(room:VoiceChannel,row:Room){
 // Caller holds the room lock, or is creating a new room before any panel exists.
 if(row.panel){await safeRefresh(room,row);return;}
 const dest=await panelDestination(room,row);
 if(!dest){log.warn('voice panel unavailable: missing chat permissions',{guild:room.guild.id,room:room.id});return;}
 const msg=await dest.send({...panelPayload(room,row),content:`<@${row.owner}> ${dest.id===room.id?'your voice room is ready.':'your room is ready: <#'+room.id+'>. Use these controls if voice chat is unavailable.'}`,allowedMentions:{parse:[],users:[row.owner]}});
 try{await setState(room.guild.id,'voice-room',room.id,{...row,panel:{channel:dest.id,message:msg.id}});}catch(err){await msg.delete().catch(()=>undefined);throw err;}
}
async function configureRoom(member:GuildMember,action:RoomAction,id?:string,value?:string){
 const roomId=id??member.voice.channelId;
 if(!roomId)throw new UserError('Join your temporary voice room first.');
 return roomLock(member.guild,roomId,async()=>{
  const {channel,row}=await controlled(member,roomId);const g=member.guild;
  let next=row;let description='Room updated.';
  if(action==='lock'){
   const plan=closePlan(overwrites(channel),g.id,except(channel,row),P.Connect,row.closed);
   next={...row,closed:plan.snapshot};
   // Save the restoration data before mutating Discord. A failed call can be retried or reopened.
   await setState(g.id,'voice-room',channel.id,next);
   await channel.permissionOverwrites.set(plan.overwrites,'VoiceMaster owner closed room');
   description='Closed to new ordinary joins. Existing occupants are not intentionally disconnected.';
  }else if(action==='unlock'){
   if(row.closed){await channel.permissionOverwrites.set(openPlan(overwrites(channel),row.closed,P.Connect),'VoiceMaster owner reopened room');const {closed:_,...rest}=row;next=rest;await setState(g.id,'voice-room',channel.id,next);}
   else await channel.permissionOverwrites.edit(g.roles.everyone,{Connect:row.connect??null});
   description='Previous join permissions restored. Server access rules still apply.';
  }else if(action==='hide'||action==='show'){
   await channel.permissionOverwrites.edit(g.roles.everyone,{ViewChannel:action==='hide'?false:row.view??null});
   description=action==='hide'?'Hidden by default; explicit role/member access and administrators may still see it.':'Original default visibility restored.';
  }else if(action==='rename'){
   const name=roomName(value??'');if(!name)throw new UserError('Enter a valid room name of 1–70 characters.');await channel.setName(name);description='Renamed to '+name+'.';
  }else if(action==='limit'){
   const n=parseVoiceLimit(value??'');if(n===null)throw new UserError('Enter a whole number from 1–99, or 0 for unlimited.');await channel.setUserLimit(n);description=`Capacity set to ${n===0?'unlimited':n}.`;
  }else{
   if(!value||!/^\d{15,25}$/.test(value))throw new UserError('Choose a valid server member.');
   const user=await g.members.fetch(value).catch(()=>null);
   if(!user||user.user.bot||user.id===member.id)throw new UserError('Choose another server member, not a bot.');
   if(action==='invite'){
    if(row.closed||reallyClosed(channel,row))throw new UserError('Open the room before inviting someone.');
    // Explicitly granting ViewChannel/Connect must not bypass server membership gates.
    // Only people with ordinary access to the join-to-create channel can be invited.
    const c=await cfg(g),join=c?await voice(g,c.join):null;
    if(!join?.permissionsFor(user)?.has([P.ViewChannel,P.Connect]))throw new UserError('That member cannot access the voice lounge.');
    await channel.permissionOverwrites.edit(user,{ViewChannel:true,Connect:true});description=`<@${user.id}> can access the room.`;
   }else if(action==='kick'){
    if(user.voice.channelId!==channel.id||user.id===g.ownerId||user.permissions.has(P.Administrator)||user.permissions.has(P.MoveMembers))throw new UserError('Choose a regular member currently in your room.');
    await user.voice.disconnect('Temporary voice room owner request');description=`<@${user.id}> was disconnected.`;
   }else if(action==='transfer'){
    if(row.closed||reallyClosed(channel,row))throw new UserError('Open the room before transferring ownership.');
    if(user.voice.channelId!==channel.id)throw new UserError('Choose a member currently in your room.');
    await channel.permissionOverwrites.edit(user,{ViewChannel:true,Connect:true});next={...row,owner:user.id};await setState(g.id,'voice-room',channel.id,next);description=`<@${user.id}> now controls the room.`;
   }else throw new UserError('Unknown room action.');
  }
  const updated=await voice(g,channel.id,true)??channel;
  await safeRefresh(updated,next);
  return {channel:updated,row:next,description};
 });
}
async function setup(i:Ctx){
 owner(i);const g=i.guild;await i.deferReply({flags});
 const go=async()=>{
  const existing=await cfg(g),all=await g.channels.fetch(),me=await g.members.fetchMe();
  if(!me.permissions.has([P.ManageChannels,P.MoveMembers,P.ManageRoles,P.Connect,P.ViewChannel,P.SendMessages,P.EmbedLinks]))throw new UserError('Bot needs Manage Channels, Manage Roles, Move Members and normal voice/text access.');
  if(existing){
   if(all.get(existing.category)?.type===ChannelType.GuildCategory&&all.get(existing.join)?.type===ChannelType.GuildVoice&&all.get(existing.panel)?.type===ChannelType.GuildText){await respond(i,'Voice lounge ready',`Join <#${existing.join}>. The bot posts a personal control panel in each new voice room chat. Fallback: <#${existing.panel}>.`);return;}
   throw new UserError('Existing VoiceMaster configuration is incomplete. Do not create duplicates; contact the owner/developer.');
  }
  if(all.some(c=>c?.name==='OVERHYPE / VOICE LOUNGE'))throw new UserError('An unmanaged Voice Lounge category exists. Rename it before setup.');
  if(!i.options.getBoolean('confirm')){await respond(i,'VoiceMaster preview','Creates one category, a Join to create voice channel and a voice-controls fallback text channel. Nothing changed. Run /voicemaster setup confirm:true.');return;}
  if(all.size+3>500)throw new UserError('Not enough channel slots.');
  const category=await g.channels.create({name:'OVERHYPE / VOICE LOUNGE',type:ChannelType.GuildCategory,reason:'Owner approved VoiceMaster'});
  const join=await g.channels.create({name:'Join to create',type:ChannelType.GuildVoice,parent:category.id});
  const panel=await g.channels.create({name:'voice-controls',type:ChannelType.GuildText,parent:category.id});
  await setState(g.id,'voiceplus','config',{category:category.id,join:join.id,panel:panel.id});
  await panel.send({embeds:[sectionEmbed('Voice lounge','Your own voice room','Join the creation VC. The bot pings you and posts buttons in your room chat. Use `/voicemaster panel` if needed. Empty temporary rooms are deleted automatically.')],allowedMentions:mentions});
  await respond(i,'VoiceMaster enabled',`Join <#${join.id}> to create your room.`);
 };
 if(i.options.getBoolean('confirm'))await withSetupLock(g.id,'voice-setup',go);else await go();
}
export const voicemaster:Module={name:'voicemaster',build:g=>{
 g.setName('voicemaster').setDescription('Temporary voice room ownership and controls')
 .addSubcommand(c=>c.setName('setup').setDescription('Owner: create the voice lounge').addBooleanOption(o=>o.setName('confirm').setDescription('True to create')))
 .addSubcommand(c=>c.setName('panel').setDescription('Open your private voice controls'))
 .addSubcommand(c=>c.setName('rename').setDescription('Rename your voice room').addStringOption(o=>o.setName('name').setDescription('Room name').setRequired(true).setMinLength(1).setMaxLength(70)))
 .addSubcommand(c=>c.setName('limit').setDescription('Change room capacity').addIntegerOption(o=>o.setName('number').setDescription('0 unlimited; otherwise 1–99').setRequired(true).setMinValue(0).setMaxValue(99)));
 for(const x of ['lock','unlock','hide','show'])g.addSubcommand(c=>c.setName(x).setDescription(`${x} your temporary voice room`));
 for(const x of ['invite','kick','transfer'])g.addSubcommand(c=>c.setName(x).setDescription(`${x} a member in your room`).addUserOption(o=>o.setName('user').setDescription('Server member').setRequired(true)));
 return g;
},handlers:{setup,async panel(i){slashOnly(i);const {channel,row}=await controlled(i.member);await i.reply({...panelPayload(channel,row),flags});},
 async rename(i){await i.deferReply({flags});const r=await configureRoom(i.member,'rename',undefined,i.options.getString('name',true));await respond(i,'Room updated',r.description);},
 async limit(i){await i.deferReply({flags});const r=await configureRoom(i.member,'limit',undefined,String(i.options.getInteger('number',true)));await respond(i,'Room updated',r.description);},
 ...Object.fromEntries((['lock','unlock','hide','show'] as const).map(action=>[action,async(i:Ctx)=>{await i.deferReply({flags});const r=await configureRoom(i.member,action);await respond(i,'Room updated',r.description);} ])),
 ...Object.fromEntries((['invite','kick','transfer'] as const).map(action=>[action,async(i:Ctx)=>{await i.deferReply({flags});const r=await configureRoom(i.member,action,undefined,i.options.getUser('user',true).id);await respond(i,'Room updated',r.description);} ])),
}};

type VoiceInteraction=ButtonInteraction<'cached'>|ModalSubmitInteraction<'cached'>|UserSelectMenuInteraction<'cached'>;
export async function voiceButton(i:VoiceInteraction){
 const [,id,action,extra]=i.customId.split(':');
 if(extra||!id||!/^\d{15,25}$/.test(id)||!action)throw new UserError('Invalid voice control.');
 if(i.isButton()){
  if(action==='limit'||action==='rename'){
   const {channel}=await controlled(i.member,id);
   const input=new TextInputBuilder().setCustomId('value').setLabel(action==='limit'?'User limit (0–99; 0 = unlimited)':'New room name').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(action==='limit'?2:70).setValue(action==='limit'?String(channel.userLimit):channel.name.slice(0,70));
   await i.showModal(new ModalBuilder().setCustomId(`ohvc:${id}:form-${action}`).setTitle(action==='limit'?'Set room capacity':'Rename voice room').addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input)));return;
  }
  if(action==='invite'||action==='kick'||action==='transfer'){
   await controlled(i.member,id);
   const menu=new UserSelectMenuBuilder().setCustomId(`ohvc:${id}:pick-${action}`).setPlaceholder(action==='invite'?'Select a member to invite':action==='kick'?'Select a member to disconnect':'Select the new room owner').setMinValues(1).setMaxValues(1);
   await i.reply({content:'Choose a member. The bot checks access and room ownership again before applying the action.',components:[new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(menu)],flags,allowedMentions:mentions});return;
  }
  if(action==='refresh'){
   const {channel,row}=await controlled(i.member,id);await i.update(panelPayload(channel,row));return;
  }
  if(action!=='lock'&&action!=='unlock'&&action!=='hide'&&action!=='show')throw new UserError('Unknown room control.');
  await i.deferReply({flags});const r=await configureRoom(i.member,action,id);await i.editReply({content:r.description,allowedMentions:mentions});return;
 }
 if(i.isModalSubmit()){
  if(action!=='form-limit'&&action!=='form-rename')throw new UserError('Invalid room form.');
  await i.deferReply({flags});const r=await configureRoom(i.member,action==='form-limit'?'limit':'rename',id,i.fields.getTextInputValue('value'));await i.editReply({content:r.description,allowedMentions:mentions});return;
 }
 if(action!=='pick-invite'&&action!=='pick-kick'&&action!=='pick-transfer'||i.values.length!==1)throw new UserError('Invalid member selection.');
 await i.deferUpdate();const r=await configureRoom(i.member,action==='pick-invite'?'invite':action==='pick-kick'?'kick':'transfer',id,i.values[0]);await i.editReply({content:r.description,components:[],allowedMentions:mentions});
}

const refreshes=new Map<string,ReturnType<typeof setTimeout>>();
function queueRefresh(g:Guild,id:string|null){
 if(!id||refreshes.has(id))return;
 const timer=setTimeout(()=>{refreshes.delete(id);void (async()=>{
  const row=await getState<Room>(g.id,'voice-room',id);if(!row)return;
  const c=await cfg(g),room=await voice(g,id);if(!room||!c||room.parentId!==c.category||room.id===c.join)return;
  if(row.panel)await safeRefresh(room,row);
  else if(room.members.has(row.owner))await roomLock(g,id,async()=>{const current=await getState<Room>(g.id,'voice-room',id);if(current&&room.members.has(current.owner))await ensurePanel(room,current);});
 })().catch(err=>log.warn('voice occupancy refresh failed',{err}));},1500);
 timer.unref();refreshes.set(id,timer);
}
export function registerVoiceMaster(client:Client){client.on(Events.VoiceStateUpdate,(old,next)=>{
 if(old.channelId===next.channelId)return;
 queueRefresh(next.guild,old.channelId);queueRefresh(next.guild,next.channelId);
 void onVoice(next).catch(err=>log.warn('voice creation failed',{err}));
});}
async function onVoice(next:VoiceState){
 const member=next.member;if(!member||member.user.bot)return;
 const g=member.guild,c=await cfg(g);if(!c||next.channelId!==c.join)return;
 await withSetupLock(g.id,'voice-user-'+member.id,async()=>{
  if(member.voice.channelId!==c.join)return;
  const existing=await prisma.ohState.findMany({where:{guildId:g.id,kind:'voice-room',data:{path:['owner'],equals:member.id}},take:5});
  for(const r of existing){
   const ch=await voice(g,r.key);
   if(ch&&ch.parentId===c.category){await member.voice.setChannel(ch);await roomLock(g,ch.id,async()=>{const row=await getState<Room>(g.id,'voice-room',ch.id);if(row?.owner===member.id)await ensurePanel(ch,row);}).catch(err=>log.warn('existing room panel failed',{err}));return;}
   // Do not delete records on an ambiguous channel-fetch failure.
  }
  const category=await g.channels.fetch(c.category);if(category?.type!==ChannelType.GuildCategory)throw new UserError('Voice lounge missing.');
  if(g.channels.cache.size>=495)throw new UserError('Channel limit near capacity.');const me=g.members.me;if(!me)return;
  const prior=category.permissionOverwrites.cache.get(g.id);const tri=(p:bigint)=>prior?.deny.has(p)?false:prior?.allow.has(p)?true:null;
  const ow:OverwriteResolvable[]=category.permissionOverwrites.cache.filter(x=>x.id!==member.id&&x.id!==me.id).map(x=>({id:x.id,type:x.type,allow:x.allow.bitfield,deny:x.deny.bitfield}));
  ow.push({id:member.id,allow:[P.ViewChannel,P.Connect]},{id:me.id,allow:[P.ViewChannel,P.Connect,P.ManageChannels,P.MoveMembers,P.SendMessages,P.EmbedLinks,P.ReadMessageHistory]});
  const room=await g.channels.create({name:`${member.displayName.slice(0,65)}'s room`,type:ChannelType.GuildVoice,parent:c.category,permissionOverwrites:ow,reason:'Temporary Overhype voice room'});
  const row:Room={owner:member.id,created:Date.now(),view:tri(P.ViewChannel),connect:tri(P.Connect)};
  let moved=false;
  try{await setState(g.id,'voice-room',room.id,row);if(member.voice.channelId===c.join){await member.voice.setChannel(room);moved=true;}}catch(err){if(room.members.size===0){const deleted=await room.delete('Failed temporary room creation').then(()=>true).catch(()=>false);if(deleted)await removeState(g.id,'voice-room',room.id).catch(()=>undefined);}throw err;}
  if(moved)await roomLock(g,room.id,async()=>{const current=await getState<Room>(g.id,'voice-room',room.id);if(current?.owner===member.id)await ensurePanel(room,current);}).catch(err=>log.warn('automatic voice panel failed',{err}));
 });
}
export async function cleanVoiceRooms(client:Client){
 const rows=await prisma.ohState.findMany({where:{kind:'voice-room'},orderBy:{updatedAt:'asc'},take:200});
 for(const r of rows){
  const g=client.guilds.cache.get(r.guildId);if(!g?.available)continue;
  const c=await cfg(g);if(!c)continue;
  const room=await voice(g,r.key);if(!room)continue;
  if(room.parentId!==c.category||room.id===c.join||room.members.size||Date.now()-(r.data as unknown as Room).created<120000)continue;
  await roomLock(g,room.id,async()=>{
   if(room.members.size)return;
   const row=await getState<Room>(g.id,'voice-room',room.id);if(!row)return;
   await room.delete('Empty temporary Overhype room');await removeState(g.id,'voice-room',room.id);
   // Voice chat messages disappear with the room; remove only our fallback panel, if used.
   if(row.panel&&row.panel.channel!==room.id&&row.panel.channel===c.panel){
    const ch=await g.channels.fetch(row.panel.channel).catch(()=>null);
    if(ch?.type===ChannelType.GuildText){const msg=await ch.messages.fetch(row.panel.message).catch(()=>null);if(msg && msg.author.id===client.user?.id)await msg.delete().catch(()=>undefined);}
   }
  }).catch(err=>log.warn('voice cleanup skipped',{err}));
 }
}
