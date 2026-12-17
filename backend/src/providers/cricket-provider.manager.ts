import {
  BadGatewayException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { NormalizedCricketMatch, ProviderStatus } from './provider.types';

interface CricketKey {
  key: string;
  used: number;
  limit: number;
  label: string;
  lastError: string | null;
}

// Holds multiple CricAPI keys and rotates only when a key cannot serve requests.
@Injectable()
export class CricketProviderManager {
  private readonly logger = new Logger(CricketProviderManager.name);
  private readonly baseUrl = 'https://api.cricapi.com/v1';
  private readonly keys: CricketKey[];
  private usageDay = this.utcDay();

  constructor(private config: ConfigService) {
    const configuredLimit = Number(this.config.get('CRICKET_API_DAILY_LIMIT'));
    const limit = Number.isFinite(configuredLimit) && configuredLimit > 0
      ? Math.floor(configuredLimit)
      : 100;
    this.keys = [
      { key: this.config.get<string>('CRICKET_API_KEY') ?? '', label: 'primary' },
      { key: this.config.get<string>('CRICKET_API_KEY_2') ?? '', label: 'secondary' },
    ]
      .filter((entry) => entry.key !== '')
      .map((entry) => ({ ...entry, used: 0, limit, lastError: null }));
  }

  private utcDay(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private resetExpiredUsage(): void {
    const today = this.utcDay();
    if (today === this.usageDay) return;
    this.usageDay = today;
    for (const key of this.keys) {
      key.used = 0;
      key.lastError = null;
    }
  }

  getProviderStatuses(): ProviderStatus[] {
    this.resetExpiredUsage();
    return this.keys.map((key) => ({
      name: `cricketdata-${key.label}`,
      available: key.used < key.limit,
      quotaUsed: key.used,
      quotaLimit: key.limit,
      lastError: key.lastError,
    }));
  }

  getRemainingQuota(): number {
    this.resetExpiredUsage();
    return this.keys.reduce((sum, k) => sum + Math.max(0, k.limit - k.used), 0);
  }

  private getAvailableKey(): CricketKey | null {
    this.resetExpiredUsage();
    return this.keys.find((key) => key.used < key.limit) ?? null;
  }

  get available(): boolean {
    return this.getAvailableKey() !== null;
  }

  private reconcileUsage(key: CricketKey, info: any): void {
    const hitsToday = Number(info?.hitsToday);
    const hitsLimit = Number(info?.hitsLimit);
    if (Number.isFinite(hitsLimit) && hitsLimit > 0) key.limit = Math.floor(hitsLimit);
    // The synchronous reservation may be ahead of the provider's response.
    if (Number.isFinite(hitsToday) && hitsToday >= 0) {
      key.used = Math.max(key.used, Math.floor(hitsToday));
    }
  }

  private isKeyFailure(status: number | undefined, message: string): boolean {
    return status === 401 || status === 403 || status === 429
      || /quota|exceed|rate limit|invalid.*key|api.*key|unauthori[sz]ed|forbidden/i.test(message);
  }

  private async get(endpoint: string, params: Record<string, string> = {}): Promise<any> {
    this.resetExpiredUsage();
    if (this.keys.length === 0) {
      throw new ServiceUnavailableException('No CricketData API keys configured');
    }

    const attempted = new Set<string>();
    let lastError: Error | null = null;

    while (attempted.size < this.keys.length) {
      const key = this.keys.find((candidate) => !attempted.has(candidate.key) && candidate.used < candidate.limit);
      if (!key) break;
      attempted.add(key.key);

      // Reserve before the first await so concurrent requests cannot overspend a key.
      key.used += 1;
      const queryParams = new URLSearchParams({ apikey: key.key, ...params }).toString();
      try {
        const res = await axios.get(`${this.baseUrl}/${endpoint}?${queryParams}`, { timeout: 8000 });
        const data = res.data;
        this.reconcileUsage(key, data?.info);
        const message = String(data?.message ?? data?.reason ?? 'CricketData request failed');
        if (data?.status !== 'success') {
          key.lastError = message;
          if (this.isKeyFailure(res.status, message)) key.used = Math.max(key.used, key.limit);
          lastError = new BadGatewayException(message);
          if (!this.isKeyFailure(res.status, message)) throw lastError;
          continue;
        }
        key.lastError = null;
        return data;
      } catch (error: any) {
        // Response failures above use this path when rotation is not appropriate.
        if (error instanceof BadGatewayException && !this.isKeyFailure(undefined, error.message)) {
          throw error;
        }
        const upstreamStatus = error?.response?.status as number | undefined;
        const message = String(error?.response?.data?.message ?? error?.message ?? 'CricketData unavailable');
        key.lastError = message;
        if (this.isKeyFailure(upstreamStatus, message)) key.used = Math.max(key.used, key.limit);
        lastError = new BadGatewayException(`CricketData ${key.label} key failed: ${message}`);
        this.logger.warn(lastError.message);
      }
    }

    if (this.keys.every((key) => key.used >= key.limit)) {
      throw new ServiceUnavailableException('All CricketData API keys exhausted');
    }
    throw lastError ?? new ServiceUnavailableException('No CricketData API key available');
  }

  async getCurrentMatchesPage(offset = 0): Promise<{ matches: NormalizedCricketMatch[]; rawCount: number }> {
    const data = await this.get('currentMatches', { offset: String(offset) });
    if (!Array.isArray(data.data)) {
      throw new BadGatewayException('CricketData returned a malformed currentMatches response');
    }
    const rows = data.data;
    const matches = rows
      .map((match: any) => this.normalize(match))
      .filter((match: NormalizedCricketMatch | null): match is NormalizedCricketMatch => match !== null);
    return { matches, rawCount: rows.length };
  }

  async getCurrentMatches(offset = 0): Promise<NormalizedCricketMatch[]> {
    return (await this.getCurrentMatchesPage(offset)).matches;
  }

  async getScorecard(matchId: string): Promise<any> {
    return this.get('match_scorecard', { id: matchId });
  }

  private normalize(match: any): NormalizedCricketMatch | null {
    if (!match?.id || !match?.name) return null;
    const date = new Date(match.dateTimeGMT);
    if (isNaN(date.getTime())) return null;
    return {
      providerId: match.id,
      providerName: 'cricketdata',
      name: match.name,
      matchType: match.matchType ?? 'unknown',
      status: match.status ?? 'Status unavailable',
      venue: match.venue ?? null,
      date,
      teams: Array.isArray(match.teams) ? match.teams : [],
      teamInfo: Array.isArray(match.teamInfo) ? match.teamInfo : [],
      score: Array.isArray(match.score) ? match.score : null,
      seriesId: match.series_id ?? null,
      matchStarted: match.matchStarted === true,
      matchEnded: match.matchEnded === true,
    };
  }
}
