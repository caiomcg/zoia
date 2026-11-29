package im.zoia.ui.soundboard

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DoorFront
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import im.zoia.livekit.LiveKitRoomManager
import im.zoia.soundboard.SoundItem
import im.zoia.soundboard.SoundboardManager
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SoundboardSheet(
    soundboardManager: SoundboardManager,
    roomManager: LiveKitRoomManager,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val pads by soundboardManager.pads.collectAsState()
    val entranceSound by soundboardManager.entranceSound.collectAsState()
    val playCutSeconds by soundboardManager.playCutSeconds.collectAsState()
    val localCutSeconds by soundboardManager.localCutSeconds.collectAsState()
    val soundsMuted by soundboardManager.soundsMuted.collectAsState()
    val isInVoice by roomManager.isInVoice.collectAsState()
    val isMicMuted by roomManager.isMicrophoneMuted.collectAsState()

    var selectedTab by remember { mutableIntStateOf(0) }
    var searchQuery by remember { mutableStateOf("") }
    var searchResults by remember { mutableStateOf<List<SoundItem>>(emptyList()) }
    var currentPage by remember { mutableIntStateOf(1) }
    var nextPage by remember { mutableStateOf<Int?>(null) }
    var isSearching by remember { mutableStateOf(false) }
    var searchError by remember { mutableStateOf<String?>(null) }

    val canSend = isInVoice && !isMicMuted

    fun runSearch(q: String, page: Int) {
        scope.launch {
            isSearching = true
            searchError = null
            try {
                val res = soundboardManager.searchMyinstants(q, page)
                searchResults = res.sounds
                nextPage = res.nextPage
                currentPage = page
            } catch (_: Exception) {
                searchError = "Falha ao buscar sons no Myinstants."
            } finally {
                isSearching = false
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 380.dp, max = 620.dp)
                .padding(horizontal = 16.dp, vertical = 6.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Zumbido (Soundboard)", color = Color.White, fontSize = 17.sp, fontWeight = FontWeight.Bold)
                Row {
                    IconButton(onClick = { soundboardManager.setSoundsMuted(!soundsMuted) }) {
                        Icon(
                            imageVector = if (soundsMuted) Icons.Default.VolumeOff else Icons.Default.VolumeUp,
                            contentDescription = if (soundsMuted) "Ativar Zumbido" else "Silenciar Zumbido",
                            tint = if (soundsMuted) Color(0xFFFF5252) else Color(0xFF8E95A5)
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Fechar", tint = Color(0xFF8E95A5))
                    }
                }
            }

            if (!canSend) {
                Text(
                    text = "Entre em voz e abra o microfone para tocar sons para o canal.",
                    color = Color(0xFFFFB74D),
                    fontSize = 12.sp,
                    modifier = Modifier.padding(bottom = 6.dp)
                )
            }

            // Duration sliders
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("Duração enviada: ${"%.1f".format(playCutSeconds)}s", color = Color(0xFFB0B7C3), fontSize = 12.sp)
                Text("Limite local: ${localCutSeconds.toInt()}s", color = Color(0xFFB0B7C3), fontSize = 12.sp)
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                Slider(
                    value = playCutSeconds,
                    onValueChange = { soundboardManager.setPlayCutSeconds(it) },
                    valueRange = 0.5f..10.0f,
                    modifier = Modifier.weight(1f)
                )
                Slider(
                    value = localCutSeconds,
                    onValueChange = { soundboardManager.setLocalCutSeconds(it) },
                    valueRange = 1.0f..10.0f,
                    steps = 8,
                    modifier = Modifier.weight(1f)
                )
            }

            TabRow(
                selectedTabIndex = selectedTab,
                containerColor = Color(0xFF161920),
                contentColor = Color(0xFF4E75FF)
            ) {
                Tab(selected = selectedTab == 0, onClick = { selectedTab = 0 }, text = { Text("Meus Pads (${pads.size})") })
                Tab(selected = selectedTab == 1, onClick = { selectedTab = 1 }, text = { Text("Buscar Myinstants") })
            }

            Spacer(modifier = Modifier.height(8.dp))

            when (selectedTab) {
                0 -> {
                    entranceSound?.let { ent ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF22293A))
                                .padding(horizontal = 10.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text(
                                text = "Som de entrada: ${ent.name}",
                                color = Color(0xFFD6E0FF),
                                fontSize = 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f)
                            )
                            TextButton(onClick = { roomManager.setEntranceSound(null) }) {
                                Text("Remover", color = Color(0xFFFF6B6B), fontSize = 11.sp)
                            }
                        }
                        Spacer(modifier = Modifier.height(6.dp))
                    }

                    if (pads.isEmpty()) {
                        Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                            Text("Salve sons na aba Buscar para criar seus pads.", color = Color(0xFF8E95A5), fontSize = 13.sp)
                        }
                    } else {
                        LazyColumn(modifier = Modifier.fillMaxWidth().weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            items(pads, key = { it.slug }) { sound ->
                                SoundRow(
                                    sound = sound,
                                    isSaved = true,
                                    isEntrance = entranceSound?.slug == sound.slug,
                                    canSend = canSend,
                                    onPlay = { roomManager.sendSoundboard(sound) },
                                    onToggleSave = { soundboardManager.removePad(sound.slug) },
                                    onSetEntrance = {
                                        val next = if (entranceSound?.slug == sound.slug) null else sound
                                        roomManager.setEntranceSound(next)
                                    }
                                )
                            }
                        }
                    }
                }
                1 -> {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedTextField(
                            value = searchQuery,
                            onValueChange = { searchQuery = it },
                            placeholder = { Text("Ex: vine boom, fart, bruh...", color = Color(0xFF5F6675)) },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        Button(
                            onClick = { runSearch(searchQuery, 1) },
                            enabled = searchQuery.isNotBlank() && !isSearching,
                            colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF))
                        ) {
                            Icon(Icons.Default.Search, contentDescription = "Buscar", tint = Color.White)
                        }
                    }

                    Spacer(modifier = Modifier.height(8.dp))

                    if (isSearching) {
                        Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = Color(0xFF4E75FF))
                        }
                    } else if (searchError != null) {
                        Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                            Text(searchError!!, color = Color(0xFFFF6B6B), fontSize = 13.sp)
                        }
                    } else {
                        LazyColumn(modifier = Modifier.fillMaxWidth().weight(1f), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            items(searchResults, key = { it.slug }) { sound ->
                                val saved = pads.any { it.slug == sound.slug }
                                SoundRow(
                                    sound = sound,
                                    isSaved = saved,
                                    isEntrance = entranceSound?.slug == sound.slug,
                                    canSend = canSend,
                                    onPlay = { roomManager.sendSoundboard(sound) },
                                    onToggleSave = {
                                        if (saved) soundboardManager.removePad(sound.slug)
                                        else soundboardManager.addPad(sound)
                                    },
                                    onSetEntrance = {
                                        val next = if (entranceSound?.slug == sound.slug) null else sound
                                        roomManager.setEntranceSound(next)
                                    }
                                )
                            }
                        }

                        if (currentPage > 1 || nextPage != null) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                TextButton(
                                    onClick = { runSearch(searchQuery, currentPage - 1) },
                                    enabled = currentPage > 1 && !isSearching
                                ) {
                                    Text("Anterior")
                                }
                                Text("Página $currentPage", color = Color(0xFF8E95A5), fontSize = 12.sp, modifier = Modifier.align(Alignment.CenterVertically))
                                TextButton(
                                    onClick = { nextPage?.let { runSearch(searchQuery, it) } },
                                    enabled = nextPage != null && !isSearching
                                ) {
                                    Text("Próxima")
                                }
                            }
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
        }
    }
}

