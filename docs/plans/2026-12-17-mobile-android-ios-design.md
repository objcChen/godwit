# Godwit Mobile (Android & iOS) Architecture Design

**Date**: 2026-12-17  
**Branch**: `local` (preserves desktop local commits `d0a5912`, `d4d5bf6`, `c7b3ce6`)

---

## 1. Goals & Architectural Principles

Godwit Mobile brings the complete desktop Godwit experience — offline-first local SQLite mail storage, multi-protocol sync (IMAP, SMTP, JMAP, EWS, POP3, Microsoft Graph, Gmail API), OAuth 2.0, AI/Wit assistant (with both `https://` and remote `http://` model services), rules, saved views, labels, signatures, and desktop-compatible account import/export — to **iOS** and **Android** with **zero backend server** and **zero forks of `core/`**.

Core principles:
1. **Single Go Mail Engine**: Reuse `github.com/godwit-email/godwit/core`, `backend/`, `rpc/`, and `rpcbind/` directly without duplicating business logic or touching desktop `web/` / `app/`.
2. **In-Process Embedded Execution**: Compile the Go core via `gomobile bind` into native artifacts (`GodwitCore.xcframework` for iOS, `godwitcore.aar` for Android) linked directly into the Capacitor shells.
3. **Strict Loopback Security**: Communicate between the Capacitor WebView and Go engine exclusively over `http://127.0.0.1:<ephemeralPort>` authenticated by a per-launch 32-byte cryptographically random Bearer token.
4. **OS-Native Security & Lifecycle**: Delegate secrets to iOS Keychain / Android Keystore, OAuth login to `ASWebAuthenticationSession` / Chrome Custom Tabs, background sync to `BGAppRefreshTask` / `WorkManager`, and notifications to `UNUserNotificationCenter` / `NotificationManager`.

---

## 2. System Architecture

```mermaid
flowchart TD
    subgraph UI["Mobile Web App (mobile/app — React + TS + Tailwind)"]
        SPA["Mail / Reader / Compose / Wit AI / Settings"]
        RPCClient["JSON-RPC 2.0 + SSE Client (src/lib/rpc.ts)"]
        Bridge["Capacitor Bridge (src/lib/bridge.ts)"]
    end

    subgraph Shell["Native Shells (mobile/ios Swift & mobile/android Kotlin)"]
        Plugin["GodwitEngine Capacitor Plugin"]
        Keychain["iOS Keychain / Android Keystore (KeyringBridge)"]
        OAuthUI["ASWebAuthenticationSession / Chrome Custom Tabs"]
        BGSync["BGAppRefreshTask / WorkManager + Local Notifications"]
        Share["UIActivityViewController / FileProvider Share"]
    end

    subgraph GoEngine["Embedded Go Engine (mobile/engine — package godwitmobile)"]
        HTTP["Loopback HTTP/SSE Server (127.0.0.1:0, Bearer Auth + CORS)"]
        Disp["rpc.Dispatcher (rpcbind.ExposeUI + rpcbind.NewCodec)"]
        Core["godwit/core.Service (Sync, Mail, Drafts, Rules, Views, AI/Wit)"]
        SQLite["sqlite_mobile (Embedded SQLite 3.53.4 C Amalgamation + FTS5/WAL)"]
        OAuthRelay["OAuth Loopback & Custom-Scheme Relay"]
    end

    SPA --> RPCClient
    SPA --> Bridge
    Bridge --> Plugin
    Plugin -->|gomobile bind| GoEngine
    Keychain <-->|KeyringBridge| Core
    BGSync -->|SyncNow + NotifierBridge| GoEngine
    OAuthUI -->|HandleOAuthCallback| OAuthRelay
    RPCClient -->|POST /rpc, GET/POST /rpc/stream, /media/*| HTTP
    HTTP --> Disp --> Core --> SQLite
```

---

## 3. Component Design

### 3.1 SQLite Mobile Shim (`mobile/engine/sqlite_mobile`)

Desktop Godwit imports `github.com/egoist/mygo/plugins/sqlite`, which loads a desktop-only Zig/purego dynamic library. Rather than modifying `core/`, `mobile/engine/go.mod` uses Go module replacement:

```go
replace github.com/godwit-email/godwit => ../..
replace github.com/egoist/mygo/plugins/sqlite => ./sqlite_mobile
```

`mobile/engine/sqlite_mobile` declares `module github.com/egoist/mygo/plugins/sqlite` (a more-specific module path that cleanly overrides only `plugins/sqlite` while keeping `github.com/egoist/mygo/i18n` and `locales/*` intact). It embeds the exact **SQLite 3.53.4 C amalgamation** compiled with:
- `SQLITE_THREADSAFE=1`, `SQLITE_DQS=0`, `SQLITE_DEFAULT_FOREIGN_KEYS=1`
- `SQLITE_ENABLE_FTS5=1` (including `trigram` tokenizer required by `messages_fts`), `SQLITE_ENABLE_RTREE=1`
- `SQLITE_OMIT_LOAD_EXTENSION=1`, `SQLITE_OMIT_DEPRECATED=1`, `SQLITE_OMIT_SHARED_CACHE=1`
- Hidden symbol visibility (`__attribute__((visibility("hidden")))`) so static linking on iOS (`GodwitCore.xcframework`) and JNI loading on Android (`godwitcore.aar`) never collide with system `libsqlite3`.

It implements the complete `sqlite` API surface (`Open`, `Close`, `Execute`, `Query`, `Transaction`, `TransactionFunc`, `Tx`, `Error{Code, ExtendedCode, Message}`, `ErrClosed`, `ErrTxDone`, `OpenOptions{ReadOnly, BusyTimeout}`) including the SQL authorizer (blocking raw `BEGIN`/`ATTACH`/`VACUUM INTO`), interruptible busy handler, and `sqlite3_interrupt` cancellation, passing all `core/store.Open` migrations and WAL read-only lane concurrency.

