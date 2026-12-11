import { CricketMatch } from '../services/api';

export function isTopCricketMatch(m: CricketMatch): boolean {
  const name = m.name.toLowerCase();
  return (
    m.matchType === 'test' ||
    m.matchType === 'odi' ||
    name.includes('world cup') ||
    name.includes('ipl') ||
    name.includes('big bash') ||
    name.includes('champions trophy') ||
    name.includes('t20 world') ||
    name.includes('asia cup')
  );
}

// Lets one failed request not hide the results of the others
export type Settled<T> = { ok: true; v: T } | { ok: false; e: any };
export function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (v) => ({ ok: true as const, v }),
    (e) => ({ ok: false as const, e }),
  );
}

// The newest sync time among the matches, so "UPDATED" shows when the DATA was synced,
// not just when the phone asked for it
export function latestSync(items: { lastSyncedAt: string }[]): Date | null {
  let max = 0;
  for (const it of items) {
    const t = new Date(it.lastSyncedAt).getTime();
    if (Number.isFinite(t) && t > max) max = t;
  }
  return max > 0 ? new Date(max) : null;
}

export function errorMessage(e: any): string {
  if (!e?.response) {
    return 'Cannot reach the backend. Check that it is running and your phone is on the same Wi-Fi.';
  }
  return `Server error (${e.response.status})`;
}
