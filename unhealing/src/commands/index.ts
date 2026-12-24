import { ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { security } from './security.js';
import { mod } from './mod.js';
import { economy, casinoModule } from './economy.js';
import { welcome, giveaway, level, ticket } from './community.js';
import { admin } from './admin.js';
import { music } from './music.js';
import { social } from './social.js';
import { help } from './help.js';
import type { Handler, Module } from './util.js';

export const modules: Module[] = [security, mod, welcome, giveaway, economy, casinoModule, level, ticket, admin, music, social, help];

export function buildCommand() {
  const cmd = new SlashCommandBuilder().setName('unhealing').setDescription('UNHEALING — your server. our protection.').setIntegrationTypes(ApplicationIntegrationType.GuildInstall).setContexts(InteractionContextType.Guild, InteractionContextType.BotDM);
  for (const m of modules) cmd.addSubcommandGroup((g) => m.build(g));
  return cmd;
}

export function findHandler(group: string | null, sub: string): Handler | undefined {
  return modules.find((m) => m.name === group)?.handlers[sub];
}
