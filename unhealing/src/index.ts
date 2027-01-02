import 'dotenv/config';
import { ApplicationIntegrationType, Client, Events, GatewayIntentBits, Partials, REST, Routes, ActivityType } from 'discord.js';
import { loadEnv } from './config/env.js';
import { prisma } from './db.js';
import { buildRegisteredCommand } from './commands/index.js';
import { buildSetupCommand } from './commands/setup.js';
import { buildShortCommands } from './commands/shortcuts.js';
import { buildTicketOptionsCommand } from './services/ticket-controls.js';
import { buildBoosterCommand } from './services/booster-rewards.js';
import { buildLegacyMusicCommand } from './commands/music.js';
import { buildSocialCommand } from './commands/social.js';
import { initMusic, musicReady, startMusicCompanions, stopMusic } from './services/music/player.js';
import { registerEvents } from './events/guild.js';
import { startScheduler, stopScheduler } from './jobs/scheduler.js';
import { startHealth } from './health.js';
import { log } from './utils/logger.js';
import { TAGLINE } from './theme.js';
import { fitCommand, commandSize } from './services/command-budget.js';

async function waitForDatabase(attempts = 10) {
  for (let n = 1; n <= attempts; n++) {
    try { await prisma.$queryRaw`SELECT 1`; return; }
    catch (err) { log.warn('database not ready', { attempt: n, err: (err as Error).message.split('\n').pop() }); await new Promise((r) => setTimeout(r, Math.min(2000 * n, 10_000))); }
  }
  throw new Error('Database unreachable. Check DATABASE_URL and that the Railway Postgres service is running.');
}

async function main() {
  const env = loadEnv();
  process.env.LOG_LEVEL = env.LOG_LEVEL;
  await waitForDatabase();
  log.info('database ready');

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildWebhooks, GatewayIntentBits.GuildVoiceStates, GatewayIntentBits.GuildMessageReactions, GatewayIntentBits.GuildMessages, GatewayIntentBits.DirectMessages, GatewayIntentBits.MessageContent],
    partials: [Partials.GuildMember, Partials.Channel, Partials.Message, Partials.Reaction, Partials.User],
    allowedMentions: { parse: [] },
  });
  registerEvents(client);
  initMusic(client);

  const health = startHealth(client, env.PORT);

  client.once(Events.ClientReady, async (c) => {
    log.info('ready', { tag: c.user.tag, guilds: c.guilds.cache.size });
    musicReady(c);
    void startMusicCompanions(c).catch(()=>log.warn('audio companion startup failed; main bot remains online'));
    c.user.setPresence({ activities: [{ name: TAGLINE, type: ActivityType.Watching }] });
    try {
      const rest = new REST().setToken(env.DISCORD_TOKEN);
      // DM commands must be global. Detect User Install support rather than assuming the portal is configured.
      let userInstall = false;
      try {
        const application = await c.application.fetch();
        userInstall = Object.hasOwn(application.integrationTypesConfig ?? {}, ApplicationIntegrationType.UserInstall);
      } catch { log.warn('Could not check User Install; bot-DM commands remain available'); }
      const makeBody = (personal: boolean) => [buildRegisteredCommand(), buildLegacyMusicCommand().toJSON(), buildSocialCommand(personal).toJSON(), ...buildShortCommands(), buildSetupCommand().toJSON(), buildTicketOptionsCommand().toJSON(), buildBoosterCommand().toJSON()].map(command => {
        const before = commandSize(command);
        const fitted = fitCommand(command);
        if (fitted !== command) log.info(`Slash command /${command.name} compacted: ${before} -> ${commandSize(fitted)} characters`);
        return fitted;
      });
      let body = makeBody(userInstall);
      try {
        await rest.put(Routes.applicationCommands(env.DISCORD_CLIENT_ID), { body });
      } catch (err) {
        if (!userInstall) throw err;
        log.warn('User Install command registration failed; retrying with guild and bot-DM contexts');
        userInstall = false;
        body = makeBody(false);
        await rest.put(Routes.applicationCommands(env.DISCORD_CLIENT_ID), { body });
      }
      if (env.DEV_GUILD_ID) {
        // Mirror commands for fast guild testing; these fields are global-only.
        const guildBody = body.map(({ contexts: _contexts, integration_types: _types, dm_permission: _dm, ...command }) => command);
        await rest.put(Routes.applicationGuildCommands(env.DISCORD_CLIENT_ID, env.DEV_GUILD_ID), { body: guildBody });
      }
      log.info('commands registered', { scope: env.DEV_GUILD_ID ? 'global + guild' : 'global', userInstall });
    } catch (err) { log.error('command registration failed: ' + (err instanceof Error ? err.message : String(err)), { err }); }
    await startScheduler(c);
  });

  let closing = false;
  const shutdown = async (sig: string) => {
    if (closing) return; closing = true;
    log.info('shutting down', { sig });
    stopScheduler(); health.close();
    await stopMusic(client);
    await client.destroy();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('unhandledRejection', (err) => log.error('unhandledRejection', { err }));
  process.on('uncaughtException', (err) => { log.error('uncaughtException', { err }); void shutdown('uncaughtException'); });

  await client.login(env.DISCORD_TOKEN);
}

main().catch((err) => { log.error('fatal', { err }); process.exit(1); });
