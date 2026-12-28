import { ChannelType, type GuildTextBasedChannel } from 'discord.js';
import { embed, sectionEmbed, fmt } from '../theme.js';
import { progressBar, progressPercent, podium, displayText } from '../services/visual-core.js';
import { identityCard } from '../services/identity-card.js';
import { getSettings, getTicketSettings, updateSection } from '../config/settings.js';
import { openTicketOptions, rememberTicketPanel } from '../services/ticket-controls.js';
import * as gw from '../services/giveaway.js';
import * as lv from '../services/leveling.js';
import * as cm from '../services/community.js';
import { ticketArchivePayload } from '../services/ticket-archive.js';
import { ticketAssignment } from './ticket-assignment.js';
import { activeTicketChoices, parseTicketChoices } from '../services/ticket-options.js';
import { parseWelcomeMedia } from '../services/welcome-core.js';
import { welcomePayload } from '../services/welcome-card.js';
import { publicPanel } from '../services/panel-ui.js';
import { UserError } from '../utils/errors.js';
import { type Module, type Ctx, requirePerm, P, ephemeral } from './util.js';

const textChannel = (c: any) => { if (!c?.isTextBased() || c.isDMBased()) throw new UserError('Choose a text channel.'); return c as GuildTextBasedChannel; };

function welcomeAppearance(i:Ctx):Record<string,unknown>{
  const patch:Record<string,unknown>={};
  const title=i.options.getString('title'),message=i.options.getString('message'),style=i.options.getString('style'),media=i.options.getString('media_url');
  if(title!==null)patch.title=title;
  if(message!==null)patch.message=message;
  if(style!==null)patch.cardStyle=style;
  if(media!==null){try{patch.mediaUrl=parseWelcomeMedia(media);}catch(e){throw new UserError((e as Error).message);}}
  return patch;
}

