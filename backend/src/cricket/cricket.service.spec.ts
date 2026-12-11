import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CricketService } from './cricket.service';
import { NormalizedCricketMatch } from '../providers/provider.types';

function normalized(id: string): NormalizedCricketMatch {
  return {
    providerId: id,
    providerName: 'cricketdata',
    name: `Match ${id}`,
    matchType: 't20',
    status: 'Live',
    venue: null,
    date: new Date('2026-12-11T12:00:00Z'),
    teams: ['Team A', 'Team B'],
    teamInfo: [],
    score: [],
    seriesId: null,
    matchStarted: true,
    matchEnded: false,
  };
}

function page(start: number, count: number) {
  return {
    rawCount: count,
    matches: Array.from({ length: count }, (_, index) => normalized(`match-${start + index}`)),
  };
}

function createService() {
  const prisma = {
    cricketMatch: {
      count: jest.fn().mockResolvedValue(0),
      upsert: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
    },
    cricketScorecard: {
      deleteMany: jest.fn(),
      create: jest.fn(),
    },
    syncLog: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(),
  };
  const providers = {
    getCurrentMatchesPage: jest.fn(),
    getScorecard: jest.fn(),
    getProviderStatuses: jest.fn().mockReturnValue([]),
  };
  return {
    service: new CricketService(prisma as any, providers as any),
    prisma,
    providers,
  };
}

describe('CricketService', () => {
  it('fetches every page and reconciles stale matches only after all upserts', async () => {
    const { service, prisma, providers } = createService();
    providers.getCurrentMatchesPage
      .mockResolvedValueOnce(page(0, 25))
      .mockResolvedValueOnce(page(25, 25))
      .mockResolvedValueOnce(page(50, 10));

    await expect(service.syncCurrent()).resolves.toBe(60);

    expect(providers.getCurrentMatchesPage.mock.calls.map((call) => call[0])).toEqual([0, 25, 50]);
    expect(prisma.cricketMatch.upsert).toHaveBeenCalledTimes(60);
    const lastUpsertOrder = prisma.cricketMatch.upsert.mock.invocationCallOrder[59];
    expect(prisma.cricketMatch.updateMany.mock.invocationCallOrder[0]).toBeGreaterThan(lastUpsertOrder);
    expect(prisma.cricketMatch.updateMany).toHaveBeenCalledWith({
      where: {
        matchStarted: true,
        matchEnded: false,
        stale: false,
        providerId: { notIn: expect.arrayContaining(['match-0', 'match-59']) },
      },
      data: { stale: true },
    });
    expect(prisma.cricketMatch.upsert.mock.calls[0][0]).toMatchObject({
      create: { stale: false },
      update: { stale: false },
    });
    expect(prisma.syncLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'success', records: 60 }),
    });
  });

  it('never reconciles stale matches after a partial page failure', async () => {
    const { service, prisma, providers } = createService();
    providers.getCurrentMatchesPage
      .mockResolvedValueOnce(page(0, 25))
      .mockRejectedValueOnce(new Error('page two unavailable'));

    await expect(service.syncCurrent()).rejects.toThrow('page two unavailable');

    expect(prisma.cricketMatch.upsert).not.toHaveBeenCalled();
    expect(prisma.cricketMatch.updateMany).not.toHaveBeenCalled();
    expect(prisma.syncLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ status: 'failed', error: 'page two unavailable' }),
    });
  });

  it('fails rather than silently accepting a sync beyond the pagination safety bound', async () => {
    const { service, prisma, providers } = createService();
    providers.getCurrentMatchesPage.mockResolvedValue(page(0, 25));

    await expect(service.syncCurrent()).rejects.toThrow('sync is incomplete');

    expect(providers.getCurrentMatchesPage).toHaveBeenCalledTimes(20);
    expect(prisma.cricketMatch.upsert).not.toHaveBeenCalled();
    expect(prisma.cricketMatch.updateMany).not.toHaveBeenCalled();
  });

  it('reconciles all active records after a valid empty response', async () => {
    const { service, prisma, providers } = createService();
    providers.getCurrentMatchesPage.mockResolvedValue({ rawCount: 0, matches: [] });

    await expect(service.syncCurrent()).resolves.toBe(0);

    expect(prisma.cricketMatch.updateMany).toHaveBeenCalledWith({
      where: { matchStarted: true, matchEnded: false, stale: false },
      data: { stale: true },
    });
  });

  it('excludes stale matches from activity, live, fixture, result, and date queries', async () => {
    const { service, prisma } = createService();

    await service.hasActivity();
    await service.getLive();
    await service.getFixtures();
    await service.getResults();
    await service.getByDate('2026-12-11');

    expect(prisma.cricketMatch.count.mock.calls[0][0].where.stale).toBe(false);
    for (const call of prisma.cricketMatch.findMany.mock.calls) {
      expect(call[0].where.stale).toBe(false);
    }
    expect(prisma.cricketMatch.findMany.mock.calls[3][0].where.date).toEqual({
      gte: new Date('2026-12-11T00:00:00.000Z'),
      lt: new Date('2026-12-12T00:00:00.000Z'),
    });
  });

  it('loads a missing scorecard on demand using the raw provider match ID', async () => {
    const { service, prisma, providers } = createService();
    const match = {
      id: 'database-id', providerId: 'provider-id', matchStarted: true, matchEnded: false,
      stale: false, scorecard: [],
    };
    const inning = { inning: 'Team A Inning 1', batting: [], bowling: [] };
    prisma.cricketMatch.findUnique
      .mockResolvedValueOnce(match)
      .mockResolvedValueOnce({ ...match, scorecard: [inning] });
    providers.getScorecard.mockResolvedValue({ status: 'success', data: { scorecard: [inning] } });
    prisma.$transaction.mockResolvedValue([]);

    const result = await service.getMatch('database-id');

    expect(providers.getScorecard).toHaveBeenCalledWith('provider-id');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(result.scorecard).toEqual([inning]);
  });

  it('degrades scorecard-only failures without discarding valid match data', async () => {
    const { service, prisma, providers } = createService();
    const match = {
      id: 'database-id', providerId: 'provider-id', matchStarted: true, matchEnded: false,
      stale: false, scorecard: [],
    };
    prisma.cricketMatch.findUnique.mockResolvedValue(match);
    providers.getScorecard.mockRejectedValue(new Error('scorecard upstream unavailable'));

    const result = await service.getMatch('database-id');

    expect(result).toMatchObject({ id: 'database-id', scorecardUnavailable: true });
  });

  it('returns 404 for a missing match instead of a null success response', async () => {
    const { service, prisma } = createService();
    prisma.cricketMatch.findUnique.mockResolvedValue(null);

    await expect(service.getMatch('missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects invalid calendar dates without querying the database', async () => {
    const { service, prisma } = createService();

    await expect(service.getByDate('2026-02-30')).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.cricketMatch.findMany).not.toHaveBeenCalled();
  });
});
