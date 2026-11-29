package im.zoia.schedule

import im.zoia.api.ZoiaApiClient
import im.zoia.chat.ChatEvent
import im.zoia.chat.ChatManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

class ScheduleManager(
    private val apiClient: ZoiaApiClient,
    private val chatManager: ChatManager,
    private val scope: CoroutineScope
) {
    private val _events = MutableStateFlow<List<ScheduledEvent>>(emptyList())
    val events: StateFlow<List<ScheduledEvent>> = _events.asStateFlow()

    private val _birthdays = MutableStateFlow<List<PersonBirthday>>(emptyList())
    val birthdays: StateFlow<List<PersonBirthday>> = _birthdays.asStateFlow()

    private var eventsJob: Job? = null
    private var isStarted = false

    fun start() {
        if (isStarted) return
        isStarted = true
        refresh()
        eventsJob = scope.launch {
            chatManager.events.collect { event ->
                when (event) {
                    is ChatEvent.StreamConnected,
                    is ChatEvent.ScheduleUpdated,
                    is ChatEvent.AccountRenamed -> refresh()
                    else -> Unit
                }
            }
        }
    }

    fun stop() {
        isStarted = false
        eventsJob?.cancel()
        eventsJob = null
        _events.value = emptyList()
        _birthdays.value = emptyList()
    }

    fun refresh() {
        scope.launch {
            try {
                _events.value = apiClient.getSchedule()
            } catch (_: Exception) {}
            try {
                _birthdays.value = apiClient.getBirthdays()
            } catch (_: Exception) {}
        }
    }

    suspend fun createEvent(req: CreateOrUpdateEventRequest): Result<ScheduledEvent> {
        return try {
            val created = apiClient.createEvent(req)
            refresh()
            Result.success(created)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun updateEvent(id: String, req: CreateOrUpdateEventRequest): Result<ScheduledEvent> {
        return try {
            val updated = apiClient.updateEvent(id, req)
            _events.update { list -> list.map { if (it.id == id) updated else it } }
            Result.success(updated)
        } catch (e: Exception) {
            Result.failure(e)
        }
    }

    suspend fun deleteEvent(id: String): Boolean {
        return try {
            apiClient.deleteEvent(id)
            _events.update { list -> list.filterNot { it.id == id } }
            true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun rsvp(eventId: String, answer: String?): Boolean {
        return try {
            val updated = apiClient.rsvpEvent(eventId, answer)
            _events.update { list -> list.map { if (it.id == eventId) updated else it } }
            true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun sendBirthdayGreeting(accountId: String, greeting: String): Boolean {
        if (greeting !in BIRTHDAY_GREETINGS) return false
        return try {
            val dm = apiClient.openDirectChat(accountId)
            apiClient.sendChatMessage(dm.id, greeting)
            true
        } catch (_: Exception) {
            false
        }
    }
}
