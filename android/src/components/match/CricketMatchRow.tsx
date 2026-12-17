import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Fonts } from '../../constants/typography';
import { useAppColors } from '../../hooks/useAppColors';
import { CricketMatch } from '../../services/api';
import { cricketScore, isCricketLive, isCricketOutdated } from '../../utils/matchDisplay';
import { Colors } from '../../constants/colors';
import LiveDot from '../ui/LiveDot';
import TeamBadge from '../ui/TeamBadge';

interface CricketMatchRowProps {
  match: CricketMatch;
  onPress?: () => void;
  showDate?: boolean;
}

export default function CricketMatchRow({ match, onPress, showDate = false }: CricketMatchRowProps) {
  const { colors } = useAppColors();
  const live = isCricketLive(match);
  const outdated = !match.stale && match.matchStarted && !match.matchEnded && isCricketOutdated(match);
  const date = new Date(match.date);
  const dateLabel = Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString('en-US', { day: 'numeric', month: 'short' });

  return (
    <TouchableOpacity
      style={[styles.container, { backgroundColor: colors.surface, borderColor: colors.line }]}
      onPress={onPress}
      activeOpacity={onPress ? 0.8 : 1}
    >
      <View style={styles.metaRow}>
        {live
          ? <LiveDot label={match.matchType.toUpperCase()} />
          : <Text style={[styles.metaText, { color: colors.muted }]}>{match.matchType.toUpperCase()}</Text>}
        <Text style={[styles.matchName, { color: colors.muted }]} numberOfLines={1}>
          {match.name}
        </Text>
        {showDate && (
          <Text style={[styles.metaText, { color: colors.muted }]}>{dateLabel}</Text>
        )}
      </View>

      {match.teams.slice(0, 2).map((team, index) => {
        const info = match.teamInfo?.find(t => t.name === team);
        const score = cricketScore(match, team, index);
        return (
          <View key={`${team}-${index}`} style={[styles.teamRow, index > 0 && styles.secondTeam]}>
            <TeamBadge team={team} logoUrl={info?.img} small />
            <Text style={[styles.teamName, { color: colors.text }]} numberOfLines={1}>
              {info?.shortname ?? team.toUpperCase()}
            </Text>
            <Text style={[styles.score, { color: colors.text }]}>
              {score ? `${score.r}/${score.w}` : '-'}
            </Text>
          </View>
        );
      })}

      <Text style={[styles.status, { color: colors.muted }]} numberOfLines={2}>
        {match.status}
      </Text>
      {outdated && <Text style={[styles.metaText, { color: Colors.primary }]}>DATA OUTDATED</Text>}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: 1,
    borderTopWidth: 0,
    padding: 12,
    marginBottom: 2,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 10,
  },
  metaText: {
    fontFamily: Fonts.jetbrainsMono,
    fontSize: 9,
  },
  matchName: {
    fontFamily: Fonts.jetbrainsMono,
    fontSize: 8,
    flex: 1,
  },
  teamRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  secondTeam: {
    opacity: 0.55,
  },
  teamName: {
    fontFamily: Fonts.jetbrainsMonoMedium,
    fontSize: 12,
    flex: 1,
  },
  score: {
    fontFamily: Fonts.jetbrainsMonoMedium,
    fontSize: 14,
  },
  status: {
    fontFamily: Fonts.jetbrainsMono,
    fontSize: 10,
    marginTop: 4,
    lineHeight: 16,
  },
});
