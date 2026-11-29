package im.zoia.livekit

/**
 * Pure helpers for Picture-in-Picture sizing and stream selection so PiP
 * switches cleanly between landscape video thumbnail and vertical one-handed controls.
 */
fun shouldEnablePip(
    isConnected: Boolean,
    isInVoice: Boolean,
    hasActiveVideo: Boolean
): Boolean = isConnected && (isInVoice || hasActiveVideo)

fun pipAspectRatioParts(hasActiveVideo: Boolean): Pair<Int, Int> =
    if (hasActiveVideo) 16 to 9 else 9 to 16

fun pickPipVideoStream(
    streams: List<StreamItem>,
    selectedAudioId: String?
): StreamItem? {
    val screens = streams.filter { it.screenTrack != null && it.quality != StreamQuality.AUDIO_ONLY }
    val preferredScreen = screens.firstOrNull { it.participantId == selectedAudioId } ?: screens.firstOrNull()
    if (preferredScreen != null) return preferredScreen

    val cameras = streams.filter { it.cameraShown && it.cameraTrack != null && it.quality != StreamQuality.AUDIO_ONLY }
    return cameras.firstOrNull { it.participantId == selectedAudioId } ?: cameras.firstOrNull()
}
