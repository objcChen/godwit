import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'email.godwit.mobile',
  appName: 'Godwit',
  webDir: '../app/dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
    cleartext: true,
    allowNavigation: ['127.0.0.1', 'localhost'],
  },
  android: {
    path: '../android',
    allowMixedContent: true,
    captureInput: true,
    webContentsDebuggingEnabled: true,
  },
  ios: {
    path: '../ios',
    contentInset: 'never',
    allowsLinkPreview: true,
    scrollEnabled: true,
  },
};

export default config;
