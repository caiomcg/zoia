package im.zoia.ui.chat

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.widget.Toast
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Reply
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.AddReaction
import androidx.compose.material.icons.filled.ArrowDropDown
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Forum
import androidx.compose.material.icons.filled.Gif
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.NotificationsOff
import androidx.compose.material.icons.filled.PlayCircleOutline
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import im.zoia.ZoiaApp
import im.zoia.chat.*
import im.zoia.ui.common.UserAvatar
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val QUICK_REACTIONS = listOf("👍", "❤️", "😂", "😮", "😢", "🎉", "🔥", "👀")

@Composable
fun ChatPanel(
    chatManager: ChatManager,
    myAccountId: String,
    myRole: String,
    onClose: () -> Unit,
    modifier: Modifier = Modifier
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val chats by chatManager.chats.collectAsState()
    val directChats by chatManager.directChats.collectAsState()
    val silencedChatIds by chatManager.silencedChatIds.collectAsState()
    val activeChatId by chatManager.activeChatId.collectAsState()
    val messages by chatManager.messages.collectAsState()
    val authors by chatManager.authors.collectAsState()
    val readers by chatManager.readers.collectAsState()
    val readWhenOpened by chatManager.readWhenOpened.collectAsState()
    val people by chatManager.people.collectAsState()
    val chatCommands by chatManager.chatCommands.collectAsState()
    val replyingTo by chatManager.replyingTo.collectAsState()
    val editingMessage by chatManager.editingMessage.collectAsState()
    val typingUsers by chatManager.typingUsers.collectAsState()
    val openThreadRootId by chatManager.openThreadRootId.collectAsState()
    val peoplePresence by remember { ZoiaApp.instance.presenceManager.peoplePresence }.collectAsState()
    val hasMore by chatManager.hasMore.collectAsState()
    val isLoading by chatManager.isLoading.collectAsState()
    val isLoadingOlder by chatManager.isLoadingOlder.collectAsState()
    val isChatAvailable by chatManager.chatAvailable.collectAsState()

    var textInput by remember { mutableStateOf("") }
    var showChannelDropdown by remember { mutableStateOf(false) }
    var showGifPicker by remember { mutableStateOf(false) }
    var viewedMedia by remember { mutableStateOf<ViewedMedia?>(null) }
    var mediaError by remember { mutableStateOf<String?>(null) }
    val listState = rememberLazyListState()

    BackHandler(enabled = editingMessage != null || replyingTo != null) {
        if (editingMessage != null) {
            chatManager.setEditingMessage(null)
            textInput = ""
        } else {
            chatManager.setReplyingTo(null)
        }
    }

    val currentPublicChat = chats.find { it.id == activeChatId }
    val currentDirectChat = directChats.find { it.id == activeChatId }
    val activeTitle = when {
        currentPublicChat != null -> "# ${currentPublicChat.name}"
        currentDirectChat != null -> "@ ${currentDirectChat.peer.name}"
        else -> "# chat"
    }
    val isSilenced = activeChatId != null && activeChatId in silencedChatIds
    val baseUrl = chatManager.apiClient.serverUrl ?: ""

    LaunchedEffect(editingMessage?.id) {
        editingMessage?.let { msg ->
            textInput = msg.body
        }
    }

    // Native Photo / Video Picker (streaming upload, no full ByteArray in RAM)
    val mediaPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri: Uri? ->
        if (uri != null) {
            scope.launch {
                mediaError = null
                try {
                    val mimeType = context.contentResolver.getType(uri) ?: "image/jpeg"
                    var fileName = "attachment"
                    var fileSize = -1L
                    context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                        val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                        val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                        if (cursor.moveToFirst()) {
                            if (nameIdx >= 0) fileName = cursor.getString(nameIdx) ?: "attachment"
                            if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) fileSize = cursor.getLong(sizeIdx)
                        }
                    }
                    if (fileSize > 10L * 1024L * 1024L) {
                        mediaError = "O arquivo excede o limite de 10 MB."
                        return@launch
                    }
                    val caption = textInput.trim()
                    textInput = ""
                    val ok = chatManager.sendMediaFromUri(
                        contentResolver = context.contentResolver,
                        uri = uri,
                        fileName = fileName,
                        mimeType = mimeType,
                        contentLength = fileSize,
                        caption = caption
                    )
                    if (!ok) {
                        mediaError = "Não foi possível enviar o arquivo."
                    }
                } catch (_: Exception) {
                    mediaError = "Falha ao ler o arquivo selecionado."
                }
            }
        }
    }

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) {
            val lastIndex = messages.size - 1 + (if (hasMore) 1 else 0)
            listState.animateScrollToItem(lastIndex)
        }
    }

    val commandSuggestions = remember(textInput, chatCommands) {
        val q = extractCommandQuery(textInput)
        if (q != null && chatCommands.isNotEmpty()) matchChatCommands(chatCommands, q) else emptyList()
    }

    val mentionSuggestions = remember(textInput, people, currentDirectChat, myAccountId) {
        val q = extractMentionQuery(textInput)
        if (q != null) {
            val pool = if (currentDirectChat != null) {
                people.filter { it.id == currentDirectChat.peer.id || it.id == myAccountId }
            } else {
                people
            }
            matchMentionPeople(pool, q)
        } else {
            emptyList()
        }
    }

    val readersByMessageId = remember(readers, myAccountId) {
        readers.entries
            .filter { it.key != myAccountId }
            .groupBy({ it.value }, { it.key })
    }

    Column(
        modifier = modifier.border(width = 1.dp, color = Color(0xFF222630))
    ) {
        // --- Channel & Direct Message Header ---
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(56.dp)
                .background(Color(0xFF1B1E26))
                .padding(horizontal = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Box(modifier = Modifier.weight(1f)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .clickable { showChannelDropdown = true }
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = activeTitle,
                        color = Color.White,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f, fill = false)
                    )
                    Spacer(modifier = Modifier.width(4.dp))
                    Icon(
                        imageVector = Icons.Default.ArrowDropDown,
                        contentDescription = "Selecionar chat ou DM",
                        tint = Color(0xFF8E95A5),
                        modifier = Modifier.size(18.dp)
                    )
                }

                DropdownMenu(
                    expanded = showChannelDropdown,
                    onDismissRequest = { showChannelDropdown = false },
                    modifier = Modifier.heightIn(max = 420.dp).widthIn(min = 240.dp)
                ) {
                    if (chats.isNotEmpty()) {
                        Text(
                            text = "CANAIS DE TEXTO",
                            color = Color(0xFF8E95A5),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)
                        )
                        chats.forEach { chat ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            text = "# ${chat.name}",
                                            fontWeight = if (chat.id == activeChatId) FontWeight.Bold else FontWeight.Normal,
                                            modifier = Modifier.weight(1f, fill = false)
                                        )
                                        if ((chat.unread ?: 0) > 0) {
                                            Spacer(modifier = Modifier.width(8.dp))
                                            UnreadBadge(count = chat.unread ?: 0, hasMention = (chat.mentions ?: 0) > 0)
                                        }
                                    }
                                },
                                onClick = {
                                    showChannelDropdown = false
                                    chatManager.selectChat(chat.id)
                                }
                            )
                        }
                    }

                    if (directChats.isNotEmpty()) {
                        HorizontalDivider()
                        Text(
                            text = "MENSAGENS DIRETAS",
                            color = Color(0xFF8E95A5),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)
                        )
                        directChats.forEach { dm ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(
                                            text = "@ ${dm.peer.name}",
                                            fontWeight = if (dm.id == activeChatId) FontWeight.Bold else FontWeight.Normal,
                                            modifier = Modifier.weight(1f, fill = false)
                                        )
                                        if ((dm.unread ?: 0) > 0) {
                                            Spacer(modifier = Modifier.width(8.dp))
                                            UnreadBadge(count = dm.unread ?: 0, hasMention = true)
                                        }
                                    }
                                },
                                onClick = {
                                    showChannelDropdown = false
                                    chatManager.selectChat(dm.id)
                                }
                            )
                        }
                    }

                    val otherPeople = people.filter { !it.bot && it.id != myAccountId }
                    if (otherPeople.isNotEmpty()) {
                        HorizontalDivider()
                        Text(
                            text = "NOVA CONVERSA (PESSOAS)",
                            color = Color(0xFF8E95A5),
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp)
                        )
                        otherPeople.forEach { person ->
                            DropdownMenuItem(
                                text = {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        val avatarUrl = person.avatar?.let {
                                            "$baseUrl/api/avatar/account/${person.id}?v=$it"
                                        }
                                        UserAvatar(
                                            name = person.name,
                                            avatarUrl = avatarUrl,
                                            role = person.role,
                                            presence = peoplePresence[person.id],
                                            size = 20.dp
                                        )
                                        Spacer(modifier = Modifier.width(8.dp))
                                        Text(text = person.name, fontSize = 13.sp)
                                    }
                                },
                                onClick = {
                                    showChannelDropdown = false
                                    scope.launch { chatManager.openDirectChat(person.id) }
                                }
                            )
                        }
                    }
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically) {
                activeChatId?.let { id ->
                    IconButton(onClick = { chatManager.toggleSilenceChat(id) }) {
                        Icon(
                            imageVector = if (isSilenced) Icons.Default.NotificationsOff else Icons.Default.Notifications,
                            contentDescription = if (isSilenced) "Ativar notificações" else "Silenciar chat",
                            tint = if (isSilenced) Color(0xFFFFB74D) else Color(0xFF8E95A5),
                            modifier = Modifier.size(18.dp)
                        )
                    }
                }
                IconButton(onClick = onClose) {
                    Icon(
                        imageVector = Icons.Default.Close,
                        contentDescription = "Fechar chat",
                        tint = Color(0xFF8E95A5),
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }

        // --- Content Area ---
        if (!isChatAvailable) {
            Box(
                modifier = Modifier.fillMaxSize().weight(1f).padding(24.dp),
                contentAlignment = Alignment.Center
            ) {
                Text(
                    text = "O chat está temporariamente indisponível no servidor.",
                    color = Color(0xFF8E95A5),
                    fontSize = 14.sp
                )
            }
        } else {
            Box(modifier = Modifier.fillMaxWidth().weight(1f)) {
                if (isLoading) {
                    Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = Color(0xFF4E75FF), modifier = Modifier.size(28.dp))
                    }
                } else {
                    val dividerAfterId = remember(messages, readWhenOpened, myAccountId) {
                        val marker = readWhenOpened ?: return@remember null
                        val firstUnread = messages.firstOrNull { it.id > marker && it.authorId != myAccountId }
                        firstUnread?.id
                    }

                    LazyColumn(
                        state = listState,
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 12.dp, vertical = 8.dp)
                    ) {
                        if (hasMore) {
                            item(key = "load_older_button") {
                                Box(
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 8.dp),
                                    contentAlignment = Alignment.Center
                                ) {
                                    if (isLoadingOlder) {
                                        CircularProgressIndicator(color = Color(0xFF4E75FF), modifier = Modifier.size(20.dp))
                                    } else {
                                        TextButton(onClick = { chatManager.loadOlderMessages() }) {
                                            Text("Carregar mensagens anteriores", color = Color(0xFF4E75FF), fontSize = 13.sp)
                                        }
                                    }
                                }
                            }
                        }

                        items(messages, key = { it.id }) { message ->
                            if (dividerAfterId == message.id) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier.fillMaxWidth().padding(vertical = 6.dp)
                                ) {
                                    HorizontalDivider(modifier = Modifier.weight(1f), color = Color(0xFFFF5252).copy(alpha = 0.6f))
                                    Text(
                                        text = " Novas mensagens ",
                                        color = Color(0xFFFF6B6B),
                                        fontSize = 11.sp,
                                        fontWeight = FontWeight.Bold
                                    )
                                    HorizontalDivider(modifier = Modifier.weight(1f), color = Color(0xFFFF5252).copy(alpha = 0.6f))
                                }
                            }

                            val author = authors[message.authorId]
                            val msgReaders = readersByMessageId[message.id].orEmpty()
                                .mapNotNull { authors[it]?.name }

                            ChatMessageItem(
                                message = message,
                                author = author,
                                baseUrl = baseUrl,
                                myAccountId = myAccountId,
                                myRole = myRole,
                                readerNames = msgReaders,
                                onReply = { chatManager.setReplyingTo(message) },
                                onReplyThread = { chatManager.openThread(message) },
                                onEdit = { chatManager.setEditingMessage(message) },
                                onCopy = {
                                    val clipMgr = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                    clipMgr.setPrimaryClip(ClipData.newPlainText("Mensagem Zoia", message.body))
                                    Toast.makeText(context, "Texto copiado!", Toast.LENGTH_SHORT).show()
                                },
                                onDelete = { scope.launch { chatManager.deleteMessage(message.id) } },
                                onToggleReaction = { emoji ->
                                    scope.launch {
                                        chatManager.toggleReaction(message.id, emoji, myAccountId)
                                    }
                                },
                                onMediaClick = { media -> viewedMedia = media }
                            )
                            Spacer(modifier = Modifier.height(10.dp))
                        }
                    }
                }
            }

            if (typingUsers.isNotEmpty()) {
                val typingLabel = when (typingUsers.size) {
                    1 -> "${typingUsers[0]} está digitando..."
                    2 -> "${typingUsers[0]} e ${typingUsers[1]} estão digitando..."
                    else -> "${typingUsers[0]} e mais ${typingUsers.size - 1} estão digitando..."
                }
                Text(
                    text = typingLabel,
                    color = Color(0xFF8E95A5),
                    fontSize = 11.sp,
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 3.dp)
                )
            }

            if (commandSuggestions.isNotEmpty() || mentionSuggestions.isNotEmpty()) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF1E222B))
                        .padding(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    commandSuggestions.forEach { cmd ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .clickable { textInput = applyCommandCompletion(textInput, cmd.name) }
                                .padding(horizontal = 8.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Text("!${cmd.name}", color = Color(0xFF4E75FF), fontSize = 13.sp, fontWeight = FontWeight.Bold)
                            Text(
                                text = cmd.description,
                                color = Color(0xFF8E95A5),
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.padding(start = 8.dp)
                            )
                        }
                    }
                    mentionSuggestions.forEach { person ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(6.dp))
                                .clickable {
                                    textInput = applyMentionCompletion(textInput, textInput.length, person.name)
                                }
                                .padding(horizontal = 8.dp, vertical = 6.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text("@${person.name}", color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                        }
                    }
                }
            }

            if (mediaError != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF381A22))
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = mediaError!!,
                        color = Color(0xFFFF8A8A),
                        fontSize = 12.sp,
                        modifier = Modifier.weight(1f)
                    )
                    IconButton(onClick = { mediaError = null }, modifier = Modifier.size(20.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Fechar", tint = Color(0xFFFF8A8A), modifier = Modifier.size(14.dp))
                    }
                }
            }

            editingMessage?.let { editMsg ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF222A3A))
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Default.Edit, contentDescription = null, tint = Color(0xFF4E75FF), modifier = Modifier.size(15.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Editando mensagem: ${editMsg.body.take(40)}",
                            color = Color(0xFFB0B7C3),
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconButton(
                        onClick = {
                            chatManager.setEditingMessage(null)
                            textInput = ""
                        },
                        modifier = Modifier.size(20.dp)
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Cancelar edição", tint = Color(0xFF8E95A5), modifier = Modifier.size(16.dp))
                    }
                }
            }

            replyingTo?.let { replyMsg ->
                val replyAuthor = authors[replyMsg.authorId]?.name ?: "Usuário"
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF222630))
                        .padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Row(modifier = Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.AutoMirrored.Filled.Reply, contentDescription = null, tint = Color(0xFF4E75FF), modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(6.dp))
                        Text(
                            text = "Respondendo a $replyAuthor: ${replyMsg.body.take(40)}",
                            color = Color(0xFFB0B7C3),
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    IconButton(onClick = { chatManager.setReplyingTo(null) }, modifier = Modifier.size(20.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Cancelar resposta", tint = Color(0xFF8E95A5), modifier = Modifier.size(16.dp))
                    }
                }
            }

            // --- Composer Input Bar ---
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF1B1E26))
                    .padding(horizontal = 8.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(
                    onClick = {
                        mediaPickerLauncher.launch(
                            PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
                        )
                    },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.AttachFile,
                        contentDescription = "Enviar foto ou vídeo",
                        tint = Color(0xFF8E95A5),
                        modifier = Modifier.size(20.dp)
                    )
                }

                IconButton(
                    onClick = { showGifPicker = true },
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(
                        imageVector = Icons.Default.Gif,
                        contentDescription = "Enviar GIF",
                        tint = Color(0xFF8E95A5),
                        modifier = Modifier.size(22.dp)
                    )
                }

                Spacer(modifier = Modifier.width(4.dp))

                fun submitComposer() {
                    val body = textInput.trim()
                    if (body.isEmpty() && editingMessage?.attachment == null) return
                    val editing = editingMessage
                    textInput = ""
                    scope.launch {
                        if (editing != null) {
                            chatManager.editMessage(editing.id, body)
                        } else {
                            chatManager.sendMessage(body)
                        }
                    }
                }

                OutlinedTextField(
                    value = textInput,
                    onValueChange = { next ->
                        textInput = next
                        if (next.isNotBlank() && editingMessage == null) {
                            chatManager.notifyTyping()
                        }
                    },
                    placeholder = {
                        Text(
                            text = if (editingMessage != null) "Editar mensagem..." else "Mensagem $activeTitle",
                            color = Color(0xFF5F6675),
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    },
                    modifier = Modifier
                        .weight(1f)
                        .heightIn(min = 40.dp, max = 120.dp),
                    shape = RoundedCornerShape(20.dp),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Color(0xFF4E75FF),
                        unfocusedBorderColor = Color(0xFF2A2E39),
                        focusedContainerColor = Color(0xFF12141A),
                        unfocusedContainerColor = Color(0xFF12141A),
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        cursorColor = Color(0xFF4E75FF)
                    ),
                    maxLines = 4,
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = { submitComposer() })
                )

                Spacer(modifier = Modifier.width(4.dp))

                IconButton(
                    onClick = { submitComposer() },
                    enabled = textInput.trim().isNotEmpty() || editingMessage?.attachment != null,
                    modifier = Modifier.size(34.dp)
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Send,
                        contentDescription = "Enviar mensagem",
                        tint = if (textInput.trim().isNotEmpty()) Color(0xFF4E75FF) else Color(0xFF474C59),
                        modifier = Modifier.size(20.dp)
                    )
                }
            }
        }
    }

    if (showGifPicker) {
        GifPickerSheet(
            apiClient = chatManager.apiClient,
            onSelectGif = { gif ->
                showGifPicker = false
                scope.launch { chatManager.sendMessage(gif.url) }
            },
            onDismiss = { showGifPicker = false }
        )
    }

    if (openThreadRootId != null) {
        ThreadSheet(
            chatManager = chatManager,
            myAccountId = myAccountId,
            myRole = myRole,
            onDismiss = { chatManager.closeThread() }
        )
    }

    viewedMedia?.let { media ->
        MediaViewerDialog(
            media = media,
            apiClient = chatManager.apiClient,
            onDismiss = { viewedMedia = null }
        )
    }
}

