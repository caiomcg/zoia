package im.zoia

import android.app.Application
import android.os.Build
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner
import coil.ImageLoader
import coil.ImageLoaderFactory
import coil.decode.ImageDecoderDecoder
import coil.disk.DiskCache
import coil.memory.MemoryCache
import im.zoia.api.ZoiaApiClient
import im.zoia.auth.CredentialStore
import im.zoia.auth.SessionManager
import im.zoia.chat.ChatManager
import im.zoia.livekit.LiveKitRoomManager
import im.zoia.notifications.NotificationCenter
import im.zoia.presence.PresenceManager
import im.zoia.schedule.ScheduleManager
import im.zoia.soundboard.SoundboardManager
import im.zoia.update.UpdateManager
import io.livekit.android.LiveKit
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob

class ZoiaApp : Application(), ImageLoaderFactory {
    val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    lateinit var credentialStore: CredentialStore private set
    lateinit var apiClient: ZoiaApiClient private set
    lateinit var sessionManager: SessionManager private set
    lateinit var roomManager: LiveKitRoomManager private set
    lateinit var soundboardManager: SoundboardManager private set
    lateinit var chatManager: ChatManager private set
    lateinit var presenceManager: PresenceManager private set
    lateinit var scheduleManager: ScheduleManager private set
    lateinit var notificationCenter: NotificationCenter private set
    lateinit var updateManager: UpdateManager private set

    override fun onCreate() {
        super.onCreate()
        instance = this

        LiveKit.init(this)

        credentialStore = CredentialStore(this)
        apiClient = ZoiaApiClient(credentialStore)
        sessionManager = SessionManager(apiClient, credentialStore)
        soundboardManager = SoundboardManager(this, apiClient.httpClient, appScope)
        roomManager = LiveKitRoomManager(this, apiClient, soundboardManager)
        chatManager = ChatManager(apiClient = apiClient, scope = appScope, context = this)
        presenceManager = PresenceManager(apiClient = apiClient, chatManager = chatManager, scope = appScope)
        scheduleManager = ScheduleManager(apiClient = apiClient, chatManager = chatManager, scope = appScope)
        notificationCenter = NotificationCenter(
            context = this,
            chatManager = chatManager,
            roomManager = roomManager,
            scope = appScope
        )
        updateManager = UpdateManager(this, apiClient.httpClient)

        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStart(owner: LifecycleOwner) {
                roomManager.setAppBackgrounded(false)
                notificationCenter.isAppInForeground = true
                presenceManager.reportIdle(false)
            }

            override fun onStop(owner: LifecycleOwner) {
                roomManager.setAppBackgrounded(true)
                notificationCenter.isAppInForeground = false
                presenceManager.reportIdle(true)
            }
        })
    }

    override fun newImageLoader(): ImageLoader {
        return ImageLoader.Builder(this)
            .okHttpClient(apiClient.httpClient)
            .components {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    add(ImageDecoderDecoder.Factory())
                }
            }
            .memoryCache {
                MemoryCache.Builder(this)
                    .maxSizePercent(0.20)
                    .build()
            }
            .diskCache {
                DiskCache.Builder()
                    .directory(cacheDir.resolve("image_cache"))
                    .maxSizeBytes(100L * 1024 * 1024)
                    .build()
            }
            .crossfade(true)
            .build()
    }

    companion object {
        lateinit var instance: ZoiaApp private set
    }
}