export const welcome: Module = {
  name: 'welcome',
  build: (g) => g.setName('welcome').setDescription('Welcome, goodbye, autorole and verification')
    .addSubcommand((c) => c.setName('setup').setDescription('Configure the welcome message')
      .addChannelOption((o) => o.setName('channel').setDescription('Welcome channel').setRequired(true).addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement))
      .addStringOption((o) => o.setName('title').setDescription('Title. Variables: {user} {username} {server} {count}').setMaxLength(200))
      .addStringOption((o) => o.setName('message').setDescription('Body. Variables: {user} {username} {server} {count}').setMaxLength(1500))
      .addStringOption((o) => o.setName('style').setDescription('Welcome appearance').addChoices({name:'Night Drive / animated card',value:'night-drive'},{name:'Classic embed',value:'classic'},{name:'Cat meme',value:'cat-meme'}))
      .addStringOption((o) => o.setName('media_url').setDescription('Direct Discord, Tenor or Giphy image/GIF link, or none to reset').setMaxLength(1500)))
    .addSubcommand((c) => c.setName('design').setDescription('Customize the welcome animation, text and background')
      .addStringOption((o) => o.setName('title').setDescription('Title. Variables: {user} {username} {server} {count}').setMaxLength(200))
      .addStringOption((o) => o.setName('message').setDescription('Body. Variables: {user} {username} {server} {count}').setMaxLength(1500))
      .addStringOption((o) => o.setName('style').setDescription('Welcome appearance').addChoices({name:'Night Drive / animated card',value:'night-drive'},{name:'Classic embed',value:'classic'},{name:'Cat meme',value:'cat-meme'}))
      .addStringOption((o) => o.setName('media_url').setDescription('Direct Discord, Tenor or Giphy image/GIF link, or none to reset').setMaxLength(1500)))
    .addSubcommand((c) => c.setName('goodbye').setDescription('Configure goodbye messages')
      .addBooleanOption((o) => o.setName('enabled').setDescription('Enable').setRequired(true))
      .addChannelOption((o) => o.setName('channel').setDescription('Goodbye channel').addChannelTypes(ChannelType.GuildText))
      .addStringOption((o) => o.setName('message').setDescription('Message').setMaxLength(1500)))
    .addSubcommand((c) => c.setName('disable').setDescription('Disable welcome messages'))
    .addSubcommand((c) => c.setName('autorole').setDescription('Role given to new members')
      .addRoleOption((o) => o.setName('role').setDescription('Role (omit to clear)')))
    .addSubcommand((c) => c.setName('verification').setDescription('Post a verification button')
      .addRoleOption((o) => o.setName('role').setDescription('Role granted on verify').setRequired(true))
      .addChannelOption((o) => o.setName('channel').setDescription('Where to post').addChannelTypes(ChannelType.GuildText)))
    .addSubcommand((c) => c.setName('announce').setDescription('Post a community announcement')
      .addStringOption((o) => o.setName('title').setDescription('Title').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('text').setDescription('Text').setRequired(true).setMaxLength(1800))
      .addChannelOption((o) => o.setName('channel').setDescription('Channel (default: configured or current)').addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)))
    .addSubcommand((c) => c.setName('preview').setDescription('Preview the welcome message')),
  handlers: {
    async setup(i) {
      requirePerm(i, P.ManageGuild);
      const ch = textChannel(i.options.getChannel('channel', true));
      const patch: Record<string, unknown> = { enabled: true, channelId: ch.id, ...welcomeAppearance(i) };
      await updateSection(i.guildId, 'welcome', patch);
      await i.reply({ embeds: [embed('Welcome', `Welcome messages enabled in ${ch}.`)], flags: ephemeral });
    },
    async design(i) {
      requirePerm(i, P.ManageGuild);
      const patch=welcomeAppearance(i);
      if(!Object.keys(patch).length)throw new UserError('Choose a title, message, style or media URL to update.');
      await updateSection(i.guildId,'welcome',patch);
      await i.reply({embeds:[sectionEmbed('Welcome / Design','Design saved','Use /unhealing welcome preview to see your personalized card. Existing welcome channel and roles are unchanged.')],flags:ephemeral});
    },
    async goodbye(i) {
      requirePerm(i, P.ManageGuild);
      const ch = i.options.getChannel('channel'), m = i.options.getString('message');
      await updateSection(i.guildId, 'welcome', { goodbyeEnabled: i.options.getBoolean('enabled', true), ...(ch ? { goodbyeChannelId: ch.id } : {}), ...(m ? { goodbyeMessage: m } : {}) });
      await i.reply({ embeds: [embed('Goodbye', 'Updated.')], flags: ephemeral });
    },
    async disable(i) { requirePerm(i, P.ManageGuild); await updateSection(i.guildId, 'welcome', { enabled: false }); await i.reply({ embeds: [embed('Welcome', 'Disabled.')], flags: ephemeral }); },
    async autorole(i) {
      requirePerm(i, P.ManageGuild);
      const role = i.options.getRole('role');
      if (role && (role.managed || role.position >= i.guild.members.me!.roles.highest.position)) throw new UserError('I cannot assign that role (managed or above my highest role).');
      await updateSection(i.guildId, 'welcome', { autoroleId: role?.id ?? null });
      await i.reply({ embeds: [embed('Autorole', role ? `New members receive ${role}.` : 'Autorole cleared.')], flags: ephemeral, allowedMentions: { parse: [] } });
    },
    async verification(i) {
      requirePerm(i, P.ManageGuild);
      const role = i.options.getRole('role', true);
      if (role.managed || role.position >= i.guild.members.me!.roles.highest.position) throw new UserError('I cannot assign that role.');
      const ch = i.options.getChannel('channel') ? textChannel(i.options.getChannel('channel')) : (i.channel as GuildTextBasedChannel);
      await updateSection(i.guildId, 'welcome', { verificationRoleId: role.id });
      await ch.send(publicPanel('verification','Verify your membership','Welcome. Complete verification to receive the configured member role.',cm.verifyRow(),!!i.guild.members.me&&!!ch.permissionsFor(i.guild.members.me)?.has(P.AttachFiles)));
      await i.reply({ embeds: [embed('Verification', `Panel posted in ${ch}.`)], flags: ephemeral });
    },
    async announce(i) {
      requirePerm(i, P.ManageGuild);
      const s = (await getSettings(i.guildId)).welcome;
      const opt = i.options.getChannel('channel');
      const ch = textChannel(opt ?? (s.announcementChannelId ? i.guild.channels.cache.get(s.announcementChannelId) : i.channel));
      await ch.send({ embeds: [embed(i.options.getString('title', true), i.options.getString('text', true))], allowedMentions: { parse: [] } });
      await i.reply({ embeds: [embed('Announcement', `Posted in ${ch}.`)], flags: ephemeral });
    },
    async preview(i) {
      requirePerm(i, P.ManageGuild);
      const s = (await getSettings(i.guildId)).welcome;
      await i.deferReply({flags:ephemeral});
      await i.editReply(await welcomePayload(i.member,s,true,true));
    },
  },
};

