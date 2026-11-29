package im.zoia.ui.chat

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.media3.common.MediaItem
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.ui.PlayerView
import coil.compose.AsyncImage
import coil.request.ImageRequest
import im.zoia.api.ZoiaApiClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream

sealed class ViewedMedia {
    data class Image(val url: String) : ViewedMedia()
    data class Video(val url: String, val attachmentId: String, val name: String) : ViewedMedia()
}

@Composable
fun MediaViewerDialog(
    media: ViewedMedia,
    apiClient: ZoiaApiClient,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.94f)),
            contentAlignment = Alignment.Center
        ) {
            when (media) {
                is ViewedMedia.Image -> {
                    AsyncImage(
                        model = ImageRequest.Builder(context)
                            .data(media.url)
                            .crossfade(true)
                            .build(),
                        contentDescription = "Visualização da mídia",
                        contentScale = ContentScale.Fit,
                        modifier = Modifier
                            .fillMaxSize()
                            .clickable { onDismiss() }
                            .padding(16.dp)
                    )
                }
                is ViewedMedia.Video -> {
                    var localFile by remember(media.attachmentId) { mutableStateOf<File?>(null) }
                    var error by remember(media.attachmentId) { mutableStateOf<String?>(null) }

                    LaunchedEffect(media.url) {
                        error = null
                        val file = withContext(Dispatchers.IO) {
                            try {
                                val dir = File(context.cacheDir, "chat_videos").apply { mkdirs() }
                                val target = File(dir, "${media.attachmentId}.mp4")
                                if (!target.exists() || target.length() == 0L) {
                                    val req = Request.Builder().url(media.url).get().build()
                                    apiClient.httpClient.newCall(req).execute().use { res ->
                                        if (!res.isSuccessful) return@withContext null
                                        val stream = res.body?.byteStream() ?: return@withContext null
                                        stream.use { input ->
                                            FileOutputStream(target).use { output ->
                                                input.copyTo(output)
                                            }
                                        }
                                    }
                                }
                                target
                            } catch (_: Exception) {
                                null
                            }
                        }
                        if (file != null && file.exists()) {
                            localFile = file
                        } else {
                            error = "Não foi possível carregar o vídeo."
                        }
                    }

                    if (error != null) {
                        Text(text = error!!, color = Color(0xFFFF8A8A), fontSize = 14.sp)
                    } else if (localFile == null) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            CircularProgressIndicator(color = Color(0xFF4E75FF))
                            Spacer(modifier = Modifier.height(10.dp))
                            Text("Carregando vídeo...", color = Color(0xFF8E95A5), fontSize = 13.sp)
                        }
                    } else {
                        val player = remember(localFile) {
                            ExoPlayer.Builder(context).build().apply {
                                setMediaItem(MediaItem.fromUri(Uri.fromFile(localFile)))
                                prepare()
                                playWhenReady = true
                            }
                        }
                        DisposableEffect(player) {
                            onDispose { player.release() }
                        }
                        AndroidView(
                            factory = { ctx ->
                                PlayerView(ctx).apply {
                                    this.player = player
                                    useController = true
                                }
                            },
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(16f / 9f)
                        )
                    }
                }
            }

            IconButton(
                onClick = onDismiss,
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(16.dp)
            ) {
                Icon(
                    imageVector = Icons.Default.Close,
                    contentDescription = "Fechar mídia",
                    tint = Color.White,
                    modifier = Modifier.size(28.dp)
                )
            }
        }
    }
}
