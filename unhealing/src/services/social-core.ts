export const socialActions = ['hug', 'kiss', 'cuddle', 'pat', 'slap', 'poke', 'bite', 'handhold', 'highfive', 'punch', 'dance', 'stare', 'cry', 'laugh', 'wave', 'gift'] as const;
export type SocialAction = typeof socialActions[number];
export const legacySocialActions = ['hug', 'kiss', 'cuddle'] as const;
const actions = new Set<string>(socialActions);
export const isSocialAction = (v: unknown): v is SocialAction => typeof v === 'string' && actions.has(v);
const validId = (v: string) => /^\d{15,25}$/.test(v);

export type SocialText = { action: SocialAction; target: string | null; error?: string };
/** Intentionally handles only social commands; all other prefix commands use the existing parser. */
export function parseSocialText(content: string): SocialText | null {
  const m = /^(?:l!|lowkey!|unhealing!)\s*(?:(?:interaction|social)\s+)?([a-z]+)(?:\s+([\s\S]*))?$/i.exec(content.trim());
  if (!m) return null;
  const action = m[1]!.toLowerCase();
  if (!isSocialAction(action)) return null;
  const raw = (m[2] ?? '').trim();
  if (!raw) return { action, target: null };
  const target = /^<@!?(\d{15,25})>$/.exec(raw)?.[1] ?? raw;
  if (!validId(target)) return { action, target: null, error: `Use L!${action} @user (or a Discord user ID).` };
  return { action, target };
}
export function socialShortcut(rest: string): string {
  const m = /^([a-z]+)(?=\s|$)/i.exec(rest.trim());
  return m && isSocialAction(m[1]!.toLowerCase()) ? `interaction ${rest.trim()}` : rest;
}
export function slashSocialAction(command: string, group: string | null, sub: string | null): SocialAction | null {
  if (!isSocialAction(sub)) return null;
  if (command === 'interaction' && group === null) return sub;
  if (command === 'unhealing' && group === 'interaction') return sub;
  if (command === 'lowkey' && group === null && (legacySocialActions as readonly string[]).includes(sub)) return sub;
  return null;
}
export const labels: Record<SocialAction, { title: string; verb: string; self: string }> = {
  hug: { title: 'HUG', verb: 'hugged', self: 'gave themselves a hug' },
  kiss: { title: 'KISS', verb: 'gave a kiss to', self: 'sent themselves a kiss' },
  cuddle: { title: 'CUDDLE', verb: 'cuddled', self: 'got cozy with a blanket' },
  pat: { title: 'HEAD PAT', verb: 'gave a head pat to', self: 'gave themselves a head pat' },
  slap: { title: 'PLAYFUL SLAP', verb: 'playfully slapped', self: 'facepalmed' },
  poke: { title: 'POKE', verb: 'poked', self: 'poked themselves' },
  bite: { title: 'PLAYFUL BITE', verb: 'playfully nibbled', self: 'pretended to nibble their sleeve' },
  handhold: { title: 'HAND HOLD', verb: 'held hands with', self: 'held their own hands' },
  highfive:{title:'HIGH FIVE',verb:'gave a high five to',self:'celebrated with a high five'},
  punch:{title:'PLAYFUL PUNCH',verb:'sent a pretend punch to',self:'sent a silly action reaction'},
  dance:{title:'DANCE',verb:'danced with',self:'started dancing'},
  stare:{title:'STARE',verb:'stared at',self:'stared dramatically'},
  cry:{title:'CRY',verb:'sent a crying reaction to',self:'sent a crying reaction'},
  laugh:{title:'LAUGH',verb:'laughed with',self:'started laughing'},
  wave:{title:'WAVE',verb:'waved at',self:'waved hello'},
  gift:{title:'GIFT',verb:'sent a virtual gift to',self:'sent themselves a virtual gift'},
};
export function socialCaption(action: SocialAction, actor: string, target: string): string {
  if (!validId(actor) || !validId(target)) throw new Error('Invalid social participant');
  return actor === target ? `<@${actor}> ${labels[action].self}.` : `<@${actor}> ${labels[action].verb} <@${target}>.`;
}
export function socialButtonId(action: SocialAction, actor: string, target: string): string {
  if (!validId(actor) || !validId(target)) throw new Error('Invalid social participant');
  return `social:${action}:${actor}:${target}`;
}
export function parseSocialButton(id: string): { action: SocialAction; actor: string; target: string } | null {
  const [ns, action, actor, target, extra] = id.split(':');
  return ns === 'social' && isSocialAction(action) && actor && target && validId(actor) && validId(target) && extra === undefined ? { action, actor, target } : null;
}
export interface GifResult { url: string; anime: string }
/** Accept only known category GIF URLs from the selected provider, never user-controlled URLs. */
export function parseGifResults(action: SocialAction, value: unknown): GifResult[] {
  if (!value || typeof value !== 'object' || !('results' in value) || !Array.isArray(value.results)) return [];
  const results: GifResult[] = [];
  for (const item of value.results.slice(0, 20)) {
    if (!item || typeof item.url !== 'string') continue;
    try {
      const url = new URL(item.url);
      const pattern = new RegExp(`^/api/v2/${action}/[a-zA-Z0-9_-]+\\.gif$`, 'i');
      if (url.origin !== 'https://nekos.best' || url.username || url.password || url.search || url.hash || !pattern.test(url.pathname)) continue;
      if (results.some(r => r.url === url.href)) continue;
      const anime = typeof item.anime_name === 'string' ? item.anime_name.replace(/[\r\n\u0000-\u001f]/g, ' ').trim().slice(0, 100) : '';
      results.push({ url: url.href, anime });
    } catch { /* invalid provider result */ }
  }
  return results;
}