export const giveaway: Module = {
  name: 'giveaway',
  build: (g) => g.setName('giveaway').setDescription('Giveaways')
    .addSubcommand((c) => c.setName('create').setDescription('Start a giveaway')
      .addStringOption((o) => o.setName('prize').setDescription('Prize').setRequired(true).setMaxLength(200))
      .addStringOption((o) => o.setName('duration').setDescription('e.g. 30m, 2h, 1d').setRequired(true))
      .addIntegerOption((o) => o.setName('winners').setDescription('Winner count').setMinValue(1).setMaxValue(20))
      .addRoleOption((o) => o.setName('required_role').setDescription('Role required to enter'))
      .addIntegerOption((o) => o.setName('min_level').setDescription('Minimum level').setMinValue(1).setMaxValue(1000)))
    .addSubcommand((c) => c.setName('end').setDescription('End a giveaway now').addStringOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true)))
    .addSubcommand((c) => c.setName('reroll').setDescription('Pick a new winner').addStringOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true)))
    .addSubcommand((c) => c.setName('cancel').setDescription('Cancel an active giveaway').addStringOption((o) => o.setName('id').setDescription('Giveaway ID').setRequired(true)))
    .addSubcommand((c) => c.setName('list').setDescription('Active giveaways')),
  handlers: {
    async create(i) {
      requirePerm(i, P.ManageGuild);
      const ms = gw.parseDuration(i.options.getString('duration', true));
      const g = await gw.createGiveaway(i.channel as GuildTextBasedChannel, i.member, { prize: i.options.getString('prize', true), durationMs: ms, winners: i.options.getInteger('winners') ?? 1, requiredRoleId: i.options.getRole('required_role')?.id, minLevel: i.options.getInteger('min_level') ?? 0 });
      await i.reply({ embeds: [embed('Giveaway started', `ID \`${g.id}\``)], flags: ephemeral });
    },
    async end(i) {
      requirePerm(i, P.ManageGuild);
      const id = i.options.getString('id', true);
      const g = await (await import('../db.js')).prisma.giveaway.findFirst({ where: { id, guildId: i.guildId } });
      if (!g) throw new UserError('Giveaway not found.');
      const w = await gw.endGiveaway(i.client, id);
      if (!w) throw new UserError('That giveaway has already ended or was cancelled.');
      await i.reply({ embeds: [embed('Giveaway ended', w.length ? w.map((x) => `<@${x}>`).join(', ') : 'No valid entries.')], flags: ephemeral, allowedMentions: { parse: [] } });
    },
    async reroll(i) {
      requirePerm(i, P.ManageGuild);
      const w = await gw.rerollGiveaway(i.client, i.options.getString('id', true), i.guildId);
      await i.reply({ embeds: [embed('Reroll', w.map((x) => `<@${x}>`).join(', '))], flags: ephemeral, allowedMentions: { parse: [] } });
    },
    async cancel(i) { requirePerm(i, P.ManageGuild); await gw.cancelGiveaway(i.client, i.options.getString('id', true), i.guildId); await i.reply({ embeds: [embed('Giveaway', 'Cancelled.')], flags: ephemeral }); },
    async list(i) {
      const rows = await gw.listGiveaways(i.guildId);
      await i.reply({ embeds: [embed('Active giveaways', rows.length ? rows.map((r) => `**${r.prize}** · ends <t:${Math.floor(r.endsAt.getTime() / 1000)}:R> · <#${r.channelId}>\n\`${r.id}\``).join('\n\n') : 'None.')], flags: ephemeral });
    },
  },
};

