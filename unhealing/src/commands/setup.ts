import {randomUUID} from 'node:crypto';
import {ActionRowBuilder,ButtonBuilder,ButtonStyle,ChannelType,MessageFlags,PermissionFlagsBits as P,ApplicationIntegrationType,InteractionContextType,SlashCommandBuilder,StringSelectMenuBuilder,type ButtonInteraction,type ChatInputCommandInteraction,type StringSelectMenuInteraction,type Guild,type TextChannel,type OverwriteResolvable,type MessageCreateOptions} from 'discord.js';
import {prisma} from '../db.js';
import {invalidate,parseSettings,welcomeSchema,ticketsSchema} from '../config/settings.js';
import {embed} from '../theme.js';
import {UserError} from '../utils/errors.js';
import {verifyRow,ticketPanelRow,privateTranscriptChannel} from '../services/community.js';
import {activeTicketChoices,parseTicketChoices} from '../services/ticket-options.js';
import {rememberTicketPanel} from '../services/ticket-controls.js';
import {layout,defaults,isTemplate,moduleIds,newRoles,selectModules,templateIds,type Template,type ModuleId} from '../services/setup-core.js';
import {log} from '../utils/logger.js';
type Component=ButtonInteraction<'cached'>|StringSelectMenuInteraction<'cached'>;
type Ix=ChatInputCommandInteraction<'cached'>|Component;
type Plan={id:string;guild:string;owner:string;expires:number;template:Template;modules:ModuleId[];staff:string|null;style:'classic'|'night-drive'|'cat-meme';choices:string[]|null;auto:boolean;reviewed:boolean;busy:boolean};
const plans=new Map<string,Plan>();
const flags=MessageFlags.Ephemeral;
const required=[P.ManageChannels,P.ManageRoles,P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.EmbedLinks,P.AttachFiles];
const pretty=(x:string)=>x.charAt(0).toUpperCase()+x.slice(1);
function owner(i:Ix){if(i.user.id!==i.guild.ownerId)throw new UserError('Only the server owner can use the server builder.');}
export function buildSetupCommand(){return new SlashCommandBuilder().setName('setup').setDescription('Preview and safely build server modules').setIntegrationTypes(ApplicationIntegrationType.GuildInstall).setContexts(InteractionContextType.Guild).setDefaultMemberPermissions(P.Administrator)
 .addStringOption(o=>o.setName('template').setDescription('Starting layout').addChoices(...templateIds.map(value=>({name:pretty(value),value}))))
 .addRoleOption(o=>o.setName('staff_role').setDescription('Existing trusted staff role; otherwise create a new empty role'))
 .addStringOption(o=>o.setName('welcome_style').setDescription('Welcome design').addChoices({name:'Classic',value:'classic'},{name:'Night drive',value:'night-drive'},{name:'Cat meme',value:'cat-meme'}))
 .addStringOption(o=>o.setName('ticket_choices').setDescription('Custom comma-separated ticket departments, 1-10').setMaxLength(1000))
 .addBooleanOption(o=>o.setName('autorole').setDescription('Assign Member to new joins; ignored with verification'));}
