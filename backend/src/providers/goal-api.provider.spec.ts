import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import axios from 'axios';
import { GoalApiProvider } from './goal-api.provider';

function fixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'fixture-raw-id',
    matchStatus: 'SCHEDULED',
    matchPeriod: 'NOT_STARTED',
    matchLive: '0',
    matchMinute: '',
    matchElapsed: null,
    matchExtra: null,
    homeTeamName: 'Home FC',
    awayTeamName: 'Away FC',
    homeTeamId: 'home-raw-id',
    awayTeamId: 'away-raw-id',
    homeTeamScore: null,
    awayTeamScore: null,
    homeTeamFtScore: null,
    awayTeamFtScore: null,
    leagueName: 'League',
    leagueId: 'league-raw-id',
    leagueYear: 2026,
    kickoffUtc: '2026-12-11T18:45:00Z',
    matchDate: null,
    matchTime: null,
    ...overrides,
  };
}

function listBody(items: any[] = []) {
  return { data: { data: { items } } };
}

describe('GoalApiProvider', () => {
  let axiosGet: jest.SpyInstance;

  function createProvider(cacheSize?: number, apiKey = 'test-key', initialUsed = 0) {
    let used = initialUsed;
    const config = {
      get: jest.fn((key: string) => {
        if (key === 'GOAL_API_KEY') return apiKey;
        if (key === 'GOAL_API_CACHE_MAX_ENTRIES') return cacheSize;
        return undefined;
      }),
    };
    const quota = {
      getUsed: jest.fn().mockResolvedValue(initialUsed),
      record: jest.fn().mockImplementation(() => Promise.resolve(++used)),
    };
    return {
      provider: new GoalApiProvider(config as any, quota as any),
      quota,
    };
  }

  beforeEach(() => {
    axiosGet = jest.spyOn(axios, 'get');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('normalizes scheduled fixtures with raw IDs and matchDate/matchTime kickoff', async () => {
    axiosGet.mockResolvedValue(listBody([fixture({
      kickoffUtc: null,
      matchDate: '2026-12-11',
      matchTime: '18:45',
    })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match).toMatchObject({
      id: 'fixture-raw-id',
      goalApiId: 'fixture-raw-id',
      status: 'NS',
      elapsed: null,
      elapsedExtra: null,
      homeTeamId: 'home-raw-id',
      awayTeamId: 'away-raw-id',
      competitionId: 'league-raw-id',
      kickoff: new Date('2026-12-11T18:45:00Z'),
    });
  });

  it('uses matchStatus/matchPeriod instead of treating legacy matchLive as boolean', async () => {
    axiosGet.mockResolvedValue(listBody([fixture({
      matchStatus: 'LIVE',
      matchPeriod: 'SECOND_HALF',
      matchLive: '0',
      matchMinute: '67',
      matchElapsed: 67,
      homeTeamScore: '2',
      awayTeamScore: '1',
    })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match).toMatchObject({ status: '2H', elapsed: 67, homeScore: 2, awayScore: 1 });
  });

  it('normalizes halftime and preserves stoppage time', async () => {
    axiosGet.mockResolvedValue(listBody([fixture({
      matchStatus: 'LIVE',
      matchPeriod: 'HALF_TIME',
      matchMinute: 'Half Time',
      matchElapsed: 45,
      matchExtra: 2,
    })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match).toMatchObject({ status: 'HT', elapsed: 45, elapsedExtra: 2 });
  });

  it('parses stoppage time from matchMinute when structured elapsed is absent', async () => {
    axiosGet.mockResolvedValue(listBody([fixture({
      matchStatus: 'LIVE',
      matchPeriod: 'SECOND_HALF',
      matchMinute: '90+3',
    })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match).toMatchObject({ status: '2H', elapsed: 90, elapsedExtra: 3 });
  });

  it('normalizes finished matches even when legacy matchLive remains 1', async () => {
    axiosGet.mockResolvedValue(listBody([fixture({
      matchStatus: 'FINISHED',
      matchPeriod: 'FINISHED',
      matchLive: '1',
      matchMinute: 'Finished',
      matchElapsed: 90,
      matchExtra: 4,
      homeTeamScore: '2',
      homeTeamFtScore: '3',
      awayTeamScore: '1',
      awayTeamFtScore: '2',
    })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match).toMatchObject({
      status: 'FT', elapsed: 90, elapsedExtra: 4, homeScore: 3, awayScore: 2,
    });
  });

  it.each([
    ['POSTPONED', 'PST'],
    ['CANCELLED', 'CANC'],
    ['AFTER_ET', 'AET'],
    ['AFTER_PEN', 'PEN'],
  ])('maps %s to %s', async (matchStatus, status) => {
    axiosGet.mockResolvedValue(listBody([fixture({ matchStatus })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match.status).toBe(status);
  });

  it('preserves generic live and unknown statuses rather than inventing a period', async () => {
    axiosGet.mockResolvedValue(listBody([
      fixture({ id: 'live', matchStatus: 'LIVE', matchPeriod: null }),
      fixture({ id: 'unknown', matchStatus: 'NEW_PROVIDER_STATE' }),
    ]));
    const { provider } = createProvider();

    const matches = await provider.getLive();

    expect(matches.map((match) => match.status)).toEqual(['LIVE', 'UNKNOWN']);
  });

  it('preserves nullable team IDs and kickoff', async () => {
    axiosGet.mockResolvedValue(listBody([fixture({
      homeTeamId: null,
      awayTeamId: null,
      leagueId: null,
      kickoffUtc: null,
      matchDate: '2026-12-11',
      matchTime: null,
    })]));
    const { provider } = createProvider();

    const [match] = await provider.getLive();

    expect(match).toMatchObject({
      homeTeamId: null, awayTeamId: null, competitionId: null, kickoff: null,
    });
  });

  it('rejects malformed list payloads instead of returning a successful empty list', async () => {
    axiosGet.mockResolvedValue({ data: { data: { unexpected: true } } });
    const { provider } = createProvider();

    await expect(provider.getLive()).rejects.toMatchObject({ status: 502 });
  });

  it('rejects invalid dates and IDs before making an upstream request', async () => {
    const { provider } = createProvider();

    await expect(provider.getByDate('2026-02-30')).rejects.toBeInstanceOf(BadRequestException);
    await expect(provider.getTeamDetail('../bad')).rejects.toBeInstanceOf(BadRequestException);
    expect(axiosGet).not.toHaveBeenCalled();
  });

  it('coalesces concurrent requests and consumes quota only for the network attempt', async () => {
    let resolveRequest: (value: any) => void;
    axiosGet.mockImplementation(() => new Promise((resolve) => { resolveRequest = resolve; }));
    const { provider, quota } = createProvider();

    const first = provider.getResultsToday();
    const second = provider.getResultsToday();
    while (axiosGet.mock.calls.length === 0) await Promise.resolve();
    resolveRequest!(listBody([fixture()]));
    const [firstResult, secondResult] = await Promise.all([first, second]);

    expect(axiosGet).toHaveBeenCalledTimes(1);
    expect(quota.record).toHaveBeenCalledTimes(1);
    expect(firstResult[0].lastSyncedAt).toEqual(secondResult[0].lastSyncedAt);
  });

  it('serves fresh cache entries without consuming additional quota', async () => {
    axiosGet.mockResolvedValue(listBody([fixture()]));
    const { provider, quota } = createProvider();

    const first = await provider.getResultsToday();
    const second = await provider.getResultsToday();

    expect(axiosGet).toHaveBeenCalledTimes(1);
    expect(quota.record).toHaveBeenCalledTimes(1);
    expect(first[0].lastSyncedAt).toEqual(second[0].lastSyncedAt);
  });

  it('evicts the least recently used endpoint beyond the configured bound', async () => {
    axiosGet.mockResolvedValue(listBody());
    const { provider } = createProvider(2);

    await provider.getByDate('2026-01-01');
    await provider.getByDate('2026-01-02');
    await provider.getByDate('2026-01-01'); // refresh date 1; date 2 is now oldest
    await provider.getByDate('2026-01-03');
    await provider.getByDate('2026-01-02');

    expect(axiosGet).toHaveBeenCalledTimes(4);
  });

  it('serves finite stale cache on failure and errors after the stale limit', async () => {
    let now = 0;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    axiosGet.mockResolvedValueOnce(listBody([fixture()])).mockRejectedValue(new Error('offline'));
    const { provider } = createProvider();

    const initial = await provider.getResultsToday();
    now = 301_000;
    const stale = await provider.getResultsToday();
    expect(stale[0].lastSyncedAt).toEqual(initial[0].lastSyncedAt);

    now = 2_000_000;
    await expect(provider.getResultsToday()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('reserves the hard-stop budget synchronously across different endpoints', async () => {
    axiosGet.mockResolvedValue(listBody());
    const { provider, quota } = createProvider(undefined, 'test-key', 899);

    const results = await Promise.allSettled([
      provider.getLive(),
      provider.getResultsToday(),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find((result) => result.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 429 });
    expect(axiosGet).toHaveBeenCalledTimes(1);
    expect(quota.record).toHaveBeenCalledTimes(1);
    expect(provider.status.quotaUsed).toBe(900);
  });

  it.each([
    [400, 400],
    [401, 503],
    [404, 404],
    [429, 429],
    [500, 502],
    [undefined, 503],
  ])('maps upstream status %s to HTTP %s', async (upstreamStatus, expectedStatus) => {
    axiosGet.mockRejectedValue({ response: upstreamStatus ? { status: upstreamStatus } : undefined });
    const { provider } = createProvider();

    await expect(provider.getTeamDetail('team-id')).rejects.toMatchObject({ status: expectedStatus });
  });

  it('fails clearly when the API key is missing', async () => {
    const { provider } = createProvider(undefined, '');

    await expect(provider.getLive()).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(axiosGet).not.toHaveBeenCalled();
  });
});
