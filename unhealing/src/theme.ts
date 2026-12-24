import { EmbedBuilder } from 'discord.js';

export const BRAND = 'UNHEALING';
export const TAGLINE = 'YOUR SERVER. OUR PROTECTION.';
export const COLORS = { base: 0xb5a7f5, ok: 0x8bcbb5, warn: 0xe6ba80, danger: 0xe58a9c } as const;
export const CURRENCY = 'Shards';
export const VERSION = 'V5';

/** Uniform visual system. Preserve supplied titles, descriptions and severity. */
export function embed(title: string, description?: string, tone: keyof typeof COLORS = 'base') {
  const e = new EmbedBuilder().setColor(COLORS[tone]).setAuthor({ name: `${BRAND} / ${VERSION}` })
    .setTitle(title.slice(0, 256) || BRAND).setFooter({ text: `${BRAND}  •  ${TAGLINE}` });
  if (description) e.setDescription(description);
  return e;
}
export function sectionEmbed(section: string, title: string, description?: string, tone: keyof typeof COLORS = 'base') {
  return embed(title, description, tone).setAuthor({ name: `${BRAND} / ${section.toUpperCase()}` });
}
export const fmt = (n: bigint | number) => BigInt(n).toLocaleString('en-US');
