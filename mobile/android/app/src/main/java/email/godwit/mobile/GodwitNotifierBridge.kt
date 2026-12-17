package email.godwit.mobile

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import godwitmobile.NotifierBridge

/**
 * Real Android NotificationManager bridge implementing gomobile `godwitmobile.NotifierBridge`.
 */
class GodwitNotifierBridge(private val context: Context) : NotifierBridge {

    companion object {
        const val CHANNEL_ID = "godwit_new_mail"
        private const val CHANNEL_NAME = "New Mail"
        private const val CHANNEL_DESC = "Notifications for newly received emails"
    }

    private val appContext = context.applicationContext

    fun ensureChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = appContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
                ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                CHANNEL_NAME,
                NotificationManager.IMPORTANCE_DEFAULT
            ).apply {
                description = CHANNEL_DESC
            }
            manager.createNotificationChannel(channel)
        }
    }

    override fun notifyNewMail(
        accountID: Long,
        messageID: Long,
        sender: String?,
        subject: String?,
        snippet: String?
    ) {
        ensureChannel()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                appContext,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                return
            }
        }

        val launchIntent = Intent(appContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("accountId", accountID)
            putExtra("messageId", messageID)
        }

        val pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val notificationId = ((accountID * 31L) + messageID).toInt()
        val pendingIntent = PendingIntent.getActivity(appContext, notificationId, launchIntent, pendingFlags)

        val senderTitle = sender?.trim().takeUnless { it.isNullOrEmpty() } ?: "Godwit"
        val subjectLine = subject?.trim().orEmpty()
        val snippetLine = snippet?.trim().orEmpty()
        val combinedBody = when {
            subjectLine.isNotEmpty() && snippetLine.isNotEmpty() -> "$subjectLine\n$snippetLine"
            subjectLine.isNotEmpty() -> subjectLine
            else -> snippetLine
        }

        val builder = NotificationCompat.Builder(appContext, CHANNEL_ID)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(senderTitle)
            .setContentText(if (subjectLine.isNotEmpty()) subjectLine else snippetLine)
            .setStyle(NotificationCompat.BigTextStyle().bigText(combinedBody))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setGroup("godwit-account-$accountID")
            .setContentIntent(pendingIntent)

        NotificationManagerCompat.from(appContext).notify(notificationId, builder.build())
    }
}
