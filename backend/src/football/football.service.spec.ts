import { FootballService } from './football.service';

const match = {
  id: 'match-1',
  status: '1H',
  kickoff: new Date('2026-12-11T12:00:00Z'),
} as any;

function createService() {
  const provider = {
    getLive: jest.fn(),
    getResultsToday: jest.fn(),
    getByDate: jest.fn(),
    getFixtureNormalized: jest.fn(),
    getEvents: jest.fn(),
    getStatistics: jest.fn(),
    getLineups: jest.fn(),
    getCommentary: jest.fn(),
  };
  return { service: new FootballService(provider as any), provider };
}

describe('FootballService', () => {
  it('returns only the live endpoint for /football/live', async () => {
    const { service, provider } = createService();
    provider.getLive.mockResolvedValue([match]);
    await expect(service.getLive()).resolves.toEqual([match]);
    expect(provider.getResultsToday).not.toHaveBeenCalled();
  });

  it('propagates a live failure instead of returning an empty list', async () => {
    const { service, provider } = createService();
    const error = new Error('provider unavailable');
    provider.getLive.mockRejectedValue(error);
    await expect(service.getLive()).rejects.toBe(error);
  });

  it('only fetches the requested sections', async () => {
    const { service, provider } = createService();
    provider.getFixtureNormalized.mockResolvedValue(match);
    provider.getEvents.mockResolvedValue([]);
    await service.getMatchDetail('match-1', ['events']);
    expect(provider.getStatistics).not.toHaveBeenCalled();
    expect(provider.getLineups).not.toHaveBeenCalled();
    expect(provider.getCommentary).not.toHaveBeenCalled();
  });

  it('uses only the live endpoint for scheduled pushes', async () => {
    const { service, provider } = createService();
    provider.getLive.mockResolvedValue([match]);

    await expect(service.getLiveOnly()).resolves.toEqual([match]);
    expect(provider.getResultsToday).not.toHaveBeenCalled();
  });

  it('propagates fixture failures and excludes matches without a usable kickoff', async () => {
    const { service, provider } = createService();
    provider.getByDate.mockResolvedValueOnce([
      { ...match, status: 'NS', kickoff: null },
      { ...match, id: 'future', status: 'NS', kickoff: new Date(Date.now() + 60_000) },
      { ...match, id: 'past', status: 'NS', kickoff: new Date(Date.now() - 60_000) },
    ]);

    const fixtures = await service.getFixtures();
    expect(fixtures.map((item) => item.id)).toEqual(['future']);

    provider.getByDate.mockRejectedValueOnce(new Error('date unavailable'));
    await expect(service.getFixtures()).rejects.toThrow('date unavailable');
  });

  it('propagates primary match-detail failures', async () => {
    const { service, provider } = createService();
    const error = new Error('detail unavailable');
    provider.getFixtureNormalized.mockRejectedValue(error);
    provider.getEvents.mockResolvedValue([]);
    provider.getStatistics.mockResolvedValue(null);
    provider.getLineups.mockResolvedValue(null);
    provider.getCommentary.mockResolvedValue([]);

    await expect(service.getMatchDetail('match-1')).rejects.toBe(error);
  });

  it('reports exactly which optional detail sections are unavailable', async () => {
    const { service, provider } = createService();
    provider.getFixtureNormalized.mockResolvedValue(match);
    provider.getEvents.mockRejectedValue(new Error('events failed'));
    provider.getStatistics.mockResolvedValue({ possession: 50 });
    provider.getLineups.mockRejectedValue(new Error('lineups failed'));
    provider.getCommentary.mockResolvedValue([{ text: 'Kick off' }]);

    const result = await service.getMatchDetail('match-1', ['events', 'statistics', 'lineups', 'commentary']);

    expect(result).toMatchObject({
      match,
      events: [],
      statistics: { possession: 50 },
      lineups: null,
      commentary: [{ text: 'Kick off' }],
      goalApiAvailable: true,
      degraded: true,
      unavailableSections: ['events', 'lineups'],
    });
  });
});
