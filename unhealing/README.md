# UNHEALING

*YOUR SERVER. OUR PROTECTION.* — TypeScript · discord.js 14 · PostgreSQL · Prisma. Everything is under one slash command, `/unhealing <group> <subcommand>`.

This lives in `unhealing/` next to the legacy TitanBot code; it shares nothing with it. Set Railway's **Root Directory** to `unhealing`.

## Command map

| Group | Subcommands |
|---|---|
| `security` | `status` `lockdown` `unlock` `trust` `incidents` `logchannel` `backup` `restore` |
| `mod` | `ban` `unban` `kick` `timeout` `untimeout` `warn` `warnings` `clearwarnings` `purge` `slowmode` `cases` |
| `welcome` | `setup` `goodbye` `disable` `autorole` `verification` `announce` `preview` |
| `giveaway` | `create` `end` `reroll` `cancel` `list` |
| `economy` | `balance` `daily` `work` `pay` `leaderboard` `history` `admin` |
| `casino` | `coinflip` `slots` `roulette` `blackjack` `odds` `history` `break` |
| `level` | `rank` `leaderboard` `reward` |
| `ticket` | `panel` `setup` `history` (open/claim/close are buttons) |
| `admin` | `dashboard` (select menu + toggle button) `set` (validated settings) `logs` |

## Text commands

`lowkey!` and `unhealing!` (case-insensitive) run the same commands as `/unhealing`, through the same handlers and permission checks: `lowkey! economy pay @user 100`, `unhealing! mod warn @user being rude`. `lowkey! help` lists every command with its usage. Positional arguments follow the slash option order; the last text option takes the rest of the line; use quotes or `name=value` otherwise. Private ("ephemeral") replies are sent by DM. `admin dashboard` is slash-only. Duplicate processing (e.g. two instances during a redeploy) is prevented by a database claim on each interaction/message ID.

**Announcements:** mention counts (@everyone, @here, roles, users) are never used by anti-spam or anti-raid detection.

## What it does and does not do

**Security.** Detects mass joins, message spam, repeated messages, denylisted / raw-IP / punycode links, mass channel and role deletion, mass bans/kicks, webhook creation bursts, unauthorized bot additions, and dangerous permission grants.
- Attribution comes from the audit log (target must match and entry must be < 8s old). **If no entry matches, the bot records a low-severity "unattributed" incident and takes no action against anyone.**
- Mass joins trigger a lockdown only; joiners are never punished for joining in a burst.
- Message-abuse actions apply to the message's own author (delete + 10 min timeout), skipping trusted users and members with Manage Messages.
- Anti-nuke responses (configurable `punishNukers`: none/strip/kick/ban) only run against attributed, untrusted actors below the bot in the role hierarchy. The owner, the bot and trusted users are never acted on.
- Backups snapshot roles and channels (every 6h, on join, or `/unhealing security backup`; last 10 kept). `restore` recreates what is missing. Recreated objects get **new IDs**; messages and member role assignments are not restored.
- The bot cannot act on anything above its own role. Keep the UNHEALING role high, with View Audit Log, Manage Roles/Channels/Webhooks, Kick/Ban, Moderate Members.

**Economy.** UNHEALING SHARDS are virtual with no cash value. Defaults: 500 start, 250 daily (24h), 50–150 work (1h). Change with `/unhealing admin set economy <key> <value>`.

**Casino** (free Shards, entertainment only). Published odds (`/unhealing casino odds`): coinflip 2× at 50%; slots 3 reels × 5 symbols: three of a kind 12× (4%), exactly two 1× (48%), none 0× (RTP 96%); European roulette single zero (RTP 97.3%); blackjack dealer stands on all 17s, natural pays 3:2, no splits/doubling. Multipliers include the stake. Randomness is `crypto.randomInt`. Limits: min/max bet, per-bet cooldown, daily wager cap, voluntary breaks (cannot be shortened).

**Integrity.** Every balance change runs in one PostgreSQL transaction holding a row lock on the wallet (`SELECT … FOR UPDATE`, two wallets locked in id order for transfers), writes a ledger row, and is bounds-checked (never negative, max 10^15). Cooldowns are checked under that lock, so concurrent or post-restart claims cannot duplicate. Blackjack is persisted; a payout happens only in the transaction that flips the game `ACTIVE → SETTLED`. A 3-minute timeout (scheduled task in the DB) auto-stands abandoned games. Giveaways end through an atomic `ACTIVE → ENDED` flip, entries have a composite primary key, rerolls exclude earlier winners. Scheduled tasks live in PostgreSQL and tasks interrupted by a crash are retried on boot.

