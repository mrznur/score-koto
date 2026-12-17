import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { NormalizedFootballMatch } from './provider.types';
import { QuotaService } from '../common/quota.service';

// Current Goal API MatchStatus enum -> internal status.
const STATUS_MAP: Record<string, string> = {
  SCHEDULED: 'NS',
  FINISHED: 'FT',
  HALF_TIME: 'HT',
  AFTER_ET: 'AET',
  AFTER_PEN: 'PEN',
  POSTPONED: 'PST',
  CANCELLED: 'CANC',
  AWARDED: 'FT',
  ABANDONED: 'ABD',
  SUSPENDED: 'SUSP',
};

// LIVE is combined with MatchPeriod; matchLive is a legacy string and must not
// be used as a boolean (both '0' and '1' are truthy in JavaScript).
const LIVE_PERIOD_MAP: Record<string, string> = {
  FIRST_HALF: '1H',
  HALF_TIME: 'HT',
  SECOND_HALF: '2H',
  EXTRA_TIME: 'ET',
  PENALTIES: 'P',
};

interface CacheEntry {
  data: any;
  fetchedAt: number;
  expiresAt: number;
}

const DEFAULT_MAX_STALE_MS = 15 * 60_000;
const BY_DATE_MAX_STALE_MS = 24 * 60 * 60_000;

@Injectable()
export class GoalApiProvider implements OnModuleInit {
  readonly name = 'goal-api';
  private readonly logger = new Logger(GoalApiProvider.name);
  private readonly baseUrl = 'https://api.goal-api.com/v1';
  private readonly apiKey: string;

  // Daily budget (free tier = 1000/day). Hard stop at 90% so a reset-time mismatch cannot lock us out.
  private readonly dailyLimit: number;
  private readonly hardStop: number;
  private readonly cacheMaxEntries: number;
  private usedToday = 0;
  private usedDate = ''; // UTC day (YYYY-MM-DD) that usedToday belongs to
  private counterSync: Promise<void> | null = null;
  private lastError: string | null = null;

  constructor(private config: ConfigService, private quota: QuotaService) {
    this.apiKey = this.config.get('GOAL_API_KEY') ?? '';
    const configuredLimit = Number(this.config.get('GOAL_API_DAILY_LIMIT'));
    this.dailyLimit = Number.isFinite(configuredLimit) && configuredLimit > 0
      ? Math.floor(configuredLimit)
      : 1000;
    this.hardStop = Math.floor(this.dailyLimit * 0.9);

    const configuredCacheSize = Number(this.config.get('GOAL_API_CACHE_MAX_ENTRIES'));
    this.cacheMaxEntries = Number.isFinite(configuredCacheSize) && configuredCacheSize > 0
      ? Math.floor(configuredCacheSize)
      : 100;
  }

  async onModuleInit() {
    try {
      await this.syncCounter();
    } catch (e: any) {
      this.logger.warn('Could not load Goal API usage at boot: ' + e?.message);
    }
  }

  get available(): boolean { return Boolean(this.apiKey) && this.usedToday < this.hardStop; }

  get status() {
    return {
      name: this.name,
      available: this.available,
      quotaUsed: this.usedToday,
      quotaLimit: this.dailyLimit,
      hardStop: this.hardStop,
      lastError: this.lastError,
    };
  }

  private utcDay(): string {
    return new Date().toISOString().split('T')[0];
  }

  // Loads today's count once when the process starts or the UTC day changes.
  // Concurrent first requests await the same read before reserving quota.
  private async syncCounter() {
    const day = this.utcDay();
    if (this.usedDate === day) return;
    if (!this.counterSync) {
      this.counterSync = this.quota.getUsed(this.name)
        .then((used) => {
          this.usedToday = used;
          this.usedDate = day;
        })
        .finally(() => {
          this.counterSync = null;
        });
    }
    await this.counterSync;
  }

  private get headers() {
    return { Authorization: 'Bearer ' + this.apiKey };
  }

