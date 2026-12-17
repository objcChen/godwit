# Godwit Mobile Engine & Shell Contract

This document defines the exact interface between:

1. **Go Mobile Engine** (`mobile/engine`, gomobile package `godwitmobile`)
2. **Native Shells** (iOS Swift / Android Kotlin Capacitor plugin `GodwitEngine`)
3. **Mobile Web App** (`mobile/app`, React + TypeScript SPA inside Capacitor WebView)

All three layers build strictly against this contract.

---

## 1. Gomobile Exported API (`package godwitmobile`)

Compiled into:
- **iOS**: `mobile/artifacts/GodwitCore.xcframework` (ObjC/Swift module `Godwitmobile`, prefix `Godwitmobile`)
- **Android**: `mobile/artifacts/godwitcore.aar` (Java/Kotlin package `godwitmobile`)

### 1.1 Constants & Error Sentinel

Gomobile bridges errors across Swift/Kotlin as plain error strings. To distinguish a missing credential from a broken/locked keychain, native `KeyringBridge` implementations MUST use the sentinel string below:

```go
const (
    // ErrSecretNotFoundCode must be returned (or included in the error message)
    // by KeyringBridge.Get / Delete when an entry does not exist.
    ErrSecretNotFoundCode = "GODWIT_SECRET_NOT_FOUND"

    // DefaultOAuthScheme is the custom URL scheme registered by the mobile apps.
    DefaultOAuthScheme = "godwit"
)
```

- **Swift (`KeyringBridge`)**: When `SecItemCopyMatching` returns `errSecItemNotFound`, throw an `NSError` whose localized description is `"GODWIT_SECRET_NOT_FOUND"`.
- **Kotlin (`KeyringBridge`)**: When the key is absent from EncryptedSharedPreferences / Keystore storage, throw `Exception("GODWIT_SECRET_NOT_FOUND")`.
- Any other non-nil error returned by `KeyringBridge` is mapped to `core.ErrKeychainUnavailable`.

### 1.2 Native Callback Interfaces

```go
// KeyringBridge provides OS-backed secure credential storage.
// Implemented by iOS Keychain (Swift) and Android Keystore (Kotlin).
type KeyringBridge interface {
    Get(service string, user string) (string, error)
    Set(service string, user string, secret string) error
    Delete(service string, user string) error
}

// NotifierBridge delivers new-mail notifications to the native OS.
// Implemented by UNUserNotificationCenter (iOS) and NotificationManager (Android).
type NotifierBridge interface {
    NotifyNewMail(accountID int64, messageID int64, sender string, subject string, snippet string)
}
```

### 1.3 Engine Lifecycle & Methods

```go
type Engine struct { /* unexported */ }

// NewEngine creates an idle Engine instance.
func NewEngine() *Engine

// Start initializes the embedded Godwit core.Service (SQLite DB, sync workers,
// image cache, event bus) and starts the loopback HTTP/SSE JSON-RPC server on
// 127.0.0.1:0 (OS-assigned ephemeral port).
//
// Parameters:
//   - dataDir: persistent app data directory (DB, attachments, caches)
//   - cacheDir: app cache directory for upload staging / temp files (may be "" to use <dataDir>/cache)
//   - token: cryptographically random bearer secret (e.g. 64 hex chars / 32 bytes);
//            MUST be non-empty.
//   - keyring: native KeyringBridge (if nil, falls back to in-memory keyring for tests only)
//   - notifier: native NotifierBridge (may be nil)
//
// Returns the bound TCP port (> 0) or an error. Calling Start on an already
// running Engine returns its existing port.
func (e *Engine) Start(dataDir string, cacheDir string, token string, keyring KeyringBridge, notifier NotifierBridge) (int, error)

// Stop gracefully shuts down the loopback HTTP server, cancels streams,
// stops sync workers, and closes the SQLite database. Idempotent.
func (e *Engine) Stop() error

// Port returns the currently bound loopback TCP port, or 0 if stopped.
func (e *Engine) Port() int

// SyncNow triggers a foreground/background sync across all non-local accounts,
// collects newly arrived unread messages, invokes NotifierBridge.NotifyNewMail
// for each new message (if notifier != nil), and returns a JSON summary string.
//
// Returned JSON schema:
//   {
//     "syncedAccounts": 2,
//     "newMessages": 1,
//     "items": [
//       {
//         "accountId": 1,
//         "messageId": 42,
//         "sender": "Alice <alice@example.com>",
//         "subject": "Hello",
//         "snippet": "Preview text..."
//       }
//     ],
//     "errors": []
//   }
func (e *Engine) SyncNow() (string, error)

// SyncNowBounded triggers a concurrency-capped (max 3), timeout-bounded sync
// pass (clamped to 5..180s). Preferred by iOS BGAppRefreshTask (22s) and
// Android WorkManager (45s) background tasks.
func (e *Engine) SyncNowBounded(timeoutSeconds int) (string, error)

// CancelSync immediately aborts any in-flight SyncNow or SyncNowBounded pass.
func (e *Engine) CancelSync()

// SetForeground notifies the embedded engine of app foreground/background state.
// Backgrounding narrows sync workers to inbox-only, runs non-blocking passive
// WAL checkpoints on idle connections, and trims SQLite/Go heap memory.
func (e *Engine) SetForeground(on bool)

// TrimMemory flushes idle SQLite page caches and returns free Go heap pages to
// the OS (rate-limited to avoid GC thrashing).
func (e *Engine) TrimMemory()

// HandleOAuthCallback relays an OAuth redirect URL captured by the native shell
// (ASWebAuthenticationSession / Chrome Custom Tabs / deep link) into the active
// OAuth flow. Supports both loopback callback URLs (http://localhost:<port>/callback?...)
// and custom scheme URLs (godwit://oauth?code=...&state=...).
func (e *Engine) HandleOAuthCallback(rawURL string) error

// Version returns the embedded Godwit engine version string (e.g. "0.1.0-mobile").
func (e *Engine) Version() string
```

