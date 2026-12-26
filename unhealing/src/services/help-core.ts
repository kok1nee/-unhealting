export const helpPages = {
  home: { label: 'Command center', icon: '🏠', description: 'Your guide to the UNHEALING network.', items: [
    ['Music', 'Play tracks, manage your queue and control your voice session.'],
    ['Community', 'Levels, support tickets and giveaways.'],
    ['Economy', 'Your Shards wallet, rewards and member profile.'],
    ['Interactions', 'Hugs, kisses and animated reactions.'],
    ['Staff', 'Use /staff for the interactive terminal. All original /unhealing commands still work.'] ] },
  music: { label: 'Music', icon: '🎧', description: 'Join a voice channel before playing music.', items: [
    ['/play', 'Search by song or supported link.'], ['/nowplaying', 'Open your playback controls.'],
    ['/queue', 'Browse your voice room queue.'], ['/rooms', 'View active visible rooms and available audio instances.'], ['/pause /resume', 'Pause or resume playback.'],
    ['/skip /stop', 'Skip a track or stop the session.'], ['/volume /loop', 'Adjust volume and repeat mode.'],
    ['lowkey!p song name', 'Quick text command.'] ] },
  community: { label: 'Community', icon: '👥', description: 'Connect with the community.', items: [
    ['/unhealing level rank', 'Check your level and XP.'], ['/unhealing level leaderboard', 'View the server rankings.'],
    ['/giveaway list', 'See active giveaways.'], ['Support panel', 'Choose a department and submit an opening reason to contact staff privately.'], ['/close','Close a case with a resolution reason.'] ] },
  economy: { label: 'Economy', icon: '💎', description: 'Shards are virtual currency with no cash value.', items: [
    ['/unhealing economy profile', 'Your wallet and level in one card.'], ['/unhealing economy balance', 'Check your balance.'],
    ['/unhealing economy daily / work', 'Claim virtual rewards.'], ['/unhealing economy pay', 'Transfer Shards.'],
    ['/unhealing economy leaderboard', 'View the richest members.'], ['/unhealing economy history', 'Your transactions.'] ] },
  social: { label: 'Interactions', icon: '💜', description: 'Send an animated reaction to someone.', items: [
    ['/interaction hug / kiss / cuddle', 'Social GIF reactions.'], ['/interaction pat / poke / slap', 'More reactions.'],
    ['/interaction bite / handhold', 'More choices.'], ['lowkey!hug @member', 'Use a quick text command.'] ] },
  staff: { label: 'Staff & security', icon: '🛡️', description: 'These commands require the appropriate server permissions. Owner-only controls remain owner-only.', items: [
    ['/staff','Private module menu with member selectors and action forms.'], ['/claim /release /close','Work on the current support case.'], ['/tickets /transcript','Private ticket history and chat-style transcripts. Plain text is optional.'],
    ['/warn /timeout', 'Moderate a member.'], ['/cases', 'Review moderation history.'],
    ['/security /incidents', 'Inspect the protection system.'], ['/unhealing security trust', 'Owner-only trusted user management.'],
    ['/ticket setup /panel', 'Configure and post a support panel.'], ['/ticket design','Set a custom support GIF, title or message.'], ['/welcome setup /design', 'Configure welcome channel, animated background and text.'],
    ['/dashboard /web', 'Settings and private owner dashboard.'] ] },
} as const;
export type HelpPage = keyof typeof helpPages;
export function readHelpPage(raw: unknown): HelpPage { return typeof raw === 'string' && Object.hasOwn(helpPages, raw) ? raw as HelpPage : 'home'; }
