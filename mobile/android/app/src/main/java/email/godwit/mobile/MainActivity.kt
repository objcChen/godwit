package email.godwit.mobile

import android.content.Intent
import android.os.Bundle
import android.util.Log
import com.getcapacitor.BridgeActivity
import java.util.concurrent.Executors

class MainActivity : BridgeActivity() {

    private val startupExecutor = Executors.newSingleThreadExecutor()

    override fun onCreate(savedInstanceState: Bundle?) {
        // Capacitor requires custom plugins to be registered before super.onCreate.
        registerPlugin(GodwitEnginePlugin::class.java)
        super.onCreate(savedInstanceState)

        // Warm up the embedded Go engine immediately on launch.
        val appContext = applicationContext
        startupExecutor.execute {
            try {
                val snapshot = GodwitEngineManager.ensureStarted(appContext)
                Log.i("Godwit", "Embedded Go engine started on 127.0.0.1:${snapshot.port} (v${snapshot.version})")
            } catch (e: Exception) {
                Log.e("Godwit", "Failed to start embedded Go engine", e)
            }
        }

        handleOAuthIntentIfPresent(intent)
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
