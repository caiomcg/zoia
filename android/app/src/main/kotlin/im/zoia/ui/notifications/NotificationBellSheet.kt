package im.zoia.ui.notifications

import android.Manifest
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cake
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.NotificationsActive
import androidx.compose.material.icons.filled.OpenInNew
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import im.zoia.notifications.NotificationCenter
import im.zoia.notifications.ZoiaNotification
import im.zoia.schedule.BIRTHDAY_GREETINGS
import im.zoia.schedule.ScheduleManager
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NotificationBellSheet(
    notificationCenter: NotificationCenter,
    scheduleManager: ScheduleManager,
    onOpenChat: (String) -> Unit,
    onJoinEventChannel: (String) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()

    val notifications by notificationCenter.notifications.collectAsState()
    val dmEnabled by notificationCenter.dmEnabled.collectAsState()
    val muteMentions by notificationCenter.muteMentions.collectAsState()
    val chatMessagesEnabled by notificationCenter.chatMessagesEnabled.collectAsState()
    val muteEvents by notificationCenter.muteEvents.collectAsState()
    val notifyInForeground by notificationCenter.notifyInForeground.collectAsState()
    val systemStatus by notificationCenter.systemStatus.collectAsState()

    var showControls by remember { mutableStateOf(false) }
    var testStatusMessage by remember { mutableStateOf<String?>(null) }

    val permLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.RequestPermission()
    ) {
        notificationCenter.refreshSystemStatus()
    }

    LaunchedEffect(Unit) {
        notificationCenter.markAllRead()
        notificationCenter.refreshSystemStatus()
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                notificationCenter.refreshSystemStatus()
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 300.dp, max = 600.dp)
                .padding(horizontal = 16.dp, vertical = 8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = if (showControls) "Controle de Notificações" else "Notificações",
                    color = Color.White,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.Bold
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (!showControls && notifications.isNotEmpty()) {
                        TextButton(onClick = { notificationCenter.clearAll() }) {
                            Text("Limpar", color = Color(0xFF8E95A5), fontSize = 12.sp)
                        }
                    }
                    IconButton(onClick = { showControls = !showControls }) {
                        Icon(
                            imageVector = if (showControls) Icons.Default.Notifications else Icons.Default.Tune,
                            contentDescription = if (showControls) "Ver alertas" else "Configurar notificações",
                            tint = if (showControls) Color(0xFF4E75FF) else Color(0xFF8E95A5)
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Fechar", tint = Color(0xFF8E95A5))
                    }
                }
            }

            if (!systemStatus.hasPostPermission || !systemStatus.appEnabled) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(bottom = 10.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color(0xFF381A22))
                        .padding(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = if (!systemStatus.hasPostPermission) {
                            "Permissão de notificações desativada neste Android."
                        } else {
                            "Notificações bloqueadas em Informações do app."
                        },
                        color = Color(0xFFFFB4B4),
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    TextButton(
                        onClick = {
                            if (!systemStatus.hasPostPermission && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                                permLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            } else {
                                openAppNotificationSettings(context)
                            }
                        }
                    ) {
                        Text("Ativar", color = Color.White, fontSize = 12.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }

            if (showControls) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f)
                        .verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = "Controle no aplicativo e nos canais do Android (Informações do app > Notificações):",
                        color = Color(0xFF8E95A5),
                        fontSize = 12.sp
                    )

                    NotificationCategoryRow(
                        title = "Mensagens Diretas (DMs)",
                        subtitle = "Alertas imediatos de mensagens privadas",
                        checked = dmEnabled,
                        systemChannelActive = systemStatus.dmEnabled,
                        onCheckedChange = { notificationCenter.setDmEnabled(it) },
                        onOpenChannelSettings = {
                            openChannelNotificationSettings(context, NotificationCenter.CHANNEL_DM)
                        }
                    )

                    NotificationCategoryRow(
                        title = "Menções (@você)",
                        subtitle = "Quando citarem seu nome em um canal",
                        checked = !muteMentions,
                        systemChannelActive = systemStatus.mentionsEnabled,
                        onCheckedChange = { notificationCenter.setMuteMentions(!it) },
                        onOpenChannelSettings = {
                            openChannelNotificationSettings(context, NotificationCenter.CHANNEL_MENTIONS)
                        }
                    )

                    NotificationCategoryRow(
                        title = "Mensagens de Chat",
                        subtitle = "Canais de texto públicos enquanto o chat está fechado",
                        checked = chatMessagesEnabled,
                        systemChannelActive = systemStatus.chatMessagesEnabled,
                        onCheckedChange = { notificationCenter.setChatMessagesEnabled(it) },
                        onOpenChannelSettings = {
                            openChannelNotificationSettings(context, NotificationCenter.CHANNEL_CHAT)
                        }
                    )

                    NotificationCategoryRow(
                        title = "Eventos e Aniversários",
                        subtitle = "Lembretes de eventos começando e aniversariantes",
                        checked = !muteEvents,
                        systemChannelActive = systemStatus.eventsEnabled,
                        onCheckedChange = { notificationCenter.setMuteEvents(!it) },
                        onOpenChannelSettings = {
                            openChannelNotificationSettings(context, NotificationCenter.CHANNEL_EVENTS)
                        }
                    )

                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(Color(0xFF222630))
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = "Notificar com app aberto",
                                color = Color.White,
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold
                            )
                            Text(
                                text = "Mostra alerta do Android ao assistir stream/PiP fora do chat",
                                color = Color(0xFF8E95A5),
                                fontSize = 11.sp
                            )
                        }
                        Switch(
                            checked = notifyInForeground,
                            onCheckedChange = { notificationCenter.setNotifyInForeground(it) }
                        )
                    }

                    Spacer(modifier = Modifier.height(4.dp))

                    OutlinedButton(
                        onClick = { openAppNotificationSettings(context) },
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.OpenInNew,
                            contentDescription = null,
                            tint = Color(0xFF4E75FF),
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Abrir Notificações no Android", color = Color.White, fontSize = 13.sp)
                    }

                    Button(
                        onClick = {
                            val ok = notificationCenter.sendTestNotification()
                            testStatusMessage = if (ok) {
                                "Notificação de teste enviada."
                            } else {
                                "Bloqueada pelo Android — toque em Ativar ou ajuste em Configurações."
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                        modifier = Modifier.fillMaxWidth(),
                        shape = RoundedCornerShape(10.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.NotificationsActive,
                            contentDescription = null,
                            tint = Color.White,
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Enviar notificação de teste", color = Color.White, fontSize = 13.sp)
                    }

                    testStatusMessage?.let { msg ->
                        Text(
                            text = msg,
                            color = Color(0xFFB0B7C3),
                            fontSize = 12.sp,
                            modifier = Modifier.padding(top = 2.dp)
                        )
                    }
                }
            } else {
                if (notifications.isEmpty()) {
                    Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text("Tudo em dia por aqui.", color = Color(0xFF8E95A5), fontSize = 14.sp)
                            Spacer(modifier = Modifier.height(8.dp))
                            TextButton(onClick = { showControls = true }) {
                                Text("Configurar canais e alertas", color = Color(0xFF4E75FF), fontSize = 12.sp)
                            }
                        }
                    }
                } else {
                    LazyColumn(
                        modifier = Modifier.fillMaxWidth().weight(1f),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(notifications, key = { it.id }) { item ->
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(Color(0xFF222630))
                                    .clickable {
                                        when (item) {
                                            is ZoiaNotification.Mention -> {
                                                onOpenChat(item.chatId)
                                                onDismiss()
                                            }
                                            is ZoiaNotification.EventAlert -> {
                                                item.event.channelId?.let { chId ->
                                                    onJoinEventChannel(chId)
                                                    onDismiss()
                                                }
                                            }
                                            else -> Unit
                                        }
                                    }
                                    .padding(12.dp)
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    if (item is ZoiaNotification.BirthdayAlert) {
                                        Icon(Icons.Default.Cake, contentDescription = null, tint = Color(0xFFFFB74D), modifier = Modifier.size(16.dp))
                                        Spacer(modifier = Modifier.width(6.dp))
                                    }
                                    Text(text = item.title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                                }
                                Spacer(modifier = Modifier.height(3.dp))
                                Text(text = item.body, color = Color(0xFFB0B7C3), fontSize = 12.sp)

                                if (item is ZoiaNotification.BirthdayAlert && !item.isOwnBirthday) {
                                    Spacer(modifier = Modifier.height(8.dp))
                                    if (item.congratulated) {
                                        Text(
                                            text = "Parabéns enviado por DM!",
                                            color = Color(0xFF23A55A),
                                            fontSize = 12.sp,
                                            fontWeight = FontWeight.SemiBold
                                        )
                                    } else {
                                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            BIRTHDAY_GREETINGS.forEach { greeting ->
                                                OutlinedButton(
                                                    onClick = {
                                                        scope.launch {
                                                            val sent = scheduleManager.sendBirthdayGreeting(item.subjectId, greeting)
                                                            if (sent) notificationCenter.markCongratulated(item.subjectId)
                                                        }
                                                    },
                                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                                    shape = RoundedCornerShape(8.dp),
                                                    modifier = Modifier.fillMaxWidth()
                                                ) {
                                                    Text(greeting, fontSize = 12.sp, color = Color(0xFFD6E0FF))
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(12.dp))
        }
    }
}

@Composable
private fun NotificationCategoryRow(
    title: String,
    subtitle: String,
    checked: Boolean,
    systemChannelActive: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    onOpenChannelSettings: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF222630))
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(text = title, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            Text(
                text = if (!systemChannelActive) "Desativado nas configurações do Android" else subtitle,
                color = if (!systemChannelActive) Color(0xFFFF8A8A) else Color(0xFF8E95A5),
                fontSize = 11.sp
            )
        }
        IconButton(onClick = onOpenChannelSettings, modifier = Modifier.size(32.dp)) {
            Icon(
                imageVector = Icons.Default.Settings,
                contentDescription = "Canal no Android",
                tint = Color(0xFF8E95A5),
                modifier = Modifier.size(16.dp)
            )
        }
        Spacer(modifier = Modifier.width(4.dp))
        Switch(
            checked = checked && systemChannelActive,
            onCheckedChange = { wantEnable ->
                if (wantEnable && !systemChannelActive) {
                    onOpenChannelSettings()
                } else {
                    onCheckedChange(wantEnable)
                }
            }
        )
    }
}

private fun openAppNotificationSettings(context: Context) {
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
    } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", context.packageName, null)
        }
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (_: Exception) {}
}

private fun openChannelNotificationSettings(context: Context, channelId: String) {
    val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).apply {
            putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
            putExtra(Settings.EXTRA_CHANNEL_ID, channelId)
        }
    } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
            data = Uri.fromParts("package", context.packageName, null)
        }
    }
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try {
        context.startActivity(intent)
    } catch (_: Exception) {
        openAppNotificationSettings(context)
    }
}
