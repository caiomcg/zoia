package im.zoia.soundboard

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SoundboardTest {

    @Test
    fun `validates myinstants slugs and sound urls strictly`() {
        assertTrue(isValidSoundSlug("vine-boom_123"))
        assertFalse(isValidSoundSlug("../bad"))
        assertTrue(isValidSoundUrl("https://www.myinstants.com/media/sounds/vine-boom.mp3"))
        assertFalse(isValidSoundUrl("https://evil.com/media/sounds/vine-boom.mp3"))
        assertFalse(isValidSoundUrl("https://www.myinstants.com/media/sounds/.."))
    }

    @Test
    fun `clamps and applies local sound duration cuts`() {
        assertNull(clampSoundSeconds(10.0))
        assertNull(clampSoundSeconds(15.0))
        assertEquals(0.5, clampSoundSeconds(0.1)!!, 0.001)
        assertEquals(3.4, clampSoundSeconds(3.44)!!, 0.001)

        assertEquals(4.0, effectivePlaySeconds(8.0, 4.0), 0.001)
        assertEquals(2.5, effectivePlaySeconds(2.5, 6.0), 0.001)
        assertEquals(5.0, effectivePlaySeconds(null, 5.0), 0.001)
    }
}
