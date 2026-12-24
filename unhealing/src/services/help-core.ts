export const helpPages = {
  home: { label: 'Command center', icon: '🏠', description: 'Your guide to the UNHEALING network.', items: [
    ['Music', 'Play tracks, manage your queue and control your voice session.'],
    ['Community', 'Levels, support tickets and giveaways.'],
    ['Economy', 'Your Shards wallet, rewards and virtual-currency games.'],
    ['Interactions', 'Hugs, kisses and animated reactions.'],
    ['Staff', 'Security, moderation and server configuration.'] ] },
  music: { label: 'Music', icon: '🎧', description: 'Join a voice channel before playing music.', items: [
    ['/unhealing music play', 'Search by song or supported link.'], ['/unhealing music nowplaying', 'Open your playback controls.'],
    ['/unhealing music queue', 'Browse your voice room queue.'], ['/unhealing music rooms', 'View active visible rooms and available audio instances.'], ['/unhealing music pause / resume', 'Pause or resume playback.'],
    ['/unhealing music skip / stop', 'Skip a track or stop the session.'], ['/unhealing music volume / loop', 'Adjust volume and repeat mode.'],
    ['lowkey!p song name', 'Quick text command.'] ] },
  community: { label: 'Community', icon: '👥', description: 'Connect with the community.', items: [
    ['/unhealing level rank', 'Check your level and XP.'], ['/unhealing level leaderboard', 'View the server rankings.'],
    ['/unhealing giveaway list', 'See active giveaways.'], ['Support panel', 'Select a ticket category to contact staff privately.'] ] },
  economy: { label: 'Economy', icon: '💎', description: 'Shards are virtual currency with no cash value.', items: [
    ['/unhealing economy profile', 'Your wallet and level in one card.'], ['/unhealing economy balance', 'Check your balance.'],
    ['/unhealing economy daily / work', 'Claim virtual rewards.'], ['/unhealing economy pay', 'Transfer Shards.'],
    ['/unhealing economy leaderboard', 'View the richest members.'], ['/unhealing economy history', 'Your transactions.'] ] },
  casino: { label: 'Casino', icon: '🎲', description: 'Optional virtual-currency games. No real money, purchases or cash-outs.', items: [
    ['/unhealing casino odds', 'Review rules and odds.'], ['/unhealing casino coinflip / slots', 'Virtual games.'],
    ['/unhealing casino roulette / blackjack', 'Virtual table games.'], ['/unhealing casino history', 'Review your past games.'],
    ['/unhealing casino break', 'Disable games for yourself for a chosen duration.'] ] },
  social: { label: 'Interactions', icon: '💜', description: 'Send an animated reaction to someone.', items: [
    ['/interaction hug / kiss / cuddle', 'Social GIF reactions.'], ['/interaction pat / poke / slap', 'More reactions.'],
    ['/interaction bite / handhold', 'More choices.'], ['lowkey!hug @member', 'Use a quick text command.'] ] },
  staff: { label: 'Staff & security', icon: '🛡️', description: 'These commands require the appropriate server permissions. Owner-only controls remain owner-only.', items: [
    ['/unhealing mod warn / timeout', 'Moderate a member.'], ['/unhealing mod cases', 'Review moderation history.'],
    ['/unhealing security status / incidents', 'Inspect the protection system.'], ['/unhealing security trust', 'Owner-only trusted user management.'],
    ['/unhealing ticket setup / panel', 'Configure and post a support panel.'], ['/unhealing welcome setup', 'Configure welcomes.'],
    ['/unhealing admin dashboard / web', 'Settings and private owner dashboard.'] ] },
} as const;
export type HelpPage = keyof typeof helpPages;
export function readHelpPage(raw: unknown): HelpPage { return typeof raw === 'string' && Object.hasOwn(helpPages, raw) ? raw as HelpPage : 'home'; }
