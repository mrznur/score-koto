import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { CricketProviderManager } from '../providers/cricket-provider.manager';
import { NormalizedCricketMatch } from '../providers/provider.types';

const CRICKET_PAGE_SIZE = 25;
const CRICKET_MAX_PAGES = 20;

@Injectable()
export class CricketService {
  private readonly logger = new Logger(CricketService.name);
  private readonly scorecardInFlight = new Map<string, Promise<number>>();

  constructor(
    private prisma: PrismaService,
    private providers: CricketProviderManager,
  ) {}

  // Activity check (used by the scheduler to avoid wasting quota) ---------

  /** True if a match is live, or should have started within the last 30 min / starts within 15 min. */
  async hasActivity(): Promise<boolean> {
    const now = Date.now();
    const count = await this.prisma.cricketMatch.count({
      where: {
        stale: false,
        OR: [
          { matchStarted: true, matchEnded: false },
          {
            matchStarted: false,
            date: {
              gte: new Date(now - 30 * 60_000),
              lte: new Date(now + 15 * 60_000),
            },
          },
        ],
      },
    });
    return count > 0;
  }

  remainingQuota(): number { return this.providers.getRemainingQuota(); }

  async pruneSyncLogs(days = 14): Promise<number> {
    const r = await this.prisma.syncLog.deleteMany({
      where: { createdAt: { lt: new Date(Date.now() - days * 86_400_000) } },
    });
    return r.count;
  }

  // Sync -------------------------------------------------------------------

  async syncCurrent(): Promise<number> {
    this.logger.log('Syncing current cricket matches...');
    try {
      const byProviderId = new Map<string, NormalizedCricketMatch>();
      let complete = false;

      for (let page = 0; page < CRICKET_MAX_PAGES; page += 1) {
        const result = await this.providers.getCurrentMatchesPage(page * CRICKET_PAGE_SIZE);
        for (const match of result.matches) byProviderId.set(match.providerId, match);
        if (result.rawCount < CRICKET_PAGE_SIZE) {
          complete = true;
          break;
        }
      }
      if (!complete) {
        throw new Error(`Cricket pagination exceeded ${CRICKET_MAX_PAGES} pages; sync is incomplete`);
      }

      const matches = [...byProviderId.values()];
      for (const match of matches) await this.upsert(match);
      await this.reconcileMissing(matches.map((match) => match.providerId));
      await this.logSync('cricket', 'current', 'success', matches.length);
      this.logger.log(`Synced ${matches.length} cricket matches`);
      return matches.length;
    } catch (err: any) {
      const message = err?.message ?? String(err);
      await this.logSync('cricket', 'current', 'failed', 0, message);
      this.logger.error(`Cricket sync failed: ${message}`);
      throw err;
    }
  }

  private async reconcileMissing(providerIds: string[]): Promise<void> {
    // Never run this after a partial sync: an upstream page failure must not
    // retire valid matches merely because they were absent from fetched pages.
    await this.prisma.cricketMatch.updateMany({
      where: {
        matchStarted: true,
        matchEnded: false,
        stale: false,
        ...(providerIds.length > 0 ? { providerId: { notIn: providerIds } } : {}),
      },
      data: { stale: true },
    });
  }

  async syncScorecard(matchId: string): Promise<number> {
    const match = await this.prisma.cricketMatch.findUnique({ where: { id: matchId } });
    if (!match) throw new NotFoundException('Match not found');
    return this.fetchAndStoreScorecard(matchId, match.providerId);
  }

  private fetchAndStoreScorecard(matchId: string, providerId: string): Promise<number> {
    const existing = this.scorecardInFlight.get(matchId);
    if (existing) return existing;
    const p = this.doFetchAndStoreScorecard(matchId, providerId).finally(() =>
      this.scorecardInFlight.delete(matchId),
    );
    this.scorecardInFlight.set(matchId, p);
    return p;
  }

