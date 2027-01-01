import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits as P,
  SlashCommandBuilder, TextInputBuilder, TextInputStyle,
  InteractionContextType, ApplicationIntegrationType, escapeMarkdown,
  type Interaction, type Message, type GuildMember, type TextChannel,
  type ChatInputCommandInteraction, type Role, type Client,
} from 'discord.js';
import type { BoosterRequest, BoosterReward } from '@prisma/client';
import { prisma } from '../db.js';
import { issueBoosterWebGrant, boosterWebOrigin, type WebGrant } from './booster-web-session.js';
import { getTicketSettings } from '../config/settings.js';
import { closeTicket, isTicketStaff } from './ticket-service.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { ACTIVE_REQUEST_STATES, BOOST_TYPES, MAX_IMAGE_BYTES, boostQuantity, makeCode, codeDigest, roleName, roleColor, colorHex, isUnicodeIcon, imageKind } from './booster-core.js';

const NS = 'boost:';
const NO_MENTIONS = { parse: [] as [] };
const EPHEMERAL = MessageFlags.Ephemeral;
const PURPLE = 0x9b59b6;
const subject = 'Booster / Custom Role Request';
const ASSIST_COOLDOWN_MS = 5 * 60_000;
const lastAssist = new Map<string, number>();
const card = (title: string, description: string) => new EmbedBuilder().setTitle(title).setDescription(description).setColor(PURPLE).setFooter({text:'UNHEALING / BOOSTER REWARDS'});
const button = (id:string,label:string,style:ButtonStyle=ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(NS+id).setLabel(label).setStyle(style);
const row = (...buttons:ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const input = (id:string,label:string,placeholder:string,max:number,style:TextInputStyle=TextInputStyle.Short,required=true) => new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(placeholder).setStyle(style).setRequired(required).setMaxLength(max));
const isRetryable = (e:unknown) => ['P2002','P2034'].includes((e as {code?:string})?.code ?? '');

export function buildBoosterCommand() {
  return new SlashCommandBuilder().setName('booster').setDescription('UNHEALING booster rewards')
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall).setContexts(InteractionContextType.Guild)
    .addSubcommand(s=>s.setName('setup').setDescription('Admin: create the private booster reward panel'))
    .addSubcommand(s=>s.setName('codes').setDescription('Recover unused booster reward codes privately'))
    .addSubcommand(s=>s.setName('edit').setDescription('Request an edit to your existing custom role').addRoleOption(o=>o.setName('role').setDescription('Your existing custom booster role').setRequired(true)))
    .addSubcommand(s=>s.setName('repost').setDescription('Staff: restore the saved booster ticket or review message'))
    .addSubcommand(s=>s.setName('retry').setDescription('Owner: recover a review interrupted by a bot restart'));
}

function panelPayload() {
  return {embeds:[card('💎 Your Booster Reward','Thanks for boosting!\n\n**1.** Press **Claim Custom Role**. Your available reward is verified automatically.\n**2.** Choose your role name, color and optional icon in your private ticket.\n**3.** Wait for staff approval.\n\nNeed help? Press **Staff Member Assist** inside your ticket. Already have a code? **Use a Code** is an optional backup.')],
    components:[row(button('claim','Claim Custom Role',ButtonStyle.Success),button('code','Use a Code'))],allowedMentions:NO_MENTIONS};
}

async function setup(i:ChatInputCommandInteraction<'cached'>) {
  if (!i.memberPermissions.has(P.Administrator)) throw new UserError('Only administrators can set up booster rewards.');
  await i.deferReply({flags:EPHEMERAL});
  const guild=i.guild, me=guild.members.me;
  const previous=await prisma.boosterConfig.findUnique({where:{guildId:guild.id}});
  if(previous) {
    const panel=await guild.channels.fetch(previous.panelChannelId).catch(()=>null);
    if(panel?.type===ChannelType.GuildText) {
      const message=await panel.messages.fetch(previous.panelMessageId).catch(()=>null);
      if(message){await message.edit(panelPayload());await i.editReply('Booster rewards panel is ready: '+panel);return;}
      const posted=await panel.send(panelPayload());
      await prisma.boosterConfig.update({where:{guildId:guild.id},data:{panelMessageId:posted.id}});
      await i.editReply('Booster rewards panel restored: '+panel);return;
    }
    throw new UserError('The configured panel channel was deleted. Ask the owner to restore the channel or reset its booster configuration before setup.');
  }
  if(!me?.permissions.has([P.ManageChannels,P.ManageRoles])) throw new UserError('UNHEALING needs Manage Channels and Manage Roles.');
  const staffId=(await getTicketSettings(guild.id)).staffRoleId;
  if(!staffId || staffId===guild.id || !guild.roles.cache.has(staffId)) throw new UserError('Configure your existing ticket staff role first.');
  const boosterRole=guild.roles.premiumSubscriberRole;
  if(!boosterRole) throw new UserError('Discord has not created a Server Booster role yet. Set up again once a member is boosting.');
  if(!guild.systemChannel || guild.systemChannelFlags.has(2) || !guild.systemChannel.permissionsFor(me)?.has(P.ViewChannel)) throw new UserError('Enable server boost notifications in Server Settings → Overview, select a system messages channel, and let UNHEALING view it.');
  const hidden={id:guild.id,deny:[P.ViewChannel]};
  const botAccess={id:me.id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.ManageChannels,P.EmbedLinks,P.AttachFiles]};
  const staffAccess={id:staffId,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.ManageMessages]};
  let categoryId:string|undefined,panelId:string|undefined;
  try {
    const category=await guild.channels.create({name:'💎 BOOSTER REWARDS',type:ChannelType.GuildCategory,permissionOverwrites:[hidden,botAccess,staffAccess],reason:'UNHEALING booster setup'});
    categoryId=category.id;
    const panel=await guild.channels.create({name:'booster-rewards',type:ChannelType.GuildText,parent:category.id,permissionOverwrites:[hidden,botAccess,staffAccess,{id:boosterRole.id,allow:[P.ViewChannel,P.ReadMessageHistory],deny:[P.SendMessages]}],reason:'UNHEALING booster rewards panel'});
    panelId=panel.id;
    const posted=await panel.send(panelPayload());
    await prisma.boosterConfig.create({data:{guildId:guild.id,categoryId,panelChannelId:panel.id,panelMessageId:posted.id}});
    await i.editReply('Booster rewards configured: '+panel+'. Keep boost notifications enabled. New boost notifications will generate codes automatically.');
  } catch(e) {
    // If configuration succeeded, preserve it even if Discord could not deliver the interaction reply.
    const current=await prisma.boosterConfig.findUnique({where:{guildId:guild.id}}).catch(()=>null);
    if(!current || current.panelChannelId!==panelId) {
      if(panelId) await guild.channels.delete(panelId,'Booster setup rollback').catch(()=>undefined);
      if(categoryId) await guild.channels.delete(categoryId,'Booster setup rollback').catch(()=>undefined);
    }
    throw e;
  }
}

