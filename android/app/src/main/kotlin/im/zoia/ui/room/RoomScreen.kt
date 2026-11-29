package im.zoia.ui.room

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.os.Build
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.VolumeMute
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.AdminPanelSettings
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.CallEnd
import androidx.compose.material.icons.filled.Cameraswitch
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Fullscreen
import androidx.compose.material.icons.filled.GraphicEq
import androidx.compose.material.icons.filled.Headset
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.MusicNote
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.PowerSettingsNew
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material.icons.filled.VideocamOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.ContextCompat
import coil.compose.AsyncImage
import coil.request.ImageRequest
import im.zoia.api.ApiException
import im.zoia.api.RoomInfo
import im.zoia.api.ZoiaApiClient
import im.zoia.auth.SessionManager
import im.zoia.auth.SessionState
import im.zoia.livekit.LiveKitRoomManager
import im.zoia.livekit.RoomAlert
import im.zoia.livekit.RoomConnectionState
import im.zoia.livekit.StreamItem
import im.zoia.livekit.StreamQuality
import im.zoia.livekit.VoiceMember
import im.zoia.livekit.pickPipVideoStream
import im.zoia.ui.admin.AdminDialog
import im.zoia.ui.audio.AudioSettingsDialog
import im.zoia.ui.chat.ChatPanel
import im.zoia.ui.common.UserAvatar
import im.zoia.ZoiaApp
import im.zoia.schedule.isEventLive
import im.zoia.ui.notifications.NotificationBellSheet
import im.zoia.ui.profile.ProfileDialog
import im.zoia.ui.schedule.BirthdayPromptDialog
import im.zoia.ui.schedule.ScheduleDialog
import im.zoia.ui.soundboard.SoundboardSheet
import im.zoia.ui.update.UpdateDialog
import io.livekit.android.room.track.LocalVideoTrack
import io.livekit.android.room.track.VideoTrack
import livekit.org.webrtc.SurfaceViewRenderer
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

