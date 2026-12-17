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
            val summary = GodwitEngineManager.syncNow(applicationContext)
            Log.i("GodwitSyncWorker", "Background sync completed: $summary")
            Result.success()
        } catch (e: Exception) {
            Log.e("GodwitSyncWorker", "Background sync failed", e)
            Result.retry()
        }
    }
}