  private async doFetchAndStoreScorecard(matchId: string, providerId: string): Promise<number> {
    const data = await this.providers.getScorecard(providerId);
    if (data.status !== 'success' || !Array.isArray(data.data?.scorecard)) return 0;

    // Delete + recreate inside one transaction so a failure never leaves an empty scorecard.
    await this.prisma.$transaction([
      this.prisma.cricketScorecard.deleteMany({ where: { matchId } }),
      ...data.data.scorecard.map((innings: any) =>
        this.prisma.cricketScorecard.create({
          data: {
            matchId,
            inning: String(innings.inning ?? 'Innings'),
            batting: innings.batting ?? [],
            bowling: innings.bowling ?? [],
            extras: innings.extras ?? null,
            totals: innings.totals ?? null,
          },
        }),
      ),
    ]);
    return data.data.scorecard.length;
  }

  private async upsert(m: NormalizedCricketMatch) {
    await this.prisma.cricketMatch.upsert({
      where: { providerId: m.providerId },
      create: {
        providerId: m.providerId,
        name: m.name,
        matchType: m.matchType,
        status: m.status,
        venue: m.venue,
        date: m.date,
        teams: m.teams,
        teamInfo: m.teamInfo,
        score: m.score ?? [],
        seriesId: m.seriesId,
        matchStarted: m.matchStarted,
        matchEnded: m.matchEnded,
        stale: false,
        lastSyncedAt: new Date(),
      },
      update: {
        name: m.name,
        matchType: m.matchType,
        status: m.status,
        venue: m.venue,
        date: m.date,
        teams: m.teams,
        teamInfo: m.teamInfo,
        score: m.score ?? [],
        seriesId: m.seriesId,
        matchStarted: m.matchStarted,
        matchEnded: m.matchEnded,
        stale: false,
        lastSyncedAt: new Date(),
      },
    });
  }

  // Read -------------------------------------------------------------------

  async getLive() {
    return this.prisma.cricketMatch.findMany({
      where: { matchStarted: true, matchEnded: false, stale: false },
      orderBy: { date: 'desc' },
    });
  }

  async getFixtures() {
    const now = new Date();
    return this.prisma.cricketMatch.findMany({
      where: { date: { gte: now }, matchStarted: false, stale: false },
      orderBy: { date: 'asc' },
      take: 30,
    });
  }

  async getResults() {
    return this.prisma.cricketMatch.findMany({
      where: { matchEnded: true, stale: false },
      orderBy: { date: 'desc' },
      take: 30,
    });
  }

  async getMatch(id: string) {
    const match = await this.prisma.cricketMatch.findUnique({
      where: { id },
      include: { scorecard: true },
    });
    if (!match) throw new NotFoundException('Match not found');

    const latestScorecardUpdate = match.scorecard.reduce(
      (latest, inning) => Math.max(latest, inning.updatedAt.getTime()),
      0,
    );
    const shouldRefresh = !match.stale && match.matchStarted && (
      match.scorecard.length === 0
      || (!match.matchEnded && Date.now() - latestScorecardUpdate >= 5 * 60_000)
    );
    if (!shouldRefresh) return match;

    try {
      await this.fetchAndStoreScorecard(match.id, match.providerId);
      return (await this.prisma.cricketMatch.findUnique({
        where: { id },
        include: { scorecard: true },
      })) ?? match;
    } catch (error: any) {
      this.logger.warn(`Scorecard for ${id} unavailable: ${error?.message ?? String(error)}`);
      return { ...match, scorecardUnavailable: true };
    }
  }

  async getByDate(date: string) {
    const start = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
    if (!start || isNaN(start.getTime()) || start.toISOString().slice(0, 10) !== date) {
      throw new BadRequestException('Invalid date; expected YYYY-MM-DD');
    }
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 1);
    return this.prisma.cricketMatch.findMany({
      where: { date: { gte: start, lt: end }, stale: false },
      orderBy: { date: 'asc' },
    });
  }

  getProviderStatuses() {
    return this.providers.getProviderStatuses();
  }

  // Sync log ---------------------------------------------------------------

  private async logSync(provider: string, job: string, status: string, records: number, error?: string) {
    await this.prisma.syncLog.create({ data: { provider, job, status, records, error } });
  }
}
