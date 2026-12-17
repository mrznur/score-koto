import { isOnLocalDate, localDateStr, utcDatesCovering } from './dates';

describe('dates', () => {
  it('formats a local date', () => {
    expect(localDateStr(new Date(2026, 11, 15, 2, 0))).toBe('2026-12-15');
  });
  it('places a kickoff on the right local day', () => {
    const k = new Date(2026, 11, 15, 1, 30).toISOString();
    expect(isOnLocalDate(k, '2026-12-15')).toBe(true);
    expect(isOnLocalDate(k, '2026-12-14')).toBe(false);
  });
  it('covers one or two UTC dates', () => {
    const days = utcDatesCovering('2026-12-15');
    expect(days.length).toBeGreaterThanOrEqual(1);
    expect(days.length).toBeLessThanOrEqual(2);
  });
});
