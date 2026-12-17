package email.godwit.mobile

import android.content.ComponentCallbacks2
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.util.Log
import android.view.View
import androidx.activity.OnBackPressedCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity
import java.util.concurrent.Executors
import kotlin.math.max

class MainActivity : BridgeActivity() {

    private val lifecycleExecutor = Executors.newSingleThreadExecutor { r ->
        Thread(r, "godwit-lifecycle").apply { isDaemon = true }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // Capacitor requires custom plugins to be registered before super.onCreate.
        registerPlugin(GodwitEnginePlugin::class.java)
        super.onCreate(savedInstanceState)

        setupEdgeToEdgeInsets()
        setupPredictiveBackNavigation()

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

    private fun setupEdgeToEdgeInsets() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val nightMode = (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
        val bgColor = if (nightMode) Color.parseColor("#111215") else Color.parseColor("#FFFFFF")
        @Suppress("DEPRECATION")
        window.statusBarColor = bgColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = bgColor

        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.isAppearanceLightStatusBars = !nightMode
        controller.isAppearanceLightNavigationBars = !nightMode

        val contentView: View = findViewById(android.R.id.content)
        contentView.setBackgroundColor(bgColor)
        ViewCompat.setOnApplyWindowInsetsListener(contentView) { view, insets ->
            val sysBars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            view.setPadding(
                sysBars.left,
                sysBars.top,
                sysBars.right,
                max(sysBars.bottom, ime.bottom)
            )
            WindowInsetsCompat.CONSUMED
        }
        ViewCompat.requestApplyInsets(contentView)
    }

    private fun setupPredictiveBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                val webView = bridge?.webView
                if (webView == null) {
                    moveTaskToBack(true)
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ try { return typeof window.__godwitHandleBack === 'function' ? window.__godwitHandleBack() : 'exit'; } catch (e) { return 'exit'; } })()"
                ) { raw ->
                    val cleaned = raw?.trim()?.trim('"')
                    if (cleaned != "handled") {
                        moveTaskToBack(true)
                    }
                }
            }
        })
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
