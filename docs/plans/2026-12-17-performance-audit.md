# Godwit Performance Audit & Optimization Plan (2026-12-17)

Baseline profiled live on macOS (`local` @ `7312b5e`) with 11 real accounts (4× 163, 3× Gmail, 2× QQ, 1× Outlook Graph, 1× Exmail), 3,032 messages, 2,349 threads, 83 folders, and an 85 MiB SQLite database (`freelist=3172`).

---

## 1. Live macOS BEFORE Baseline

| Phase / Metric | `Godwit` GUI (`17698`) | `Godwit --headless` (`17700`) | WebKit Helpers / Tree Total |
|---|---|---|---|
| **Launch (t=0–30s)** | 200.7 MiB RSS / 120.3 MiB footprint, 25 threads, 74 FDs | 134.3 MiB RSS / 52.1 MiB footprint, 23 threads, 55 FDs | 6 procs, **451.5 MiB total RSS** (3× WebKit XPC + Audio SandboxHelper: 116.5 MiB) |
| **Active Spike (t=80–100s)** | **13.8–16.7% CPU**, **324.5 MiB peak footprint** (`IOSurface` 32.4M/22 → **128.1M dirty / 388.4M virt / 200 regions**), **130 IDLEW/s**, **4,000 CSW/s** | **4.3–8.7% CPU**, 56 MiB footprint, **1,600 CSW/s** | `WebKit.GPU`: 2.1–4.8% CPU, **104 MiB peak footprint** |
| **8-Minute Cumulative (t=480s)** | **15.07s CPU**, **10,450 IDLEW**, **353,376 CSW**, 160 MiB settled footprint | **5.99s CPU**, 471 IDLEW, **131,432 CSW**, 58 MiB footprint | **11 procs** (2 Godwit + **3× `WebKit.WebContent`** + `WebKit.GPU` + `WebKit.Networking` + `SandboxHelper` + **3× `MTLCompilerService`**); WAL bounded `8.1–68 KiB` |

**Top Symbolicated Live `sample` Stacks (BEFORE)**:
- **GUI (`17698`)**: `-[CAMetalLayer nextDrawable]` (440 samples), `WebKit::DisplayLink::displayLinkCallback` / `RemoteLayerTreeDisplayLinkClient::displayLinkFired` (continuous CVDisplayLink), `mygo.(*Window).Update` → `reactive.flush` → `ui.DynamicOn[uint64]` (`live.Page` full-tree rebuilds).
- **Headless (`17700`)**: `rpc.(*method).call` → `core.(*Service).PluginTags` → `signInCodeTags` → `signInFinds` → `core/mail.ActionLink` → `oneLink` → `regexp.(*Regexp).tryBacktrack`; `fork()` (11 samples) + `__wait4_nocancel` (157 samples) from `apple-intelligence-helper --check`; SQLite `pread` (21 samples).

---

## 2. Ranked Root Causes & Implemented Fixes

### P0 — Full-UI Rebuild Storm & Double-Bump on Every Event / Tick
- **Root Cause**:
  1. `app/app.go` wrapped `d.Post` with `live.Post(d.Post)` (which calls `live.Bump()`) **and** `a.onUI` called `defer live.Bump()` a second time — triggering **2× full `live.Page` rebuilds** on every event, timer, and async callback.
  2. The event pump (`app/app.go`) posted every single event individually (`SyncStarted`/`SyncFinished` across 11 accounts = 22+ `win.Update` + 44 full rebuilds per wave).
  3. `SyncStarted`, deferred `SyncFinished`, and the 1-minute `a.tick()` incremented global `shape`, tearing down all 30+ `live.Page` subtrees even though only `sidebarFoot`'s reactive `live.On(syncKey)` changed.
  4. While `a.offScreen == true` (window closed to macOS menu bar), background events still executed `live.Bump()` and scheduled Metal redraws.
