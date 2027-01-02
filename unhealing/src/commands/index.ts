import { ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { security } from './security.js';
import { mod } from './mod.js';
import { welcome, giveaway, level, ticket } from './community.js';
import { admin } from './admin.js';
import { music } from './music.js';
import { social } from './social.js';
import { help } from './help.js';
import { club, events, games, members, birthday } from './club.js';
import { logs, management } from './audit.js';
import { rewards } from './rewards.js';
import { voicemaster } from './voicemaster.js';
import { rolepanel, communityplus } from './communityplus.js';
import { studio, workflow } from './studio.js';
import { staffplus } from './staffplus.js';
import { control } from './control.js';
import { controlGroups } from '../services/control-help.js';
import type { Handler, Module } from './util.js';

export const modules: Module[] = [security, mod, welcome, giveaway, level, ticket, admin, music, social, help, club, events, games, members, birthday, logs, management, rewards, voicemaster, rolepanel, communityplus, studio, staffplus, workflow, control];

export function buildCommand() {
  const cmd = new SlashCommandBuilder().setName('unhealing').setDescription('Overhype — legacy command menu').setIntegrationTypes(ApplicationIntegrationType.GuildInstall).setContexts(InteractionContextType.Guild, InteractionContextType.BotDM);
  for (const m of modules) cmd.addSubcommandGroup((g) => m.build(g));
  return cmd;
}

export function buildRegisteredCommand() {
  const full=buildCommand().toJSON();
  return {...full,options:full.options?.filter(o=>!(controlGroups as readonly string[]).includes(o.name))};
}

export function findHandler(group: string | null, sub: string): Handler | undefined {
  return modules.find((m) => m.name === group)?.handlers[sub];
}
