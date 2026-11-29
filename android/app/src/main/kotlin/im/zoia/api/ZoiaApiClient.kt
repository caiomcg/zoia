package im.zoia.api

import android.content.ContentResolver
import android.net.Uri
import im.zoia.auth.CredentialStore
import im.zoia.chat.*
import im.zoia.schedule.*
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.MediaType
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import okio.source
import java.io.IOException
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.TimeUnit

@Serializable
data class SignupRequest(val email: String, val password: String)

@Serializable
data class SignupResponse(val status: String)

@Serializable
data class LoginRequest(val email: String, val password: String, val deviceName: String)

@Serializable
data class ResetRequest(val code: String, val password: String)

@Serializable
data class ResetResponse(val ok: Boolean, val email: String)

@Serializable
data class DeviceSessionRequest(val deviceCredential: String)

/**
 * Who a session is, as a login, `/api/device/session` and `/api/session` all
 * describe it: this machine (`id`) and the account it is signed in to. A
 * login also carries the device credential, returned that once.
 */
@Serializable
data class SessionResponse(
    val name: String,
    val id: String,
    val avatar: String? = null,
    val accountId: String,
    val email: String,
    val role: String,
    val status: String,
    val birthday: String? = null,
    val pendingApprovals: Int? = null,
    val deviceCredential: String? = null,
    val deviceId: String? = null,
)

@Serializable
data class OkResponse(val ok: Boolean = true)

@Serializable
data class TokenRequest(val room: String? = null)

@Serializable
data class VoiceRequest(val room: String? = null)

@Serializable
data class TokenResponse(
    val token: String,
    val room: String,
    val wsUrl: String? = null,
    val url: String? = null
) {
    val liveKitUrl: String
        get() = wsUrl ?: url ?: ""
}

@Serializable
data class RoomParticipant(
    val identity: String,
    val name: String,
    val avatar: String? = null,
    /** "admin" or "super_admin" from the server's own records; absent for a user. */
    val role: String? = null,
    val bot: Boolean = false,
    val voice: Boolean = false,
    val muted: Boolean = false,
    val deafened: Boolean = false
)

@Serializable
data class BroadcastSource(
    val name: String? = null,
    val kind: String? = null
) {
    val displayLabel: String?
        get() = when {
            !name.isNullOrBlank() -> name
            kind == "camera" -> "Câmera"
            kind == "window" -> "Janela"
            kind == "screen" -> "Tela"
            else -> null
        }
}

@Serializable
data class RoomBroadcaster(
    val identity: String,
    val name: String,
    val source: BroadcastSource? = null,
    val preview: String? = null
)

@Serializable
data class RoomInfo(
    val id: String,
    val name: String,
    val isDefault: Boolean = false,
    val away: Boolean = false,
    val participants: List<RoomParticipant> = emptyList(),
    val broadcasters: List<RoomBroadcaster> = emptyList()
)

/** Who is asking, as the server sees them now: a role given or taken shows within a poll. */
@Serializable
data class RoomsYou(val role: String, val pendingApprovals: Int? = null)

@Serializable
data class RoomsResponse(
    val rooms: List<RoomInfo>,
    val max: Int = 5,
    val ceiling: Int = 20,
    val you: RoomsYou? = null
)

@Serializable
data class RenameRequest(val name: String)

@Serializable
data class RenameResponse(val ok: Boolean, val name: String)

@Serializable
data class CreateRoomRequest(val name: String)

@Serializable
data class CreateRoomResponse(val room: RoomInfo)

class ApiException(val statusCode: Int, message: String) : IOException("HTTP $statusCode: $message") {
    /** The server's refusal code, such as `invalid_login`, when it sent one. */
    val code: String? = try {
        Json.parseToJsonElement(message).jsonObject["error"]?.jsonPrimitive?.content
    } catch (_: Exception) {
        null
    }
}