function auto(p:Plan){return p.auto&&!p.modules.includes('verification');}
function screen(p:Plan,notice='Select modules, then preview. Expires after 10 minutes.'){
 const cats=layout(p.modules),roles=newRoles(p.modules,!!p.staff,auto(p));
 const summary=cats.map(c=>'**'+c.name+'**'+(c.private?' (private)':'')+'\n'+(c.channels.map(ch=>ch.voice?'VC '+ch.name:'#'+ch.name).join(' · ')||'New ticket category')).join('\n\n');
 const e=embed(p.reviewed?'Confirm server setup':'Server setup',('Template: '+pretty(p.template)+' · '+p.modules.length+' modules\n\n'+(summary||'No modules selected.')+'\n\nNew roles: '+(roles.join(', ')||'None')+(p.staff?'\nStaff role: <@&'+p.staff+'>':'')+'\nWelcome style: '+p.style+' · Autorole: '+(auto(p)?'requested':'off')+'\n'+(p.modules.includes('verification')?'Verification grants a role; does not restrict existing channels.\n':'')+'Existing channels and roles are never edited. Staff roles are never assigned automatically.\n\n'+notice).slice(0,4096));
 const presets=new StringSelectMenuBuilder().setCustomId('ohsetup:template:'+p.id).setPlaceholder('Choose a template').addOptions(templateIds.map(value=>({label:pretty(value),value,default:p.template===value})));
 const mods=new StringSelectMenuBuilder().setCustomId('ohsetup:modules:'+p.id).setPlaceholder('Select modules').setMinValues(0).setMaxValues(moduleIds.length).addOptions(moduleIds.map(value=>({label:pretty(value),value,default:p.modules.includes(value)})));
 const buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('ohsetup:preview:'+p.id).setLabel('Preview').setStyle(ButtonStyle.Primary).setDisabled(!p.modules.length),new ButtonBuilder().setCustomId('ohsetup:apply:'+p.id).setLabel('Confirm & create').setStyle(ButtonStyle.Success).setDisabled(!p.reviewed),new ButtonBuilder().setCustomId('ohsetup:cancel:'+p.id).setLabel('Cancel').setStyle(ButtonStyle.Secondary));
 return {embeds:[e],components:[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(presets),new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(mods),buttons],allowedMentions:{parse:[] as never[]}};
}
export async function openSetup(i:ChatInputCommandInteraction<'cached'>){owner(i);const t=i.options.getString('template')??'overhype';if(!isTemplate(t))throw new UserError('Unknown template.');const raw=i.options.getString('ticket_choices'),choices=raw===null?null:parseTicketChoices(raw);if(raw!==null&&!choices)throw new UserError('Enter 1–10 distinct ticket departments.');const style=i.options.getString('welcome_style')??'classic';if(!['classic','night-drive','cat-meme'].includes(style))throw new UserError('Unknown welcome style.');
 for(const [key,p] of plans)if(!p.busy&&(p.expires<=Date.now()||p.guild===i.guildId))plans.delete(key);
 const p:Plan={id:randomUUID(),guild:i.guildId,owner:i.user.id,expires:Date.now()+600000,template:t,modules:defaults(t),staff:i.options.getRole('staff_role')?.id??null,style:style as Plan['style'],choices,auto:i.options.getBoolean('autorole')??false,reviewed:false,busy:false};plans.set(p.id,p);await i.reply({...screen(p),flags});}
function read(i:Component){owner(i);const [,action,id,extra]=i.customId.split(':');const p=id?plans.get(id):null;if(extra||!p||p.guild!==i.guildId||p.owner!==i.user.id||p.expires<=Date.now()||p.busy)throw new UserError('This setup is expired or busy. Use /setup again.');return {p,action};}
async function inspect(g:Guild,p:Plan){const [channels,roles,me,row]=await Promise.all([g.channels.fetch(),g.roles.fetch(),g.members.fetchMe(),prisma.guildConfig.findUnique({where:{guildId:g.id}})]);const s=parseSettings(row),cats=layout(p.modules),names=newRoles(p.modules,!!p.staff,auto(p)),errors:string[]=[],preserved:string[]=[];
 if(!me.permissions.has(required))errors.push('Bot needs Manage Channels, Manage Roles, View Channel, Send Messages, Read Message History, Embed Links and Attach Files.');
 if(p.staff){const r=roles.get(p.staff);if(!r||r.id===g.id||r.managed||r.position>=me.roles.highest.position)errors.push('Choose a trusted staff role below the bot, not @everyone.');}
 for(const c of cats)if(channels.some(x=>x?.name.toLowerCase()===c.name.toLowerCase()))errors.push('Category exists: '+c.name+' (deselect this module).');
 for(const n of names)if(roles.some(r=>r.name.toLowerCase()===n.toLowerCase()))errors.push('Role exists: '+n+' (deselect the relevant module or select an existing staff role).');
 if(channels.size+cats.length+cats.reduce((n,c)=>n+c.channels.length,0)>500)errors.push('Channel limit would be exceeded.');if(roles.size+names.length>250)errors.push('Role limit would be exceeded.');
 if(p.modules.includes('tickets')&&(s.tickets.staffRoleId||s.tickets.categoryId||s.tickets.transcriptChannelId||s.tickets.panelRefs.length))errors.push('Tickets already configured; deselect Tickets to preserve them.');
 if(p.modules.includes('verification')&&(s.welcome.verificationRoleId||s.welcome.autoroleId))errors.push('Membership already configured; deselect Verification.');
 if(s.welcome.enabled||s.welcome.channelId)preserved.push('welcome');if(s.welcome.autoroleId||s.welcome.verificationRoleId)preserved.push('membership');if(s.welcome.announcementChannelId)preserved.push('announcements');if(s.modLogChannel||s.secLogChannel||s.logChannel)preserved.push('existing log destinations');
 return {cats,names,me,errors,preserved};}