## Setup

1. Discord Developer Portal → create application → Bot. Enable **Server Members Intent** and **Message Content Intent** (privileged; required for welcome/autorole, anti-nuke member events, leveling and spam detection).
2. Invite with scope `bot applications.commands` and permissions: Administrator is simplest; minimum is View Channels, Send Messages, Embed Links, Manage Roles, Manage Channels, Manage Webhooks (to delete abusive webhooks), Kick, Ban, Moderate Members, Manage Messages, View Audit Log.
3. Copy `.env.example` to `.env` and fill it in.

```bash
docker compose up -d          # local Postgres on :5433
npm install
npx prisma migrate deploy
npm run dev
npm test                      # 24 tests; DB tests skip if Postgres is not reachable
```

Set `DEV_GUILD_ID` for instant command updates while developing; without it commands register globally (can take up to an hour to appear).

## Environment variables

| Name | Required | Notes |
|---|---|---|
| `DISCORD_TOKEN` | yes | Never logged (logger redacts it and the DB URL) |
| `DISCORD_CLIENT_ID` | yes | `CLIENT_ID` accepted as an alias |
| `DATABASE_URL` | yes | Railway: `${{Postgres.DATABASE_URL}}` |
| `NODE_ENV` | yes | `production` |
| `DEV_GUILD_ID`, `LOG_LEVEL`, `PORT` | no | `PORT` is injected by Railway for the health check |

## Deploying on Railway

