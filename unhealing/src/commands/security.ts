import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, MessageFlags, type ButtonInteraction } from 'discord.js';
import { embed, fmt } from '../theme.js';
import { prisma } from '../db.js';
import { getSettings, setChannels, updateSection } from '../config/settings.js';
import { addTrusted, removeTrusted, lockdown, unlock, createBackup, restoreMissing, previewRestore, getLockdown } from '../services/security.js';
import { claimEvent } from '../services/dedupe.js';
import { UserError } from '../utils/errors.js';
import { type Module, requireAdmin, requireOwner, requirePerm, P, ephemeral } from './util.js';

const yn = (b: boolean) => (b ? 'on' : 'off');

async function toggle(i: Parameters<Module['handlers'][string]>[0], label: string, key: 'raidEnabled' | 'spamEnabled' | 'traitorEnabled') {
  const action = i.options.getString('action', true);
  const cur = (await getSettings(i.guildId)).security[key];
  if (action === 'status') {
    requirePerm(i, P.ManageGuild);
    await i.reply({ embeds: [embed(label, `Currently **${yn(cur)}**.`)], flags: ephemeral });
    return;
  }
  requireOwner(i); // changing protection requires the server owner
  await updateSection(i.guildId, 'security', { [key]: action === 'on' });
  await i.reply({ embeds: [embed(label, `Now **${action}**.`, action === 'on' ? 'ok' : 'warn')], flags: ephemeral });
}

