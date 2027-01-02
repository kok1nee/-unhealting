import { ChannelType, MessageFlags, type Interaction } from 'discord.js';
import { parseTicketModal } from '../services/ticket-core.js';
import { TICKET_OPTIONS_COMMAND, openTicketOptions, handleTicketOptions } from '../services/ticket-controls.js';
import { runCommand, errorEmbed } from '../commands/run.js';
import { openSetup, handleSetup } from '../commands/setup.js';
import { clubButton } from '../commands/club.js';
import { voiceButton } from '../commands/voicemaster.js';
import { communityButton } from '../commands/communityplus.js';
import { shortRoute } from '../commands/shortcut-core.js';
import { openStaff, handleStaff } from '../commands/staff.js';
import { helpSelect } from '../commands/help.js';
import { claimEvent } from '../services/dedupe.js';
import { handleBoosterInteraction, handleBoosterDMReview } from '../services/booster-rewards.js';
import { handleDashButton, handleDashSelect } from '../commands/admin.js';
import { musicButton } from '../services/music/player.js';
import { runSocialSlash, handleSocialButton } from '../services/social.js';
import { slashSocialAction } from '../services/social-core.js';
import { UserError } from '../utils/errors.js';
import { allow } from '../utils/rateLimit.js';
import { embed } from '../theme.js';
import * as gw from '../services/giveaway.js';
import * as cm from '../services/community.js';

async function fail(i: Interaction, e: unknown) {
  if (!i.isRepliable()) return;
  const payload = { embeds: [errorEmbed(e)], components: [] as never[] };
  try {
    if (i.deferred || i.replied) await i.editReply(payload);
    else await i.reply({ ...payload, flags: MessageFlags.Ephemeral });
  } catch { /* interaction expired */ }
}

