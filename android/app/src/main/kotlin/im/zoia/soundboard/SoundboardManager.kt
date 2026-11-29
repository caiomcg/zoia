package im.zoia.soundboard

import android.content.Context
import android.media.MediaPlayer
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

class SoundboardManager(
    private val context: Context,
    private val httpClient: OkHttpClient,
    private val scope: CoroutineScope
) {
    private val prefs = context.getSharedPreferences("zoia_soundboard", Context.MODE_PRIVATE)
    private val json = Json { ignoreUnknownKeys = true }
    private val cacheDir = File(context.cacheDir, "sounds").apply { mkdirs() }

    private val _pads = MutableStateFlow(loadPads())
    val pads: StateFlow<List<SoundItem>> = _pads.asStateFlow()

    private val _entranceSound = MutableStateFlow(loadEntranceSound())
    val entranceSound: StateFlow<SoundItem?> = _entranceSound.asStateFlow()

    private val _playCutSeconds = MutableStateFlow(prefs.getFloat("play_cut_seconds", 10.0f))
    val playCutSeconds: StateFlow<Float> = _playCutSeconds.asStateFlow()

    private val _localCutSeconds = MutableStateFlow(prefs.getFloat("local_cut_seconds", 10.0f))
    val localCutSeconds: StateFlow<Float> = _localCutSeconds.asStateFlow()

    private val _soundsMuted = MutableStateFlow(prefs.getBoolean("sounds_muted", false))
    val soundsMuted: StateFlow<Boolean> = _soundsMuted.asStateFlow()

    private val _entrancesMuted = MutableStateFlow(prefs.getBoolean("entrances_muted", false))
    val entrancesMuted: StateFlow<Boolean> = _entrancesMuted.asStateFlow()

    private val _mutedSenders = MutableStateFlow<Set<String>>(
        prefs.getStringSet("muted_senders", emptySet())?.toSet() ?: emptySet()
    )
    val mutedSenders: StateFlow<Set<String>> = _mutedSenders.asStateFlow()

    private val _currentSound = MutableStateFlow<String?>(null)
    val currentSound: StateFlow<String?> = _currentSound.asStateFlow()

    private val playersBySender = ConcurrentHashMap<String, MediaPlayer>()
    private val jobsBySender = ConcurrentHashMap<String, Job>()
    private val entranceCooldowns = ConcurrentHashMap<String, Long>()

    fun setPlayCutSeconds(seconds: Float) {
        val clamped = seconds.coerceIn(0.5f, 10.0f)
        _playCutSeconds.value = clamped
        prefs.edit().putFloat("play_cut_seconds", clamped).apply()
    }

    fun setLocalCutSeconds(seconds: Float) {
        val clamped = seconds.coerceIn(1.0f, 10.0f)
        _localCutSeconds.value = clamped
        prefs.edit().putFloat("local_cut_seconds", clamped).apply()
    }

    fun setSoundsMuted(muted: Boolean) {
        _soundsMuted.value = muted
        prefs.edit().putBoolean("sounds_muted", muted).apply()
        if (muted) stopAll()
    }

    fun setEntrancesMuted(muted: Boolean) {
        _entrancesMuted.value = muted
        prefs.edit().putBoolean("entrances_muted", muted).apply()
    }

    fun toggleMuteSender(identity: String) {
        val next = _mutedSenders.value.let { if (identity in it) it - identity else it + identity }
        _mutedSenders.value = next
        prefs.edit().putStringSet("muted_senders", next).apply()
        if (identity in next) stopSender(identity)
    }

    fun addPad(sound: SoundItem) {
        _pads.update { current ->
            if (current.any { it.slug == sound.slug } || current.size >= MAX_PADS) current
            else (current + sound.copy(seconds = clampSoundSeconds(sound.seconds))).also { savePads(it) }
        }
    }

    fun removePad(slug: String) {
        _pads.update { current ->
            current.filterNot { it.slug == slug }.also { savePads(it) }
        }
    }

    fun setEntranceSound(sound: SoundItem?) {
        _entranceSound.value = sound
        if (sound == null) {
            prefs.edit().remove("entrance_sound").apply()
        } else {
            prefs.edit().putString("entrance_sound", json.encodeToString(sound)).apply()
        }
    }

    fun encodeEntranceAttributeValue(): String {
        val s = _entranceSound.value ?: return ""
        return """{"slug":${json.encodeToString(s.slug)},"name":${json.encodeToString(s.name)},"url":${json.encodeToString(s.url)}}"""
    }

    fun encodePlayPayload(sound: SoundItem): ByteArray {
        val cut = clampSoundSeconds(_playCutSeconds.value.toDouble())
        val finalCut = clampSoundSeconds(sound.seconds)?.let { s ->
            if (cut == null) s else minOf(s, cut)
        } ?: cut
        val msg = SoundItem(
            slug = sound.slug,
            name = sound.name.take(80),
            url = sound.url,
            seconds = finalCut
        )
        return json.encodeToString(msg).toByteArray(Charsets.UTF_8)
    }

    fun parseSoundJson(raw: String): SoundItem? {
        return try {
            val obj = json.parseToJsonElement(raw).jsonObject
            val slug = obj["slug"]?.jsonPrimitive?.content ?: return null
            val url = obj["url"]?.jsonPrimitive?.content ?: obj["sound"]?.jsonPrimitive?.content ?: return null
            val name = obj["name"]?.jsonPrimitive?.content?.trim()?.take(80) ?: return null
            val color = obj["color"]?.jsonPrimitive?.content
            val seconds = clampSoundSeconds(obj["seconds"]?.jsonPrimitive?.doubleOrNull)
            if (!isValidSoundSlug(slug) || !isValidSoundUrl(url) || name.isEmpty()) return null
            SoundItem(slug = slug, name = name, url = url, color = color, seconds = seconds)
        } catch (_: Exception) {
            null
        }
    }

    fun playIncoming(senderIdentity: String, rawJson: String, isEntrance: Boolean = false) {
        if (isEntrance && _entrancesMuted.value) return
        if (!isEntrance && _soundsMuted.value) return
        if (senderIdentity in _mutedSenders.value) return

        val sound = parseSoundJson(rawJson) ?: return
        if (isEntrance) {
            val now = System.currentTimeMillis()
            val last = entranceCooldowns[senderIdentity]
            if (last != null && now - last < ENTRANCE_COOLDOWN_MS) return
            entranceCooldowns[senderIdentity] = now
        }

        val maxSec = if (isEntrance) MAX_ENTRANCE_SECONDS
        else effectivePlaySeconds(sound.seconds, _localCutSeconds.value.toDouble())

        playSound(senderIdentity, sound, maxSec)
    }

    fun playSound(senderIdentity: String, sound: SoundItem, durationSeconds: Double) {
        stopSender(senderIdentity)
        jobsBySender[senderIdentity] = scope.launch {
            val file = getOrDownloadSound(sound.url) ?: return@launch
            _currentSound.value = sound.name
            val player = MediaPlayer()
            playersBySender[senderIdentity] = player
            try {
                player.setDataSource(file.absolutePath)
                player.setOnPreparedListener { mp ->
                    mp.start()
                    jobsBySender[senderIdentity] = scope.launch {
                        delay((durationSeconds * 1000).toLong())
                        stopSender(senderIdentity)
                    }
                }
                player.setOnCompletionListener { stopSender(senderIdentity) }
                player.setOnErrorListener { _, _, _ -> stopSender(senderIdentity); true }
                player.prepareAsync()
            } catch (_: Exception) {
                stopSender(senderIdentity)
            }
        }
    }

    fun stopSender(senderIdentity: String) {
        jobsBySender.remove(senderIdentity)?.cancel()
        playersBySender.remove(senderIdentity)?.let { mp ->
            try {
                mp.release()
            } catch (_: Exception) {}
        }
        if (playersBySender.isEmpty()) {
            _currentSound.value = null
        }
    }

    fun stopAll() {
        jobsBySender.keys.toList().forEach { stopSender(it) }
        _currentSound.value = null
    }

    suspend fun searchMyinstants(query: String, page: Int = 1): SoundPage = withContext(Dispatchers.IO) {
        val enc = URLEncoder.encode(query.trim(), StandardCharsets.UTF_8.toString())
        val url = buildString {
            append("$MYINSTANTS_SEARCH_URL?format=json&name=$enc")
            if (page > 1) append("&page=$page")
        }
        val req = Request.Builder().url(url).get().build()
        httpClient.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw IllegalStateException("Myinstants HTTP ${res.code}")
            val text = res.body?.string() ?: return@withContext SoundPage(emptyList(), null)
            val root = json.parseToJsonElement(text).jsonObject
            val results = root["results"]?.jsonArray ?: return@withContext SoundPage(emptyList(), null)
            val items = results.mapNotNull { elem ->
                parseSoundJson(elem.toString())
            }
            val next = root["next"]?.jsonPrimitive?.content
            SoundPage(items, if (!next.isNullOrBlank() && next != "null") page + 1 else null)
        }
    }

    private suspend fun getOrDownloadSound(url: String): File? = withContext(Dispatchers.IO) {
        if (!isValidSoundUrl(url)) return@withContext null
        val key = sha256(url)
        val target = File(cacheDir, "$key.mp3")
        if (target.exists() && target.length() > 0L) {
            target.setLastModified(System.currentTimeMillis())
            return@withContext target
        }

        try {
            val req = Request.Builder().url(url).get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@withContext null
                val body = res.body ?: return@withContext null
                if (body.contentLength() > MAX_SOUND_BYTES) return@withContext null
                val tmp = File(cacheDir, "$key.tmp")
                var total = 0L
                body.byteStream().use { input ->
                    FileOutputStream(tmp).use { output ->
                        val buf = ByteArray(8192)
                        while (true) {
                            val n = input.read(buf)
                            if (n <= 0) break
                            total += n
                            if (total > MAX_SOUND_BYTES) {
                                tmp.delete()
                                return@withContext null
                            }
                            output.write(buf, 0, n)
                        }
                    }
                }
                if (!tmp.renameTo(target)) {
                    tmp.copyTo(target, overwrite = true)
                    tmp.delete()
                }
                trimCacheIfNeeded()
                target
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun trimCacheIfNeeded() {
        val files = cacheDir.listFiles()?.filter { it.extension == "mp3" } ?: return
        var total = files.sumOf { it.length() }
        if (total <= 25L * 1024L * 1024L) return
        for (old in files.sortedBy { it.lastModified() }) {
            total -= old.length()
            old.delete()
            if (total <= 20L * 1024L * 1024L) break
        }
    }

    private fun sha256(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }.take(32)
    }

    private fun loadPads(): List<SoundItem> {
        val raw = prefs.getString("pads", null) ?: return emptyList()
        return try {
            json.decodeFromString<List<SoundItem>>(raw).take(MAX_PADS)
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun savePads(list: List<SoundItem>) {
        prefs.edit().putString("pads", json.encodeToString(list)).apply()
    }

    private fun loadEntranceSound(): SoundItem? {
        val raw = prefs.getString("entrance_sound", null) ?: return null
        return try {
            json.decodeFromString<SoundItem>(raw)
        } catch (_: Exception) {
            null
        }
    }
}
