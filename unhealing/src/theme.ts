import { EmbedBuilder } from 'discord.js';

export const BRAND = 'UNHEALING';
export const TAGLINE = 'YOUR SERVER. OUR PROTECTION.';
export const COLORS = { base: 0x9b8de1, ok: 0x71c9ae, warn: 0xe6b76f, danger: 0xe87b91 } as const;
export const CURRENCY = 'Shards';
export const VERSION = 'V4';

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
