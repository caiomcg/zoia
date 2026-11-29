package im.zoia.soundboard

import kotlinx.serialization.Serializable

const val SOUNDBOARD_TOPIC = "zoia.soundboard"
const val ENTRANCE_ATTRIBUTE = "zoia.entrance"
const val MYINSTANTS_SEARCH_URL = "https://www.myinstants.com/api/v1/instants/"
const val MAX_SOUND_SECONDS = 10.0
const val MIN_SOUND_SECONDS = 0.5
const val MAX_ENTRANCE_SECONDS = 5.0
const val MAX_SOUND_BYTES = 5 * 1024 * 1024
const val MAX_PADS = 10
const val ENTRANCE_COOLDOWN_MS = 60_000L

private val SLUG_REGEX = Regex("""^[A-Za-z0-9_-]{1,120}$""")
private val FILE_REGEX = Regex("""^[A-Za-z0-9._-]{1,200}$""")
private const val SOUND_PREFIX = "https://www.myinstants.com/media/sounds/"

@Serializable
data class SoundItem(
    val slug: String,
    val name: String,
    val url: String,
    val color: String? = null,
    val seconds: Double? = null
)

data class SoundPage(
    val sounds: List<SoundItem>,
    val nextPage: Int?
)

fun isValidSoundSlug(slug: String): Boolean = SLUG_REGEX.matches(slug)

fun isValidSoundUrl(url: String): Boolean {
    if (!url.startsWith(SOUND_PREFIX)) return false
    val file = url.removePrefix(SOUND_PREFIX)
    return FILE_REGEX.matches(file) && !Regex("""^\.+$""").matches(file)
}

fun clampSoundSeconds(seconds: Double?): Double? {
    if (seconds == null || !seconds.isFinite() || seconds >= MAX_SOUND_SECONDS) return null
    val rounded = kotlin.math.round(seconds * 10.0) / 10.0
    return rounded.coerceAtLeast(MIN_SOUND_SECONDS)
}

fun effectivePlaySeconds(senderSeconds: Double?, localMaxSeconds: Double): Double {
    val s = clampSoundSeconds(senderSeconds) ?: MAX_SOUND_SECONDS
    return minOf(s, localMaxSeconds.coerceIn(1.0, MAX_SOUND_SECONDS))
}
