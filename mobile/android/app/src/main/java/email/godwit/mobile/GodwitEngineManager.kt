package email.godwit.mobile

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import godwitmobile.Engine
import godwitmobile.Godwitmobile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.SecureRandom
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit

/**
 * Thread-safe singleton managing the embedded Go mobile engine lifecycle,
 * Keystore/Notifier bridges, and WorkManager periodic background sync.
 */
object GodwitEngineManager {

    private const val SYNC_WORK_NAME = "godwit_periodic_sync"
    private const val PREFS_NAME = "godwit_engine_prefs"
    private const val KEY_BG_ENABLED = "bg_sync_enabled"
    private const val KEY_BG_INTERVAL = "bg_sync_interval_minutes"
    private const val IDLE_BACKGROUND_STOP_SECONDS = 45L

    data class ConnectionSnapshot(
        val port: Int,
        val token: String,
        val version: String
    )

    private val lock = Any()
    private val idleScheduler = Executors.newSingleThreadScheduledExecutor { r ->
        Thread(r, "godwit-idle-reaper").apply { isDaemon = true }
    }
    private var engine: Engine? = null
    private var boundPort: Int = 0
    private var bearerToken: String = ""
    private var keystoreBridge: GodwitKeystoreBridge? = null
    private var notifierBridge: GodwitNotifierBridge? = null
    private var isForeground: Boolean = false
    private var activeSyncCount: Int = 0
    private var pendingIdleStop: ScheduledFuture<*>? = null

    fun dataDir(context: Context): File {
        val dir = File(context.applicationContext.filesDir, "godwit")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    fun cacheDir(context: Context): File {
        val dir = File(context.applicationContext.cacheDir, "godwit")
        if (!dir.exists()) {
            dir.mkdirs()
        }
        return dir
    }

    private fun generateRandomHexToken(byteCount: Int = 32): String {
        val bytes = ByteArray(byteCount)
        SecureRandom().nextBytes(bytes)
        val sb = StringBuilder(byteCount * 2)
        for (b in bytes) {
            sb.append(String.format("%02x", b))
        }
        return sb.toString()
    }

    fun ensureStarted(context: Context): ConnectionSnapshot {
        val appContext = context.applicationContext
        synchronized(lock) {
            val existing = engine
            if (existing != null && boundPort > 0) {
                return ConnectionSnapshot(
                    port = boundPort,
                    token = bearerToken,
                    version = existing.version()
                )
            }

            val keyring = keystoreBridge ?: GodwitKeystoreBridge(appContext).also { keystoreBridge = it }
            val notifier = notifierBridge ?: GodwitNotifierBridge(appContext).also {
                it.ensureChannel()
                notifierBridge = it
            }

            val token = if (bearerToken.isNotEmpty()) bearerToken else generateRandomHexToken(32)
            val newEngine = Godwitmobile.newEngine()
                ?: throw IllegalStateException("Godwitmobile.newEngine() returned null")

            val portLong = newEngine.start(
                dataDir(appContext).absolutePath,
                cacheDir(appContext).absolutePath,
                token,
                keyring,
                notifier
            )

            engine = newEngine
            boundPort = portLong.toInt()
            bearerToken = token
            newEngine.setForeground(isForeground)

            return ConnectionSnapshot(
                port = boundPort,
                token = bearerToken,
                version = newEngine.version()
            )
        }
    }

    fun onForeground(context: Context) {
        val active: Engine?
        synchronized(lock) {
            isForeground = true
            pendingIdleStop?.cancel(false)
            pendingIdleStop = null
            active = engine
        }
        if (active != null) {
            active.setForeground(true)
        } else {
            ensureStarted(context)
        }
    }

    fun onBackground(context: Context, isOAuthInProgress: () -> Boolean) {
        val active: Engine?
        synchronized(lock) {
            isForeground = false
            active = engine
            pendingIdleStop?.cancel(false)
            pendingIdleStop = idleScheduler.schedule({
                val shouldStop = synchronized(lock) {
                    !isForeground && activeSyncCount == 0 && !isOAuthInProgress()
                }
                if (shouldStop) {
                    stop()
                }
            }, IDLE_BACKGROUND_STOP_SECONDS, TimeUnit.SECONDS)
        }
        active?.setForeground(false)
    }

    fun trimMemory() {
        val active = synchronized(lock) { engine }
        active?.trimMemory()
    }

    fun cancelSync() {
        val active = synchronized(lock) { engine }
        active?.cancelSync()
    }

    fun stop() {
        val active: Engine?
        synchronized(lock) {
            pendingIdleStop?.cancel(false)
            pendingIdleStop = null
            active = engine
            engine = null
            boundPort = 0
        }
        try {
            active?.cancelSync()
            active?.stop()
        } catch (_: Exception) {
        }
    }

    fun handleOAuthCallback(context: Context, rawUrl: String) {
        ensureStarted(context)
        val active = synchronized(lock) { engine }
            ?: throw IllegalStateException("Engine is not running")
        active.handleOAuthCallback(rawUrl)
    }

    fun syncNow(context: Context): JSONObject {
        return syncNowBounded(context, 90)
    }

    fun syncNowBounded(context: Context, timeoutSeconds: Int): JSONObject {
        synchronized(lock) {
            activeSyncCount++
            pendingIdleStop?.cancel(false)
            pendingIdleStop = null
        }
        try {
            ensureStarted(context)
            val active = synchronized(lock) { engine }
                ?: throw IllegalStateException("Engine is not running")
            val rawJson = active.syncNowBounded(timeoutSeconds.toLong())
            return try {
                JSONObject(rawJson)
            } catch (_: Exception) {
                JSONObject().apply {
                    put("syncedAccounts", 0)
                    put("newMessages", 0)
                    put("items", JSONArray())
                    put("errors", JSONArray())
                }
            }
        } finally {
            val stopAfterBackgroundSync = synchronized(lock) {
                activeSyncCount = (activeSyncCount - 1).coerceAtLeast(0)
                !isForeground && activeSyncCount == 0 && !GodwitEnginePlugin.isOAuthInProgress()
            }
            if (stopAfterBackgroundSync) {
                // Background WorkManager pass finished while app is not in foreground:
                // shut down cleanly so IMAP IDLE sockets do not drain battery in background.
                stop()
            } else {
                trimMemory()
            }
        }
    }

    fun configureBackgroundSync(context: Context, enabled: Boolean, intervalMinutes: Int): Boolean {
        val appContext = context.applicationContext
        val clampedMinutes = intervalMinutes.coerceAtLeast(15)
        appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_BG_ENABLED, enabled)
            .putInt(KEY_BG_INTERVAL, clampedMinutes)
            .apply()

        val workManager = WorkManager.getInstance(appContext)
        if (!enabled) {
            workManager.cancelUniqueWork(SYNC_WORK_NAME)
            return false
        }

        val constraints = Constraints.Builder()
            .setRequiredNetworkType(NetworkType.CONNECTED)
            .build()

        val request = PeriodicWorkRequestBuilder<GodwitSyncWorker>(
            clampedMinutes.toLong(),
            TimeUnit.MINUTES
        )
            .setConstraints(constraints)
            .build()

        workManager.enqueueUniquePeriodicWork(
            SYNC_WORK_NAME,
            ExistingPeriodicWorkPolicy.UPDATE,
            request
        )
        return true
    }
}
