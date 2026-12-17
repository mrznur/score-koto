import { cricketApi, footballApi, type CricketMatch, type FootballMatch } from './api';
import { isOnLocalDate, utcDatesCovering } from '../utils/dates';

export async function fetchFootballForLocalDate(date: string): Promise<FootballMatch[]> {
  const lists = await Promise.all(utcDatesCovering(date).map(d => footballApi.getByDate(d)));
  const seen = new Set<string>();
  return lists.flat().filter(m => {
    if (seen.has(m.id) || !isOnLocalDate(m.kickoff, date)) return false;
    seen.add(m.id);
    return true;
  });
}

export async function fetchCricketForLocalDate(date: string): Promise<CricketMatch[]> {
  const lists = await Promise.all(utcDatesCovering(date).map(d => cricketApi.getByDate(d)));
  const seen = new Set<string>();
  return lists.flat().filter(m => {
    if (seen.has(m.id) || !isOnLocalDate(m.date, date)) return false;
    seen.add(m.id);
    return true;
  });
}