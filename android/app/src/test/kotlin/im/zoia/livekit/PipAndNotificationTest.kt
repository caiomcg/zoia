package im.zoia.livekit

import im.zoia.notifications.MessageAlertKind
import im.zoia.notifications.decideMessageNotification
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PipAndNotificationTest {

    @Test
    fun `pip stays enabled only when connected in voice or video and switches aspect ratio`() {
        assertFalse(shouldEnablePip(isConnected = false, isInVoice = true, hasActiveVideo = false))
        assertFalse(shouldEnablePip(isConnected = true, isInVoice = false, hasActiveVideo = false))
        assertTrue(shouldEnablePip(isConnected = true, isInVoice = true, hasActiveVideo = false))
        assertTrue(shouldEnablePip(isConnected = true, isInVoice = false, hasActiveVideo = true))

        assertEquals(9 to 16, pipAspectRatioParts(hasActiveVideo = false))
        assertEquals(16 to 9, pipAspectRatioParts(hasActiveVideo = true))
    }

    @Test
    fun `message notification handles dm, mention, public chat, silenced and foreground visibility`() {
        val dm = decideMessageNotification(
            isOwnMessage = false,
            hasAccountId = true,
            isChatSilenced = false,
            isDm = true,
            mentionedMe = false,
            isViewingThisChat = false,
            isAppInForeground = true,
            dmEnabled = true,
            mentionsEnabled = true,
            chatMessagesEnabled = true,
            notifyInForeground = true
        )
        assertEquals(MessageAlertKind.DM, dm.kind)
        assertTrue(dm.recordInBell)
        assertTrue(dm.postOsNotification)

        val suppressedViewing = decideMessageNotification(
            isOwnMessage = false,
            hasAccountId = true,
            isChatSilenced = false,
            isDm = true,
            mentionedMe = true,
            isViewingThisChat = true,
            isAppInForeground = true,
            dmEnabled = true,
            mentionsEnabled = true,
            chatMessagesEnabled = true,
            notifyInForeground = true
        )
        assertEquals(MessageAlertKind.NONE, suppressedViewing.kind)
        assertFalse(suppressedViewing.postOsNotification)

        val publicChat = decideMessageNotification(
            isOwnMessage = false,
            hasAccountId = true,
            isChatSilenced = false,
            isDm = false,
            mentionedMe = false,
            isViewingThisChat = false,
            isAppInForeground = false,
            dmEnabled = true,
            mentionsEnabled = true,
            chatMessagesEnabled = true,
            notifyInForeground = false
        )
        assertEquals(MessageAlertKind.CHAT_MESSAGE, publicChat.kind)
        assertFalse(publicChat.recordInBell)
        assertTrue(publicChat.postOsNotification)
    }
}
