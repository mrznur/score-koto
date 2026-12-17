import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => {
  const url = process.env.EXPO_PUBLIC_API_URL ?? '';
  return {
    ...config,
    android: { ...config.android, usesCleartextTraffic: !url.startsWith('https://') },
  };
};
