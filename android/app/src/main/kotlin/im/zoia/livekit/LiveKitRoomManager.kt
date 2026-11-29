package im.zoia.livekit

import android.content.Context
import android.graphics.Bitmap
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTrack as AndroidAudioTrack
import android.media.MediaRecorder
import android.os.Build
import com.twilio.audioswitch.AudioDevice
import im.zoia.api.ZoiaApiClient
import im.zoia.soundboard.ENTRANCE_ATTRIBUTE
import im.zoia.soundboard.MAX_ENTRANCE_SECONDS
import im.zoia.soundboard.SoundItem
import im.zoia.soundboard.SoundboardManager
import io.livekit.android.LiveKit
import io.livekit.android.RoomOptions
import io.livekit.android.events.DisconnectReason
import io.livekit.android.events.RoomEvent
import io.livekit.android.room.Room
import io.livekit.android.room.participant.RemoteParticipant
import io.livekit.android.room.participant.VideoTrackPublishOptions
import io.livekit.android.room.track.AudioTrack
import io.livekit.android.room.track.CameraPosition
import io.livekit.android.room.track.DataPublishReliability
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.LocalVideoTrackOptions
import io.livekit.android.room.track.RemoteTrackPublication
import io.livekit.android.room.track.Track
import io.livekit.android.room.track.VideoCaptureParameter
import io.livekit.android.room.track.VideoEncoding
import io.livekit.android.room.track.VideoQuality
import io.livekit.android.room.track.VideoTrack
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import livekit.org.webrtc.EglRenderer
import livekit.org.webrtc.SurfaceViewRenderer
import java.io.ByteArrayOutputStream
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

sealed class RoomConnectionState {
    object Disconnected : RoomConnectionState()
    object Connecting : RoomConnectionState()
    data class Connected(val roomName: String) : RoomConnectionState()
    data class Error(val message: String) : RoomConnectionState()
}

enum class StreamQuality(val label: String) {
    AUTO("Auto"),
    HIGH("Alta"),
    LOW("Baixa"),
    AUDIO_ONLY("Só Áudio")
}

sealed class RoomAlert(val message: String, val isError: Boolean = false) {
    class Kicked(val reason: String, message: String) : RoomAlert(message, isError = true)
    class Moved(val channel: String, val reason: String?, message: String) : RoomAlert(message, isError = false)
    class Notice(message: String, isError: Boolean = false) : RoomAlert(message, isError = isError)
}

/** One participant in the channel's voice (ADR 0039). */
data class VoiceMember(
    val identity: String,
    val name: String,
    val isSpeaking: Boolean,
    val isMuted: Boolean,
    val isDeafened: Boolean = false,
    val isLocal: Boolean = false,
    val avatar: String? = null
)

/**
 * One person's broadcast. Their screen and their camera are two pictures,
 * each a tile of its own (ADR 0034): the screen is on the grid by itself, and
 * the camera only once this viewer puts it there from the camera bar.
 */
data class StreamItem(
    val participantId: String,
    val participantName: String,
    /** Their shared screen; null when they share only a camera, or only sound. */
    val screenTrack: VideoTrack?,
    /** Their camera, while it is subscribed and on. */
    val cameraTrack: VideoTrack?,
    /** True when the participant is publishing a camera track (even while unsubscribed). */
    val hasCamera: Boolean = false,
    /** The sound of their screen, separate from their microphone. */
    val hasScreenAudio: Boolean,
    val hasMic: Boolean,
    /** Theirs is the sound this viewer is hearing. */
    val isAudioActive: Boolean,
    /** This viewer turned their microphone on; it starts off. */
    val micOn: Boolean,
    /** This viewer put their camera on the grid. */
    val cameraShown: Boolean,
    val quality: StreamQuality = StreamQuality.AUTO,
    val avatar: String? = null
)

internal const val WHIP_SUFFIX = "-gpu"
internal const val WATCHING_ATTRIBUTE = "zoia.watching"
internal fun watchingValue(onScreen: Iterable<String>): String = onScreen.sorted().joinToString(",")
internal fun ownerIdentity(identity: String): String = identity.removeSuffix(WHIP_SUFFIX)

internal const val VOICE_ATTRIBUTE = "zoia.voice"
internal const val DEAFENED_ATTRIBUTE = "zoia.deafened"
internal const val AVATAR_ATTRIBUTE = "zoia.avatar"
internal const val SOUNDBOARD_TOPIC = "zoia.soundboard"
internal const val KICK_TOPIC = "zoia.kick"
internal const val MOVE_TOPIC = "zoia.move"

/** A published track, with where it came from. */
internal data class Feed<T>(val source: Track.Source, val track: T, val fromIngress: Boolean)

internal data class PersonFeeds<V, A>(
    val screen: V?,
    val camera: V?,
    val screenAudio: A?,
    val mic: A?
)

internal fun <V, A> pickFeeds(
    video: List<Feed<V>>,
    audio: List<Feed<A>>,
    inVoice: Boolean = false
): PersonFeeds<V, A> {
    val screen = video.firstOrNull { it.fromIngress }
        ?: video.firstOrNull { !it.fromIngress && it.source != Track.Source.CAMERA }
    val camera = video.firstOrNull { !it.fromIngress && it.source == Track.Source.CAMERA }
    val screenAudio = audio.firstOrNull { it.fromIngress }
        ?: audio.firstOrNull { !it.fromIngress && it.source != Track.Source.MICROPHONE }
    val mic = if (inVoice) null
    else audio.firstOrNull { !it.fromIngress && it.source == Track.Source.MICROPHONE }
    return PersonFeeds(
        screen = screen?.track,
        camera = camera?.track,
        screenAudio = screenAudio?.track,
        mic = mic?.track
    )
}

