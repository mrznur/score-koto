import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { Colors } from '../constants/colors';
import { Fonts } from '../constants/typography';
import { useAppColors } from '../hooks/useAppColors';
import TopBar from '../components/layout/TopBar';
import DateStrip from '../components/match/DateStrip';
import Icon from '../components/ui/Icon';
import CricketMatchRow from '../components/match/CricketMatchRow';
import type { FootballMatch, CricketMatch } from '../services/api';
import { fetchFootballForLocalDate, fetchCricketForLocalDate } from '../services/schedule';
import { dedupeMatches, fixEarlyLive, isLiveStatus, isFinishedStatus, isUpcomingStatus } from '../utils/featured';
import { settle } from '../utils/homeHelpers';
import { localDateStr } from '../utils/dates';
import {
  buildRegionGroups,
  LeagueRow,
  RegionHeader,
  SportFilterRow,
  StatusFilterRow,
  SportSectionLabel,
  SportFilter,
  StatusFilter,
} from '../utils/matchGrouping';

export default function FixturesScreen() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<any>();
  const { colors } = useAppColors();

  const today = localDateStr();
  const [selectedDate, setSelectedDate] = useState(today);
  const [sportFilter, setSportFilter] = useState<SportFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [footballMatches, setFootballMatches] = useState<FootballMatch[]>([]);
  const [cricketMatches, setCricketMatches] = useState<CricketMatch[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState({ football: false, cricket: false });
  const requestId = useRef(0);

  const loadDate = useCallback(async (date: string, isPull = false) => {
    const id = ++requestId.current;
    try {
      if (isPull) setRefreshing(true);
      else {
        setLoading(true);
        setFootballMatches([]);
        setCricketMatches([]);
      }
      const [fb, cr] = await Promise.all([
        settle(fetchFootballForLocalDate(date)),
        settle(fetchCricketForLocalDate(date)),
      ]);
      if (id !== requestId.current) return;
      if (fb.ok) setFootballMatches(dedupeMatches(fixEarlyLive(fb.v)));
      if (cr.ok) setCricketMatches(cr.v);
      setFailed({ football: !fb.ok, cricket: !cr.ok });
    } catch (e) {
      console.error('Fixtures load error:', e);
      if (id === requestId.current) setFailed({ football: true, cricket: true });
    } finally {
      if (id === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    loadDate(today);
    return () => { requestId.current++; };
  }, [loadDate]);

  const handleDateChange = (date: string) => {
    setSelectedDate(date);
    loadDate(date);
  };

  const filteredFootball = footballMatches.filter(m => {
    if (statusFilter === 'LIVE') return isLiveStatus(m.status);
    if (statusFilter === 'UPCOMING') return isUpcomingStatus(m.status);
    if (statusFilter === 'FINISHED') return isFinishedStatus(m.status);
    return true;
  });

  const filteredCricket = cricketMatches.filter(m => {
    if (m.stale) return false;
    if (statusFilter === 'LIVE') return m.matchStarted && !m.matchEnded;
    if (statusFilter === 'UPCOMING') return !m.matchStarted;
    if (statusFilter === 'FINISHED') return m.matchEnded;
    return true;
  });

  const regionGroups = buildRegionGroups(filteredFootball);
  const totalCount = filteredFootball.length + filteredCricket.length;
  const anyFailed = failed.football || failed.cricket;
  const failureLabel = [failed.football ? 'FOOTBALL' : '', failed.cricket ? 'CRICKET' : '']
    .filter(Boolean).join(' + ');

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={{ paddingBottom: 112 }}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => loadDate(selectedDate, true)}
          tintColor={Colors.primary}
          colors={[Colors.primary]}
        />
      }
    >
      <View style={{ paddingHorizontal: 16, paddingTop: insets.top }}>
        <TopBar
          eyebrow="SCHEDULE"
          title="Fixtures"
          onBack={() => navigation.goBack()}
          action={
            <TouchableOpacity onPress={() => loadDate(selectedDate, true)}>
              <Icon name="calendar" size={20} color={colors.text} />
            </TouchableOpacity>
          }
        />
      </View>

      <View style={{ paddingHorizontal: 16 }}>
        <DateStrip onDateChange={handleDateChange} />
      </View>

      <SportFilterRow value={sportFilter} onChange={setSportFilter} colors={colors} />

      <StatusFilterRow value={statusFilter} onChange={setStatusFilter} colors={colors} />

      <View style={[styles.summaryRow, { borderBottomColor: colors.line }]}>
        <Text style={[styles.summaryDate, { color: colors.muted }]}>
          {new Date(selectedDate + 'T12:00:00').toLocaleDateString('en-US', {
            weekday: 'long', day: 'numeric', month: 'long',
          }).toUpperCase()}
        </Text>
        <Text style={[styles.summaryCount, { color: Colors.primary }]}>{totalCount} MATCHES</Text>
      </View>

      {!loading && anyFailed && (
        <TouchableOpacity
          style={[styles.errorBanner, { borderColor: Colors.primary }]}
          onPress={() => loadDate(selectedDate, true)}
        >
          <Text style={styles.errorText}>{failureLabel} DATA UNAVAILABLE · TAP TO RETRY</Text>
        </TouchableOpacity>
      )}

      {loading ? (
        <ActivityIndicator size="large" color={Colors.primary} style={{ marginTop: 40 }} />
      ) : totalCount === 0 ? (
        <View style={styles.empty}>
          <Text style={[styles.emptyText, { color: colors.muted }]}>
            {anyFailed ? 'Match data is unavailable for this day' : 'No matches for this day'}
          </Text>
          {!anyFailed && (
            <Text style={[styles.emptyNote, { color: colors.muted }]}>
              No current provider data is available for this date.
            </Text>
          )}
        </View>
      ) : (
        <>
          {(sportFilter === 'ALL' || sportFilter === 'FOOTBALL') && regionGroups.length > 0 && (
            <>
              {sportFilter === 'ALL' && (
                <SportSectionLabel title="FOOTBALL" count={filteredFootball.length} colors={colors} />
              )}
              {regionGroups.map((group, gi) => (
                <View key={`${group.region}-${gi}`}>
                  <RegionHeader group={group} colors={colors} />
                  {group.leagues.map(league => (
                    <LeagueRow
                      key={`${league.competition}__${league.country}`}
                      league={league}
                      colors={colors}
                      onMatchPress={id => navigation.navigate('MatchDetail', { matchId: id, sport: 'football' })}
                    />
                  ))}
                </View>
              ))}
            </>
          )}

          {(sportFilter === 'ALL' || sportFilter === 'CRICKET') && filteredCricket.length > 0 && (
            <>
              <SportSectionLabel title="CRICKET" count={filteredCricket.length} colors={colors} marginTop={8} />
              <View style={{ paddingHorizontal: 16 }}>
                {filteredCricket.map(m => (
                  <CricketMatchRow
                    key={m.id}
                    match={m}
                    showDate
                    onPress={() => navigation.navigate('MatchDetail', { matchId: m.id, sport: 'cricket' })}
                  />
                ))}
              </View>
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  summaryRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1 },
  summaryDate: { fontFamily: Fonts.jetbrainsMono, fontSize: 9 },
  summaryCount: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 9 },
  empty: { paddingVertical: 60, alignItems: 'center', paddingHorizontal: 32, gap: 12 },
  emptyText: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 11 },
  emptyNote: { fontFamily: Fonts.jetbrainsMono, fontSize: 9, textAlign: 'center', lineHeight: 16 },
  errorBanner: { marginHorizontal: 16, marginVertical: 12, padding: 12, borderWidth: 1 },
  errorText: { fontFamily: Fonts.jetbrainsMonoMedium, fontSize: 9, color: Colors.primary, textAlign: 'center' },
});