/** Real Discord boost system messages only; database uniqueness protects duplicate events/redeploys. */
export async function onBoostMessage(message:Message):Promise<boolean> {
  if(!message.inGuild() || !BOOST_TYPES.has(message.type)) return false;
  if(message.author.bot || message.webhookId || message.channelId!==message.guild.systemChannelId) return true;
  const cfg=await prisma.boosterConfig.findUnique({where:{guildId:message.guildId}});
  if(!cfg) return true;
  const codes:string[]=[];
  for(let ordinal=0;ordinal<boostQuantity(message.content);ordinal++) {
    const code=makeCode();
    const inserted=await prisma.boosterReward.createMany({data:[{guildId:message.guildId,userId:message.author.id,sourceMessageId:message.id,ordinal,codeHash:codeDigest(code)!}],skipDuplicates:true});
    if(inserted.count===1)codes.push(code);
  }
  if(codes.length) {
    const description='Thank you for boosting **'+escapeMarkdown(message.guild.name)+'**!\n\nYour one-time reward '+(codes.length===1?'code:':'codes:')+'\n'+codes.map(c=>'`'+c+'`').join('\n')+'\n\nOpen <#'+cfg.panelChannelId+'> and press **Claim Custom Role**. You can claim without typing a code. The code is a private backup tied to your account.';
    // Batch DMs so every embed stays within Discord length limits.
    try {
      for(let offset=0;offset<codes.length;offset+=20) {
        const batch=codes.slice(offset,offset+20);
        await message.author.send({embeds:[card('💎 Thank you for boosting!',codes.length<=20?description:'Your booster reward codes:\n'+batch.map(c=>'`'+c+'`').join('\n')+'\n\nRedeem in <#'+cfg.panelChannelId+'>. Keep these codes private.')],allowedMentions:NO_MENTIONS});
      }
    } catch { log.warn('Booster reward DM unavailable; member can use /booster codes',{guildId:message.guildId,userId:message.author.id}); }
  }
  return true;
}

async function activeBooster(member:GuildMember) {
  const fresh=await member.guild.members.fetch({user:member.id,force:true});
  if(!fresh.premiumSinceTimestamp)throw new UserError('You must currently be boosting this server to claim or edit a reward.');
  return fresh;
}
async function recover(i:ChatInputCommandInteraction<'cached'>) {
  await i.deferReply({flags:EPHEMERAL});
  await activeBooster(i.member);
  const codes=await prisma.$transaction(async tx=>{
    const rewards=await tx.boosterReward.findMany({where:{guildId:i.guildId,userId:i.user.id,status:'AVAILABLE'},orderBy:{createdAt:'asc'},take:20});
    const issued:string[]=[];
    for(const reward of rewards){
      const code=makeCode();
      const result=await tx.boosterReward.updateMany({where:{id:reward.id,status:'AVAILABLE',codeHash:reward.codeHash},data:{codeHash:codeDigest(code)!}});
      if(result.count===1)issued.push(code);
    }
    return issued;
  });
  await i.editReply({content:codes.length?'Your private unused codes (replaces previous codes):\n'+codes.map(c=>'`'+c+'`').join('\n')+'\nRedeem these from the booster panel.':'No unused booster reward codes were found. If a boost notification was missed, contact staff.',allowedMentions:NO_MENTIONS});
}

