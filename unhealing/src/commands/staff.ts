import { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, UserSelectMenuBuilder, ModalBuilder, TextInputBuilder, TextInputStyle, MessageFlags, type ButtonInteraction, type StringSelectMenuInteraction, type UserSelectMenuInteraction, type ModalSubmitInteraction, type User } from 'discord.js';
import { sectionEmbed } from '../theme.js';
import { findHandler } from './index.js';
import { type Ctx, P } from './util.js';
import { UserError } from '../utils/errors.js';
import { isTicketStaff, checkTicketClose, ticketCloseModal } from '../services/ticket-service.js';
import { openTicketOptions } from '../services/ticket-controls.js';
import { staffPages, staffId, parseStaffId, timeoutMinutes, type StaffPage } from './shortcut-core.js';

type StaffInteraction=ButtonInteraction<'cached'>|StringSelectMenuInteraction<'cached'>|UserSelectMenuInteraction<'cached'>|ModalSubmitInteraction<'cached'>;
type Input=Ctx|StaffInteraction;
const pages:Record<StaffPage,{title:string;desc:string;icon:string}>={
 home:{title:'Staff terminal',desc:'Choose a module below. Actions use your existing server permissions.',icon:'🏠'},
 moderation:{title:'Moderation',desc:'Choose an action, select a member and enter a reason. You can also use /warn, /timeout, /kick and /ban directly.',icon:'⚖️'},
 tickets:{title:'Support cases',desc:'Claim, release or close the current ticket. Browse private history and readable transcripts.',icon:'🎫'},
 security:{title:'Guardian',desc:'Inspect the protection snapshot and recent incidents. Emergency actions remain /lockdown and /unlock.',icon:'🛡️'},
 cases:{title:'Case history',desc:'Choose a member to review their moderation cases or warning history.',icon:'📋'},
 giveaways:{title:'Giveaways',desc:'Create or list giveaways here. Use /giveaway end, reroll or cancel for existing giveaways.',icon:'🎁'},
 settings:{title:'Settings',desc:'Open the Discord configuration panel or the private owner web dashboard. Use /welcome design or /ticket design to customize artwork.',icon:'⚙️'},
};
async function access(i:Input){
  const perms=i.memberPermissions;
  const a={mod:!!perms?.has(P.ModerateMembers),ban:!!perms?.has(P.BanMembers),kick:!!perms?.has(P.KickMembers),guild:!!perms?.has(P.ManageGuild),admin:!!perms?.has(P.Administrator),owner:i.user.id===i.guild.ownerId,tickets:await isTicketStaff(i.member)};
  if(!Object.values(a).some(Boolean)&&!perms?.any([P.ManageMessages,P.ManageChannels]))throw new UserError('This terminal is for authorized server staff.');
  return a;
}
type Access=Awaited<ReturnType<typeof access>>;
function allowed(a:Access,key:string){
  if(['warn','timeout','untimeout','warnings','cases'].includes(key))return a.mod;
  if(key==='ban')return a.ban;if(key==='kick')return a.kick;
  if(key==='ticket-options')return a.guild||a.owner;
  if(['claim','release','close','history','transcript'].includes(key))return a.tickets;
  if(['status','incidents','create'].includes(key))return a.guild;
  if(key==='dashboard')return a.admin;if(key==='web')return a.owner;
  if(key==='giveaways')return true;
  return false;
}
function demand(a:Access,key:string){if(!allowed(a,key))throw new UserError('You do not have permission for this action.');}
function payload(i:Input,a:Access,page:StaffPage='home'){
  const p=pages[page];
  const e=sectionEmbed('Control center / Staff',p.title,p.desc+'\n\n-# PRIVATE SESSION / '+i.guild.name).setFooter({text:'UNHEALING / STAFF OPERATIONS • Existing permissions apply'});
  const nav=new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(staffId('nav','modules',i.user.id)).setPlaceholder('Choose an operational module').addOptions(staffPages.map(v=>({label:pages[v].title,value:v,emoji:{name:pages[v].icon},default:v===page}))));
  const btn=(key:string,label:string,kind='quick',style=ButtonStyle.Secondary)=>new ButtonBuilder().setCustomId(staffId(kind,key,i.user.id)).setLabel(label).setStyle(style).setDisabled(!allowed(a,key));
  const row=(...buttons:ButtonBuilder[])=>new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
  const components:(ActionRowBuilder<StringSelectMenuBuilder>|ActionRowBuilder<ButtonBuilder>)[]=[nav];
  if(page==='home')e.addFields({name:'Quick shortcuts',value:'`/warn` · `/timeout` · `/purge`\n`/claim` · `/close` · `/transcript`\n`/security` · `/incidents` · `/help`'});
  if(page==='moderation')components.push(row(btn('warn','Warn','pick',ButtonStyle.Primary),btn('timeout','Timeout','pick'),btn('untimeout','Remove timeout','pick')),row(btn('kick','Kick','pick',ButtonStyle.Danger),btn('ban','Ban','pick',ButtonStyle.Danger)));
  if(page==='tickets')components.push(row(btn('claim','Claim', 'quick',ButtonStyle.Primary),btn('release','Release'),btn('close','Close','quick',ButtonStyle.Danger)),row(btn('history','History'),btn('transcript','Transcript')));
  if(page==='tickets'&&(a.guild||a.owner))components.push(row(btn('ticket-options','Manage ticket options','quick',ButtonStyle.Primary)));
  if(page==='security')components.push(row(btn('status','Protection status'),btn('incidents','Recent incidents')));
  if(page==='cases')components.push(row(btn('cases','Member cases','pick'),btn('warnings','Warnings','pick')));
  if(page==='giveaways')components.push(row(btn('create','Create','quick',ButtonStyle.Primary),btn('giveaways','Active giveaways')));
  if(page==='settings')components.push(row(btn('dashboard','Settings panel'),btn('web','Owner web')));
  return {embeds:[e],components,allowedMentions:{parse:[] as never[]}};
}
export async function openStaff(i:Ctx){await i.reply({...payload(i,await access(i)),flags:MessageFlags.Ephemeral});}
/** Minimal adapter, with the actual interaction's identity/permissions and bound response methods.
 * Only fixed actions call this. The canonical handlers enforce authorization and hierarchy again.
 */
