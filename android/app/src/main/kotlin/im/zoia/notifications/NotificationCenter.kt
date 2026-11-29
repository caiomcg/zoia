package im.zoia.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationChannelGroup
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import im.zoia.MainActivity
import im.zoia.R
import im.zoia.chat.ChatEvent
import im.zoia.chat.ChatManager
import im.zoia.chat.isDirectChatId
import im.zoia.livekit.LiveKitRoomManager
import im.zoia.schedule.EventResponse
import im.zoia.schedule.ScheduledEvent
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import java.time.LocalDate
import java.util.UUID

sealed class ZoiaNotification(
    val id: String,
    val title: String,
    val body: String,
    val createdAtMs: Long,
    val isRead: Boolean = false
) {
    class Mention(
        id: String,
        val chatId: String,
        title: String,
        body: String,
        createdAtMs: Long,
        isRead: Boolean = false
    ) : ZoiaNotification(id, title, body, createdAtMs, isRead)

    class EventAlert(
        id: String,
        val event: ScheduledEvent,
        title: String,
        body: String,
        createdAtMs: Long,
        isRead: Boolean = false
    ) : ZoiaNotification(id, title, body, createdAtMs, isRead)

    class BirthdayAlert(
        id: String,
        val subjectId: String,
        val subjectName: String,
        val isOwnBirthday: Boolean,
        val congratulated: Boolean = false,
        title: String,
        body: String,
        createdAtMs: Long,
        isRead: Boolean = false
    ) : ZoiaNotification(id, title, body, createdAtMs, isRead)

    class SystemAlert(
        id: String,
        val isError: Boolean,
        title: String,
        body: String,
        createdAtMs: Long,
        isRead: Boolean = false
    ) : ZoiaNotification(id, title, body, createdAtMs, isRead)
}

data class SystemNotificationStatus(
    val appEnabled: Boolean = true,
    val hasPostPermission: Boolean = true,
    val dmEnabled: Boolean = true,
    val mentionsEnabled: Boolean = true,
    val chatMessagesEnabled: Boolean = true,
    val eventsEnabled: Boolean = true,
    val alertsEnabled: Boolean = true
)

internal enum class MessageAlertKind { NONE, DM, MENTION, CHAT_MESSAGE }

internal data class MessageNotificationDecision(
    val kind: MessageAlertKind,
    val recordInBell: Boolean,
    val postOsNotification: Boolean
)

internal fun decideMessageNotification(
    isOwnMessage: Boolean,
    hasAccountId: Boolean,
    isChatSilenced: Boolean,
    isDm: Boolean,
    mentionedMe: Boolean,
    isViewingThisChat: Boolean,
    isAppInForeground: Boolean,
    dmEnabled: Boolean,
    mentionsEnabled: Boolean,
    chatMessagesEnabled: Boolean,
    notifyInForeground: Boolean
): MessageNotificationDecision {
    if (!hasAccountId || isOwnMessage || isChatSilenced || isViewingThisChat) {
        return MessageNotificationDecision(MessageAlertKind.NONE, recordInBell = false, postOsNotification = false)
    }

    val kind = when {
        isDm -> MessageAlertKind.DM
        mentionedMe -> MessageAlertKind.MENTION
        else -> MessageAlertKind.CHAT_MESSAGE
    }

    val categoryEnabled = when (kind) {
        MessageAlertKind.DM -> dmEnabled
        MessageAlertKind.MENTION -> mentionsEnabled
        MessageAlertKind.CHAT_MESSAGE -> chatMessagesEnabled
        MessageAlertKind.NONE -> false
    }

    val recordInBell = (kind == MessageAlertKind.DM || kind == MessageAlertKind.MENTION)
    val canPostInCurrentAppState = !isAppInForeground || notifyInForeground
    return MessageNotificationDecision(
        kind = kind,
        recordInBell = recordInBell,
        postOsNotification = categoryEnabled && canPostInCurrentAppState
    )
}

