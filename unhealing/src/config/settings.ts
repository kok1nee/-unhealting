import { z } from 'zod';
import { prisma } from '../db.js';
import { DEFAULT_TICKET_CHOICES, DEFAULT_TICKET_TITLE, DEFAULT_TICKET_MESSAGE, validTicketChoices } from '../services/ticket-options.js';
import { isWelcomeMedia, welcomeStyles } from '../services/welcome-core.js';

const n = (d: number, min = 0, max = 1_000_000_000) => z.number().int().min(min).max(max).default(d);
const id = z.string().regex(/^\d{15,25}$/).nullable().default(null);

export const securitySchema = z.object({
  enabled: z.boolean().default(true),
  raidJoinCount: n(8, 2, 100),
  raidJoinWindowSec: n(10, 2, 300),
  minAccountAgeHours: n(0, 0, 24 * 365),
  spamCount: n(7, 3, 50),
  spamWindowSec: n(8, 2, 120),
  repeatCount: n(4, 2, 20),
  blockLinks: z.boolean().default(true),
  linkDenylist: z.array(z.string().max(100)).max(100).default([]),
  nukeChannelDeletes: n(3, 1, 50),
  channelDeleteWindowSec: n(20, 5, 600),
  nukeRoleDeletes: n(3, 1, 50),
  nukeBans: n(4, 1, 50),
  nukeWebhooks: n(3, 1, 50),
  nukeWindowSec: n(30, 5, 600),
  autoLockdown: z.boolean().default(true),
  lockdownMinutes: n(15, 1, 1440),
  punishNukers: z.enum(['none', 'strip', 'kick', 'ban']).default('strip'),
  blockUnauthorizedBots: z.boolean().default(true),
  alertOwner: z.boolean().default(true),
});

export const moderationSchema = z.object({
  warnTimeoutAt: n(3, 0, 50),
  warnTimeoutMinutes: n(60, 1, 40320),
  warnKickAt: n(5, 0, 50),
  warnBanAt: n(0, 0, 50),
  dmOnAction: z.boolean().default(true),
});

export const welcomeSchema = z.object({
  enabled: z.boolean().default(false),
  channelId: id,
  title: z.string().max(200).default('Welcome to {server}'),
  message: z.string().max(1500).default('Welcome {user}! You are member #{count}.'),
  cardStyle: z.enum(welcomeStyles).default('night-drive'),
  mediaUrl: z.string().max(1500).refine(isWelcomeMedia,'Use a direct HTTPS media URL from Discord attachments, Tenor media or Giphy media.').nullable().default(null),
  goodbyeEnabled: z.boolean().default(false),
  goodbyeChannelId: id,
  goodbyeMessage: z.string().max(1500).default('{username} has left {server}.'),
  autoroleId: id,
  verificationRoleId: id,
  announcementChannelId: id,
});

export const economySchema = z.object({
  startingBalance: n(500, 0, 1_000_000_000),
  dailyReward: n(250, 0, 1_000_000_000),
  workMin: n(50, 0, 1_000_000_000),
  workMax: n(150, 0, 1_000_000_000),
  workCooldownMin: n(60, 1, 10080),
  dailyCooldownMin: n(1440, 1, 10080),
});

export const casinoSchema = z.object({
  enabled: z.boolean().default(true),
  minBet: n(10, 1, 1_000_000_000),
  maxBet: n(5000, 1, 1_000_000_000),
  dailyWagerLimit: n(50_000, 1, 1_000_000_000),
  cooldownSec: n(5, 0, 3600),
});

export const levelingSchema = z.object({
  enabled: z.boolean().default(true),
  xpMin: n(15, 1, 1000),
  xpMax: n(25, 1, 1000),
  cooldownSec: n(60, 10, 3600),
  announce: z.boolean().default(true),
  announceChannelId: id,
  roleRewards: z.array(z.object({ level: z.number().int().min(1).max(1000), roleId: z.string() })).max(25).default([]),
});

export const ticketsSchema = z.object({
  categoryId: id,
  staffRoleId: id,
  transcriptChannelId: id,
  mediaUrl: z.string().max(1500).refine(isWelcomeMedia,'Use a direct HTTPS media URL from Discord attachments, Tenor media or Giphy media.').nullable().default(null),
  transcripts: z.boolean().default(true),
  maxOpenPerUser: n(1, 1, 10),
  panelTitle: z.string().trim().min(1).max(200).default(DEFAULT_TICKET_TITLE),
  panelMessage: z.string().trim().min(1).max(1500).default(DEFAULT_TICKET_MESSAGE),
  choices: z.array(z.string().trim().min(1).max(80)).refine(validTicketChoices, 'Choose 1–10 distinct ticket labels.').default([...DEFAULT_TICKET_CHOICES]),
  disabledChoices: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
  panelRefs: z.array(z.object({channelId:z.string().regex(/^\d{15,25}$/),messageId:z.string().regex(/^\d{15,25}$/)})).max(25).default([]),
});

