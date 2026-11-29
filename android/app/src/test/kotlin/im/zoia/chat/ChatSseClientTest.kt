package im.zoia.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ChatSseClientTest {

    @Test
    fun `parses new SSE event types from server v0_17_4`() {
        val renamed = parseChatSseEvent("renamed", """{"accountId":"acc1","name":"Caio"}""")
        assertTrue(renamed is ChatEvent.AccountRenamed)
        assertEquals("Caio", (renamed as ChatEvent.AccountRenamed).name)

        val typing = parseChatSseEvent("typing", """{"chatId":"c1","accountId":"acc1","name":"Caio"}""")
        assertTrue(typing is ChatEvent.Typing)
        assertEquals("c1", (typing as ChatEvent.Typing).chatId)

        val presence = parseChatSseEvent("presence", """{"accountId":"acc1","status":"busy"}""")
        assertTrue(presence is ChatEvent.PresenceChanged)
        assertEquals("busy", (presence as ChatEvent.PresenceChanged).status)

        val threadJson = """{"chatId":"c1","rootId":"m1","thread":{"count":3,"lastReplyAt":"2026-11-27T12:00:00Z","participants":["acc1"]}}"""
        val thread = parseChatSseEvent("thread", threadJson)
        assertTrue(thread is ChatEvent.ThreadUpdated)
        assertEquals(3, (thread as ChatEvent.ThreadUpdated).thread?.count)

        assertTrue(parseChatSseEvent("schedule", "{}") is ChatEvent.ScheduleUpdated)
        assertNull(parseChatSseEvent("unknown_evt", "{}"))
    }
}
