import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { FootballService } from '../football/football.service';
import { CricketService } from '../cricket/cricket.service';
import { LiveGateway } from '../live/live.gateway';

const CRICKET_PAGES = 4;
const CRICKET_SCORECARD_RESERVE = 20;

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  // Jobs currently running, and when each last ran (in memory, resets on restart)
  private running = new Set<string>();
  private lastRun = new Map<string, number>();

  constructor(
    private football: FootballService,
    private cricket: CricketService,
    private liveGateway: LiveGateway,
  ) {}

  /**
   * Runs a job only if the previous run has finished and at least
   * `minGapMs` has passed since the last run. This stops overlapping runs
   * and lets us run less often when nothing is happening.
   */
  private async runJob(key: string, minGapMs: number, job: () => Promise<void>) {
    if (this.running.has(key)) {
      this.logger.warn(`[CRON] ${key} skipped, previous run still going`);
      return;
    }
    // 5s tolerance so a cron tick slightly early does not skip a whole cycle
    if (Date.now() - (this.lastRun.get(key) ?? 0) < minGapMs - 5000) return;

    this.running.add(key);
    this.lastRun.set(key, Date.now());
    try {
      await job();
    } catch (e) {
      this.logger.error(`[CRON] ${key} failed: ${e.message}`);
    } finally {
      this.running.delete(key);
    }
  }

  @Cron('*/2 * * * *')
  async syncFootballLive() {
    const hour = new Date().getUTCHours();
    const start = Number(process.env.LIVE_PUSH_START_UTC ?? 6);
    const end = Number(process.env.LIVE_PUSH_END_UTC ?? 23);
    if (hour < start || hour > end) return;
    if (this.liveGateway.clientCount === 0) return;
    await this.runJob('football-live', 2 * 60_000, async () => {
      const matches = await this.football.getLiveOnly();
      this.liveGateway.pushFootballUpdate(matches);
      this.logger.log(`[CRON] Pushed ${matches.length} live football matches`);
    });
  }

  @Cron('*/5 * * * *')
  async syncCricket() {
    const active = await this.cricket.hasActivity();
    await this.runJob('cricket', active ? 10 * 60_000 : 60 * 60_000, async () => {
      if (this.cricket.remainingQuota() < CRICKET_PAGES + CRICKET_SCORECARD_RESERVE) {
        this.logger.warn('[CRON] Cricket sync skipped: quota reserved for scorecards');
        return;
      }
      this.logger.log(`[CRON] Syncing cricket (${active ? 'active' : 'idle'})...`);
      await this.cricket.syncCurrent();
      const matches = await this.cricket.getLive();
      this.liveGateway.pushCricketUpdate(matches);
      this.logger.log(`[CRON] Pushed ${matches.length} live cricket matches via WebSocket`);
    });
  }

  @Cron('0 3 * * *')
  async pruneLogs() {
    const removed = await this.cricket.pruneSyncLogs(14);
    this.logger.log(`[CRON] Pruned ${removed} old sync logs`);
  }
}