---

## 2. Loopback HTTP & SSE API (`http://127.0.0.1:<port>`)

All traffic stays strictly on loopback (`127.0.0.1`).

### 2.1 Authentication & CORS

- **Bearer Auth (required on all endpoints EXCEPT `GET /health`, `GET /oauth/callback`, and `OPTIONS`)**:
  - Primary header: `Authorization: Bearer <token>`
  - Query fallback (`?token=<token>`) is accepted **ONLY** on `GET /rpc/stream`, `GET /media/image`, and `GET /media/attachment` (because browser `EventSource`, `<img>`, and `<a download>` cannot set custom headers).
  - `POST /rpc`, `POST /rpc/stream`, and `POST /media/upload` MUST send `Authorization: Bearer <token>`.
  - Missing or mismatched token returns `401 Unauthorized` with JSON `{"error":"unauthorized"}`.
- **CORS**:
  - Allowed origins: `capacitor://localhost`, `ionic://localhost`, `http://localhost`, `https://localhost`, `http://localhost:*`, `https://localhost:*`, `http://127.0.0.1:*`.
  - Allowed methods: `GET, POST, OPTIONS`.
  - Allowed headers: `Authorization, Content-Type, X-Filename, Cache-Control, Last-Event-ID`.
  - `OPTIONS` preflight returns `204 No Content`.

### 2.2 `GET /health`

Readiness probe (no auth required; exposes no user data).

Response `200 OK`:
```json
{
  "ok": true,
  "version": "0.1.0-mobile"
}
```

### 2.3 `POST /rpc` (JSON-RPC 2.0)

Exposes **100% of `core.Service` UI-role methods** (`rpcbind.ExposeUI`) via `rpc.NewDispatcher(svc, rpcbind.ExposeUI)` with `rpcbind.NewCodec()` error encoding and secret redaction.

- **Headers**: `Authorization: Bearer <token>`, `Content-Type: application/json`
- **Request**:
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "method": "ListAccounts",
  "params": []
}
```
  - `id`: positive integer (recommended) or non-empty string; echoed back in the response.
  - `params`: positional JSON array matching the Go method parameters (excluding leading `context.Context`). Omitted or `null` is treated as `[]`.
- **Response (`200 OK`)**:
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "result": [ ... ]
}
```
  - **Single return value `(T, error)` or `(T)`**: `result` is JSON-encoded `T`.
  - **Void return `(error)` or `()`**: `result` is `null`.
  - **Multi-value return `(T1, T2, error)`**: `result` is a JSON tuple `[T1, T2]` (e.g., `BeginOAuth` returns `[flowID, authURL]`, `GetAttachment` returns `[localPath, attachmentInfo]`, `DetectProvider` returns `[provider, source]`, `StarredCounts` returns `[perAccountMap, totalCount]`, `AddAttachmentAt` returns `[draftAttachment, newRevision]`).
- **Error Response (`200 OK` JSON-RPC error object)**:
```json
{
  "jsonrpc": "2.0",
  "id": 1,
  "error": {
    "code": -32603,
    "message": "human-readable redacted message",
    "data": {
      "code": "account_not_found",
      "detail": null,
      "cause": ""
    }
  }
}
```
  - Standard JSON-RPC error codes: `-32700` parse error, `-32600` invalid request, `-32601` method not found, `-32602` invalid params, `-32603` internal/application error.

