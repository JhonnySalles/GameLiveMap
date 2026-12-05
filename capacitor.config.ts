import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.gamelivemap.app',
  appName: 'GameLiveMap',
  webDir: 'dist/gamelivemap/browser',
  server: {
    androidScheme: 'https'
  }
};

export default config;

