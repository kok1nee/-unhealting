import { AuditLogEvent, Events, type Client } from 'discord.js';
import { onInteraction } from './interaction.js';
import { clubMessage, clearClubMember } from '../commands/club.js';
import { registerAudit } from '../commands/audit.js';
import { registerVoiceMaster } from '../commands/voicemaster.js';
import { registerStarboard } from '../commands/communityplus.js';
import { studioMessage, runAutomation } from '../commands/studio.js';
import { onBoostMessage } from '../services/booster-rewards.js';
import { handlePrefixMessage } from '../commands/prefix/handler.js';
import { handleSocialMessage } from '../services/social.js';
import { awardMessageXp } from '../services/leveling.js';
import * as sec from '../services/security.js';
import * as cm from '../services/community.js';
import { ensureGuildTasks } from '../jobs/scheduler.js';
import { log } from '../utils/logger.js';

const safe = <A extends unknown[]>(name: string, fn: (...a: A) => Promise<unknown>) => (...a: A) =>
  void fn(...a).catch((err) => log.error(`event ${name} failed`, { err }));

export function registerEvents(client: Client) {
  registerAudit(client);
  registerVoiceMaster(client);
  registerStarboard(client);
  client.on(Events.GuildMemberRemove, safe('clubMemberRemove', m => clearClubMember(m.guild.id,m.id)));
  client.on(Events.InteractionCreate, (i) => void onInteraction(i));
  client.on(Events.MessageCreate, safe('messageCreate', async (m) => {
    if (await onBoostMessage(m)) return;
    if (await handleSocialMessage(m)) return;
    if (!m.inGuild()) {
      if (!m.author.bot && !m.webhookId && /^(?:l!|lowkey!|unhealing!)/i.test(m.content.trim())) {
        await m.reply({ content: 'That command requires a server. Try L!hug, L!kiss or L!cuddle.', allowedMentions: { parse: [], repliedUser: false } });
      }
      return;
    }
    if (await handlePrefixMessage(m)) return;
    if (await sec.inspectMessage(m)) return;
    await clubMessage(m).catch(err=>log.warn('club message failed',{err}));
    await studioMessage(m).catch(err=>log.warn('studio message failed',{err}));
    await awardMessageXp(m);
  }));
  client.on(Events.GuildMemberAdd, safe('memberAdd', async (m) => { await sec.onMemberJoin(m); await cm.handleJoin(m); await runAutomation(m,'join').catch(err=>log.warn('join automation failed',{err})); }));
  client.on(Events.GuildMemberRemove, safe('memberRemove', async (m) => { await cm.handleLeave(m); }));
  client.on(Events.GuildAuditLogEntryCreate, safe('destructiveAudit', (entry,g) => sec.onDestructiveAudit(entry,g)));
  client.on(Events.GuildRoleUpdate, safe('roleUpdate', (o, n) => sec.onRoleUpdate(n.guild, o, n)));
  client.on(Events.GuildMemberUpdate, safe('memberUpdate', async (o, n) => {
    const added = n.roles.cache.filter((r) => !o.roles.cache.has(r.id));
    if (added.size) await sec.onMemberRoleAdd(n.guild, n, [...added.values()]);
    if (!o.premiumSinceTimestamp && n.premiumSinceTimestamp) await runAutomation(n,'boost').catch(err=>log.warn('boost automation failed',{err}));
  }));
  client.on(Events.GuildCreate, safe('guildCreate', async (g) => { await ensureGuildTasks(g.id); await sec.createBackup(g, 'joined'); }));
  client.on(Events.Error, (err) => log.error('client error', { err }));
  client.on(Events.ShardDisconnect, (_e, id) => log.warn('shard disconnected', { shard: id }));
  client.on(Events.ShardReconnecting, (id) => log.info('shard reconnecting', { shard: id }));
  client.on(Events.ShardResume, (id) => log.info('shard resumed', { shard: id }));
}
export { AuditLogEvent };
