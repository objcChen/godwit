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

    data class ConnectionSnapshot(
        val port: Int,
        val token: String,
        val version: String
    )

    private val lock = Any()
    private var engine: Engine? = null
    private var boundPort: Int = 0
    private var bearerToken: String = ""
    private var keystoreBridge: GodwitKeystoreBridge? = null
    private var notifierBridge: GodwitNotifierBridge? = null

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

            return ConnectionSnapshot(
                port = boundPort,
                token = bearerToken,
                version = newEngine.version()
            )
        }
    }

    fun stop() {
        val active: Engine?
        synchronized(lock) {
            active = engine
            engine = null
            boundPort = 0
        }
        try {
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
        ensureStarted(context)
        val active = synchronized(lock) { engine }
            ?: throw IllegalStateException("Engine is not running")
        val rawJson = active.syncNow()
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
