package im.zoia.ui.room

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.VolumeUp
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.HeadsetOff
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Tag
import androidx.compose.material.icons.filled.Videocam
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import im.zoia.api.RoomInfo
import im.zoia.chat.ChatChannel
import im.zoia.chat.DirectChatInfo
import im.zoia.ui.common.UserAvatar

@Composable
fun ChannelDrawerSheet(
    currentRoomName: String,
    availableRooms: List<RoomInfo>,
    roomsError: String?,
    chats: List<ChatChannel>,
    directChats: List<DirectChatInfo>,
    activeChatId: String?,
    silencedChatIds: Set<String>,
    peoplePresence: Map<String, String>,
    serverUrl: String,
    myDeviceId: String,
    myAccountId: String,
    currentDeviceName: String,
    myAvatar: String?,
    myRole: String,
    myPresence: String,
    unreadNotifications: Int,
    roomsMax: Int,
    roomsCeiling: Int,
    canCreate: Boolean,
    onSelectRoom: (RoomInfo) -> Unit,
    onSelectChat: (String) -> Unit,
    onCreateRoom: (String) -> Unit,
    onDeleteRoom: (RoomInfo) -> Unit,
    onSetAwayRoom: (String?) -> Unit,
    onSetRoomsLimit: (Int) -> Unit,
    onMoveDevice: (String, String) -> Unit,
    onKickDevice: (String) -> Unit,
    onDisconnectDevice: (String) -> Unit,
    onRefresh: () -> Unit,
    onOpenSchedule: () -> Unit,
    onOpenProfile: () -> Unit,
    onOpenNotifications: () -> Unit,
    onCloseDrawer: () -> Unit
) {
    val context = LocalContext.current
    var searchQuery by remember { mutableStateOf("") }
    var voiceExpanded by remember { mutableStateOf(true) }
    var textExpanded by remember { mutableStateOf(true) }
    var dmExpanded by remember { mutableStateOf(true) }
    var showAdminCreate by remember { mutableStateOf(false) }
    var newChannelName by remember { mutableStateOf("") }
    var isCreating by remember { mutableStateOf(false) }
    var roomToDelete by remember { mutableStateOf<RoomInfo?>(null) }
    var modTargetDeviceId by remember { mutableStateOf<String?>(null) }
    var modTargetName by remember { mutableStateOf("") }

    val q = searchQuery.trim().lowercase()
    val filteredRooms = remember(availableRooms, q) {
        if (q.isEmpty()) availableRooms else availableRooms.filter { it.name.lowercase().contains(q) }
    }
    val filteredChats = remember(chats, q) {
        if (q.isEmpty()) chats else chats.filter { it.name.lowercase().contains(q) }
    }
    val filteredDms = remember(directChats, q) {
        if (q.isEmpty()) directChats else directChats.filter { it.peer.name.lowercase().contains(q) }
    }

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
                    text = "O canal será removido permanentemente. Só pode ser removido se estiver vazio.",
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

    ModalDrawerSheet(
        drawerContainerColor = Color(0xFF12151C),
        drawerContentColor = Color.White,
        modifier = Modifier.widthIn(min = 280.dp, max = 330.dp)
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Top Server Header + Quick Actions
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(start = 16.dp, end = 8.dp, top = 12.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "Zoia",
                    color = Color.White,
                    fontSize = 20.sp,
                    fontWeight = FontWeight.Bold
                )
                Row(verticalAlignment = Alignment.CenterVertically) {
                    IconButton(
                        onClick = {
                            onCloseDrawer()
                            onOpenSchedule()
                        },
                        modifier = Modifier.size(36.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Event,
                            contentDescription = "Agenda e Eventos",
                            tint = Color(0xFFB0B7C3),
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    IconButton(
                        onClick = onRefresh,
                        modifier = Modifier.size(36.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Refresh,
                            contentDescription = "Atualizar canais",
                            tint = Color(0xFFB0B7C3),
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }

            // Discord-style Search Bar
            OutlinedTextField(
                value = searchQuery,
                onValueChange = { searchQuery = it },
                placeholder = { Text("Buscar canais ou DMs", color = Color(0xFF7D8596), fontSize = 13.sp) },
                leadingIcon = {
                    Icon(
                        imageVector = Icons.Default.Search,
                        contentDescription = null,
                        tint = Color(0xFF7D8596),
                        modifier = Modifier.size(18.dp)
                    )
                },
                singleLine = true,
                shape = RoundedCornerShape(22.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedBorderColor = Color(0xFF333842),
                    unfocusedBorderColor = Color.Transparent,
                    focusedContainerColor = Color(0xFF1D212B),
                    unfocusedContainerColor = Color(0xFF1D212B)
                ),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 4.dp)
            )

            HorizontalDivider(color = Color(0xFF1E222D), modifier = Modifier.padding(top = 6.dp))

            // Scrollable Channels & Chats Tree
            LazyColumn(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .padding(horizontal = 8.dp),
                contentPadding = PaddingValues(vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                // --- Voice / Broadcast Channels Section ---
                item(key = "hdr_voice") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .clickable { voiceExpanded = !voiceExpanded }
                            .padding(horizontal = 8.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(
                                imageVector = if (voiceExpanded) Icons.Default.ExpandMore else Icons.Default.ExpandLess,
                                contentDescription = null,
                                tint = Color(0xFF8E95A5),
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "CANAIS DE VOZ / SALAS",
                                color = Color(0xFF8E95A5),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        if (canCreate) {
                            IconButton(
                                onClick = { showAdminCreate = !showAdminCreate },
                                modifier = Modifier.size(24.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Default.Add,
                                    contentDescription = "Gerenciar salas",
                                    tint = if (showAdminCreate) Color(0xFF4E75FF) else Color(0xFF8E95A5),
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                    }
                }

                if (canCreate && showAdminCreate) {
                    item(key = "admin_create_room") {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(horizontal = 8.dp, vertical = 4.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(Color(0xFF1A1E28))
                                .padding(10.dp),
                            verticalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Text("Limite: $roomsMax/$roomsCeiling", color = Color(0xFF8E95A5), fontSize = 11.sp)
                                Row {
                                    TextButton(
                                        onClick = { if (roomsMax > 1) onSetRoomsLimit(roomsMax - 1) },
                                        enabled = roomsMax > 1,
                                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                                    ) { Text("-1", color = Color(0xFF4E75FF), fontSize = 12.sp) }
                                    TextButton(
                                        onClick = { if (roomsMax < roomsCeiling) onSetRoomsLimit(roomsMax + 1) },
                                        enabled = roomsMax < roomsCeiling,
                                        contentPadding = PaddingValues(horizontal = 6.dp, vertical = 0.dp)
                                    ) { Text("+1", color = Color(0xFF4E75FF), fontSize = 12.sp) }
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically) {
                                OutlinedTextField(
                                    value = newChannelName,
                                    onValueChange = { newChannelName = it },
                                    placeholder = { Text("Novo canal", color = Color(0xFF5F6675), fontSize = 12.sp) },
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
                                Spacer(modifier = Modifier.width(6.dp))
                                Button(
                                    onClick = {
                                        val trimmed = newChannelName.trim()
                                        if (trimmed.isNotEmpty()) {
                                            isCreating = true
                                            newChannelName = ""
                                            onCreateRoom(trimmed)
                                            isCreating = false
                                        }
                                    },
                                    enabled = !isCreating && newChannelName.isNotBlank(),
                                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                                    shape = RoundedCornerShape(8.dp),
                                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp)
                                ) {
                                    Text("Criar", color = Color.White, fontSize = 12.sp)
                                }
                            }
                        }
                    }
                }

                if (voiceExpanded) {
                    if (filteredRooms.isEmpty()) {
                        item(key = "rooms_empty") {
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(horizontal = 12.dp, vertical = 8.dp),
                                horizontalAlignment = Alignment.Start
                            ) {
                                Text(
                                    text = roomsError ?: "Nenhum canal encontrado.",
                                    color = if (roomsError != null) Color(0xFFFF6B6B) else Color(0xFF8E95A5),
                                    fontSize = 12.sp
                                )
                                TextButton(onClick = onRefresh, contentPadding = PaddingValues(0.dp)) {
                                    Text("Tentar novamente", color = Color(0xFF4E75FF), fontSize = 12.sp)
                                }
                            }
                        }
                    } else {
                        items(items = filteredRooms, key = { "room_${it.id}" }) { room ->
                            val isCurrent = room.name == currentRoomName
                            val liveSet = remember(room.broadcasters) {
                                room.broadcasters.map { it.identity }.toSet()
                            }
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (isCurrent) Color(0xFF232938) else Color.Transparent)
                                    .clickable {
                                        onSelectRoom(room)
                                        onCloseDrawer()
                                    }
                                    .padding(horizontal = 10.dp, vertical = 8.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        modifier = Modifier.weight(1f)
                                    ) {
                                        Icon(
                                            imageVector = Icons.AutoMirrored.Filled.VolumeUp,
                                            contentDescription = null,
                                            tint = if (isCurrent) Color(0xFF7AE7A7) else Color(0xFF8E95A5),
                                            modifier = Modifier.size(18.dp)
                                        )
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text(
                                            text = room.name,
                                            color = if (isCurrent) Color.White else Color(0xFFD0D5DD),
                                            fontSize = 14.sp,
                                            fontWeight = if (isCurrent) FontWeight.Bold else FontWeight.Medium,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis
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

                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        if (room.broadcasters.isNotEmpty()) {
                                            Box(
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(8.dp))
                                                    .background(Color(0xFF381A22))
                                                    .padding(horizontal = 5.dp, vertical = 1.dp)
                                            ) {
                                                Text(
                                                    text = "${room.broadcasters.size} LIVE",
                                                    color = Color(0xFFFF6B6B),
                                                    fontSize = 9.sp,
                                                    fontWeight = FontWeight.Bold
                                                )
                                            }
                                            Spacer(modifier = Modifier.width(4.dp))
                                        }
                                        if (isCurrent) {
                                            Icon(
                                                imageVector = Icons.Default.Check,
                                                contentDescription = "Canal atual",
                                                tint = Color(0xFF23A55A),
                                                modifier = Modifier.size(16.dp)
                                            )
                                        }
                                        if (canCreate && !room.isDefault) {
                                            TextButton(
                                                onClick = { onSetAwayRoom(if (room.away) null else room.id) },
                                                contentPadding = PaddingValues(horizontal = 4.dp, vertical = 0.dp)
                                            ) {
                                                Text(
                                                    text = if (room.away) "Ativo" else "Ausente",
                                                    color = Color(0xFFF0B232),
                                                    fontSize = 10.sp
                                                )
                                            }
                                            IconButton(
                                                onClick = { roomToDelete = room },
                                                modifier = Modifier.size(24.dp)
                                            ) {
                                                Icon(
                                                    imageVector = Icons.Default.Delete,
                                                    contentDescription = "Excluir canal",
                                                    tint = Color(0xFFFF6B6B),
                                                    modifier = Modifier.size(15.dp)
                                                )
                                            }
                                        }
                                    }
                                }

                                // Indented Discord-style Voice/Room Participants
                                if (room.participants.isNotEmpty()) {
                                    Spacer(modifier = Modifier.height(6.dp))
                                    Column(
                                        modifier = Modifier.padding(start = 24.dp),
                                        verticalArrangement = Arrangement.spacedBy(5.dp)
                                    ) {
                                        room.participants.forEach { p ->
                                            val avatarUrl = p.avatar?.let { "$serverUrl/api/avatar/${p.identity}?v=$it" }
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Row(
                                                    verticalAlignment = Alignment.CenterVertically,
                                                    modifier = Modifier.weight(1f)
                                                ) {
                                                    UserAvatar(
                                                        name = p.name,
                                                        avatarUrl = avatarUrl,
                                                        role = p.role,
                                                        size = 20.dp
                                                    )
                                                    Spacer(modifier = Modifier.width(6.dp))
                                                    Text(
                                                        text = p.name,
                                                        color = Color(0xFFBFC5D2),
                                                        fontSize = 12.sp,
                                                        maxLines = 1,
                                                        overflow = TextOverflow.Ellipsis
                                                    )
                                                }
                                                Row(verticalAlignment = Alignment.CenterVertically) {
                                                    if (p.identity in liveSet) {
                                                        Icon(
                                                            imageVector = Icons.Default.Videocam,
                                                            contentDescription = "Transmitindo",
                                                            tint = Color(0xFFFF6B6B),
                                                            modifier = Modifier.size(13.dp)
                                                        )
                                                        Spacer(modifier = Modifier.width(4.dp))
                                                    }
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
                                                            modifier = Modifier.size(20.dp)
                                                        ) {
                                                            Icon(
                                                                Icons.Default.MoreVert,
                                                                contentDescription = "Ações",
                                                                tint = Color(0xFF8E95A5),
                                                                modifier = Modifier.size(13.dp)
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }

                                // Broadcaster thumbnail peek for other channels
                                if (room.broadcasters.isNotEmpty() && !isCurrent) {
                                    Spacer(modifier = Modifier.height(6.dp))
                                    LazyRow(
                                        modifier = Modifier.padding(start = 24.dp),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        items(room.broadcasters, key = { "${room.id}_${it.identity}" }) { b ->
                                            Column(modifier = Modifier.width(104.dp)) {
                                                if (b.preview != null && serverUrl.isNotEmpty()) {
                                                    val previewUrl = "$serverUrl/api/rooms/${room.id}/preview/${b.identity}?v=${b.preview}"
                                                    AsyncImage(
                                                        model = ImageRequest.Builder(context).data(previewUrl).crossfade(true).build(),
                                                        contentDescription = b.source?.displayLabel ?: b.name,
                                                        contentScale = ContentScale.Crop,
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .height(58.dp)
                                                            .clip(RoundedCornerShape(6.dp))
                                                            .background(Color.Black)
                                                    )
                                                } else {
                                                    Box(
                                                        modifier = Modifier
                                                            .fillMaxWidth()
                                                            .height(58.dp)
                                                            .clip(RoundedCornerShape(6.dp))
                                                            .background(Color(0xFF0E1016)),
                                                        contentAlignment = Alignment.Center
                                                    ) {
                                                        Icon(Icons.Default.Videocam, contentDescription = null, tint = Color(0xFF4E75FF), modifier = Modifier.size(18.dp))
                                                    }
                                                }
                                                Text(
                                                    text = b.source?.displayLabel?.let { "${b.name}: $it" } ?: b.name,
                                                    color = Color(0xFF9EA6B8),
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

                // --- Text Channels Section ---
                if (filteredChats.isNotEmpty()) {
                    item(key = "hdr_text") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { textExpanded = !textExpanded }
                                .padding(horizontal = 8.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = if (textExpanded) Icons.Default.ExpandMore else Icons.Default.ExpandLess,
                                contentDescription = null,
                                tint = Color(0xFF8E95A5),
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "CANAIS DE TEXTO",
                                color = Color(0xFF8E95A5),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (textExpanded) {
                        items(items = filteredChats, key = { "chat_${it.id}" }) { chat ->
                            val isSelected = chat.id == activeChatId
                            val silenced = chat.id in silencedChatIds
                            val unread = if (silenced) 0 else (chat.unread ?: 0)
                            val mentions = if (silenced) 0 else (chat.mentions ?: 0)
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (isSelected) Color(0xFF1F2430) else Color.Transparent)
                                    .clickable {
                                        onSelectChat(chat.id)
                                        onCloseDrawer()
                                    }
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                    Icon(
                                        imageVector = Icons.Default.Tag,
                                        contentDescription = null,
                                        tint = if (unread > 0) Color.White else Color(0xFF7D8596),
                                        modifier = Modifier.size(17.dp)
                                    )
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text(
                                        text = chat.name,
                                        color = if (unread > 0 || isSelected) Color.White else Color(0xFFA0A7B8),
                                        fontSize = 14.sp,
                                        fontWeight = if (unread > 0) FontWeight.Bold else FontWeight.Normal,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                if (unread > 0) {
                                    DrawerUnreadPill(count = unread, hasMention = mentions > 0)
                                }
                            }
                        }
                    }
                }

                // --- Direct Messages Section ---
                if (filteredDms.isNotEmpty()) {
                    item(key = "hdr_dm") {
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { dmExpanded = !dmExpanded }
                                .padding(horizontal = 8.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Icon(
                                imageVector = if (dmExpanded) Icons.Default.ExpandMore else Icons.Default.ExpandLess,
                                contentDescription = null,
                                tint = Color(0xFF8E95A5),
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(4.dp))
                            Text(
                                text = "MENSAGENS DIRETAS",
                                color = Color(0xFF8E95A5),
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    if (dmExpanded) {
                        items(items = filteredDms, key = { "dm_${it.id}" }) { dm ->
                            val isSelected = dm.id == activeChatId
                            val silenced = dm.id in silencedChatIds
                            val unread = if (silenced) 0 else (dm.unread ?: 0)
                            val mentions = if (silenced) 0 else (dm.mentions ?: 0)
                            val avatarUrl = dm.peer.avatar?.let { "$serverUrl/api/avatar/account/${dm.peer.id}?v=$it" }
                            val presence = peoplePresence[dm.peer.id] ?: "offline"
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(if (isSelected) Color(0xFF1F2430) else Color.Transparent)
                                    .clickable {
                                        onSelectChat(dm.id)
                                        onCloseDrawer()
                                    }
                                    .padding(horizontal = 10.dp, vertical = 7.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                                    UserAvatar(
                                        name = dm.peer.name,
                                        avatarUrl = avatarUrl,
                                        presence = presence,
                                        size = 24.dp
                                    )
                                    Spacer(modifier = Modifier.width(8.dp))
                                    Text(
                                        text = dm.peer.name,
                                        color = if (unread > 0 || isSelected) Color.White else Color(0xFFB0B7C3),
                                        fontSize = 14.sp,
                                        fontWeight = if (unread > 0) FontWeight.Bold else FontWeight.Normal,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis
                                    )
                                }
                                if (unread > 0) {
                                    DrawerUnreadPill(count = unread, hasMention = mentions > 0)
                                }
                            }
                        }
                    }
                }
            }

            // Bottom Discord-style Sticky User Card
            val myAvatarUrl = myAvatar?.let { "$serverUrl/api/avatar/account/$myAccountId?v=$it" }
            val presenceLabel = when (myPresence) {
                "busy" -> "Ocupado"
                "away" -> "Ausente"
                "invisible" -> "Invisível"
                else -> "Online"
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(10.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xFF1B1F29))
                    .padding(horizontal = 10.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable {
                            onCloseDrawer()
                            onOpenProfile()
                        }
                        .padding(end = 6.dp)
                ) {
                    UserAvatar(
                        name = currentDeviceName,
                        avatarUrl = myAvatarUrl,
                        role = myRole,
                        presence = myPresence,
                        size = 34.dp
                    )
                    Spacer(modifier = Modifier.width(10.dp))
                    Column {
                        Text(
                            text = currentDeviceName,
                            color = Color.White,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = presenceLabel,
                            color = Color(0xFF8E95A5),
                            fontSize = 11.sp,
                            maxLines = 1
                        )
                    }
                }

                Box {
                    IconButton(
                        onClick = {
                            onCloseDrawer()
                            onOpenNotifications()
                        },
                        modifier = Modifier.size(36.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.Notifications,
                            contentDescription = "Notificações",
                            tint = Color(0xFFB0B7C3),
                            modifier = Modifier.size(20.dp)
                        )
                    }
                    if (unreadNotifications > 0) {
                        Box(
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .size(9.dp)
                                .clip(CircleShape)
                                .background(Color(0xFFFF5252))
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun DrawerUnreadPill(count: Int, hasMention: Boolean) {
    Box(
        modifier = Modifier
            .clip(CircleShape)
            .background(if (hasMention) Color(0xFFFF5252) else Color(0xFF4E75FF))
            .padding(horizontal = 6.dp, vertical = 1.dp)
    ) {
        Text(
            text = if (count > 99) "99+" else "$count",
            color = Color.White,
            fontSize = 10.sp,
            fontWeight = FontWeight.Bold
        )
    }
}
