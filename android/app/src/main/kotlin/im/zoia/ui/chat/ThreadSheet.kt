package im.zoia.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import im.zoia.chat.ChatAuthor
import im.zoia.chat.ChatManager
import im.zoia.chat.ChatMessage
import im.zoia.ui.common.UserAvatar
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ThreadSheet(
    chatManager: ChatManager,
    myAccountId: String,
    myRole: String,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val root by chatManager.threadRoot.collectAsState()
    val messages by chatManager.threadMessages.collectAsState()
    val authors by chatManager.authors.collectAsState()
    val hasMore by chatManager.threadHasMore.collectAsState()
    val isLoading by chatManager.isThreadLoading.collectAsState()
    val baseUrl = chatManager.apiClient.serverUrl ?: ""
    var input by remember { mutableStateOf("") }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 360.dp, max = 600.dp)
                .padding(horizontal = 14.dp, vertical = 6.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text("Thread", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                IconButton(onClick = onDismiss) {
                    Icon(Icons.Default.Close, contentDescription = "Fechar thread", tint = Color(0xFF8E95A5))
                }
            }

            root?.let { r ->
                val rAuthor = authors[r.authorId]
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(8.dp))
                        .background(Color(0xFF1D212A))
                        .border(1.dp, Color(0xFF2E3340), RoundedCornerShape(8.dp))
                        .padding(10.dp)
                ) {
                    Column {
                        Text(
                            text = rAuthor?.name ?: "Usuário",
                            color = Color.White,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.Bold
                        )
                        if (r.body.isNotEmpty()) {
                            Spacer(modifier = Modifier.height(4.dp))
                            Text(
                                text = formatChatMarkdown(r.body),
                                color = Color(0xFFD6DAE0),
                                fontSize = 13.sp
                            )
                        }
                    }
                }
                Spacer(modifier = Modifier.height(8.dp))
            }

            if (isLoading) {
                Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Color(0xFF4E75FF))
                }
            } else {
                LazyColumn(
                    modifier = Modifier.fillMaxWidth().weight(1f),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    if (hasMore) {
                        item(key = "thread_older") {
                            Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                                TextButton(onClick = { chatManager.loadOlderThreadMessages() }) {
                                    Text("Carregar anteriores", color = Color(0xFF4E75FF), fontSize = 12.sp)
                                }
                            }
                        }
                    }
                    items(messages, key = { it.id }) { msg ->
                        ThreadReplyRow(
                            message = msg,
                            author = authors[msg.authorId],
                            baseUrl = baseUrl,
                            canDelete = msg.authorId == myAccountId || myRole == "admin" || myRole == "super_admin",
                            onDelete = { scope.launch { chatManager.deleteThreadMessage(msg.id) } }
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(8.dp))

            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = 12.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                OutlinedTextField(
                    value = input,
                    onValueChange = { input = it },
                    placeholder = { Text("Responder na thread...", color = Color(0xFF5F6675), fontSize = 14.sp) },
                    modifier = Modifier.weight(1f),
                    shape = RoundedCornerShape(20.dp),
                    maxLines = 4,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        focusedBorderColor = Color(0xFF4E75FF),
                        unfocusedBorderColor = Color(0xFF2A2E39),
                        focusedContainerColor = Color(0xFF12141A),
                        unfocusedContainerColor = Color(0xFF12141A)
                    ),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                    keyboardActions = KeyboardActions(onSend = {
                        val trimmed = input.trim()
                        if (trimmed.isNotEmpty()) {
                            input = ""
                            scope.launch { chatManager.sendThreadMessage(trimmed) }
                        }
                    })
                )
                Spacer(modifier = Modifier.width(6.dp))
                IconButton(
                    onClick = {
                        val trimmed = input.trim()
                        if (trimmed.isNotEmpty()) {
                            input = ""
                            scope.launch { chatManager.sendThreadMessage(trimmed) }
                        }
                    },
                    enabled = input.trim().isNotEmpty()
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.Send,
                        contentDescription = "Enviar resposta",
                        tint = if (input.trim().isNotEmpty()) Color(0xFF4E75FF) else Color(0xFF474C59)
                    )
                }
            }
        }
    }
}

@Composable
private fun ThreadReplyRow(
    message: ChatMessage,
    author: ChatAuthor?,
    baseUrl: String,
    canDelete: Boolean,
    onDelete: () -> Unit
) {
    val name = author?.name ?: "Usuário"
    val avatarUrl = author?.avatar?.let { "$baseUrl/api/avatar/account/${message.authorId}?v=$it" }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(Color(0xFF14171E))
            .padding(10.dp),
        verticalAlignment = Alignment.Top
    ) {
        UserAvatar(name = name, avatarUrl = avatarUrl, size = 28.dp)
        Spacer(modifier = Modifier.width(8.dp))
        Column(modifier = Modifier.weight(1f)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(text = name, color = Color(0xFFE4E7EB), fontSize = 13.sp, fontWeight = FontWeight.Bold)
                if (canDelete) {
                    Icon(
                        imageVector = Icons.Default.Delete,
                        contentDescription = "Apagar",
                        tint = Color(0xFF5F6675),
                        modifier = Modifier.size(16.dp).clickable { onDelete() }
                    )
                }
            }
            if (message.body.isNotEmpty()) {
                Spacer(modifier = Modifier.height(2.dp))
                Text(text = formatChatMarkdown(message.body), color = Color(0xFFD6DAE0), fontSize = 13.sp)
            }
        }
    }
}
