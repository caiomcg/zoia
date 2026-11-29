package im.zoia.livekit

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

class BackgroundAudioService : Service() {

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
        promoteForeground(includeMicrophone = false)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val includeMic = intent?.getBooleanExtra(EXTRA_INCLUDE_MICROPHONE, false) == true
        promoteForeground(includeMicrophone = includeMic)
        return START_NOT_STICKY
    }

    private fun promoteForeground(includeMicrophone: Boolean) {
        val notification = buildNotification(includeMicrophone)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            val hasMicPerm = ContextCompat.checkSelfPermission(
                this,
                Manifest.permission.RECORD_AUDIO
            ) == PackageManager.PERMISSION_GRANTED
            val fgsType = if (includeMicrophone && hasMicPerm) {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK or
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
            } else {
                ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
            }
            startForeground(NOTIFICATION_ID, notification, fgsType)
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun buildNotification(includeMicrophone: Boolean): Notification {
        val text = if (includeMicrophone) {
            "Conectado em voz e transmissão"
        } else {
            "Reproduzindo áudio da transmissão"
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Zoia")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Transmissão de Áudio Zoia",
                NotificationManager.IMPORTANCE_LOW
            )
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(channel)
        }
    }

    companion object {
        private const val CHANNEL_ID = "zoia_audio_channel"
        private const val NOTIFICATION_ID = 1001
        private const val EXTRA_INCLUDE_MICROPHONE = "include_microphone"

        fun start(context: Context, includeMicrophone: Boolean = false) {
            val intent = Intent(context, BackgroundAudioService::class.java).apply {
                putExtra(EXTRA_INCLUDE_MICROPHONE, includeMicrophone)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                context.startForegroundService(intent)
            } else {
                context.startService(intent)
            }
        }

        fun stop(context: Context) {
            val intent = Intent(context, BackgroundAudioService::class.java)
            context.stopService(intent)
        }
    }
}