@Composable
private fun UnreadBadge(count: Int, hasMention: Boolean) {
    Box(
        modifier = Modifier
            .clip(CircleShape)
            .background(if (hasMention) Color(0xFFFF5252) else Color(0xFF4E75FF))
            .padding(horizontal = 6.dp, vertical = 2.dp)
    ) {
        Text(
            text = if (count > 99) "99+" else "$count",
            color = Color.White,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold
        )
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChatMessageItem(
    message: ChatMessage,
    author: ChatAuthor?,
    baseUrl: String,
    myAccountId: String,
    myRole: String,
    readerNames: List<String>,
    onReply: () -> Unit,
    onReplyThread: () -> Unit,
    onEdit: () -> Unit,
    onCopy: () -> Unit,
    onDelete: () -> Unit,
    onToggleReaction: (String) -> Unit,
    onMediaClick: (ViewedMedia) -> Unit
) {
    val context = LocalContext.current
    var showMenu by remember { mutableStateOf(false) }
    var showReactionPicker by remember { mutableStateOf(false) }

    val isMine = message.authorId == myAccountId
    val canDelete = isMine || myRole == "admin" || myRole == "super_admin"
    val authorName = author?.name ?: "Usuário"
    val timeFormatted = remember(message.createdAt, message.sentAt) {
        formatMessageTime(message.timestamp)
    }
    val avatarUrl = author?.avatar?.let { "$baseUrl/api/avatar/account/${message.authorId}?v=$it" }
    val bodyIsGif = remember(message.body) { isGifMessage(message.body) }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(Color(0xFF14171E))
            .combinedClickable(
                onClick = {},
                onLongClick = { showMenu = true }
            )
            .padding(10.dp)
    ) {
        UserAvatar(name = authorName, avatarUrl = avatarUrl, size = 34.dp)

        Spacer(modifier = Modifier.width(10.dp))

        Column(modifier = Modifier.weight(1f)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Text(
                        text = authorName,
                        color = if (author?.bot == true) Color(0xFF00D2D3) else Color(0xFFE4E7EB),
                        fontWeight = FontWeight.Bold,
                        fontSize = 13.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (author?.bot == true) {
                        Spacer(modifier = Modifier.width(4.dp))
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(4.dp))
                                .background(Color(0xFF00D2D3).copy(alpha = 0.2f))
                                .padding(horizontal = 4.dp, vertical = 1.dp)
                        ) {
                            Text(text = "BOT", color = Color(0xFF00D2D3), fontSize = 9.sp, fontWeight = FontWeight.Bold)
                        }
                    }
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(text = timeFormatted, color = Color(0xFF5F6675), fontSize = 11.sp)
                    if (message.editedAt != null) {
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(text = "(editado)", color = Color(0xFF5F6675), fontSize = 10.sp)
                    }
                }

                Box {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconButton(onClick = { showReactionPicker = true }, modifier = Modifier.size(24.dp)) {
                            Icon(Icons.Default.AddReaction, contentDescription = "Reagir", tint = Color(0xFF5F6675), modifier = Modifier.size(15.dp))
                        }
                        IconButton(onClick = onReply, modifier = Modifier.size(24.dp)) {
                            Icon(Icons.AutoMirrored.Filled.Reply, contentDescription = "Responder", tint = Color(0xFF5F6675), modifier = Modifier.size(15.dp))
                        }
                        IconButton(onClick = onReplyThread, modifier = Modifier.size(24.dp)) {
                            Icon(Icons.Default.Forum, contentDescription = "Thread", tint = Color(0xFF5F6675), modifier = Modifier.size(15.dp))
                        }
                    }

                    DropdownMenu(expanded = showReactionPicker, onDismissRequest = { showReactionPicker = false }) {
                        Row(modifier = Modifier.padding(6.dp)) {
                            QUICK_REACTIONS.forEach { emoji ->
                                Text(
                                    text = emoji,
                                    fontSize = 20.sp,
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .clickable {
                                            showReactionPicker = false
                                            onToggleReaction(emoji)
                                        }
                                        .padding(horizontal = 6.dp, vertical = 2.dp)
                                )
                            }
                        }
                    }

                    DropdownMenu(expanded = showMenu, onDismissRequest = { showMenu = false }) {
                        DropdownMenuItem(
                            text = { Text("Responder") },
                            leadingIcon = { Icon(Icons.AutoMirrored.Filled.Reply, contentDescription = null) },
                            onClick = { showMenu = false; onReply() }
                        )
                        DropdownMenuItem(
                            text = { Text("Responder em thread") },
                            leadingIcon = { Icon(Icons.Default.Forum, contentDescription = null) },
                            onClick = { showMenu = false; onReplyThread() }
                        )
                        if (isMine && !bodyIsGif) {
                            DropdownMenuItem(
                                text = { Text("Editar") },
                                leadingIcon = { Icon(Icons.Default.Edit, contentDescription = null) },
                                onClick = { showMenu = false; onEdit() }
                            )
                        }
                        if (message.body.isNotBlank()) {
                            DropdownMenuItem(
                                text = { Text("Copiar texto") },
                                leadingIcon = { Icon(Icons.Default.ContentCopy, contentDescription = null) },
                                onClick = { showMenu = false; onCopy() }
                            )
                        }
                        if (canDelete) {
                            DropdownMenuItem(
                                text = { Text("Apagar", color = Color(0xFFFF6B6B)) },
                                leadingIcon = { Icon(Icons.Default.Delete, contentDescription = null, tint = Color(0xFFFF6B6B)) },
                                onClick = { showMenu = false; onDelete() }
                            )
                        }
                    }
                }
            }

            message.replyTo?.let { reply ->
                Spacer(modifier = Modifier.height(4.dp))
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(4.dp))
                        .background(Color(0xFF1E222B))
                        .border(width = 2.dp, color = Color(0xFF4E75FF).copy(alpha = 0.6f), shape = RoundedCornerShape(4.dp))
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = if (reply.deleted) "Mensagem apagada" else "${reply.authorName ?: "Usuário"}: ${reply.snippet ?: ""}",
                        color = Color(0xFF8E95A5),
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }

            message.attachment?.let { attachment ->
                Spacer(modifier = Modifier.height(6.dp))
                val mediaUrl = "$baseUrl/api/chats/${message.chatId}/media/${attachment.id}"
                if (attachment.kind == "image") {
                    AsyncImage(
                        model = ImageRequest.Builder(context).data(mediaUrl).crossfade(true).build(),
                        contentDescription = attachment.name ?: "Imagem anexada",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 220.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .border(width = 1.dp, color = Color(0xFF2E3340), shape = RoundedCornerShape(8.dp))
                            .clickable { onMediaClick(ViewedMedia.Image(mediaUrl)) }
                    )
                } else {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(6.dp))
                            .background(Color(0xFF1E222B))
                            .clickable {
                                onMediaClick(ViewedMedia.Video(mediaUrl, attachment.id, attachment.name ?: "Vídeo"))
                            }
                            .padding(10.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Icon(
                            imageVector = Icons.Default.PlayCircleOutline,
                            contentDescription = "Reproduzir vídeo",
                            tint = Color(0xFF4E75FF),
                            modifier = Modifier.size(26.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text(
                            text = attachment.name ?: "Assistir vídeo",
                            color = Color.White,
                            fontSize = 13.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
            }

            if (bodyIsGif) {
                Spacer(modifier = Modifier.height(6.dp))
                AsyncImage(
                    model = ImageRequest.Builder(context).data(message.body.trim()).crossfade(true).build(),
                    contentDescription = "GIF",
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 200.dp)
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { onMediaClick(ViewedMedia.Image(message.body.trim())) }
                )
            } else if (message.body.isNotEmpty()) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = formatChatMarkdown(message.body),
                    color = Color(0xFFD6DAE0),
                    fontSize = 14.sp
                )
            }

            if (message.reactions.isNotEmpty()) {
                Spacer(modifier = Modifier.height(6.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    message.reactions.forEach { rx ->
                        val isMyReaction = rx.accountIds.contains(myAccountId)
                        Box(
                            modifier = Modifier
                                .clip(RoundedCornerShape(12.dp))
                                .background(if (isMyReaction) Color(0xFF283655) else Color(0xFF1D212A))
                                .border(
                                    width = 1.dp,
                                    color = if (isMyReaction) Color(0xFF4E75FF) else Color(0xFF2E3340),
                                    shape = RoundedCornerShape(12.dp)
                                )
                                .clickable { onToggleReaction(rx.emoji) }
                                .padding(horizontal = 7.dp, vertical = 2.dp)
                        ) {
                            Text(
                                text = "${rx.emoji} ${rx.accountIds.size}",
                                color = if (isMyReaction) Color.White else Color(0xFFB0B7C3),
                                fontSize = 11.sp
                            )
                        }
                    }
                }
            }

            message.thread?.takeIf { it.count > 0 }?.let { thread ->
                Spacer(modifier = Modifier.height(6.dp))
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xFF1E2432))
                        .clickable { onReplyThread() }
                        .padding(horizontal = 8.dp, vertical = 4.dp)
                ) {
                    Icon(Icons.Default.Forum, contentDescription = null, tint = Color(0xFF4E75FF), modifier = Modifier.size(13.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = if (thread.count == 1) "1 resposta na thread" else "${thread.count} respostas na thread",
                        color = Color(0xFF8DB0FF),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }
            }

            if (readerNames.isNotEmpty()) {
                Spacer(modifier = Modifier.height(4.dp))
                Text(
                    text = "Visto por ${readerNames.joinToString(", ")}",
                    color = Color(0xFF5F6675),
                    fontSize = 10.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

private val TIME_FORMATTER: DateTimeFormatter =
    DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.systemDefault())

private fun formatMessageTime(createdAt: String): String {
    return try {
        TIME_FORMATTER.format(Instant.parse(createdAt))
    } catch (_: Exception) {
        if (createdAt.length >= 16) createdAt.substring(11, 16) else ""
    }
}