async function reserveTicket(member:GuildMember,kind:'NEW'|'EDIT',value:string|null) {
  const guild=member.guild;
  const cfg=await prisma.boosterConfig.findUnique({where:{guildId:guild.id}});
  if(!cfg)throw new UserError('Booster rewards are not configured.');
  const category=await guild.channels.fetch(cfg.categoryId).catch(()=>null);
  const staffId=(await getTicketSettings(guild.id)).staffRoleId,me=guild.members.me;
  if(category?.type!==ChannelType.GuildCategory || !me || !staffId || staffId===guild.id || !guild.roles.cache.has(staffId))throw new UserError('The booster ticket configuration is incomplete. Contact staff.');
  let reserved:{request:BoosterRequest;number:number}|undefined;
  for(let attempt=0;attempt<5;attempt++){
    try {
      reserved=await prisma.$transaction(async tx=>{
        if(await tx.boosterRequest.findFirst({where:{guildId:guild.id,userId:member.id,status:{in:ACTIVE_REQUEST_STATES}}}))throw new UserError('You already have a booster request open. Finish that ticket first.');
        let reward:BoosterReward|null;
        if(kind==='NEW'){
          // Direct claims use the same account-bound, genuine boost reward and reservation as code claims.
          const hash=value===null?null:codeDigest(value);
          if(value!==null&&!hash)throw new UserError('This code is invalid or has already been used.');
          reward=await tx.boosterReward.findFirst({where:{guildId:guild.id,userId:member.id,status:'AVAILABLE',...(hash?{codeHash:hash}:{})},orderBy:[{createdAt:'asc'},{id:'asc'}]});
          if(!reward)throw new UserError(value===null?'No unused booster reward was found for your account. If you recently boosted, contact staff.':'This code is invalid, already used, or belongs to another member.');
          const updated=await tx.boosterReward.updateMany({where:{id:reward.id,guildId:guild.id,userId:member.id,status:'AVAILABLE',codeHash:reward.codeHash},data:{status:'RESERVED'}});
          if(updated.count!==1)throw new UserError('This reward was already claimed or changed. Try again.');
        }else{
          if(value===null)throw new UserError('Choose the role you want to edit.');
          reward=await tx.boosterReward.findFirst({where:{guildId:guild.id,userId:member.id,roleId:value,status:'REDEEMED'}});
          if(!reward || !member.roles.cache.has(value))throw new UserError('That is not a custom booster role owned by you.');
        }
        const last=await tx.ticket.aggregate({where:{guildId:guild.id},_max:{number:true}});
        const ticket=await tx.ticket.create({data:{guildId:guild.id,number:(last._max.number??0)+1,openerId:member.id,subject,openReason:kind==='NEW'?'Verified account-bound booster reward.':'Custom booster role edit request.'}});
        const request=await tx.boosterRequest.create({data:{guildId:guild.id,userId:member.id,rewardId:reward.id,ticketId:ticket.id,kind}});
        return {request,number:ticket.number};
      },{isolationLevel:'Serializable'});
      break;
    }catch(e){if(attempt<4&&isRetryable(e))continue;throw e;}
  }
  if(!reserved)throw new UserError('Could not reserve the booster ticket. Try again.');
  const {request,number}=reserved;
  let channel:TextChannel|undefined;
  try {
    channel=await guild.channels.create({name:'booster-'+String(number).padStart(4,'0'),type:ChannelType.GuildText,parent:category.id,topic:'Booster reward ticket #'+number+' / member '+member.id,permissionOverwrites:[
      {id:guild.id,deny:[P.ViewChannel]},
      {id:member.id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.AttachFiles]},
      {id:me.id,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.ManageChannels,P.EmbedLinks,P.AttachFiles]},
      {id:staffId,allow:[P.ViewChannel,P.SendMessages,P.ReadMessageHistory,P.ManageMessages]},
    ]});
    await prisma.ticket.update({where:{id:request.ticketId},data:{channelId:channel.id}});
    await channel.send({...draftPayload(request),content:'<@'+member.id+'>',allowedMentions:{parse:[],users:[member.id],roles:[]}});
    return channel;
  }catch(e){
    if(channel){try{await channel.delete('Failed booster ticket initialization');}catch{log.warn('Booster ticket setup failed; private ticket retained',{request:request.id});throw new UserError('The request was reserved but ticket setup failed. Contact staff.');}}
    await prisma.$transaction(async tx=>{
      await tx.boosterRequest.delete({where:{id:request.id}});
      await tx.ticket.delete({where:{id:request.ticketId}});
      if(kind==='NEW')await tx.boosterReward.updateMany({where:{id:request.rewardId,status:'RESERVED'},data:{status:'AVAILABLE'}});
    });
    throw e;
  }
}

