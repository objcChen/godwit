export interface ConnectionInfo {
  port: number;
  token: string;
  platform: 'ios' | 'android' | 'web';
  version: string;
}

export interface StartOAuthOptions {
  authUrl: string;
  callbackScheme?: string; // defaults to "godwit"
}

export interface StartOAuthResult {
  callbackUrl: string;
}

export interface NotificationPermissionResult {
  granted: boolean;
}

export interface BackgroundSyncOptions {
  enabled: boolean;
  intervalMinutes: number; // e.g. 15, 30, 60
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
  getConnectionInfo(): Promise<ConnectionInfo>;
  startOAuth(options: StartOAuthOptions): Promise<StartOAuthResult>;
  requestNotificationPermission(): Promise<NotificationPermissionResult>;
  configureBackgroundSync(options: BackgroundSyncOptions): Promise<BackgroundSyncResult>;
  syncNow(): Promise<SyncNowResult>;
  shareFile(options: ShareFileOptions): Promise<void>;
  getAppInfo(): Promise<AppInfo>;
}