class LiveKitRoomManager(
    private val context: Context,
    private val apiClient: ZoiaApiClient,
    private val soundboardManager: SoundboardManager? = null
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    var room: Room? = null
        private set

    private var roomEventsJob: Job? = null
    private var cameraPreviewJob: Job? = null
    private var hearYourselfJob: Job? = null
    private var micEnableJob: Job? = null
    private val waitingArrivals = ConcurrentHashMap<String, Job>()

    private val _connectionState = MutableStateFlow<RoomConnectionState>(RoomConnectionState.Disconnected)
    val connectionState: StateFlow<RoomConnectionState> = _connectionState.asStateFlow()

    private val _streams = MutableStateFlow<List<StreamItem>>(emptyList())
    val streams: StateFlow<List<StreamItem>> = _streams.asStateFlow()

    private val _selectedAudioParticipantId = MutableStateFlow<String?>(null)
    val selectedAudioParticipantId: StateFlow<String?> = _selectedAudioParticipantId.asStateFlow()

    private val _streamQualities = MutableStateFlow<Map<String, StreamQuality>>(emptyMap())
    val streamQualities: StateFlow<Map<String, StreamQuality>> = _streamQualities.asStateFlow()

    private val _roomAlert = MutableStateFlow<RoomAlert?>(null)
    val roomAlert: StateFlow<RoomAlert?> = _roomAlert.asStateFlow()

    // Voice channel (ADR 0039)
    private val _isInVoice = MutableStateFlow(false)
    val isInVoice: StateFlow<Boolean> = _isInVoice.asStateFlow()

    private val _isMicrophoneMuted = MutableStateFlow(true)
    val isMicrophoneMuted: StateFlow<Boolean> = _isMicrophoneMuted.asStateFlow()

    private val _isDeafened = MutableStateFlow(false)
    val isDeafened: StateFlow<Boolean> = _isDeafened.asStateFlow()

    private val _isHearYourself = MutableStateFlow(false)
    val isHearYourself: StateFlow<Boolean> = _isHearYourself.asStateFlow()

    private val _activeSpeakers = MutableStateFlow<Set<String>>(emptySet())
    val activeSpeakers: StateFlow<Set<String>> = _activeSpeakers.asStateFlow()

    private val _voiceMembers = MutableStateFlow<List<VoiceMember>>(emptyList())
    val voiceMembers: StateFlow<List<VoiceMember>> = _voiceMembers.asStateFlow()

    // Local camera publishing (without screen share)
    private val _isCameraOn = MutableStateFlow(false)
    val isCameraOn: StateFlow<Boolean> = _isCameraOn.asStateFlow()

    private val _isFrontCamera = MutableStateFlow(true)
    val isFrontCamera: StateFlow<Boolean> = _isFrontCamera.asStateFlow()

    private val _localCameraTrack = MutableStateFlow<LocalVideoTrack?>(null)
    val localCameraTrack: StateFlow<LocalVideoTrack?> = _localCameraTrack.asStateFlow()

    private var localPreviewRenderer: SurfaceViewRenderer? = null

    val currentSound: StateFlow<String?> =
        soundboardManager?.currentSound ?: MutableStateFlow<String?>(null).asStateFlow()

    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val audioPrefs = context.getSharedPreferences("zoia_audio_settings", Context.MODE_PRIVATE)

    private val _micVolume = MutableStateFlow(audioPrefs.getFloat("mic_volume", 1.0f))
    val micVolume: StateFlow<Float> = _micVolume.asStateFlow()

    private val _outputVolume = MutableStateFlow(audioPrefs.getFloat("output_volume", 1.0f))
    val outputVolume: StateFlow<Float> = _outputVolume.asStateFlow()

    private var isAppBackgrounded = false
    private val _isInPipMode = MutableStateFlow(false)
    val isInPipMode: StateFlow<Boolean> = _isInPipMode.asStateFlow()
    private var currentRoomAway = false
    private var mutedBeforeDeafen: Boolean? = null
    private var deafenedBeforeHear: Boolean? = null
    private var mutedBeforeHear: Boolean? = null
    private var pendingKickReason: String? = null

    fun clearRoomAlert() {
        _roomAlert.value = null
    }

    fun setAppBackgrounded(backgrounded: Boolean) {
        if (isAppBackgrounded == backgrounded) return
        isAppBackgrounded = backgrounded
        applyVideoSubscriptions()
    }

    fun setInPipMode(inPip: Boolean) {
        if (_isInPipMode.value == inPip) return
        _isInPipMode.value = inPip
        applyVideoSubscriptions()
    }

    fun setStreamQuality(participantId: String, quality: StreamQuality) {
        _streamQualities.update { current ->
            if (quality == StreamQuality.AUTO) current - participantId else current + (participantId to quality)
        }
        updateStreamsList()
    }

    fun setMicVolume(volume: Float) {
        val clamped = volume.coerceIn(0.1f, 2.0f)
        _micVolume.value = clamped
        audioPrefs.edit().putFloat("mic_volume", clamped).apply()
        applyAudioVolumes()
    }

    fun setOutputVolume(volume: Float) {
        val clamped = volume.coerceIn(0.0f, 2.0f)
        _outputVolume.value = clamped
        audioPrefs.edit().putFloat("output_volume", clamped).apply()
        applyAudioVolumes()
    }

    fun applyAudioVolumes() {
        val micVol = _micVolume.value.toDouble()
        val outVol = _outputVolume.value.toDouble()
        val currentRoom = room ?: return

        try {
            currentRoom.localParticipant.audioTrackPublications.forEach { (_, track) ->
                if (track is AudioTrack) {
                    track.rtcTrack?.setVolume(micVol)
                }
            }

            currentRoom.remoteParticipants.values.forEach { participant ->
                participant.audioTrackPublications.forEach { (_, track) ->
                    if (track is AudioTrack) {
                        track.rtcTrack?.setVolume(outVol)
                    }
                }
            }
        } catch (_: Exception) {}
    }

    private val _availableOutputs = MutableStateFlow<List<AudioDevice>>(emptyList())
    val availableOutputs: StateFlow<List<AudioDevice>> = _availableOutputs.asStateFlow()

    private val _selectedOutput = MutableStateFlow<AudioDevice?>(null)
    val selectedOutput: StateFlow<AudioDevice?> = _selectedOutput.asStateFlow()

    private val _availableInputs = MutableStateFlow<List<AudioDeviceInfo>>(emptyList())
    val availableInputs: StateFlow<List<AudioDeviceInfo>> = _availableInputs.asStateFlow()

    private val _selectedInputId = MutableStateFlow<Int?>(null)
    val selectedInputId: StateFlow<Int?> = _selectedInputId.asStateFlow()
    private var selectedInputDevice: AudioDeviceInfo? = null

    fun refreshAudioDevices() {
        val audioSwitch = room?.audioSwitchHandler
        if (audioSwitch != null) {
            _availableOutputs.value = audioSwitch.availableAudioDevices
            _selectedOutput.value = audioSwitch.selectedAudioDevice
        }
        try {
            val inputs = audioManager.getDevices(AudioManager.GET_DEVICES_INPUTS).toList()
            _availableInputs.value = inputs
            val currentId = _selectedInputId.value
            if (currentId != null) {
                selectedInputDevice = inputs.firstOrNull { it.id == currentId }
            }
        } catch (_: Exception) {}
    }

    fun selectAudioOutput(device: AudioDevice) {
        val audioSwitch = room?.audioSwitchHandler
        if (audioSwitch != null) {
            audioSwitch.selectDevice(device)
            _selectedOutput.value = device
        } else {
            @Suppress("DEPRECATION")
            try {
                audioManager.isSpeakerphoneOn = (device is AudioDevice.Speakerphone)
            } catch (_: Exception) {}
        }
    }

    fun selectAudioInput(deviceInfo: AudioDeviceInfo?) {
        _selectedInputId.value = deviceInfo?.id
        selectedInputDevice = deviceInfo

        // Route via LiveKit's AudioSwitchHandler across all Android versions (API 29+)
        // so Bluetooth SCO, wired headsets, and built-in mic stay aligned.
        val audioSwitch = room?.audioSwitchHandler
        if (audioSwitch != null && deviceInfo != null) {
            val targetOutput: AudioDevice? = when (deviceInfo.type) {
                AudioDeviceInfo.TYPE_BLUETOOTH_SCO ->
                    audioSwitch.availableAudioDevices.firstOrNull { it is AudioDevice.BluetoothHeadset }
                AudioDeviceInfo.TYPE_WIRED_HEADSET,
                AudioDeviceInfo.TYPE_USB_HEADSET ->
                    audioSwitch.availableAudioDevices.firstOrNull { it is AudioDevice.WiredHeadset }
                AudioDeviceInfo.TYPE_BUILTIN_MIC ->
                    if (audioSwitch.selectedAudioDevice is AudioDevice.BluetoothHeadset) {
                        audioSwitch.availableAudioDevices.firstOrNull { it is AudioDevice.Speakerphone }
                            ?: audioSwitch.availableAudioDevices.firstOrNull { it is AudioDevice.Earpiece }
                    } else {
                        null
                    }
                else -> null
            }
            if (targetOutput != null) {
                audioSwitch.selectDevice(targetOutput)
                _selectedOutput.value = targetOutput
            }
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                if (deviceInfo == null) {
                    audioManager.clearCommunicationDevice()
                } else {
                    val commDevice = matchCommunicationEndpoint(deviceInfo)
                    if (commDevice != null) {
                        audioManager.setCommunicationDevice(commDevice)
                    }
                }
            } catch (_: Exception) {}
        }
    }

    private fun matchCommunicationEndpoint(input: AudioDeviceInfo): AudioDeviceInfo? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return null
        val candidates = audioManager.availableCommunicationDevices
        val wantedTypes = when (input.type) {
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO -> listOf(AudioDeviceInfo.TYPE_BLUETOOTH_SCO, AudioDeviceInfo.TYPE_BLE_HEADSET)
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET ->
                listOf(AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_USB_HEADSET, AudioDeviceInfo.TYPE_USB_DEVICE)
            AudioDeviceInfo.TYPE_BUILTIN_MIC ->
                listOf(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER, AudioDeviceInfo.TYPE_BUILTIN_EARPIECE)
            else -> listOf(input.type)
        }
        return candidates.firstOrNull { it.type in wantedTypes }
    }

    private var cameraShown: Set<String> = emptySet()
    private var micOn: Set<String> = emptySet()
    private var announcedWatching: String? = null

    var currentChannelId: String? = null
        private set

    fun updateLocalName(name: String) {
        try {
            room?.localParticipant?.updateName(name)
        } catch (_: Exception) {}
    }

    suspend fun connectToRoom(channelId: String? = null, isAway: Boolean = false) {
        disconnect()
        currentChannelId = channelId
        currentRoomAway = isAway
        pendingKickReason = null
        _connectionState.value = RoomConnectionState.Connecting

        try {
            val tokenResponse = apiClient.getToken(channelId)
            val newRoom = LiveKit.create(
                appContext = context,
                options = RoomOptions(
                    adaptiveStream = true,
                    dynacast = true
                )
            )
            room = newRoom
            try {
                newRoom.audioSwitchHandler?.audioDeviceChangeListener = { available, selected ->
                    _availableOutputs.value = available
                    _selectedOutput.value = selected
                }
                refreshAudioDevices()
            } catch (_: Exception) {}

            roomEventsJob = scope.launch {
                newRoom.events.events.collect { event ->
                    handleRoomEvent(event)
                }
            }

            newRoom.connect(tokenResponse.liveKitUrl, tokenResponse.token)
            _connectionState.value = RoomConnectionState.Connected(tokenResponse.room)
            if (isAway) {
                setMicrophoneMuted(true)
            } else {
                val ent = soundboardManager?.encodeEntranceAttributeValue()
                if (!ent.isNullOrEmpty()) {
                    try {
                        newRoom.localParticipant.updateAttributes(mapOf(ENTRANCE_ATTRIBUTE to ent))
                    } catch (_: Exception) {}
                }
            }
            updateStreamsList()
            applyAudioVolumes()
            try {
                BackgroundAudioService.start(context)
            } catch (_: Exception) {}
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            _connectionState.value = RoomConnectionState.Error(
                e.message ?: "Falha ao conectar à transmissão."
            )
        }
    }

    private fun handleRoomEvent(event: RoomEvent) {
        when (event) {
            is RoomEvent.ParticipantConnected -> {
                val id = event.participant.identity?.value
                if (id != null && !currentRoomAway) {
                    waitingArrivals[id]?.cancel()
                    waitingArrivals[id] = scope.launch {
                        delay(5_000)
                        waitingArrivals.remove(id)
                    }
                    tryPlayEntrance(event.participant)
                }
                updateStreamsList()
            }
            is RoomEvent.ParticipantDisconnected -> {
                val id = event.participant.identity?.value
                if (id != null) {
                    waitingArrivals.remove(id)?.cancel()
                    soundboardManager?.stopSender(id)
                }
                updateStreamsList()
            }
            is RoomEvent.ParticipantNameChanged,
            is RoomEvent.TrackUnsubscribed -> {
                updateStreamsList()
            }
            is RoomEvent.ParticipantAttributesChanged -> {
                room?.remoteParticipants?.values?.forEach { p ->
                    tryPlayEntrance(p)
                    checkSenderVoiceActive(p)
                }
                updateStreamsList()
            }
            is RoomEvent.TrackPublished,
            is RoomEvent.TrackUnpublished,
            is RoomEvent.TrackMuted,
            is RoomEvent.TrackUnmuted -> {
                val p = when (event) {
                    is RoomEvent.TrackPublished -> event.participant as? RemoteParticipant
                    is RoomEvent.TrackUnpublished -> event.participant as? RemoteParticipant
                    is RoomEvent.TrackMuted -> event.participant as? RemoteParticipant
                    is RoomEvent.TrackUnmuted -> event.participant as? RemoteParticipant
                    else -> null
                }
                if (p != null) {
                    tryPlayEntrance(p)
                    checkSenderVoiceActive(p)
                }
                updateStreamsList()
            }
            is RoomEvent.TrackSubscribed -> {
                updateStreamsList()
                applyAudioVolumes()
            }
            is RoomEvent.ActiveSpeakersChanged -> {
                _activeSpeakers.value = event.speakers.mapNotNull { it.identity?.value }.toSet()
                updateVoiceMembersOnly()
            }
            is RoomEvent.ParticipantPermissionsChanged -> {
                val local = room?.localParticipant
                if (local != null && event.participant == local &&
                    event.newPermissions?.canPublish == true &&
                    _isInVoice.value && !_isMicrophoneMuted.value &&
                    !_isDeafened.value && !currentRoomAway
                ) {
                    val micPub = local.getTrackPublication(Track.Source.MICROPHONE)
                    if (micPub == null || micPub.muted) {
                        syncMicrophoneEnabled(true)
                    }
                }
                updateStreamsList()
            }
            is RoomEvent.DataReceived -> {
                handleDataReceived(event)
            }
            is RoomEvent.Disconnected -> {
                val kickReason = pendingKickReason
                pendingKickReason = null
                if (kickReason != null || event.reason == DisconnectReason.PARTICIPANT_REMOVED) {
                    val msg = when (kickReason) {
                        "idle" -> "Você saiu do canal por inatividade."
                        "elsewhere" -> "Sua conta entrou em um canal em outro aparelho."
                        else -> "Você foi desconectado do canal por um admin."
                    }
                    _roomAlert.value = RoomAlert.Kicked(kickReason ?: "admin", msg)
                }
                cleanupDisconnectedRoom()
            }
            else -> Unit
        }
    }

    private fun cleanupDisconnectedRoom() {
        stopSoundboardPlayback()
        stopHearYourselfInternal()
        cameraPreviewJob?.cancel()
        cameraPreviewJob = null
        micEnableJob?.cancel()
        micEnableJob = null
        _localCameraTrack.value = null
        _isCameraOn.value = false
        _isInVoice.value = false
        _isMicrophoneMuted.value = true
        _isDeafened.value = false
        try {
            BackgroundAudioService.stop(context)
        } catch (_: Exception) {}
        _connectionState.value = RoomConnectionState.Disconnected
        _streams.value = emptyList()
        _voiceMembers.value = emptyList()
        _selectedAudioParticipantId.value = null
        cameraShown = emptySet()
        micOn = emptySet()
        announcedWatching = null
    }

    private fun handleDataReceived(event: RoomEvent.DataReceived) {
        val text = try {
            String(event.data, Charsets.UTF_8)
        } catch (_: Exception) {
            return
        }

        when (event.topic) {
            KICK_TOPIC -> {
                if (event.participant == null) {
                    try {
                        val json = Json.parseToJsonElement(text).jsonObject
                        pendingKickReason = json["reason"]?.jsonPrimitive?.content ?: "admin"
                    } catch (_: Exception) {
                        pendingKickReason = "admin"
                    }
                }
            }
            MOVE_TOPIC -> {
                if (event.participant == null) {
                    try {
                        val json = Json.parseToJsonElement(text).jsonObject
                        val targetChannel = json["channel"]?.jsonPrimitive?.content ?: return
                        val reason = json["reason"]?.jsonPrimitive?.content
                        val msg = if (reason == "idle") {
                            "Você foi movido para o canal de ausentes por inatividade."
                        } else {
                            "Um admin moveu você para outro canal."
                        }
                        _roomAlert.value = RoomAlert.Moved(targetChannel, reason, msg)
                        scope.launch {
                            connectToRoom(targetChannel, isAway = reason == "idle")
                        }
                    } catch (_: Exception) {}
                }
            }
            SOUNDBOARD_TOPIC -> {
                if (_isDeafened.value || currentRoomAway) return
                val sender = event.participant ?: return
                val senderId = sender.identity?.value ?: return
                if (!isParticipantSpeakingInVoice(sender)) return
                soundboardManager?.playIncoming(senderId, text, isEntrance = false)
            }
        }
    }

    private fun isParticipantSpeakingInVoice(p: RemoteParticipant): Boolean {
        if (p.attributes[VOICE_ATTRIBUTE] != "1") return false
        val micPub = p.audioTrackPublications.firstOrNull { it.first.source == Track.Source.MICROPHONE }
        return micPub != null && !micPub.first.muted
    }

    private fun checkSenderVoiceActive(p: RemoteParticipant) {
        val id = p.identity?.value ?: return
        if (!isParticipantSpeakingInVoice(p)) {
            soundboardManager?.stopSender(id)
        }
    }

    private fun tryPlayEntrance(p: RemoteParticipant) {
        val id = p.identity?.value ?: return
        if (_isDeafened.value || currentRoomAway || !waitingArrivals.containsKey(id)) return
        val rawEntrance = p.attributes[ENTRANCE_ATTRIBUTE] ?: return
        if (!isParticipantSpeakingInVoice(p)) return
        waitingArrivals.remove(id)?.cancel()
        soundboardManager?.playIncoming(id, rawEntrance, isEntrance = true)
    }

    fun sendSoundboard(sound: SoundItem) {
        val currentRoom = room ?: return
        val sb = soundboardManager ?: return
        if (!_isInVoice.value || _isMicrophoneMuted.value || currentRoomAway) return
        val payload = sb.encodePlayPayload(sound)
        val localId = currentRoom.localParticipant.identity?.value ?: "local"
        val cut = im.zoia.soundboard.effectivePlaySeconds(
            sb.playCutSeconds.value.toDouble().let { minOf(it, sound.seconds ?: it) },
            sb.localCutSeconds.value.toDouble()
        )
        sb.playSound(localId, sound, cut)
        scope.launch {
            try {
                currentRoom.localParticipant.publishData(
                    data = payload,
                    reliability = DataPublishReliability.RELIABLE,
                    topic = SOUNDBOARD_TOPIC
                )
            } catch (_: Exception) {}
        }
    }

    fun setEntranceSound(sound: SoundItem?) {
        soundboardManager?.setEntranceSound(sound)
        val encoded = soundboardManager?.encodeEntranceAttributeValue() ?: ""
        try {
            room?.localParticipant?.updateAttributes(mapOf(ENTRANCE_ATTRIBUTE to encoded))
        } catch (_: Exception) {}
    }

    private fun stopSoundboardPlayback() {
        waitingArrivals.values.forEach { it.cancel() }
        waitingArrivals.clear()
        soundboardManager?.stopAll()
    }

    private fun updateStreamsList() {
        val currentRoom = room ?: return
        val activeAudioId = _selectedAudioParticipantId.value
        val qualities = _streamQualities.value
        val deafened = _isDeafened.value

        val people = currentRoom.remoteParticipants.values
            .filter { it.identity?.value != null }
            .groupBy { ownerIdentity(it.identity!!.value) }

        val items = people.mapNotNull { (owner, participants) ->
            val human = participants.firstOrNull { it.identity?.value == owner }
            val ingress = participants.firstOrNull { it.identity?.value != owner }

            val inVoice = human?.attributes?.get(VOICE_ATTRIBUTE) == "1"
            val hasCameraPub = human?.videoTrackPublications?.any { (pub, _) ->
                pub.source == Track.Source.CAMERA
            } == true

            val feeds = pickFeeds(
                video = feedsOf<VideoTrack>(human, ingress) { it.videoTrackPublications },
                audio = feedsOf<AudioTrack>(human, ingress) { it.audioTrackPublications },
                inVoice = inVoice
            )

            // In voice (ADR 0039), everyone in voice is heard unless deafened
            if (inVoice) {
                human?.audioTrackPublications?.forEach { (publication, track) ->
                    if (publication.source == Track.Source.MICROPHONE) {
                        (track as? AudioTrack)?.enabled = !deafened
                    }
                }
            }

            if (feeds.screen == null && !hasCameraPub &&
                feeds.screenAudio == null && feeds.mic == null
            ) {
                return@mapNotNull null
            }

            val hasAudio = feeds.screenAudio != null || feeds.mic != null
            val isAudioActive = (owner == activeAudioId) || (activeAudioId == null && hasAudio)
            val ownMicOn = owner in micOn

            // One person's screen audio is heard at a time; deafen preserves stream audio.
            participants.forEach { participant ->
                participant.audioTrackPublications.forEach { (publication, track) ->
                    if (publication.source != Track.Source.MICROPHONE) {
                        (track as? AudioTrack)?.let {
                            it.enabled = isAudioActive && it == feeds.screenAudio
                        }
                    } else if (!inVoice) {
                        (track as? AudioTrack)?.let {
                            it.enabled = isAudioActive && (it == feeds.mic && ownMicOn)
                        }
                    }
                }
            }

            val displayName = (human ?: ingress)?.name?.takeIf { it.isNotBlank() } ?: owner

            StreamItem(
                participantId = owner,
                participantName = displayName,
                screenTrack = feeds.screen,
                cameraTrack = feeds.camera,
                hasCamera = hasCameraPub,
                hasScreenAudio = feeds.screenAudio != null,
                hasMic = feeds.mic != null,
                isAudioActive = isAudioActive,
                micOn = ownMicOn,
                cameraShown = owner in cameraShown && hasCameraPub,
                quality = qualities[owner] ?: StreamQuality.AUTO,
                avatar = human?.attributes?.get(AVATAR_ATTRIBUTE)
            )
        }

        if (_selectedAudioParticipantId.value == null && items.isNotEmpty()) {
            _selectedAudioParticipantId.value =
                (items.firstOrNull { it.screenTrack != null } ?: items.first()).participantId
        }

        _streams.value = items
        updateVoiceMembersOnly()
        applyVideoSubscriptions(items)

        val watching = watchingValue(
            items.filter { it.screenTrack != null || it.cameraShown }.map { it.participantId }
        )
        if (watching != announcedWatching) {
            announcedWatching = watching
            try {
                currentRoom.localParticipant.updateAttributes(mapOf(WATCHING_ATTRIBUTE to watching))
            } catch (_: Exception) {
                announcedWatching = null
            }
        }
    }

    private fun updateVoiceMembersOnly() {
        val currentRoom = room ?: return
        val activeSpeakersSet = _activeSpeakers.value
        val voiceList = mutableListOf<VoiceMember>()

        if (_isInVoice.value) {
            val local = currentRoom.localParticipant
            voiceList.add(
                VoiceMember(
                    identity = local.identity?.value ?: "local",
                    name = local.name?.takeIf { it.isNotBlank() } ?: "Você",
                    isSpeaking = local.identity?.value in activeSpeakersSet,
                    isMuted = _isMicrophoneMuted.value,
                    isDeafened = _isDeafened.value,
                    isLocal = true,
                    avatar = local.attributes[AVATAR_ATTRIBUTE]
                )
            )
        }

        val people = currentRoom.remoteParticipants.values
            .filter { it.identity?.value != null }
            .groupBy { ownerIdentity(it.identity!!.value) }

        people.forEach { (owner, participants) ->
            val human = participants.firstOrNull { it.identity?.value == owner }
            val inVoice = human?.attributes?.get(VOICE_ATTRIBUTE) == "1"
            if (inVoice) {
                val micPub = human?.audioTrackPublications?.firstOrNull { it.first.source == Track.Source.MICROPHONE }
                val isMuted = micPub?.first?.muted != false || micPub.second == null
                val isDeafened = human?.attributes?.get(DEAFENED_ATTRIBUTE) == "1"
                val displayName = human?.name?.takeIf { it.isNotBlank() } ?: owner
                voiceList.add(
                    VoiceMember(
                        identity = owner,
                        name = displayName,
                        isSpeaking = owner in activeSpeakersSet,
                        isMuted = isMuted,
                        isDeafened = isDeafened,
                        isLocal = false,
                        avatar = human?.attributes?.get(AVATAR_ATTRIBUTE)
                    )
                )
            }
        }
        _voiceMembers.value = voiceList
    }

    private fun applyVideoSubscriptions(items: List<StreamItem> = _streams.value) {
        val currentRoom = room ?: return
        val inPip = _isInPipMode.value
        val pauseVideoForBackground = isAppBackgrounded && !inPip
        val activeTiles = items.count {
            (it.screenTrack != null || it.cameraShown) && it.quality != StreamQuality.AUDIO_ONLY
        }
        val qualities = _streamQualities.value

        currentRoom.remoteParticipants.values.forEach { participant ->
            val id = participant.identity?.value ?: return@forEach
            val owner = ownerIdentity(id)
            val fromIngress = id != owner
            val qualityPref = qualities[owner] ?: StreamQuality.AUTO

            participant.videoTrackPublications.forEach { (pub, _) ->
                val remotePub = pub as? RemoteTrackPublication ?: return@forEach
                val isCamera = !fromIngress && pub.source == Track.Source.CAMERA
                val shouldSubscribe = if (pauseVideoForBackground || qualityPref == StreamQuality.AUDIO_ONLY) {
                    false
                } else if (isCamera) {
                    owner in cameraShown
                } else {
                    true
                }

                try {
                    if (remotePub.subscribed != shouldSubscribe) {
                        remotePub.setSubscribed(shouldSubscribe)
                    }
                    if (shouldSubscribe) {
                        val targetQuality = when {
                            inPip || qualityPref == StreamQuality.LOW -> VideoQuality.LOW
                            qualityPref == StreamQuality.HIGH -> VideoQuality.HIGH
                            activeTiles > 2 -> VideoQuality.LOW
                            activeTiles == 2 -> VideoQuality.MEDIUM
                            else -> VideoQuality.HIGH
                        }
                        remotePub.setVideoQuality(targetQuality)
                    }
                } catch (_: Exception) {}
            }
        }
    }

    private inline fun <reified T : Track> feedsOf(
        human: RemoteParticipant?,
        ingress: RemoteParticipant?,
        publications: (RemoteParticipant) -> List<Pair<io.livekit.android.room.track.TrackPublication, Track?>>
    ): List<Feed<T>> =
        listOfNotNull(human?.let { it to false }, ingress?.let { it to true })
            .flatMap { (participant, fromIngress) ->
                publications(participant).mapNotNull { (publication, track) ->
                    (track as? T)?.let { Feed(publication.source, it, fromIngress) }
                }
            }

    fun initVideoRenderer(renderer: SurfaceViewRenderer) {
        room?.initVideoRenderer(renderer)
    }

    fun registerLocalPreviewRenderer(renderer: SurfaceViewRenderer?) {
        localPreviewRenderer = renderer
    }

    fun selectAudio(participantId: String) {
        _selectedAudioParticipantId.value = participantId
        updateStreamsList()
    }

    fun toggleCamera(participantId: String) {
        cameraShown = if (participantId in cameraShown) cameraShown - participantId
        else cameraShown + participantId
        updateStreamsList()
    }

    fun toggleMic(participantId: String) {
        micOn = if (participantId in micOn) micOn - participantId else micOn + participantId
        updateStreamsList()
    }

    // ---- Local Camera Publishing (without screen share) ----

    suspend fun startCamera(): Boolean {
        val currentRoom = room ?: return false
        if (_isCameraOn.value) return true
        val channelId = currentChannelId

        return try {
            val claim = apiClient.claimStage(channelId)
            if (!claim.ok) {
                _roomAlert.value = RoomAlert.Notice("Não foi possível obter permissão de câmera no canal.", isError = true)
                return false
            }

            val position = if (_isFrontCamera.value) CameraPosition.FRONT else CameraPosition.BACK
            val options = LocalVideoTrackOptions(
                position = position,
                captureParams = VideoCaptureParameter(1280, 720, 30)
            )
            val track = currentRoom.localParticipant.createVideoTrack(
                name = "camera",
                options = options
            )
            val publishOptions = VideoTrackPublishOptions(
                videoEncoding = VideoEncoding(1_500_000, 30),
                simulcast = true,
                source = Track.Source.CAMERA
            )
            currentRoom.localParticipant.publishVideoTrack(track, publishOptions)
            _localCameraTrack.value = track
            _isCameraOn.value = true
            startCameraPreviewLoop(channelId)
            true
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            stopCamera()
            _roomAlert.value = RoomAlert.Notice("Falha ao ligar câmera: ${e.message ?: "erro desconhecido"}", isError = true)
            false
        }
    }

    fun switchCamera() {
        val track = _localCameraTrack.value ?: return
        val nextFront = !_isFrontCamera.value
        _isFrontCamera.value = nextFront
        try {
            track.switchCamera(position = if (nextFront) CameraPosition.FRONT else CameraPosition.BACK)
        } catch (_: Exception) {}
    }

    suspend fun stopCamera() {
        cameraPreviewJob?.cancel()
        cameraPreviewJob = null
        val track = _localCameraTrack.value
        _localCameraTrack.value = null
        _isCameraOn.value = false
        val currentRoom = room
        val channelId = currentChannelId
        if (track != null) {
            try {
                currentRoom?.localParticipant?.unpublishTrack(track, stopOnUnpublish = true)
                track.stop()
                track.dispose()
            } catch (_: Exception) {}
        }
        if (channelId != null || currentRoom != null) {
            try {
                apiClient.releaseStage(channelId)
            } catch (_: Exception) {}
        }
    }

    private fun startCameraPreviewLoop(channelId: String?) {
        cameraPreviewJob?.cancel()
        cameraPreviewJob = scope.launch(Dispatchers.Main) {
            delay(2_000)
            while (isActive && _isCameraOn.value) {
                val renderer = localPreviewRenderer
                if (renderer != null) {
                    try {
                        renderer.addFrameListener(
                            object : EglRenderer.FrameListener {
                                override fun onFrame(bitmap: Bitmap?) {
                                    try {
                                        renderer.removeFrameListener(this)
                                    } catch (_: Exception) {}
                                    if (bitmap != null && _isCameraOn.value) {
                                        scope.launch(Dispatchers.IO) {
                                            try {
                                                val scaled = Bitmap.createScaledBitmap(bitmap, 320, 180, true)
                                                val baos = ByteArrayOutputStream()
                                                scaled.compress(Bitmap.CompressFormat.JPEG, 70, baos)
                                                if (scaled !== bitmap) scaled.recycle()
                                                val bytes = baos.toByteArray()
                                                if (bytes.size <= 64 * 1024) {
                                                    apiClient.uploadStagePreview(channelId, bytes)
                                                }
                                            } catch (_: Exception) {}
                                        }
                                    }
                                }
                            },
                            0.25f
                        )
                    } catch (_: Exception) {}
                }
                delay(15_000)
            }
        }
    }

    // ---- Voice & Deafen & Hear Yourself ----

    suspend fun joinVoice(unmute: Boolean = false): Boolean {
        val channelId = currentChannelId
        val currentRoom = room ?: return false
        return try {
            val res = apiClient.joinVoice(channelId)
            if (res.ok) {
                _isInVoice.value = true
                try {
                    BackgroundAudioService.start(context, includeMicrophone = true)
                } catch (_: Exception) {}
                if (currentRoomAway) {
                    _isMicrophoneMuted.value = true
                } else if (unmute) {
                    if (_isDeafened.value && !_isHearYourself.value) {
                        setDeafened(false)
                    }
                    _isMicrophoneMuted.value = false
                }
                if (!_isMicrophoneMuted.value && !_isDeafened.value) {
                    enableMicrophoneWithRetry(currentRoom)
                }
                if (!currentRoomAway && !_isMicrophoneMuted.value && !_isDeafened.value) {
                    soundboardManager?.entranceSound?.value?.let { ent ->
                        val localId = currentRoom.localParticipant.identity?.value ?: "local"
                        soundboardManager.playSound(localId, ent, MAX_ENTRANCE_SECONDS)
                    }
                }
                updateStreamsList()
                true
            } else {
                _roomAlert.value = RoomAlert.Notice("Não foi possível entrar no canal de voz.", isError = true)
                false
            }
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            android.util.Log.w("LiveKitRoomManager", "joinVoice failed", e)
            _roomAlert.value = RoomAlert.Notice("Não foi possível entrar no canal de voz.", isError = true)
            false
        }
    }

    private suspend fun enableMicrophoneWithRetry(targetRoom: Room) {
        try {
            targetRoom.localParticipant.setMicrophoneEnabled(true)
            applyAudioVolumes()
        } catch (e: Exception) {
            if (e is CancellationException) throw e
            android.util.Log.w("LiveKitRoomManager", "Initial setMicrophoneEnabled(true) failed, waiting for permission sync", e)
            // Server updates canPublishSources asynchronously over LiveKit signaling after POST /api/voice.
            // ParticipantPermissionsChanged also triggers syncMicrophoneEnabled(true); add a bounded fallback retry.
            delay(650)
            if (room === targetRoom && _isInVoice.value && !_isMicrophoneMuted.value && !_isDeafened.value) {
                try {
                    targetRoom.localParticipant.setMicrophoneEnabled(true)
                    applyAudioVolumes()
                } catch (retryErr: Exception) {
                    if (retryErr is CancellationException) throw retryErr
                    android.util.Log.e("LiveKitRoomManager", "setMicrophoneEnabled(true) failed after retry", retryErr)
                    _isMicrophoneMuted.value = true
                    _roomAlert.value = RoomAlert.Notice("Não foi possível ativar o microfone neste aparelho.", isError = true)
                    updateVoiceMembersOnly()
                }
            }
        }
    }

    private fun syncMicrophoneEnabled(enabled: Boolean) {
        micEnableJob?.cancel()
        val currentRoom = room ?: return
        micEnableJob = scope.launch {
            if (enabled) {
                enableMicrophoneWithRetry(currentRoom)
            } else {
                try {
                    currentRoom.localParticipant.setMicrophoneEnabled(false)
                } catch (_: Exception) {}
            }
        }
    }

    suspend fun leaveVoice() {
        val channelId = currentChannelId
        val currentRoom = room
        micEnableJob?.cancel()
        micEnableJob = null
        stopHearYourselfInternal()
        room?.localParticipant?.identity?.value?.let { soundboardManager?.stopSender(it) }
        try {
            currentRoom?.localParticipant?.setMicrophoneEnabled(false)
            apiClient.leaveVoice(channelId)
        } catch (_: Exception) {}
        _isInVoice.value = false
        _isMicrophoneMuted.value = true
        setDeafened(false)
        if (currentRoom != null) {
            try {
                BackgroundAudioService.start(context, includeMicrophone = false)
            } catch (_: Exception) {}
        }
        updateStreamsList()
    }

    fun setMicrophoneMuted(muted: Boolean) {
        if (!muted && _isDeafened.value && !_isHearYourself.value) {
            setDeafened(false)
        }
        _isMicrophoneMuted.value = muted
        if (muted) {
            room?.localParticipant?.identity?.value?.let { soundboardManager?.stopSender(it) }
        }
        if (_isInVoice.value) {
            syncMicrophoneEnabled(!muted)
        }
        updateVoiceMembersOnly()
    }

    fun toggleMicrophone() {
        setMicrophoneMuted(!_isMicrophoneMuted.value)
    }

    fun setDeafened(deafened: Boolean) {
        if (_isDeafened.value == deafened) return
        _isDeafened.value = deafened
        if (deafened) {
            mutedBeforeDeafen = _isMicrophoneMuted.value
            if (!_isMicrophoneMuted.value) {
                setMicrophoneMuted(true)
            }
            stopSoundboardPlayback()
        } else {
            val prevMuted = mutedBeforeDeafen
            mutedBeforeDeafen = null
            if (prevMuted == false && _isInVoice.value) {
                setMicrophoneMuted(false)
            }
        }
        try {
            room?.localParticipant?.updateAttributes(
                mapOf(DEAFENED_ATTRIBUTE to if (deafened) "1" else "")
            )
        } catch (_: Exception) {}
        updateStreamsList()
    }

    fun toggleDeafened() {
        setDeafened(!_isDeafened.value)
    }

    fun setHearYourself(enabled: Boolean) {
        if (_isHearYourself.value == enabled) return
        if (enabled) {
            deafenedBeforeHear = _isDeafened.value
            mutedBeforeHear = _isMicrophoneMuted.value
            _isHearYourself.value = true
            setDeafened(true)
            startHearYourselfLoop()
        } else {
            stopHearYourselfInternal()
        }
    }

    private fun startHearYourselfLoop() {
        hearYourselfJob?.cancel()
        hearYourselfJob = scope.launch(Dispatchers.IO) {
            val sampleRate = 48_000
            val minRecBuf = AudioRecord.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            ).coerceAtLeast(3840)
            val minPlayBuf = AndroidAudioTrack.getMinBufferSize(
                sampleRate,
                AudioFormat.CHANNEL_OUT_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            ).coerceAtLeast(3840)

            var recorder: AudioRecord? = null
            var player: AndroidAudioTrack? = null
            try {
                recorder = AudioRecord(
                    MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                    sampleRate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    minRecBuf * 2
                )
                if (recorder.state != AudioRecord.STATE_INITIALIZED) {
                    scope.launch(Dispatchers.Main) { stopHearYourselfInternal() }
                    return@launch
                }
                selectedInputDevice?.let { preferred ->
                    try { recorder.setPreferredDevice(preferred) } catch (_: Exception) {}
                }

                player = AndroidAudioTrack.Builder()
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_MEDIA)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                            .build()
                    )
                    .setAudioFormat(
                        AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sampleRate)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                            .build()
                    )
                    .setBufferSizeInBytes(minPlayBuf * 2)
                    .setTransferMode(AndroidAudioTrack.MODE_STREAM)
                    .build()

                recorder.startRecording()
                player.play()

                val buffer = ShortArray(960)
                while (isActive && _isHearYourself.value) {
                    val read = recorder.read(buffer, 0, buffer.size)
                    if (read > 0) {
                        val gain = _micVolume.value
                        if (gain != 1.0f) {
                            for (i in 0 until read) {
                                val scaled = (buffer[i] * gain).roundToInt()
                                buffer[i] = scaled.coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
                            }
                        }
                        player.write(buffer, 0, read)
                    }
                }
            } catch (_: SecurityException) {
                scope.launch(Dispatchers.Main) { stopHearYourselfInternal() }
            } catch (_: Exception) {
                scope.launch(Dispatchers.Main) { stopHearYourselfInternal() }
            } finally {
                try {
                    recorder?.stop()
                } catch (_: Exception) {}
                try {
                    recorder?.release()
                } catch (_: Exception) {}
                try {
                    player?.stop()
                } catch (_: Exception) {}
                try {
                    player?.release()
                } catch (_: Exception) {}
            }
        }
    }

    private fun stopHearYourselfInternal() {
        val wasOn = _isHearYourself.value
        _isHearYourself.value = false
        hearYourselfJob?.cancel()
        hearYourselfJob = null
        if (wasOn) {
            val prevDeaf = deafenedBeforeHear
            val prevMute = mutedBeforeHear
            deafenedBeforeHear = null
            mutedBeforeHear = null
            if (prevDeaf == false) {
                setDeafened(false)
            }
            if (prevMute == false && _isInVoice.value) {
                setMicrophoneMuted(false)
            }
        }
    }

    fun disconnect() {
        roomEventsJob?.cancel()
        roomEventsJob = null
        cameraPreviewJob?.cancel()
        cameraPreviewJob = null
        micEnableJob?.cancel()
        micEnableJob = null
        stopHearYourselfInternal()

        val wasCameraOn = _isCameraOn.value
        val wasInVoice = _isInVoice.value
        val channelId = currentChannelId
        val localCam = _localCameraTrack.value
        _localCameraTrack.value = null
        _isCameraOn.value = false

        if (localCam != null) {
            try {
                room?.localParticipant?.unpublishTrack(localCam, stopOnUnpublish = true)
                localCam.stop()
                localCam.dispose()
            } catch (_: Exception) {}
        }

        if (wasInVoice || wasCameraOn) {
            scope.launch {
                if (wasCameraOn) {
                    try { apiClient.releaseStage(channelId) } catch (_: Exception) {}
                }
                if (wasInVoice) {
                    try { apiClient.leaveVoice(channelId) } catch (_: Exception) {}
                }
            }
        }

        stopSoundboardPlayback()
        try {
            BackgroundAudioService.stop(context)
        } catch (_: Exception) {}
        try {
            room?.remoteParticipants?.values?.forEach { participant ->
                participant.audioTrackPublications.forEach { (_, track) ->
                    (track as? AudioTrack)?.enabled = false
                }
            }
            room?.disconnect()
            room?.release()
        } catch (_: Exception) {}
        room = null
        currentChannelId = null
        currentRoomAway = false
        pendingKickReason = null
        _connectionState.value = RoomConnectionState.Disconnected
        _streams.value = emptyList()
        _selectedAudioParticipantId.value = null
        _isInVoice.value = false
        _isMicrophoneMuted.value = true
        _isDeafened.value = false
        _activeSpeakers.value = emptySet()
        _voiceMembers.value = emptyList()
        cameraShown = emptySet()
        micOn = emptySet()
        announcedWatching = null
    }
}
