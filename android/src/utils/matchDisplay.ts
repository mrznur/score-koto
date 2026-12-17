import { CricketMatch, CricketScore, FootballMatch } from '../services/api';
import { isFinishedStatus, isLiveStatus, kickoffTime, kickoffTimestamp } from './featured';

// Score text for a match row: real score once started, "-" before kickoff
export function matchScore(m: FootballMatch): string {
  return isLiveStatus(m.status) || isFinishedStatus(m.status)
    ? `${m.homeScore ?? '-'} - ${m.awayScore ?? '-'}`
    : '-';
}

export function formatElapsed(elapsed: number | null, elapsedExtra?: number | null): string | null {
  if (elapsed === null) return null;
  return elapsedExtra !== null && elapsedExtra !== undefined && elapsedExtra > 0
    ? `${elapsed}+${elapsedExtra}'`
    : `${elapsed}'`;
}

// Status text for a match row: elapsed minute while live, FT/AET/PEN when finished,
// kickoff time before the match. Set showDateWhenNotToday to false on screens that
// are already filtered to one day (Fixtures).
export function matchStatus(m: FootballMatch, showDateWhenNotToday = true): string {
  if (isLiveStatus(m.status)) return formatElapsed(m.elapsed, m.elapsedExtra) ?? m.status;
  if (isFinishedStatus(m.status)) return m.status;
  if (['PST', 'CANC', 'ABD', 'SUSP', 'UNKNOWN'].includes(m.status)) return m.status;
  const timestamp = kickoffTimestamp(m);
  if (timestamp === null) return 'TBD';
  if (!showDateWhenNotToday) return kickoffTime(m);
  const d = new Date(timestamp);
  return d.toDateString() === new Date().toDateString()
    ? kickoffTime(m)
    : d.toLocaleDateString('en-US', { day: 'numeric', month: 'short' }).toUpperCase();
}

// Match a score to a team by inning label instead of team-array position. If
// labels are present, an unmatched team is treated as not having batted yet;
// positional fallback is used only when every score lacks an inning label.
export function cricketScore(match: CricketMatch, team: string, index: number): CricketScore | null {
  const scores = match.score ?? [];
  const info = match.teamInfo?.find(t => t.name === team);
  const names = [team, info?.name, info?.shortname]
    .filter((name): name is string => !!name)
    .map(name => name.toLowerCase());
  const matching = scores.filter(s => {
    const inning = s.inning?.toLowerCase();
    return !!inning && names.some(name => inning.includes(name));
  });
  if (matching.length > 0) return matching[matching.length - 1];

  const hasInningLabels = scores.some(s => !!s.inning?.trim());
  return hasInningLabels ? null : scores[index] ?? null;
}

const CRICKET_OUTDATED_MS = 25 * 60_000;
export function isCricketOutdated(m: Pick<CricketMatch, 'lastSyncedAt'>, now = Date.now()): boolean {
  const t = new Date(m.lastSyncedAt).getTime();
  return !Number.isFinite(t) || now - t > CRICKET_OUTDATED_MS;
}
export function isCricketLive(m: CricketMatch): boolean {
  return !m.stale && m.matchStarted && !m.matchEnded && !isCricketOutdated(m);
}