type RequestWithReward=BoosterRequest & {reward:BoosterReward};
async function requestInChannel(i:Interaction<'cached'>,id:string):Promise<{request:RequestWithReward;channel:TextChannel}> {
  const request=await prisma.boosterRequest.findUnique({where:{id},include:{reward:true}});
  const ticket=request?await prisma.ticket.findUnique({where:{id:request.ticketId}}):null;
  if(!request || request.guildId!==i.guildId || !ticket || ticket.status!=='OPEN' || ticket.channelId!==i.channelId || i.channel?.type!==ChannelType.GuildText)throw new UserError('This is not an open booster ticket.');
  return {request,channel:i.channel};
}
async function requireReviewer(i:Interaction<'cached'>,request:BoosterRequest){
  if(!await isTicketStaff(i.member))throw new UserError('Only configured ticket staff can review custom roles.');
  if(i.user.id===request.userId)throw new UserError('Another staff member must review your request.');
}
function assistButton(request:BoosterRequest){return button('assist:'+request.id,'Staff Member Assist',ButtonStyle.Secondary);}
function draftPayload(request:BoosterRequest){
  const web=!!boosterWebOrigin();
  const intro=request.status==='CHANGES'?'Staff requested a change. You can update your choices below.':request.kind==='NEW'?'Your booster reward is verified.':'Your existing custom role is verified.';
  const description=intro+(web?'\n\n**1.** Open your private role designer.\n**2.** Type your name, choose a color and upload an optional picture.\n**3.** Submit. Staff will receive your request.\n\nNo code, HEX value or image link needed.':'\n\nPress Customize Role to choose your name, color and optional icon. You can upload an icon in this ticket first.')+'\n\nNeed help? Press **Staff Member Assist**.';
  return {embeds:[card('💎 Customize Your Role',description)],components:[row(button('details:'+request.id,web?'Open Role Designer':'Customize Role',ButtonStyle.Primary),assistButton(request)),row(button('fallback:'+request.id,'Use Discord Form',ButtonStyle.Secondary),button('deny:'+request.id+':'+request.revision,'Deny (staff)',ButtonStyle.Danger))],allowedMentions:NO_MENTIONS};
}
function detailsModal(id:string){
  return new ModalBuilder().setCustomId(NS+'form:'+id).setTitle('Customize your role').addComponents(
    input('name','Role name','e.g. Unholy',80),input('color','Role color (optional)','e.g. pink, blue or #A855F7; blank = purple',30,TextInputStyle.Short,false),input('icon','Role icon (optional)','Blank uses your upload; emoji or none also works',40,TextInputStyle.Short,false));
}
function reasonModal(action:'deny'|'changes',id:string,revision:number){
  return new ModalBuilder().setCustomId(NS+action+'form:'+id+':'+revision).setTitle(action==='deny'?'Deny custom role':'Request changes').addComponents(input('reason','Reason','Explain your decision',500,TextInputStyle.Paragraph));
}
function reviewRow(request:BoosterRequest){
  const suffix=':'+request.id+':'+request.revision;
  return row(button('approve'+suffix,'Approve',ButtonStyle.Success),button('deny'+suffix,'Deny',ButtonStyle.Danger),button('changes'+suffix,'Request changes'));
}
async function readIcon(channel:TextChannel,userId:string,value:string):Promise<{kind:string;value:string|null}>{
  const icon=value.trim();
  if(icon.toLowerCase()==='none')return {kind:'none',value:null};
  if(icon && !isUnicodeIcon(icon) && icon.toLowerCase()!=='image')throw new UserError('Leave the icon blank for your uploaded picture, use one emoji, or enter none.');
  if(icon && !channel.guild.features.includes('ROLE_ICONS'))throw new UserError('Role icons are not unlocked on this server. Use none.');
  if(isUnicodeIcon(icon))return {kind:'emoji',value:icon};
  // Only consider image attachments posted by this ticket's requester, never other members' uploads.
  const messages=await channel.messages.fetch({limit:50});
  const attachment=[...messages.values()].filter(m=>m.author.id===userId).flatMap(m=>[...m.attachments.values()]).find(a=>/\.(png|jpe?g|webp)$/i.test(a.name??'') || ['image/png','image/jpeg','image/webp'].includes(a.contentType??''));
  if(!attachment&&!icon)return {kind:'none',value:null};
  if(!channel.guild.features.includes('ROLE_ICONS'))throw new UserError('Role icons are not unlocked on this server. Enter none to continue without one.');
  if(!attachment || attachment.size>MAX_IMAGE_BYTES)throw new UserError('Upload a PNG, JPEG or WebP image no larger than 256 KB to this ticket first.');
  const url=new URL(attachment.url);
  if(url.protocol!=='https:' || !['cdn.discordapp.com','media.discordapp.net'].includes(url.hostname) || !url.pathname.startsWith('/attachments/'))throw new UserError('Only Discord ticket image attachments are accepted.');
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!res.ok || !res.body)throw new UserError('Could not download the uploaded image. Upload it again.');
  const reader=res.body.getReader(),chunks:Buffer[]=[];
  let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;if(value){total+=value.length;if(total>MAX_IMAGE_BYTES)throw new UserError('The image exceeds 256 KB.');chunks.push(Buffer.from(value));}}}finally{await reader.cancel().catch(()=>undefined);}
  const bytes=Buffer.concat(chunks),kind=imageKind(bytes);
  if(!kind)throw new UserError('Only PNG, JPEG and WebP role images are accepted.');
  return {kind,value:bytes.toString('base64')};
}
function reviewPayload(request:BoosterRequest){
  const embed=card('💎 Custom Role / Staff Review','Member: <@'+request.userId+'>\n'+(request.kind==='NEW'?'Code: verified and reserved.':'Existing role edit; no new code used.')).setColor(request.color??PURPLE).addFields(
    {name:'Role name',value:escapeMarkdown(request.name??'Not set')},
    {name:'Role color',value:colorHex(request.color??PURPLE)},
    {name:'Role icon',value:request.iconKind==='emoji'?request.iconValue??'None':request.iconKind==='none'?'None':'Uploaded image'});
  const files:AttachmentBuilder[]=[];
  if(['png','jpeg','webp'].includes(request.iconKind)&&request.iconValue){
    const filename='role-icon.'+request.iconKind;
    files.push(new AttachmentBuilder(Buffer.from(request.iconValue,'base64'),{name:filename}));
    embed.setThumbnail('attachment://'+filename);
  }
  return {embeds:[embed],files,components:[reviewRow(request),row(assistButton(request))],allowedMentions:NO_MENTIONS};
}
// Both Discord and web forms use the same atomic review transition.
async function submitRoleReview(request:BoosterRequest,channel:TextChannel,name:string,color:number,icon:{kind:string;value:string|null}){
  const changed=await prisma.boosterRequest.updateMany({where:{id:request.id,guildId:request.guildId,userId:request.userId,status:{in:['DRAFT','CHANGES']},revision:request.revision},data:{name,color,iconKind:icon.kind,iconValue:icon.value,status:'REVIEW',revision:{increment:1}}});
  if(changed.count!==1)throw new UserError('This request was already submitted.');
  const saved=await prisma.boosterRequest.findUniqueOrThrow({where:{id:request.id}});
  try{await channel.send(reviewPayload(saved));}catch(e){await prisma.boosterRequest.updateMany({where:{id:saved.id,status:'REVIEW',revision:saved.revision},data:{status:'CHANGES'}});throw e;}
  // Notification failures never roll back a saved review or create duplicate roles.
  void notifyStaffReview(saved,channel).catch(()=>log.warn('Booster staff notification failed',{requestId:saved.id}));
}
const DM_REVIEW_PREFIX='boostdm:';
const MAX_STAFF_DMS=25;
async function notifyStaffReview(request:BoosterRequest,channel:TextChannel){
  const guild=channel.guild;
  const staffId=(await getTicketSettings(guild.id)).staffRoleId;
  const staffRole=staffId&&staffId!==guild.id?guild.roles.cache.get(staffId):undefined;
  if(!staffRole){log.warn('Booster review has no configured staff role',{requestId:request.id});return;}
  const me=guild.members.me;
  const canPing=staffRole.mentionable||!!(me&&channel.permissionsFor(me)?.has(P.MentionEveryone));
  await channel.send({content:'<@&'+staffRole.id+'> — A custom booster role is ready for review.',allowedMentions:{parse:[],roles:canPing?[staffRole.id]:[]}}).catch(()=>undefined);
  // Refresh the member cache where feasible; a large server still has the ticket ping fallback.
  if(guild.members.cache.size<guild.memberCount&&guild.memberCount<=5000)await guild.members.fetch({time:8000}).catch(()=>undefined);
  const all=[...staffRole.members.values()].filter(m=>!m.user.bot&&m.id!==request.userId&&channel.permissionsFor(m)?.has(P.ViewChannel));
  const selected=all.slice(0,MAX_STAFF_DMS);
  const latest=await prisma.boosterRequest.findUnique({where:{id:request.id}});
  if(!latest||latest.status!=='REVIEW'||latest.revision!==request.revision)return;
  const payload=reviewPayload(request);
  const dmRow=row(new ButtonBuilder().setCustomId(DM_REVIEW_PREFIX+'approve:'+request.id+':'+request.revision).setLabel('Approve').setStyle(ButtonStyle.Success),new ButtonBuilder().setLabel('Open Ticket / Deny').setStyle(ButtonStyle.Link).setURL('https://discord.com/channels/'+guild.id+'/'+channel.id));
  let delivered=0;
  for(let offset=0;offset<selected.length;offset+=4){
    const results=await Promise.allSettled(selected.slice(offset,offset+4).map(async m=>{
      const fresh=await guild.members.fetch({user:m.id,force:true});
      if(!fresh.roles.cache.has(staffRole.id)||!channel.permissionsFor(fresh)?.has(P.ViewChannel))throw new Error('Reviewer access changed.');
      return fresh.send({content:'UNHEALING • Booster role approval requested in **'+escapeMarkdown(guild.name)+'**.',embeds:payload.embeds,files:payload.files,components:[dmRow],allowedMentions:NO_MENTIONS});
    }));
    delivered+=results.filter(r=>r.status==='fulfilled').length;
  }
  log.info('Booster staff DM delivery',{requestId:request.id,eligible:all.length,attempted:selected.length,delivered});
}
async function webRequest(client:Client,grant:WebGrant){
  if(!client.isReady())throw new UserError('The bot is reconnecting. Try again shortly.');
  const request=await prisma.boosterRequest.findUnique({where:{id:grant.requestId},include:{reward:true}});
  if(!request||request.guildId!==grant.guildId||request.userId!==grant.userId||request.revision!==grant.revision||!['DRAFT','CHANGES'].includes(request.status))throw new UserError('This editor is no longer active. Return to your ticket for a new link.');
  const ticket=await prisma.ticket.findUnique({where:{id:request.ticketId}});
  if(!ticket||ticket.status!=='OPEN'||ticket.guildId!==grant.guildId||ticket.channelId!==grant.channelId)throw new UserError('This ticket is no longer open.');
  if(request.reward.guildId!==request.guildId||request.reward.userId!==request.userId||request.reward.status!==(request.kind==='NEW'?'RESERVED':'REDEEMED'))throw new UserError('This reward is no longer available. Contact staff.');
  const guild=client.guilds.cache.get(grant.guildId);
  if(!guild?.available)throw new UserError('This server is unavailable. Try again later.');
  const channel=await guild.channels.fetch(grant.channelId).catch(()=>null);
  if(channel?.type!==ChannelType.GuildText)throw new UserError('This ticket is no longer available.');
  const member=await guild.members.fetch({user:grant.userId,force:true}).catch(()=>null);
  if(!member?.premiumSinceTimestamp||!channel.permissionsFor(member)?.has(P.ViewChannel))throw new UserError('Only the active booster who owns this ticket can submit.');
  return {request,channel,member};
}
export async function getWebBooster(client:Client,grant:WebGrant){
  const {request,channel,member}=await webRequest(client,grant);
  const icons=channel.guild.features.includes('ROLE_ICONS');
  return {guild:channel.guild.name,member:member.displayName,name:request.name??'',color:colorHex(request.color??PURPLE),icons,existingIcon:icons&&request.iconKind!=='none',iconKind:icons?request.iconKind:'none',iconValue:icons?request.iconValue:null};
}
export async function submitWebBooster(client:Client,grant:WebGrant,data:Record<string,unknown>){
  const {request,channel}=await webRequest(client,grant);
  const name=typeof data.name==='string'?roleName(data.name):null;
  const color=typeof data.color==='string'&&/^#[0-9a-f]{6}$/i.test(data.color)?roleColor(data.color):null;
  if(name===null||color===null)throw new UserError('Choose a valid role name and color. Staff names are reserved.');
  let icon:{kind:string;value:string|null}={kind:'none',value:null};
  if(data.iconMode==='keep'){
    if(request.iconKind!=='none'&&channel.guild.features.includes('ROLE_ICONS'))icon={kind:request.iconKind,value:request.iconValue};
  }else if(data.iconMode==='upload'){
    if(!channel.guild.features.includes('ROLE_ICONS'))throw new UserError('Role icons are not unlocked on this server.');
    if(typeof data.icon!=='string'||data.icon.length>Math.ceil(MAX_IMAGE_BYTES/3)*4||!/^[A-Za-z0-9+/]+={0,2}$/.test(data.icon))throw new UserError('Upload a valid image.');
    const bytes=Buffer.from(data.icon,'base64');
    if(bytes.length>MAX_IMAGE_BYTES||imageKind(bytes)!=='png'||bytes.length<45||bytes.toString('ascii',12,16)!=='IHDR'||bytes.readUInt32BE(16)!==64||bytes.readUInt32BE(20)!==64||bytes.toString('ascii',bytes.length-8,bytes.length-4)!=='IEND')throw new UserError('Please reselect the picture. The editor must produce a valid 64 × 64 PNG.');
    icon={kind:'png',value:bytes.toString('base64')};
  }else if(data.iconMode!=='none')throw new UserError('Choose an image or continue without an icon.');
  await submitRoleReview(request,channel,name,color,icon);
}
// DM approvals are deliberately routed separately from guild-only interactions.
export async function handleBoosterDMReview(i:Interaction){
  if(!i.isButton()||i.inGuild()||!i.customId.startsWith(DM_REVIEW_PREFIX))return;
  await i.deferReply();
  try{
    const [,action,id,revision]=i.customId.split(':');
    if(action!=='approve'||!id||!revision)throw new UserError('Invalid approval button.');
    const request=await prisma.boosterRequest.findUnique({where:{id},include:{reward:true}});
    if(!request||request.status!=='REVIEW'||String(request.revision)!==revision)throw new UserError('This request was already handled or revised.');
    if(i.user.id===request.userId)throw new UserError('Another staff member must review your request.');
    const guild=i.client.guilds.cache.get(request.guildId);
    if(!guild?.available)throw new UserError('The server is not available.');
    const staffId=(await getTicketSettings(guild.id)).staffRoleId;
    const staff=await guild.members.fetch({user:i.user.id,force:true}).catch(()=>null);
    if(!staff||!staffId||staffId===guild.id||!staff.roles.cache.has(staffId)||!await isTicketStaff(staff))throw new UserError('Only currently configured ticket staff can approve from DMs.');
    const ticket=await prisma.ticket.findUnique({where:{id:request.ticketId}});
    if(!ticket||ticket.guildId!==guild.id||ticket.status!=='OPEN'||!ticket.channelId)throw new UserError('The ticket is no longer open.');
    const channel=await guild.channels.fetch(ticket.channelId).catch(()=>null);
    if(channel?.type!==ChannelType.GuildText||!channel.permissionsFor(staff)?.has(P.ViewChannel))throw new UserError('You no longer have access to this ticket.');
    const role=await approve(request,channel,staff);
    const closed=await finish(channel,staff,request.id,'APPROVED','Custom role approved by staff: '+role.name);
    await i.editReply({content:'Approved and assigned **'+escapeMarkdown(role.name)+'**. '+(closed?'Ticket closed and transcript saved.':'Decision saved. Use Finalize ticket in the server.'),allowedMentions:NO_MENTIONS});
    await i.message.edit({components:[row(new ButtonBuilder().setLabel('Approved').setCustomId(DM_REVIEW_PREFIX+'done:'+request.id).setStyle(ButtonStyle.Success).setDisabled(true))]}).catch(()=>undefined);
  }catch(e){
    if(!(e instanceof UserError))log.warn('Booster DM approval failed');
    await i.editReply({content:e instanceof UserError?e.message:'Approval failed. Open the ticket and try again or contact the owner.',allowedMentions:NO_MENTIONS});
  }
}
function safeRole(role:Role){return role.editable && !role.managed && role.id!==role.guild.id && role.permissions.bitfield===0n;}

