import {
  ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  EmbedBuilder, MessageFlags, ModalBuilder, PermissionFlagsBits as P,
  SlashCommandBuilder, StringSelectMenuBuilder, TextInputBuilder, TextInputStyle,
  InteractionContextType, ApplicationIntegrationType, escapeMarkdown,
  type Interaction, type Message, type GuildMember, type TextChannel,
  type ChatInputCommandInteraction, type Role,
} from 'discord.js';
import type { BoosterRequest, BoosterReward } from '@prisma/client';
import { prisma } from '../db.js';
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
const card = (title: string, description: string) => new EmbedBuilder().setTitle(title).setDescription(description).setColor(PURPLE).setFooter({text:'UNHEALING / BOOSTER REWARDS'});
const button = (id:string,label:string,style:ButtonStyle=ButtonStyle.Secondary) => new ButtonBuilder().setCustomId(NS+id).setLabel(label).setStyle(style);
const row = (...buttons:ButtonBuilder[]) => new ActionRowBuilder<ButtonBuilder>().addComponents(buttons);
const input = (id:string,label:string,placeholder:string,max:number,style:TextInputStyle=TextInputStyle.Short) => new ActionRowBuilder<TextInputBuilder>().addComponents(new TextInputBuilder().setCustomId(id).setLabel(label).setPlaceholder(placeholder).setStyle(style).setRequired(true).setMaxLength(max));
const isRetryable = (e:unknown) => ['P2002','P2034'].includes((e as {code?:string})?.code ?? '');

export function buildBoosterCommand() {
  return new SlashCommandBuilder().setName('booster').setDescription('UNHEALING booster rewards')
    .setIntegrationTypes(ApplicationIntegrationType.GuildInstall).setContexts(InteractionContextType.Guild)
    .addSubcommand(s=>s.setName('setup').setDescription('Admin: create the private booster reward panel'))
    .addSubcommand(s=>s.setName('codes').setDescription('Recover unused booster reward codes privately'))
    .addSubcommand(s=>s.setName('edit').setDescription('Request an edit to your existing custom role').addRoleOption(o=>o.setName('role').setDescription('Your existing custom booster role').setRequired(true)))
    .addSubcommand(s=>s.setName('repost').setDescription('Staff: restore the saved custom role review message'))
    .addSubcommand(s=>s.setName('retry').setDescription('Owner: recover a review interrupted by a bot restart'));
}

function panelPayload() {
  return { embeds:[card('💎 Booster Rewards','Thank you for supporting this server!\n\nChoose **Custom Role Request** and enter the one-time code UNHEALING sent you in DMs.\n\nMissing your code? Use `/booster codes`. To edit an existing custom role, use `/booster edit role:`.')],
    components:[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId(NS+'panel').setPlaceholder('Choose your reward').addOptions({label:'Custom Role Request',value:'custom-role',description:'Redeem your exclusive booster role',emoji:'💎'}))], allowedMentions:NO_MENTIONS };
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
    const description='Thank you for boosting **'+escapeMarkdown(message.guild.name)+'**!\n\nYour one-time reward '+(codes.length===1?'code:':'codes:')+'\n'+codes.map(c=>'`'+c+'`').join('\n')+'\n\nOpen <#'+cfg.panelChannelId+'> and choose **Custom Role Request**. Each code is tied to your Discord account. Keep it private.';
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

