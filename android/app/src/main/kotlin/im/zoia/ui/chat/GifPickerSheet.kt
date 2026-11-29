package im.zoia.ui.chat

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest
import im.zoia.api.ApiException
import im.zoia.api.ZoiaApiClient
import im.zoia.chat.GifItem
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GifPickerSheet(
    apiClient: ZoiaApiClient,
    onSelectGif: (GifItem) -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var query by remember { mutableStateOf("") }
    var gifs by remember { mutableStateOf<List<GifItem>>(emptyList()) }
    var page by remember { mutableIntStateOf(1) }
    var hasMore by remember { mutableStateOf(false) }
    var isLoading by remember { mutableStateOf(true) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    fun load(q: String, targetPage: Int, append: Boolean) {
        scope.launch {
            isLoading = true
            errorMessage = null
            try {
                val res = apiClient.searchGifs(q, targetPage)
                gifs = if (append) (gifs + res.gifs).distinctBy { it.id } else res.gifs
                hasMore = res.more
                page = res.page
            } catch (e: ApiException) {
                errorMessage = if (e.code == "gifs_off" || e.statusCode == 503) {
                    "GIFs não estão habilitados neste servidor."
                } else {
                    "Não foi possível carregar GIFs."
                }
            } catch (_: Exception) {
                errorMessage = "Falha de conexão ao buscar GIFs."
            } finally {
                isLoading = false
            }
        }
    }

    LaunchedEffect(query) {
        if (query.isNotEmpty()) delay(350)
        load(query, 1, append = false)
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920)
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .heightIn(min = 340.dp, max = 560.dp)
                .padding(horizontal = 16.dp, vertical = 8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text("GIFs (KLIPY)", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.Bold)
                IconButton(onClick = onDismiss) {
                    Icon(Icons.Default.Close, contentDescription = "Fechar", tint = Color(0xFF8E95A5))
                }
            }

            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("Buscar GIFs...", color = Color(0xFF5F6675)) },
                leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = Color(0xFF8E95A5)) },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedBorderColor = Color(0xFF4E75FF),
                    unfocusedBorderColor = Color(0xFF2A2E39),
                    focusedContainerColor = Color(0xFF0D0F12),
                    unfocusedContainerColor = Color(0xFF0D0F12)
                ),
                modifier = Modifier.fillMaxWidth()
            )

            Spacer(modifier = Modifier.height(10.dp))

            if (errorMessage != null) {
                Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Text(text = errorMessage!!, color = Color(0xFF8E95A5), fontSize = 14.sp)
                }
            } else if (isLoading && gifs.isEmpty()) {
                Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    CircularProgressIndicator(color = Color(0xFF4E75FF))
                }
            } else if (gifs.isEmpty()) {
                Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                    Text("Nenhum GIF encontrado.", color = Color(0xFF8E95A5), fontSize = 14.sp)
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Fixed(2),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth().weight(1f)
                ) {
                    items(gifs, key = { it.id }) { gif ->
                        AsyncImage(
                            model = ImageRequest.Builder(context)
                                .data(gif.preview)
                                .crossfade(true)
                                .build(),
                            contentDescription = gif.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(120.dp)
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF222630))
                                .clickable { onSelectGif(gif) }
                        )
                    }
                    if (hasMore) {
                        item {
                            TextButton(
                                onClick = { load(query, page + 1, append = true) },
                                enabled = !isLoading
                            ) {
                                Text("Carregar mais", color = Color(0xFF4E75FF))
                            }
                        }
                    }
                }
            }
            Spacer(modifier = Modifier.height(12.dp))
        }
    }
}