@Composable
fun RoomScreen(
    roomManager: LiveKitRoomManager,
    sessionManager: SessionManager,
    apiClient: ZoiaApiClient,
    onEnterPiP: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val configuration = LocalConfiguration.current
    val isCompact = configuration.screenWidthDp < 600
    val isLandscape = configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
    val sessionState by sessionManager.sessionState.collectAsState()
    val updateManager = remember { ZoiaApp.instance.updateManager }
    val updateState by updateManager.updateState.collectAsState()

    LaunchedEffect(Unit) {
        updateManager.checkForUpdates(silent = true)
    }
    val currentDeviceName = (sessionState as? SessionState.Authenticated)?.deviceName
        ?: sessionManager.getSavedDisplayName()
        ?: "Dispositivo"

    val connectionState by roomManager.connectionState.collectAsState()
    val streams by roomManager.streams.collectAsState()
    val selectedAudioId by roomManager.selectedAudioParticipantId.collectAsState()
    val isInVoice by roomManager.isInVoice.collectAsState()
    val isMicMuted by roomManager.isMicrophoneMuted.collectAsState()
    val isDeafened by roomManager.isDeafened.collectAsState()
    val isCameraOn by roomManager.isCameraOn.collectAsState()
    val isFrontCamera by roomManager.isFrontCamera.collectAsState()
    val localCameraTrack by roomManager.localCameraTrack.collectAsState()
    val activeSpeakers by roomManager.activeSpeakers.collectAsState()
    val voiceMembers by roomManager.voiceMembers.collectAsState()
    val currentSound by roomManager.currentSound.collectAsState()
    val roomAlert by roomManager.roomAlert.collectAsState()
    val isInPipMode by roomManager.isInPipMode.collectAsState()

    val uiPrefs = remember { context.getSharedPreferences("zoia_ui_prefs", Context.MODE_PRIVATE) }
    var callBarVertical by remember { mutableStateOf(uiPrefs.getBoolean("call_bar_vertical", false)) }
    var callBarLarge by remember { mutableStateOf(uiPrefs.getBoolean("call_bar_large", true)) }
    var callBarOffsetX by remember { mutableStateOf(uiPrefs.getFloat("call_bar_offset_x", 0f)) }
    var callBarOffsetY by remember { mutableStateOf(uiPrefs.getFloat("call_bar_offset_y", 0f)) }
    var rootBoxSize by remember { mutableStateOf(IntSize.Zero) }
    var verticalBarSize by remember { mutableStateOf(IntSize.Zero) }

    fun setCallBarVerticalPref(vertical: Boolean) {
        callBarVertical = vertical
        uiPrefs.edit().putBoolean("call_bar_vertical", vertical).apply()
    }

    fun setCallBarLargePref(large: Boolean) {
        callBarLarge = large
        uiPrefs.edit().putBoolean("call_bar_large", large).apply()
    }

    fun resetCallBarPositionPref() {
        callBarOffsetX = 0f
        callBarOffsetY = 0f
        uiPrefs.edit()
            .putFloat("call_bar_offset_x", 0f)
            .putFloat("call_bar_offset_y", 0f)
            .apply()
    }

    val micPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) {
            scope.launch {
                roomManager.joinVoice(unmute = true)
            }
        }
    }

    val cameraPermissionLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) { isGranted ->
        if (isGranted) {
            scope.launch {
                roomManager.startCamera()
            }
        }
    }

    val notificationCenter = remember { ZoiaApp.instance.notificationCenter }
    val notificationPermLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) {
        notificationCenter.refreshSystemStatus()
    }

    var availableRooms by remember { mutableStateOf<List<RoomInfo>>(emptyList()) }
    var roomsError by remember { mutableStateOf<String?>(null) }
    var roomsMax by remember { mutableIntStateOf(5) }
    var roomsCeiling by remember { mutableIntStateOf(20) }
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    var showProfileDialog by remember { mutableStateOf(false) }
    var showAdminDialog by remember { mutableStateOf(false) }
    var showAudioSettingsDialog by remember { mutableStateOf(false) }
    var showScheduleDialog by remember { mutableStateOf(false) }
    var showBellSheet by remember { mutableStateOf(false) }
    var showSoundboardSheet by remember { mutableStateOf(false) }
    var showTopOverflowMenu by remember { mutableStateOf(false) }
    var dismissedBirthdayPrompt by remember { mutableStateOf(false) }
    var fullscreenTile by remember { mutableStateOf<Tile?>(null) }
    var pendingApprovalsCount by remember { mutableIntStateOf(0) }

    val chatManager = remember { ZoiaApp.instance.chatManager }
    val soundboardManager = remember { ZoiaApp.instance.soundboardManager }
    val presenceManager = remember { ZoiaApp.instance.presenceManager }
    val scheduleManager = remember { ZoiaApp.instance.scheduleManager }
    val chosenPresence by presenceManager.chosenStatus.collectAsState()
    val peoplePresence by presenceManager.peoplePresence.collectAsState()
    val drawerChats by chatManager.chats.collectAsState()
    val drawerDirectChats by chatManager.directChats.collectAsState()
    val drawerActiveChatId by chatManager.activeChatId.collectAsState()
    val drawerSilencedChatIds by chatManager.silencedChatIds.collectAsState()
    val scheduleEvents by scheduleManager.events.collectAsState()
    val unreadNotifications by notificationCenter.unreadCount.collectAsState()
    val showBirthdayConfetti by notificationCenter.showBirthdayConfetti.collectAsState()
    val pendingOpenChatId by notificationCenter.pendingOpenChatId.collectAsState()
    val pendingJoinChannelId by notificationCenter.pendingJoinChannelId.collectAsState()
    var isChatOpen by remember { mutableStateOf(!isCompact) }
    var isBrowsingHome by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !uiPrefs.getBoolean("asked_post_notifications", false)
        ) {
            uiPrefs.edit().putBoolean("asked_post_notifications", true).apply()
            val granted = ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
            if (!granted) {
                notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
    }

    LaunchedEffect(isChatOpen, isInPipMode) {
        notificationCenter.isChatUiVisible = isChatOpen && !isInPipMode
    }

    LaunchedEffect(pendingOpenChatId) {
        val chatId = pendingOpenChatId ?: return@LaunchedEffect
        notificationCenter.consumePendingOpenChat()
        chatManager.selectChat(chatId)
        isChatOpen = true
    }

    LaunchedEffect(pendingJoinChannelId) {
        val channelId = pendingJoinChannelId ?: return@LaunchedEffect
        notificationCenter.consumePendingJoinChannel()
        isBrowsingHome = false
        val target = availableRooms.find { it.id == channelId }
        roomManager.connectToRoom(channelId, target?.away == true)
    }

    LaunchedEffect(connectionState) {
        if (connectionState is RoomConnectionState.Disconnected) {
            isBrowsingHome = false
        }
    }
    val totalUnread by chatManager.totalUnread.collectAsState()
    val totalMentions by chatManager.totalMentions.collectAsState()

    val authenticated = sessionState as? SessionState.Authenticated
    val isAdmin = authenticated?.isAdmin == true

    fun refreshRooms() {
        scope.launch {
            try {
                val response = apiClient.getRooms()
                availableRooms = response.rooms
                roomsMax = response.max
                roomsCeiling = response.ceiling
                roomsError = null
                response.you?.pendingApprovals?.let { pendingApprovalsCount = it }
                // Made or unmade an admin since we last asked: take it in now.
                val role = response.you?.role
                if (role != null && authenticated != null && role != authenticated.role) {
                    sessionManager.refresh()
                }
            } catch (e: Exception) {
                if (e is kotlin.coroutines.cancellation.CancellationException) throw e
                android.util.Log.w("RoomScreen", "refreshRooms failed", e)
                roomsError = e.message ?: "Erro ao carregar canais."
                // Refused rather than unreachable: signed out or disabled
                // from elsewhere. Asking who we are now signs out at once.
                if (e is ApiException && (e.statusCode == 401 || e.statusCode == 403)) {
                    sessionManager.refresh()
                }
            }
        }
    }

    LaunchedEffect(Unit) {
        refreshRooms()
    }

    BackHandler(enabled = connectionState !is RoomConnectionState.Disconnected && !isBrowsingHome) {
        if (isInVoice) {
            isBrowsingHome = true
            refreshRooms()
        } else {
            roomManager.disconnect()
        }
    }
    BackHandler(enabled = isChatOpen) {
        isChatOpen = false
    }
    BackHandler(enabled = drawerState.isOpen) {
        scope.launch { drawerState.close() }
    }

    LaunchedEffect(drawerState.isOpen) {
        if (drawerState.isOpen) {
            refreshRooms()
        }
        while (drawerState.isOpen) {
            delay(3_000)
            refreshRooms()
        }
    }

    DisposableEffect(Unit) {
        onDispose {
            roomManager.disconnect()
        }
    }

    val roomTitle = when (connectionState) {
        is RoomConnectionState.Connected -> (connectionState as RoomConnectionState.Connected).roomName
        is RoomConnectionState.Connecting -> roomManager.currentChannelId ?: "Conectando..."
        else -> null
    }

    if (showProfileDialog) {
        val serverUrl = apiClient.serverUrl ?: ""
        ProfileDialog(
            currentName = currentDeviceName,
            currentAvatar = authenticated?.avatar,
            currentBirthday = authenticated?.birthday,
            currentPresence = chosenPresence,
            accountId = authenticated?.accountId ?: "",
            role = authenticated?.role ?: "user",
            serverUrl = serverUrl,
            onSaveName = { newName ->
                val result = sessionManager.renameDevice(newName)
                if (result.isSuccess) {
                    roomManager.updateLocalName(newName)
                    null
                } else {
                    result.exceptionOrNull()?.message ?: "Falha ao alterar nome."
                }
            },
            onSaveBirthday = { mmDd ->
                val result = sessionManager.setBirthday(mmDd)
                if (result.isSuccess) null
                else result.exceptionOrNull()?.message ?: "Falha ao salvar aniversário."
            },
            onSelectPresence = { status -> presenceManager.setStatus(status) },
            onUploadAvatar = { bytes ->
                val result = sessionManager.setAvatar(bytes)
                if (result.isSuccess) {
                    null
                } else {
                    result.exceptionOrNull()?.message ?: "Falha ao enviar avatar."
                }
            },
            onDeleteAvatar = {
                val result = sessionManager.deleteAvatar()
                if (result.isSuccess) {
                    null
                } else {
                    result.exceptionOrNull()?.message ?: "Falha ao remover avatar."
                }
            },
            onOpenAudioSettings = { showAudioSettingsDialog = true },
            onCheckUpdates = { updateManager.checkForUpdates(silent = false) },
            onSignOut = {
                roomManager.disconnect()
                scope.launch { sessionManager.signOut() }
            },
            onDismiss = { showProfileDialog = false }
        )
    }

    if (showAudioSettingsDialog) {
        AudioSettingsDialog(
            roomManager = roomManager,
            callBarVertical = callBarVertical,
            callBarLarge = callBarLarge,
            onSetCallBarVertical = { setCallBarVerticalPref(it) },
            onSetCallBarLarge = { setCallBarLargePref(it) },
            onResetCallBarPosition = { resetCallBarPositionPref() },
            onDismiss = { showAudioSettingsDialog = false }
        )
    }

    UpdateDialog(
        state = updateState,
        onDownload = { info -> updateManager.downloadUpdate(info) },
        onInstall = { file -> updateManager.installUpdate(context, file) },
        onRetry = { updateManager.checkForUpdates(silent = false) },
        onDismiss = { updateManager.dismiss() }
    )

    if (showAdminDialog) {
        val serverUrl = apiClient.serverUrl ?: ""
        AdminDialog(
            apiClient = apiClient,
            myAccountId = authenticated?.accountId ?: "",
            myRole = authenticated?.role ?: "user",
            serverUrl = serverUrl,
            onDismiss = { showAdminDialog = false },
            onRefreshRooms = { refreshRooms() }
        )
    }

    if (showScheduleDialog) {
        ScheduleDialog(
            scheduleManager = scheduleManager,
            rooms = availableRooms,
            myAccountId = authenticated?.accountId ?: "",
            isAdmin = isAdmin,
            onJoinChannel = { roomInfo ->
                scope.launch { roomManager.connectToRoom(roomInfo.id, roomInfo.away) }
            },
            onDismiss = { showScheduleDialog = false }
        )
    }

    if (showBellSheet) {
        NotificationBellSheet(
            notificationCenter = notificationCenter,
            scheduleManager = scheduleManager,
            onOpenChat = { chatId ->
                chatManager.selectChat(chatId)
                isChatOpen = true
            },
            onJoinEventChannel = { chId ->
                val target = availableRooms.find { it.id == chId }
                scope.launch { roomManager.connectToRoom(chId, target?.away == true) }
            },
            onDismiss = { showBellSheet = false }
        )
    }

    if (showSoundboardSheet) {
        SoundboardSheet(
            soundboardManager = soundboardManager,
            roomManager = roomManager,
            onDismiss = { showSoundboardSheet = false }
        )
    }

    if (authenticated != null && authenticated.birthday == null && !dismissedBirthdayPrompt) {
        BirthdayPromptDialog(
            onSave = { mmDd -> sessionManager.setBirthday(mmDd) },
            onDismiss = { dismissedBirthdayPrompt = true }
        )
    }

    if (isInPipMode) {
        PipCallView(
            roomTitle = roomTitle,
            isInVoice = isInVoice,
            isMicMuted = isMicMuted,
            isDeafened = isDeafened,
            voiceCount = voiceMembers.size,
            activeSpeakerName = voiceMembers.firstOrNull { it.isSpeaking }?.name,
            streams = streams,
            selectedAudioId = selectedAudioId,
            localCameraTrack = localCameraTrack,
            roomManager = roomManager
        )
        return
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        gesturesEnabled = !isInPipMode && fullscreenTile == null,
        drawerContent = {
            ChannelDrawerSheet(
                currentRoomName = roomTitle ?: "",
                availableRooms = availableRooms,
                roomsError = roomsError,
                chats = drawerChats,
                directChats = drawerDirectChats,
                activeChatId = drawerActiveChatId,
                silencedChatIds = drawerSilencedChatIds,
                peoplePresence = peoplePresence,
                serverUrl = apiClient.serverUrl ?: "",
                myDeviceId = authenticated?.deviceId ?: "",
                myAccountId = authenticated?.accountId ?: "",
                currentDeviceName = currentDeviceName,
                myAvatar = authenticated?.avatar,
                myRole = authenticated?.role ?: "user",
                myPresence = chosenPresence,
                unreadNotifications = unreadNotifications,
                roomsMax = roomsMax,
                roomsCeiling = roomsCeiling,
                canCreate = isAdmin,
                onSelectRoom = { roomInfo ->
                    val alreadyInSelected = connectionState is RoomConnectionState.Connected &&
                        roomInfo.name == roomTitle
                    isBrowsingHome = false
                    if (isCompact) isChatOpen = false
                    if (!alreadyInSelected) {
                        scope.launch {
                            roomManager.connectToRoom(roomInfo.id, roomInfo.away)
                        }
                    }
                },
                onSelectChat = { chatId ->
                    chatManager.selectChat(chatId)
                    isChatOpen = true
                },
                onCreateRoom = { newName ->
                    scope.launch {
                        try {
                            val response = apiClient.createRoom(newName)
                            isBrowsingHome = false
                            refreshRooms()
                            roomManager.connectToRoom(response.room.id, response.room.away)
                            drawerState.close()
                        } catch (_: Exception) {
                            refreshRooms()
                        }
                    }
                },
                onDeleteRoom = { roomInfo ->
                    scope.launch {
                        try {
                            apiClient.deleteRoom(roomInfo.id)
                            refreshRooms()
                        } catch (_: Exception) {}
                    }
                },
                onSetAwayRoom = { chId ->
                    scope.launch {
                        try {
                            apiClient.setAwayRoom(chId)
                            refreshRooms()
                        } catch (_: Exception) {}
                    }
                },
                onSetRoomsLimit = { nextMax ->
                    scope.launch {
                        try {
                            apiClient.setRoomsLimit(nextMax)
                            refreshRooms()
                        } catch (_: Exception) {}
                    }
                },
                onMoveDevice = { devId, targetCh ->
                    scope.launch {
                        try {
                            apiClient.adminMoveDevice(devId, targetCh)
                            refreshRooms()
                        } catch (_: Exception) {}
                    }
                },
                onKickDevice = { devId ->
                    scope.launch {
                        try {
                            apiClient.adminKickDevice(devId)
                            refreshRooms()
                        } catch (_: Exception) {}
                    }
                },
                onDisconnectDevice = { devId ->
                    scope.launch {
                        try {
                            apiClient.adminDisconnectDevice(devId)
                            refreshRooms()
                        } catch (_: Exception) {}
                    }
                },
                onRefresh = { refreshRooms() },
                onOpenSchedule = { showScheduleDialog = true },
                onOpenProfile = { showProfileDialog = true },
                onOpenNotifications = { showBellSheet = true },
                onCloseDrawer = { scope.launch { drawerState.close() } }
            )
        }
    ) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xFF0D0F12))
            .onSizeChanged { rootBoxSize = it }
    ) {
    Column(
        modifier = Modifier.fillMaxSize()
    ) {
        Box(
            modifier = Modifier
                .weight(1f)
                .fillMaxWidth()
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
            // Header Bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(if (isCompact) 56.dp else 60.dp)
                    .background(Color(0xFF161920))
                    .padding(horizontal = if (isCompact) 10.dp else 20.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                // Left: Logo + Room/Channel Switcher + Voice Pill
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = if (isCompact) {
                        Modifier
                            .weight(1f)
                            .horizontalScroll(rememberScrollState())
                            .padding(end = 6.dp)
                    } else {
                        Modifier
                    }
                ) {
                    if (!isCompact || connectionState !is RoomConnectionState.Connected) {
                        Text(
                            text = "Zoia",
                            color = Color(0xFF4E75FF),
                            fontSize = if (isCompact) 18.sp else 20.sp,
                            fontWeight = FontWeight.Bold
                        )
                        Spacer(modifier = Modifier.width(if (isCompact) 8.dp else 16.dp))
                    }

                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier
                            .clip(RoundedCornerShape(8.dp))
                            .background(Color(0xFF222630))
                            .clickable {
                                scope.launch {
                                    refreshRooms()
                                    drawerState.open()
                                }
                            }
                            .padding(horizontal = if (isCompact) 8.dp else 12.dp, vertical = 6.dp)
                    ) {
                        Text(
                            text = if (roomTitle != null) "# $roomTitle" else "Canais",
                            color = if (roomTitle != null) Color.White else Color(0xFFB0B7C3),
                            fontSize = if (isCompact) 13.sp else 14.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = if (isCompact) Modifier.widthIn(max = 110.dp) else Modifier
                        )
                        Spacer(modifier = Modifier.width(2.dp))
                        Icon(
                            imageVector = Icons.Default.ArrowDropDown,
                            contentDescription = "Trocar canal",
                            tint = Color(0xFF8E95A5),
                            modifier = Modifier.size(18.dp)
                        )
                    }

                    if (connectionState is RoomConnectionState.Connected) {
                        Spacer(modifier = Modifier.width(if (isCompact) 6.dp else 10.dp))
                        VoiceControlPill(
                            isInVoice = isInVoice,
                            isMicMuted = isMicMuted,
                            isDeafened = isDeafened,
                            isCompact = isCompact,
                            onJoinVoice = {
                                val hasPermission = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasPermission) {
                                    scope.launch {
                                        roomManager.joinVoice(unmute = true)
                                    }
                                } else {
                                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                }
                            },
                            onLeaveVoice = {
                                scope.launch { roomManager.leaveVoice() }
                            },
                            onToggleMic = {
                                val hasPermission = ContextCompat.checkSelfPermission(
                                    context,
                                    Manifest.permission.RECORD_AUDIO
                                ) == PackageManager.PERMISSION_GRANTED
                                if (hasPermission) {
                                    roomManager.toggleMicrophone()
                                } else {
                                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                                }
                            },
                            onToggleDeafen = { roomManager.toggleDeafened() },
                            onOpenAudioSettings = { showAudioSettingsDialog = true }
                        )

                        Spacer(modifier = Modifier.width(if (isCompact) 4.dp else 8.dp))
                        IconButton(
                            onClick = {
                                if (isCameraOn) {
                                    scope.launch { roomManager.stopCamera() }
                                } else {
                                    val hasCam = ContextCompat.checkSelfPermission(
                                        context,
                                        Manifest.permission.CAMERA
                                    ) == PackageManager.PERMISSION_GRANTED
                                    if (hasCam) {
                                        scope.launch { roomManager.startCamera() }
                                    } else {
                                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                                    }
                                }
                            },
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (isCameraOn) Color(0xFF1E3A2F) else Color(0xFF222630))
                                .size(34.dp)
                        ) {
                            Icon(
                                imageVector = if (isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                                contentDescription = if (isCameraOn) "Desligar câmera" else "Ligar câmera",
                                tint = if (isCameraOn) Color(0xFF23A55A) else Color(0xFF8E95A5),
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        if (isCameraOn) {
                            Spacer(modifier = Modifier.width(4.dp))
                            IconButton(
                                onClick = { roomManager.switchCamera() },
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(Color(0xFF222630))
                                    .size(34.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Cameraswitch,
                                    contentDescription = "Alternar câmera",
                                    tint = Color.White,
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                        }

                        Spacer(modifier = Modifier.width(4.dp))
                        IconButton(
                            onClick = { showSoundboardSheet = true },
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (showSoundboardSheet) Color(0xFF283655) else Color(0xFF222630))
                                .size(34.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.MusicNote,
                                contentDescription = "Zumbido (Soundboard)",
                                tint = if (currentSound != null) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }

                    if (currentSound != null && !isCompact) {
                        Spacer(modifier = Modifier.width(12.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(16.dp))
                                .background(Color(0xFF283655))
                                .padding(horizontal = 10.dp, vertical = 4.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.GraphicEq,
                                contentDescription = null,
                                tint = Color(0xFF4E75FF),
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = currentSound ?: "",
                                color = Color.White,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }
                }

                // Right: Admin + Chat Button + User Profile + Disconnect + Exit
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(if (isCompact) 6.dp else 10.dp)
                ) {
                    if (isAdmin && !isCompact) {
                        Box {
                            IconButton(
                                onClick = { showAdminDialog = true },
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (showAdminDialog) Color(0xFF283655) else Color(0xFF222630))
                                    .size(36.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.AdminPanelSettings,
                                    contentDescription = "Painel de Administração",
                                    tint = if (showAdminDialog) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                    modifier = Modifier.size(20.dp)
                                )
                            }
                            if (pendingApprovalsCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .clip(CircleShape)
                                        .background(Color(0xFFE53935))
                                        .padding(horizontal = 4.dp, vertical = 1.dp)
                                ) {
                                    Text(
                                        text = if (pendingApprovalsCount > 99) "99+" else "$pendingApprovalsCount",
                                        color = Color.White,
                                        fontSize = 9.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                }
                            }
                        }
                    }

                    // Chat button with unread / mention badge
                    Box {
                        IconButton(
                            onClick = { isChatOpen = !isChatOpen },
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (isChatOpen) Color(0xFF283655) else Color(0xFF222630))
                                .size(36.dp)
                        ) {
                            Icon(
                                imageVector = Icons.AutoMirrored.Filled.Chat,
                                contentDescription = "Chat de texto",
                                tint = if (isChatOpen) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                modifier = Modifier.size(20.dp)
                            )
                        }
                        if (totalUnread > 0) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .clip(CircleShape)
                                    .background(if (totalMentions > 0) Color(0xFFFF5252) else Color(0xFF4E75FF))
                                    .padding(horizontal = 4.dp, vertical = 1.dp)
                            ) {
                                Text(
                                    text = if (totalUnread > 99) "99+" else "$totalUnread",
                                    color = Color.White,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }

                    if (!isCompact) {
                        // Calendar / Schedule button
                        IconButton(
                            onClick = { showScheduleDialog = true },
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (showScheduleDialog) Color(0xFF283655) else Color(0xFF222630))
                                .size(34.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Event,
                                contentDescription = "Agenda e Calendário",
                                tint = if (showScheduleDialog) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                modifier = Modifier.size(18.dp)
                            )
                        }
                    }

                    // Notification Bell button
                    Box {
                        IconButton(
                            onClick = {
                                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                    val granted = ContextCompat.checkSelfPermission(
                                        context,
                                        Manifest.permission.POST_NOTIFICATIONS
                                    ) == PackageManager.PERMISSION_GRANTED
                                    if (!granted) {
                                        notificationPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                                    }
                                }
                                showBellSheet = true
                            },
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (showBellSheet) Color(0xFF283655) else Color(0xFF222630))
                                .size(34.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Notifications,
                                contentDescription = "Notificações",
                                tint = if (showBellSheet) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                modifier = Modifier.size(18.dp)
                            )
                        }
                        if (unreadNotifications > 0) {
                            Box(
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .clip(CircleShape)
                                    .background(Color(0xFFFF5252))
                                    .padding(horizontal = 4.dp, vertical = 1.dp)
                            ) {
                                Text(
                                    text = if (unreadNotifications > 9) "9+" else "$unreadNotifications",
                                    color = Color.White,
                                    fontSize = 9.sp,
                                    fontWeight = FontWeight.Bold
                                )
                            }
                        }
                    }

                    if (!isCompact) {
                        // Audio Devices Settings button
                        IconButton(
                            onClick = { showAudioSettingsDialog = true },
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(if (showAudioSettingsDialog) Color(0xFF283655) else Color(0xFF222630))
                                .size(36.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Tune,
                                contentDescription = "Configurações e limites de áudio",
                                tint = if (showAudioSettingsDialog) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                modifier = Modifier.size(20.dp)
                            )
                        }
                    }

                    val myAvatarUrl = authenticated?.avatar?.let {
                        "${apiClient.serverUrl}/api/avatar/account/${authenticated.accountId}?v=$it"
                    }

                    if (isCompact) {
                        Box(
                            modifier = Modifier
                                .clip(CircleShape)
                                .clickable { showProfileDialog = true }
                        ) {
                            UserAvatar(
                                name = currentDeviceName,
                                avatarUrl = myAvatarUrl,
                                role = authenticated?.role,
                                size = 32.dp
                            )
                        }

                        // Compact overflow menu keeps header clean on 360dp portrait screens
                        Box {
                            IconButton(
                                onClick = { showTopOverflowMenu = true },
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(Color(0xFF222630))
                                    .size(34.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.MoreVert,
                                    contentDescription = "Mais opções",
                                    tint = Color(0xFF8E95A5),
                                    modifier = Modifier.size(18.dp)
                                )
                            }
                            if (isAdmin && pendingApprovalsCount > 0) {
                                Box(
                                    modifier = Modifier
                                        .align(Alignment.TopEnd)
                                        .size(8.dp)
                                        .clip(CircleShape)
                                        .background(Color(0xFFE53935))
                                )
                            }
                            DropdownMenu(
                                expanded = showTopOverflowMenu,
                                onDismissRequest = { showTopOverflowMenu = false },
                                containerColor = Color(0xFF1C2029)
                            ) {
                                if (isAdmin) {
                                    DropdownMenuItem(
                                        text = {
                                            val suffix = if (pendingApprovalsCount > 0) " ($pendingApprovalsCount)" else ""
                                            Text("Administração$suffix", color = Color.White)
                                        },
                                        leadingIcon = { Icon(Icons.Default.AdminPanelSettings, contentDescription = null, tint = Color(0xFF4E75FF)) },
                                        onClick = {
                                            showTopOverflowMenu = false
                                            showAdminDialog = true
                                        }
                                    )
                                }
                                DropdownMenuItem(
                                    text = { Text("Agenda e Calendário", color = Color.White) },
                                    leadingIcon = { Icon(Icons.Default.Event, contentDescription = null, tint = Color(0xFF8E95A5)) },
                                    onClick = {
                                        showTopOverflowMenu = false
                                        showScheduleDialog = true
                                    }
                                )
                                DropdownMenuItem(
                                    text = { Text("Áudio e Barra de Chamada", color = Color.White) },
                                    leadingIcon = { Icon(Icons.Default.Tune, contentDescription = null, tint = Color(0xFF8E95A5)) },
                                    onClick = {
                                        showTopOverflowMenu = false
                                        showAudioSettingsDialog = true
                                    }
                                )
                                DropdownMenuItem(
                                    text = {
                                        Text(
                                            text = if (callBarVertical) "Usar barra horizontal" else "Usar barra vertical",
                                            color = Color.White
                                        )
                                    },
                                    leadingIcon = { Icon(Icons.Default.Tune, contentDescription = null, tint = Color(0xFF4E75FF)) },
                                    onClick = {
                                        showTopOverflowMenu = false
                                        setCallBarVerticalPref(!callBarVertical)
                                    }
                                )
                                if (connectionState is RoomConnectionState.Connected) {
                                    DropdownMenuItem(
                                        text = { Text("Zumbido (Soundboard)", color = Color.White) },
                                        leadingIcon = { Icon(Icons.Default.MusicNote, contentDescription = null, tint = Color(0xFF8E95A5)) },
                                        onClick = {
                                            showTopOverflowMenu = false
                                            showSoundboardSheet = true
                                        }
                                    )
                                    DropdownMenuItem(
                                        text = { Text("Sair do canal", color = Color(0xFFFF6B6B)) },
                                        leadingIcon = { Icon(Icons.Default.PowerSettingsNew, contentDescription = null, tint = Color(0xFFFF6B6B)) },
                                        onClick = {
                                            showTopOverflowMenu = false
                                            roomManager.disconnect()
                                        }
                                    )
                                }
                            }
                        }
                    } else {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF222630))
                                .clickable { showProfileDialog = true }
                                .padding(horizontal = 10.dp, vertical = 6.dp)
                        ) {
                            UserAvatar(
                                name = currentDeviceName,
                                avatarUrl = myAvatarUrl,
                                role = authenticated?.role,
                                size = 24.dp
                            )
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = currentDeviceName,
                                color = Color.White,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.Medium
                            )
                        }
                    }

                    // Disconnect button (tablet/landscape inline; compact uses overflow menu)
                    if (connectionState is RoomConnectionState.Connected && !isCompact) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            modifier = Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF381A22))
                                .clickable { roomManager.disconnect() }
                                .padding(horizontal = 10.dp, vertical = 6.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.PowerSettingsNew,
                                contentDescription = "Sair da transmissão",
                                tint = Color(0xFFFF5252),
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text(
                                text = "Sair",
                                color = Color(0xFFFF8A8A),
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                        }
                    }

                    if (!isCompact) {
                        IconButton(onClick = {
                            roomManager.disconnect()
                            (context as? Activity)?.finish()
                        }) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "Fechar aplicativo",
                                tint = Color(0xFF8E95A5)
                            )
                        }
                    }
                }
            }

            // Live Event / Birthday celebration banner
            val liveEvent = remember(scheduleEvents) {
                scheduleEvents.firstOrNull { it.kind != "birthday" && isEventLive(it) }
            }
            if (showBirthdayConfetti) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF2D2212))
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Tem aniversariante hoje! Confira o sininho para mandar os parabéns.",
                        color = Color(0xFFFFE0A3),
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(
                        onClick = { notificationCenter.dismissConfetti() },
                        modifier = Modifier.size(24.dp)
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Fechar", tint = Color(0xFFFFE0A3), modifier = Modifier.size(16.dp))
                    }
                }
            } else if (liveEvent != null && liveEvent.channelId != roomManager.currentChannelId) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF1A2A22))
                        .padding(horizontal = 14.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = "Evento ao vivo: ${liveEvent.title}",
                        color = Color(0xFF7AE7A7),
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                    liveEvent.channelId?.let { chId ->
                        TextButton(
                            onClick = {
                                val target = availableRooms.find { it.id == chId }
                                scope.launch { roomManager.connectToRoom(chId, target?.away == true) }
                            },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                        ) {
                            Text("Participar", color = Color(0xFF4E75FF), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            // Alert Banner (kick / move / camera notices)
            roomAlert?.let { alert ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(if (alert.isError) Color(0xFF381A22) else Color(0xFF212B42))
                        .padding(horizontal = 14.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = alert.message,
                        color = if (alert.isError) Color(0xFFFF8A8A) else Color(0xFFD6E0FF),
                        fontSize = 13.sp,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(
                        onClick = { roomManager.clearRoomAlert() },
                        modifier = Modifier.size(24.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Close,
                            contentDescription = "Fechar aviso",
                            tint = Color.White,
                            modifier = Modifier.size(16.dp)
                        )
                    }
                }
            }

            // Main Content Area with Optional Sliding Chat Panel
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .weight(1f)
            ) {
                // Stream Area
                Box(
                    modifier = Modifier
                        .fillMaxHeight()
                        .weight(1f)
                        .padding(if (isCompact) 8.dp else 16.dp),
                    contentAlignment = Alignment.Center
                ) {
                    when (connectionState) {
                        is RoomConnectionState.Connecting -> {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                CircularProgressIndicator(color = Color(0xFF4E75FF))
                                Spacer(modifier = Modifier.height(16.dp))
                                Text(text = "Entrando no canal...", color = Color.White)
                            }
                        }
                        is RoomConnectionState.Connected -> {
                            if (isBrowsingHome) {
                                BrowseChannelsHomeView(
                                    activeVoiceRoomTitle = if (isInVoice) roomTitle else null,
                                    onReturnToChannel = { isBrowsingHome = false },
                                    onOpenChannels = {
                                        scope.launch {
                                            refreshRooms()
                                            drawerState.open()
                                        }
                                    },
                                    onOpenChat = { isChatOpen = true }
                                )
                            } else {
                            val tiles = streams.flatMap { stream ->
                                listOfNotNull(
                                    if (stream.screenTrack != null || stream.hasScreenAudio) {
                                        Tile("${stream.participantId}#screen", stream, stream.screenTrack, camera = false)
                                    } else {
                                        null
                                    },
                                    if (stream.cameraShown) {
                                        Tile("${stream.participantId}#camera", stream, stream.cameraTrack, camera = true)
                                    } else {
                                        null
                                    }
                                )
                            }
                            val withCamera = streams.filter { it.hasCamera }

                            Column(modifier = Modifier.fillMaxSize()) {
                                if (voiceMembers.isNotEmpty()) {
                                    VoiceMembersBar(members = voiceMembers, serverUrl = apiClient.serverUrl ?: "")
                                    Spacer(modifier = Modifier.height(8.dp))
                                }

                                if (withCamera.isNotEmpty()) {
                                    CameraBar(
                                        people = withCamera,
                                        onToggle = { roomManager.toggleCamera(it.participantId) }
                                    )
                                    Spacer(modifier = Modifier.height(12.dp))
                                }

                                if (tiles.isEmpty() && localCameraTrack == null) {
                                    Box(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .weight(1f),
                                        contentAlignment = Alignment.Center
                                    ) {
                                        Text(
                                            text = if (withCamera.isEmpty()) {
                                                "Nenhuma transmissão ativa neste canal.\nQuando alguém compartilhar a tela ou a câmera, o vídeo aparecerá aqui."
                                            } else {
                                                "Ninguém está compartilhando a tela.\nToque numa câmera acima para vê-la aqui."
                                            },
                                            color = Color(0xFF6B7280),
                                            fontSize = 16.sp,
                                            textAlign = TextAlign.Center
                                        )
                                    }
                                } else {
                                    val totalTiles = tiles.size + (if (localCameraTrack != null) 1 else 0)
                                    val columns = if (isCompact && !isLandscape) 1 else if (totalTiles <= 1) 1 else 2
                                    LazyVerticalGrid(
                                        columns = GridCells.Fixed(columns),
                                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(12.dp),
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .weight(1f)
                                    ) {
                                        if (localCameraTrack != null) {
                                            item(key = "local#camera") {
                                                LocalCameraTile(
                                                    track = localCameraTrack!!,
                                                    isFrontCamera = isFrontCamera,
                                                    roomManager = roomManager,
                                                    onSwitchCamera = { roomManager.switchCamera() },
                                                    onStopCamera = { scope.launch { roomManager.stopCamera() } }
                                                )
                                            }
                                        }
                                        items(
                                            items = tiles,
                                            key = { it.key }
                                        ) { tile ->
                                            val stream = tile.stream
                                            StreamCard(
                                                tile = tile,
                                                roomManager = roomManager,
                                                isAudioSelected = stream.participantId == selectedAudioId,
                                                isSpeaking = stream.participantId in activeSpeakers,
                                                serverUrl = apiClient.serverUrl ?: "",
                                                onSelectAudio = { roomManager.selectAudio(stream.participantId) },
                                                onToggleMic = {
                                                    if (!stream.micOn && stream.participantId != selectedAudioId) {
                                                        roomManager.selectAudio(stream.participantId)
                                                    }
                                                    roomManager.toggleMic(stream.participantId)
                                                },
                                                onSelectQuality = { q ->
                                                    roomManager.setStreamQuality(stream.participantId, q)
                                                },
                                                onFullscreen = { fullscreenTile = tile }
                                            )
                                        }
                                    }
                                }
                            }
                            }
                        }
                        is RoomConnectionState.Disconnected -> {
                            BrowseChannelsHomeView(
                                activeVoiceRoomTitle = null,
                                onReturnToChannel = null,
                                onOpenChannels = {
                                    scope.launch {
                                        refreshRooms()
                                        drawerState.open()
                                    }
                                },
                                onOpenChat = { isChatOpen = true }
                            )
                        }
                        is RoomConnectionState.Error -> {
                            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                                Text(
                                    text = (connectionState as RoomConnectionState.Error).message,
                                    color = Color(0xFFFF6B6B),
                                    fontSize = 16.sp,
                                    textAlign = TextAlign.Center
                                )
                                Spacer(modifier = Modifier.height(16.dp))
                                Button(
                                    onClick = { scope.launch { roomManager.connectToRoom(roomManager.currentChannelId) } },
                                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                                    shape = RoundedCornerShape(8.dp)
                                ) {
                                    Text("Tentar Novamente", color = Color.White)
                                }
                            }
                        }
                    }
                }

                // Chat Sliding Panel (Tablet / Desktop)
                if (!isCompact) {
                    AnimatedVisibility(
                        visible = isChatOpen,
                        enter = slideInHorizontally { it } + fadeIn(),
                        exit = slideOutHorizontally { it } + fadeOut()
                    ) {
                        ChatPanel(
                            chatManager = chatManager,
                            myAccountId = authenticated?.accountId ?: "",
                            myRole = authenticated?.role ?: "user",
                            onClose = { isChatOpen = false },
                            modifier = Modifier
                                .width(380.dp)
                                .fillMaxHeight()
                                .background(Color(0xFF161920))
                        )
                    }
                }
            }
        }

        // Full Screen Chat Overlay for Mobile (Compact)
        if (isCompact) {
            androidx.compose.animation.AnimatedVisibility(
                visible = isChatOpen,
                enter = slideInHorizontally { it } + fadeIn(),
                exit = slideOutHorizontally { it } + fadeOut()
            ) {
                ChatPanel(
                    chatManager = chatManager,
                    myAccountId = authenticated?.accountId ?: "",
                    myRole = authenticated?.role ?: "user",
                    onClose = { isChatOpen = false },
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF161920))
                )
            }
        }
        } // end Box(weight(1f))

        // Horizontal Call Bar (when connected to a channel and not in vertical floating mode)
        if (connectionState is RoomConnectionState.Connected && !callBarVertical) {
            VoiceBottomBar(
                roomTitle = roomTitle,
                isInVoice = isInVoice,
                isMicMuted = isMicMuted,
                isDeafened = isDeafened,
                isCameraOn = isCameraOn,
                isLarge = callBarLarge,
                onJoinVoice = {
                    val hasPermission = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasPermission) {
                        scope.launch { roomManager.joinVoice(unmute = true) }
                    } else {
                        micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
                onToggleMic = {
                    val hasPermission = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.RECORD_AUDIO
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasPermission) {
                        roomManager.toggleMicrophone()
                    } else {
                        micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }
                },
                onToggleDeafen = { roomManager.toggleDeafened() },
                onToggleCamera = {
                    if (isCameraOn) {
                        scope.launch { roomManager.stopCamera() }
                    } else {
                        val hasCam = ContextCompat.checkSelfPermission(
                            context,
                            Manifest.permission.CAMERA
                        ) == PackageManager.PERMISSION_GRANTED
                        if (hasCam) {
                            scope.launch { roomManager.startCamera() }
                        } else {
                            cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                        }
                    }
                },
                onOpenAudioSettings = { showAudioSettingsDialog = true },
                onLeaveVoice = {
                    scope.launch { roomManager.leaveVoice() }
                },
                onReturnToChannel = if (isBrowsingHome) ({ isBrowsingHome = false }) else null,
                modifier = Modifier.fillMaxWidth()
            )
        }
    } // end Column

    // Vertical draggable floating call bar for one-handed use anywhere on screen
    if (connectionState is RoomConnectionState.Connected && callBarVertical) {
        val marginPx = 24
        val minX = -(rootBoxSize.width - verticalBarSize.width - marginPx).coerceAtLeast(0)
        val minY = -(rootBoxSize.height - verticalBarSize.height - marginPx).coerceAtLeast(0)
        val clampedX = callBarOffsetX.roundToInt().coerceIn(minX, 0)
        val clampedY = callBarOffsetY.roundToInt().coerceIn(minY, 0)

        VerticalCallBar(
            roomTitle = roomTitle,
            isInVoice = isInVoice,
            isMicMuted = isMicMuted,
            isDeafened = isDeafened,
            isCameraOn = isCameraOn,
            isLarge = callBarLarge,
            onJoinVoice = {
                val hasPermission = ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (hasPermission) {
                    scope.launch { roomManager.joinVoice(unmute = true) }
                } else {
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            },
            onToggleMic = {
                val hasPermission = ContextCompat.checkSelfPermission(
                    context,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (hasPermission) {
                    roomManager.toggleMicrophone()
                } else {
                    micPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                }
            },
            onToggleDeafen = { roomManager.toggleDeafened() },
            onToggleCamera = {
                if (isCameraOn) {
                    scope.launch { roomManager.stopCamera() }
                } else {
                    val hasCam = ContextCompat.checkSelfPermission(
                        context,
                        Manifest.permission.CAMERA
                    ) == PackageManager.PERMISSION_GRANTED
                    if (hasCam) {
                        scope.launch { roomManager.startCamera() }
                    } else {
                        cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                    }
                }
            },
            onOpenAudioSettings = { showAudioSettingsDialog = true },
            onLeaveVoice = {
                scope.launch { roomManager.leaveVoice() }
            },
            onReturnToChannel = if (isBrowsingHome) ({ isBrowsingHome = false }) else null,
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = 12.dp, bottom = 16.dp)
                .offset { IntOffset(clampedX, clampedY) }
                .onSizeChanged { verticalBarSize = it }
                .pointerInput(rootBoxSize, verticalBarSize) {
                    detectDragGestures(
                        onDragEnd = {
                            uiPrefs.edit()
                                .putFloat("call_bar_offset_x", callBarOffsetX)
                                .putFloat("call_bar_offset_y", callBarOffsetY)
                                .apply()
                        }
                    ) { change, dragAmount ->
                        change.consume()
                        val boundMinX = -(rootBoxSize.width - verticalBarSize.width - marginPx).coerceAtLeast(0).toFloat()
                        val boundMinY = -(rootBoxSize.height - verticalBarSize.height - marginPx).coerceAtLeast(0).toFloat()
                        callBarOffsetX = (callBarOffsetX + dragAmount.x).coerceIn(boundMinX, 0f)
                        callBarOffsetY = (callBarOffsetY + dragAmount.y).coerceIn(boundMinY, 0f)
                    }
                }
        )
    }
    } // end outer Box
    } // end ModalNavigationDrawer

    fullscreenTile?.let { tile ->
        Dialog(
            onDismissRequest = { fullscreenTile = null },
            properties = DialogProperties(usePlatformDefaultWidth = false)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(Color.Black)
            ) {
                if (tile.track != null && tile.stream.quality != StreamQuality.AUDIO_ONLY) {
                    VideoTrackSurface(videoTrack = tile.track, roomManager = roomManager)
                } else {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text(text = "Apenas Áudio", color = Color.Gray, fontSize = 16.sp)
                    }
                }
                Row(
                    modifier = Modifier
                        .align(Alignment.TopStart)
                    .fillMaxWidth()
                        .background(Color(0x88000000))
                        .padding(horizontal = 16.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = tile.stream.participantName,
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                    IconButton(onClick = { fullscreenTile = null }) {
                        Icon(Icons.Default.Close, contentDescription = "Sair da tela cheia", tint = Color.White)
                    }
                }
            }
        }
    }
}