async function approve(request:RequestWithReward,channel:TextChannel,reviewer:GuildMember){
  if(request.status!=='REVIEW'||request.name===null||request.color===null)throw new UserError('This request is not ready for review.');
  const claimed=await prisma.boosterRequest.updateMany({where:{id:request.id,status:'REVIEW',revision:request.revision},data:{status:'PROCESSING',reviewedBy:reviewer.id}});
  if(claimed.count!==1)throw new UserError('Another staff member already handled this request.');
  const guild=channel.guild;
  try{
    const member=await guild.members.fetch({user:request.userId,force:true});
    await activeBooster(member);
    if(!guild.members.me?.permissions.has(P.ManageRoles))throw new UserError('UNHEALING needs Manage Roles.');
    if(request.iconKind!=='none'&&!guild.features.includes('ROLE_ICONS'))throw new UserError('Custom role icons are no longer unlocked. Request changes to remove the icon.');
    const image=['png','jpeg','webp'].includes(request.iconKind)&&request.iconValue?Buffer.from(request.iconValue,'base64'):null;
    const iconProps=guild.features.includes('ROLE_ICONS')?{icon:image,unicodeEmoji:request.iconKind==='emoji'?request.iconValue:null}:{};
    const roleOptions={name:request.name,color:request.color,permissions:[],hoist:false,mentionable:false,...iconProps,reason:'UNHEALING approved booster request '+request.id};
    const reward=await prisma.boosterReward.findUniqueOrThrow({where:{id:request.rewardId}});
    if(reward.guildId!==guild.id||reward.userId!==member.id||reward.status!==(request.kind==='NEW'?'RESERVED':'REDEEMED'))throw new UserError('The reward status changed. Contact the owner.');
    let role=reward.roleId?await guild.roles.fetch(reward.roleId,{force:true}).catch(()=>null):null;
    if(reward.roleId&&!role)throw new UserError('The recorded custom role is missing or could not be fetched. Contact the owner; no duplicate role was created.');
    if(request.kind==='EDIT'&&(!role||!member.roles.cache.has(role.id)))throw new UserError('The original custom role is no longer assigned to this member.');
    if(role){
      if(!safeRole(role)||role.members.some(m=>m.id!==member.id))throw new UserError('The tracked role is not a private cosmetic role or is above the bot. Staff must resolve it manually.');
      role=await role.edit(roleOptions);
    }else{
      role=await guild.roles.create(roleOptions);
      try{await prisma.boosterReward.update({where:{id:reward.id},data:{roleId:role.id}});}catch(e){await role.delete('Booster reward database write failed').catch(()=>undefined);throw e;}
    }
    if(!member.roles.cache.has(role.id))await member.roles.add(role,'UNHEALING custom booster reward');
    await prisma.$transaction(async tx=>{
      await tx.boosterReward.update({where:{id:reward.id},data:{status:'REDEEMED',roleId:role!.id}});
      await tx.boosterRequest.update({where:{id:request.id},data:{status:'APPROVED',reviewedBy:reviewer.id,reviewReason:'Approved by staff.'}});
    });
    await member.send({embeds:[card('💎 Custom role approved','Your custom role **'+escapeMarkdown(role.name)+'** has been '+(request.kind==='EDIT'?'updated':'created and assigned')+' in '+escapeMarkdown(guild.name)+'.')],allowedMentions:NO_MENTIONS}).catch(()=>undefined);
    return role;
  }catch(e){await prisma.boosterRequest.updateMany({where:{id:request.id,status:'PROCESSING'},data:{status:'REVIEW'}}).catch(()=>undefined);throw e;}
}

