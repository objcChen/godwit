package email.godwit.mobile

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

@CapacitorPlugin(
    name = "GodwitEngine",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        )
    ]
)
class GodwitEnginePlugin : Plugin() {

    companion object {
        private val executor = Executors.newFixedThreadPool(4)
        @Volatile
        private var activeInstance: WeakReference<GodwitEnginePlugin>? = null

        fun isOAuthInProgress(): Boolean {
            return activeInstance?.get()?.hasPendingOAuth() == true
        }

        fun onOAuthRedirect(context: Context, intent: Intent?) {
            val data = intent?.data ?: return
            if (!data.scheme.equals("godwit", ignoreCase = true)) {
                return
            }
            val callbackUrl = data.toString()
            val plugin = activeInstance?.get()
            if (plugin != null && plugin.completePendingOAuth(callbackUrl)) {
                return
            }
            executor.execute {
                try {
                    GodwitEngineManager.handleOAuthCallback(context, callbackUrl)
                } catch (_: Exception) {
                }
            }
        }
    }

    private val oauthLock = Any()
    private var pendingOAuthCall: PluginCall? = null
    private var launchedCustomTab = false

    private fun hasPendingOAuth(): Boolean {
        synchronized(oauthLock) {
            return pendingOAuthCall != null || launchedCustomTab
        }
    }

    override fun load() {
        super.load()
        activeInstance = WeakReference(this)
    }

    override fun handleOnResume() {
        super.handleOnResume()
        val pending: PluginCall?
        synchronized(oauthLock) {
            if (launchedCustomTab && pendingOAuthCall != null) {
                pending = pendingOAuthCall
                pendingOAuthCall = null
                launchedCustomTab = false
            } else {
                pending = null
            }
        }
        // When OAuth finishes via the loopback http://localhost:<port>/callback listener,
        // the user returns from Chrome Custom Tabs without triggering a godwit:// intent.
        // Resolve with an empty callbackUrl so parallel AwaitOAuth determines the result.
        pending?.resolve(JSObject().put("callbackUrl", ""))
    }

    private fun completePendingOAuth(callbackUrl: String): Boolean {
        val pending: PluginCall?
        synchronized(oauthLock) {
            pending = pendingOAuthCall
            pendingOAuthCall = null
            launchedCustomTab = false
        }
        if (pending == null) {
            return false
        }
        val appContext = context.applicationContext
        executor.execute {
            try {
                GodwitEngineManager.handleOAuthCallback(appContext, callbackUrl)
                pending.resolve(JSObject().put("callbackUrl", callbackUrl))
            } catch (e: Exception) {
                pending.reject("OAuth callback handling failed: ${e.message}", e)
            }
        }
        return true
    }

    @PluginMethod
    fun getConnectionInfo(call: PluginCall) {
        val appContext = context.applicationContext
        executor.execute {
            try {
                val snapshot = GodwitEngineManager.ensureStarted(appContext)
                val result = JSObject().apply {
                    put("port", snapshot.port)
                    put("token", snapshot.token)
                    put("platform", "android")
                    put("version", snapshot.version)
                }
                call.resolve(result)
            } catch (e: Exception) {
                call.reject("Failed to start Godwit engine: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun startOAuth(call: PluginCall) {
        val authUrl = call.getString("authUrl")
        if (authUrl.isNullOrBlank()) {
            call.reject("Missing authUrl")
            return
        }

        val uri = try {
            Uri.parse(authUrl)
        } catch (e: Exception) {
            call.reject("Invalid authUrl: ${e.message}", e)
            return
        }

        val currentActivity = activity
        if (currentActivity == null) {
            call.reject("No active Android Activity for OAuth")
            return
        }

        synchronized(oauthLock) {
            pendingOAuthCall?.resolve(JSObject().put("callbackUrl", ""))
            pendingOAuthCall = call
            launchedCustomTab = false
        }

        currentActivity.runOnUiThread {
            try {
                val customTabsIntent = CustomTabsIntent.Builder()
                    .setShowTitle(true)
                    .build()
                synchronized(oauthLock) {
                    launchedCustomTab = true
                }
                customTabsIntent.launchUrl(currentActivity, uri)
            } catch (e: Exception) {
                synchronized(oauthLock) {
                    pendingOAuthCall = null
                    launchedCustomTab = false
                }
                // Fallback to standard browser VIEW intent
                try {
                    val fallback = Intent(Intent.ACTION_VIEW, uri)
                    synchronized(oauthLock) {
                        pendingOAuthCall = call
                        launchedCustomTab = true
                    }
                    currentActivity.startActivity(fallback)
                } catch (fallbackErr: Exception) {
                    synchronized(oauthLock) {
                        pendingOAuthCall = null
                        launchedCustomTab = false
                    }
                    call.reject("Unable to open OAuth browser: ${fallbackErr.message}", fallbackErr)
                }
            }
        }
    }

    @PluginMethod
    fun requestNotificationPermission(call: PluginCall) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            val enabled = NotificationManagerCompat.from(context).areNotificationsEnabled()
            call.resolve(JSObject().put("granted", enabled))
            return
        }

        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            call.resolve(JSObject().put("granted", true))
            return
        }

        requestPermissionForAlias("notifications", call, "notificationPermissionCallback")
    }