@Composable
private fun BrowseChannelsHomeView(
    activeVoiceRoomTitle: String?,
    onReturnToChannel: (() -> Unit)?,
    onOpenChannels: () -> Unit,
    onOpenChat: () -> Unit
) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
        modifier = Modifier.padding(horizontal = 24.dp)
    ) {
        Text(
            text = if (activeVoiceRoomTitle != null) {
                "Chamada ativa em # $activeVoiceRoomTitle"
            } else {
                "Escolha um canal"
            },
            color = Color.White,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            textAlign = TextAlign.Center
        )
        Spacer(modifier = Modifier.height(8.dp))
        Text(
            text = if (activeVoiceRoomTitle != null) {
                "Você continua na voz. Deslize da esquerda para trocar de canal ou abrir chats/DMs."
            } else {
                "Deslize da esquerda para abrir canais de voz, chats e DMs."
            },
            color = Color(0xFF8E95A5),
            fontSize = 14.sp,
            textAlign = TextAlign.Center
        )
        Spacer(modifier = Modifier.height(20.dp))
        if (onReturnToChannel != null) {
            Button(
                onClick = onReturnToChannel,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF23A55A)),
                shape = RoundedCornerShape(8.dp)
            ) {
                Text(
                    text = if (activeVoiceRoomTitle != null) "Voltar para # $activeVoiceRoomTitle" else "Voltar ao canal",
                    color = Color.White,
                    fontWeight = FontWeight.SemiBold
                )
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = onOpenChannels,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                shape = RoundedCornerShape(8.dp)
            ) {
                Text("Escolher Canal", color = Color.White)
            }
            if (activeVoiceRoomTitle != null) {
                OutlinedButton(
                    onClick = onOpenChat,
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Text("Abrir Chat", color = Color.White)
                }
            }
        }
    }
}