export async function handleSetup(i:Component){const {p,action}=read(i);
 if(i.isStringSelectMenu()){if(action==='template'){const t=i.values[0]??'';if(!isTemplate(t))throw new UserError('Unknown template.');p.template=t;p.modules=defaults(t);}else if(action==='modules'){p.modules=selectModules(i.values);p.template='custom';}else throw new UserError('Invalid control.');p.reviewed=false;await i.update(screen(p));return;}
 if(action==='cancel'){plans.delete(p.id);await i.update({content:'Cancelled. Nothing changed.',embeds:[],components:[]});return;}
 if(action==='preview'){p.busy=true;p.reviewed=false;try{await i.deferUpdate();const v=await inspect(i.guild,p);p.reviewed=p.modules.length>0&&!v.errors.length;await i.editReply(screen(p,(v.errors.length?'Blocked:\n'+v.errors.join('\n'):'Ready. New resources only.')+(v.preserved.length?'\nPreserving '+v.preserved.join(', '):'')));}finally{p.busy=false;}return;}
 if(action!=='apply'||!p.reviewed)throw new UserError('Preview the setup before confirming.');p.busy=true;plans.delete(p.id);
 await i.deferUpdate();await i.editReply({content:'Creating selected modules…',embeds:[],components:[]});
 const lock='overhype:setup:'+i.guildId,created:string[]=[],posted:string[]=[];let locked=false,configured=false;
 try{
  const claim=await prisma.processedEvent.createMany({data:[{key:lock}],skipDuplicates:true});if(!claim.count)throw new UserError('Another setup is running (or a stale lock exists).');locked=true;
  const g=i.guild,v=await inspect(g,p);if(v.errors.length)throw new UserError(v.errors.join('\n'));const reason='Overhype setup approved by '+i.user.id;
  const rids=new Map<string,string>();for(const name of v.names){const r=await g.roles.create({name,permissions:[],mentionable:false,reason});rids.set(name,r.id);created.push('Role '+name);}
  const staff=p.staff??rids.get('Overhype Staff'),member=rids.get('Overhype Member');const cats=new Map<string,string>(),text=new Map<string,TextChannel>();
  const allow=[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.EmbedLinks,P.AttachFiles];
  for(const c of v.cats){
   const ow:OverwriteResolvable[]=[{id:v.me.id,allow},...(c.private?[{id:g.id,deny:[P.ViewChannel]},...(staff?[{id:staff,allow}]:[])]:[])];
   const parent=await g.channels.create({name:c.name,type:ChannelType.GuildCategory,permissionOverwrites:ow,reason});cats.set(c.name,parent.id);created.push('Category '+c.name);
   for(const ch of c.channels){const perms:OverwriteResolvable[]=ch.readOnly&&!c.private?[{id:g.id,deny:[P.SendMessages,P.CreatePublicThreads,P.CreatePrivateThreads,P.SendMessagesInThreads]},{id:v.me.id,allow},...(staff?[{id:staff,allow}]:[])]:ow;
    if(ch.voice)await g.channels.create({name:ch.name,type:ChannelType.GuildVoice,parent:parent.id,permissionOverwrites:perms,reason});else{const channel=await g.channels.create({name:ch.name,type:ChannelType.GuildText,parent:parent.id,permissionOverwrites:perms,reason});text.set(ch.name,channel);}created.push((ch.voice?'VC ':'#')+ch.name);}
  }
  const id=(n:string)=>text.get(n)?.id;
  if(p.modules.includes('tickets')&&(!staff||!privateTranscriptChannel(g,id('ticket-transcripts')??null,staff)))throw new UserError('Private transcript permissions did not pass validation.');
  const saved=await prisma.$transaction(async tx=>{const row=await tx.guildConfig.findUnique({where:{guildId:g.id}}),s=parseSettings(row);
   if(p.modules.includes('tickets')&&(s.tickets.staffRoleId||s.tickets.categoryId||s.tickets.transcriptChannelId||s.tickets.panelRefs.length))throw new UserError('Ticket configuration changed during setup. Preserved.');
   if(p.modules.includes('verification')&&(s.welcome.verificationRoleId||s.welcome.autoroleId))throw new UserError('Membership configuration changed during setup. Preserved.');
   const w=welcomeSchema.parse({...s.welcome,...(id('welcome')&&!s.welcome.enabled&&!s.welcome.channelId?{enabled:true,channelId:id('welcome'),cardStyle:p.style}:{}),...(id('announcements')&&!s.welcome.announcementChannelId?{announcementChannelId:id('announcements')}:{}),...(id('verify')&&member?{verificationRoleId:member}:{}),...(auto(p)&&member&&!s.welcome.autoroleId&&!s.welcome.verificationRoleId?{autoroleId:member}:{})});
   const t=ticketsSchema.parse({...s.tickets,...(p.modules.includes('tickets')?{categoryId:cats.get('OVERHYPE / TICKETS'),staffRoleId:staff,transcriptChannelId:id('ticket-transcripts'),transcripts:true,...(p.choices?{choices:p.choices,disabledChoices:[]}: {})}:{})});
   const data={welcome:w,tickets:t,modLogChannel:s.modLogChannel??id('moderation-logs')??null,secLogChannel:s.secLogChannel??id('security-logs')??null,logChannel:s.logChannel??id('ticket-logs')??null};await tx.guildConfig.upsert({where:{guildId:g.id},create:{guildId:g.id,...data},update:data});return t;},{isolationLevel:'Serializable'});
  configured=true;invalidate(g.id);
  const send=async(n:string,title:string,body:string,components:MessageCreateOptions['components']=[])=>{const ch=text.get(n);if(!ch)return;const result=await ch.send({embeds:[embed(title,body)],components,allowedMentions:{parse:[]}});posted.push('#'+n);return result;};
  await send('rules','Community rules','Respect other members. No harassment, spam or raids. Follow Discord’s Terms of Service and Community Guidelines. Staff can edit these starter rules.');
  await send('server-guide','Start here','Read the rules, check announcements and explore the community. Contact staff if you need help.');
  await send('roles','Community roles','Ask staff about available roles. New roles are unassigned by default.');
  await send('booster-perks','Booster perks','Ask staff about current benefits. The existing booster reward system is unchanged.');
  if(id('verify')&&member)await send('verify','Verify membership','Press below to receive the member role.',[verifyRow()]);
  if(id('open-ticket')){const msg=await send('open-ticket',saved.panelTitle,saved.panelMessage,[ticketPanelRow(activeTicketChoices(saved.choices,saved.disabledChoices))]);if(msg)await rememberTicketPanel(g,msg);}
  await i.editReply({content:'Setup complete. '+created.length+' resources created; '+posted.length+' starter panels posted. Existing channels and roles were not edited. Assign trusted staff roles manually and review access before inviting members.',embeds:[],components:[],allowedMentions:{parse:[]}});
 }catch(e){log.error('Overhype setup stopped',{err:e});await i.editReply({content:('Setup stopped: '+(e instanceof UserError?e.message:'Check bot logs and permissions.')+'\nConfiguration saved: '+(configured?'yes':'no')+'\nCreated: '+(created.join(', ')||'None')+'\nPanels: '+(posted.join(', ')||'None')+'\nPartial resources were kept. Inspect before retrying; no pre-existing resources were deleted.').slice(0,1900),embeds:[],components:[],allowedMentions:{parse:[]}});}finally{if(locked)await prisma.processedEvent.deleteMany({where:{key:lock}}).catch(()=>undefined);}
}
