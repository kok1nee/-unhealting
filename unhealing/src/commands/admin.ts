import { ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder, type ButtonInteraction, type StringSelectMenuInteraction } from 'discord.js';
import { ZodError } from 'zod';
import { embed, sectionEmbed as panelEmbed } from '../theme.js';
import { panelArt } from '../services/afterhours-art.js';
import { PANEL_SECTIONS, settingsSnapshot } from '../services/panel-core.js';
import { getSettings, schemas, setChannels, updateSection, type SectionName } from '../config/settings.js';
import { UserError } from '../utils/errors.js';
import { type Module, requireAdmin, requireOwner, requirePerm, P, ephemeral } from './util.js';
import { issueDashboardCode } from '../services/dashboard.js';

const SECTIONS: SectionName[] = (Object.keys(schemas) as SectionName[]).filter(s => s !== 'casino' && s !== 'economy');
const sectionOpt = (o: any) => o.setName('section').setDescription('Settings section').setRequired(true).addChoices(...SECTIONS.map((s) => ({ name: s, value: s })));

/** Convert a text option to a typed value: JSON literals, mentions to IDs, "none" to null. */
export function coerce(raw: string): unknown {
  const t = raw.trim();
  const mention = /^<[#@&!]*(\d{15,25})>$/.exec(t);
  if (mention) return mention[1];
  if (/^(none|null)$/i.test(t)) return null;
  try { return JSON.parse(t); } catch { return t; }
}

async function settingsPanel(guildId: string, section: SectionName, artwork=false) {
  const values=(await getSettings(guildId))[section] as Record<string,unknown>;
  const meta=PANEL_SECTIONS[section]??{label:section,description:'Module settings',icon:'⚙️'};
  const status=typeof values.enabled==='boolean'?(values.enabled?'Enabled':'Disabled'):'Configured';
  const e=panelEmbed('Control center',meta.label,'-# MODULE / '+section.toUpperCase()+'\n'+meta.description+'\n\n**STATUS / '+status.toUpperCase()+'**\n\n'+settingsSnapshot(values)).setFooter({text:'UNHEALING • Staff settings / Use admin set to change values'});
  const rows:ActionRowBuilder<any>[]=[new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(new StringSelectMenuBuilder().setCustomId('dash:section').setPlaceholder('Open a settings module').addOptions(SECTIONS.map(s=>({label:PANEL_SECTIONS[s]?.label??s,description:PANEL_SECTIONS[s]?.description??'Settings',value:s,emoji:{name:PANEL_SECTIONS[s]?.icon??'⚙️'},default:s===section}))))];
  const buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder().setCustomId('dash:refresh:'+section).setLabel('Refresh').setStyle(ButtonStyle.Secondary));
  if(hasEnabled(section))buttons.addComponents(new ButtonBuilder().setCustomId('dash:toggle:'+section).setLabel(values.enabled?'Disable module':'Enable module').setStyle(values.enabled?ButtonStyle.Danger:ButtonStyle.Success));
  rows.push(buttons);
  return {...panelArt(e,'control',artwork),components:rows};
}
const hasEnabled = (s: SectionName) => 'enabled' in (schemas[s] as any).shape;

export async function handleDashSelect(i: StringSelectMenuInteraction<'cached'>) {
  requireAdmin(i);
  const section = i.values[0] as SectionName;
  if (!SECTIONS.includes(section)) throw new UserError('Unknown section.');
  await i.update({...await settingsPanel(i.guildId,section,i.appPermissions?.has(P.AttachFiles)===true),attachments:[]});
}
export async function handleDashButton(i: ButtonInteraction<'cached'>) {
  requireAdmin(i);
  const [,action,rawSection]=i.customId.split(':');
  const section=rawSection as SectionName;
  if(!SECTIONS.includes(section))throw new UserError('Unknown section.');
  if(action==='refresh'){await i.update({...await settingsPanel(i.guildId,section,i.appPermissions?.has(P.AttachFiles)===true),attachments:[]});return;}
  if(action!=='toggle')throw new UserError('Unknown dashboard control.');
  if (section === 'security') requireOwner(i as unknown as import('./util.js').Ctx);
  if (!SECTIONS.includes(section) || !hasEnabled(section)) throw new UserError('Nothing to toggle.');
  const cur = (await getSettings(i.guildId))[section] as { enabled: boolean };
  await updateSection(i.guildId, section, { enabled: !cur.enabled });
  await i.update({...await settingsPanel(i.guildId,section,i.appPermissions?.has(P.AttachFiles)===true),attachments:[]});
}