    @PermissionCallback
    private fun notificationPermissionCallback(call: PluginCall) {
        val granted = getPermissionState("notifications") == PermissionState.GRANTED
        call.resolve(JSObject().put("granted", granted))
    }

    @PluginMethod
    fun configureBackgroundSync(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: false
        val intervalMinutes = call.getInt("intervalMinutes") ?: 15
        try {
            val scheduled = GodwitEngineManager.configureBackgroundSync(
                context.applicationContext,
                enabled,
                intervalMinutes
            )
            call.resolve(JSObject().put("scheduled", scheduled))
        } catch (e: Exception) {
            call.reject("Failed to configure background sync: ${e.message}", e)
        }
    }

    @PluginMethod
    fun syncNow(call: PluginCall) {
        val appContext = context.applicationContext
        executor.execute {
            try {
                val json = GodwitEngineManager.syncNow(appContext)
                call.resolve(JSObject.fromJSONObject(json))
            } catch (e: Exception) {
                call.reject("Sync failed: ${e.message}", e)
            }
        }
    }

    @PluginMethod
    fun shareFile(call: PluginCall) {
        val rawPath = call.getString("path")
        if (rawPath.isNullOrBlank()) {
            call.reject("Missing file path")
            return
        }
        val mimeType = call.getString("mimeType") ?: "*/*"
        val title = call.getString("title") ?: "Share"

        val normalizedPath = if (rawPath.startsWith("file://")) {
            Uri.parse(rawPath).path ?: rawPath
        } else {
            rawPath
        }

        val sourceFile = File(normalizedPath)
        if (!sourceFile.exists() || !sourceFile.isFile) {
            call.reject("File does not exist at path: $normalizedPath")
            return
        }

        val currentActivity = activity
        if (currentActivity == null) {
            call.reject("No active Android Activity for shareFile")
            return
        }

        try {
            val authority = "${context.packageName}.fileprovider"
            val contentUri = try {
                FileProvider.getUriForFile(context, authority, sourceFile)
            } catch (_: IllegalArgumentException) {
                // Stage file inside cacheDir/shared if outside configured FileProvider roots
                val sharedDir = File(context.cacheDir, "shared").apply { mkdirs() }
                val stagedFile = File(sharedDir, sourceFile.name)
                sourceFile.copyTo(stagedFile, overwrite = true)
                FileProvider.getUriForFile(context, authority, stagedFile)
            }

            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = mimeType
                putExtra(Intent.EXTRA_STREAM, contentUri)
                if (title.isNotBlank()) {
                    putExtra(Intent.EXTRA_SUBJECT, title)
                }
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }

            currentActivity.runOnUiThread {
                try {
                    currentActivity.startActivity(Intent.createChooser(shareIntent, title))
                    call.resolve()
                } catch (e: Exception) {
                    call.reject("Unable to launch share sheet: ${e.message}", e)
                }
            }
        } catch (e: Exception) {
            call.reject("Failed to share file: ${e.message}", e)
        }
    }

    @PluginMethod
    fun getAppInfo(call: PluginCall) {
        val appContext = context.applicationContext
        val (versionName, versionCode) = try {
            val pkgInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                appContext.packageManager.getPackageInfo(
                    appContext.packageName,
                    PackageManager.PackageInfoFlags.of(0)
                )
            } else {
                @Suppress("DEPRECATION")
                appContext.packageManager.getPackageInfo(appContext.packageName, 0)
            }
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                pkgInfo.longVersionCode.toString()
            } else {
                @Suppress("DEPRECATION")
                pkgInfo.versionCode.toString()
            }
            Pair(pkgInfo.versionName ?: "1.46.0", code)
        } catch (_: Exception) {
            Pair("1.46.0", "1")
        }

        val result = JSObject().apply {
            put("version", versionName)
            put("build", versionCode)
            put("dataDir", GodwitEngineManager.dataDir(appContext).absolutePath)
            put("cacheDir", GodwitEngineManager.cacheDir(appContext).absolutePath)
        }
        call.resolve(result)
    }
}