@Composable
private fun SoundRow(
    sound: SoundItem,
    isSaved: Boolean,
    isEntrance: Boolean,
    canSend: Boolean,
    onPlay: () -> Unit,
    onToggleSave: () -> Unit,
    onSetEntrance: () -> Unit
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(Color(0xFF222630))
            .clickable(enabled = canSend) { onPlay() }
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
            Icon(
                imageVector = Icons.Default.PlayArrow,
                contentDescription = "Tocar",
                tint = if (canSend) Color(0xFF4E75FF) else Color(0xFF5F6675),
                modifier = Modifier.size(20.dp)
            )
            Spacer(modifier = Modifier.width(8.dp))
            Text(
                text = sound.name,
                color = Color.White,
                fontSize = 13.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = onSetEntrance, modifier = Modifier.size(30.dp)) {
                Icon(
                    imageVector = Icons.Default.DoorFront,
                    contentDescription = "Definir como som de entrada",
                    tint = if (isEntrance) Color(0xFF23A55A) else Color(0xFF8E95A5),
                    modifier = Modifier.size(18.dp)
                )
            }
            IconButton(onClick = onToggleSave, modifier = Modifier.size(30.dp)) {
                Icon(
                    imageVector = if (isSaved) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                    contentDescription = if (isSaved) "Remover dos pads" else "Salvar nos pads",
                    tint = if (isSaved) Color(0xFFFFB74D) else Color(0xFF8E95A5),
                    modifier = Modifier.size(18.dp)
                )
            }
        }
    }
}
