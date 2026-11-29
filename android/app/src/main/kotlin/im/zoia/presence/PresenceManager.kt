package im.zoia.presence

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

class PresenceManager(
    private val apiClient: ZoiaApiClient,
    private val chatManager: ChatManager,
    private val scope: CoroutineScope
) {
    private val _chosenStatus = MutableStateFlow("online")
    val chosenStatus: StateFlow<String> = _chosenStatus.asStateFlow()

    private val _peoplePresence = MutableStateFlow<Map<String, String>>(emptyMap())
    val peoplePresence: StateFlow<Map<String, String>> = _peoplePresence.asStateFlow()

    private var eventsJob: Job? = null
    private var isStarted = false

    fun start() {
        if (isStarted) return
        isStarted = true
        refresh()
        eventsJob = scope.launch {
            chatManager.events.collect { event ->
                when (event) {
                    is ChatEvent.StreamConnected -> refresh()
                    is ChatEvent.PresenceChanged -> {
                        _peoplePresence.update { current ->
                            if (event.status == "offline") current - event.accountId
                            else current + (event.accountId to event.status)
                        }
                    }
                    else -> Unit
                }
            }
        }
    }

    fun stop() {
        isStarted = false
        eventsJob?.cancel()
        eventsJob = null
        _peoplePresence.value = emptyMap()
        _chosenStatus.value = "online"
    }

    fun refresh() {
        scope.launch {
            try {
                val res = apiClient.getPresence()
                _chosenStatus.value = res.status
                _peoplePresence.value = res.people
            } catch (_: Exception) {}
        }
    }

    fun setStatus(status: String) {
        val prev = _chosenStatus.value
        _chosenStatus.value = status
        scope.launch {
            try {
                val res = apiClient.setPresence(status)
                _chosenStatus.value = res.status
            } catch (_: Exception) {
                _chosenStatus.value = prev
            }
        }
    }

    fun reportIdle(idle: Boolean) {
        if (!isStarted) return
        scope.launch {
            apiClient.reportIdle(idle)
        }
    }
}
