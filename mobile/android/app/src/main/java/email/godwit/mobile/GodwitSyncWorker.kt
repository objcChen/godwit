package email.godwit.mobile

import android.content.Context
import android.util.Log
import androidx.work.Worker
import androidx.work.WorkerParameters

/**
 * WorkManager periodic worker that wakes the embedded Go engine in the background,
 * syncs mail accounts, and lets `GodwitNotifierBridge` post Android notifications.
 */
class GodwitSyncWorker(
    appContext: Context,
    workerParams: WorkerParameters
) : Worker(appContext, workerParams) {

    override fun doWork(): Result {
        return try {
            // Bounded timeout + automatic engine shutdown on completion when app is backgrounded.
            val summary = GodwitEngineManager.syncNowBounded(applicationContext, 45)
            Log.i("GodwitSyncWorker", "Background sync completed: $summary")
            Result.success()
        } catch (e: Exception) {
            Log.e("GodwitSyncWorker", "Background sync failed", e)
            if (isStopped) Result.failure() else Result.retry()
        }
    }

    override fun onStopped() {
        super.onStopped()
        GodwitEngineManager.cancelSync()
    }
}