- **Fixes**:
  - `internal/live/live.go`: Added `SoftBump()` (updates reactive `rev` bindings without incrementing `shape`), `SkipBump()` (no-op callback suppression), and `SetSuspended(on)` (defers & coalesces all bumps while window is off-screen into a single flush on return).
  - `app/app.go`: Removed duplicate `defer live.Bump()` in `onUI`; coalesced queued event-pump bursts (up to 64 events) into a single `a.onUI` delivery (`a.onEvents`); skipped bumps on cancelled/stale/unchanged callbacks (`onUI`, `here`, `after`, `refreshTasks`).
  - `app/shell.go`: Used `live.SoftBump()` for `SyncStarted`, deferred `SyncFinished`, and `a.tick()` outside `PageSettings`; skipped `minuteTick` signal writes while `live.Suspended()`; wired `SetOffScreen` to `live.SetSuspended`.

### P0 — Unbounded GPU/IOSurface & Avatar Retention + Eager Wit WebView + Multi-WebContent Explosion
- **Root Cause**:
  1. `cmd/godwit/gui.go` eagerly spawned and loaded the `Wit` `WKWebView` at startup even when never opened (~120+ MiB RSS from `WebKit.WebContent` + `GPU` + `Networking` + `SandboxHelper`).
  2. `mailPage.avatars`, `contactsPage.avatars`, `palette.cards`, and `App.typeIcons` retained decoded `ui.ImageSource` bitmaps/GPU textures in unbounded maps with zero eviction.
  3. On macOS window hide (`onAway(true)`), only `plat.dropIdleBody()` ran; active reader WebViews, Wit WebView, and decoded avatar caches stayed resident forever.
- **Fixes**:
  - `cmd/godwit/gui.go` & `app/ask.go`: Lazy-created the Wit `WKWebView` on first navigation to `PageWit` or `witAsk`, and destroyed it on `onAway(true)` when idle (`!a.Busy()`).
  - `app/lru.go`, `app/mail_list.go`, `app/contacts.go`, `app/palette.go`, `app/palette_preview.go`, `app/reader.go`: Bounded GPU-backed image caches with LRU eviction (`maxAvatarCache=160`, `maxPaletteCards=64`, `maxTypeIcons=64`).
  - `app/shell.go` & `app/reader.go`: On `SetOffScreen(true)`, cleared decoded avatar/card/icon caches and closed active reader body WebViews (`closeViews()`); on `SetOffScreen(false)`, reopened expanded body views from in-memory `b.msg` (`reopenViews()`).

### P1 — 11-Account Sync Thundering Herd (`core/` — Shared with Mobile)
- **Root Cause**: All 11 accounts launched simultaneously with identical 5-minute `idleMax` and `watchMaxAge` (zero stagger, zero jitter, zero concurrency cap), causing synchronized TLS reconnects and 83-folder full sync waves every 5 minutes.
- **Fixes** (`core/worker.go`, `core/service.go`):
  - Raised `idleMax` and `watchMaxAge` to `15m` (IDLE pushes inbox changes in real time; proxy changes already call `redialAllWorkers()`).
  - Added deterministic per-account `0..+20%` jitter (`workerJitter`) on production intervals (`>= 1m`, leaving short test intervals unchanged).
  - Staggered initial multi-account worker startups (`1.5s/account`, capped at `15s`, immediately wakeable on user/local actions, `0` in tests).
  - Added `syncSem` semaphore capping concurrent background `syncNow` executions at `4` (explicit user `SyncNow` bypasses it).

### P1 — `PluginTags` / `ActionLink` Redundant HTML Parses & Uncached Multi-Language Regex Scans (`core/` — Shared with Mobile)
- **Root Cause**: `signInFinds` and `ActionLink` parsed/rendered HTML and ran `HTMLToText` up to 5–7× per message, ran 14-language regexes over every line even when no `https://` URL existed, and never cached `builtinTags`.
- **Fixes** (`core/mail/signincode.go`, `signinlink.go`, `signinstruct.go`, `core/signincodes.go`, `core/builtins.go`):
  - Introduced single-pass `parsedMail` & `mail.SignInFinds` sharing one HTML parse, quote strip, normalized body, and extracted HTTPS anchor list across all extractors.
  - Added exact fast-path `strings.Contains(..., "https://")` guards before invoking multi-language `leads()` regexes on lines and lookahead lines.
  - Added bounded 512-entry O(1) LRU `builtinTagCache` on `core.Service` keyed by `(messageID, codeMail)`, avoiding body decompression on hits and invalidating on `setBuiltinEnabled`.