#### Key RPC Method Groups (same names & JSON structs as desktop Godwit `core.Service`)
- **Accounts & Providers**: `ListProviders`, `DetectProvider`, `ListAccounts`, `AddAccount`, `CheckAccount`, `TestAccount`, `UpdateAccount`, `UpdatePassword`, `UpdateSendPassword`, `RemoveAccount`, `ReorderAccounts`, `ExportAccounts`, `ImportAccounts`, `PreviewAccountImport`, `KeychainStatus`, `ListIdentities`, `AddIdentity`, `UpdateIdentity`, `RemoveIdentity`
- **OAuth**: `BeginOAuth` (`[providerID, loginHint, client]` -> `[flowID, authURL]`), `AwaitOAuth` (`[flowID]` -> `email`), `CancelOAuth` (`[flowID]`), `Reauthorize` (`[accountID, flowID]`)
- **Folders, Threads, Messages & Search**: `ListFolders`, `CreateLocalFolder`, `RenameLocalFolder`, `DeleteLocalFolder`, `ListThreads`, `ListMessages`, `GetThread`, `OpenThread`, `GetMessage`, `GetMessageLazyImages`, `GetMessageText`, `Find`, `SyncNow`, `LoadOlder`, `MailboxUnread`, `StarredCounts`, `Changes`
- **Mail Actions**: `SetFlags`, `ArchiveMessages`, `ArchiveThreads`, `UndoArchiveThreads`, `Move`, `MoveFrom`, `MoveToRole`, `Delete`, `DeleteForever`, `EmptyFolder`, `MarkAllAsRead`, `MarkViewRead`, `TrustImageSender`, `UntrustImageSender`, `TrustedImageSenders`, `BlockSender`, `UnblockSender`, `BlockedSenders`, `Unsubscribe`, `UnsubscribeMethod`
- **Compose, Drafts & Outbox**: `ListDrafts`, `ListDraftsPage`, `GetDraft`, `NewDraft`, `NewMailtoDraft`, `SaveDraft`, `SaveDraftAt`, `DeleteDraft`, `DeleteDraftIfEmpty`, `AddAttachment`, `AddAttachmentAt`, `RemoveAttachment`, `Send`, `SendRevision`, `SendLater`, `ListOutbox`, `CancelOutbox`, `DraftCounts`, `CompleteContacts`, `Contacts`, `FirstTimeRecipients`
- **Attachments & Images**: `GetAttachment` (`[attachmentID]` -> `[localPath, AttachmentInfo]`), `CachedAttachments`, `CachedImage`, `ImageCacheSize`, `ClearImageCache`, `AttachmentCacheUsage`, `ClearAttachmentCache`
- **Labels, Views, Rules & Signatures**: `ListLabels`, `CreateLabel`, `UpdateLabel`, `DeleteLabel`, `SetMessageLabels`, `SetThreadLabels`, `MessageLabels`, `ThreadLabels`, `ListViews`, `SaveView`, `DeleteView`, `ViewContents`, `ViewTemplates`, `ListRules`, `SaveRule`, `DeleteRule`, `RunRule`, `ListSignatures`, `CreateSignature`, `UpdateSignature`, `DeleteSignature`
- **AI, Models, Wit, Summarize & Translate**: `ListModelServices`, `AddModelService`, `UpdateModelService`, `RemoveModelService`, `CheckModelService`, `FetchModels`, `TestCapability`, `ListConversations`, `NewConversation`, `GetConversation`, `DeleteConversation`, `CompactConversation`, `CancelRun`, `ListApprovals`, `ResolveApproval`, `ApplyEditedProposal`, `ApproveDraft`, `AnswerQuestion`, `ListSkills`, `ListTranslators`, `SummarizeMessage`, `TranslateMessage`, `MessageGist`, `SummaryArrivalState`
- **Settings**: `GetSettings`, `SetSettings`, `SetUIForeground`, `SetUIReady`, `SetTimeZone`

### 2.4 `GET /rpc/stream` & `POST /rpc/stream` (Server-Sent Events)

Streams any `*core.Service` method returning `(<-chan T, error)` or `(<-chan T, func())`:
- `Subscribe` (`params: []`) — live event bus (`events.Event`)
- `Ask`, `AskWith`, `AskAgain` — Wit chat streaming (`core.WitEvent`)
- `Assist`, `AssistWith`, `AssistSkill` — Compose AI assist streaming (`core.WitEvent`)
- `SubscribeConversation` (`params: [conversationID]`) — follow Wit conversation (`core.WitEvent`)
- `InlineImagesStream` (`params: [messageID]`)
- `FetchAttachmentsStream` (`params: [attachmentIDs]`)