@Composable
fun ChannelsDialog(
    currentRoomName: String,
    availableRooms: List<RoomInfo>,
    roomsError: String? = null,
    serverUrl: String,
    myDeviceId: String,
    roomsMax: Int,
    roomsCeiling: Int,
    onSelectRoom: (RoomInfo) -> Unit,
    canCreate: Boolean,
    onCreateRoom: (String) -> Unit,
    onDeleteRoom: (RoomInfo) -> Unit,
    onSetAwayRoom: (String?) -> Unit,
    onSetRoomsLimit: (Int) -> Unit,
    onMoveDevice: (String, String) -> Unit,
    onKickDevice: (String) -> Unit,
    onDisconnectDevice: (String) -> Unit,
    onRefresh: () -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    var newChannelName by remember { mutableStateOf("") }
    var isCreating by remember { mutableStateOf(false) }
    var roomToDelete by remember { mutableStateOf<RoomInfo?>(null) }
    var modTargetDeviceId by remember { mutableStateOf<String?>(null) }
    var modTargetName by remember { mutableStateOf("") }

    if (roomToDelete != null) {
        val target = roomToDelete!!
        AlertDialog(
            onDismissRequest = { roomToDelete = null },
            containerColor = Color(0xFF161920),
            title = {
                Text(
                    text = "Excluir canal #${target.name}?",
                    color = Color.White,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Text(
                    text = "O canal será removido permanentemente. Esta ação só pode ser realizada se o canal estiver vazio.",
                    color = Color(0xFF8E95A5),
                    fontSize = 14.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val toDel = target
                        roomToDelete = null
                        onDeleteRoom(toDel)
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Text("Excluir", color = Color.White)
                }
            },
            dismissButton = {
                TextButton(onClick = { roomToDelete = null }) {
                    Text("Cancelar", color = Color(0xFF8E95A5))
                }
            }
        )
    }

    modTargetDeviceId?.let { devId ->
        AlertDialog(
            onDismissRequest = { modTargetDeviceId = null },
            containerColor = Color(0xFF161920),
            title = {
                Text("Gerenciar $modTargetName", color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Mover para canal:", color = Color(0xFF8E95A5), fontSize = 12.sp)
                    availableRooms.forEach { dest ->
                        OutlinedButton(
                            onClick = {
                                modTargetDeviceId = null
                                onMoveDevice(devId, dest.id)
                            },
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text("# ${dest.name}", color = Color.White, fontSize = 13.sp)
                        }
                    }
                    HorizontalDivider(modifier = Modifier.padding(vertical = 4.dp), color = Color(0xFF262A34))
                    OutlinedButton(
                        onClick = {
                            modTargetDeviceId = null
                            onDisconnectDevice(devId)
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Desconectar do canal", color = Color(0xFFFFB74D), fontSize = 13.sp)
                    }
                    Button(
                        onClick = {
                            modTargetDeviceId = null
                            onKickDevice(devId)
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Expulsar (Kick)", color = Color.White, fontSize = 13.sp)
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = { modTargetDeviceId = null }) {
                    Text("Cancelar", color = Color(0xFF8E95A5))
                }
            }
        )
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920),
        title = {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "Canais / Salas",
                    color = Color.White,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold
                )
                IconButton(onClick = onRefresh) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = "Atualizar lista",
                        tint = Color(0xFF8E95A5)
                    )
                }
            }
        },
        text = {
            Column(modifier = Modifier.fillMaxWidth()) {
                if (availableRooms.isEmpty()) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            text = roomsError ?: "Nenhum canal disponível.",
                            color = if (roomsError != null) Color(0xFFFF6B6B) else Color(0xFF8E95A5),
                            fontSize = 13.sp,
                            textAlign = TextAlign.Center
                        )
                        TextButton(onClick = onRefresh) {
                            Text("Tentar novamente", color = Color(0xFF4E75FF))
                        }
                    }
                } else {
                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 320.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    items(items = availableRooms, key = { it.id }) { room ->
                        val isCurrent = room.name == currentRoomName
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (isCurrent) Color(0xFF22293A) else Color(0xFF1C2029))
                                .clickable {
                                    onSelectRoom(room)
                                    onDismiss()
                                }
                                .padding(horizontal = 12.dp, vertical = 10.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            text = "# ${room.name}",
                                            color = if (isCurrent) Color(0xFF4E75FF) else Color.White,
                                            fontSize = 15.sp,
                                            fontWeight = if (isCurrent) FontWeight.Bold else FontWeight.SemiBold
                                        )
                                        if (room.away) {
                                            Spacer(modifier = Modifier.width(6.dp))
                                            Text(
                                                text = "Ausentes",
                                                color = Color(0xFFF0B232),
                                                fontSize = 10.sp,
                                                fontWeight = FontWeight.Bold
                                            )
                                        }
                                    }
                                    Text(
                                        text = "${room.broadcasters.size} transmitindo • ${room.participants.size} no canal",
                                        color = Color(0xFF8E95A5),
                                        fontSize = 12.sp
                                    )
                                }
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (isCurrent) {
                                        Icon(
                                            imageVector = Icons.Default.Check,
                                            contentDescription = "Canal atual",
                                            tint = Color(0xFF4E75FF),
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Spacer(modifier = Modifier.width(4.dp))
                                    }
                                    if (canCreate && !room.isDefault) {
                                        TextButton(
                                            onClick = { onSetAwayRoom(if (room.away) null else room.id) },
                                            contentPadding = PaddingValues(horizontal = 6.dp, vertical = 2.dp)
                                        ) {
                                            Text(
                                                text = if (room.away) "Desmarcar" else "Ausentes",
                                                color = Color(0xFFF0B232),
                                                fontSize = 10.sp
                                            )
                                        }
                                        IconButton(
                                            onClick = { roomToDelete = room },
                                            modifier = Modifier.size(28.dp)
                                        ) {
                                            Icon(
                                                imageVector = Icons.Default.Delete,
                                                contentDescription = "Excluir canal",
                                                tint = Color(0xFFFF6B6B),
                                                modifier = Modifier.size(16.dp)
                                            )
                                        }
                                    }
                                }
                            }

                            // Channel Peek: participants and voice states
                            if (room.participants.isNotEmpty()) {
                                Spacer(modifier = Modifier.height(6.dp))
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    room.participants.forEach { p ->
                                        val avatarUrl = p.avatar?.let { "$serverUrl/api/avatar/${p.identity}?v=$it" }
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                                UserAvatar(name = p.name, avatarUrl = avatarUrl, role = p.role, size = 18.dp)
                                                Spacer(modifier = Modifier.width(6.dp))
                                                Text(
                                                    text = p.name,
                                                    color = Color(0xFFD0D5DD),
                                                    fontSize = 12.sp,
                                                    maxLines = 1,
                                                    overflow = TextOverflow.Ellipsis
                                                )
                                            }
                                            Row(verticalAlignment = Alignment.CenterVertically) {
                                                if (p.voice) {
                                                    Icon(
                                                        imageVector = when {
                                                            p.deafened -> Icons.Default.HeadsetOff
                                                            p.muted -> Icons.Default.MicOff
                                                            else -> Icons.Default.Mic
                                                        },
                                                        contentDescription = null,
                                                        tint = if (p.deafened || p.muted) Color(0xFFFF6B6B) else Color(0xFF23A55A),
                                                        modifier = Modifier.size(13.dp)
                                                    )
                                                }
                                                if (canCreate && p.identity != myDeviceId) {
                                                    IconButton(
                                                        onClick = {
                                                            modTargetDeviceId = p.identity
                                                            modTargetName = p.name
                                                        },
                                                        modifier = Modifier.size(22.dp)
                                                    ) {
                                                        Icon(Icons.Default.MoreVert, contentDescription = "Ações", tint = Color(0xFF8E95A5), modifier = Modifier.size(14.dp))
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            // Channel Peek: broadcaster preview thumbnails
                            if (room.broadcasters.isNotEmpty() && !isCurrent) {
                                Spacer(modifier = Modifier.height(8.dp))
                                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    items(room.broadcasters, key = { "${room.id}_${it.identity}" }) { b ->
                                        Column(modifier = Modifier.width(120.dp)) {
                                            if (b.preview != null && serverUrl.isNotEmpty()) {
                                                val previewUrl = "$serverUrl/api/rooms/${room.id}/preview/${b.identity}?v=${b.preview}"
                                                AsyncImage(
                                                    model = ImageRequest.Builder(context).data(previewUrl).crossfade(true).build(),
                                                    contentDescription = b.source?.displayLabel ?: b.name,
                                                    contentScale = ContentScale.Crop,
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .height(68.dp)
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .background(Color.Black)
                                                )
                                            } else {
                                                Box(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .height(68.dp)
                                                        .clip(RoundedCornerShape(6.dp))
                                                        .background(Color(0xFF12141A)),
                                                    contentAlignment = Alignment.Center
                                                ) {
                                                    Icon(Icons.Default.Videocam, contentDescription = null, tint = Color(0xFF4E75FF), modifier = Modifier.size(20.dp))
                                                }
                                            }
                                            Text(
                                                text = b.source?.displayLabel?.let { "${b.name}: $it" } ?: b.name,
                                                color = Color(0xFFB0B7C3),
                                                fontSize = 10.sp,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                }

                if (canCreate) {
                    Spacer(modifier = Modifier.height(12.dp))
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Limite de canais: $roomsMax/$roomsCeiling",
                            color = Color(0xFF8E95A5),
                            fontSize = 12.sp
                        )
                        Row {
                            TextButton(
                                onClick = { if (roomsMax > 1) onSetRoomsLimit(roomsMax - 1) },
                                enabled = roomsMax > 1
                            ) { Text("-1", color = Color(0xFF4E75FF)) }
                            TextButton(
                                onClick = { if (roomsMax < roomsCeiling) onSetRoomsLimit(roomsMax + 1) },
                                enabled = roomsMax < roomsCeiling
                            ) { Text("+1", color = Color(0xFF4E75FF)) }
                        }
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        OutlinedTextField(
                            value = newChannelName,
                            onValueChange = { newChannelName = it },
                            placeholder = { Text(text = "Novo canal", color = Color(0xFF5F6675)) },
                            singleLine = true,
                            colors = OutlinedTextFieldDefaults.colors(
                                focusedTextColor = Color.White,
                                unfocusedTextColor = Color.White,
                                focusedBorderColor = Color(0xFF4E75FF),
                                unfocusedBorderColor = Color(0xFF333842),
                                focusedContainerColor = Color(0xFF0D0F12),
                                unfocusedContainerColor = Color(0xFF0D0F12)
                            ),
                            modifier = Modifier.weight(1f)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Button(
                            onClick = {
                                val trimmed = newChannelName.trim()
                                if (trimmed.isNotEmpty()) {
                                    isCreating = true
                                    onCreateRoom(trimmed)
                                }
                            },
                            enabled = !isCreating && newChannelName.isNotBlank(),
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                            shape = RoundedCornerShape(8.dp)
                        ) {
                            Text("Criar", color = Color.White)
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Fechar", color = Color(0xFF4E75FF))
            }
        }
    )
}

data class Tile(
    val key: String,
    val stream: StreamItem,
    val track: VideoTrack?,
    val camera: Boolean
)

@Composable
fun CameraBar(people: List<StreamItem>, onToggle: (StreamItem) -> Unit) {
    LazyRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth()
    ) {
        items(items = people, key = { it.participantId }) { person ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(20.dp))
                    .background(if (person.cameraShown) Color(0xFF2E5BFF) else Color(0xFF222630))
                    .clickable { onToggle(person) }
                    .padding(horizontal = 14.dp, vertical = 10.dp)
            ) {
                Icon(
                    imageVector = if (person.cameraShown) Icons.Default.Videocam else Icons.Default.VideocamOff,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier.size(20.dp)
                )
                Spacer(modifier = Modifier.width(8.dp))
                Text(
                    text = person.participantName,
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Medium
                )
            }
        }
    }
}

@Composable
fun VoiceControlPill(
    isInVoice: Boolean,
    isMicMuted: Boolean,
    isDeafened: Boolean = false,
    isCompact: Boolean = false,
    onJoinVoice: () -> Unit,
    onLeaveVoice: () -> Unit,
    onToggleMic: () -> Unit,
    onToggleDeafen: () -> Unit = {},
    onOpenAudioSettings: () -> Unit
) {
    if (!isInVoice) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .background(Color(0xFF222630))
                .clickable { onJoinVoice() }
                .padding(horizontal = if (isCompact) 8.dp else 10.dp, vertical = 6.dp)
        ) {
            Icon(
                imageVector = Icons.Default.Mic,
                contentDescription = "Entrar em voz",
                tint = Color(0xFF4E75FF),
                modifier = Modifier.size(16.dp)
            )
            Spacer(modifier = Modifier.width(4.dp))
            Text(
                text = "Voz",
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.Medium
            )
        }
    } else {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .clip(RoundedCornerShape(8.dp))
                .background(Color(0xFF1E3A2F))
                .padding(horizontal = 6.dp, vertical = 4.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable { onToggleMic() }
                    .padding(horizontal = 4.dp, vertical = 2.dp)
            ) {
                Icon(
                    imageVector = if (isMicMuted) Icons.Default.MicOff else Icons.Default.Mic,
                    contentDescription = if (isMicMuted) "Microfone mutado" else "Microfone aberto",
                    tint = if (isMicMuted) Color(0xFFFF5252) else Color(0xFF23A55A),
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.width(4.dp))
                Text(
                    text = if (isDeafened) "Surdo" else if (isMicMuted) "Mutado" else "Voz",
                    color = if (isMicMuted || isDeafened) Color(0xFFFF8A8A) else Color(0xFF7AE7A7),
                    fontSize = 13.sp,
                    fontWeight = FontWeight.SemiBold
                )
            }
            Spacer(modifier = Modifier.width(6.dp))
            Icon(
                imageVector = if (isDeafened) Icons.Default.HeadsetOff else Icons.Default.Headset,
                contentDescription = if (isDeafened) "Ativar áudio da voz" else "Ensurdecer voz",
                tint = if (isDeafened) Color(0xFFFF5252) else Color(0xFF8E95A5),
                modifier = Modifier
                    .size(16.dp)
                    .clip(CircleShape)
                    .clickable { onToggleDeafen() }
            )
            if (!isCompact) {
                Spacer(modifier = Modifier.width(6.dp))
                Icon(
                    imageVector = Icons.Default.Tune,
                    contentDescription = "Configurações de áudio",
                    tint = Color(0xFF8E95A5),
                    modifier = Modifier
                        .size(16.dp)
                        .clip(CircleShape)
                        .clickable { onOpenAudioSettings() }
                )
            }
            Spacer(modifier = Modifier.width(6.dp))
            Box(
                modifier = Modifier
                    .size(24.dp)
                    .clip(CircleShape)
                    .background(Color(0xFFE53935))
                    .clickable { onLeaveVoice() },
                contentAlignment = Alignment.Center
            ) {
                Icon(
                    imageVector = Icons.Default.CallEnd,
                    contentDescription = "Sair da voz",
                    tint = Color.White,
                    modifier = Modifier.size(13.dp)
                )
            }
        }
    }
}