### P1 — `apple-intelligence-helper --check` Blocking Subprocess Fork Every 60s
- **Root Cause**: `appleIntelligenceRecheck = 1m` held `d.mu.Lock()` and synchronously forked+execed the Swift helper on hot RPC paths (`ListPlugins`, `ListModelServices`, `ListTranslators`, `resolveJudge`).
- **Fixes** (`core/appleintelligence.go`): Raised `appleIntelligenceRecheck` to `15m` and made stale cache refreshes run asynchronously off the RPC path (returning cached state immediately while refreshing in a single-flight goroutine; cold first probe and test `recheck <= 0` remain synchronous).

### P1 — Reader WebView `rAF` Infinite Poll Risk, `Glass` Layer Promotion & `getComputedStyle` Storm
- **Root Cause**: `web/src/reader/Body.tsx` polled `requestAnimationFrame(ready)` indefinitely if malformed HTML displaced the trailing comment marker; `Glass` kept `willChange: "transform, opacity"` permanently promoted even when `display: none`; `measure()` ran `syncFoldControls()` (`getComputedStyle` ancestor walk) on every resize even without folded quotes.
- **Fixes** (`web/src/reader/Body.tsx`):
  - Bounded `ready()` `rAF` polling to `MAX_READY_FRAMES = 120` with `#godwit-body` fallback while preserving `load` listener wiring.
  - Switched `Glass` `willChange` to `"auto"` while hidden (`display: none`) and `"transform, opacity"` only while visible.
  - Skipped `syncFoldControls()` completely when the document contains no `details.godwit-quote-fold` elements.

### P2 — Core Prefetch Heap Churn, Idle Janitor Wakeups & SQLite `events_log` Index (`core/` — Shared with Mobile)
- `core/images.go`: `prefetchImages` skips already-cached URLs (`s.images.Cached(u)`) and uses disk-only `GetFile` + `os.Stat` instead of reading up to 15 MiB/msg into Go heap via `Get`; resets drained `queue[i]` slices to `nil` to release backing arrays.
- `core/hooks.go`: `startJanitor` sleeps until the earliest `events_log`/`ai_cache` retention deadline clamped to `[30s, 10m]` instead of waking every 30s indefinitely.
- `core/store/store.go` & `core/store/lanes.go`: Added `PRAGMA temp_store = MEMORY`, bounded writer `PRAGMA cache_size = -4000`, and created idempotent partial index `events_log_type_message ON events_log(type, message_id) WHERE message_id IS NOT NULL` without bumping `user_version` (preserving forward compatibility with upstream schema migrations).

### P2 — Mobile-Specific Optimizations (`mobile/**`, by `@perf-mobile`)
- Inherits all shared `core/` & `core/store/` fixes via rebuilt `GodwitCore.xcframework` and `godwitcore.aar`.
- `mobile/engine/sqlite_mobile/`: Zero-CString SQL prepare, fast-path param binding, `PRAGMA temp_store=MEMORY` + `cache_size=-4000`, non-blocking `FlushAndReleaseAll` passive WAL checkpoint + SQLite memory release.
- `mobile/engine/`: `SetForeground`/`TrimMemory`/`SyncNowBounded`/`CancelSync`, bounded sync concurrency (3), 500ms `Stop()` drain, pooled 64 KiB scanner buffers, leak-free SSE goroutine cleanup.
- `mobile/app/`: Coalesced `sseManager.ts` (350ms debounce / 1200ms maxWait, `visibilitychange` & offline pause, 1s→30s exponential backoff), memoized `ThreadRow`/`EmailBodyFrame`, batched AI streaming.
- `mobile/ios/` & `mobile/android/`: Background/foreground lifecycle hooks, bounded background sync timeouts (`22s` iOS / `45s` Android) with cancellation, memory warning trims, and Android 45s idle background stop.