async function reserveTicket(member:GuildMember,kind:'NEW'|'EDIT',value:string) {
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
          const hash=codeDigest(value);
          if(!hash)throw new UserError('This code is invalid or has already been used.');
          reward=await tx.boosterReward.findFirst({where:{guildId:guild.id,userId:member.id,codeHash:hash,status:'AVAILABLE'}});
          if(!reward)throw new UserError('This code is invalid, already used, or belongs to another member.');
          const updated=await tx.boosterReward.updateMany({where:{id:reward.id,status:'AVAILABLE',codeHash:hash},data:{status:'RESERVED'}});
          if(updated.count!==1)throw new UserError('This code was already redeemed.');
        }else{
          reward=await tx.boosterReward.findFirst({where:{guildId:guild.id,userId:member.id,roleId:value,status:'REDEEMED'}});
          if(!reward || !member.roles.cache.has(value))throw new UserError('That is not a custom booster role owned by you.');
        }
        const last=await tx.ticket.aggregate({where:{guildId:guild.id},_max:{number:true}});
        const ticket=await tx.ticket.create({data:{guildId:guild.id,number:(last._max.number??0)+1,openerId:member.id,subject,openReason:kind==='NEW'?'Verified one-time booster reward code.':'Custom booster role edit request.'}});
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
    await channel.send({content:'<@'+member.id+'> <@&'+staffId+'>',embeds:[card('💎 Custom Role Request',kind==='NEW'?'Your one-time code is verified.':'Your existing custom role is verified.').addFields({name:'1. Role name',value:'What name do you want?'},{name:'2. Role color',value:'Enter a HEX color or a common color name.'},{name:'3. Role icon',value:'Use one emoji, type `none`, or upload a PNG/JPEG/WebP image here (max 256 KB) and type `image`.'})],components:[row(button('details:'+request.id,'Customize role',ButtonStyle.Primary),button('deny:'+request.id+':'+request.revision,'Deny (staff)',ButtonStyle.Danger))],allowedMentions:{parse:[],users:[member.id],roles:[staffId]}});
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
function detailsModal(id:string){
  return new ModalBuilder().setCustomId(NS+'form:'+id).setTitle('Customize your role').addComponents(
    input('name','1. Custom role name','e.g. Unholy',80),input('color','2. Role color','e.g. #A855F7 or purple',30),input('icon','3. Role icon','One emoji, none, or image (upload first)',40));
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
  if(!channel.guild.features.includes('ROLE_ICONS'))throw new UserError('This server does not currently have custom role icons unlocked. Enter none or wait until the feature is unlocked.');
  if(isUnicodeIcon(icon))return {kind:'emoji',value:icon};
  if(icon.toLowerCase()!=='image')throw new UserError('Use one Unicode emoji, none, or upload a role image to this ticket and enter image.');
  const messages=await channel.messages.fetch({limit:50});
  const attachment=messages.find(m=>m.author.id===userId && m.attachments.size>0)?.attachments.first();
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
  return {embeds:[embed],files,components:[reviewRow(request)],allowedMentions:NO_MENTIONS};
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
      if(request.status!=='REVIEW')throw new UserError('Only requests awaiting staff review can be reposted. If an approval was interrupted, the owner can use /booster retry when eligible.');
      await channel.send(reviewPayload(request));
      await i.editReply('Staff review restored. Your original role name, color, icon and code reservation are unchanged.');return;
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
      else await i.channel.send({content:'The interrupted booster request was reopened.',components:[row(button('details:'+saved.id,'Customize role',ButtonStyle.Primary),button('deny:'+saved.id+':'+saved.revision,'Deny (staff)',ButtonStyle.Danger))],allowedMentions:NO_MENTIONS});
      await i.editReply('Review recovered. Inspect any existing cosmetic role before approving again.');return;
    }
    if(action==='edit'){
      await i.deferReply({flags:EPHEMERAL});
      const member=await activeBooster(i.member);
      const channel=await reserveTicket(member,'EDIT',i.options.getRole('role',true).id);
      await i.editReply({content:'Your private role edit ticket is ready: '+channel,allowedMentions:NO_MENTIONS});return;
    }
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
  if(action==='details'||action==='form'){
    if(request.userId!==i.user.id || !['DRAFT','CHANGES'].includes(request.status))throw new UserError('Only the requester can customize a draft or requested revision.');
    if(i.isButton()){await i.showModal(detailsModal(request.id));return;}
    if(!i.isModalSubmit())return;
    await i.deferReply({flags:EPHEMERAL});
    const name=roleName(i.fields.getTextInputValue('name')),color=roleColor(i.fields.getTextInputValue('color'));
    if(name===null||color===null)throw new UserError('Enter a valid role name and a six-digit HEX or common color name. Staff names are reserved.');
    const icon=await readIcon(channel,i.user.id,i.fields.getTextInputValue('icon'));
    const changed=await prisma.boosterRequest.updateMany({where:{id:request.id,status:{in:['DRAFT','CHANGES']},revision:request.revision},data:{name,color,iconKind:icon.kind,iconValue:icon.value,status:'REVIEW',revision:{increment:1}}});
    if(changed.count!==1)throw new UserError('This request was already submitted.');
    const saved=await prisma.boosterRequest.findUniqueOrThrow({where:{id:request.id}});
    try{await channel.send(reviewPayload(saved));}catch(e){await prisma.boosterRequest.updateMany({where:{id:saved.id,status:'REVIEW',revision:saved.revision},data:{status:'CHANGES'}});throw e;}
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
      await channel.send({embeds:[card('✎ Changes requested',escapeMarkdown(reason))],components:[row(button('details:'+request.id,'Revise custom role',ButtonStyle.Primary),button('deny:'+request.id+':'+request.revision,'Deny (staff)',ButtonStyle.Danger))],allowedMentions:NO_MENTIONS});
      await i.editReply('Changes requested. The member can revise their role in this ticket.');return;
    }
    await deny(request,channel,i.member,reason);
    const closed=await finish(channel,i.member,request.id,'DENIED','Custom role denied: '+reason);
    await i.editReply(closed?'Denied. Ticket closed and transcript saved.':'Denied. Use Finalize ticket to retry closing.');
  }
}
