import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Colors } from '../constants/colors';
import { Fonts } from '../constants/typography';
import { useAppColors } from '../hooks/useAppColors';
import TopBar from '../components/layout/TopBar';
import SectionHeader from '../components/layout/SectionHeader';
import LiveDot from '../components/ui/LiveDot';
import TeamBadge from '../components/ui/TeamBadge';
import {
  cricketApi,
  CricketBattingEntry,
  CricketBowlingEntry,
  CricketMatchDetail,
  CricketPlayerReference,
  CricketScorecardInning,
} from '../services/api';
import { cricketScore, isCricketLive, isCricketOutdated } from '../utils/matchDisplay';

function errorMessage(error: any): string {
  if (error?.response?.status === 404) return 'Match not found';
  if (error?.code === 'ECONNABORTED') return 'The server took too long to respond';
  if (!error?.response) return 'Cannot reach the server. Check your connection.';
  return `Server error (${error.response.status})`;
}

function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

function displayValue(...values: Array<number | string | null | undefined>): string {
  const value = values.find(v => v !== null && v !== undefined && v !== '');
  return value === undefined ? '-' : String(value);
}

function playerName(...references: Array<CricketPlayerReference | undefined>): string {
  for (const reference of references) {
    if (typeof reference === 'string' && reference.trim()) return reference;
    if (reference && typeof reference === 'object') {
      if (reference.name) return reference.name;
      if (reference.shortname) return reference.shortname;
    }
  }
  return '-';
}

function scorecardInnings(match: CricketMatchDetail): CricketScorecardInning[] {
  const scorecard = match.scorecard;
  if (!scorecard) return [];
  if (Array.isArray(scorecard)) return scorecard;
  const innings = scorecard.innings ?? scorecard.scorecard;
  return Array.isArray(innings) ? innings : [];
}

function BattingTable({ entries }: { entries: CricketBattingEntry[] }) {
  const { colors } = useAppColors();
  if (entries.length === 0) return null;

  return (
    <View style={[styles.table, { borderColor: colors.line, backgroundColor: colors.surface }]}>
      <Text style={[styles.tableTitle, { color: colors.muted }]}>BATTING</Text>
      <View style={[styles.tableRow, styles.headerRow, { borderBottomColor: colors.line }]}>
        <Text style={[styles.playerCell, styles.headerText, { color: colors.muted }]}>BATTER</Text>
        {['R', 'B', '4S', '6S', 'SR'].map(label => (
          <Text key={label} style={[styles.numberCell, styles.headerText, { color: colors.muted }]}>{label}</Text>
        ))}
      </View>
      {entries.map((entry, index) => {
        const name = playerName(entry.batsman, entry.player, entry.name);
        return (
          <View key={`${name}-${index}`} style={[styles.tableRow, { borderBottomColor: colors.line }]}>
            <View style={styles.playerCell}>
              <Text style={[styles.playerName, { color: colors.text }]} numberOfLines={1}>{name}</Text>
              {!!entry.dismissal && (
                <Text style={[styles.dismissal, { color: colors.muted }]} numberOfLines={2}>{entry.dismissal}</Text>
              )}
            </View>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.runs, entry.r)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.balls, entry.b)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.fours)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.sixes)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.strikeRate, entry.sr)}</Text>
          </View>
        );
      })}
    </View>
  );
}

function BowlingTable({ entries }: { entries: CricketBowlingEntry[] }) {
  const { colors } = useAppColors();
  if (entries.length === 0) return null;

  return (
    <View style={[styles.table, { borderColor: colors.line, backgroundColor: colors.surface }]}>
      <Text style={[styles.tableTitle, { color: colors.muted }]}>BOWLING</Text>
      <View style={[styles.tableRow, styles.headerRow, { borderBottomColor: colors.line }]}>
        <Text style={[styles.playerCell, styles.headerText, { color: colors.muted }]}>BOWLER</Text>
        {['O', 'M', 'R', 'W', 'ECON'].map(label => (
          <Text key={label} style={[styles.numberCell, styles.headerText, { color: colors.muted }]}>{label}</Text>
        ))}
      </View>
      {entries.map((entry, index) => {
        const name = playerName(entry.bowler, entry.player, entry.name);
        return (
          <View key={`${name}-${index}`} style={[styles.tableRow, { borderBottomColor: colors.line }]}>
            <Text style={[styles.playerCell, styles.playerName, { color: colors.text }]} numberOfLines={2}>{name}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.overs, entry.o)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.maidens, entry.m)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.runs, entry.r)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.wickets, entry.w)}</Text>
            <Text style={[styles.numberCell, { color: colors.text }]}>{displayValue(entry.economy, entry.econ)}</Text>
          </View>
        );
      })}
    </View>
  );
}

