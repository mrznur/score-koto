import { dedupeMatches } from './featured';

const base = { homeTeam: 'Rangers', awayTeam: 'X', kickoff: '2026-12-15T12:00:00Z' } as any;

describe('dedupeMatches', () => {
  it('keeps different matches that share a team name and kickoff', () => {
    const list = [
      { ...base, id: '1', lastSyncedAt: '2026-12-15T10:00:00Z' },
      { ...base, id: '2', awayTeam: 'Y', lastSyncedAt: '2026-12-15T10:00:00Z' },
    ];
    expect(dedupeMatches(list)).toHaveLength(2);
  });
  it('keeps the newest row per id', () => {
    const list = [
      { ...base, id: '1', homeScore: 0, lastSyncedAt: '2026-12-15T10:00:00Z' },
      { ...base, id: '1', homeScore: 1, lastSyncedAt: '2026-12-15T10:05:00Z' },
    ];
    expect(dedupeMatches(list)).toEqual([list[1]]);
  });
});
