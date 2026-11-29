package im.zoia.chat

import im.zoia.api.ZoiaApiClient
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.isActive
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Request
import java.io.BufferedReader
import java.io.InputStreamReader

class ChatSseClient(
    private val apiClient: ZoiaApiClient,
    private val json: Json = Json { ignoreUnknownKeys = true }
) {
    fun eventsFlow(): Flow<ChatEvent> = flow {
        var backoffMs = INITIAL_RETRY_MS
        while (currentCoroutineContext().isActive) {
            val serverUrl = apiClient.serverUrl
            if (serverUrl == null) {
                delay(3000)
                continue
            }

            val request = Request.Builder()
                .url("$serverUrl/api/chats/events")
                .header("Accept", "text/event-stream")
                .header("Cache-Control", "no-cache")
                .build()

            var call: okhttp3.Call? = null
            try {
                call = apiClient.sseHttpClient.newCall(request)
                val response = call.execute()
                if (!response.isSuccessful) {
                    response.close()
                    delay(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(MAX_RETRY_MS)
                    continue
                }

                val body = response.body
                if (body == null) {
                    response.close()
                    delay(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(MAX_RETRY_MS)
                    continue
                }

                backoffMs = INITIAL_RETRY_MS
                emit(ChatEvent.StreamConnected)

                val reader = BufferedReader(InputStreamReader(body.byteStream(), Charsets.UTF_8))
                var currentEvent = "message"
                val currentData = StringBuilder()

                while (currentCoroutineContext().isActive) {
                    val line = reader.readLine() ?: break
                    if (line.startsWith(":")) {
                        continue
                    }
                    if (line.isEmpty()) {
                        if (currentData.isNotEmpty()) {
                            parseChatSseEvent(currentEvent, currentData.toString(), json)?.let { event ->
                                emit(event)
                            }
                            currentData.setLength(0)
                        }
                        currentEvent = "message"
                        continue
                    }
                    if (line.startsWith("event:")) {
                        currentEvent = line.substringAfter("event:").trim()
                    } else if (line.startsWith("data:")) {
                        val d = line.substringAfter("data:").trimStart()
                        if (currentData.isNotEmpty()) currentData.append("\n")
                        currentData.append(d)
                    }
                }
                body.close()
                response.close()
            } catch (e: CancellationException) {
                call?.cancel()
                throw e
            } catch (_: Exception) {
                // Connection interrupted or network failure; retry with backoff
            }

            if (currentCoroutineContext().isActive) {
                delay(backoffMs)
                backoffMs = (backoffMs * 2).coerceAtMost(MAX_RETRY_MS)
            }
        }
    }.flowOn(Dispatchers.IO)

    companion object {
        private const val INITIAL_RETRY_MS = 1_500L
        private const val MAX_RETRY_MS = 15_000L
    }
}

private val defaultSseJson = Json { ignoreUnknownKeys = true }

internal fun parseChatSseEvent(
    event: String,
    data: String,
    json: Json = defaultSseJson
): ChatEvent? {
    return try {
        when (event) {
            "chats" -> ChatEvent.ChatsUpdated
            "people" -> ChatEvent.PeopleUpdated
            "schedule" -> ChatEvent.ScheduleUpdated
            "event_starting" -> ChatEvent.EventStarting(data)
            "renamed" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val accountId = obj["accountId"]?.jsonPrimitive?.content ?: return null
                val name = obj["name"]?.jsonPrimitive?.content ?: return null
                ChatEvent.AccountRenamed(accountId, name)
            }
            "presence" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val accountId = obj["accountId"]?.jsonPrimitive?.content ?: return null
                val status = obj["status"]?.jsonPrimitive?.content ?: return null
                ChatEvent.PresenceChanged(accountId, status)
            }
            "typing" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val chatId = obj["chatId"]?.jsonPrimitive?.content ?: return null
                val accountId = obj["accountId"]?.jsonPrimitive?.content ?: return null
                val name = obj["name"]?.jsonPrimitive?.content ?: return null
                ChatEvent.Typing(chatId, accountId, name)
            }
            "thread" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val chatId = obj["chatId"]?.jsonPrimitive?.content ?: return null
                val rootId = obj["rootId"]?.jsonPrimitive?.content ?: return null
                val threadElem = obj["thread"]
                val summary = if (threadElem != null && threadElem.toString() != "null") {
                    json.decodeFromJsonElement(ChatThreadSummary.serializer(), threadElem)
                } else null
                ChatEvent.ThreadUpdated(chatId, rootId, summary)
            }
            "message" -> {
                val parsed = json.decodeFromString<SendMessageResponse>(data)
                ChatEvent.NewMessage(parsed.message, parsed.author)
            }
            "edited" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val chatId = obj["chatId"]?.jsonPrimitive?.content ?: return null
                val msgElem = obj["message"] ?: return null
                val message = json.decodeFromJsonElement(ChatMessage.serializer(), msgElem)
                ChatEvent.MessageEdited(chatId, message)
            }
            "deleted" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val chatId = obj["chatId"]?.jsonPrimitive?.content ?: return null
                val messageId = obj["messageId"]?.jsonPrimitive?.content ?: return null
                ChatEvent.MessageDeleted(chatId, messageId)
            }
            "reaction" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val chatId = obj["chatId"]?.jsonPrimitive?.content ?: return null
                val messageId = obj["messageId"]?.jsonPrimitive?.content ?: return null
                val emoji = obj["emoji"]?.jsonPrimitive?.content ?: return null
                val accountId = obj["accountId"]?.jsonPrimitive?.content ?: return null
                val on = obj["on"]?.jsonPrimitive?.booleanOrNull ?: true
                val reactorElem = obj["reactor"]
                val reactor = if (reactorElem != null && reactorElem.toString() != "null") {
                    json.decodeFromJsonElement(ChatAuthor.serializer(), reactorElem)
                } else null
                ChatEvent.ReactionChanged(chatId, messageId, emoji, accountId, on, reactor)
            }
            "read" -> {
                val obj = json.parseToJsonElement(data).jsonObject
                val chatId = obj["chatId"]?.jsonPrimitive?.content ?: return null
                val accountId = obj["accountId"]?.jsonPrimitive?.content ?: return null
                val messageId = obj["messageId"]?.jsonPrimitive?.content ?: return null
                val readerElem = obj["reader"]
                val reader = if (readerElem != null && readerElem.toString() != "null") {
                    json.decodeFromJsonElement(ChatAuthor.serializer(), readerElem)
                } else null
                ChatEvent.MessageRead(chatId, accountId, messageId, reader)
            }
            else -> null
        }
    } catch (_: Exception) {
        null
    }
}
