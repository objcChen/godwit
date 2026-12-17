import { Capacitor, registerPlugin } from '@capacitor/core';

export interface ConnectionInfo {
  port: number;
  token: string;
  platform: 'ios' | 'android' | 'web';
  version: string;
  mode: 'native' | 'loopback' | 'mock';
}

export interface StartOAuthOptions {
  authUrl: string;
  callbackScheme?: string;
}

export interface StartOAuthResult {
  callbackUrl: string;
}

export interface NotificationPermissionResult {
  granted: boolean;
}

export interface BackgroundSyncOptions {
  enabled: boolean;
  intervalMinutes: number;
}

export interface BackgroundSyncResult {
  scheduled: boolean;
}

export interface SyncNowItem {
  accountId: number;
  messageId: number;
  sender: string;
  subject: string;
  snippet: string;
}

export interface SyncNowResult {
  syncedAccounts: number;
  newMessages: number;
  items: SyncNowItem[];
  errors: string[];
}

export interface ShareFileOptions {
  path: string;
  mimeType?: string;
  title?: string;
}

export interface AppInfo {
  version: string;
  build: string;
  dataDir: string;
  cacheDir: string;
}

export interface GodwitEnginePlugin {
  getConnectionInfo(): Promise<Omit<ConnectionInfo, 'mode'>>;
  startOAuth(options: StartOAuthOptions): Promise<StartOAuthResult>;
  requestNotificationPermission(): Promise<NotificationPermissionResult>;
  configureBackgroundSync(options: BackgroundSyncOptions): Promise<BackgroundSyncResult>;
  syncNow(): Promise<SyncNowResult>;
  shareFile(options: ShareFileOptions): Promise<void>;
  getAppInfo(): Promise<AppInfo>;
}

const NativeGodwitEngine = registerPlugin<GodwitEnginePlugin>('GodwitEngine');

export function isNativeCapacitor(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('GodwitEngine');
  } catch {
    return false;
  }
}

function readWebLoopbackParams(): { port: number; token: string } | null {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    const qPort = Number(params.get('port'));
    const qToken = params.get('token') ?? '';
    if (qPort > 0 && qToken) {
      return { port: qPort, token: qToken };
    }
  }
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const ePort = Number(env?.VITE_GODWIT_PORT);
  const eToken = env?.VITE_GODWIT_TOKEN ?? '';
  if (ePort > 0 && eToken) {
    return { port: ePort, token: eToken };
  }
  return null;
}

class MobileBridge {
  private cachedInfo: ConnectionInfo | null = null;
  private bgSyncConfig: BackgroundSyncOptions = { enabled: true, intervalMinutes: 15 };

  resetCache(): void {
    this.cachedInfo = null;
  }

  async getConnectionInfo(): Promise<ConnectionInfo> {
    if (this.cachedInfo) {
      return this.cachedInfo;
    }
    if (isNativeCapacitor()) {
      const info = await NativeGodwitEngine.getConnectionInfo();
      this.cachedInfo = { ...info, mode: 'native' };
      return this.cachedInfo;
    }
    const webLoopback = readWebLoopbackParams();
    if (webLoopback) {
      this.cachedInfo = {
        port: webLoopback.port,
        token: webLoopback.token,
        platform: 'web',
        version: '0.1.0-mobile',
        mode: 'loopback',
      };
      return this.cachedInfo;
    }
    this.cachedInfo = {
      port: 0,
      token: 'mock-token',
      platform: 'web',
      version: '0.1.0-mock',
      mode: 'mock',
    };
    return this.cachedInfo;
  }

  async startOAuth(options: StartOAuthOptions): Promise<StartOAuthResult> {
    if (isNativeCapacitor()) {
      return NativeGodwitEngine.startOAuth({
        authUrl: options.authUrl,
        callbackScheme: options.callbackScheme ?? 'godwit',
      });
    }
    if (typeof window !== 'undefined' && options.authUrl && !options.authUrl.startsWith('mock://')) {
      window.open(options.authUrl, '_blank', 'noopener,noreferrer');
    }
    return {
      callbackUrl: `${options.callbackScheme ?? 'godwit'}://oauth?code=mock_code&state=mock_state`,
    };
  }

  async requestNotificationPermission(): Promise<NotificationPermissionResult> {
    if (isNativeCapacitor()) {
      return NativeGodwitEngine.requestNotificationPermission();
    }
    if (typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
      const perm = await Notification.requestPermission();
      return { granted: perm === 'granted' };
    }
    return { granted: true };
  }

  async configureBackgroundSync(options: BackgroundSyncOptions): Promise<BackgroundSyncResult> {
    this.bgSyncConfig = options;
    if (isNativeCapacitor()) {
      return NativeGodwitEngine.configureBackgroundSync(options);
    }
    return { scheduled: options.enabled };
  }

  getBackgroundSyncConfig(): BackgroundSyncOptions {
    return this.bgSyncConfig;
  }

  async syncNow(): Promise<SyncNowResult> {
    if (isNativeCapacitor()) {
      return NativeGodwitEngine.syncNow();
    }
    return {
      syncedAccounts: 2,
      newMessages: 0,
      items: [],
      errors: [],
    };
  }

  async shareFile(options: ShareFileOptions): Promise<void> {
    if (isNativeCapacitor()) {
      return NativeGodwitEngine.shareFile(options);
    }
    if (typeof navigator !== 'undefined' && 'share' in navigator && typeof navigator.share === 'function') {
      try {
        await navigator.share({ title: options.title, url: options.path });
        return;
      } catch {
        // Fallback to download link below
      }
    }
    if (typeof window !== 'undefined' && options.path.startsWith('http')) {
      window.open(options.path, '_blank', 'noopener,noreferrer');
    }
  }

  async getAppInfo(): Promise<AppInfo> {
    if (isNativeCapacitor()) {
      return NativeGodwitEngine.getAppInfo();
    }
    return {
      version: '1.0.0',
      build: 'mobile-web',
      dataDir: '/mock/data',
      cacheDir: '/mock/cache',
    };
  }
}

export const mobileBridge = new MobileBridge();