async function execute(i:StaffInteraction,group:string,sub:string,values:Record<string,string|number|User>={}){
  const value=(name:string)=>Object.hasOwn(values,name)?values[name]:null;
  const options={getString:(name:string)=>value(name),getInteger:(name:string)=>value(name),getUser:(name:string)=>value(name),getRole:()=>null,getBoolean:()=>null,getChannel:()=>null};
  const ctx={commandName:'unhealing',guild:i.guild,guildId:i.guildId,member:i.member,user:i.user,memberPermissions:i.memberPermissions,appPermissions:i.appPermissions,channel:i.channel,channelId:i.channelId,client:i.client,id:i.id,options,reply:i.reply.bind(i),deferReply:i.deferReply.bind(i),editReply:i.editReply.bind(i),followUp:i.followUp.bind(i)} as unknown as Ctx;
  const handler=findHandler(group,sub);if(!handler)throw new UserError('This command is unavailable.');
  await handler(ctx);
}
function input(id:string,label:string,max:number,paragraph=false,min=1,required=true){return new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setStyle(paragraph?TextInputStyle.Paragraph:TextInputStyle.Short).setRequired(required).setMinLength(min).setMaxLength(max));}
function modForm(i:UserSelectMenuInteraction<'cached'>,key:string,user:User){
  const name=`${key==='untimeout'?'Remove timeout':key[0].toUpperCase()+key.slice(1)}: ${user.username}`.slice(0,45);
  const m=new ModalBuilder().setCustomId(staffId('form',key,i.user.id,user.id)).setTitle(name).addComponents(input('reason','Reason for this action',400,true));
  if(key==='timeout')m.addComponents(input('duration','Duration (10m, 2h, 7d, 28d)',12));
  if(key==='kick'||key==='ban')m.addComponents(input('confirm',`Type ${key.toUpperCase()} to confirm`,4));
  return m;
}
export async function handleStaff(i:StaffInteraction){
  const route=parseStaffId(i.customId,i.user.id);if(!route)throw new UserError('Open your own /staff terminal.');
  const a=await access(i),{kind,key}=route;
  if(i.isStringSelectMenu()&&kind==='nav'){
    const page=i.values[0] as StaffPage;if(!staffPages.includes(page))throw new UserError('Unknown module.');
    await i.update(payload(i,a,page));return;
  }
  if(i.isButton()&&kind==='pick'){
    demand(a,key);
    const row=new ActionRowBuilder<UserSelectMenuBuilder>().addComponents(new UserSelectMenuBuilder().setCustomId(staffId('target',key,i.user.id)).setPlaceholder('Select the member').setMinValues(1).setMaxValues(1));
    await i.reply({embeds:[sectionEmbed('Staff / Select member',key.toUpperCase(),'Choose the member for this action.')],components:[row],flags:MessageFlags.Ephemeral});return;
  }
  if(i.isUserSelectMenu()&&kind==='target'){
    demand(a,key);const user=i.users.get(i.values[0]);if(!user)throw new UserError('Choose a valid member.');
    if(key==='warnings'||key==='cases'){await execute(i,'mod',key,{user});return;}
    if(user.id===i.user.id||user.id===i.guild.ownerId||user.id===i.client.user.id)throw new UserError('You cannot moderate this member.');
    await i.showModal(modForm(i,key,user));return;
  }
  if(i.isButton()&&kind==='quick'){
    demand(a,key);
    if(key==='ticket-options'){await openTicketOptions(i);return;}
    if(key==='close'){await checkTicketClose(i.channelId,i.member);await i.showModal(ticketCloseModal(i.channelId));return;}
    if(key==='transcript'){await i.showModal(new ModalBuilder().setCustomId(staffId('form','transcript',i.user.id)).setTitle('Retrieve private transcript').addComponents(input('number','Ticket number',10)));return;}
    if(key==='create'){await i.showModal(new ModalBuilder().setCustomId(staffId('form','create',i.user.id)).setTitle('Create giveaway in this channel').addComponents(input('prize','Prize',200),input('duration','Duration (30m, 2h, 1d)',12),input('winners','Number of winners (1–20)',2,false,1,false)));return;}
    if(key==='claim'||key==='release'||key==='history'){await execute(i,'ticket',key);return;}
    if(key==='status'||key==='incidents'){await execute(i,'security',key);return;}
    if(key==='giveaways'){await execute(i,'giveaway','list');return;}
    if(key==='dashboard'||key==='web'){await execute(i,'admin',key);return;}
  }
  if(i.isModalSubmit()&&kind==='form'){
    demand(a,key);
    if(key==='transcript'){
      const raw=i.fields.getTextInputValue('number').trim(),number=Number(raw);
      if(!/^\d{1,10}$/.test(raw)||number<1||number>2147483647)throw new UserError('Enter a valid ticket number.');
      await execute(i,'ticket','inspect',{number});return;
    }
    if(key==='create'){
      const prize=i.fields.getTextInputValue('prize').trim(),duration=i.fields.getTextInputValue('duration').trim(),raw=i.fields.getTextInputValue('winners').trim(),winners=raw?Number(raw):1;
      if(!prize||!duration||!Number.isInteger(winners)||winners<1||winners>20)throw new UserError('Enter a prize, duration and 1–20 winners.');
      await execute(i,'giveaway','create',{prize,duration,winners});return;
    }
    if(!route.target)throw new UserError('Choose a member again.');
    if((key==='ban'||key==='kick')&&i.fields.getTextInputValue('confirm').trim().toUpperCase()!==key.toUpperCase())throw new UserError('Action cancelled: confirmation did not match.');
    const reason=i.fields.getTextInputValue('reason').trim();if(!reason)throw new UserError('Enter a reason.');
    const user=await i.client.users.fetch(route.target).catch(()=>null);if(!user)throw new UserError('Member not found.');
    const values:Record<string,string|number|User>={user,reason};
    if(key==='timeout'){const minutes=timeoutMinutes(i.fields.getTextInputValue('duration'));if(minutes===null)throw new UserError('Use 1m to 28d, e.g. 10m, 2h or 7d.');values.minutes=minutes;}
    await execute(i,'mod',key,values);return;
  }
  throw new UserError('Invalid staff action. Open /staff again.');
}