export async function onInteraction(i: Interaction) {
  try {
    // Route only harmless social commands before the cached-guild guard.
    if (i.isChatInputCommand()) {
      const action = slashSocialAction(i.commandName, i.options.getSubcommandGroup(false), i.options.getSubcommand(false));
      if (action) { await runSocialSlash(i, action); return; }
    } else if (i.isButton() && i.customId.startsWith('social:')) {
      await handleSocialButton(i); return;
    }
    // Only the dedicated DM review button bypasses the cached-guild guard.
    if(i.isButton()&&!i.inGuild()&&i.customId.startsWith('boostdm:')){
      if(!allow(i.user.id))throw new UserError('You are sending commands too quickly. Slow down.');
      if(!(await claimEvent(`ix:${i.id}`)))return;
      await handleBoosterDMReview(i);return;
    }
    if (!i.inCachedGuild()) {
      if (i.isRepliable()) await i.reply({ content: 'That command requires a server. Try /interaction hug, kiss or cuddle in DMs.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!i.isChatInputCommand() && !allow(i.user.id)) throw new UserError('You are sending commands too quickly. Slow down.');
    if (i.isButton() && i.customId.startsWith('ohclub:')) { if (!(await claimEvent(`ix:${i.id}`))) return; await clubButton(i); return; }
    if((i.isButton()||i.isModalSubmit()||i.isUserSelectMenu())&&i.customId.startsWith('ohvc:')){if(!(await claimEvent(`ix:${i.id}`)))return;await voiceButton(i);return;}
    if(i.isButton()&&(i.customId.startsWith('ohrole:')||i.customId.startsWith('ohsuggest:'))){if(!(await claimEvent(`ix:${i.id}`)))return;await communityButton(i);return;}

    if (i.isChatInputCommand() && i.commandName === 'setup') {
      if (!(await claimEvent('ix:'+i.id))) return;
      await openSetup(i); return;
    }
    if ((i.isButton() || i.isStringSelectMenu()) && i.customId.startsWith('ohsetup:')) {
      if (!(await claimEvent('ix:'+i.id))) return;
      await handleSetup(i); return;
    }
    // Booster components are persistent and use the same interaction deduplication as tickets.
    if ((i.isChatInputCommand() && i.commandName === 'booster') ||
        ((i.isButton() || i.isStringSelectMenu() || i.isModalSubmit()) && i.customId.startsWith('boost:'))) {
      if (i.isChatInputCommand() && !allow(i.user.id)) throw new UserError('You are sending commands too quickly. Slow down.');
      if (!(await claimEvent(`ix:${i.id}`))) return;
      await handleBoosterInteraction(i); return;
    }

    if (i.isMessageContextMenuCommand()) {
      if(i.commandName!==TICKET_OPTIONS_COMMAND)return;
      if(!(await claimEvent(`ix:${i.id}`)))return;
      await openTicketOptions(i,i.targetMessage);return;
    } else if (i.isChatInputCommand()) {
      if(['economy','eco','balance','bal','casino','gamble','gambling'].includes(i.commandName))throw new UserError('Economy and gambling commands have been retired.');
      const legacy=i.commandName==='unhealing'||i.commandName==='lowkey';
      const route=shortRoute(i.commandName,i.options.getSubcommand(false));
      if(!legacy&&!route&&i.commandName!=='staff')return;
      if (!(await claimEvent(`ix:${i.id}`))) return; // another instance already handles this interaction
      if(i.commandName==='staff') {if(!allow(i.user.id))throw new UserError('You are sending commands too quickly. Slow down.');await openStaff(i);return;}
      if(route){await runCommand(i,route.group,route.sub);return;}
      await runCommand(i, i.commandName === 'lowkey' ? 'music' : i.options.getSubcommandGroup(false), i.options.getSubcommand());
    } else if (i.isStringSelectMenu()&&i.customId.startsWith('tkcfg:')) {
      if(!(await claimEvent(`ix:${i.id}`)))return;
      await handleTicketOptions(i);
    } else if ((i.isButton()||i.isStringSelectMenu()||i.isUserSelectMenu()||i.isModalSubmit())&&i.customId.startsWith('staff:')) {
      if (!(await claimEvent(`ix:${i.id}`))) return;
      await handleStaff(i);
    } else if (i.isButton()) {
      const [ns, action, ref] = i.customId.split(':');
      if (ns === 'music') await musicButton(i);
      else if (ns === 'bj') throw new UserError('UNHEALING casino has been retired. Previously started games settle through the existing timeout system.');
      else if (ns === 'dash') await handleDashButton(i);
      else if (ns === 'gw' && action === 'enter' && ref) {
        const r = await gw.enter(ref, i.member);
        await i.reply({ content: r.duplicate ? 'You are already entered.' : `You are in. ${r.entries} entries so far.`, flags: MessageFlags.Ephemeral });
      } else if (ns === 'verify') { await cm.verify(i.member); await i.reply({ content: 'You are verified.', flags: MessageFlags.Ephemeral }); }
      else if (ns === 'tk') {
        if (action === 'open') {
          if (!(await claimEvent(`ix:${i.id}`))) return;
          const category = await cm.ticketCategory(i.member);
          await i.showModal(cm.ticketOpenModal(category));
        } else if (action === 'claim' || action === 'release') {
          if (!(await claimEvent(`ix:${i.id}`))) return;
          await i.deferReply({ flags: MessageFlags.Ephemeral });
          const ticket = action === 'claim' ? await cm.claimTicket(i.channelId, i.member) : await cm.releaseTicket(i.channelId, i.member);
          if (i.message.author.id === i.client.user.id) await i.message.edit({embeds:[cm.ticketStatusEmbed(ticket,i.message.embeds[0]?.image?.url)],components:[cm.ticketControlRow(!!ticket.assigneeId,ticket.status==='CLOSED')],allowedMentions:{parse:[]}}).catch(()=>undefined);
          await i.editReply({content:action==='claim'?'Case assigned to you.':'Case returned to the support queue.'});
          if(i.channel?.type===ChannelType.GuildText)await i.channel.send({content:action==='claim'?`Staff member ${i.member} claimed this case.`:`Staff member ${i.member} released this case.`,allowedMentions:{parse:[]}}).catch(()=>undefined);
        } else if (action === 'close') {
          if (!(await claimEvent(`ix:${i.id}`))) return;
          await cm.checkTicketClose(i.channelId, i.member);
          await i.showModal(cm.ticketCloseModal(i.channelId));
        }
      }
    } else if (i.isStringSelectMenu() && i.customId.startsWith('help:select:')) {
      await helpSelect(i);
    } else if (i.isStringSelectMenu() && i.customId === 'tk:select') {
      if (!(await claimEvent(`ix:${i.id}`))) return;
      const category = await cm.ticketCategory(i.member, i.values[0] ?? '');
      await i.showModal(cm.ticketOpenModal(category));
    } else if (i.isModalSubmit() && (i.customId.startsWith('tk:openreason:') || i.customId.startsWith('tk:closereason:'))) {
      if (!(await claimEvent(`ix:${i.id}`))) return;
      const modal = parseTicketModal(i.customId);
      if (!modal) throw new UserError('This ticket form is invalid. Open it again.');
      const reason = i.fields.getTextInputValue('reason');
      if (modal.kind === 'open') {
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const { channel } = await cm.openTicket(i.member,modal.category,reason);
        await i.editReply({ content: `Your private ticket is ready: ${channel}`,allowedMentions:{parse:[]} });
      } else {
        if (i.channelId!==modal.channelId || i.channel?.type!==ChannelType.GuildText) throw new UserError('Open the close form inside the correct ticket channel.');
        await i.deferReply({ flags: MessageFlags.Ephemeral });
        const ticket=await cm.closeTicket(i.channel,i.member,reason);
        await i.editReply({content:`Ticket #${ticket.number} closed. The channel will be removed shortly.`});
      }
    } else if (i.isStringSelectMenu() && i.customId === 'dash:section') {
      await handleDashSelect(i);
    }
  } catch (e) {
    await fail(i, e);
  }
}