1. Add a **PostgreSQL** database to the project (template).
2. Create a service from this repo with **Root Directory = `unhealing`**. `railway.json` selects the Dockerfile, health check `/health`, restart policy `ALWAYS`.
3. Variables: `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `NODE_ENV=production`, `DATABASE_URL=${{Postgres.DATABASE_URL}}` (private network).
4. Deploy. `npm start` runs `prisma migrate deploy` then the bot. The bot waits (with backoff) for Postgres before connecting to Discord; `/health` returns 200 only when the gateway is ready **and** the database answers.

Resources and billing: a bot holds a permanent gateway connection, so the service must run continuously. That needs a paid Railway plan (trial credit and the free tier are limited and a service can be stopped when credit runs out). Expect roughly 150–300 MB RAM for the bot and a small Postgres volume; cost scales with the number of guilds. discord.js reconnects automatically, Railway restarts crashes, but no uptime is guaranteed (Discord or Railway outages, billing or account limits can interrupt it).

## Layout

```
prisma/            schema + migrations
src/config/        env validation, per-guild settings (zod)
src/casino/        pure game logic (unit tested)
src/services/      economy, casino, moderation, security, giveaway, leveling, community (welcome/tickets)
src/commands/      one module per command group
src/events/        gateway + interaction routing, rate limiting, error handling
src/jobs/          DB-backed scheduler (giveaway end, blackjack timeout, lockdown end, backups)
test/              unit + PostgreSQL integration tests
```

## Known limits

- Not verified against the live Discord API in development (no bot token available): gateway behaviour, audit-log timing and permission edge cases are covered by logic tests only.
- Spam / repeat / join counters are in memory (reset on restart); incidents, balances, games, giveaways and tasks are all in PostgreSQL.
- Ticket transcripts capture the last 100 messages as text.
- Rank "cards" are embeds with a progress bar, not images.

## Music restoration

The TypeScript bot has a separate Riffy 1.0.12 music service. Both `/unhealing music play query:...` and `/lowkey play query:...` use the same handlers. `unhealing!play song name`, `lowkey! play song name` and grouped text commands also work. The `/lowkey` compatibility command is music-only.

Music commands: `play`, `join`, `leave`, `pause`, `resume`, `skip`, `stop`, `queue`, `nowplaying`, `volume`, `loop`, `shuffle`, `seek`, `remove`, `move`, `clear`, `247`, `autoplay`. `queue` supports an optional page. `nowplaying` and track announcements include playback buttons. Only members in the bot's current voice channel may control its player. The queue is capped at 100 tracks and is held in memory; restarts lose sessions. Regular voice channels are supported; stage channels are not. The idle timeout is 30 seconds unless 24/7 mode is enabled. Stop/leave disconnect and clear the active session. Autoplay, track sources, audio delivery and node availability depend on Lavalink.

### Lavalink configuration

Existing Railway `LAVALINK_NODES` JSON or `LAVALINK_HOST`, `LAVALINK_PORT`, `LAVALINK_PASSWORD`, `LAVALINK_SECURE` variables take precedence. `LAVALINK_SEARCH_PLATFORM` defaults to the old bot's `ytmsearch`; `LAVALINK_REST_VERSION` defaults to `v4`. The previous bot's checked-in public node list is copied into the TypeScript build as fallback. These are third-party audio services with no guaranteed uptime; searches and voice-session connection details are sent to the selected music node. Use a trusted private node for better control. Set `LAVALINK_USE_LEGACY_NODES=false` to disable the public fallback; configure a private node instead. If no valid node is configured, the rest of UNHEALING still starts. Do not put private Lavalink passwords into GitHub. Song-name search follows the configured node's supported sources; arbitrary URLs and direct YouTube links are rejected (the old bot also blocked direct YouTube links). Spotify and SoundCloud links depend on the node's plugins. No additional database migration is needed.

### Deployment and smoke test

Keep Railway's existing source (`kok1nee/-unhealting`, branch `main`, root `/unhealing`) and `DATABASE_URL` unchanged. Give the bot Connect and Speak permission in a regular voice channel. Confirm `database ready`, `ready`, `commands registered`, and `music node connected` in runtime logs. Join a voice channel and try `/lowkey play` with a song name, `/unhealing music nowplaying`, `/unhealing music queue`, pause/resume/skip, and leave. Test `/unhealing security status` to verify the existing systems are unaffected. A working Lavalink node and live Discord credentials are required to test real audio. Do not run the bot locally with its production token.

## Animated social interactions

Supported actions: hug, kiss, cuddle, pat, slap, poke, bite, handhold.

- Text: `lowkey!hug @user`, `unhealing!cuddle @user`, `lowkey!interaction pat @user`.
- Slash: `/unhealing interaction hug`, `/lowkey hug`, `/interaction hug`.
- The old `/lowkey play` and all music subcommands remain. Only hug, kiss and cuddle are added to the legacy slash command; all eight actions are available under `/interaction` or `/unhealing interaction`.
- The user option is optional: without one the command targets the caller. Text commands accept a Discord user mention or numeric user ID.
- A category-matched animated image from the nekos.best v2 API appears **inside** the interaction embed. Images are cached, URLs validated against the provider's HTTPS domain and category, and responses are acknowledged before fetching. A bundled original animated GIF is attached if the provider has no usable result. No API key is required. External requests include the action only, not Discord user IDs, names or message content. Availability and content of third-party anime GIFs depend on the provider.
- An actor-only Another GIF button changes the GIF without pinging or messaging the target. Each caller is limited to 4 social interactions per 10 seconds. All replies disable mention notifications.

### DMs and installing to a personal Discord account

The three command families register globally even when DEV_GUILD_ID is set (guild commands are also mirrored in that test server). `/interaction` and the social portions of `/unhealing` and `/lowkey` work in direct messages with the bot. Text prefixes work in servers where the bot can read messages, and in direct messages to the bot. The bot cannot read private conversations between other people.

To make `/interaction` available as a personal app in DMs/group DMs with other people:

1. Open Discord Developer Portal: https://discord.com/developers/applications
2. Select the existing UNHEALING application, then **Installation**.
3. Enable **User Install** as well as the existing **Guild Install**. Select **applications.commands** for User Install, keep existing Guild Install settings. Save changes.
4. Use the app's install link and choose **Add to My Apps** / **Add to my account**. Do not remove the bot from your server.
5. Redeploy or restart the existing UNHEALING service once so it detects User Install and registers the appropriate contexts. Confirm logs say `commands registered` with `userInstall: true`.
6. Try `/interaction hug` in a private conversation. Discord may need to refresh the command list.

Only the dedicated `/interaction` command supports personal installs. Moderation, security, economy, tickets, and music still require a cached server; DM invocations of these commands are refused. A guild-installed command may be visible in the bot's DMs because Discord contexts apply to the entire top-level slash command, not individual groups/subcommands.

### Safety and verification

No new dependencies or database schema changes. Build, typecheck and all available tests run before the installer pushes a review branch. Database integration tests deliberately point to a local unavailable test endpoint, not production. Live Discord permission, DM and GIF playback checks must be done after deploying.


## Guardian update: confirmed anti-nuke, owner web dashboard, music diagnostics

This update targets `kok1nee/-unhealting`, the **unhealing/** TypeScript service on main after the social update. It preserves the music and social commands and does not change the package lock, Prisma schema, migrations or DATABASE_URL. Use one bot replica for in-memory audit counters and dashboard sessions.

### Anti-nuke

- Channel deletes: default three distinct target channels from the same untrusted executor, with audit timestamps spanning strictly less than 20 seconds. Set `security.nukeChannelDeletes` and `security.channelDeleteWindowSec` in the admin settings if already customized.
- Role deletions, bans/kicks and webhook creations also use the actual audit-log gateway entry ID, target and executor, rather than matching an unrelated recent entry. Their existing thresholds and `nukeWindowSec` remain configurable.
- The existing `strip` mode removes dangerous editable roles first, attempts the maximum Discord timeout (28 days), and removes remaining editable roles. `none`, `kick`, `ban`, trust exceptions, alert/lockdown settings remain available. Failed actions are reported, not described as successful. Owners, the bot and explicitly trusted users are exempt. Managed roles, @everyone and roles beyond the bot's hierarchy cannot be removed. Timeout may fail for administrators with remaining privileged roles, bots, or missing permissions. The bot cannot recover deleted messages or original IDs. Backups and owner-confirmed decisions remain necessary.
- Audit-log delivery requires View Audit Log permission and the GuildModeration gateway intent. Counters are in memory; restarts reset windows. No unverified actor is automatically punished. Mention-count rules are unchanged. Existing automatic lockdown is text-channel based; it does not stop users above the bot's role hierarchy.
- Only the owner can change security settings, toggle protection, change the security log channel or unlock an emergency lockdown. Other existing administrator settings remain unchanged.

After deploying, as server owner check `/unhealing security status`. If necessary set `/unhealing admin set section:security key:enabled value:true`, `key:nukeChannelDeletes value:3`, `key:channelDeleteWindowSec value:20`, `key:punishNukers value:strip`, `key:autoLockdown value:true`. Configure `/unhealing security logchannel` and create `/unhealing security backup` before testing. Move the bot role above staff roles and grant View Audit Log, Manage Roles, Moderate Members, Manage Channels (and any other permissions for enabled features). Do NOT test on your live channels. Test with an untrusted disposable low-ranked account and dummy channels in a separate test server; check logs for the actual punishment and any failed permissions. Do not merge the older Phase 2 PR blindly: it may conflict with this update.

### Web dashboard (same running bot, no separate web service)

1. In Railway, open **-unhealting > Settings > Networking > Public Networking > Generate Domain**. Target the bot's current HTTP/health port (`PORT`). Use HTTPS. Do not generate a public domain for Lavalink or Postgres.
2. Railway's `RAILWAY_PUBLIC_DOMAIN` is detected automatically. If needed add `DASHBOARD_URL=https://your-actual-domain.up.railway.app` (origin only, no `/dashboard` or extra path). Keep the existing healthcheck `/health` unchanged.
3. As the Discord server owner run `/unhealing admin web`. The private response includes the actual URL and a random single-use code valid for 5 minutes. Open the link and enter the code on the page; do not send it to anyone. This is Discord-command authentication, not OAuth. Sessions expire in 1 hour and are lost on redeploy. All forms use origin/CSRF checks and validated settings. The website exposes no server settings or incidents without an owner session. The dashboard shows connected music nodes, member count, protection thresholds, permissions, lockdown status, trusted-user count, backup status, recent incidents and configuration sections. It does not offer web-based bans, restore, or other destructive commands.

