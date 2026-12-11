# API Providers

## Football

### Goal API (sole provider)
- **Base URL:** `https://api.goal-api.com/v1`
- **Auth header:** `Authorization: Bearer <GOAL_API_KEY>`
- **Quota:** 1,000 requests/day by default (`GOAL_API_DAILY_LIMIT`), tracked in `ApiUsage`; hard stop at 90% (900)
- **Cache:** bounded LRU, 100 endpoints by default (`GOAL_API_CACHE_MAX_ENTRIES`), with per-endpoint single-flight request coalescing
- **Used by:** `GoalApiProvider`

Football match data is not persisted in PostgreSQL. Cache hits do not count as upstream requests. `lastSyncedAt` is the actual provider fetch time, not the time a cached response was read. Upstream failures can use stale cache only within the limits below; after that they return an explicit error. Malformed list/detail payloads are never converted to successful empty responses.

| Data | Fresh TTL | Maximum stale fallback |
|------|-----------|------------------------|
| Live fixtures | 2 min | 10 min |
| Results / team fixtures / standings | 5 min | 30 min for results; 60 min for team fixtures/standings |
| Today's by-date fixtures | 5 min | 30 min |
| Other by-date fixtures | 60 min | 24 h |
| Match detail, events, statistics, commentary | 60 s | 10 min |
| Lineups | 10 min | 60 min |
| Team profile / squad | 60 min | 24 h |

Normalization uses the documented `matchStatus` and `matchPeriod` enums, not the legacy string `matchLive`. Team and league IDs remain raw provider IDs and may be null. `kickoffUtc` is preferred, with `matchDate` + `matchTime` as fallback; missing/invalid kickoffs remain null. Stoppage time is exposed as `elapsed` plus `elapsedExtra`.

#### Endpoints used
| Endpoint | Description |
|----------|-------------|
| `GET /fixtures/live` | Live matches |
| `GET /fixtures/date/:date` | Fixtures for a date |
| `GET /results/today` | Today's finished results |
| `GET /fixtures/:id` | Single fixture detail |
| `GET /fixtures/:id/events` | Match events (goals, cards) |
| `GET /fixtures/:id/lineups` | Team lineups |
| `GET /fixtures/:id/statistics` | Full-time statistics |
| `GET /fixtures/:id/commentary` | Running commentary |
| `GET /standings/:leagueId` | League table |
| `GET /teams/:teamId` | Team profile |
| `GET /teams/:teamId/players` | Team squad |
| `GET /teams/:teamId/results` | Team recent results |
| `GET /teams/:teamId/upcoming` | Team upcoming fixtures |

The Goal API fixture id (`goalApiId`) is exposed on every normalized match as `id`, and is what the client passes back to `/football/matches/:id` for detail, events, statistics, lineups, and commentary. Goal API is the only football provider, so there is no merge/dedup layer.

> The secondary football providers — API-Football, football-data.org, and TheSportsDB — have been removed. The `FootballProviderManager` merge/dedup layer is also gone.

---

## Cricket

### CricketData — cricapi.com (primary + optional secondary)
- **Base URL:** `https://api.cricapi.com/v1`
- **Auth param:** `?apikey=KEY` (appended to every request)
- **Quota:** 100 requests/day per key by default (`CRICKET_API_DAILY_LIMIT`)
- **Keys:** `CRICKET_API_KEY` (required), `CRICKET_API_KEY_2` (optional second key)
- **Used by:** `CricketProviderManager` — reserves attempts synchronously, reconciles `info.hitsToday`/`info.hitsLimit`, resets local usage on UTC day rollover, and rotates on quota/authentication/key failures

#### Endpoints used
| Endpoint | Description |
|----------|-------------|
| `GET /currentMatches?offset=N` | Current and recent matches (up to ~83, paginated 25/page) |
| `GET /match_scorecard?id=UUID` | Full batting + bowling scorecard per innings |

#### Scorecard fields
- `batting` — batsman, runs, balls, fours, sixes, strike rate, dismissal
- `bowling` — bowler, overs, maidens, runs, wickets, economy
- `extras`, `totals`

Ball-by-ball data is not available on the free plan (`bbbEnabled: false`).

`currentMatches` is fully paginated before any synchronization write. A 20-page safety limit fails the sync rather than accepting incomplete data. Only complete successful syncs mark disappeared active records stale. Scorecards are persisted transactionally and loaded on demand for match detail; a provider failure does not delete the last valid scorecard.

---

## Quota budget

| Provider | Daily limit | Jobs |
|----------|-------------|------|
| Goal API | 1,000/day (hard stop at 900) | Live-only push every 2 min from 06:00–23:59 UTC: at most 540 scheduled calls, leaving approximately 360 for on-demand traffic |
| CricketData | 100/day × keys | Fully paginated current-match sync every 5–30 min, plus on-demand scorecards |

Goal API usage is tracked in `ApiUsage`; fresh cache hits and coalesced duplicate callers do not add upstream usage. At the hard stop or during provider failures, only cache entries within their finite stale window can be served. CricketData counters are process-local, reset on restart and UTC day rollover, and are reconciled with provider-reported usage after responses. Separate backend processes do not share the in-memory cricket counters, so deployments must account for that when running multiple instances.