### 3.2 Gomobile Engine (`mobile/engine`, package `godwitmobile`)

Exports a strictly gomobile-safe API (see [mobile/CONTRACT.md](../../mobile/CONTRACT.md)):
- **`KeyringBridge` (`Get`, `Set`, `Delete`)**: Wired into `core.Options.Keyring` via an `atomicKeyringProxy`. Missing entries signalled via `"GODWIT_SECRET_NOT_FOUND"` map to `core.ErrSecretNotFound`; any other error maps to `core.ErrKeychainUnavailable`.
- **`NotifierBridge` (`NotifyNewMail`)**: Receives deduplicated unread new-mail events both during foreground sync (`events.MessageReceived`) and during background `SyncNow()` passes.
- **`Engine` (`Start`, `Stop`, `Port`, `SyncNow`, `HandleOAuthCallback`, `Version`)**: Manages the `core.Service` lifecycle, long-lived `core.WithUISession` context, loopback HTTP/SSE server, and OAuth callback relay.

### 3.3 Loopback HTTP / SSE JSON-RPC Bridge

- **Authentication**: Constant-time comparison against the native-generated random Bearer token. `Authorization: Bearer <token>` is mandatory on `POST /rpc`, `POST /rpc/stream`, and `POST /media/upload`. Query fallback (`?token=`) is permitted solely on `GET /rpc/stream`, `GET /media/image`, and `GET /media/attachment` for WebView `EventSource` and `<img>` elements. `GET /health` exposes only `{"ok":true,"version":"..."}`.
- **CORS**: Restricted to Capacitor/localhost origins (`capacitor://localhost`, `ionic://localhost`, `http(s)://localhost[:*]`, `http(s)://127.0.0.1[:*]`).
- **RPC Dispatch**: Routes `POST /rpc` and `GET`/`POST /rpc/stream` through `rpc.NewDispatcher(svc, rpcbind.ExposeUI)` over in-process `net.Pipe()` connections with `rpcbind.NewCodec()` and secret+token redaction — exposing 100% of desktop UI methods with zero maintenance drift.
- **Media Endpoints**:
  - `GET /media/image?url=...` -> `svc.CachedImage` with proper `Content-Type` and `nosniff`.
  - `GET /media/attachment?id=...` -> `svc.GetAttachment` with `Content-Disposition` (`inline`/`attachment`).
  - `POST /media/upload` -> stages multipart/raw files (<= 25 MiB) into `<cacheDir>/uploads/` for `AddAttachment`.

### 3.4 OAuth Flow on Mobile

`core/auth.StartFlow` binds an ephemeral loopback listener (`http://localhost:<port>/callback`) with PKCE.
- **Primary path**: `ASWebAuthenticationSession` (iOS) and Chrome Custom Tabs (Android) open `authURL` and complete the redirect directly against the in-process loopback listener.
- **Custom-scheme relay path**: `http_server.go` observes `BeginOAuth` results and records `state -> loopback redirect_uri`. If the native shell captures a `godwit://oauth?code=...&state=...` deep link (or loopback redirect URL), `Engine.HandleOAuthCallback(rawURL)` validates loopback targets and relays the callback query parameters to the active `auth.Flow` listener.

### 3.5 Native Shells & Mobile Web App

- **`mobile/app/`**: Responsive React + TypeScript + Tailwind SPA built with Vite for Capacitor (`mobile/app/dist/`), featuring Unified Inbox + multi-account drawer, swipe/bulk mail actions, sandboxed HTML reader with `/media/image` proxy and streaming AI Summarize/Translate, Compose/Drafts/Send Later/Attachments, Wit AI chat with SSE streaming and approvals, and full settings parity (IMAP/SMTP/OAuth, Account Import/Export JSON, AI Model Services including remote `http://`, Rules, Views, Labels, Signatures, Sync & Notifications).
- **`mobile/capacitor/` + `mobile/ios/` + `mobile/android/`**: Capacitor wrapper hosting `GodwitEngine` native plugin, real iOS Keychain & Android Keystore `KeyringBridge`, `ASWebAuthenticationSession` / Custom Tabs OAuth, `BGAppRefreshTask` / `WorkManager` periodic sync, local notifications, native file sharing, and linking `mobile/artifacts/{GodwitCore.xcframework, godwitcore.aar}`.

---

## 4. Build & Artifact Pipeline

| Artifact | Producer | Command |
|---|---|---|
| `mobile/artifacts/GodwitCore.xcframework` | `gomobile bind` (`ios,iossimulator`) | `mobile/scripts/build-engine.sh` |
| `mobile/artifacts/godwitcore.aar` | `gomobile bind` (`android/arm64,android/amd64`) | `mobile/scripts/build-engine.sh` |
| `mobile/app/dist/` | Vite + Bun | `cd mobile/app && bun run build` |
| Android `.apk` | Capacitor + Gradle (JDK 17, NDK 27) | `mobile/scripts/build-android.sh` |
| iOS Simulator `.app` | Capacitor + Xcode (`iphonesimulator`) | `mobile/scripts/build-ios.sh` |

---

## 5. Desktop Compatibility Guarantee

All mobile code lives cleanly under `mobile/` and `docs/plans/`. Any cross-compilation adjustments to existing Go files are restricted to minimal build-tag guards (if strictly required by `GOOS=ios` or `GOOS=android`), keeping desktop macOS tests (`go test ./...`) and `mise run build` 100% green and preserving all 3 local commits on branch `local`.
