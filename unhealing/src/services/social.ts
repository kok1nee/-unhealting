import { readFile } from 'node:fs/promises';
import { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ButtonInteraction, type ChatInputCommandInteraction, type Message } from 'discord.js';
import { sectionEmbed } from '../theme.js';
import { allow } from '../utils/rateLimit.js';
import { UserError } from '../utils/errors.js';
import { log } from '../utils/logger.js';
import { labels, parseSocialText, socialCaption, socialButtonId, parseSocialButton, parseGifResults, type SocialAction, type GifResult } from './social-core.js';

const cache = new Map<SocialAction, { gifs: GifResult[]; expires: number }>();
const pending = new Map<SocialAction, Promise<GifResult[]>>();
const fallbackFiles = new Map<SocialAction, Buffer>();
const TTL = 10 * 60_000;
const NO_MENTIONS = { parse: [] as never[], repliedUser: false };
async function refill(action: SocialAction): Promise<GifResult[]> {
  const existing = pending.get(action);
  if (existing) return existing;
  const request = (async () => {
    try {
      const res = await fetch(`https://nekos.best/api/v2/${action}?amount=8`, {
        headers: { 'User-Agent': 'UNHEALING/1.0 (+https://github.com/kok1nee/-unhealting)', Accept: 'application/json' },
        signal: AbortSignal.timeout(2800), redirect: 'error',
      });
      if (!res.ok) throw new Error('GIF provider unavailable');
      const gifs = parseGifResults(action, await res.json());
      if (!gifs.length) throw new Error('No valid GIFs');
      cache.set(action, { gifs, expires: Date.now() + TTL });
      return gifs;
    } catch {
      const stale = cache.get(action)?.gifs ?? [];
      // Back off on provider failures rather than hammering the API.
      cache.set(action, { gifs: stale, expires: Date.now() + 45_000 });
      return stale;
    }
  })();
  pending.set(action, request);
  try { return await request; } finally { pending.delete(action); }
}
async function chooseGif(action: SocialAction, previous?: string): Promise<GifResult | undefined> {
  const cached = cache.get(action);
  const gifs = cached && cached.expires > Date.now() ? cached.gifs : await refill(action);
  const alternatives = gifs.filter(g => g.url !== previous);
  const choices = alternatives.length ? alternatives : gifs;
  return choices.length ? choices[Math.floor(Math.random() * choices.length)] : undefined;
}
async function fallback(action: SocialAction) {
  let bytes = fallbackFiles.get(action);
  if (!bytes) {
    bytes = await readFile(new URL(`../../assets/social/${action}.gif`, import.meta.url));
    fallbackFiles.set(action, bytes);
  }
  return new AttachmentBuilder(bytes, { name: `${action}.gif` });
}
function checkRate(userId: string) {
  if (!allow(`social:${userId}`, 4, 10_000)) throw new UserError('Slow down! You can use 4 interactions every 10 seconds.');
}
async function payload(action: SocialAction, actor: string, target: string, previous?: string) {
  const e = sectionEmbed('Social / AFTERHOURS',labels[action].title, socialCaption(action, actor, target));
  const gif = action==='gift'?undefined:await chooseGif(action, previous);
  e.addFields({name:'How to use',value:`\`L!${action} @member\` or \`/interaction ${action}\``});
  const files: AttachmentBuilder[] = [];
  if (gif) {
    e.setImage(gif.url).setFooter({ text: `OVERHYPE • nekos.best${gif.anime ? ` • ${gif.anime}` : ''}` });
  } else {
    files.push(await fallback(action));
    e.setImage(`attachment://${action}.gif`).setFooter({ text: 'OVERHYPE • offline animation' });
  }
  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(new ButtonBuilder()
    .setCustomId(socialButtonId(action, actor, target)).setLabel('New animation').setStyle(ButtonStyle.Secondary).setEmoji('🔄'));
  return { embeds: [e], components: [row], files, allowedMentions: NO_MENTIONS };
}
export async function runSocialSlash(i: ChatInputCommandInteraction, action: SocialAction) {
  checkRate(i.user.id);
  const target = i.options.getUser('user')?.id ?? i.user.id;
  // Acknowledge promptly before doing external requests. Only the first instance can acknowledge.
  await i.deferReply();
  await i.editReply(await payload(action, i.user.id, target));
}
export async function handleSocialMessage(m: Message): Promise<boolean> {
  if (m.author.bot || m.webhookId) return false;
  const parsed = parseSocialText(m.content);
  if (!parsed) return false;
  try {
    checkRate(m.author.id);
    if (parsed.error) throw new UserError(parsed.error);
    await m.reply(await payload(parsed.action, m.author.id, parsed.target ?? m.author.id));
  } catch (err) {
    if (!(err instanceof UserError)) log.error('social message failed', { err });
    await m.reply({ content: err instanceof UserError ? err.message : 'Could not send the interaction. Please try again.', allowedMentions: NO_MENTIONS }).catch(() => undefined);
  }
  return true;
}
export async function handleSocialButton(i: ButtonInteraction): Promise<void> {
  const parsed = parseSocialButton(i.customId);
  if (!parsed || i.user.id !== parsed.actor) {
    await i.reply({ content: 'Only the person who started this interaction can change its GIF.', flags: MessageFlags.Ephemeral });
    return;
  }
  checkRate(i.user.id);
  const previous = i.message.embeds[0]?.image?.url;
  await i.deferUpdate();
  await i.editReply({ ...await payload(parsed.action, parsed.actor, parsed.target, previous), attachments: [] });
}