export const schemas = {
  security: securitySchema, moderation: moderationSchema, welcome: welcomeSchema,
  economy: economySchema, casino: casinoSchema, leveling: levelingSchema, tickets: ticketsSchema,
} as const;
export type SectionName = keyof typeof schemas;
export type SecuritySettings = z.infer<typeof securitySchema>;
export type ModerationSettings = z.infer<typeof moderationSchema>;
export type WelcomeSettings = z.infer<typeof welcomeSchema>;
export type EconomySettings = z.infer<typeof economySchema>;
export type CasinoSettings = z.infer<typeof casinoSchema>;
export type LevelingSettings = z.infer<typeof levelingSchema>;
export type TicketSettings = z.infer<typeof ticketsSchema>;

export interface GuildSettings {
  security: SecuritySettings; moderation: ModerationSettings; welcome: WelcomeSettings;
  economy: EconomySettings; casino: CasinoSettings; leveling: LevelingSettings; tickets: TicketSettings;
  modLogChannel: string | null; secLogChannel: string | null; logChannel: string | null;
  lockdownUntil: Date | null;
}

const cache = new Map<string, { at: number; value: GuildSettings }>();
const TTL = 15_000;

export function parseSettings(row: Record<string, any> | null): GuildSettings {
  const r = row ?? {};
  return {
    security: securitySchema.parse(r.security ?? {}),
    moderation: moderationSchema.parse(r.moderation ?? {}),
    welcome: welcomeSchema.parse(r.welcome ?? {}),
    economy: economySchema.parse(r.economy ?? {}),
    casino: casinoSchema.parse(r.casino ?? {}),
    leveling: levelingSchema.parse(r.leveling ?? {}),
    tickets: ticketsSchema.parse(r.tickets ?? {}),
    modLogChannel: r.modLogChannel ?? null, secLogChannel: r.secLogChannel ?? null,
    logChannel: r.logChannel ?? null, lockdownUntil: r.lockdownUntil ?? null,
  };
}

export async function getSettings(guildId: string): Promise<GuildSettings> {
  const hit = cache.get(guildId);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const row = await prisma.guildConfig.findUnique({ where: { guildId } });
  let value: GuildSettings;
  try { value = parseSettings(row); } catch { value = parseSettings(null); }
  cache.set(guildId, { at: Date.now(), value });
  return value;
}

/** Ticket availability is security-sensitive: read fresh, not from the 15-second cache. */
export async function getTicketSettings(guildId:string):Promise<TicketSettings> {
  const row=await prisma.guildConfig.findUnique({where:{guildId},select:{tickets:true}});
  return ticketsSchema.parse(row?.tickets??{});
}
/** Atomic partial changes; simultaneous staff actions cannot silently overwrite each other. */
export async function mutateTicketSettings(guildId:string,patch:(current:TicketSettings)=>Record<string,unknown>):Promise<TicketSettings> {
  for(let attempt=0;attempt<5;attempt++) {
    try {
      const next=await prisma.$transaction(async tx=>{
        const row=await tx.guildConfig.findUnique({where:{guildId},select:{tickets:true}});
        const current=ticketsSchema.parse(row?.tickets??{});
        const parsed=ticketsSchema.parse({...current,...patch(current)});
        const value={...parsed,disabledChoices:[...new Set(parsed.disabledChoices)].filter(c=>parsed.choices.includes(c))};
        await tx.guildConfig.upsert({where:{guildId},create:{guildId,tickets:value},update:{tickets:value}});
        return value;
      },{isolationLevel:'Serializable'});
      cache.delete(guildId);
      return next;
    } catch(e) {
      if(attempt<4&&['P2002','P2034'].includes((e as {code?:string})?.code??''))continue;
      throw e;
    }
  }
  throw new Error('Ticket configuration could not be saved. Try again.');
}

/** Validate and merge a partial update into one settings section. Throws ZodError on invalid input. */
export async function updateSection<S extends SectionName>(guildId: string, section: S, patch: Record<string, unknown>) {
  if(section==='tickets')return mutateTicketSettings(guildId,()=>patch);
  const current = (await getSettings(guildId))[section];
  const next = schemas[section].parse({ ...current, ...patch });
  await prisma.guildConfig.upsert({
    where: { guildId }, create: { guildId, [section]: next }, update: { [section]: next },
  });
  cache.delete(guildId);
  return next;
}

export async function setChannels(guildId: string, patch: { modLogChannel?: string | null; secLogChannel?: string | null; logChannel?: string | null }) {
  await prisma.guildConfig.upsert({ where: { guildId }, create: { guildId, ...patch }, update: patch });
  cache.delete(guildId);
}

export function invalidate(guildId: string) { cache.delete(guildId); }