export const level: Module = {
  name: 'level',
  build: (g) => g.setName('level').setDescription('Levels and ranks')
    .addSubcommand((c) => c.setName('rank').setDescription('Show a rank card').addUserOption((o) => o.setName('user').setDescription('Member')))
    .addSubcommand((c) => c.setName('leaderboard').setDescription('Top members by XP'))
    .addSubcommand((c) => c.setName('reward').setDescription('Add a level role reward')
      .addIntegerOption((o) => o.setName('level').setDescription('Level').setRequired(true).setMinValue(1).setMaxValue(1000))
      .addRoleOption((o) => o.setName('role').setDescription('Role').setRequired(true))),
  handlers: {
    async rank(i) {
      await i.deferReply();
      const u = i.options.getUser('user') ?? i.user;
      const r = await lv.getRank(i.guildId, u.id);
      const e=sectionEmbed('Member / Activity',displayText(u.username,100),'Your progress and standing in this community.').setThumbnail(u.displayAvatarURL({size:256})).addFields({name:'Level',value:String(r.level),inline:true},{name:'Rank',value:r.rank?'#'+r.rank:'Unranked',inline:true},{name:'Total XP',value:fmt(r.xp),inline:true},{name:'Progress',value:`\`${progressBar(r.into,r.needed)}\`  ${fmt(r.into)} / ${fmt(r.needed)} XP`});
      const payload=await identityCard(e,u,{guild:i.guild.name,level:String(r.level),rank:r.rank?'#'+r.rank:'Unranked',xp:fmt(r.xp),current:fmt(r.into),target:fmt(r.needed),progress:progressPercent(r.into,r.needed)},i.appPermissions?.has(P.AttachFiles)===true);
      try{await i.editReply(payload);}catch(err){if(!('files' in payload))throw err;await i.editReply({embeds:[e],allowedMentions:{parse:[]}});}
    },
    async leaderboard(i) {
      const rows = await lv.levelBoard(i.guildId);
      await i.reply({ embeds: [embed('Leaderboard', rows.length ? rows.map((r, n) => `\`${podium(n)}\`  <@${r.userId}>  ·  **LV ${r.level}**  ·  ${fmt(r.xp)} XP`).join('\n') : 'No activity yet.')], allowedMentions: { parse: [] } });
    },
    async reward(i) {
      requirePerm(i, P.ManageGuild);
      const role = i.options.getRole('role', true);
      if (role.managed || role.position >= i.guild.members.me!.roles.highest.position) throw new UserError('I cannot assign that role.');
      const cur = (await getSettings(i.guildId)).leveling.roleRewards.filter((r) => r.level !== i.options.getInteger('level', true));
      await updateSection(i.guildId, 'leveling', { roleRewards: [...cur, { level: i.options.getInteger('level', true), roleId: role.id }] });
      await i.reply({ embeds: [embed('Level reward', `${role} at level ${i.options.getInteger('level', true)}.`)], flags: ephemeral, allowedMentions: { parse: [] } });
    },
  },
};

