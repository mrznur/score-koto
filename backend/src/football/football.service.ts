import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { GoalApiProvider } from '../providers/goal-api.provider';
import { NormalizedFootballMatch } from '../providers/provider.types';

// Goal API proxy with provider-level caching and single-flight requests. No DB
// match storage or multi-provider merge. Each normalized match carries the raw
// Goal API fixture id used by the frontend for keys, dedupe, and navigation.

@Injectable()
export class FootballService {
  private readonly logger = new Logger(FootballService.name);

  constructor(private goalApi: GoalApiProvider) {}

  // ── Reads (Goal API pass-through) ──────────────────────────────────────────

  async getLive(): Promise<NormalizedFootballMatch[]> {
    // Include recently finished matches on this on-demand endpoint. The
    // scheduler uses getLiveOnly() so this extra results request is not made
    // every two minutes.
    const [liveResult, resultsResult] = await Promise.allSettled([
      this.goalApi.getLive(),
      this.goalApi.getResultsToday(),
    ]);
    if (liveResult.status === 'rejected') throw liveResult.reason;
    if (resultsResult.status === 'rejected') {
      if (liveResult.value.length === 0) throw resultsResult.reason;
      this.logger.warn(`Live results unavailable: ${String(resultsResult.reason)}`);
    }
    const results = resultsResult.status === 'fulfilled' ? resultsResult.value : [];
    const seen = new Set<string>();
    const out: NormalizedFootballMatch[] = [];
    for (const m of [...liveResult.value, ...results]) {
      if (!m?.id || seen.has(m.id)) continue;
      seen.add(m.id);
      out.push(m);
    }
    return out;
  }

  async getLiveOnly(): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getLive();
  }

  async getFixtures(): Promise<NormalizedFootballMatch[]> {
    const today = new Date().toISOString().split('T')[0];
    const now = Date.now();
    const matches = await this.goalApi.getByDate(today);
    return matches
      .filter((m) => m.status === 'NS' && m.kickoff !== null && m.kickoff.getTime() >= now)
      .sort((a, b) => (a.kickoff?.getTime() ?? 0) - (b.kickoff?.getTime() ?? 0))
      .slice(0, 50);
  }

  async getResults(): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getResultsToday();
  }

  async getByDate(date: string): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getByDate(date);
  }

  // :id is the Goal API fixture id (=== normalized match.id).
  async getMatchDetail(id: string) {
    const sectionNames = ['events', 'statistics', 'lineups', 'commentary'] as const;
    const [matchResult, ...sectionResults] = await Promise.allSettled([
      this.goalApi.getFixtureNormalized(id),
      this.goalApi.getEvents(id),
      this.goalApi.getStatistics(id),
      this.goalApi.getLineups(id),
      this.goalApi.getCommentary(id),
    ]);
    if (matchResult.status === 'rejected') throw matchResult.reason;
    const match = matchResult.value;
    if (!match) throw new NotFoundException('Match not found');

    const unavailableSections: string[] = [];
    const sectionValue = <T>(index: number, fallback: T): T => {
      const result = sectionResults[index] as PromiseSettledResult<T>;
      if (result.status === 'fulfilled') return result.value;
      unavailableSections.push(sectionNames[index]);
      this.logger.warn(`Match ${id} ${sectionNames[index]} unavailable: ${String(result.reason)}`);
      return fallback;
    };

    return {
      match,
      events: sectionValue(0, []),
      statistics: sectionValue(1, null),
      lineups: sectionValue(2, null),
      commentary: sectionValue(3, []),
      goalApiAvailable: true,
      degraded: unavailableSections.length > 0,
      unavailableSections,
    };
  }

  // ── Standings / teams / leagues ────────────────────────────────────────────

  async getStandings(leagueId: string) {
    return this.goalApi.getStandings(leagueId);
  }

  async getTeam(teamId: string) {
    const team = await this.goalApi.getTeamDetail(teamId);
    if (!team) throw new NotFoundException('Team not found');
    return team;
  }

  async getTeamSquad(teamId: string) {
    return this.goalApi.getTeamSquad(teamId);
  }

  async getTeamResults(teamId: string) {
    return this.goalApi.getTeamResults(teamId);
  }

  async getTeamFixtures(teamId: string) {
    return this.goalApi.getTeamUpcoming(teamId);
  }

  async getTopLeagues() {
    // Top leagues with their Goal API IDs — hardcoded for reliability
    return [
      { id: 'cmr77dvkr005nrx06lp7rvp49', name: 'Premier League',       country: 'England',  flag: 'https://flagcdn.com/w40/gb-eng.png' },
      { id: 'cmr77dvm3006srx06cqnvqrqc', name: 'La Liga',               country: 'Spain',    flag: 'https://flagcdn.com/w40/es.png' },
      { id: 'cmr77dvmj006yrx06u7f2i7vh', name: 'Bundesliga',            country: 'Germany',  flag: 'https://flagcdn.com/w40/de.png' },
      { id: 'cmr77dvlt005yrx06phnp3xwl', name: 'Serie A',               country: 'Italy',    flag: 'https://flagcdn.com/w40/it.png' },
      { id: 'cmr77dvl50059rx06rwi3zxjt', name: 'Ligue 1',               country: 'France',   flag: 'https://flagcdn.com/w40/fr.png' },
      { id: 'cmr77dvhg001arx06djlhv8en', name: 'UEFA Champions League', country: 'Europe',   flag: 'https://flagcdn.com/w40/eu.png' },
      { id: 'cmr77dvhj001mrx06d7q33eii', name: 'UEFA Europa League',    country: 'Europe',   flag: 'https://flagcdn.com/w40/eu.png' },
      { id: 'cmr77dvhq001yrx06qqjj0uxm', name: 'MLS',                   country: 'USA',      flag: 'https://flagcdn.com/w40/us.png' },
      { id: 'cmr77dvl90063rx06qrndbhxy', name: 'Eredivisie',            country: 'Netherlands', flag: 'https://flagcdn.com/w40/nl.png' },
      { id: 'cmr77dvl20053rx064iqpwbk0', name: 'Primeira Liga',         country: 'Portugal', flag: 'https://flagcdn.com/w40/pt.png' },
    ];
  }

  getProviderStatuses() {
    return [this.goalApi.status];
  }
}
