package email.godwit.mobile

import android.content.ComponentCallbacks2
import android.content.Intent
import android.os.Bundle
import android.util.Log
import com.getcapacitor.BridgeActivity
import java.util.concurrent.Executors

class MainActivity : BridgeActivity() {

    private val lifecycleExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "godwit-lifecycle").apply { isDaemon = true }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Capacitor requires custom plugins to be registered before super.onCreate.
        registerPlugin(GodwitEnginePlugin::class.java)
        super.onCreate(savedInstanceState)

        // Warm up the embedded Go engine immediately on launch.
        val appContext = applicationContext
        lifecycleExecutor.execute {
            try {
                GodwitEngineManager.onForeground(appContext)
                val snapshot = GodwitEngineManager.ensureStarted(appContext)
                Log.i("Godwit", "Embedded Go engine started on 127.0.0.1:${snapshot.port} (v${snapshot.version})")
            } catch (e: Exception) {
                Log.e("Godwit", "Failed to start embedded Go engine", e)
            }
        }

        handleOAuthIntentIfPresent(intent)
    }

    override fun onStart() {
        super.onStart()
        val appContext = applicationContext
        lifecycleExecutor.execute {
            try {
                GodwitEngineManager.onForeground(appContext)
            } catch (e: Exception) {
                Log.e("Godwit", "Failed to resume embedded Go engine", e)
            }
        }
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) {
            val appContext = applicationContext
            lifecycleExecutor.execute {
                GodwitEngineManager.onBackground(appContext) {
                    GodwitEnginePlugin.isOAuthInProgress()
                }
            }
        }
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) {
            lifecycleExecutor.execute {
                GodwitEngineManager.trimMemory()
            }
        }
        if (level >= ComponentCallbacks2.TRIM_MEMORY_UI_HIDDEN) {
            bridge?.webView?.clearCache(false)
        }
    }

    override fun onDestroy() {
        lifecycleExecutor.shutdown()
        super.onDestroy()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleOAuthIntentIfPresent(intent)
    }

    private fun handleOAuthIntentIfPresent(intent: Intent?) {
        GodwitEnginePlugin.onOAuthRedirect(applicationContext, intent)
    }
}