async function deny(request:RequestWithReward,channel:TextChannel,reviewer:GuildMember,reason:string){
  const claimed=await prisma.boosterRequest.updateMany({where:{id:request.id,status:request.status,revision:request.revision},data:{status:'PROCESSING',reviewedBy:reviewer.id}});
  if(claimed.count!==1)throw new UserError('Another staff member already handled this request.');
  try{
    if(request.kind==='NEW'&&request.reward.roleId){
      // A previous approval attempt may have created a role before failing. Only delete the tracked cosmetic role.
      const role=await channel.guild.roles.fetch(request.reward.roleId,{force:true});
      if(role){if(!safeRole(role)||role.members.some(m=>m.id!==request.userId))throw new UserError('A tracked role needs manual resolution before denial.');await role.delete('Booster request denied after partial approval');}
      await prisma.boosterReward.update({where:{id:request.rewardId},data:{roleId:null}});
    }
    await prisma.$transaction(async tx=>{
      if(request.kind==='NEW')await tx.boosterReward.updateMany({where:{id:request.rewardId,status:'RESERVED'},data:{status:'DENIED'}});
      await tx.boosterRequest.update({where:{id:request.id},data:{status:'DENIED',reviewedBy:reviewer.id,reviewReason:reason}});
    });
  }catch(e){await prisma.boosterRequest.updateMany({where:{id:request.id,status:'PROCESSING'},data:{status:request.status}}).catch(()=>undefined);throw e;}
}
async function finish(channel:TextChannel,staff:GuildMember,id:string,status:'APPROVED'|'DENIED',reason:string){
  await channel.send({embeds:[card(status==='APPROVED'?'✓ Custom role approved':'✕ Custom role denied',reason)],allowedMentions:NO_MENTIONS}).catch(()=>undefined);
  try{await closeTicket(channel,staff,reason);return true;}catch{
    await channel.send({content:'Decision saved. Ticket transcript/closure could not complete; staff can retry below.',components:[row(button('finalize:'+id,'Finalize ticket',ButtonStyle.Primary))],allowedMentions:NO_MENTIONS}).catch(()=>undefined);
    return false;
  }
}

