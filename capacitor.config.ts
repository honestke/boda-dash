import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.honestke.bodadash',
  appName: 'Boda Dash',
  webDir: 'dist',
  backgroundColor: '#0b1028',
  android: {
    // The game is drawn on a canvas; keep the WebView fast and quiet.
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    // Full screen, drawing right up to the edges.
    SystemBars: { hidden: true, style: 'DARK', initialViewportFitValueHint: 'cover' },
  },
};

export default config;