### Music recovery

The current error means Riffy has no connected Lavalink node; it is not a missing command or Prisma error. This update adds node-specific REST probes to `/v4/info` and classified connection errors without printing passwords. Check Railway logs with filter `music` at `LOG_LEVEL=info`. REST 200 means authentication and HTTP worked, but does NOT guarantee WebSocket or voice playback. 401/403 suggests authentication or access rejection; DNS/TLS/timeout indicates reachability; WebSocket errors with REST 200 need further investigation. Public node availability can change. No public server is guaranteed. First verify Railway trial network access at https://railway.com/verify if the account is limited. No new public nodes were inserted automatically.

For a controlled alternative, use your own private Lavalink service. This consumes additional Railway RAM/CPU/network credits; do not create it unless you accept that cost and have sufficient resources. Railway limited-trial outbound restrictions may still prevent source/voice connections. An existing trusted Lavalink you control is also suitable.

- In **zoological-embrace / production** click **New > Docker Image** and use the official image `ghcr.io/lavalink-devs/lavalink:4-alpine`. Name the new service `Lavalink`. Do not replace the bot service or create a different project. Use one replica, no public domain. Set variables on **Lavalink**:
  - `SERVER_PORT=2333`
  - `SERVER_ADDRESS=::` (bind for Railway internal IPv6/IPv4)
  - `LAVALINK_SERVER_PASSWORD` = a private random password (at least 32 characters; generate locally, do not post it)
  - `JAVA_TOOL_OPTIONS=-Xms128m -Xmx384m` (starting heap cap; adjust only with resource monitoring)
  - `LAVALINK_SERVER_SOURCES_SOUNDCLOUD=true`
  - `LAVALINK_SERVER_SOUNDCLOUD_SEARCH_ENABLED=true`
  - `LAVALINK_SERVER_SOURCES_YOUTUBE=false`
  - `LAVALINK_SERVER_SOURCES_HTTP=false`
  - `LAVALINK_SERVER_SOURCES_LOCAL=false`
