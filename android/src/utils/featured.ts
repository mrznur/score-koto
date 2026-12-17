import { FootballMatch } from '../services/api';
import { bigMatchKey, type FollowedTeams } from './footballRanking';

export const DAY_MS = 24 * 60 * 60 * 1000;

export function kickoffTimestamp(m: Pick<FootballMatch, 'kickoff'>): number | null {
  if (!m.kickoff) return null;
  const timestamp = new Date(m.kickoff).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function kickoffUtcDate(m: Pick<FootballMatch, 'kickoff'>): string | null {
  const timestamp = kickoffTimestamp(m);
  return timestamp === null ? null : new Date(timestamp).toISOString().split('T')[0];
}

const LIVE_STATUSES = ['LIVE', '1H', 'HT', '2H', 'ET', 'P', 'BT'];
const FINISHED_STATUSES = ['FT', 'AET', 'PEN'];
export const isLiveStatus = (s: string) => LIVE_STATUSES.includes(s);
export const isFinishedStatus = (s: string) => FINISHED_STATUSES.includes(s);

// Not started yet: anything that is not live, finished, postponed, cancelled or abandoned
const NOT_PLAYING = ['PST', 'CANC', 'ABD', 'AWD', 'WO', 'SUSP', 'INT', 'UNKNOWN'];
export const isUpcomingStatus = (s: string) =>
  !isLiveStatus(s) && !isFinishedStatus(s) && !NOT_PLAYING.includes(s);

// A match cannot be live before its kickoff. Some providers mark today's matches "1H" early,
// so a live status with a kickoff still in the future is really "not started".
const START_GRACE_MS = 5 * 60_000;
export function fixEarlyLive(list: FootballMatch[], now = Date.now()): FootballMatch[] {
  return list.map(m => {
    if (!isLiveStatus(m.status)) return m;
    const t = kickoffTimestamp(m);
    return t !== null && t - now > START_GRACE_MS
      ? { ...m, status: 'NS', elapsed: null, elapsedExtra: null }
      : m;
  });
}

// For lists that must contain only matches that are really live
export function cleanLive(list: FootballMatch[]): FootballMatch[] {
  return fixEarlyLive(list).filter(m => isLiveStatus(m.status));
}

export type CardMode = 'live' | 'result' | 'upcoming';
export type FeaturedItem = { match: FootballMatch; mode: CardMode };

export function sameMatch(a: FootballMatch, b: FootballMatch): boolean {
  return a.id === b.id;
}

// Keeps the most recently synced row for each match id
export function dedupeMatches(list: FootballMatch[]): FootballMatch[] {
  const byId = new Map<string, FootballMatch>();
  for (const m of list) {
    const prev = byId.get(m.id);
    if (!prev || new Date(m.lastSyncedAt).getTime() > new Date(prev.lastSyncedAt).getTime()) {
      byId.set(m.id, m);
    }
  }
  return [...byId.values()];
}

// Carousel logic:
//   1. any live big match  -> only live big matches (biggest club first, then league)
//   2. otherwise           -> big matches within +-24h (nearest in time first)
export function buildFeatured(
  liveIn: FootballMatch[],
  nearbyIn: FootballMatch[],
  now: number,
  followed?: FollowedTeams,
): FeaturedItem[] {
  const live = dedupeMatches(liveIn);
  const nearby = dedupeMatches(nearbyIn);

  const liveBig = live
    .map(m => ({ m, k: bigMatchKey(m, followed) }))
    .filter((x): x is { m: FootballMatch; k: { rank: number; slot: number } } => x.k !== null)
    .sort((a, b) => a.k.rank - b.k.rank || a.k.slot - b.k.slot)
    .map(x => x.m);

  if (liveBig.length > 0) {
    return liveBig.slice(0, 8).map(match => ({ match, mode: 'live' as CardMode }));
  }

  const seen = new Set<string>();
  const items: FeaturedItem[] = [];
  for (const m of nearby) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    if (!bigMatchKey(m, followed)) continue;
    const t = kickoffTimestamp(m);
    if (t === null || Math.abs(t - now) > DAY_MS) continue;
    if (isFinishedStatus(m.status)) items.push({ match: m, mode: 'result' });
    else if (isLiveStatus(m.status)) items.push({ match: m, mode: 'live' });
    else if (m.status === 'NS') items.push({ match: m, mode: 'upcoming' });
  }
  items.sort(
    (a, b) =>
      Math.abs((kickoffTimestamp(a.match) ?? 0) - now) -
      Math.abs((kickoffTimestamp(b.match) ?? 0) - now),
  );
  return items.slice(0, 8);
}

export function kickoffTime(m: FootballMatch): string {
  const timestamp = kickoffTimestamp(m);
  if (timestamp === null) return '—';
  return new Date(timestamp).toLocaleTimeString('en-US', {
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}