class ZoiaApiClient(private val credentialStore: CredentialStore) {
    internal val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
    }
    private val mediaTypeJson = "application/json; charset=utf-8".toMediaType()

    // In-memory cookie store for session cookies
    private val cookieStore = java.util.concurrent.ConcurrentHashMap<String, List<Cookie>>()

    private val cookieJar = object : CookieJar {
        override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
            cookieStore.compute(url.host) { _, existing ->
                val current = existing?.toMutableList() ?: mutableListOf()
                cookies.forEach { newCookie ->
                    current.removeAll { it.name == newCookie.name }
                    current.add(newCookie)
                }
                current
            }
        }

        override fun loadForRequest(url: HttpUrl): List<Cookie> {
            return cookieStore[url.host] ?: emptyList()
        }
    }

    val httpClient = OkHttpClient.Builder()
        .cookieJar(cookieJar)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    /**
     * Long-lived client for SSE (/api/chats/events). The server sends heartbeats
     * every 25s, so a 15s readTimeout would reconnect endlessly.
     */
    val sseHttpClient: OkHttpClient = httpClient.newBuilder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    val serverUrl: String?
        get() = credentialStore.getServerUrl()

    /** Forgets the session cookie, as signing out must. */
    fun clearCookies() {
        cookieStore.clear()
    }

    // ---- accounts (ADR 0031) ----
    // These take the server explicitly: before a sign-in succeeds there is no
    // stored one. The password goes to the server and nowhere else.

    suspend fun signup(serverUrl: String, email: String, password: String): SignupResponse =
        withContext(Dispatchers.IO) {
            val body = json.encodeToString(SignupRequest(email, password))
            executeCall(post("$serverUrl/api/signup", body))
        }

    suspend fun login(serverUrl: String, email: String, password: String, deviceName: String): SessionResponse =
        withContext(Dispatchers.IO) {
            val body = json.encodeToString(LoginRequest(email, password, deviceName))
            executeCall(post("$serverUrl/api/login", body))
        }

    /** Spends a reset code from an admin. Every machine of the account is signed out by it. */
    suspend fun redeemCode(serverUrl: String, code: String, password: String): ResetResponse =
        withContext(Dispatchers.IO) {
            val body = json.encodeToString(ResetRequest(code, password))
            executeCall(post("$serverUrl/api/reset", body))
        }

    /** Who this machine is now: approved yet, its role, still allowed in at all. */
    suspend fun session(): SessionResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")
            executeCall(Request.Builder().url("$baseUrl/api/session").get().build())
        }

    /** Signs this machine out for good, so it stops holding one of the account's seats. */
    suspend fun forgetDevice(): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")
            executeCall(post("$baseUrl/api/device/forget", "{}"))
        }

    private fun post(url: String, body: String): Request =
        Request.Builder().url(url).post(body.toRequestBody(mediaTypeJson)).build()

    suspend fun deviceSession(deviceCredential: String): SessionResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val body = json.encodeToString(DeviceSessionRequest(deviceCredential))
            val request = Request.Builder()
                .url("$baseUrl/api/device/session")
                .post(body.toRequestBody(mediaTypeJson))
                .build()

            executeCall(request)
        }

    suspend fun getToken(room: String? = null): TokenResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val body = json.encodeToString(TokenRequest(room))
            val request = Request.Builder()
                .url("$baseUrl/api/token")
                .post(body.toRequestBody(mediaTypeJson))
                .build()

            executeCall(request)
        }

    suspend fun getRooms(): RoomsResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val request = Request.Builder()
                .url("$baseUrl/api/rooms")
                .get()
                .build()

            executeCall(request)
        }

    suspend fun renameDevice(name: String): RenameResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val body = json.encodeToString(RenameRequest(name))
            val request = Request.Builder()
                .url("$baseUrl/api/name")
                .post(body.toRequestBody(mediaTypeJson))
                .build()

            executeCall(request)
        }

    suspend fun createRoom(name: String): CreateRoomResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val body = json.encodeToString(CreateRoomRequest(name))
            val request = Request.Builder()
                .url("$baseUrl/api/rooms")
                .post(body.toRequestBody(mediaTypeJson))
                .build()

            executeCall(request)
        }

    suspend fun joinVoice(room: String? = null): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val body = json.encodeToString(VoiceRequest(room))
            val request = Request.Builder()
                .url("$baseUrl/api/voice/join")
                .post(body.toRequestBody(mediaTypeJson))
                .build()

            executeCall(request)
        }

    suspend fun leaveVoice(room: String? = null): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = credentialStore.getServerUrl()
                ?: throw IllegalStateException("Servidor não configurado.")

            val body = json.encodeToString(VoiceRequest(room))
            val request = Request.Builder()
                .url("$baseUrl/api/voice/leave")
                .post(body.toRequestBody(mediaTypeJson))
                .build()

            executeCall(request)
        }

    // ---- stage & previews (ADR 0005 / ADR 0056) ----

    suspend fun claimStage(room: String? = null): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val body = json.encodeToString(VoiceRequest(room))
            val request = Request.Builder()
                .url("$baseUrl/api/stage/claim")
                .post(body.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun releaseStage(room: String? = null): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val body = json.encodeToString(VoiceRequest(room))
            val request = Request.Builder()
                .url("$baseUrl/api/stage/release")
                .post(body.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun uploadStagePreview(room: String?, jpegBytes: ByteArray): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val url = if (room != null) {
                "$baseUrl/api/stage/preview?room=${URLEncoder.encode(room, StandardCharsets.UTF_8.toString())}"
            } else {
                "$baseUrl/api/stage/preview"
            }
            val body = jpegBytes.toRequestBody("image/jpeg".toMediaTypeOrNull())
            val request = Request.Builder().url(url).put(body).build()
            executeCall(request)
        }

    // ---- chats (ADR 0036) ----

    suspend fun getChats(): ChatListResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/chats").get().build()
            executeCall(request)
        }

    suspend fun getChatPeople(): List<ChatPerson> =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/chats/people").get().build()
            val resp: ChatPeopleResponse = executeCall(request)
            resp.people
        }

    suspend fun getChatMessages(chatId: String, before: String? = null, limit: Int = 50): ChatMessagesResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            var url = "$baseUrl/api/chats/$chatId/messages?limit=$limit"
            if (before != null) {
                url += "&before=${URLEncoder.encode(before, StandardCharsets.UTF_8.toString())}"
            }
            val request = Request.Builder().url(url).get().build()
            executeCall(request)
        }

    suspend fun sendChatMessage(
        chatId: String,
        body: String,
        replyTo: String? = null,
        mentions: List<String> = emptyList()
    ): SendMessageResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(SendMessageRequest(body, replyTo, mentions))
            val request = Request.Builder()
                .url("$baseUrl/api/chats/$chatId/messages")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun sendChatMedia(
        chatId: String,
        bytes: ByteArray,
        fileName: String,
        mimeType: String,
        caption: String = "",
        replyTo: String? = null,
        mentions: List<String> = emptyList()
    ): SendMessageResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val encName = URLEncoder.encode(fileName, StandardCharsets.UTF_8.toString())
            val encCaption = URLEncoder.encode(caption, StandardCharsets.UTF_8.toString())
            var url = "$baseUrl/api/chats/$chatId/media?name=$encName&caption=$encCaption"
            if (replyTo != null) {
                url += "&replyTo=${URLEncoder.encode(replyTo, StandardCharsets.UTF_8.toString())}"
            }
            if (mentions.isNotEmpty()) {
                val encMentions = URLEncoder.encode(mentions.joinToString(","), StandardCharsets.UTF_8.toString())
                url += "&mentions=$encMentions"
            }
            val body = bytes.toRequestBody(mimeType.toMediaTypeOrNull())
            val request = Request.Builder().url(url).post(body).build()
            executeCall(request)
        }

    suspend fun sendChatMediaFromUri(
        chatId: String,
        contentResolver: ContentResolver,
        uri: Uri,
        fileName: String,
        mimeType: String,
        contentLength: Long = -1L,
        caption: String = "",
        replyTo: String? = null,
        mentions: List<String> = emptyList()
    ): SendMessageResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val encName = URLEncoder.encode(fileName, StandardCharsets.UTF_8.toString())
            val encCaption = URLEncoder.encode(caption, StandardCharsets.UTF_8.toString())
            var url = "$baseUrl/api/chats/$chatId/media?name=$encName&caption=$encCaption"
            if (replyTo != null) {
                url += "&replyTo=${URLEncoder.encode(replyTo, StandardCharsets.UTF_8.toString())}"
            }
            if (mentions.isNotEmpty()) {
                val encMentions = URLEncoder.encode(mentions.joinToString(","), StandardCharsets.UTF_8.toString())
                url += "&mentions=$encMentions"
            }
            val mediaType = mimeType.toMediaTypeOrNull()
            val body = object : RequestBody() {
                override fun contentType(): MediaType? = mediaType
                override fun contentLength(): Long = contentLength
                override fun writeTo(sink: BufferedSink) {
                    val stream = contentResolver.openInputStream(uri)
                        ?: throw IOException("Não foi possível ler o arquivo selecionado.")
                    stream.use { input ->
                        input.source().use { source ->
                            sink.writeAll(source)
                        }
                    }
                }
            }
            val request = Request.Builder().url(url).post(body).build()
            executeCall(request)
        }

    suspend fun editChatMessage(
        chatId: String,
        messageId: String,
        body: String,
        mentions: List<String> = emptyList()
    ): EditMessageResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(EditMessageRequest(body, mentions))
            val request = Request.Builder()
                .url("$baseUrl/api/chats/$chatId/messages/$messageId")
                .patch(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun deleteChatMessage(chatId: String, messageId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/chats/$chatId/messages/$messageId")
                .delete()
                .build()
            executeCall(request)
        }

    suspend fun reactChatMessage(chatId: String, messageId: String, emoji: String, on: Boolean): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val encEmoji = URLEncoder.encode(emoji, StandardCharsets.UTF_8.toString())
            val url = "$baseUrl/api/chats/$chatId/messages/$messageId/reactions/$encEmoji"
            val request = if (on) {
                Request.Builder().url(url).put("{}".toRequestBody(mediaTypeJson)).build()
            } else {
                Request.Builder().url(url).delete().build()
            }
            executeCall(request)
        }

    suspend fun markChatRead(chatId: String, messageId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(MarkReadRequest(messageId))
            val request = Request.Builder()
                .url("$baseUrl/api/chats/$chatId/read")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun openDirectChat(accountId: String): DirectChatInfo =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(OpenDirectChatRequest(accountId))
            val request = Request.Builder()
                .url("$baseUrl/api/chats/direct")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            val resp: OpenDirectChatResponse = executeCall(request)
            resp.chat
        }

    suspend fun getChatCommands(chatId: String): List<ChatCommand> =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/chats/$chatId/commands")
                .get()
                .build()
            val resp: ChatCommandsResponse = executeCall(request)
            resp.commands
        }

    suspend fun sendTyping(chatId: String) {
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: return@withContext
            val request = Request.Builder()
                .url("$baseUrl/api/chats/$chatId/typing")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            try {
                httpClient.newCall(request).execute().close()
            } catch (_: Exception) {}
        }
    }

    suspend fun searchGifs(query: String, page: Int = 1): GifSearchResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val encQ = URLEncoder.encode(query.trim(), StandardCharsets.UTF_8.toString())
            val url = "$baseUrl/api/gifs?q=$encQ&page=$page"
            val request = Request.Builder().url(url).get().build()
            executeCall(request)
        }

    // ---- Avatars (Fase 3) ----------------------------------------------------

    suspend fun setAvatar(bytes: ByteArray, mimeType: String = "image/jpeg"): AvatarResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val body = bytes.toRequestBody(mimeType.toMediaTypeOrNull())
            val request = Request.Builder()
                .url("$baseUrl/api/avatar")
                .put(body)
                .build()
            executeCall(request)
        }

    suspend fun deleteAvatar(): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/avatar")
                .delete()
                .build()
            executeCall(request)
        }

    // ---- Administration (Fase 4) ---------------------------------------------

    suspend fun getAdminAccounts(): List<AdminAccount> =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts")
                .get()
                .build()
            val response: AdminAccountsResponse = executeCall(request)
            response.accounts
        }

    suspend fun adminApproveAccount(id: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$id/approve")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminRejectAccount(id: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$id/reject")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminResetAccount(id: String): IssuedResetCode =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$id/reset")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminSetRole(id: String, role: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(AdminRoleRequest(role))
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$id/role")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminDisableAccount(id: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$id/disable")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminEnableAccount(id: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$id/enable")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun deleteRoom(roomId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/rooms/$roomId")
                .delete()
                .build()
            executeCall(request)
        }

    // ---- Presence (ADR 0038) ----

    suspend fun getPresence(): PresenceStateResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/presence").get().build()
            executeCall(request)
        }

    suspend fun setPresence(status: String): SetPresenceResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(SetPresenceRequest(status))
            val request = Request.Builder()
                .url("$baseUrl/api/presence")
                .put(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun reportIdle(idle: Boolean) {
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: return@withContext
            val payload = json.encodeToString(IdleReportRequest(idle))
            val request = Request.Builder()
                .url("$baseUrl/api/presence/idle")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            try {
                httpClient.newCall(request).execute().close()
            } catch (_: Exception) {}
        }
    }

    // ---- Schedule & Birthdays (ADR 0050 / 0055 / 0056) ----

    suspend fun getSchedule(): List<ScheduledEvent> =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/schedule").get().build()
            val resp: ScheduleListResponse = executeCall(request)
            resp.events
        }

    suspend fun getBirthdays(): List<PersonBirthday> =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/schedule/birthdays").get().build()
            val resp: BirthdaysResponse = executeCall(request)
            resp.birthdays
        }

    suspend fun createEvent(req: CreateOrUpdateEventRequest): ScheduledEvent =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(req)
            val request = Request.Builder()
                .url("$baseUrl/api/schedule")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            val resp: EventResponse = executeCall(request)
            resp.event
        }

    suspend fun updateEvent(id: String, req: CreateOrUpdateEventRequest): ScheduledEvent =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(req)
            val request = Request.Builder()
                .url("$baseUrl/api/schedule/$id")
                .patch(payload.toRequestBody(mediaTypeJson))
                .build()
            val resp: EventResponse = executeCall(request)
            resp.event
        }

    suspend fun deleteEvent(id: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/schedule/$id").delete().build()
            executeCall(request)
        }

    suspend fun rsvpEvent(id: String, answer: String?): ScheduledEvent =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(RsvpRequest(answer))
            val request = Request.Builder()
                .url("$baseUrl/api/schedule/$id/rsvp")
                .put(payload.toRequestBody(mediaTypeJson))
                .build()
            val resp: EventResponse = executeCall(request)
            resp.event
        }

    suspend fun setBirthday(birthdayMmDd: String): SetBirthdayResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(SetBirthdayRequest(birthdayMmDd))
            val request = Request.Builder()
                .url("$baseUrl/api/birthday")
                .put(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    // ---- Devices, Password & Extended Admin ----

    suspend fun getMyDevices(): List<DeviceInfo> =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/devices").get().build()
            val resp: DevicesResponse = executeCall(request)
            resp.devices
        }

    suspend fun revokeDevice(deviceId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder().url("$baseUrl/api/devices/$deviceId").delete().build()
            executeCall(request)
        }

    suspend fun changePassword(currentPassword: String, newPassword: String): ChangePasswordResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(ChangePasswordRequest(currentPassword, newPassword))
            val request = Request.Builder()
                .url("$baseUrl/api/password")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminRenameAccount(accountId: String, name: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(RenameRequest(name))
            val request = Request.Builder()
                .url("$baseUrl/api/admin/accounts/$accountId/name")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminMoveDevice(deviceId: String, channelId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(MoveDeviceRequest(channelId))
            val request = Request.Builder()
                .url("$baseUrl/api/admin/devices/$deviceId/move")
                .post(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminDisconnectDevice(deviceId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/devices/$deviceId/disconnect")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun adminKickDevice(deviceId: String): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val request = Request.Builder()
                .url("$baseUrl/api/admin/devices/$deviceId/kick")
                .post("{}".toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun setRoomsLimit(max: Int): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(SetRoomsLimitRequest(max))
            val request = Request.Builder()
                .url("$baseUrl/api/rooms/limit")
                .put(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    suspend fun setAwayRoom(channelId: String?): OkResponse =
        withContext(Dispatchers.IO) {
            val baseUrl = serverUrl ?: throw IllegalStateException("Servidor não configurado.")
            val payload = json.encodeToString(SetAwayRoomRequest(channelId))
            val request = Request.Builder()
                .url("$baseUrl/api/rooms/away")
                .put(payload.toRequestBody(mediaTypeJson))
                .build()
            executeCall(request)
        }

    private inline fun <reified T> executeCall(request: Request): T {
        httpClient.newCall(request).execute().use { response ->
            val responseBody = response.body?.string() ?: ""
            if (!response.isSuccessful) {
                throw ApiException(response.code, responseBody)
            }
            return json.decodeFromString(responseBody)
        }
    }
}
