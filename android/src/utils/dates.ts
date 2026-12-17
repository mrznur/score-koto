export function localDateStr(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function localDayRange(dateStr: string): { start: number; end: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return {
    start: new Date(y, m - 1, d).getTime(),
    end: new Date(y, m - 1, d + 1).getTime(),
  };
}

export function utcDatesCovering(dateStr: string): string[] {
  const { start, end } = localDayRange(dateStr);
  return Array.from(new Set([start, end - 1].map(t => new Date(t).toISOString().slice(0, 10))));
}

export function isOnLocalDate(iso: string | null | undefined, dateStr: string): boolean {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return false;
  const { start, end } = localDayRange(dateStr);
  return t >= start && t < end;
}