export async function handleBoosterInteraction(i:Interaction<'cached'>){
  if(i.isChatInputCommand()){
    const action=i.options.getSubcommand();
    if(action==='setup'){await setup(i);return;}
    if(action==='codes'){await recover(i);return;}
    if(action==='repost'){
      await i.deferReply({flags:EPHEMERAL});
      // Reposting does not approve anything. Staff may restore their own card,
      // but requireReviewer still prevents self-approval/denial/revisions.
      if(!await isTicketStaff(i.member))throw new UserError('Only ticket staff can restore a booster review message.');
      const channel=i.channel;
      if(channel?.type!==ChannelType.GuildText)throw new UserError('Run this command inside an open booster ticket.');
      const ticket=await prisma.ticket.findFirst({where:{guildId:i.guildId,channelId:channel.id,status:'OPEN'}});
      const request=ticket?await prisma.boosterRequest.findUnique({where:{ticketId:ticket.id}}):null;
      if(!request||request.guildId!==i.guildId)throw new UserError('This is not an open booster ticket.');
      if(request.status==='REVIEW')await channel.send(reviewPayload(request));
      else if(['DRAFT','CHANGES'].includes(request.status))await channel.send(draftPayload(request));
      else throw new UserError('Only open draft or review requests can be reposted. For interrupted processing, the owner can use /booster retry when eligible.');
      await i.editReply('Booster ticket panel restored. Your original request and reward are unchanged.');return;
    }
    if(action==='retry'){
      if(i.user.id!==i.guild.ownerId)throw new UserError('Only the server owner may recover an interrupted approval.');
      await i.deferReply({flags:EPHEMERAL});
      const ticket=await prisma.ticket.findFirst({where:{guildId:i.guildId,channelId:i.channelId,status:'OPEN'}});
      const request=ticket?await prisma.boosterRequest.findUnique({where:{ticketId:ticket.id}}):null;
      if(!request||request.status!=='PROCESSING'||Date.now()-request.updatedAt.getTime()<15*60_000||i.channel?.type!==ChannelType.GuildText)throw new UserError('Use this only in a booster ticket whose review was interrupted at least 15 minutes ago.');
      const next=request.name!==null&&request.color!==null?'REVIEW':'DRAFT';
      const result=await prisma.boosterRequest.updateMany({where:{id:request.id,status:'PROCESSING',updatedAt:request.updatedAt},data:{status:next,revision:{increment:1}}});
      if(result.count!==1)throw new UserError('The request changed. Check its current status.');
      const saved=await prisma.boosterRequest.findUniqueOrThrow({where:{id:request.id}});
      if(next==='REVIEW')await i.channel.send(reviewPayload(saved));
      else await i.channel.send(draftPayload(saved));
      await i.editReply('Review recovered. Inspect any existing cosmetic role before approving again.');return;
    }
    if(action==='edit'){
      await i.deferReply({flags:EPHEMERAL});
      const member=await activeBooster(i.member);
      const channel=await reserveTicket(member,'EDIT',i.options.getRole('role',true).id);
      await i.editReply({content:'Your private role edit ticket is ready: '+channel,allowedMentions:NO_MENTIONS});return;
    }
  }
  if(i.isButton()&&(i.customId===NS+'claim'||i.customId===NS+'code')){
    const cfg=await prisma.boosterConfig.findUnique({where:{guildId:i.guildId}});
    if(!cfg||cfg.panelChannelId!==i.channelId||cfg.panelMessageId!==i.message.id)throw new UserError('Use the active booster rewards panel.');
    if(!i.member.premiumSinceTimestamp)throw new UserError('Only active server boosters can claim a reward.');
    if(i.customId===NS+'code'){
      await i.showModal(new ModalBuilder().setCustomId(NS+'redeem').setTitle('Redeem booster reward').addComponents(input('code','Your one-time DM code','UNH-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX',64)));return;
    }
    await i.deferReply({flags:EPHEMERAL});
    const member=await activeBooster(i.member);
    const channel=await reserveTicket(member,'NEW',null);
    await i.editReply({content:'Your reward is verified! Open your private ticket: '+channel,allowedMentions:NO_MENTIONS});return;
  }
  if(i.isStringSelectMenu()&&i.customId===NS+'panel'){
    const cfg=await prisma.boosterConfig.findUnique({where:{guildId:i.guildId}});
    if(!cfg||cfg.panelChannelId!==i.channelId||cfg.panelMessageId!==i.message.id||i.values[0]!=='custom-role')throw new UserError('Use the active booster rewards panel.');
    if(!i.member.premiumSinceTimestamp)throw new UserError('Only active server boosters can redeem a code.');
    await i.showModal(new ModalBuilder().setCustomId(NS+'redeem').setTitle('Redeem booster reward').addComponents(input('code','Your one-time DM code','UNH-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX',64)));return;
  }
  if(i.isModalSubmit()&&i.customId===NS+'redeem'){
    await i.deferReply({flags:EPHEMERAL});
    const member=await activeBooster(i.member);
    const channel=await reserveTicket(member,'NEW',i.fields.getTextInputValue('code'));
    await i.editReply({content:'Code verified. Your private ticket is ready: '+channel,allowedMentions:NO_MENTIONS});return;
  }
  if(!i.isButton()&&!i.isModalSubmit())return;
  const [,action,id,revision]=i.customId.split(':');
  const {request,channel}=await requestInChannel(i,id??'');
  if(action==='assist'&&i.isButton()){
    if(request.userId!==i.user.id||!['DRAFT','CHANGES','REVIEW'].includes(request.status))throw new UserError('Only the requester can ask for help in their active booster ticket.');
    await i.deferReply({flags:EPHEMERAL});
    const now=Date.now();
    for(const [key,at] of lastAssist)if(now-at>=ASSIST_COOLDOWN_MS)lastAssist.delete(key);
    if(lastAssist.has(request.id))throw new UserError('Staff assistance was already requested recently. Please wait for a staff member (5 minute cooldown).');
    // Reserve before awaiting additional work, preventing concurrent button presses from spamming staff.
    lastAssist.set(request.id,now);
    try{
      const staffId=(await getTicketSettings(channel.guild.id)).staffRoleId;
      const role=staffId&&staffId!==channel.guild.id?channel.guild.roles.cache.get(staffId):undefined;
      if(!role)throw new UserError('The ticket staff role is not configured. Contact a server administrator.');
      const me=channel.guild.members.me;
      const canPing=role.mentionable||!!(me&&channel.permissionsFor(me)?.has(P.MentionEveryone));
      await channel.send({content:'<@&'+role.id+'> — <@'+request.userId+'> requested **Staff Member Assist**. Please help them with their custom role.',allowedMentions:{parse:[],roles:canPing?[role.id]:[],users:[]}});
      await i.editReply(canPing?'Staff notified! Please wait in this ticket.':'Help request posted. The staff role cannot be pinged with the current bot permissions; an admin may need to enable it.').catch(()=>undefined);
    }catch(e){lastAssist.delete(request.id);throw e;}
    return;
  }
  if(action==='details'||action==='fallback'||action==='form'){
    if(request.userId!==i.user.id || !['DRAFT','CHANGES'].includes(request.status))throw new UserError('Only the requester can customize a draft or requested revision.');
    if(i.isButton()){
      if(action==='fallback'||!boosterWebOrigin()){await i.showModal(detailsModal(request.id));return;}
      await i.deferReply({flags:EPHEMERAL});
      await activeBooster(i.member);
      const url=issueBoosterWebGrant({requestId:request.id,guildId:request.guildId,userId:request.userId,channelId:channel.id,revision:request.revision});
      if(!url)throw new UserError('The web designer is unavailable. Use the Discord Form button.');
      await i.editReply({content:'Your private role designer is ready. The link expires in 15 minutes. Do not share it.',components:[row(new ButtonBuilder().setLabel('Open Role Designer').setStyle(ButtonStyle.Link).setURL(url))],allowedMentions:NO_MENTIONS});return;
    }
    if(!i.isModalSubmit())return;
    await i.deferReply({flags:EPHEMERAL});
    const optional=(id:string)=>i.fields.fields.has(id)?i.fields.getTextInputValue(id):'';
    const name=roleName(i.fields.getTextInputValue('name')),color=roleColor(optional('color').trim()||'purple');
    if(name===null||color===null)throw new UserError('Enter a valid role name and a six-digit HEX or common color name. Staff names are reserved.');
    const icon=await readIcon(channel,i.user.id,optional('icon'));
    await submitRoleReview(request,channel,name,color,icon);
    await i.editReply('Request submitted. Staff will review it here.');return;
  }
  await requireReviewer(i,request);
  if(action==='finalize'&&i.isButton()){
    if(request.status!=='APPROVED'&&request.status!=='DENIED')throw new UserError('The request has not been decided.');
    await i.deferReply({flags:EPHEMERAL});
    const closed=await finish(channel,i.member,request.id,request.status,request.status==='APPROVED'?'Custom role approved by staff.':'Custom role denied: '+(request.reviewReason??'No reason recorded.'));
    await i.editReply(closed?'Ticket closed and transcript saved.':'Decision is saved, but ticket closure still needs attention.');return;
  }
  const canDeny=(action==='deny'||action==='denyform')&&['DRAFT','CHANGES','REVIEW'].includes(request.status);
  if((request.status!=='REVIEW'&&!canDeny)||String(request.revision)!==revision)throw new UserError('This review card is outdated or the request was already handled.');
  if(i.isButton()&&(action==='deny'||action==='changes')){await i.showModal(reasonModal(action,request.id,request.revision));return;}
  if(i.isButton()&&action==='approve'){
    await i.deferReply({flags:EPHEMERAL});
    const role=await approve(request,channel,i.member);
    const closed=await finish(channel,i.member,request.id,'APPROVED','Custom role approved by staff: '+role.name);
    await i.editReply({content:'Approved and assigned <@&'+role.id+'>. '+(closed?'Ticket closed and transcript saved.':'Use Finalize ticket to retry closing.'),allowedMentions:NO_MENTIONS});return;
  }
  if(i.isModalSubmit()&&(action==='denyform'||action==='changesform')){
    await i.deferReply({flags:EPHEMERAL});
    const reason=i.fields.getTextInputValue('reason').trim();
    if(reason.length<5)throw new UserError('Provide a reason of at least 5 characters.');
    if(action==='changesform'){
      const changed=await prisma.boosterRequest.updateMany({where:{id:request.id,status:'REVIEW',revision:request.revision},data:{status:'CHANGES',reviewedBy:i.user.id,reviewReason:reason}});
      if(changed.count!==1)throw new UserError('Another staff member already handled this request.');
      const revised=await prisma.boosterRequest.findUniqueOrThrow({where:{id:request.id}});
      const payload=draftPayload(revised);
      await channel.send({...payload,embeds:[card('✎ Changes requested',escapeMarkdown(reason)),...payload.embeds]});
      await i.editReply('Changes requested. The member can revise their role in this ticket.');return;
    }
    await deny(request,channel,i.member,reason);
    const closed=await finish(channel,i.member,request.id,'DENIED','Custom role denied: '+reason);
    await i.editReply(closed?'Denied. Ticket closed and transcript saved.':'Denied. Use Finalize ticket to retry closing.');
  }
}
