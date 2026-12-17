import {
  createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState,
  type ReactNode,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type FollowType = 'team' | 'player' | 'competition';

export interface FollowedItem {
  id: string;
  type: FollowType;
  name: string;
  subtitle?: string;
  logoUrl?: string | null;
}

const KEY = 'following_v1';

type Value = {
  items: FollowedItem[];
  loaded: boolean;
  follow: (item: FollowedItem) => void;
  unfollow: (id: string, type: FollowType) => void;
  isFollowing: (id: string, type: FollowType) => boolean;
};

const Ctx = createContext<Value | null>(null);

export function FollowingProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<FollowedItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<FollowedItem[]>([]);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then(raw => {
        const parsed = raw ? JSON.parse(raw) : [];
        if (Array.isArray(parsed)) { ref.current = parsed; setItems(parsed); }
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const commit = useCallback((next: FollowedItem[]) => {
    ref.current = next;
    setItems(next);
    AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const follow = useCallback((item: FollowedItem) => {
    if (ref.current.some(i => i.id === item.id && i.type === item.type)) return;
    commit([...ref.current, item]);
  }, [commit]);

  const unfollow = useCallback((id: string, type: FollowType) => {
    commit(ref.current.filter(i => !(i.id === id && i.type === type)));
  }, [commit]);

  const isFollowing = useCallback(
    (id: string, type: FollowType) => items.some(i => i.id === id && i.type === type),
    [items],
  );

  const value = useMemo(
    () => ({ items, loaded, follow, unfollow, isFollowing }),
    [items, loaded, follow, unfollow, isFollowing],
  );
  return createElement(Ctx.Provider, { value }, children);
}

export function useFollowing(): Value {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useFollowing must be used inside <FollowingProvider>');
  return ctx;
}