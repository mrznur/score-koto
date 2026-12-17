import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { GoalApiProvider } from '../providers/goal-api.provider';
import { NormalizedFootballMatch } from '../providers/provider.types';

export const MATCH_SECTIONS = ['events', 'statistics', 'lineups', 'commentary'] as const;
export type MatchSection = (typeof MATCH_SECTIONS)[number];
const SECTION_FALLBACK: Record<MatchSection, unknown> = {
  events: [], statistics: null, lineups: null, commentary: [],
};

// Goal API proxy with provider-level caching and single-flight requests. No DB
// match storage or multi-provider merge. Each normalized match carries the raw
// Goal API fixture id used by the frontend for keys, dedupe, and navigation.

@Injectable()
export class FootballService {
  private readonly logger = new Logger(FootballService.name);

  constructor(private goalApi: GoalApiProvider) {}

  // Reads (Goal API pass-through)

  async getLive(): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getLive();
  }

  async getLiveOnly(): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getLive();
  }

  async getFixtures(): Promise<NormalizedFootballMatch[]> {
    const today = new Date().toISOString().split('T')[0];
    const matches = await this.goalApi.getByDate(today);
    const now = Date.now();
    return matches.filter((m) => {
      const kickoff = m.kickoff ? new Date(m.kickoff).getTime() : null;
      return kickoff !== null && kickoff >= now;
    });
  }

  async getResults(): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getResultsToday();
  }

  async getByDate(date: string): Promise<NormalizedFootballMatch[]> {
    return this.goalApi.getByDate(date);
  }

  async getMatchDetail(id: string, requested: string[] = ['events']) {
    const sections = [...new Set(requested)].filter((s): s is MatchSection =>
      (MATCH_SECTIONS as readonly string[]).includes(s),
    );
    const loaders: Record<MatchSection, () => Promise<unknown>> = {
      events: () => this.goalApi.getEvents(id),
      statistics: () => this.goalApi.getStatistics(id),
      lineups: () => this.goalApi.getLineups(id),
      commentary: () => this.goalApi.getCommentary(id),
    };

    const [matchResult, ...results] = await Promise.allSettled([
      this.goalApi.getFixtureNormalized(id),
      ...sections.map((s) => loaders[s]()),
    ]);
    if (matchResult.status === 'rejected') throw matchResult.reason;
    const match = matchResult.value;
    if (!match) throw new NotFoundException('Match not found');

    const unavailableSections: MatchSection[] = [];
    const data: Partial<Record<MatchSection, unknown>> = {};
    sections.forEach((s, i) => {
      const r = results[i];
      if (r.status === 'fulfilled') {
        data[s] = r.value;
      } else {
        unavailableSections.push(s);
        data[s] = SECTION_FALLBACK[s];
        this.logger.warn('Match ' + id + ' ' + s + ' unavailable: ' + String(r.reason));
      }
    });

    return {
      match,
      ...data,
      goalApiAvailable: true,
      degraded: unavailableSections.length > 0,
      unavailableSections,
    };
  }

  // Standings / teams / leagues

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
    // Top leagues with their Goal API IDs hardcoded for reliability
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
