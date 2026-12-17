import { SyncService } from './sync.service';

function createService() {
  const football = {
    getLive: jest.fn(),
    getLiveOnly: jest.fn().mockResolvedValue([{ id: 'match-1' }]),
  };
  const cricket = {
    hasActivity: jest.fn(),
    syncCurrent: jest.fn(),
    getLive: jest.fn(),
  };
  const gateway = {
    pushFootballUpdate: jest.fn(),
    pushCricketUpdate: jest.fn(),
    clientCount: 1,
  };
  return {
    service: new SyncService(football as any, cricket as any, gateway as any),
    football,
    gateway,
  };
}

describe('SyncService football quota behavior', () => {
  afterEach(() => jest.useRealTimers());

  it('pushes only the live endpoint during active hours', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T12:00:00Z'));
    const { service, football, gateway } = createService();

    await service.syncFootballLive();

    expect(football.getLiveOnly).toHaveBeenCalledTimes(1);
    expect(football.getLive).not.toHaveBeenCalled();
    expect(gateway.pushFootballUpdate).toHaveBeenCalledWith([{ id: 'match-1' }]);
  });

  it('does not spend football quota outside active hours', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T02:00:00Z'));
    const { service, football, gateway } = createService();

    await service.syncFootballLive();

    expect(football.getLiveOnly).not.toHaveBeenCalled();
    expect(gateway.pushFootballUpdate).not.toHaveBeenCalled();
  });

  it('does not call upstream when no socket clients are connected', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-12-11T12:00:00Z'));
    const { service, football, gateway } = createService();
    gateway.clientCount = 0;
    await service.syncFootballLive();
    expect(football.getLiveOnly).not.toHaveBeenCalled();
  });
});
