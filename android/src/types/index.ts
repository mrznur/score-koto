export type RootStackParamList = {
  Tabs: undefined;
  MatchDetail: { matchId: string; sport: 'football' | 'cricket' };
  Fixtures: undefined;
  Standings: undefined;
  Team: { teamId: string; teamName?: string };
};
export type TabParamList = {
  Home: undefined;
  Live: undefined;
  Explore: undefined;
  Favorites: undefined;
  Profile: undefined;
};
export type IconName =
  | 'home' | 'live' | 'explore' | 'friends' | 'profile'
  | 'bell' | 'arrow' | 'star' | 'search' | 'calendar'
  | 'table' | 'spark' | 'send' | 'chevron' | 'sun' | 'settings';
