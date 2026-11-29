package im.zoia.api

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class RoomsResponseTest {
    private val json = Json {
        ignoreUnknownKeys = true
        coerceInputValues = true
    }

    @Test
    fun `decodes server rooms payload with object source and null fields`() {
        val raw = """
            {
              "rooms": [
                {
                  "id": "geral",
                  "name": "Geral",
                  "isDefault": true,
                  "away": false,
                  "participants": [
                    {
                      "identity": "dev-1",
                      "name": "Alice",
                      "avatar": "abc123",
                      "role": "admin",
                      "voice": true,
                      "muted": false,
                      "deafened": false
                    },
                    {
                      "identity": "bot-1",
                      "name": "MusicBot",
                      "bot": true
                    }
                  ],
                  "broadcasters": [
                    {
                      "identity": "dev-1",
                      "name": "Alice",
                      "source": { "name": "Tela 1", "kind": "screen" },
                      "preview": "v1abc"
                    },
                    {
                      "identity": "dev-2",
                      "name": "Bob",
                      "source": { "name": null, "kind": "camera" }
                    }
                  ]
                }
              ],
              "max": 5,
              "ceiling": 20,
              "you": { "role": "admin", "pendingApprovals": 1 }
            }
        """.trimIndent()

        val parsed = json.decodeFromString<RoomsResponse>(raw)
        assertEquals(1, parsed.rooms.size)
        val room = parsed.rooms[0]
        assertEquals("Geral", room.name)
        assertEquals(2, room.participants.size)
        assertEquals(true, room.participants[1].bot)
        assertEquals(2, room.broadcasters.size)
        assertEquals("Tela 1", room.broadcasters[0].source?.displayLabel)
        assertEquals("v1abc", room.broadcasters[0].preview)
        assertNull(room.broadcasters[1].source?.name)
        assertEquals("Câmera", room.broadcasters[1].source?.displayLabel)
    }
}
