import axios from 'axios';
import { CricketProviderManager } from './cricket-provider.manager';

function cricketMatch(id = 'provider-match-1') {
  return {
    id,
    name: 'Team A vs Team B',
    matchType: 't20',
    status: 'Live',
    dateTimeGMT: '2026-12-11T12:00:00Z',
    teams: ['Team A', 'Team B'],
    matchStarted: true,
    matchEnded: false,
  };
}

function response(data: any, info: any = { hitsToday: 1, hitsLimit: 100 }) {
  return { data: { status: 'success', data, info } };
}

describe('CricketProviderManager', () => {
  let axiosGet: jest.SpyInstance;

  function createManager(limit?: number, withSecondary = true) {
    const values: Record<string, string | number | undefined> = {
      CRICKET_API_KEY: 'primary-key',
      CRICKET_API_KEY_2: withSecondary ? 'secondary-key' : '',
      CRICKET_API_DAILY_LIMIT: limit,
    };
    const config = { get: jest.fn((key: string) => values[key]) };
    return new CricketProviderManager(config as any);
  }

  beforeEach(() => {
    axiosGet = jest.spyOn(axios, 'get');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('passes the pagination offset and normalizes valid matches', async () => {
    axiosGet.mockResolvedValue(response([cricketMatch()]));
    const manager = createManager();

    const result = await manager.getCurrentMatchesPage(25);

    expect(result.rawCount).toBe(1);
    expect(result.matches[0]).toMatchObject({
      providerId: 'provider-match-1',
      name: 'Team A vs Team B',
      matchStarted: true,
      matchEnded: false,
    });
    expect(axiosGet.mock.calls[0][0]).toContain('offset=25');
  });

  it('retains raw page count when malformed rows are filtered', async () => {
    axiosGet.mockResolvedValue(response([{ name: 'missing id' }, cricketMatch()]));
    const manager = createManager();

    const result = await manager.getCurrentMatchesPage();

    expect(result.rawCount).toBe(2);
    expect(result.matches).toHaveLength(1);
  });

  it('rejects malformed successful responses instead of treating them as empty', async () => {
    axiosGet.mockResolvedValue(response(null));
    const manager = createManager();

    await expect(manager.getCurrentMatchesPage()).rejects.toMatchObject({ status: 502 });
  });

  it('resets local key usage when the UTC day changes', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T23:59:00Z'));
    axiosGet
      .mockResolvedValueOnce(response([], { hitsToday: 99, hitsLimit: 100 }))
      .mockResolvedValueOnce(response([], { hitsToday: 1, hitsLimit: 100 }));
    const manager = createManager(undefined, false);

    await manager.getCurrentMatches();
    expect(manager.getProviderStatuses()[0].quotaUsed).toBe(99);

    jest.setSystemTime(new Date('2026-12-12T00:01:00Z'));
    await manager.getCurrentMatches();
    expect(manager.getProviderStatuses()[0].quotaUsed).toBe(1);
  });

  it('reconciles provider quota and rotates after an exhausted-key response', async () => {
    axiosGet
      .mockResolvedValueOnce({
        data: {
          status: 'failure',
          message: 'Quota exceeded for today',
          info: { hitsToday: 100, hitsLimit: 100 },
        },
      })
      .mockResolvedValueOnce(response([], { hitsToday: 1, hitsLimit: 100 }));
    const manager = createManager();

    await manager.getCurrentMatches();

    expect(axiosGet).toHaveBeenCalledTimes(2);
    expect(axiosGet.mock.calls[0][0]).toContain('apikey=primary-key');
    expect(axiosGet.mock.calls[1][0]).toContain('apikey=secondary-key');
    expect(manager.getProviderStatuses()[0]).toMatchObject({ available: false, quotaUsed: 100 });
  });

  it('rotates on an HTTP authentication failure', async () => {
    axiosGet
      .mockRejectedValueOnce({ response: { status: 401, data: { message: 'Invalid API key' } } })
      .mockResolvedValueOnce(response([]));
    const manager = createManager();

    await manager.getCurrentMatches();

    expect(axiosGet).toHaveBeenCalledTimes(2);
    expect(axiosGet.mock.calls[1][0]).toContain('apikey=secondary-key');
  });

  it('reserves quota synchronously so concurrent calls use different exhausted keys', async () => {
    const pending: Array<(value: any) => void> = [];
    axiosGet.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
    const manager = createManager(1);

    const first = manager.getCurrentMatches();
    const second = manager.getCurrentMatches();

    expect(axiosGet).toHaveBeenCalledTimes(2);
    expect(axiosGet.mock.calls[0][0]).toContain('apikey=primary-key');
    expect(axiosGet.mock.calls[1][0]).toContain('apikey=secondary-key');
    pending.forEach((resolve) => resolve(response([], { hitsToday: 1, hitsLimit: 1 })));
    await Promise.all([first, second]);
  });

  it('does not rotate for an ordinary upstream request failure', async () => {
    axiosGet.mockResolvedValue({ data: { status: 'failure', message: 'Match not found' } });
    const manager = createManager();

    await expect(manager.getScorecard('match-id')).rejects.toThrow('Match not found');
    expect(axiosGet).toHaveBeenCalledTimes(1);
  });

  it('fails clearly when no keys are configured', async () => {
    const manager = new CricketProviderManager({ get: jest.fn().mockReturnValue('') } as any);

    await expect(manager.getCurrentMatches()).rejects.toMatchObject({ status: 503 });
    expect(axiosGet).not.toHaveBeenCalled();
  });
});