@Composable
private fun CallBarCircleButton(
    onClick: () -> Unit,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    contentDescription: String,
    tint: Color,
    background: Color,
    sizeDp: Int
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = Modifier
            .size(sizeDp.dp)
            .clip(CircleShape)
            .background(background)
            .clickable(onClick = onClick)
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier.size((sizeDp * 0.5f).dp)
        )
    }
}

@Composable
fun VoiceBottomBar(
    roomTitle: String?,
    isInVoice: Boolean,
    isMicMuted: Boolean,
    isDeafened: Boolean = false,
    isCameraOn: Boolean = false,
    isLarge: Boolean = true,
    onJoinVoice: () -> Unit = {},
    onToggleMic: () -> Unit,
    onToggleDeafen: () -> Unit = {},
    onToggleCamera: () -> Unit = {},
    onOpenAudioSettings: () -> Unit,
    onLeaveVoice: () -> Unit,
    onReturnToChannel: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val btnSize = if (isLarge) 40 else 32
    val borderColor = if (isInVoice) Color(0xFF23A55A).copy(alpha = 0.5f) else Color(0xFF333842)
    Surface(
        modifier = modifier
            .padding(
                horizontal = if (isLarge) 12.dp else 10.dp,
                vertical = if (isLarge) 8.dp else 6.dp
            )
            .fillMaxWidth(),
        shape = RoundedCornerShape(16.dp),
        color = Color(0xFF161920),
        shadowElevation = 8.dp,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(
                    horizontal = if (isLarge) 12.dp else 10.dp,
                    vertical = if (isLarge) 10.dp else 6.dp
                ),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .weight(1f, fill = false)
                    .then(
                        if (onReturnToChannel != null) {
                            Modifier
                                .clip(RoundedCornerShape(8.dp))
                                .clickable { onReturnToChannel() }
                                .padding(vertical = 2.dp, horizontal = 4.dp)
                        } else {
                            Modifier
                        }
                    )
            ) {
                Box(
                    modifier = Modifier
                        .size(if (isLarge) 10.dp else 8.dp)
                        .clip(CircleShape)
                        .background(
                            when {
                                !isInVoice -> Color(0xFF8E95A5)
                                isMicMuted -> Color(0xFFFF5252)
                                else -> Color(0xFF23A55A)
                            }
                        )
                )
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        text = when {
                            !isInVoice -> "Apenas assistindo"
                            isDeafened -> "Voz (Surdo)"
                            isMicMuted -> "Voz (Mutado)"
                            else -> "Conectado à Voz"
                        },
                        color = Color.White,
                        fontSize = if (isLarge) 13.sp else 12.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1
                    )
                    Text(
                        text = if (onReturnToChannel != null) {
                            "# ${roomTitle ?: "Canal"} • tocar para voltar"
                        } else {
                            "# ${roomTitle ?: "Canal"}"
                        },
                        color = if (onReturnToChannel != null) Color(0xFF7AE7A7) else Color(0xFF8E95A5),
                        fontSize = if (isLarge) 11.sp else 10.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            Spacer(modifier = Modifier.width(8.dp))

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (isLarge) 8.dp else 6.dp)
            ) {
                if (!isInVoice) {
                    Button(
                        onClick = onJoinVoice,
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF23A55A)),
                        shape = RoundedCornerShape(20.dp),
                        contentPadding = PaddingValues(
                            horizontal = if (isLarge) 14.dp else 10.dp,
                            vertical = 4.dp
                        ),
                        modifier = Modifier.height(btnSize.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Mic,
                            contentDescription = "Ativar voz",
                            tint = Color.White,
                            modifier = Modifier.size(if (isLarge) 16.dp else 14.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Entrar na Voz",
                            color = Color.White,
                            fontSize = if (isLarge) 12.sp else 11.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                    CallBarCircleButton(
                        onClick = onToggleCamera,
                        icon = if (isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                        contentDescription = if (isCameraOn) "Desligar câmera" else "Ligar câmera",
                        tint = if (isCameraOn) Color(0xFF23A55A) else Color(0xFFB0B7C3),
                        background = if (isCameraOn) Color(0xFF1E3A2F) else Color(0xFF222630),
                        sizeDp = btnSize
                    )
                    CallBarCircleButton(
                        onClick = onOpenAudioSettings,
                        icon = Icons.Default.Tune,
                        contentDescription = "Configurar áudio e barra",
                        tint = Color(0xFFB0B7C3),
                        background = Color(0xFF222630),
                        sizeDp = btnSize
                    )
                } else {
                    CallBarCircleButton(
                        onClick = onToggleMic,
                        icon = if (isMicMuted) Icons.Default.MicOff else Icons.Default.Mic,
                        contentDescription = if (isMicMuted) "Desmutar microfone" else "Mutar microfone",
                        tint = if (isMicMuted) Color(0xFFFF5252) else Color(0xFF23A55A),
                        background = if (isMicMuted) Color(0xFF381A22) else Color(0xFF1E3A2F),
                        sizeDp = btnSize
                    )
                    CallBarCircleButton(
                        onClick = onToggleDeafen,
                        icon = if (isDeafened) Icons.Default.HeadsetOff else Icons.Default.Headset,
                        contentDescription = if (isDeafened) "Ouvir voz" else "Ensurdecer voz",
                        tint = if (isDeafened) Color(0xFFFF5252) else Color(0xFFB0B7C3),
                        background = if (isDeafened) Color(0xFF381A22) else Color(0xFF222630),
                        sizeDp = btnSize
                    )
                    CallBarCircleButton(
                        onClick = onToggleCamera,
                        icon = if (isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                        contentDescription = if (isCameraOn) "Desligar câmera" else "Ligar câmera",
                        tint = if (isCameraOn) Color(0xFF23A55A) else Color(0xFFB0B7C3),
                        background = if (isCameraOn) Color(0xFF1E3A2F) else Color(0xFF222630),
                        sizeDp = btnSize
                    )
                    CallBarCircleButton(
                        onClick = onOpenAudioSettings,
                        icon = Icons.Default.Tune,
                        contentDescription = "Configurar áudio e barra",
                        tint = Color(0xFFB0B7C3),
                        background = Color(0xFF222630),
                        sizeDp = btnSize
                    )
                    if (isLarge) {
                        Button(
                            onClick = onLeaveVoice,
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                            shape = RoundedCornerShape(20.dp),
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                            modifier = Modifier.height(btnSize.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.CallEnd,
                                contentDescription = "Sair da voz",
                                tint = Color.White,
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "Sair",
                                color = Color.White,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    } else {
                        CallBarCircleButton(
                            onClick = onLeaveVoice,
                            icon = Icons.Default.CallEnd,
                            contentDescription = "Sair da voz",
                            tint = Color.White,
                            background = Color(0xFFE53935),
                            sizeDp = btnSize
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun VerticalCallBar(
    roomTitle: String?,
    isInVoice: Boolean,
    isMicMuted: Boolean,
    isDeafened: Boolean,
    isCameraOn: Boolean,
    isLarge: Boolean,
    onJoinVoice: () -> Unit,
    onToggleMic: () -> Unit,
    onToggleDeafen: () -> Unit,
    onToggleCamera: () -> Unit,
    onOpenAudioSettings: () -> Unit,
    onLeaveVoice: () -> Unit,
    onReturnToChannel: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    val btnSize = if (isLarge) 46 else 36
    val spacing = if (isLarge) 8.dp else 6.dp
    val pad = if (isLarge) 10.dp else 8.dp
    val borderColor = if (isInVoice) Color(0xFF23A55A).copy(alpha = 0.6f) else Color(0xFF3A4150)

    Surface(
        modifier = modifier,
        shape = RoundedCornerShape(20.dp),
        color = Color(0xEB161920),
        shadowElevation = 10.dp,
        border = BorderStroke(1.dp, borderColor)
    ) {
        Column(
            modifier = Modifier.padding(horizontal = pad, vertical = pad),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(spacing)
        ) {
            // Drag handle pill so it's clearly movable one-handed
            Box(
                modifier = Modifier
                    .width(if (isLarge) 26.dp else 20.dp)
                    .height(4.dp)
                    .clip(CircleShape)
                    .background(Color(0xFF5F6675))
            )
            if (onReturnToChannel != null) {
                Text(
                    text = "#${roomTitle ?: "Voz"}",
                    color = Color(0xFF7AE7A7),
                    fontSize = if (isLarge) 10.sp else 9.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .widthIn(max = if (isLarge) 64.dp else 48.dp)
                        .clip(RoundedCornerShape(6.dp))
                        .clickable { onReturnToChannel() }
                        .padding(horizontal = 2.dp, vertical = 1.dp)
                )
            }
            if (!isInVoice) {
                CallBarCircleButton(
                    onClick = onJoinVoice,
                    icon = Icons.Default.Mic,
                    contentDescription = "Entrar na voz",
                    tint = Color.White,
                    background = Color(0xFF23A55A),
                    sizeDp = btnSize
                )
            } else {
                CallBarCircleButton(
                    onClick = onToggleMic,
                    icon = if (isMicMuted) Icons.Default.MicOff else Icons.Default.Mic,
                    contentDescription = if (isMicMuted) "Desmutar" else "Mutar",
                    tint = if (isMicMuted) Color(0xFFFF5252) else Color(0xFF23A55A),
                    background = if (isMicMuted) Color(0xFF381A22) else Color(0xFF1E3A2F),
                    sizeDp = btnSize
                )
                CallBarCircleButton(
                    onClick = onToggleDeafen,
                    icon = if (isDeafened) Icons.Default.HeadsetOff else Icons.Default.Headset,
                    contentDescription = if (isDeafened) "Ouvir voz" else "Ensurdecer",
                    tint = if (isDeafened) Color(0xFFFF5252) else Color(0xFFB0B7C3),
                    background = if (isDeafened) Color(0xFF381A22) else Color(0xFF222630),
                    sizeDp = btnSize
                )
            }
            CallBarCircleButton(
                onClick = onToggleCamera,
                icon = if (isCameraOn) Icons.Default.Videocam else Icons.Default.VideocamOff,
                contentDescription = if (isCameraOn) "Desligar câmera" else "Ligar câmera",
                tint = if (isCameraOn) Color(0xFF23A55A) else Color(0xFFB0B7C3),
                background = if (isCameraOn) Color(0xFF1E3A2F) else Color(0xFF222630),
                sizeDp = btnSize
            )
            CallBarCircleButton(
                onClick = onOpenAudioSettings,
                icon = Icons.Default.Tune,
                contentDescription = "Configurar barra e áudio",
                tint = Color(0xFFB0B7C3),
                background = Color(0xFF222630),
                sizeDp = btnSize
            )
            if (isInVoice) {
                CallBarCircleButton(
                    onClick = onLeaveVoice,
                    icon = Icons.Default.CallEnd,
                    contentDescription = "Sair da voz",
                    tint = Color.White,
                    background = Color(0xFFE53935),
                    sizeDp = btnSize
                )
            }
        }
    }
}

@Composable
private fun PipCallView(
    roomTitle: String?,
    isInVoice: Boolean,
    isMicMuted: Boolean,
    isDeafened: Boolean,
    voiceCount: Int,
    activeSpeakerName: String?,
    streams: List<StreamItem>,
    selectedAudioId: String?,
    localCameraTrack: LocalVideoTrack?,
    roomManager: LiveKitRoomManager
) {
    val pipStream = pickPipVideoStream(streams, selectedAudioId)
    val videoTrack: VideoTrack? = when {
        pipStream?.screenTrack != null -> pipStream.screenTrack
        pipStream?.cameraShown == true && pipStream.cameraTrack != null -> pipStream.cameraTrack
        else -> localCameraTrack
    }

    if (videoTrack != null) {
        // Screen-share or camera thumbnail (16:9 PiP)
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black)
        ) {
            VideoTrackSurface(videoTrack = videoTrack, roomManager = roomManager)
            Row(
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0xB3101319))
                    .padding(horizontal = 8.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(5.dp)
            ) {
                Box(
                    modifier = Modifier
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(if (!isInVoice || isMicMuted) Color(0xFFFF5252) else Color(0xFF23A55A))
                )
                Text(
                    text = pipStream?.participantName ?: (roomTitle ?: "Ao vivo"),
                    color = Color.White,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    } else {
        // Audio-only vertical PiP (9:16) placed on the corner for one-handed RemoteAction control
        val borderColor = when {
            isDeafened || isMicMuted -> Color(0xFFE53935).copy(alpha = 0.7f)
            isInVoice -> Color(0xFF23A55A).copy(alpha = 0.7f)
            else -> Color(0xFF4E75FF).copy(alpha = 0.7f)
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF12151D))
                .border(2.dp, borderColor),
            contentAlignment = Alignment.Center
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 8.dp, vertical = 10.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.SpaceEvenly
            ) {
                Text(
                    text = "# ${roomTitle ?: "Voz"}",
                    color = Color.White,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(CircleShape)
                        .background(
                            when {
                                isDeafened || isMicMuted -> Color(0xFF381A22)
                                isInVoice -> Color(0xFF1E3A2F)
                                else -> Color(0xFF222630)
                            }
                        ),
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = when {
                            isDeafened -> Icons.Default.HeadsetOff
                            isMicMuted -> Icons.Default.MicOff
                            else -> Icons.Default.Mic
                        },
                        contentDescription = null,
                        tint = when {
                            isDeafened || isMicMuted -> Color(0xFFFF5252)
                            isInVoice -> Color(0xFF23A55A)
                            else -> Color(0xFF4E75FF)
                        },
                        modifier = Modifier.size(24.dp)
                    )
                }
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = when {
                            isDeafened -> "Surdo"
                            isMicMuted -> "Mutado"
                            isInVoice -> "Voz ativa"
                            else -> "Conectado"
                        },
                        color = if (isDeafened || isMicMuted) Color(0xFFFF8A8A) else Color(0xFF7AE7A7),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1
                    )
                    if (!activeSpeakerName.isNullOrBlank()) {
                        Text(
                            text = activeSpeakerName,
                            color = Color(0xFFD0D5DD),
                            fontSize = 10.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    } else if (voiceCount > 0) {
                        Text(
                            text = "$voiceCount na voz",
                            color = Color(0xFF8E95A5),
                            fontSize = 10.sp,
                            maxLines = 1
                        )
                    }
                }
            }
        }
    }
}

@Composable
fun VoiceMembersBar(members: List<VoiceMember>, serverUrl: String) {
    if (members.isEmpty()) return

    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    // Active speakers first, then alphabetical by name
    val sortedMembers = remember(members) {
        members.sortedWith(
            compareByDescending<VoiceMember> { it.isSpeaking }
                .thenBy { it.name.lowercase() }
        )
    }

    // Auto-scroll to beginning when someone starts speaking
    val anySpeaking = members.any { it.isSpeaking }
    LaunchedEffect(anySpeaking) {
        if (anySpeaking && listState.firstVisibleItemIndex > 0) {
            listState.animateScrollToItem(0)
        }
    }

    Row(
        verticalAlignment = Alignment.CenterVertically,
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 4.dp, vertical = 4.dp)
    ) {
        // Counter indicator chip
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .clip(RoundedCornerShape(12.dp))
                .background(Color(0xFF1B1F27))
                .padding(horizontal = 8.dp, vertical = 6.dp)
        ) {
            Icon(
                imageVector = Icons.Default.GraphicEq,
                contentDescription = null,
                tint = if (anySpeaking) Color(0xFF23A55A) else Color(0xFF4E75FF),
                modifier = Modifier.size(14.dp)
            )
            Spacer(modifier = Modifier.width(4.dp))
            Text(
                text = "${members.size}",
                color = Color(0xFFB0B7C3),
                fontSize = 12.sp,
                fontWeight = FontWeight.Bold
            )
        }

        Spacer(modifier = Modifier.width(6.dp))

        // Left carousel scroll button
        AnimatedVisibility(visible = listState.canScrollBackward) {
            IconButton(
                onClick = {
                    scope.launch {
                        val prev = (listState.firstVisibleItemIndex - 2).coerceAtLeast(0)
                        listState.animateScrollToItem(prev)
                    }
                },
                modifier = Modifier.size(28.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.ChevronLeft,
                    contentDescription = "Anterior",
                    tint = Color(0xFFB0B7C3),
                    modifier = Modifier.size(20.dp)
                )
            }
        }

        // Carousel of voice members
        LazyRow(
            state = listState,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            contentPadding = PaddingValues(horizontal = 4.dp),
            modifier = Modifier.weight(1f)
        ) {
            items(items = sortedMembers, key = { it.identity }) { member ->
                val avatarUrl = member.avatar?.let { "$serverUrl/api/avatar/${member.identity}?v=$it" }
                val borderColor by animateColorAsState(
                    targetValue = if (member.isSpeaking) Color(0xFF23A55A) else Color(0xFF2E3440),
                    label = "speakingBorder"
                )
                val backgroundColor by animateColorAsState(
                    targetValue = if (member.isSpeaking) Color(0xFF1B2A20) else Color(0xFF1E222B),
                    label = "speakingBg"
                )

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(16.dp))
                        .background(backgroundColor)
                        .border(
                            width = if (member.isSpeaking) 2.dp else 1.dp,
                            color = borderColor,
                            shape = RoundedCornerShape(16.dp)
                        )
                        .padding(horizontal = 10.dp, vertical = 6.dp)
                ) {
                    UserAvatar(
                        name = member.name,
                        avatarUrl = avatarUrl,
                        size = 20.dp,
                        isSpeaking = member.isSpeaking
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = member.name,
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium
                    )
                    if (member.isDeafened) {
                        Spacer(modifier = Modifier.width(4.dp))
                        Icon(
                            imageVector = Icons.Default.HeadsetOff,
                            contentDescription = "Ensurdecido",
                            tint = Color(0xFFFF5252),
                            modifier = Modifier.size(13.dp)
                        )
                    } else if (member.isMuted) {
                        Spacer(modifier = Modifier.width(4.dp))
                        Icon(
                            imageVector = Icons.Default.MicOff,
                            contentDescription = "Mutado",
                            tint = Color(0xFFFF5252),
                            modifier = Modifier.size(13.dp)
                        )
                    }
                }
            }
        }

        // Right carousel scroll button
        AnimatedVisibility(visible = listState.canScrollForward) {
            IconButton(
                onClick = {
                    scope.launch {
                        val next = (listState.firstVisibleItemIndex + 2).coerceAtMost(sortedMembers.size - 1)
                        listState.animateScrollToItem(next)
                    }
                },
                modifier = Modifier.size(28.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.ChevronRight,
                    contentDescription = "Próximo",
                    tint = Color(0xFFB0B7C3),
                    modifier = Modifier.size(20.dp)
                )
            }
        }
    }
}

