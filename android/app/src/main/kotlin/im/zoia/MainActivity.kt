package im.zoia

import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.util.Rational
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import im.zoia.auth.SessionState
import im.zoia.livekit.RoomConnectionState
import im.zoia.livekit.pickPipVideoStream
import im.zoia.livekit.pipAspectRatioParts
import im.zoia.livekit.shouldEnablePip
import im.zoia.notifications.NotificationCenter
import im.zoia.ui.auth.AuthScreen
import im.zoia.ui.auth.WaitingScreen
import im.zoia.ui.room.RoomScreen
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val app get() = ZoiaApp.instance

    private val pipActionReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            when (intent?.action) {
                ACTION_PIP_TOGGLE_MIC -> app.roomManager.toggleMicrophone()
                ACTION_PIP_TOGGLE_DEAFEN -> app.roomManager.toggleDeafened()
                ACTION_PIP_LEAVE_VOICE -> lifecycleScope.launch { app.roomManager.leaveVoice() }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ContextCompat.registerReceiver(
            this,
            pipActionReceiver,
            IntentFilter().apply {
                addAction(ACTION_PIP_TOGGLE_MIC)
                addAction(ACTION_PIP_TOGGLE_DEAFEN)
                addAction(ACTION_PIP_LEAVE_VOICE)
            },
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        handleNotificationNavigation(intent)
        // No credential is ever taken from the launching intent: this activity
        // is exported, so any app could start it with one and point Zoia at a
        // server of its choosing. Signing in is the only way in.
        setContent {
            ZoiaRoot()
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleNotificationNavigation(intent)
    }

    private fun handleNotificationNavigation(intent: Intent?) {
        val chatId = intent?.getStringExtra(NotificationCenter.EXTRA_CHAT_ID)
        val channelId = intent?.getStringExtra(NotificationCenter.EXTRA_CHANNEL_ID)
        if (!chatId.isNullOrBlank()) {
            app.notificationCenter.requestOpenChat(chatId)
        }
        if (!channelId.isNullOrBlank()) {
            app.notificationCenter.requestJoinChannel(channelId)
        }
    }

    @Composable
    private fun ZoiaRoot() {
        val sessionState by app.sessionManager.sessionState.collectAsState()
        val scope = rememberCoroutineScope()

        val connectionState by app.roomManager.connectionState.collectAsState()
        val isInVoice by app.roomManager.isInVoice.collectAsState()
        val isMicMuted by app.roomManager.isMicrophoneMuted.collectAsState()
        val isDeafened by app.roomManager.isDeafened.collectAsState()
        val streams by app.roomManager.streams.collectAsState()
        val localCameraTrack by app.roomManager.localCameraTrack.collectAsState()
        val selectedAudioId by app.roomManager.selectedAudioParticipantId.collectAsState()

        LaunchedEffect(Unit) {
            app.sessionManager.restoreSession()
        }

        // Keep Android PiP parameters synchronized with current call & screen-share state
        LaunchedEffect(
            sessionState,
            connectionState,
            isInVoice,
            isMicMuted,
            isDeafened,
            streams,
            localCameraTrack,
            selectedAudioId
        ) {
            updatePipParams()
        }

        // Signed in: ask now and then who this device is, so a role change,
        // or being signed out or disabled from elsewhere, is taken in without
        // a restart. The channel list notices sooner when it is open.
        val signedIn = sessionState as? SessionState.Authenticated
        LaunchedEffect(signedIn?.accountId) {
            if (signedIn != null) {
                app.chatManager.myAccountId = signedIn.accountId
                app.notificationCenter.myAccountId = signedIn.accountId
                app.chatManager.start()
                app.presenceManager.start()
                app.scheduleManager.start()
                app.notificationCenter.start()
            } else {
                app.chatManager.myAccountId = ""
                app.notificationCenter.myAccountId = ""
                app.notificationCenter.stop()
                app.scheduleManager.stop()
                app.presenceManager.stop()
                app.chatManager.stop()
            }
        }
        LaunchedEffect(signedIn != null) {
            while (signedIn != null) {
                delay(ACCOUNT_POLL_MS)
                app.sessionManager.refresh()
            }
        }

        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF0D0F12))
        ) {
            when (val state = sessionState) {
                is SessionState.Pending -> {
                    WaitingScreen(sessionManager = app.sessionManager, email = state.email)
                }
                is SessionState.SignedOut -> {
                    AuthScreen(sessionManager = app.sessionManager, initialMessage = state.message)
                }
                is SessionState.Initial, is SessionState.Loading -> {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = Color(0xFF4E75FF))
                    }
                }
                is SessionState.Authenticated -> {
                    RoomScreen(
                        roomManager = app.roomManager,
                        sessionManager = app.sessionManager,
                        apiClient = app.apiClient,
                        onEnterPiP = { enterPipMode() }
                    )
                }
                is SessionState.Error -> {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(32.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.Center
                        ) {
                            Text(
                                text = "Não foi possível conectar",
                                color = Color.White,
                                fontSize = 20.sp,
                                fontWeight = FontWeight.Bold
                            )
                            Spacer(modifier = Modifier.height(8.dp))
                            Text(
                                text = state.message,
                                color = Color(0xFF8E95A5),
                                fontSize = 14.sp,
                                textAlign = TextAlign.Center
                            )
                            Spacer(modifier = Modifier.height(24.dp))
                            Button(
                                onClick = {
                                    scope.launch { app.sessionManager.restoreSession() }
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF4E75FF))
                            ) {
                                Text("Tentar Novamente", color = Color.White)
                            }
                            Spacer(modifier = Modifier.height(12.dp))
                            TextButton(
                                onClick = { scope.launch { app.sessionManager.signOut() } }
                            ) {
                                Text("Sair desta conta", color = Color(0xFF6B7280), fontSize = 13.sp)
                            }
                        }
                    }
                }
            }
        }
    }

    private fun isPipAllowedNow(): Boolean {
        if (app.sessionManager.sessionState.value !is SessionState.Authenticated) return false
        val connected = app.roomManager.connectionState.value is RoomConnectionState.Connected
        val inVoice = app.roomManager.isInVoice.value
        val hasVideo = hasActivePipVideo()
        return shouldEnablePip(isConnected = connected, isInVoice = inVoice, hasActiveVideo = hasVideo)
    }

    private fun hasActivePipVideo(): Boolean {
        val stream = pickPipVideoStream(
            app.roomManager.streams.value,
            app.roomManager.selectedAudioParticipantId.value
        )
        return stream != null || app.roomManager.localCameraTrack.value != null
    }

    private fun buildPipParams(): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val hasVideo = hasActivePipVideo()
        val (ratioW, ratioH) = pipAspectRatioParts(hasVideo)
        val builder = PictureInPictureParams.Builder()
            .setAspectRatio(Rational(ratioW, ratioH))

        if (app.roomManager.isInVoice.value) {
            val muted = app.roomManager.isMicrophoneMuted.value
            val deafened = app.roomManager.isDeafened.value
            val actions = listOf(
                pipRemoteAction(
                    requestCode = 101,
                    action = ACTION_PIP_TOGGLE_MIC,
                    iconRes = if (muted) R.drawable.ic_pip_mic_off else R.drawable.ic_pip_mic_on,
                    title = if (muted) "Desmutar" else "Mutar"
                ),
                pipRemoteAction(
                    requestCode = 102,
                    action = ACTION_PIP_TOGGLE_DEAFEN,
                    iconRes = if (deafened) R.drawable.ic_pip_headset_off else R.drawable.ic_pip_headset_on,
                    title = if (deafened) "Ouvir" else "Surdo"
                ),
                pipRemoteAction(
                    requestCode = 103,
                    action = ACTION_PIP_LEAVE_VOICE,
                    iconRes = R.drawable.ic_pip_call_end,
                    title = "Sair"
                )
            )
            builder.setActions(actions)
        } else {
            builder.setActions(emptyList())
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            builder.setAutoEnterEnabled(isPipAllowedNow())
            builder.setSeamlessResizeEnabled(hasVideo)
        }
        return builder.build()
    }

    private fun pipRemoteAction(
        requestCode: Int,
        action: String,
        iconRes: Int,
        title: String
    ): RemoteAction {
        val intent = Intent(action).setPackage(packageName)
        val pending = PendingIntent.getBroadcast(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return RemoteAction(
            Icon.createWithResource(this, iconRes),
            title,
            title,
            pending
        )
    }

    private fun updatePipParams() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            buildPipParams()?.let {
                try {
                    setPictureInPictureParams(it)
                } catch (_: Exception) {}
            }
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        app.roomManager.setInPipMode(isInPictureInPictureMode)
    }

    @Suppress("DEPRECATION")
    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S && isPipAllowedNow()) {
            enterPipMode()
        }
    }

    private fun enterPipMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isPipAllowedNow()) {
            buildPipParams()?.let {
                try {
                    enterPictureInPictureMode(it)
                } catch (_: Exception) {}
            }
        }
    }

    companion object {
        private const val ACCOUNT_POLL_MS = 30_000L
        private const val ACTION_PIP_TOGGLE_MIC = "im.zoia.action.PIP_TOGGLE_MIC"
        private const val ACTION_PIP_TOGGLE_DEAFEN = "im.zoia.action.PIP_TOGGLE_DEAFEN"
        private const val ACTION_PIP_LEAVE_VOICE = "im.zoia.action.PIP_LEAVE_VOICE"
    }

    override fun onDestroy() {
        super.onDestroy()
        try {
            unregisterReceiver(pipActionReceiver)
        } catch (_: Exception) {}
        if (isFinishing) {
            app.roomManager.disconnect()
        }
    }
}
