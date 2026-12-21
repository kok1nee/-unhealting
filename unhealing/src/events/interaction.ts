import { MessageFlags, type Interaction } from 'discord.js';
import { findHandler } from '../commands/index.js';
import { handleBlackjackButton } from '../commands/economy.js';
import { handleDashButton, handleDashSelect } from '../commands/admin.js';
import { UserError } from '../utils/errors.js';
import { allow } from '../utils/rateLimit.js';
import { log } from '../utils/logger.js';
import { embed } from '../theme.js';
import * as gw from '../services/giveaway.js';
import * as cm from '../services/community.js';

async function fail(i: Interaction, e: unknown) {
  const user = e instanceof UserError;
  if (!user) log.error('interaction failed', { err: e, id: i.id, type: i.type });
  if (!i.isRepliable()) return;
  const payload = { embeds: [embed(user ? 'Not allowed' : 'Error', user ? (e as Error).message : 'Something went wrong. Nothing was charged twice and the error was logged.', 'danger')], components: [] as never[] };
  try {
    if (i.deferred || i.replied) await i.editReply(payload);
    else await i.reply({ ...payload, flags: MessageFlags.Ephemeral });
  } catch { /* interaction expired */ }
}

export async function onInteraction(i: Interaction) {
  try {
    if (!i.inCachedGuild()) {
      if (i.isRepliable()) await i.reply({ content: 'UNHEALING works inside servers only.', flags: MessageFlags.Ephemeral });
      return;
    }
    if (!allow(i.user.id)) throw new UserError('You are sending commands too quickly. Slow down.');

    if (i.isChatInputCommand()) {
      if (i.commandName !== 'unhealing') return;
      const h = findHandler(i.options.getSubcommandGroup(false), i.options.getSubcommand());
      if (!h) throw new UserError('Unknown command.');
      await h(i);
    } else if (i.isButton()) {
      const [ns, action, ref] = i.customId.split(':');
      if (ns === 'bj') await handleBlackjackButton(i);
      else if (ns === 'dash') await handleDashButton(i);
      else if (ns === 'gw' && action === 'enter' && ref) {
        const r = await gw.enter(ref, i.member);
        await i.reply({ content: r.duplicate ? 'You are already entered.' : `You are in. ${r.entries} entries so far.`, flags: MessageFlags.Ephemeral });
      } else if (ns === 'verify') { await cm.verify(i.member); await i.reply({ content: 'You are verified.', flags: MessageFlags.Ephemeral }); }
      else if (ns === 'tk') {
        if (action === 'open') {
          await i.deferReply({ flags: MessageFlags.Ephemeral });
          const { channel } = await cm.openTicket(i.member, '');
          await i.editReply({ content: `Your ticket: ${channel}` });
        } else if (action === 'claim') {
          await cm.claimTicket(i.channelId, i.member);
          await i.reply({ embeds: [embed('Ticket claimed', `${i.member} will assist you.`)] });
        } else if (action === 'close') {
          await i.reply({ embeds: [embed('Closing ticket', 'This channel will be deleted in 5 seconds.')] });
          await cm.closeTicket(i.channel as never, i.member);
        }
      }
    } else if (i.isStringSelectMenu() && i.customId === 'dash:section') {
      await handleDashSelect(i);
    }
  } catch (e) {
    await fail(i, e);
  }
}
