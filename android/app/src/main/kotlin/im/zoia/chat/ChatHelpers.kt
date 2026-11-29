package im.zoia.chat

import java.text.Normalizer

private val KLIPY_GIF_REGEX = Regex("""^https://([a-z0-9-]+\.)*klipy\.com/\S+$""", RegexOption.IGNORE_CASE)
private val DIACRITICS_REGEX = Regex("""\p{InCombiningDiacriticalMarks}+""")

fun isGifMessage(body: String?): Boolean {
    val trimmed = body?.trim() ?: return false
    return trimmed.isNotEmpty() && KLIPY_GIF_REGEX.matches(trimmed)
}

fun isDirectChatId(chatId: String): Boolean = chatId.startsWith("dm-")

fun threadIdOf(chatId: String, rootId: String): String = "$chatId~$rootId"

private fun foldSearch(s: String): String =
    DIACRITICS_REGEX.replace(Normalizer.normalize(s, Normalizer.Form.NFD), "").lowercase()

/** Returns the `!query` being typed at the start of the message, or null. */
fun extractCommandQuery(text: String, cursor: Int = text.length): String? {
    if (!text.startsWith("!")) return null
    val match = Regex("""^!(\S*)""").find(text) ?: return null
    val wordLen = match.groupValues[1].length
    if (cursor < 1 || cursor > wordLen + 1) return null
    return text.substring(1, cursor)
}

fun matchChatCommands(commands: List<ChatCommand>, query: String, limit: Int = 8): List<ChatCommand> {
    val q = foldSearch(query)
    return commands
        .filter { foldSearch(it.name).startsWith(q) }
        .sortedBy { it.name.lowercase() }
        .take(limit)
}

fun applyCommandCompletion(text: String, commandName: String): String {
    val rest = text.replaceFirst(Regex("""^!\S*"""), "").trimStart()
    return if (rest.isEmpty()) "!$commandName " else "!$commandName $rest"
}

/** Returns the `@query` immediately preceding the cursor, or null. */
fun extractMentionQuery(text: String, cursor: Int = text.length): String? {
    if (cursor < 1 || cursor > text.length) return null
    val before = text.substring(0, cursor)
    val atIndex = before.lastIndexOf('@')
    if (atIndex < 0) return null
    if (atIndex > 0 && !before[atIndex - 1].isWhitespace()) return null
    val token = before.substring(atIndex + 1)
    if (token.any { it.isWhitespace() }) return null
    return token
}

fun matchMentionPeople(people: List<ChatPerson>, query: String, limit: Int = 6): List<ChatPerson> {
    val q = foldSearch(query)
    return people
        .filter { foldSearch(it.name).contains(q) }
        .sortedBy { it.name.lowercase() }
        .take(limit)
}

fun applyMentionCompletion(text: String, cursor: Int, personName: String): String {
    val safeCursor = cursor.coerceIn(0, text.length)
    val before = text.substring(0, safeCursor)
    val after = text.substring(safeCursor)
    val atIndex = before.lastIndexOf('@')
    if (atIndex < 0) return text
    val prefix = before.substring(0, atIndex)
    val suffix = if (after.startsWith(" ")) after else " $after"
    return "$prefix@$personName$suffix"
}

/** Pure typing-indicator state tracker (ADR 0049: 3s send throttle, 6s display timeout). */
class TypingTracker(
    private val sendIntervalMs: Long = 3_000L,
    private val displayTimeoutMs: Long = 6_000L
) {
    private val lastSentByChat = mutableMapOf<String, Long>()
    private val activeTypers = mutableMapOf<String, Pair<String, Long>>() // accountId -> (name, expiresAt)

    fun shouldSendPing(chatId: String, nowMs: Long): Boolean {
        val last = lastSentByChat[chatId]
        return if (last == null || nowMs - last >= sendIntervalMs) {
            lastSentByChat[chatId] = nowMs
            true
        } else {
            false
        }
    }

    fun markSent(chatId: String) {
        lastSentByChat.remove(chatId)
    }

    fun onTyping(accountId: String, name: String, nowMs: Long): List<String> {
        activeTypers[accountId] = name to (nowMs + displayTimeoutMs)
        return currentNames(nowMs)
    }

    fun onMessageFrom(accountId: String, nowMs: Long): List<String> {
        activeTypers.remove(accountId)
        return currentNames(nowMs)
    }

    fun clear(): List<String> {
        activeTypers.clear()
        return emptyList()
    }

    fun currentNames(nowMs: Long): List<String> {
        val it = activeTypers.entries.iterator()
        while (it.hasNext()) {
            if (it.next().value.second <= nowMs) {
                it.remove()
            }
        }
        return activeTypers.values.map { it.first }
    }
}