- Deploy Lavalink and verify the server starts and listens on 2333. On the **-unhealting** bot service remove or unset the previous `LAVALINK_NODES` override only when the private server is ready, because it takes precedence over `LAVALINK_HOST`. Add these bot variables (case-sensitive service name):
  - `LAVALINK_HOST=${{Lavalink.RAILWAY_PRIVATE_DOMAIN}}`
  - `LAVALINK_PORT=2333`
  - `LAVALINK_PASSWORD=${{Lavalink.LAVALINK_SERVER_PASSWORD}}`
  - `LAVALINK_SECURE=false`
  - `LAVALINK_REST_VERSION=v4`
  - `LAVALINK_SEARCH_PLATFORM=scsearch`
  - `LAVALINK_USE_LEGACY_NODES=false`
  - `LOG_LEVEL=info`
- Deploy the bot. Look for `music REST probe` status 200 and `music node connected`, then join voice and run `lowkey!play deep end`. SoundCloud search is the initial supported source; the basic official image does not automatically support YouTube or Spotify playback. No guarantee that a specific track is available. Optional source plugins require separate setup and validation. Use music sources you are authorized to access.

Official references: https://lavalink.dev/getting-started/docker/ ; https://lavalink.dev/configuration/config/environment-variables/ ; https://docs.railway.com/networking/private-networking ; https://docs.railway.com/networking/domains/working-with-domains .

### Verification

The four new helper tests cover deduplication, strict 20-second boundaries, owner code expiry and replay prevention, safe origin validation, HTML escaping, and redacted connection diagnostics. The installer runs the full TypeScript build, typecheck, and existing test suite before pushing a review branch. Database-dependent tests can skip when a disposable local database is unavailable. Live Discord enforcement, login, and playback require testing on your deployment. The installer stops if source anchors changed, compilation fails, or GitHub authentication is missing. It never pushes straight to main.

## Dashboard V2

Responsive desktop sidebar and compact phone menu, separate overview/security/incidents/music/moderation/welcome/economy/casino/leveling/tickets pages, field-level editable settings, CSS transitions and motion with reduced-motion support. Overview data comes from the existing bot and database at page load; refresh to update. This is not a live-streaming dashboard. The music page displays connection status and does not change Lavalink configuration or fix unavailable nodes.