export const ticket: Module = {
  name: 'ticket',
  build: (g) => g.setName('ticket').setDescription('Support tickets')
    .addSubcommand((c) => c.setName('panel').setDescription('Post a ticket panel here'))
    .addSubcommand((c) => c.setName('options').setDescription('High staff: open or close individual ticket categories'))
    .addSubcommand((c) => c.setName('setup').setDescription('Configure tickets')
      .addRoleOption((o) => o.setName('staff_role').setDescription('Staff role').setRequired(true))
      .addChannelOption((o) => o.setName('category').setDescription('Category for ticket channels').addChannelTypes(ChannelType.GuildCategory))
      .addBooleanOption((o) => o.setName('transcripts').setDescription('Save transcripts on close'))
      .addChannelOption((o)=>o.setName('transcript_channel').setDescription('Private staff channel for case logs').addChannelTypes(ChannelType.GuildText))
      .addStringOption(o=>o.setName('media_url').setDescription('Direct Discord, Tenor or Giphy GIF/image URL, or none to reset').setMaxLength(1500))
      .addStringOption((o) => o.setName('title').setDescription('Ticket panel title').setMinLength(1).setMaxLength(200))
      .addStringOption((o) => o.setName('message').setDescription('Ticket panel message').setMinLength(1).setMaxLength(1500))
      .addStringOption((o) => o.setName('choices').setDescription('Comma-separated ticket categories (1–10), or default').setMinLength(1).setMaxLength(1000)))
    .addSubcommand((c) => c.setName('history').setDescription('Recent tickets').addUserOption((o) => o.setName('user').setDescription('Filter by opener')))
    .addSubcommand(c=>c.setName('design').setDescription('Customize ticket panel GIF and text without changing staff settings')
      .addStringOption(o=>o.setName('media_url').setDescription('Direct Discord, Tenor or Giphy GIF/image URL, or none to reset').setMaxLength(1500))
      .addStringOption(o=>o.setName('title').setDescription('Panel title').setMinLength(1).setMaxLength(200))
      .addStringOption(o=>o.setName('message').setDescription('Panel message').setMinLength(1).setMaxLength(1500)))
    .addSubcommand((c)=>c.setName('inspect').setDescription('Staff: private ticket archive and reasons').addIntegerOption(o=>o.setName('number').setDescription('Ticket number').setRequired(true).setMinValue(1)))
    .addSubcommand(c=>c.setName('claim').setDescription('Claim the current ticket'))
    .addSubcommand(c=>c.setName('release').setDescription('Release the current ticket'))
    .addSubcommand((c)=>c.setName('close').setDescription('Close this ticket with a required reason').addStringOption(o=>o.setName('reason').setDescription('Reason visible to the opener').setRequired(true).setMinLength(5).setMaxLength(1000))),
  handlers: {
    async panel(i) {
      requirePerm(i, P.ManageGuild);
      const s = await getTicketSettings(i.guildId);
      if (!s.staffRoleId || s.staffRoleId === i.guildId || !i.guild.roles.cache.has(s.staffRoleId)) throw new UserError('Set a valid ticket staff role using /unhealing ticket setup first.');
      const channel=i.channel as GuildTextBasedChannel;
      const posted=await channel.send(publicPanel('support',s.panelTitle,s.panelMessage,cm.ticketPanelRow(activeTicketChoices(s.choices,s.disabledChoices)),!!i.guild.members.me&&!!channel.permissionsFor(i.guild.members.me)?.has(P.AttachFiles),s.mediaUrl));
      const tracked=await rememberTicketPanel(i.guild,posted).then(()=>true,()=>false);
      await i.reply({ embeds: [embed('Tickets', tracked?'Panel posted. High staff can manage categories from its Apps menu.':'Panel posted, but tracking failed. Use its Apps menu to register it for automatic refresh.')], flags: ephemeral });
    },
    async setup(i) {
      requirePerm(i, P.ManageGuild);
      const cat = i.options.getChannel('category'), tr = i.options.getBoolean('transcripts');
      const role = i.options.getRole('staff_role', true);
      if (role.id === i.guildId) throw new UserError('Choose a private staff role, not @everyone.');
      const title = i.options.getString('title'), message = i.options.getString('message'), raw = i.options.getString('choices');
      const choices = raw === null ? undefined : parseTicketChoices(raw);
      if (raw !== null && !choices) throw new UserError('Enter 1–10 unique comma-separated categories (up to 80 characters each), or default.');
      if ((title !== null && !title.trim()) || (message !== null && !message.trim())) throw new UserError('Title and message cannot be blank.');
      const media=i.options.getString('media_url');
      let mediaUrl:string|null|undefined;
      if(media!==null){try{mediaUrl=parseWelcomeMedia(media);}catch(e){throw new UserError((e as Error).message);}}
      const transcriptChannel=i.options.getChannel('transcript_channel');
      if(transcriptChannel && !cm.privateTranscriptChannel(i.guild,transcriptChannel.id,role.id))throw new UserError('Transcript channel must be hidden from @everyone and accessible to ticket staff and the bot (View, Send, Embed Links, Attach Files).');
      await updateSection(i.guildId, 'tickets', { ...(mediaUrl!==undefined?{mediaUrl}:{}),...(transcriptChannel?{transcriptChannelId:transcriptChannel.id}:{}),staffRoleId: role.id, ...(cat ? { categoryId: cat.id } : {}), ...(tr !== null ? { transcripts: tr } : {}), ...(title !== null ? { panelTitle: title.trim() } : {}), ...(message !== null ? { panelMessage: message.trim() } : {}), ...(choices ? { choices } : {}) });
      await i.reply({ embeds: [embed('Tickets', 'Configuration saved. Repost the panel with /unhealing ticket panel.')], flags: ephemeral, allowedMentions: { parse: [] } });
    },
    async design(i) {
      requirePerm(i,P.ManageGuild);
      const patch:Record<string,unknown>={};
      const media=i.options.getString('media_url'), title=i.options.getString('title'), message=i.options.getString('message');
      if(media!==null){try{patch.mediaUrl=parseWelcomeMedia(media);}catch(e){throw new UserError((e as Error).message);}}
      if(title!==null){if(!title.trim())throw new UserError('Title cannot be blank.');patch.panelTitle=title.trim();}
      if(message!==null){if(!message.trim())throw new UserError('Message cannot be blank.');patch.panelMessage=message.trim();}
      if(!Object.keys(patch).length)throw new UserError('Choose a GIF URL, title or message to update.');
      await updateSection(i.guildId,'tickets',patch);
      await i.reply({embeds:[embed('Ticket design saved','Run /unhealing ticket panel to post the new design. New tickets use the updated banner.')],flags:ephemeral});
    },
    async options(i) { await openTicketOptions(i); },
    async claim(i) { await ticketAssignment(i,'claim'); },
    async release(i) { await ticketAssignment(i,'release'); },
    async inspect(i) {
      if (!(await cm.isTicketStaff(i.member))) throw new UserError('Staff only.');
      await i.deferReply({flags:ephemeral});
      const t=await cm.ticketRecord(i.guildId,i.options.getInteger('number',true));
      if(!t)throw new UserError('Ticket not found.');
      await i.editReply(await ticketArchivePayload(t,i.guild));
    },
    async close(i) {
      if(i.channel?.type!==ChannelType.GuildText)throw new UserError('Use this command inside your ticket.');
      const reason=i.options.getString('reason',true);
      await i.deferReply({flags:ephemeral});
      const t=await cm.closeTicket(i.channel,i.member,reason);
      await i.editReply({content:`Ticket #${t.number} closed. The channel will be removed shortly.`});
    },
    async history(i) {
      if (!(await cm.isTicketStaff(i.member))) throw new UserError('Staff only.');
      const rows = await cm.ticketHistory(i.guildId, i.options.getUser('user')?.id);
      await i.reply({ embeds: [embed('Tickets', rows.length ? rows.map((t) => `#${t.number} · <@${t.openerId}> · ${t.status}${t.assigneeId ? ` · <@${t.assigneeId}>` : ''}${t.closeReason?' · reason saved':''}`).join('\n') : 'None.')], flags: ephemeral, allowedMentions: { parse: [] } });
    },
  },
};