export default function CricketMatchDetailScreen({ matchId }: { matchId: string }) {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { colors } = useAppColors();
  const [data, setData] = useState<CricketMatchDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    if (!matchId) {
      setLoading(false);
      setError('Match data is not available');
      return;
    }

    try {
      const result = await cricketApi.getMatch(matchId);
      if (id !== requestId.current) return;
      if (!result) {
        setData(null);
        setError('Match not found');
      } else {
        setData(result);
      }
    } catch (e: any) {
      if (id !== requestId.current) return;
      setData(null);
      setError(errorMessage(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [matchId]);

  useEffect(() => {
    load();
    return () => {
      requestId.current++;
    };
  }, [load]);

  if (loading) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.bg }]}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  if (error || !data) {
    return (
      <View style={[styles.centered, { backgroundColor: colors.bg, padding: 24 }]}>
        <Text style={styles.errorTitle}>ERROR</Text>
        <Text style={[styles.errorMessage, { color: colors.muted }]}>
          {error ?? 'Match data is not available'}
        </Text>
        <View style={styles.errorActions}>
          <TouchableOpacity onPress={load}>
            <Text style={styles.retryText}>RETRY</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => navigation.goBack()}>
            <Text style={[styles.backText, { color: colors.text }]}>BACK</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const live = isCricketLive(data);
  const outdated = !data.stale && data.matchStarted && !data.matchEnded && isCricketOutdated(data);
  const innings = scorecardInnings(data);

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 48 }}
      showsVerticalScrollIndicator={false}
    >
      <View style={{ paddingHorizontal: 16, paddingTop: insets.top }}>
        <TopBar
          eyebrow={data.matchType.toUpperCase()}
          title="Match centre"
          onBack={() => navigation.goBack()}
          action={live ? <LiveDot /> : undefined}
        />
      </View>

      <View style={[styles.scoreboard, { backgroundColor: colors.surface, borderBottomColor: colors.line }]}>
        <Text style={[styles.matchName, { color: colors.muted }]}>{data.name}</Text>
        {data.teams.slice(0, 2).map((team, index) => {
          const info = data.teamInfo?.find(t => t.name === team);
          const score = cricketScore(data, team, index);
          return (
            <View key={`${team}-${index}`} style={styles.teamRow}>
              <TeamBadge team={team} logoUrl={info?.img} />
              <View style={styles.teamInfo}>
                <Text style={[styles.teamName, { color: colors.text }]} numberOfLines={1}>
                  {info?.name ?? team}
                </Text>
                {!!info?.shortname && (
                  <Text style={[styles.teamShortName, { color: colors.muted }]}>{info.shortname}</Text>
                )}
              </View>
              <View style={styles.scoreContainer}>
                <Text style={[styles.score, { color: colors.text }]}>
                  {score ? `${score.r}/${score.w}` : '-'}
                </Text>
                {score && <Text style={[styles.overs, { color: colors.muted }]}>{score.o} OV</Text>}
              </View>
            </View>
          );
        })}
        {data.stale && <Text style={styles.staleWarning}>STALE — NO LONGER IN THE LATEST PROVIDER SYNC</Text>}
        {outdated && <Text style={styles.staleWarning}>DATA OUTDATED, WAITING FOR NEXT SYNC</Text>}
        <Text style={[styles.status, { color: live ? Colors.primary : colors.text }]}>{data.status}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{formatDate(data.date).toUpperCase()}</Text>
        {!!data.venue && <Text style={[styles.meta, { color: colors.muted }]}>{data.venue.toUpperCase()}</Text>}
      </View>

      <View style={{ paddingHorizontal: 16 }}>
        <SectionHeader number="01" title="Scorecard" />
        {data.scorecardUnavailable && innings.length > 0 && (
          <TouchableOpacity onPress={load} style={styles.savedScorecardNotice}>
            <Text style={[styles.unavailableText, { color: colors.muted }]}>SAVED SCORECARD — REFRESH UNAVAILABLE. TAP TO RETRY.</Text>
          </TouchableOpacity>
        )}
        {innings.length === 0 ? (
          <View style={[styles.unavailable, { borderColor: colors.line }]}>
            <Text style={[styles.unavailableText, { color: colors.muted }]}>
              {data.scorecardUnavailable ? 'Scorecard temporarily unavailable' : 'No scorecard available'}
            </Text>
            {data.scorecardUnavailable && (
              <TouchableOpacity onPress={load} style={styles.scorecardRetry}>
                <Text style={styles.retryText}>RETRY SCORECARD</Text>
              </TouchableOpacity>
            )}
          </View>
        ) : innings.map((inning, index) => (
          <View key={inning.inning ?? inning.name ?? index} style={styles.inning}>
            <Text style={[styles.inningTitle, { color: colors.text }]}>
              {(inning.inning ?? inning.name ?? `Inning ${index + 1}`).toUpperCase()}
            </Text>
            <BattingTable entries={inning.batting ?? []} />
            <BowlingTable entries={inning.bowling ?? []} />
            {!inning.batting?.length && !inning.bowling?.length && (
              <View style={[styles.unavailable, { borderColor: colors.line }]}>
                <Text style={[styles.unavailableText, { color: colors.muted }]}>No inning details available</Text>
              </View>
            )}
          </View>
        ))}
        <Text style={[styles.updated, { color: colors.muted }]}>
          SYNCED {formatDate(data.lastSyncedAt).toUpperCase()}
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  errorTitle: { fontFamily: Fonts.jetbrainsMono, fontSize: 11, color: Colors.primary, marginBottom: 8 },
  errorMessage: { fontFamily: Fonts.jetbrainsMono, fontSize: 10, textAlign: 'center', marginBottom: 16 },
  errorActions: { flexDirection: 'row', gap: 24 },
  retryText: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 10, color: Colors.primary },
  backText: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 10 },
  scoreboard: { paddingHorizontal: 16, paddingVertical: 18, borderBottomWidth: 1 },
  matchName: { fontFamily: Fonts.jetbrainsMono, fontSize: 9, marginBottom: 18, textAlign: 'center' },
  teamRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  teamInfo: { flex: 1 },
  teamName: { fontFamily: Fonts.interTightMedium, fontSize: 16 },
  teamShortName: { fontFamily: Fonts.jetbrainsMono, fontSize: 8, marginTop: 3 },
  scoreContainer: { alignItems: 'flex-end' },
  score: { fontFamily: Fonts.interTightMedium, fontSize: 28 },
  overs: { fontFamily: Fonts.jetbrainsMono, fontSize: 8, marginTop: 2 },
  status: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 11, marginTop: 4, textAlign: 'center' },
  staleWarning: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 9, color: Colors.primary, marginVertical: 8, textAlign: 'center' },
  meta: { fontFamily: Fonts.jetbrainsMono, fontSize: 8, marginTop: 7, textAlign: 'center' },
  unavailable: { borderWidth: 1, padding: 24, alignItems: 'center', marginBottom: 4 },
  scorecardRetry: { marginTop: 16 },
  savedScorecardNotice: { paddingVertical: 8, paddingHorizontal: 12 },
  unavailableText: { fontFamily: Fonts.jetbrainsMono, fontSize: 10, textAlign: 'center' },
  inning: { marginBottom: 16 },
  inningTitle: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 11, marginBottom: 8 },
  table: { borderWidth: 1, marginBottom: 8 },
  tableTitle: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 8, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 6 },
  tableRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderBottomWidth: 1 },
  headerRow: { paddingVertical: 6 },
  headerText: { fontFamily: Fonts.jetbrainsMono, fontSize: 7 },
  playerCell: { flex: 1, paddingRight: 8 },
  playerName: { fontFamily: Fonts.interTightMedium, fontSize: 11 },
  dismissal: { fontFamily: Fonts.jetbrainsMono, fontSize: 8, marginTop: 3, lineHeight: 11 },
  numberCell: { width: 34, textAlign: 'right', fontFamily: Fonts.jetbrainsMono, fontSize: 9 },
  updated: { fontFamily: Fonts.jetbrainsMono, fontSize: 9, textAlign: 'right', paddingVertical: 12 },
});