No new npm packages, database changes, Discord commands, hosting services or permissions. Owner-only login via `/unhealing admin web`, the existing HTTPS domain and DASHBOARD_URL remain unchanged. The same-origin referrer policy login fix, one-time codes, secure cookies, origin and CSRF validation, existing server-side Zod validation, and escaped user content are retained. Sessions are lost during deployment; generate a fresh code after updating.

Mobile installation (native Termux shell, outside Debian):

```bash
unzip -o ~/storage/downloads/UNHEALING-dashboard-v2.zip -d ~/music-restore && proot-distro login debian --bind "$HOME/music-restore:/mnt/music-restore" -- node /mnt/music-restore/Apply-Dashboard-Update.mjs
```

Open the compare link printed by the installer, create and merge the pull request, then confirm Railway deployment is active. Open your usual dashboard URL. No domain or variable changes are necessary. The installer uses the latest main branch, refuses unexpected dashboard source changes, reuses dependencies when the lock matches, runs the build/typecheck/tests, and pushes only a review branch. Database-dependent tests may skip when the test database is unavailable.

Local verification: TypeScript checked against mocked Discord/database dependencies, mock HTTP route checks for login/replay, owner authorization, secure cookie, navigation, setting validation, cross-origin rejection, CSRF and logout. Chromium rendering checked on desktop and mobile. Full production build and live server behavior still require installation and deployment. Preview screenshots contain demonstration data.

## Guardian Dashboard V3

Visual and navigation update for the merged Dashboard V2 in `kok1nee/-unhealting`. Adds a cinematic guardian display, animated radar motif, seven-day UTC incident chart, permission and Lavalink readiness meters, a module launcher, responsive layouts and updated login styling. Animation respects reduced-motion preferences. All metrics are taken from the existing authenticated model at page load. The chart counts only the latest available 20 incidents falling inside the seven-day window; it is not a complete incident history. Refresh updates the snapshot. The animated radar is decorative, not a real-time scan.

The update changes only the dashboard UI, its tests, and README. It does not change owner authentication, session/CSRF checks, Discord bot behavior, music node configuration, packages, database schema, or Railway variables. No new service, dependency, external asset, or API key is required. The current Lavalink connection problem is separate and is not repaired by this UI update.

### Installation

In a fresh Termux session, with the ZIP in Downloads:

```bash
unzip -o ~/storage/downloads/UNHEALING-dashboard-v3.zip -d ~/music-restore && proot-distro login debian --bind "$HOME/music-restore:/mnt/music-restore" -- node /mnt/music-restore/Apply-Dashboard-V3.mjs
```

The installer requires GitHub CLI logged in as `kok1nee` and Node 20+. It reuses a clean prior repository with matching dependencies when possible, fetches main, checks both original Dashboard V2 file hashes, applies the changes, builds, typechecks, runs tests, commits and pushes a review branch. It does not push to main. Merge only the printed pull request after successful tests. Railway deploys from main. Use `/unhealing admin web` for a new private code; existing owner sessions expire on restart. No domain or environment changes are needed.

### Validation

Six targeted TypeScript UI tests passed locally, including escaping, CSRF form preservation, routing, typed fields and actual incident buckets. Browser rendering and horizontal overflow checks passed at 1440 and 390 CSS pixels for overview, security and login; security forms and login form remained present. Preview values are demonstration data. Full repository build and test suite are run by the installer, and production deployment and login remain to be verified.

# UNHEALING — ticket panel update

After merging the installer-generated pull request and Railway's successful redeployment, run `/unhealing ticket panel` in the support channel. Delete the old panel message only after the new one works. Old open-ticket buttons and existing ticket channels continue to work.

Default title: **How can we assist you?**
Default description: Select a category below to open a private ticket.
Default dropdown: General Support, Report a Member, Ban Appeal, Staff Application, Partnership, Other.

Configure `/unhealing ticket setup` with your `staff_role`, optional existing `category` and `transcripts`, plus `title`, `message`, and `choices`. For `choices`, provide comma-separated names (1–10, up to 80 characters each, no duplicates), or enter `default` to reset the choices. Repost the panel after changing the settings. The chosen category is saved as the existing ticket subject and appears in the ticket's opening message. If a menu is out of date, members are told to use the new panel.

All settings remain per-server. Existing private channel permissions and claim/close/transcript logic remain in place. Do not set the staff role to @everyone. No schema migration, new dependency, music change, dashboard rewrite, or paid service.