---

## 3. Regression Test Coverage
- `core/perf_regression_test.go`: `TestWorkerJitterSpreadAndTestBypass`, `TestBuiltinTagCacheBoundedAndInvalidated`, `TestAppleIntelligenceAsyncRefreshNonBlocking`, `TestJanitorNextWaitSleepsUntilDue`, `TestEventsLogTypeMessageIndexUsedByPlanner`, `TestSyncSemaphoreBoundsBackgroundConcurrency`.
- `core/mail/signin_perf_test.go`: `TestSignInFindsMatchesIndividualExtractors`.
- `internal/live/live_test.go`: `TestSoftBumpDoesNotIncrementShape`, `TestPostRespectsSoftBumpAndSkipBump`, `TestSetSuspendedCoalescesOffScreenBumps`.
- `app/perf_regression_test.go`: `TestLRUPutBoundsAndEvictsOldest`, `TestSyncStartedBatchAvoidsShapeRebuildOnMailPage`, `TestSetOffScreenSuspendsAndReleasesCaches`.
- Mobile regression suites in `mobile/engine`, `mobile/engine/sqlite_mobile`, and `mobile/app`.

---

## 4. Verified AFTER Results (9.5-Minute Live macOS Run, 11 Real Accounts)

| Metric | BEFORE (`7312b5e`, 8m) | AFTER (rebuilt `/Applications/Godwit.app`, 9.5m) | Delta |
|---|---|---|---|
| **Process tree** | 11 procs (`451.5 MiB` launch RSS) | **2 procs** (`241 MiB` total RSS, **0 WebKit helpers at launch**) | **−82% procs** |
| **GUI CPU** | 13.8–16.7% spike (`15.07s` @ 8m) | **0.0–0.1% idle (`1.79s` @ 9.5m)** | **−88% CPU** |
| **GUI Footprint / IOSurface** | 160M settled / 324.5M peak; IOSurface 128.1M dirty / 388.4M virt / 200 regions | **113M settled / 245.1M peak; IOSurface 32.4M dirty / 32.7M virt / 18 regions** | **−75% IOSurface dirty, −91% regions** |
| **GUI Wakeups / CSW** | 10,450 IDLEW / 353,376 CSW | **813 IDLEW / 32,323 CSW** (~3 CSW/s idle) | **−92% IDLEW, −91% CSW** |
| **Headless CPU** | 4.3–8.7% spike (`5.99s` @ 8m) | **0.0% idle (`2.10s` @ 9.5m)** | **−65% CPU** |
| **Headless Footprint / RSS** | 58M / 134.3M RSS | **53.0M / 97.6M RSS** | **−27% RSS** |
| **Headless Wakeups / CSW** | 471 IDLEW / 131,432 CSW | **211 IDLEW / 52,484 CSW** (~0–2 CSW/s idle) | **−55% IDLEW, −60% CSW** |
| **5s Native `sample` Stacks** | 440 `CAMetalLayer`, `displayLink`, `DynamicOn`, `PluginTags`/`tryBacktrack`, 11 `__fork` / 157 `__wait4` | **100% idle kernel sleeps** (`0` `CAMetalLayer`, `0` `displayLink`, `0` `DynamicOn`, `0` `PluginTags`, `0` `__fork`/`__wait4`) | **Eliminated** |
| **WAL / DB Index / Logs** | 8.1–68 KiB WAL, no `events_log` index | **36 KiB WAL**, `events_log_type_message` active, `0` errors in `godwit.log` | Bounded & indexed |
| **iOS 26.5 Simulator (Mobile)** | — | **0.0% CPU**, `41M` footprint, `19` threads, `0 IDLEW` | Verified clean |