@Composable
fun LocalCameraTile(
    track: LocalVideoTrack,
    isFrontCamera: Boolean,
    roomManager: LiveKitRoomManager,
    onSwitchCamera: () -> Unit,
    onStopCamera: () -> Unit
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(12.dp))
            .background(Color.Black)
            .border(width = 2.dp, color = Color(0xFF23A55A), shape = RoundedCornerShape(12.dp))
    ) {
        key(track) {
            AndroidView(
                factory = { ctx ->
                    SurfaceViewRenderer(ctx).apply {
                        setEnableHardwareScaler(true)
                        setMirror(isFrontCamera)
                        roomManager.initVideoRenderer(this)
                        roomManager.registerLocalPreviewRenderer(this)
                        track.addRenderer(this)
                    }
                },
                update = { renderer ->
                    renderer.setEnableHardwareScaler(true)
                    renderer.setMirror(isFrontCamera)
                },
                onRelease = { renderer ->
                    roomManager.registerLocalPreviewRenderer(null)
                    track.removeRenderer(renderer)
                    renderer.release()
                },
                modifier = Modifier.fillMaxSize()
            )
        }

        Row(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(Color(0x99000000))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "Sua Câmera",
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.SemiBold
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(Color(0xFF333842))
                        .clickable { onSwitchCamera() },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.Cameraswitch,
                        contentDescription = "Alternar câmera",
                        tint = Color.White,
                        modifier = Modifier.size(16.dp)
                    )
                }
                Box(
                    modifier = Modifier
                        .size(30.dp)
                        .clip(CircleShape)
                        .background(Color(0xFFE53935))
                        .clickable { onStopCamera() },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = Icons.Default.VideocamOff,
                        contentDescription = "Desligar câmera",
                        tint = Color.White,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
    }
}