export const security: Module = {
  name: 'security',
  build: (g) => g.setName('security').setDescription('Anti-raid and anti-nuke protection')
    .addSubcommand((c) => c.setName('status').setDescription('Show protection status and thresholds'))
    .addSubcommand((c) => c.setName('lockdown').setDescription('Lock text channels now')
      .addIntegerOption((o) => o.setName('minutes').setDescription('Duration').setMinValue(1).setMaxValue(1440))
      .addStringOption((o) => o.setName('reason').setDescription('Reason').setMaxLength(200)))
    .addSubcommand((c) => c.setName('unlock').setDescription('End lockdown and restore channel permissions'))
    .addSubcommand((c) => c.setName('antiraid').setDescription('Anti-raid on/off/status (on/off: owner only)')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'on', value: 'on' }, { name: 'off', value: 'off' }, { name: 'status', value: 'status' })))
    .addSubcommand((c) => c.setName('antispam').setDescription('Anti-spam on/off/status (on/off: owner only)')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'on', value: 'on' }, { name: 'off', value: 'off' }, { name: 'status', value: 'status' })))
    .addSubcommand((c) => c.setName('antitrait').setDescription('Anti-traitor on/off/status/incidents/monitor/strict (changes: owner only)')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices(
        { name: 'on', value: 'on' }, { name: 'off', value: 'off' }, { name: 'status', value: 'status' }, { name: 'incidents', value: 'incidents' },
        { name: 'monitor', value: 'monitor' }, { name: 'strict', value: 'strict' })))
    .addSubcommand((c) => c.setName('trust').setDescription('Manage trusted users (owner only)')
      .addStringOption((o) => o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'add', value: 'add' }, { name: 'remove', value: 'remove' }, { name: 'list', value: 'list' }))
      .addUserOption((o) => o.setName('user').setDescription('User (for add/remove)')))
    .addSubcommand((c) => c.setName('incidents').setDescription('Recent security incidents')
      .addIntegerOption((o) => o.setName('limit').setDescription('How many (default 8)').setMinValue(1).setMaxValue(15)))
    .addSubcommand((c) => c.setName('logchannel').setDescription('Set the security log channel')
      .addChannelOption((o) => o.setName('channel').setDescription('Text channel').setRequired(true)))
    .addSubcommand((c) => c.setName('backup').setDescription('Snapshot roles and channels (owner only)'))
    .addSubcommand((c) => c.setName('restore').setDescription('Recreate roles/channels missing since a backup (owner only)')
      .addStringOption((o) => o.setName('backup_id').setDescription('Backup ID (default latest)'))),
  handlers: {
    async status(i) {
      requirePerm(i, P.ManageGuild);
      const s = await getSettings(i.guildId);
      const x = s.security;
      const lk = await getLockdown(i.guildId);
      const e = embed('Security status').addFields(
        { name: 'Protection', value: `Master **${yn(x.enabled)}**\nAnti-raid **${yn(x.raidEnabled)}**\nAnti-spam **${yn(x.spamEnabled)}**\nAnti-traitor **${yn(x.traitorEnabled)}** (${x.traitorMode})`, inline: true },
        { name: 'Raid', value: `${x.raidJoinCount} joins / ${x.raidJoinWindowSec}s\nCoordinated ${x.coordUsers} users / ${x.coordWindowSec}s\nQuarantine ${yn(x.raidQuarantine)}\nAuto-lockdown ${yn(x.autoLockdown)} (${x.lockdownMinutes}m)`, inline: true },
        { name: 'Messages', value: `Mentions are never punished\nFlood ${x.spamCount}/${x.spamWindowSec}s\nRepeats ${x.repeatCount}\nLinks ${yn(x.blockLinks)} · Phishing ${yn(x.phishing)}`, inline: true },
        { name: 'Anti-nuke', value: `Mode **${x.nukeMode}** · response **${x.punishNukers}**\nChannels ${x.nukeChannelDeletes} · Roles ${x.nukeRoleDeletes}\nBans ${x.nukeBans} · Webhooks ${x.nukeWebhooks} per ${x.nukeWindowSec}s`, inline: true },
        { name: 'Lockdown', value: lk ? `Active until <t:${Math.floor(lk.endsAt.getTime() / 1000)}:R>\n${lk.reason.slice(0, 100)}` : 'Off', inline: true },
        { name: 'Log channel', value: s.secLogChannel ? `<#${s.secLogChannel}>` : 'not set', inline: true },
      );
      await i.reply({ embeds: [e], flags: ephemeral });
    },
    async antiraid(i) { await toggle(i, 'Anti-raid', 'raidEnabled'); },
    async antispam(i) { await toggle(i, 'Anti-spam', 'spamEnabled'); },
    async antitrait(i) {
      const action = i.options.getString('action', true);
      if (action === 'incidents') return handlers.incidents(i);
      if (action === 'monitor' || action === 'strict') {
        requireOwner(i);
        await updateSection(i.guildId, 'security', { traitorMode: action });
        await i.reply({ embeds: [embed('Anti-traitor', action === 'strict' ? 'Strict: a staff member identified by the audit log committing destructive actions loses manageable dangerous roles and is timed out for 28 days where Discord permits.' : 'Monitor-only: incidents and alerts, no action against staff.', 'warn')], flags: ephemeral });
        return;
      }
      await toggle(i, 'Anti-traitor', 'traitorEnabled');
    },
    async lockdown(i) {
      requireAdmin(i);
      await i.deferReply({ flags: ephemeral });
      const res = await lockdown(i.guild, i.options.getString('reason') ?? `Manual by ${i.user.tag}`, i.options.getInteger('minutes') ?? (await getSettings(i.guildId)).security.lockdownMinutes);
      await i.editReply({ embeds: [embed('Lockdown', res, 'warn')] });
    },
    async unlock(i) {
      requireAdmin(i);
      await i.deferReply({ flags: ephemeral });
      const n = await unlock(i.guild, `unlock by ${i.user.tag}`);
      await i.editReply({ embeds: [embed('Unlock', !n ? 'No lockdown is active.' : `Restored ${n.restored} channels.${n.skipped.length ? `\nLeft untouched (${n.skipped.length}): ${n.skipped.slice(0, 8).map((k) => `<#${k.id}> ${k.reason}`).join('; ')}` : ''}`)] });
    },
    async trust(i) {
      requireOwner(i);
      const action = i.options.getString('action', true);
      if (action === 'list') {
        const rows = await prisma.trustedUser.findMany({ where: { guildId: i.guildId } });
        await i.reply({ embeds: [embed('Trusted users', rows.length ? rows.map((r) => `<@${r.userId}>`).join('\n') : 'None (the owner and this bot are always trusted).')], flags: ephemeral });
        return;
      }
      const user = i.options.getUser('user');
      if (!user) throw new UserError('Choose a user.');
      if (action === 'add') await addTrusted(i.guildId, user.id, i.user.id);
      else if (!(await removeTrusted(i.guildId, user.id))) throw new UserError('That user was not trusted.');
      await i.reply({ embeds: [embed('Trusted users', `${user} ${action === 'add' ? 'is now trusted' : 'is no longer trusted'}.`)], flags: ephemeral });
    },
    async incidents(i) {
      requirePerm(i, P.ManageGuild);
      const rows = await prisma.securityIncident.findMany({ where: { guildId: i.guildId }, orderBy: { createdAt: 'desc' }, take: i.options.getInteger('limit') ?? 8 });
      const e: EmbedBuilder = embed('Security incidents', rows.length ? undefined : 'No incidents recorded.');
      for (const r of rows) e.addFields({ name: `${r.kind} · ${r.severity}`, value: `<t:${Math.floor(r.createdAt.getTime() / 1000)}:R> · ${r.actorId ? `<@${r.actorId}>${r.attributed ? '' : ' (unverified)'}` : 'unattributed'}\n${r.response.slice(0, 200) || 'logged'}` });
      await i.reply({ embeds: [e], flags: ephemeral });
    },
    async logchannel(i) {
      requirePerm(i, P.ManageGuild);
      const ch = i.options.getChannel('channel', true);
      if (!ch.isTextBased()) throw new UserError('Choose a text channel.');
      await setChannels(i.guildId, { secLogChannel: ch.id });
      await i.reply({ embeds: [embed('Security log', `Incidents will be posted in <#${ch.id}>.`)], flags: ephemeral });
    },
    async backup(i) {
      requireOwner(i);
      await i.deferReply({ flags: ephemeral });
      const b = await createBackup(i.guild, `manual by ${i.user.id}`);
      await i.editReply({ embeds: [embed('Backup created', `${fmt(b.roles)} roles and ${fmt(b.channels)} channels saved.\nID \`${b.id}\``)] });
    },
    async restore(i) {
      requireOwner(i);
      await i.deferReply({ flags: ephemeral });
      const pv = await previewRestore(i.guild, i.options.getString('backup_id') ?? undefined);
      if (!pv) throw new UserError('No backup found.');
      const p = pv.plan;
      const e = embed('Restore preview', `Backup \`${pv.backupId}\` from <t:${Math.floor(pv.createdAt.getTime() / 1000)}:f>. Nothing has changed yet.`, 'warn').addFields(
        { name: `Roles to recreate (${p.rolesToCreate.length})`, value: p.rolesToCreate.map((r) => r.name).slice(0, 15).join(', ') || 'none', inline: true },
        { name: `Channels to recreate (${p.channelsToCreate.length})`, value: p.channelsToCreate.map((c) => c.name).slice(0, 15).join(', ') || 'none', inline: true },
        { name: 'Not recoverable', value: 'Messages, original IDs, member role assignments, threads, integrations' + (p.unsupported.length ? `\nSkipped unsupported channel types: ${p.unsupported.map((u) => u.name).slice(0, 8).join(', ')}` : '') },
        { name: 'Already present', value: `${p.presentRoles} roles, ${p.presentChannels} channels (never modified)` },
      );
      const empty = !p.rolesToCreate.length && !p.channelsToCreate.length;
      const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId(`rs:confirm:${pv.backupId}:${Date.now()}`).setLabel('Confirm restore').setStyle(ButtonStyle.Danger).setDisabled(empty),
        new ButtonBuilder().setCustomId('rs:cancel:x').setLabel('Cancel').setStyle(ButtonStyle.Secondary));
      await i.editReply({ embeds: [e], components: [row] });
    },
  },
};
const handlers = security.handlers;