**Invocation**:
- **GET** (for browser `EventSource`):
  `GET /rpc/stream?method=Subscribe&params=%5B%5D&token=<token>`
  (`params` is optional and defaults to `[]`.)
- **POST** (for `fetch` streaming with arbitrary payload size):
  `POST /rpc/stream` with `Authorization: Bearer <token>` and JSON body:
  ```json
  { "method": "Ask", "params": [1, "Summarize my unread emails"] }
  ```

**Response (`200 OK`, `Content-Type: text/event-stream`)**:
```
event: open
data: {"method":"Subscribe"}

event: message
data: {"Type":"message.received","AccountID":1,"FolderID":2,"ThreadIDs":[10],"MessageIDs":[42]}

: ping

event: end
data: {}
```
On initial failure or mid-stream `StreamError()`:
```
event: error
data: {"code":-32603,"message":"...","data":{"code":"..."}}
```
Closing the HTTP connection immediately cancels the underlying Go context and unsubscribes/stops the stream.

### 2.5 `GET /media/image`

Serves a cached/fetched remote email image via `svc.CachedImage(ctx, url)`.

- **URL**: `GET /media/image?url=<url-encoded-src>&token=<token>` (or `Authorization: Bearer <token>`)
- **Response (`200 OK`)**: raw image bytes with `Content-Type` (`image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/svg+xml`, `image/avif`, etc.) and `Cache-Control: private, max-age=86400`.
- Returns `400` if `url` is missing/invalid, `401` if unauthorized, `502` if image fetch fails.

### 2.6 `GET /media/attachment`

Downloads (if not yet cached) and serves an email attachment via `svc.GetAttachment(ctx, id)`.

- **URL**: `GET /media/attachment?id=<attachmentID>&token=<token>&download=<0|1>` (or `Authorization: Bearer <token>`)
- **Response (`200 OK`)**: raw attachment bytes with `Content-Type` from `AttachmentInfo.ContentType`, `Content-Length`, and `Content-Disposition` (`attachment; filename="..."` when `download=1`, otherwise `inline; filename="..."`).

### 2.7 `POST /media/upload`

Stages a local file from the WebView (e.g. `<input type="file">`) into `<cacheDir>/uploads/<random-id>/<filename>` so it can be attached to a draft via `AddAttachment(draftID, path, inline)`.

- **Headers**: `Authorization: Bearer <token>`
- **Body**:
  - `multipart/form-data` with file field `file`, **OR**
  - raw binary body with header `X-Filename: <name>` and `Content-Type: <mime>`.
- **Size limit**: 25 MB (`core.MaxMessageBytes`).
- **Response (`200 OK`)**:
```json
{
  "path": "/var/mobile/.../caches/uploads/a1b2c3/invoice.pdf",
  "filename": "invoice.pdf",
  "size": 48210,
  "contentType": "application/pdf"
}
```

### 2.8 `GET /oauth/callback`

Fallback loopback callback endpoint (no bearer auth required; validates OAuth `state` inside `HandleOAuthCallback`). Relays the incoming callback URL into `Engine.HandleOAuthCallback` and renders a minimal HTML completion page telling the user they may return to Godwit.

---

## 3. Capacitor Native Plugin Contract (`GodwitEngine`)

Registered as Capacitor plugin name **`GodwitEngine`** on both iOS (`GodwitEnginePlugin.swift`) and Android (`GodwitEnginePlugin.kt`).

```ts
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
```

### OAuth Flow Sequence on Mobile
1. Webapp calls `POST /rpc` `BeginOAuth([providerId, loginHint, client])` -> receives `[flowId, authUrl]`.
2. Webapp starts `POST /rpc` `AwaitOAuth([flowId])` in parallel AND invokes `GodwitEngine.startOAuth({ authUrl, callbackScheme: 'godwit' })`.
3. Native shell opens `ASWebAuthenticationSession` (iOS) or `CustomTabsIntent` (Android).
   - Because `authUrl`'s `redirect_uri` is `http://localhost:<ephemeralPort>/callback`, the provider redirects straight to Go's in-process loopback listener (which completes the PKCE exchange and serves the localized Godwit completion page).
   - If a custom scheme (`godwit://oauth?...`) redirect is captured instead, the native shell passes it to `engine.HandleOAuthCallback(callbackUrl)`.
4. `AwaitOAuth([flowId])` resolves with the signed-in `email`, and the webapp finishes with `AddAccount` or `Reauthorize` using `OAuthFlowID: flowId`.
