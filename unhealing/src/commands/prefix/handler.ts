import type { Message } from 'discord.js';
import { buildCommand } from '../index.js';
import { helpPayload } from '../help.js';
import { claimEvent } from '../../services/dedupe.js';
import { runCommand, errorEmbed } from '../run.js';
import { PrefixContext, isTextChannel, resolveOptions } from './adapter.js';
import { parseCommand, stripPrefix, type GroupDef } from './parser.js';

let groups: GroupDef[] | null = null;
const defs = (): GroupDef[] => (groups ??= buildCommand().toJSON().options as unknown as GroupDef[]);

/** Returns true if the message was a text command (handled or rejected), false if it is an ordinary message. */
export async function handlePrefixMessage(msg: Message): Promise<boolean> {
  if (msg.author.bot || !msg.inGuild()) return false;
  const rest = stripPrefix(msg.content);
  if (rest === null) return false;
  if (!isTextChannel(msg)) return true;
  if (!(await claimEvent(`msg:${msg.id}`))) return true; // another instance already runs this command
  try {
    if (rest === '' || /^help$/i.test(rest)) { await msg.reply({ ...helpPayload('home', msg.author.id), allowedMentions: { parse: [], repliedUser: false } }); return true; }
    if (/^setup(?:\s|$)/i.test(rest)) { await msg.reply({content:'Use /setup for the private server builder.',allowedMentions:{parse:[],repliedUser:false}});return true; }
    const parsed = parseCommand(rest, defs());
    const sub = defs().find((g) => g.name === parsed.subcommandGroup)!.options!.find((s) => s.name === parsed.subcommand)!;
    const ctx = new PrefixContext(msg, await resolveOptions(msg, sub, parsed));
    await runCommand(ctx.asCtx(), parsed.subcommandGroup, parsed.subcommand);
  } catch (e) {
    await msg.reply({ embeds: [errorEmbed(e)], allowedMentions: { repliedUser: false } }).catch(() => undefined);
  }
  return true;
}