const RESTORE_TTL_MS = 5 * 60_000;
/** Confirm/cancel button for a restore preview. Owner only, expires after 5 minutes, executes at most once. */
export async function handleRestoreButton(i: ButtonInteraction) {
  const [, action, backupId, ts] = i.customId.split(':');
  if (!i.inCachedGuild() || i.user.id !== i.guild.ownerId) throw new UserError('Only the server owner can do this.');
  if (action === 'cancel') { await i.update({ embeds: [embed('Restore', 'Cancelled. Nothing was changed.')], components: [] }); return; }
  if (Date.now() - Number(ts) > RESTORE_TTL_MS) { await i.update({ embeds: [embed('Restore', 'Preview expired. Run restore again.', 'warn')], components: [] }); return; }
  if (!(await claimEvent(`rs:${i.message.id}`))) { await i.reply({ content: 'This restore was already confirmed.', flags: MessageFlags.Ephemeral }); return; }
  await i.update({ embeds: [embed('Restore', 'Restoring...', 'warn')], components: [] });
  const r = await restoreMissing(i.guild, backupId);
  if (!r) throw new UserError('Backup no longer exists.');
  await i.editReply({ embeds: [embed('Restore', `From backup \`${r.backupId}\`: recreated ${r.rolesMade} roles and ${r.channelsMade} channels (${r.failed} failed).\nRecreated objects have **new IDs**; message history and member role assignments are not restored.`, 'warn')], components: [] });
}