class NotificationCenter(
    private val context: Context,
    private val chatManager: ChatManager,
    private val roomManager: LiveKitRoomManager,
    private val scope: CoroutineScope
) {
    private val prefs = context.getSharedPreferences("zoia_notifications", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }

    private val _notifications = MutableStateFlow<List<ZoiaNotification>>(emptyList())
    val notifications: StateFlow<List<ZoiaNotification>> = _notifications.asStateFlow()

    private val _unreadCount = MutableStateFlow(0)
    val unreadCount: StateFlow<Int> = _unreadCount.asStateFlow()

    private val _showBirthdayConfetti = MutableStateFlow(false)
    val showBirthdayConfetti: StateFlow<Boolean> = _showBirthdayConfetti.asStateFlow()

    private val _dmEnabled = MutableStateFlow(prefs.getBoolean("pref_dm_enabled", true))
    val dmEnabled: StateFlow<Boolean> = _dmEnabled.asStateFlow()

    private val _muteMentions = MutableStateFlow(prefs.getBoolean("mute_mentions", false))
    val muteMentions: StateFlow<Boolean> = _muteMentions.asStateFlow()

    private val _chatMessagesEnabled = MutableStateFlow(prefs.getBoolean("pref_chat_messages", true))
    val chatMessagesEnabled: StateFlow<Boolean> = _chatMessagesEnabled.asStateFlow()

    private val _muteEvents = MutableStateFlow(prefs.getBoolean("mute_events", false))
    val muteEvents: StateFlow<Boolean> = _muteEvents.asStateFlow()

    private val _notifyInForeground = MutableStateFlow(prefs.getBoolean("pref_notify_foreground", true))
    val notifyInForeground: StateFlow<Boolean> = _notifyInForeground.asStateFlow()

    private val _systemStatus = MutableStateFlow(SystemNotificationStatus())
    val systemStatus: StateFlow<SystemNotificationStatus> = _systemStatus.asStateFlow()

    private val _pendingOpenChatId = MutableStateFlow<String?>(null)
    val pendingOpenChatId: StateFlow<String?> = _pendingOpenChatId.asStateFlow()

    private val _pendingJoinChannelId = MutableStateFlow<String?>(null)
    val pendingJoinChannelId: StateFlow<String?> = _pendingJoinChannelId.asStateFlow()

    var isAppInForeground: Boolean = true
    var isChatUiVisible: Boolean = false
    var myAccountId: String = ""

    private var chatEventsJob: Job? = null
    private var roomAlertJob: Job? = null
    private var started = false

    init {
        createChannels()
        refreshSystemStatus()
    }

    fun start() {
        if (started) return
        started = true
        refreshSystemStatus()
        chatEventsJob = scope.launch {
            chatManager.events.collect { event ->
                when (event) {
                    is ChatEvent.NewMessage -> handleNewMessage(event)
                    is ChatEvent.EventStarting -> handleEventStarting(event.eventJson)
                    else -> Unit
                }
            }
        }
        roomAlertJob = scope.launch {
            roomManager.roomAlert.collect { alert ->
                if (alert != null) {
                    pushNotification(
                        ZoiaNotification.SystemAlert(
                            id = UUID.randomUUID().toString(),
                            isError = alert.isError,
                            title = if (alert.isError) "Aviso do canal" else "Canal atualizado",
                            body = alert.message,
                            createdAtMs = System.currentTimeMillis()
                        ),
                        notifyOs = !isAppInForeground,
                        channelId = CHANNEL_ALERTS
                    )
                }
            }
        }
    }

    fun stop() {
        started = false
        chatEventsJob?.cancel()
        chatEventsJob = null
        roomAlertJob?.cancel()
        roomAlertJob = null
        _notifications.value = emptyList()
        _unreadCount.value = 0
    }

    fun refreshSystemStatus() {
        val compat = NotificationManagerCompat.from(context)
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val appEnabled = compat.areNotificationsEnabled()
        val hasPerm = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else {
            true
        }

        fun channelOn(id: String): Boolean {
            if (!appEnabled || !hasPerm) return false
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val ch = manager.getNotificationChannel(id)
                ch == null || ch.importance != NotificationManager.IMPORTANCE_NONE
            } else {
                true
            }
        }

        _systemStatus.value = SystemNotificationStatus(
            appEnabled = appEnabled,
            hasPostPermission = hasPerm,
            dmEnabled = channelOn(CHANNEL_DM),
            mentionsEnabled = channelOn(CHANNEL_MENTIONS),
            chatMessagesEnabled = channelOn(CHANNEL_CHAT),
            eventsEnabled = channelOn(CHANNEL_EVENTS),
            alertsEnabled = channelOn(CHANNEL_ALERTS)
        )
    }

    fun setDmEnabled(enabled: Boolean) {
        _dmEnabled.value = enabled
        prefs.edit().putBoolean("pref_dm_enabled", enabled).apply()
    }

    fun setMuteMentions(mute: Boolean) {
        _muteMentions.value = mute
        prefs.edit().putBoolean("mute_mentions", mute).apply()
    }

    fun setChatMessagesEnabled(enabled: Boolean) {
        _chatMessagesEnabled.value = enabled
        prefs.edit().putBoolean("pref_chat_messages", enabled).apply()
    }

    fun setMuteEvents(mute: Boolean) {
        _muteEvents.value = mute
        prefs.edit().putBoolean("mute_events", mute).apply()
    }

    fun setNotifyInForeground(enabled: Boolean) {
        _notifyInForeground.value = enabled
        prefs.edit().putBoolean("pref_notify_foreground", enabled).apply()
    }

    fun requestOpenChat(chatId: String) {
        _pendingOpenChatId.value = chatId
    }

    fun consumePendingOpenChat(): String? {
        val id = _pendingOpenChatId.value
        _pendingOpenChatId.value = null
        return id
    }

    fun requestJoinChannel(channelId: String) {
        _pendingJoinChannelId.value = channelId
    }

    fun consumePendingJoinChannel(): String? {
        val id = _pendingJoinChannelId.value
        _pendingJoinChannelId.value = null
        return id
    }

    fun sendTestNotification(): Boolean {
        refreshSystemStatus()
        val status = _systemStatus.value
        if (!status.hasPostPermission || !status.appEnabled) return false
        val testItem = ZoiaNotification.SystemAlert(
            id = "test_${System.currentTimeMillis()}",
            isError = false,
            title = "Notificações Zoia ativas",
            body = "Seus alertas de mensagens, DMs e eventos estão funcionando neste aparelho.",
            createdAtMs = System.currentTimeMillis()
        )
        return showAndroidNotification(testItem, CHANNEL_MENTIONS)
    }

    fun dismissConfetti() {
        _showBirthdayConfetti.value = false
    }

    fun markAllRead() {
        _notifications.update { list ->
            list.map { item ->
                when (item) {
                    is ZoiaNotification.Mention -> ZoiaNotification.Mention(item.id, item.chatId, item.title, item.body, item.createdAtMs, true)
                    is ZoiaNotification.EventAlert -> ZoiaNotification.EventAlert(item.id, item.event, item.title, item.body, item.createdAtMs, true)
                    is ZoiaNotification.BirthdayAlert -> ZoiaNotification.BirthdayAlert(item.id, item.subjectId, item.subjectName, item.isOwnBirthday, item.congratulated, item.title, item.body, item.createdAtMs, true)
                    is ZoiaNotification.SystemAlert -> ZoiaNotification.SystemAlert(item.id, item.isError, item.title, item.body, item.createdAtMs, true)
                }
            }
        }
        _unreadCount.value = 0
    }

    fun markCongratulated(subjectId: String) {
        val key = "greeted_${LocalDate.now()}_$subjectId"
        prefs.edit().putBoolean(key, true).apply()
        _notifications.update { list ->
            list.map { item ->
                if (item is ZoiaNotification.BirthdayAlert && item.subjectId == subjectId) {
                    ZoiaNotification.BirthdayAlert(
                        id = item.id,
                        subjectId = item.subjectId,
                        subjectName = item.subjectName,
                        isOwnBirthday = item.isOwnBirthday,
                        congratulated = true,
                        title = item.title,
                        body = item.body,
                        createdAtMs = item.createdAtMs,
                        isRead = item.isRead
                    )
                } else item
            }
        }
    }

    fun clearAll() {
        _notifications.value = emptyList()
        _unreadCount.value = 0
    }

    private fun handleNewMessage(event: ChatEvent.NewMessage) {
        val msg = event.message
        val isDm = isDirectChatId(msg.chatId)
        val mentionedMe = myAccountId.isNotEmpty() && msg.mentions.any { it.id == myAccountId }
        val isViewingThisChat = isAppInForeground && isChatUiVisible && chatManager.activeChatId.value == msg.chatId

        val decision = decideMessageNotification(
            isOwnMessage = msg.authorId == myAccountId,
            hasAccountId = myAccountId.isNotEmpty(),
            isChatSilenced = msg.chatId in chatManager.silencedChatIds.value,
            isDm = isDm,
            mentionedMe = mentionedMe,
            isViewingThisChat = isViewingThisChat,
            isAppInForeground = isAppInForeground,
            dmEnabled = _dmEnabled.value,
            mentionsEnabled = !_muteMentions.value,
            chatMessagesEnabled = _chatMessagesEnabled.value,
            notifyInForeground = _notifyInForeground.value
        )
        if (decision.kind == MessageAlertKind.NONE) return

        val authorName = event.author?.name ?: "Alguém"
        val chatName = chatManager.chats.value.find { it.id == msg.chatId }?.name
        val title = when (decision.kind) {
            MessageAlertKind.DM -> "DM de $authorName"
            MessageAlertKind.MENTION -> if (chatName != null) "$authorName mencionou você em #$chatName" else "$authorName mencionou você"
            MessageAlertKind.CHAT_MESSAGE -> if (chatName != null) "#$chatName • $authorName" else authorName
            MessageAlertKind.NONE -> return
        }
        val body = msg.body.ifBlank { "Enviou uma mídia" }
        val channelId = when (decision.kind) {
            MessageAlertKind.DM -> CHANNEL_DM
            MessageAlertKind.MENTION -> CHANNEL_MENTIONS
            MessageAlertKind.CHAT_MESSAGE -> CHANNEL_CHAT
            MessageAlertKind.NONE -> CHANNEL_CHAT
        }
        val notif = ZoiaNotification.Mention(
            id = "msg_${msg.id}",
            chatId = msg.chatId,
            title = title,
            body = body,
            createdAtMs = System.currentTimeMillis()
        )
        if (decision.recordInBell) {
            pushNotification(notif, notifyOs = decision.postOsNotification, channelId = channelId)
        } else if (decision.postOsNotification) {
            showAndroidNotification(notif, channelId)
        }
    }

    private fun handleEventStarting(rawJson: String) {
        try {
            val event = json.decodeFromString<EventResponse>(rawJson).event
            val notifyOs = !_muteEvents.value && (!isAppInForeground || _notifyInForeground.value)
            if (event.kind == "birthday") {
                val subjectId = event.subjectId ?: return
                val subjectName = event.subjectName ?: "Alguém"
                val isOwn = subjectId == myAccountId
                val alreadyGreeted = prefs.getBoolean("greeted_${LocalDate.now()}_$subjectId", false)
                _showBirthdayConfetti.value = true
                pushNotification(
                    ZoiaNotification.BirthdayAlert(
                        id = "bday_${event.id}",
                        subjectId = subjectId,
                        subjectName = subjectName,
                        isOwnBirthday = isOwn,
                        congratulated = alreadyGreeted,
                        title = if (isOwn) "Feliz aniversário!" else "Aniversário de $subjectName",
                        body = if (isOwn) "Hoje é o seu dia! A galera está comemorando." else "Mande os parabéns para $subjectName!",
                        createdAtMs = System.currentTimeMillis()
                    ),
                    notifyOs = notifyOs,
                    channelId = CHANNEL_EVENTS
                )
            } else {
                pushNotification(
                    ZoiaNotification.EventAlert(
                        id = "evt_${event.id}",
                        event = event,
                        title = "Evento começando: ${event.title}",
                        body = event.description ?: "O evento agendado começou agora.",
                        createdAtMs = System.currentTimeMillis()
                    ),
                    notifyOs = notifyOs,
                    channelId = CHANNEL_EVENTS
                )
            }
        } catch (_: Exception) {}
    }

    private fun pushNotification(item: ZoiaNotification, notifyOs: Boolean, channelId: String) {
        _notifications.update { current ->
            val filtered = current.filterNot { it.id == item.id }
            (listOf(item) + filtered).take(50)
        }
        _unreadCount.value = _notifications.value.count { !it.isRead }
        if (notifyOs) {
            showAndroidNotification(item, channelId)
        }
    }

    private fun showAndroidNotification(item: ZoiaNotification, channelId: String): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) return false
        }
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            when (item) {
                is ZoiaNotification.Mention -> putExtra(EXTRA_CHAT_ID, item.chatId)
                is ZoiaNotification.EventAlert -> item.event.channelId?.let { putExtra(EXTRA_CHANNEL_ID, it) }
                else -> Unit
            }
        }
        val pending = PendingIntent.getActivity(
            context,
            item.id.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val priority = if (channelId == CHANNEL_DM || channelId == CHANNEL_MENTIONS) {
            NotificationCompat.PRIORITY_HIGH
        } else {
            NotificationCompat.PRIORITY_DEFAULT
        }

        val notif = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_notif_zoia)
            .setContentTitle(item.title)
            .setContentText(item.body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(item.body))
            .setAutoCancel(true)
            .setContentIntent(pending)
            .setPriority(priority)
            .setCategory(
                if (channelId == CHANNEL_DM || channelId == CHANNEL_MENTIONS) {
                    NotificationCompat.CATEGORY_MESSAGE
                } else {
                    NotificationCompat.CATEGORY_EVENT
                }
            )
            .build()

        manager.notify(item.id.hashCode(), notif)
        return true
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannelGroup(NotificationChannelGroup(GROUP_ID, "Zoia"))

            val channels = listOf(
                NotificationChannel(CHANNEL_DM, "Mensagens Diretas (DMs)", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Alertas imediatos quando alguém enviar uma mensagem direta."
                    group = GROUP_ID
                    enableVibration(true)
                },
                NotificationChannel(CHANNEL_MENTIONS, "Menções (@você)", NotificationManager.IMPORTANCE_HIGH).apply {
                    description = "Alertas quando alguém mencionar você em um canal de texto."
                    group = GROUP_ID
                    enableVibration(true)
                },
                NotificationChannel(CHANNEL_CHAT, "Mensagens de Chat", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Novas mensagens em canais não silenciados enquanto o chat está fechado."
                    group = GROUP_ID
                },
                NotificationChannel(CHANNEL_EVENTS, "Eventos e Aniversários", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Lembretes de eventos agendados começando e aniversários."
                    group = GROUP_ID
                },
                NotificationChannel(CHANNEL_ALERTS, "Avisos do Canal", NotificationManager.IMPORTANCE_DEFAULT).apply {
                    description = "Avisos do servidor, movimentações e status da sala."
                    group = GROUP_ID
                }
            )
            channels.forEach { manager.createNotificationChannel(it) }
        }
    }

    companion object {
        const val GROUP_ID = "zoia_group"
        const val CHANNEL_DM = "zoia_dm"
        const val CHANNEL_MENTIONS = "zoia_mentions"
        const val CHANNEL_CHAT = "zoia_chat_messages"
        const val CHANNEL_EVENTS = "zoia_events"
        const val CHANNEL_ALERTS = "zoia_alerts"

        const val EXTRA_CHAT_ID = "extra_open_chat_id"
        const val EXTRA_CHANNEL_ID = "extra_join_channel_id"
    }
}
