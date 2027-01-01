import { ApplicationIntegrationType, InteractionContextType, SlashCommandBuilder, type SlashCommandSubcommandBuilder, type SlashCommandSubcommandGroupBuilder } from 'discord.js';
import { socialActions, legacySocialActions, type SocialAction } from '../services/social-core.js';
import { runSocialSlash } from '../services/social.js';
import type { Module, Handler } from './util.js';

const descriptions: Record<SocialAction, string> = {
  hug: 'Give someone a hug', kiss: 'Send someone a kiss', cuddle: 'Cuddle with someone', pat: 'Give a friendly head pat',
  slap: 'Send a playful slap reaction', poke: 'Poke someone', bite: 'Send a playful bite reaction', handhold: 'Hold hands with someone',
  highfive:'Give a high five',punch:'Send a pretend punch reaction',dance:'Dance together',stare:'Send a staring reaction',cry:'Send a crying reaction',laugh:'Send a laughing reaction',wave:'Wave hello',gift:'Send a virtual gift',
};
function define(action: SocialAction, sub: SlashCommandSubcommandBuilder) {
  return sub.setName(action).setDescription(descriptions[action])
    .addUserOption(o => o.setName('user').setDescription('Who to interact with (optional)').setRequired(false));
}
export const social: Module = {
  name: 'interaction',
  build(g: SlashCommandSubcommandGroupBuilder) {
    g.setName('interaction').setDescription('Animated social interactions');
    for (const action of socialActions) g.addSubcommand(s => define(action, s));
    return g;
  },
  handlers: Object.fromEntries(socialActions.map(action => [action, ((i) => runSocialSlash(i, action)) as Handler])),
};
export function addLegacySocialCommands(c: SlashCommandBuilder) {
  for (const action of legacySocialActions) c.addSubcommand(s => define(action, s));
  return c;
}
/** Only this dedicated command is user-installable; privileged groups stay guild-installed. */
export function buildSocialCommand(userInstall = false) {
  const c = new SlashCommandBuilder().setName('interaction').setDescription('Animated hugs, kisses and social reactions');
  if (userInstall) {
    c.setIntegrationTypes(ApplicationIntegrationType.GuildInstall, ApplicationIntegrationType.UserInstall)
      .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM, InteractionContextType.PrivateChannel);
  } else {
    c.setIntegrationTypes(ApplicationIntegrationType.GuildInstall)
      .setContexts(InteractionContextType.Guild, InteractionContextType.BotDM);
  }
  for (const action of socialActions) c.addSubcommand(s => define(action, s));
  return c;
}
