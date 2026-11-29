package im.zoia.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatHelpersTest {

    @Test
    fun `isGifMessage accepts only standalone klipy urls`() {
        assertTrue(isGifMessage("https://media.klipy.com/abc/fun.gif"))
        assertTrue(isGifMessage("  https://static.klipy.com/xyz.webp  "))
        assertFalse(isGifMessage("olha esse gif https://media.klipy.com/abc.gif"))
        assertFalse(isGifMessage("https://example.com/abc.gif"))
        assertFalse(isGifMessage(""))
    }

    @Test
    fun `command query and matching work on first word only`() {
        assertEquals("ro", extractCommandQuery("!ro", 3))
        assertNull(extractCommandQuery("!roll 2d6", 7))
        assertNull(extractCommandQuery("ola !roll", 9))

        val cmds = listOf(
            ChatCommand("roll", "Rola dados"),
            ChatCommand("reset", "Reseta"),
            ChatCommand("ping", "Ping")
        )
        assertEquals(listOf("reset", "roll"), matchChatCommands(cmds, "r").map { it.name })
        assertEquals("!roll 2d6", applyCommandCompletion("!ro 2d6", "roll"))
    }

    @Test
    fun `mention query and completion work cleanly`() {
        assertEquals("ca", extractMentionQuery("oi @ca", 6))
        assertNull(extractMentionQuery("email@ca.com", 12))

        val people = listOf(
            ChatPerson("1", "Caio"),
            ChatPerson("2", "Carlos"),
            ChatPerson("3", "Ana")
        )
        assertEquals(listOf("Caio", "Carlos"), matchMentionPeople(people, "ca").map { it.name })
        assertEquals("oi @Caio ", applyMentionCompletion("oi @ca", 6, "Caio"))
    }

    @Test
    fun `typing tracker throttles sends and expires display after 6 seconds`() {
        val tracker = TypingTracker(sendIntervalMs = 3_000L, displayTimeoutMs = 6_000L)
        assertTrue(tracker.shouldSendPing("c1", 1000L))
        assertFalse(tracker.shouldSendPing("c1", 2500L))
        assertTrue(tracker.shouldSendPing("c1", 4000L))

        assertEquals(listOf("Ana"), tracker.onTyping("u1", "Ana", 1000L))
        assertEquals(listOf("Ana"), tracker.currentNames(6999L))
        assertEquals(emptyList<String>(), tracker.currentNames(7000L))

        tracker.onTyping("u2", "Bia", 8000L)
        assertEquals(emptyList<String>(), tracker.onMessageFrom("u2", 8500L))
    }
}