  private async get(endpoint: string) {
    if (!this.apiKey) {
      this.lastError = 'GOAL_API_KEY is not configured';
      throw new ServiceUnavailableException(this.lastError);
    }

    try {
      await this.syncCounter();
    } catch {
      // DB unavailable: keep using the in-memory count for this process.
    }

    if (this.usedToday >= this.hardStop) {
      this.lastError = 'Goal API daily budget reached (' + this.hardStop + ')';
      throw new HttpException(this.lastError, HttpStatus.TOO_MANY_REQUESTS);
    }

    // Reserve synchronously before the first quota/network await. Concurrent
    // endpoints cannot all pass the hard-stop check using the same old count.
    this.usedToday += 1;
    try {
      const recorded = await this.quota.record(this.name, this.dailyLimit);
      this.usedToday = Math.max(this.usedToday, recorded);
    } catch {
      // DB unavailable: retain the synchronous in-memory reservation.
    }

    try {
      const res = await axios.get(this.baseUrl + endpoint, {
        headers: this.headers,
        timeout: 10000,
      });
      this.lastError = null;
      return res.data;
    } catch (err: any) {
      const upstreamStatus = err?.response?.status as number | undefined;
      let error: HttpException;

      if (upstreamStatus === 404) {
        error = new NotFoundException('Goal API resource not found');
      } else if (upstreamStatus === 429) {
        error = new HttpException('Goal API rate limit exceeded', HttpStatus.TOO_MANY_REQUESTS);
      } else if (upstreamStatus === 401 || upstreamStatus === 403) {
        error = new ServiceUnavailableException('Goal API authentication failed');
      } else if (upstreamStatus === 400 || upstreamStatus === 422) {
        error = new BadRequestException('Goal API rejected the request');
      } else if (upstreamStatus && upstreamStatus >= 500) {
        error = new BadGatewayException('Goal API upstream failure');
      } else {
        error = new ServiceUnavailableException('Goal API is unavailable');
      }

      this.lastError = error.message;
      throw error;
    }
  }

  // -- Bounded, single-flight cache with negative cache --
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<CacheEntry>>();
  private readonly negative = new Map<string, { error: HttpException; until: number }>();
  private static readonly NEGATIVE_TTL_MS = 5 * 60_000;

  private async getCached(
    endpoint: string,
    ttlMs: number,
    maxStaleMs = DEFAULT_MAX_STALE_MS,
  ): Promise<CacheEntry> {
    const now = Date.now();
    const hit = this.cache.get(endpoint);
    if (hit && hit.expiresAt > now) {
      this.cache.delete(endpoint);
      this.cache.set(endpoint, hit);
      return hit;
    }

    const known = this.negative.get(endpoint);
    if (known) {
      if (known.until > now) throw known.error; // repeated bad IDs cost no quota
      this.negative.delete(endpoint);
    }

    let request = this.inFlight.get(endpoint);
    if (!request) {
      request = this.get(endpoint)
        .then((data) => {
          const fetchedAt = Date.now();
          const entry = { data, fetchedAt, expiresAt: fetchedAt + ttlMs };
          this.cache.delete(endpoint);
          this.cache.set(endpoint, entry);
          while (this.cache.size > this.cacheMaxEntries) {
            const oldest = this.cache.keys().next().value;
            if (!oldest) break;
            this.cache.delete(oldest);
          }
          return entry;
        })
        .finally(() => { this.inFlight.delete(endpoint); });
      this.inFlight.set(endpoint, request);
    }

    try {
      return await request;
    } catch (err: any) {
      if (!hit && (err instanceof NotFoundException || err instanceof BadRequestException)) {
        this.negative.delete(endpoint);
        this.negative.set(endpoint, {
          error: err,
          until: Date.now() + GoalApiProvider.NEGATIVE_TTL_MS,
        });
        while (this.negative.size > this.cacheMaxEntries) {
          const oldest = this.negative.keys().next().value;
          if (!oldest) break;
          this.negative.delete(oldest);
        }
      }
      const staleAge = Date.now() - (hit?.fetchedAt ?? 0);
      if (hit && staleAge <= maxStaleMs) {
        this.logger.warn(
          'Goal API ' + endpoint + ' failed (' + (err?.message ?? 'unknown') + '), serving ' + staleAge + 'ms-old cache',
        );
        return hit;
      }
      if (hit) this.cache.delete(endpoint);
      throw err;
    }
  }

  private assertId(value: string, label: string) {
    if (!value || value.length > 128 || !/^[a-zA-Z0-9_-]+$/.test(value)) {
      throw new BadRequestException('Invalid ' + label);
    }
  }

  private assertDate(date: string) {
    const validShape = /^\d{4}-\d{2}-\d{2}$/.test(date);
    const parsed = validShape ? new Date(date + 'T00:00:00.000Z') : null;
    if (!parsed || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
      throw new BadRequestException('Invalid date; expected YYYY-MM-DD');
    }
  }