@Composable
fun StreamCard(
    tile: Tile,
    roomManager: LiveKitRoomManager,
    isAudioSelected: Boolean,
    isSpeaking: Boolean = false,
    serverUrl: String,
    onSelectAudio: () -> Unit,
    onToggleMic: () -> Unit,
    onSelectQuality: (StreamQuality) -> Unit = {},
    onFullscreen: () -> Unit = {}
) {
    val stream = tile.stream
    var showQualityMenu by remember { mutableStateOf(false) }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 9f)
            .clip(RoundedCornerShape(12.dp))
            .background(Color(0xFF000000))
            .border(
                width = if (isSpeaking) 2.dp else if (isAudioSelected) 2.dp else 1.dp,
                color = if (isSpeaking) Color(0xFF23A55A) else if (isAudioSelected) Color(0xFF4E75FF) else Color(0xFF262A34),
                shape = RoundedCornerShape(12.dp)
            )
            .clickable { onSelectAudio() }
    ) {
        if (stream.quality == StreamQuality.AUDIO_ONLY) {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Text(text = "Só Áudio (economia)", color = Color(0xFF8E95A5), fontSize = 14.sp)
            }
        } else if (tile.track != null) {
            VideoTrackSurface(videoTrack = tile.track, roomManager = roomManager)
        } else {
            Box(
                modifier = Modifier.fillMaxSize(),
                contentAlignment = Alignment.Center
            ) {
                Text(text = "Apenas Áudio", color = Color.Gray, fontSize = 14.sp)
            }
        }

        // Overlay: Presenter name and audio/quality/fullscreen buttons
        Row(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth()
                .background(Color(0x99000000))
                .padding(horizontal = 12.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier.weight(1f)
            ) {
                val avatarUrl = stream.avatar?.let { "$serverUrl/api/avatar/${stream.participantId}?v=$it" }
                UserAvatar(
                    name = stream.participantName,
                    avatarUrl = avatarUrl,
                    size = 24.dp,
                    isSpeaking = isSpeaking
                )
                Spacer(modifier = Modifier.width(8.dp))
                Column {
                    Text(
                        text = stream.participantName,
                        color = Color.White,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Medium
                    )
                    if (tile.camera) {
                        Text(text = "Câmera", color = Color(0xFF9BA3AF), fontSize = 12.sp)
                    }
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                Box {
                    Text(
                        text = stream.quality.label,
                        color = if (stream.quality == StreamQuality.AUTO) Color(0xFFB0B7C3) else Color(0xFF4E75FF),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .clip(RoundedCornerShape(6.dp))
                            .background(Color(0xFF222630))
                            .clickable { showQualityMenu = true }
                            .padding(horizontal = 7.dp, vertical = 4.dp)
                    )
                    DropdownMenu(
                        expanded = showQualityMenu,
                        onDismissRequest = { showQualityMenu = false }
                    ) {
                        StreamQuality.entries.forEach { quality ->
                            DropdownMenuItem(
                                text = {
                                    Text(
                                        text = quality.label,
                                        fontWeight = if (quality == stream.quality) FontWeight.Bold else FontWeight.Normal
                                    )
                                },
                                onClick = {
                                    showQualityMenu = false
                                    onSelectQuality(quality)
                                }
                            )
                        }
                    }
                }
                Spacer(modifier = Modifier.width(6.dp))

                if (tile.track != null && stream.quality != StreamQuality.AUDIO_ONLY) {
                    Box(
                        modifier = Modifier
                            .size(30.dp)
                            .clip(CircleShape)
                            .background(Color(0xFF333842))
                            .clickable { onFullscreen() },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Default.Fullscreen,
                            contentDescription = "Tela cheia",
                            tint = Color.White,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(6.dp))
                }

                if (stream.hasMic) {
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(CircleShape)
                            .background(if (stream.micOn) Color(0xFF2E5BFF) else Color(0xFF333842))
                            .clickable { onToggleMic() },
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = if (stream.micOn) Icons.Default.Mic else Icons.Default.MicOff,
                            contentDescription = if (stream.micOn) {
                                "Silenciar o microfone de ${stream.participantName}"
                            } else {
                                "Ouvir o microfone de ${stream.participantName}"
                            },
                            tint = Color.White,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                    Spacer(modifier = Modifier.width(6.dp))
                }
                Box(
                    modifier = Modifier
                        .size(32.dp)
                        .clip(CircleShape)
                        .background(if (isAudioSelected) Color(0xFF2E5BFF) else Color(0xFF333842))
                        .clickable { onSelectAudio() },
                    contentAlignment = Alignment.Center
                ) {
                    Icon(
                        imageVector = if (isAudioSelected) Icons.AutoMirrored.Filled.VolumeUp else Icons.AutoMirrored.Filled.VolumeMute,
                        contentDescription = null,
                        tint = Color.White,
                        modifier = Modifier.size(18.dp)
                    )
                }
            }
        }
    }
}

@Composable
fun VideoTrackSurface(videoTrack: VideoTrack, roomManager: LiveKitRoomManager) {
    key(videoTrack) { AndroidView(
        factory = { ctx ->
            SurfaceViewRenderer(ctx).apply {
                setEnableHardwareScaler(true)
                roomManager.initVideoRenderer(this)
                videoTrack.addRenderer(this)
            }
        },
        update = { renderer ->
            renderer.setEnableHardwareScaler(true)
        },
        onRelease = { renderer ->
            videoTrack.removeRenderer(renderer)
            renderer.release()
        },
        modifier = Modifier.fillMaxSize()
    ) }
}
