package im.zoia.chat

import android.content.ContentResolver
import android.content.Context
import android.net.Uri
import android.util.Log
import im.zoia.api.ZoiaApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

class ChatManager(
    val apiClient: ZoiaApiClient,
    private val sseClient: ChatSseClient = ChatSseClient(apiClient),
    private val scope: CoroutineScope,
    context: Context? = null
) {
    private val prefs = context?.getSharedPreferences("zoia_chat_prefs", Context.MODE_PRIVATE)
    private val typingTracker = TypingTracker()

    private val _chats = MutableStateFlow<List<ChatChannel>>(emptyList())
    val chats: StateFlow<List<ChatChannel>> = _chats.asStateFlow()

    private val _directChats = MutableStateFlow<List<DirectChatInfo>>(emptyList())
    val directChats: StateFlow<List<DirectChatInfo>> = _directChats.asStateFlow()

    private val _silencedChatIds = MutableStateFlow<Set<String>>(
        prefs?.getStringSet("silenced_chats", emptySet())?.toSet() ?: emptySet()
    )
    val silencedChatIds: StateFlow<Set<String>> = _silencedChatIds.asStateFlow()

    private val _chatAvailable = MutableStateFlow(true)
    val chatAvailable: StateFlow<Boolean> = _chatAvailable.asStateFlow()

    private val _activeChatId = MutableStateFlow<String?>(null)
    val activeChatId: StateFlow<String?> = _activeChatId.asStateFlow()

    private val _messages = MutableStateFlow<List<ChatMessage>>(emptyList())
    val messages: StateFlow<List<ChatMessage>> = _messages.asStateFlow()

    private val _authors = MutableStateFlow<Map<String, ChatAuthor>>(emptyMap())
    val authors: StateFlow<Map<String, ChatAuthor>> = _authors.asStateFlow()

    private val _readers = MutableStateFlow<Map<String, String>>(emptyMap())
    val readers: StateFlow<Map<String, String>> = _readers.asStateFlow()

    private val _readWhenOpened = MutableStateFlow<String?>(null)
    val readWhenOpened: StateFlow<String?> = _readWhenOpened.asStateFlow()

    private val _people = MutableStateFlow<List<ChatPerson>>(emptyList())
    val people: StateFlow<List<ChatPerson>> = _people.asStateFlow()

    private val _chatCommands = MutableStateFlow<List<ChatCommand>>(emptyList())
    val chatCommands: StateFlow<List<ChatCommand>> = _chatCommands.asStateFlow()

    private val _replyingTo = MutableStateFlow<ChatMessage?>(null)
    val replyingTo: StateFlow<ChatMessage?> = _replyingTo.asStateFlow()

    private val _editingMessage = MutableStateFlow<ChatMessage?>(null)
    val editingMessage: StateFlow<ChatMessage?> = _editingMessage.asStateFlow()

    private val _hasMore = MutableStateFlow(false)
    val hasMore: StateFlow<Boolean> = _hasMore.asStateFlow()

    private val _isLoading = MutableStateFlow(false)
    val isLoading: StateFlow<Boolean> = _isLoading.asStateFlow()

    private val _isLoadingOlder = MutableStateFlow(false)
    val isLoadingOlder: StateFlow<Boolean> = _isLoadingOlder.asStateFlow()

    private val _typingUsers = MutableStateFlow<List<String>>(emptyList())
    val typingUsers: StateFlow<List<String>> = _typingUsers.asStateFlow()

    // Thread state (ADR 0048)
    private val _openThreadRootId = MutableStateFlow<String?>(null)
    val openThreadRootId: StateFlow<String?> = _openThreadRootId.asStateFlow()

    private val _threadRoot = MutableStateFlow<ChatMessage?>(null)
    val threadRoot: StateFlow<ChatMessage?> = _threadRoot.asStateFlow()

    private val _threadMessages = MutableStateFlow<List<ChatMessage>>(emptyList())
    val threadMessages: StateFlow<List<ChatMessage>> = _threadMessages.asStateFlow()

    private val _threadHasMore = MutableStateFlow(false)
    val threadHasMore: StateFlow<Boolean> = _threadHasMore.asStateFlow()

    private val _isThreadLoading = MutableStateFlow(false)
    val isThreadLoading: StateFlow<Boolean> = _isThreadLoading.asStateFlow()

    private val _isThreadLoadingOlder = MutableStateFlow(false)
    val isThreadLoadingOlder: StateFlow<Boolean> = _isThreadLoadingOlder.asStateFlow()

    val totalUnread: StateFlow<Int> = combine(_chats, _directChats, _silencedChatIds) { pub, dm, silenced ->
        val pubCount = pub.filter { it.id !in silenced }.sumOf { it.unread ?: 0 }
        val dmCount = dm.filter { it.id !in silenced }.sumOf { it.unread ?: 0 }
        pubCount + dmCount
    }.stateIn(scope, SharingStarted.Eagerly, 0)

    val totalMentions: StateFlow<Int> = combine(_chats, _directChats, _silencedChatIds) { pub, dm, silenced ->
        val pubMentions = pub.filter { it.id !in silenced }.sumOf { it.mentions ?: 0 }
        val dmMentions = dm.filter { it.id !in silenced }.sumOf { it.mentions ?: 0 }
        pubMentions + dmMentions
    }.stateIn(scope, SharingStarted.Eagerly, 0)

    private val _events = MutableSharedFlow<ChatEvent>(extraBufferCapacity = 64)
    val events: SharedFlow<ChatEvent> = _events.asSharedFlow()

    @Volatile
    var myAccountId: String = ""

    private var sseJob: Job? = null
    private var typingPruneJob: Job? = null

    fun start() {
        if (sseJob != null) return
        refreshChats()
        refreshPeople()
        sseJob = scope.launch {
            try {
                sseClient.eventsFlow().collect { event ->
                    _events.tryEmit(event)
                    handleChatEvent(event)
                }
            } catch (_: CancellationException) {
                // Stopped normally
            } catch (_: Exception) {
                // Stream error handled in sseClient
            }
        }
    }

    fun stop() {
        sseJob?.cancel()
        sseJob = null
        typingPruneJob?.cancel()
        typingPruneJob = null
        _chats.value = emptyList()
        _directChats.value = emptyList()
        _activeChatId.value = null
        _messages.value = emptyList()
        _replyingTo.value = null
        _editingMessage.value = null
        _typingUsers.value = typingTracker.clear()
        closeThread()
    }

    fun toggleSilenceChat(chatId: String) {
        val next = _silencedChatIds.value.let { current ->
            if (chatId in current) current - chatId else current + chatId
        }
        _silencedChatIds.value = next
        prefs?.edit()?.putStringSet("silenced_chats", next)?.apply()
    }

    fun refreshChats() {
        scope.launch {
            try {
                val resp = apiClient.getChats()
                _chatAvailable.value = resp.available
                _chats.value = resp.chats
                _directChats.value = resp.direct

                if (_activeChatId.value == null && resp.chats.isNotEmpty()) {
                    val defaultChat = resp.chats.firstOrNull { it.isDefault } ?: resp.chats.first()
                    selectChat(defaultChat.id)
                }
            } catch (_: Exception) {
                // Offline or not available
            }
        }
    }

    fun refreshPeople() {
        scope.launch {
            try {
                val found = apiClient.getChatPeople()
                _people.value = found
            } catch (_: Exception) {
                // Ignore
            }
        }
    }

    suspend fun openDirectChat(accountId: String): Boolean {
        return try {
            val direct = apiClient.openDirectChat(accountId)
            _directChats.update { list ->
                val filtered = list.filterNot { it.id == direct.id }
                listOf(direct) + filtered
            }
            selectChat(direct.id)
            true
        } catch (_: Exception) {
            false
        }
    }

    private fun reloadActiveChat(chatId: String) {
        scope.launch {
            try {
                val resp = apiClient.getChatMessages(chatId)
                val sorted = resp.messages.sortedWith(compareBy({ it.timestamp }, { it.id }))
                if (_activeChatId.value == chatId) {
                    _messages.value = sorted
                    _hasMore.value = resp.hasMore
                    _authors.update { it + resp.authors }
                    _readers.value = resp.readers
                }
            } catch (_: Exception) {
                // Ignore
            }
        }
    }

    fun selectChat(chatId: String) {
        if (_activeChatId.value == chatId && _messages.value.isNotEmpty()) return
        _activeChatId.value = chatId
        _replyingTo.value = null
        _editingMessage.value = null
        _messages.value = emptyList()
        _readWhenOpened.value = null
        _typingUsers.value = typingTracker.clear()
        closeThread()
        _isLoading.value = true

        if (!isDirectChatId(chatId)) {
            scope.launch {
                try {
                    _chatCommands.value = apiClient.getChatCommands(chatId)
                } catch (_: Exception) {
                    _chatCommands.value = emptyList()
                }
            }
        } else {
            _chatCommands.value = emptyList()
        }

        scope.launch {
            try {
                val resp = apiClient.getChatMessages(chatId)
                val sorted = resp.messages.sortedWith(compareBy({ it.timestamp }, { it.id }))
                if (_activeChatId.value == chatId) {
                    _messages.value = sorted
                    _hasMore.value = resp.hasMore
                    _authors.update { it + resp.authors }
                    _readers.value = resp.readers
                    _readWhenOpened.value = myAccountId.takeIf { it.isNotEmpty() }?.let { resp.readers[it] }

                    sorted.lastOrNull()?.let { newest ->
                        markRead(chatId, newest.id)
                    }
                }
            } catch (_: Exception) {
                // Ignore
            } finally {
                _isLoading.value = false
            }
        }
    }

    fun loadOlderMessages() {
        val chatId = _activeChatId.value ?: return
        if (!_hasMore.value || _isLoadingOlder.value || _messages.value.isEmpty()) return

        val oldestId = _messages.value.first().id
        _isLoadingOlder.value = true

        scope.launch {
            try {
                val resp = apiClient.getChatMessages(chatId, before = oldestId)
                val merged = (resp.messages + _messages.value)
                    .distinctBy { it.id }
                    .sortedWith(compareBy({ it.timestamp }, { it.id }))
                if (_activeChatId.value == chatId) {
                    _messages.value = merged
                    _hasMore.value = resp.hasMore
                    _authors.update { it + resp.authors }
                    _readers.update { it + resp.readers }
                }
            } catch (_: Exception) {
                // Ignore
            } finally {
                _isLoadingOlder.value = false
            }
        }
    }

    fun setReplyingTo(message: ChatMessage?) {
        _editingMessage.value = null
        _replyingTo.value = message
    }

    fun setEditingMessage(message: ChatMessage?) {
        _replyingTo.value = null
        _editingMessage.value = message
    }

    fun notifyTyping() {
        val chatId = _activeChatId.value ?: return
        if (typingTracker.shouldSendPing(chatId, System.currentTimeMillis())) {
            scope.launch { apiClient.sendTyping(chatId) }
        }
    }

    private fun mentionsIn(body: String, chatId: String): List<String> {
        val pool = if (isDirectChatId(chatId)) {
            val peerId = _directChats.value.find { it.id == chatId }?.peer?.id
            _people.value.filter { it.id == peerId || it.id == myAccountId }
        } else {
            _people.value
        }
        return pool.filter { body.contains("@${it.name}") }.map { it.id }
    }

    suspend fun sendMessage(body: String): Boolean {
        val chatId = _activeChatId.value ?: return false
        val trimmed = body.trim()
        if (trimmed.isEmpty()) return false

        val replyToId = _replyingTo.value?.id
        _replyingTo.value = null
        typingTracker.markSent(chatId)

        val mentions = mentionsIn(trimmed, chatId)

        return try {
            val resp = apiClient.sendChatMessage(chatId, trimmed, replyToId, mentions)
            resp.author?.let { author ->
                _authors.update { it + (resp.message.authorId to author) }
            }
            _messages.update { current ->
                if (current.any { it.id == resp.message.id }) current
                else (current + resp.message).sortedWith(compareBy({ it.timestamp }, { it.id }))
            }
            true
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            Log.e("ChatManager", "Failed to send message", e)
            false
        }
    }

    suspend fun sendMediaFromUri(
        contentResolver: ContentResolver,
        uri: Uri,
        fileName: String,
        mimeType: String,
        contentLength: Long = -1L,
        caption: String = ""
    ): Boolean {
        val chatId = _activeChatId.value ?: return false
        val replyToId = _replyingTo.value?.id
        _replyingTo.value = null

        val mentions = mentionsIn(caption, chatId)

        return try {
            val resp = apiClient.sendChatMediaFromUri(
                chatId = chatId,
                contentResolver = contentResolver,
                uri = uri,
                fileName = fileName,
                mimeType = mimeType,
                contentLength = contentLength,
                caption = caption,
                replyTo = replyToId,
                mentions = mentions
            )
            resp.author?.let { author ->
                _authors.update { it + (resp.message.authorId to author) }
            }
            _messages.update { current ->
                if (current.any { it.id == resp.message.id }) current
                else (current + resp.message).sortedWith(compareBy({ it.timestamp }, { it.id }))
            }
            true
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            Log.e("ChatManager", "Failed to send media stream", e)
            false
        }
    }

    suspend fun sendMedia(
        bytes: ByteArray,
        fileName: String,
        mimeType: String,
        caption: String = ""
    ): Boolean {
        val chatId = _activeChatId.value ?: return false
        val replyToId = _replyingTo.value?.id
        _replyingTo.value = null

        val mentions = mentionsIn(caption, chatId)

        return try {
            val resp = apiClient.sendChatMedia(
                chatId = chatId,
                bytes = bytes,
                fileName = fileName,
                mimeType = mimeType,
                caption = caption,
                replyTo = replyToId,
                mentions = mentions
            )
            resp.author?.let { author ->
                _authors.update { it + (resp.message.authorId to author) }
            }
            _messages.update { current ->
                if (current.any { it.id == resp.message.id }) current
                else (current + resp.message).sortedWith(compareBy({ it.timestamp }, { it.id }))
            }
            true
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            Log.e("ChatManager", "Failed to send media", e)
            false
        }
    }

    suspend fun toggleReaction(messageId: String, emoji: String, myAccountId: String) {
        val chatId = _activeChatId.value ?: return
        val msg = _messages.value.find { it.id == messageId } ?: return
        val currentlyOn = msg.reactions.any { it.emoji == emoji && it.accountIds.contains(myAccountId) }

        try {
            apiClient.reactChatMessage(chatId, messageId, emoji, on = !currentlyOn)
        } catch (_: Exception) {
            // Refused or failed
        }
    }

    suspend fun deleteMessage(messageId: String) {
        val chatId = _activeChatId.value ?: return
        try {
            apiClient.deleteChatMessage(chatId, messageId)
            removeMessageLocally(messageId)
        } catch (_: Exception) {
            // Failed
        }
    }

    suspend fun editMessage(messageId: String, newBody: String): Boolean {
        val chatId = _activeChatId.value ?: return false
        val mentions = mentionsIn(newBody, chatId)

        return try {
            val resp = apiClient.editChatMessage(chatId, messageId, newBody, mentions)
            _messages.update { list ->
                list.map { if (it.id == messageId) resp.message else it }
            }
            _editingMessage.value = null
            true
        } catch (_: Exception) {
            false
        }
    }

    // ---- Threads (ADR 0048) ----

    fun openThread(rootMessage: ChatMessage) {
        val chatId = _activeChatId.value ?: return
        val threadChatId = threadIdOf(chatId, rootMessage.id)
        _openThreadRootId.value = rootMessage.id
        _threadRoot.value = rootMessage
        _threadMessages.value = emptyList()
        _threadHasMore.value = false
        _isThreadLoading.value = true

        scope.launch {
            try {
                val resp = apiClient.getChatMessages(threadChatId)
                if (_openThreadRootId.value == rootMessage.id) {
                    val sorted = resp.messages.sortedWith(compareBy({ it.timestamp }, { it.id }))
                    _threadMessages.value = sorted
                    _threadHasMore.value = resp.hasMore
                    if (resp.root != null) _threadRoot.value = resp.root
                    _authors.update { it + resp.authors }
                }
            } catch (_: Exception) {
                // Ignore
            } finally {
                _isThreadLoading.value = false
            }
        }
    }

    fun closeThread() {
        _openThreadRootId.value = null
        _threadRoot.value = null
        _threadMessages.value = emptyList()
        _threadHasMore.value = false
        _isThreadLoading.value = false
    }

    fun loadOlderThreadMessages() {
        val chatId = _activeChatId.value ?: return
        val rootId = _openThreadRootId.value ?: return
        if (!_threadHasMore.value || _isThreadLoadingOlder.value || _threadMessages.value.isEmpty()) return

        val threadChatId = threadIdOf(chatId, rootId)
        val oldestId = _threadMessages.value.first().id
        _isThreadLoadingOlder.value = true

        scope.launch {
            try {
                val resp = apiClient.getChatMessages(threadChatId, before = oldestId)
                val merged = (resp.messages + _threadMessages.value)
                    .distinctBy { it.id }
                    .sortedWith(compareBy({ it.timestamp }, { it.id }))
                if (_openThreadRootId.value == rootId) {
                    _threadMessages.value = merged
                    _threadHasMore.value = resp.hasMore
                    _authors.update { it + resp.authors }
                }
            } catch (_: Exception) {
                // Ignore
            } finally {
                _isThreadLoadingOlder.value = false
            }
        }
    }

    suspend fun sendThreadMessage(body: String): Boolean {
        val chatId = _activeChatId.value ?: return false
        val rootId = _openThreadRootId.value ?: return false
        val trimmed = body.trim()
        if (trimmed.isEmpty()) return false

        val threadChatId = threadIdOf(chatId, rootId)
        val mentions = mentionsIn(trimmed, chatId)
        return try {
            val resp = apiClient.sendChatMessage(threadChatId, trimmed, null, mentions)
            resp.author?.let { author ->
                _authors.update { it + (resp.message.authorId to author) }
            }
            _threadMessages.update { current ->
                if (current.any { it.id == resp.message.id }) current
                else (current + resp.message).sortedWith(compareBy({ it.timestamp }, { it.id }))
            }
            true
        } catch (_: Exception) {
            false
        }
    }

    suspend fun deleteThreadMessage(messageId: String) {
        val chatId = _activeChatId.value ?: return
        val rootId = _openThreadRootId.value ?: return
        val threadChatId = threadIdOf(chatId, rootId)
        try {
            apiClient.deleteChatMessage(threadChatId, messageId)
            _threadMessages.update { list -> list.filterNot { it.id == messageId } }
        } catch (_: Exception) {}
    }

    suspend fun toggleThreadReaction(messageId: String, emoji: String, myAccountId: String) {
        val chatId = _activeChatId.value ?: return
        val rootId = _openThreadRootId.value ?: return
        val threadChatId = threadIdOf(chatId, rootId)
        val target = if (_threadRoot.value?.id == messageId) _threadRoot.value
        else _threadMessages.value.find { it.id == messageId }
        target ?: return
        val targetChat = if (messageId == rootId) chatId else threadChatId
        val currentlyOn = target.reactions.any { it.emoji == emoji && it.accountIds.contains(myAccountId) }
        try {
            apiClient.reactChatMessage(targetChat, messageId, emoji, on = !currentlyOn)
        } catch (_: Exception) {}
    }

    private fun markRead(chatId: String, messageId: String) {
        scope.launch {
            try {
                apiClient.markChatRead(chatId, messageId)
                _chats.update { list ->
                    list.map { if (it.id == chatId) it.copy(unread = 0, mentions = 0) else it }
                }
                _directChats.update { list ->
                    list.map { if (it.id == chatId) it.copy(unread = 0, mentions = 0) else it }
                }
            } catch (_: Exception) {
                // Ignore
            }
        }
    }

    private fun removeMessageLocally(messageId: String) {
        _messages.update { list ->
            list.filterNot { it.id == messageId }
                .map { msg ->
                    if (msg.replyTo?.id == messageId) {
                        msg.copy(replyTo = msg.replyTo.copy(snippet = null, deleted = true))
                    } else msg
                }
        }
        if (_openThreadRootId.value == messageId) {
            closeThread()
        }
    }

    private fun scheduleTypingPrune() {
        if (typingPruneJob?.isActive == true) return
        typingPruneJob = scope.launch {
            while (isActive) {
                delay(1_000)
                val current = typingTracker.currentNames(System.currentTimeMillis())
                _typingUsers.value = current
                if (current.isEmpty()) break
            }
        }
    }

    private fun handleChatEvent(event: ChatEvent) {
        when (event) {
            is ChatEvent.StreamConnected -> {
                refreshChats()
                refreshPeople()
                _activeChatId.value?.let { reloadActiveChat(it) }
            }
            is ChatEvent.ChatsUpdated -> refreshChats()
            is ChatEvent.PeopleUpdated -> refreshPeople()
            is ChatEvent.AccountRenamed -> {
                _people.update { list ->
                    list.map { if (it.id == event.accountId) it.copy(name = event.name) else it }
                }
                _directChats.update { list ->
                    list.map {
                        if (it.peer.id == event.accountId) it.copy(peer = it.peer.copy(name = event.name))
                        else it
                    }
                }
                _authors.update { map ->
                    val existing = map[event.accountId]
                    if (existing != null) map + (event.accountId to existing.copy(name = event.name)) else map
                }
            }
            is ChatEvent.Typing -> {
                if (event.chatId == _activeChatId.value && event.accountId != myAccountId) {
                    _typingUsers.value = typingTracker.onTyping(event.accountId, event.name, System.currentTimeMillis())
                    scheduleTypingPrune()
                }
            }
            is ChatEvent.ScheduleUpdated,
            is ChatEvent.PresenceChanged,
            is ChatEvent.EventStarting -> Unit
            is ChatEvent.ThreadUpdated -> {
                if (event.chatId == _activeChatId.value) {
                    _messages.update { list ->
                        list.map { if (it.id == event.rootId) it.copy(thread = event.thread) else it }
                    }
                }
            }
            is ChatEvent.NewMessage -> {
                event.author?.let { author ->
                    _authors.update { it + (event.message.authorId to author) }
                }
                val activeId = _activeChatId.value
                val openThreadId = if (activeId != null && _openThreadRootId.value != null) {
                    threadIdOf(activeId, _openThreadRootId.value!!)
                } else null

                if (event.message.chatId == openThreadId) {
                    _threadMessages.update { current ->
                        if (current.any { it.id == event.message.id }) current
                        else (current + event.message).sortedWith(compareBy({ it.timestamp }, { it.id }))
                    }
                    return
                }

                // Thread replies don't go into main chat unread counts unless handled above
                if (event.message.chatId.contains('~')) return

                if (isDirectChatId(event.message.chatId) && _directChats.value.none { it.id == event.message.chatId }) {
                    refreshChats()
                }

                if (event.message.chatId == activeId) {
                    _typingUsers.value = typingTracker.onMessageFrom(event.message.authorId, System.currentTimeMillis())
                    _messages.update { current ->
                        if (current.any { it.id == event.message.id }) current
                        else (current + event.message).sortedWith(compareBy({ it.timestamp }, { it.id }))
                    }
                    markRead(event.message.chatId, event.message.id)
                } else if (event.message.authorId != myAccountId) {
                    val mentionedMe = myAccountId.isNotEmpty() && event.message.mentions.any { it.id == myAccountId }
                    _chats.update { list ->
                        list.map { chat ->
                            if (chat.id == event.message.chatId) {
                                chat.copy(
                                    unread = (chat.unread ?: 0) + 1,
                                    mentions = if (mentionedMe) (chat.mentions ?: 0) + 1 else chat.mentions
                                )
                            } else chat
                        }
                    }
                    _directChats.update { list ->
                        list.map { dm ->
                            if (dm.id == event.message.chatId) {
                                dm.copy(
                                    unread = (dm.unread ?: 0) + 1,
                                    mentions = if (mentionedMe) (dm.mentions ?: 0) + 1 else dm.mentions
                                )
                            } else dm
                        }
                    }
                }
            }
            is ChatEvent.MessageEdited -> {
                val activeId = _activeChatId.value
                val openThreadId = if (activeId != null && _openThreadRootId.value != null) {
                    threadIdOf(activeId, _openThreadRootId.value!!)
                } else null
                if (event.chatId == activeId) {
                    _messages.update { list ->
                        list.map { if (it.id == event.message.id) event.message else it }
                    }
                    if (_threadRoot.value?.id == event.message.id) {
                        _threadRoot.value = event.message
                    }
                } else if (event.chatId == openThreadId) {
                    _threadMessages.update { list ->
                        list.map { if (it.id == event.message.id) event.message else it }
                    }
                }
            }
            is ChatEvent.MessageDeleted -> {
                val activeId = _activeChatId.value
                val openThreadId = if (activeId != null && _openThreadRootId.value != null) {
                    threadIdOf(activeId, _openThreadRootId.value!!)
                } else null
                if (event.chatId == activeId) {
                    removeMessageLocally(event.messageId)
                } else if (event.chatId == openThreadId) {
                    _threadMessages.update { list -> list.filterNot { it.id == event.messageId } }
                }
            }
            is ChatEvent.ReactionChanged -> {
                event.reactor?.let { reactor ->
                    _authors.update { it + (event.accountId to reactor) }
                }
                val activeId = _activeChatId.value
                val openThreadId = if (activeId != null && _openThreadRootId.value != null) {
                    threadIdOf(activeId, _openThreadRootId.value!!)
                } else null

                if (event.chatId == activeId) {
                    _messages.update { list -> applyReactionToList(list, event) }
                    if (_threadRoot.value?.id == event.messageId) {
                        _threadRoot.value = _threadRoot.value?.let { applyReactionToMessage(it, event) }
                    }
                } else if (event.chatId == openThreadId) {
                    _threadMessages.update { list -> applyReactionToList(list, event) }
                }
            }
            is ChatEvent.MessageRead -> {
                event.reader?.let { reader ->
                    _authors.update { it + (event.accountId to reader) }
                }
                if (event.chatId == _activeChatId.value) {
                    _readers.update { it + (event.accountId to event.messageId) }
                }
            }
        }
    }

    private fun applyReactionToList(list: List<ChatMessage>, event: ChatEvent.ReactionChanged): List<ChatMessage> {
        return list.map { msg ->
            if (msg.id != event.messageId) msg else applyReactionToMessage(msg, event)
        }
    }

    private fun applyReactionToMessage(msg: ChatMessage, event: ChatEvent.ReactionChanged): ChatMessage {
        val updatedReactions = msg.reactions.map { rx ->
            if (rx.emoji == event.emoji) {
                val ids = if (event.on) {
                    if (rx.accountIds.contains(event.accountId)) rx.accountIds else rx.accountIds + event.accountId
                } else {
                    rx.accountIds - event.accountId
                }
                rx.copy(accountIds = ids)
            } else rx
        }.filter { it.accountIds.isNotEmpty() }.toMutableList()

        if (event.on && updatedReactions.none { it.emoji == event.emoji }) {
            updatedReactions.add(ChatReaction(event.emoji, listOf(event.accountId)))
        }
        return msg.copy(reactions = updatedReactions)
    }
}