  private listData(payload: any): any[] {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload?.data?.items)) return payload.data.items;
    if (Array.isArray(payload?.items)) return payload.items;
    throw new BadGatewayException('Goal API returned a malformed list response');
  }

  private singleData(payload: any): any {
    const data = payload?.data;
    if (Array.isArray(data?.items)) return data.items[0] ?? null;
    if (data?.item) return data.item;
    if (data?.items && typeof data.items === 'object') return data.items;
    if (data == null) throw new BadGatewayException('Goal API returned a malformed detail response');
    return data;
  }

  // -- Fixtures --

  async getLive(): Promise<NormalizedFootballMatch[]> {
    const cached = await this.getCached('/fixtures/live', 110_000, 10 * 60_000);
    const fetchedAt = new Date(cached.fetchedAt);
    return this.listData(cached.data).map((f: any) => this.normalize(f, fetchedAt));
  }

  async getByDate(date: string): Promise<NormalizedFootballMatch[]> {
    this.assertDate(date);
    const isToday = date === new Date().toISOString().split('T')[0];
    const ttl = isToday ? 5 * 60_000 : 60 * 60_000;
    const cached = await this.getCached(
      '/fixtures/date/' + date,
      ttl,
      isToday ? 30 * 60_000 : BY_DATE_MAX_STALE_MS,
    );
    const fetchedAt = new Date(cached.fetchedAt);
    return this.listData(cached.data).map((f: any) => this.normalize(f, fetchedAt));
  }

  async getResultsToday(): Promise<NormalizedFootballMatch[]> {
    // Results are on-demand only; the scheduler does not spend quota on them.
    const cached = await this.getCached('/results/today', 5 * 60_000, 30 * 60_000);
    const fetchedAt = new Date(cached.fetchedAt);
    return this.listData(cached.data).map((f: any) => this.normalize(f, fetchedAt));
  }

  // -- Match detail endpoints (new capabilities) --

  async getEvents(fixtureId: string) {
    this.assertId(fixtureId, 'fixture id');
    const cached = await this.getCached('/fixtures/' + fixtureId + '/events', 60_000, 10 * 60_000);
    return this.listData(cached.data);
  }

  async getLineups(fixtureId: string) {
    this.assertId(fixtureId, 'fixture id');
    const cached = await this.getCached(
      '/fixtures/' + fixtureId + '/lineups',
      10 * 60_000,
      60 * 60_000,
    );
    return this.singleData(cached.data);
  }

  async getStatistics(fixtureId: string) {
    this.assertId(fixtureId, 'fixture id');
    const cached = await this.getCached('/fixtures/' + fixtureId + '/statistics', 60_000, 10 * 60_000);
    return this.singleData(cached.data);
  }

  async getCommentary(fixtureId: string) {
    this.assertId(fixtureId, 'fixture id');
    const cached = await this.getCached('/fixtures/' + fixtureId + '/commentary', 60_000, 10 * 60_000);
    return this.listData(cached.data);
  }

  private async getFixtureEntry(fixtureId: string): Promise<CacheEntry> {
    this.assertId(fixtureId, 'fixture id');
    return this.getCached('/fixtures/' + fixtureId, 60_000, 10 * 60_000);
  }

  async getFixtureDetail(fixtureId: string) {
    const cached = await this.getFixtureEntry(fixtureId);
    return this.singleData(cached.data);
  }

  async getFixtureNormalized(fixtureId: string) {
    const cached = await this.getFixtureEntry(fixtureId);
    const fixture = this.singleData(cached.data);
    return fixture ? this.normalize(fixture, new Date(cached.fetchedAt)) : null;
  }

  // -- Standings --

  async getStandings(leagueId: string) {
    this.assertId(leagueId, 'league id');
    const cached = await this.getCached('/standings/' + leagueId, 5 * 60_000, 60 * 60_000);
    return this.listData(cached.data).map((s: any) => this.normalizeStanding(s));
  }

  async getTeamDetail(teamId: string) {
    this.assertId(teamId, 'team id');
    const cached = await this.getCached('/teams/' + teamId, 60 * 60_000, BY_DATE_MAX_STALE_MS);
    return this.singleData(cached.data);
  }

  async getTeamSquad(teamId: string) {
    this.assertId(teamId, 'team id');
    const cached = await this.getCached('/teams/' + teamId + '/players', 60 * 60_000, BY_DATE_MAX_STALE_MS);
    return this.listData(cached.data);
  }

  async getTeamResults(teamId: string) {
    this.assertId(teamId, 'team id');
    const cached = await this.getCached('/teams/' + teamId + '/results', 5 * 60_000, 60 * 60_000);
    const fetchedAt = new Date(cached.fetchedAt);
    return this.listData(cached.data).map((f: any) => this.normalize(f, fetchedAt));
  }

  async getTeamUpcoming(teamId: string) {
    this.assertId(teamId, 'team id');
    const cached = await this.getCached('/teams/' + teamId + '/upcoming', 5 * 60_000, 60 * 60_000);
    const fetchedAt = new Date(cached.fetchedAt);
    return this.listData(cached.data).map((f: any) => this.normalize(f, fetchedAt));
  }

  // -- Normalize --

  private numberOrNull(value: unknown): number | null {
    if (value == null || (typeof value !== 'number' && typeof value !== 'string')) return null;
    if (typeof value === 'string' && value.trim() === '') return null;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private normalizeStatus(f: any): string {
    if (f.matchStatus !== 'LIVE') return STATUS_MAP[f.matchStatus] ?? (f.matchStatus ? 'UNKNOWN' : 'NS');
    if (f.matchPeriod === 'NOT_STARTED') return 'NS';
    if (f.matchPeriod === 'FINISHED') return 'FT';
    return LIVE_PERIOD_MAP[f.matchPeriod] ?? 'LIVE';
  }

  private normalizeElapsed(f: any): { elapsed: number | null; elapsedExtra: number | null } {
    let elapsed = this.numberOrNull(f.matchElapsed);
    let elapsedExtra = this.numberOrNull(f.matchExtra);

    if (elapsed == null && f.matchMinute != null) {
      const match = String(f.matchMinute).trim().match(/^(\d+)(?:\+(\d+))?$/);
      if (match) {
        elapsed = Number(match[1]);
        if (elapsedExtra == null && match[2]) elapsedExtra = Number(match[2]);
      }
    }
    if (elapsed == null) {
      const status = this.normalizeStatus(f);
      if (status === 'HT') elapsed = 45;
      if (status === 'FT') elapsed = 90;
      if (status === 'AET') elapsed = 120;
    }

    return { elapsed, elapsedExtra: elapsed == null ? null : elapsedExtra };
  }

  private normalizeKickoff(f: any): Date | null {
    const candidates: unknown[] = [f.kickoffUtc];
    if (f.matchDate) {
      if (String(f.matchDate).includes('T')) {
        candidates.push(f.matchDate);
      } else if (f.matchTime) {
        const rawTime = String(f.matchTime);
        if (/^\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?$/.test(rawTime)) {
          const time = rawTime.length === 5 ? rawTime + ':00' : rawTime;
          candidates.push(f.matchDate + 'T' + time + 'Z');
        }
      }
    }

    for (const candidate of candidates) {
      if (!candidate) continue;
      const parsed = new Date(candidate as string);
      if (!isNaN(parsed.getTime())) return parsed;
    }
    return null;
  }

  private normalize(f: any, lastSyncedAt: Date): NormalizedFootballMatch & { goalApiId: string } {
    if (!f?.id) throw new BadGatewayException('Goal API returned a fixture without an id');
    const { elapsed, elapsedExtra } = this.normalizeElapsed(f);
    return {
      providerId: 'goalapi-',
      goalApiId: f.id,
      id: f.id,
      lastSyncedAt,
      providerName: this.name,
      homeTeam: f.homeTeamName ?? 'Unknown team',
      awayTeam: f.awayTeamName ?? 'Unknown team',
      homeTeamId: f.homeTeamId ?? null,
      awayTeamId: f.awayTeamId ?? null,
      homeTeamLogo: f.teamHomeBadge ?? null,
      awayTeamLogo: f.teamAwayBadge ?? null,
      homeScore: this.numberOrNull(f.homeTeamFtScore) ?? this.numberOrNull(f.homeTeamScore),
      awayScore: this.numberOrNull(f.awayTeamFtScore) ?? this.numberOrNull(f.awayTeamScore),
      status: this.normalizeStatus(f),
      elapsed,
      elapsedExtra,
      competition: f.leagueName ?? '',
      competitionId: f.leagueId ?? null,
      competitionLogo: f.leagueLogo ?? null,
      country: f.countryName ?? null,
      countryFlag: f.countryLogo ?? null,
      season: this.numberOrNull(f.leagueYear) ?? new Date().getFullYear(),
      round: f.matchRound ?? null,
      venue: f.matchStadium ?? null,
      kickoff: this.normalizeKickoff(f),
    };
  }

  private normalizeStanding(r: any) {
    const n = (v: unknown) => this.numberOrNull(v);
    const gf = n(r.overallLeagueGF);
    const ga = n(r.overallLeagueGA);
    return {
      id: r.id ?? null,
      position: n(r.overallLeaguePosition),
      teamId: r.team?.id ?? r.teamId ?? null,
      teamName: r.teamName ?? r.team?.name ?? 'Unknown team',
      badge: r.team?.badge ?? null,
      played: n(r.overallLeaguePlayed),
      won: n(r.overallLeagueW),
      drawn: n(r.overallLeagueD),
      lost: n(r.overallLeagueL),
      goalsFor: gf,
      goalsAgainst: ga,
      goalDiff: gf != null && ga != null ? gf - ga : null,
      points: n(r.overallLeaguePTS),
      promotion: r.overallPromotion ?? null,
    };
  }
}