export const admin: Module = {
  name: 'admin',
  build: (g) => g.setName('admin').setDescription('Administrator dashboard')
    .addSubcommand((c) => c.setName('dashboard').setDescription('Interactive settings dashboard'))
    .addSubcommand((c) => c.setName('web').setDescription('Open the private owner web dashboard'))
    .addSubcommand((c) => c.setName('set').setDescription('Change a setting (validated)').addStringOption(sectionOpt)
      .addStringOption((o) => o.setName('key').setDescription('Setting name, see dashboard').setRequired(true).setMaxLength(40))
      .addStringOption((o) => o.setName('value').setDescription('Value: number, true/false, text, #channel, @role, none').setRequired(true).setMaxLength(1500)))
    .addSubcommand((c) => c.setName('logs').setDescription('Set a log channel')
      .addStringOption((o) => o.setName('type').setDescription('Log type').setRequired(true).addChoices({ name: 'moderation', value: 'modLogChannel' }, { name: 'security', value: 'secLogChannel' }, { name: 'general (tickets)', value: 'logChannel' }))
      .addChannelOption((o) => o.setName('channel').setDescription('Text channel').setRequired(true))),
  handlers: {
    async web(i) {
      requireOwner(i);
      if ('isPrefix' in i) throw new UserError('Use /unhealing admin web to receive a private one-time code.');
      const access = issueDashboardCode(i.guild,i.user.id);
      await i.reply({embeds:[embed('Owner web dashboard', 'Open '+access.url+'\n\nPrivate one-time code: \x60'+access.code+'\x60\nExpires in 5 minutes. Never share this code.')],flags:ephemeral});
    },
    async dashboard(i) {
      requireAdmin(i);
      if ('isPrefix' in i) throw new UserError('The dashboard uses private buttons and menus: run /unhealing admin dashboard.');
      await i.reply({ ...await settingsPanel(i.guildId,'security',i.appPermissions?.has(P.AttachFiles)===true), flags: ephemeral });
    },
    async set(i) {
      requireAdmin(i);
      const section = i.options.getString('section', true) as SectionName;
      if (section === 'security') requireOwner(i);
      if (!SECTIONS.includes(section)) throw new UserError('Unknown settings section.');
      const key = i.options.getString('key', true);
      if (!(key in (schemas[section] as any).shape)) throw new UserError(`Unknown key \`${key}\` for ${section}. Keys: ${Object.keys((schemas[section] as any).shape).join(', ')}`);
      try {
        if(section==='leveling'&&key==='roleRewards')throw new UserError('Use /rewards set or /rewards remove for validated role rewards.');
        const next = await updateSection(i.guildId, section, { [key]: coerce(i.options.getString('value', true)) });
        await i.reply({ embeds: [embed('Setting saved', `\`${section}.${key}\` = ${JSON.stringify((next as any)[key])}`)], flags: ephemeral });
      } catch (e) {
        if (e instanceof ZodError) throw new UserError(`Invalid value: ${e.issues.map((x) => x.message).join('; ')}`);
        throw e;
      }
    },
    async logs(i) {
      requirePerm(i, P.ManageGuild);
      if (i.options.getString('type', true) === 'secLogChannel') requireOwner(i);
      const ch = i.options.getChannel('channel', true);
      if (!ch.isTextBased()) throw new UserError('Choose a text channel.');
      await setChannels(i.guildId, { [i.options.getString('type', true)]: ch.id });
      await i.reply({ embeds: [embed('Log channel', `Set to <#${ch.id}>.`)], flags: ephemeral });
    },
  },
};
