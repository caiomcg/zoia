package im.zoia.ui.profile

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Devices
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.SystemUpdate
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import im.zoia.BuildConfig
import im.zoia.ZoiaApp
import im.zoia.api.DeviceInfo
import im.zoia.auth.PasswordRules
import im.zoia.schedule.formatBirthdayDdMm
import im.zoia.schedule.parseBirthdayMmDd
import im.zoia.ui.common.UserAvatar
import kotlinx.coroutines.launch

@Composable
fun ProfileDialog(
    currentName: String,
    currentAvatar: String?,
    currentBirthday: String? = null,
    currentPresence: String = "online",
    accountId: String,
    role: String,
    serverUrl: String,
    onSaveName: suspend (String) -> String?,
    onSaveBirthday: (suspend (String) -> String?)? = null,
    onSelectPresence: ((String) -> Unit)? = null,
    onUploadAvatar: suspend (ByteArray) -> String?,
    onDeleteAvatar: suspend () -> String?,
    onOpenAudioSettings: (() -> Unit)? = null,
    onCheckUpdates: (() -> Unit)? = null,
    onSignOut: () -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var nameInput by remember { mutableStateOf(currentName) }
    var birthdayInput by remember { mutableStateOf(formatBirthdayDdMm(currentBirthday)) }
    var errorMessage by remember { mutableStateOf<String?>(null) }
    var isSaving by remember { mutableStateOf(false) }
    var showSignOutConfirm by remember { mutableStateOf(false) }
    var showDevicesDialog by remember { mutableStateOf(false) }
    var pickedBitmapForCrop by remember { mutableStateOf<Bitmap?>(null) }

    val photoPickerLauncher = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) {
            try {
                val inputStream = context.contentResolver.openInputStream(uri)
                val decoded = BitmapFactory.decodeStream(inputStream)
                if (decoded != null) {
                    pickedBitmapForCrop = decoded
                } else {
                    errorMessage = "Não foi possível carregar a imagem selecionada."
                }
            } catch (e: Exception) {
                errorMessage = e.message ?: "Falha ao abrir imagem."
            }
        }
    }

    if (pickedBitmapForCrop != null) {
        AvatarCropDialog(
            bitmap = pickedBitmapForCrop!!,
            onCancel = { pickedBitmapForCrop = null },
            onSave = { bytes ->
                val err = onUploadAvatar(bytes)
                if (err == null) {
                    pickedBitmapForCrop = null
                }
                err
            }
        )
    }

    if (showDevicesDialog) {
        DevicesAndPasswordDialog(onDismiss = { showDevicesDialog = false })
    }

    if (showSignOutConfirm) {
        AlertDialog(
            onDismissRequest = { showSignOutConfirm = false },
            containerColor = Color(0xFF161920),
            title = {
                Text(
                    text = "Sair desta conta?",
                    color = Color.White,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold
                )
            },
            text = {
                Text(
                    text = "Este aparelho deixará de estar conectado. Para voltar a assistir, será necessário fazer login novamente.",
                    color = Color(0xFF8E95A5),
                    fontSize = 14.sp
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        showSignOutConfirm = false
                        onDismiss()
                        onSignOut()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFFE53935)),
                    shape = RoundedCornerShape(8.dp)
                ) {
                    Text("Sim, Sair", color = Color.White)
                }
            },
            dismissButton = {
                TextButton(onClick = { showSignOutConfirm = false }) {
                    Text("Cancelar", color = Color(0xFF8E95A5))
                }
            }
        )
    }

    AlertDialog(
        onDismissRequest = { if (!isSaving) onDismiss() },
        containerColor = Color(0xFF161920),
        title = {
            Text(
                text = "Meu Perfil",
                color = Color.White,
                fontSize = 18.sp,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                val avatarUrl = remember(currentAvatar, accountId) {
                    if (!currentAvatar.isNullOrEmpty() && accountId.isNotEmpty()) {
                        "$serverUrl/api/avatar/account/$accountId?v=$currentAvatar"
                    } else null
                }

                Box(
                    modifier = Modifier.size(88.dp),
                    contentAlignment = Alignment.Center
                ) {
                    UserAvatar(
                        name = currentName,
                        avatarUrl = avatarUrl,
                        role = role,
                        presence = currentPresence,
                        size = 80.dp
                    )
                }

                Spacer(modifier = Modifier.height(10.dp))

                val roleLabel = when (role) {
                    "super_admin" -> "Super Administrador"
                    "admin" -> "Administrador"
                    else -> "Membro"
                }
                val roleColor = when (role) {
                    "super_admin" -> Color(0xFFFFD700)
                    "admin" -> Color(0xFFB0B8C8)
                    else -> Color(0xFF4E75FF)
                }
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(12.dp))
                        .background(roleColor.copy(alpha = 0.15f))
                        .padding(horizontal = 10.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = roleLabel,
                        color = roleColor,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                Spacer(modifier = Modifier.height(12.dp))

                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    OutlinedButton(
                        onClick = {
                            photoPickerLauncher.launch(
                                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                            )
                        },
                        enabled = !isSaving,
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        shape = RoundedCornerShape(8.dp),
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Default.PhotoCamera,
                            contentDescription = null,
                            tint = Color(0xFF4E75FF),
                            modifier = Modifier.size(16.dp)
                        )
                        Spacer(modifier = Modifier.width(6.dp))
                        Text("Trocar Foto", fontSize = 13.sp)
                    }

                    if (!currentAvatar.isNullOrEmpty()) {
                        OutlinedButton(
                            onClick = {
                                scope.launch {
                                    isSaving = true
                                    errorMessage = null
                                    try {
                                        val err = onDeleteAvatar()
                                        if (err != null) errorMessage = err
                                    } catch (e: Exception) {
                                        errorMessage = e.message ?: "Erro ao remover foto."
                                    } finally {
                                        isSaving = false
                                    }
                                }
                            },
                            enabled = !isSaving,
                            colors = ButtonDefaults.outlinedButtonColors(contentColor = Color(0xFFFF6B6B)),
                            shape = RoundedCornerShape(8.dp),
                            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Default.Delete,
                                contentDescription = null,
                                tint = Color(0xFFFF6B6B),
                                modifier = Modifier.size(16.dp)
                            )
                            Spacer(modifier = Modifier.width(6.dp))
                            Text("Remover", fontSize = 13.sp)
                        }
                    }
                }

                Spacer(modifier = Modifier.height(16.dp))

                OutlinedTextField(
                    value = nameInput,
                    onValueChange = {
                        nameInput = it
                        errorMessage = null
                    },
                    label = { Text("Nome de exibição", color = Color(0xFF8E95A5)) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        focusedBorderColor = Color(0xFF4E75FF),
                        unfocusedBorderColor = Color(0xFF333842),
                        focusedContainerColor = Color(0xFF0D0F12),
                        unfocusedContainerColor = Color(0xFF0D0F12)
                    ),
                    modifier = Modifier.fillMaxWidth()
                )

                if (onSelectPresence != null) {
                    Spacer(modifier = Modifier.height(10.dp))
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(4.dp)
                    ) {
                        val presenceRows = listOf(
                            listOf("online" to "Online", "busy" to "Ocupado"),
                            listOf("away" to "Ausente", "invisible" to "Invisível")
                        )
                        presenceRows.forEach { rowItems ->
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                rowItems.forEach { (key, label) ->
                                    FilterChip(
                                        selected = currentPresence == key,
                                        onClick = { onSelectPresence(key) },
                                        label = {
                                            Text(
                                                text = label,
                                                fontSize = 12.sp,
                                                maxLines = 1,
                                                textAlign = TextAlign.Center,
                                                modifier = Modifier.fillMaxWidth()
                                            )
                                        },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                            }
                        }
                    }
                }

                if (onSaveBirthday != null) {
                    Spacer(modifier = Modifier.height(8.dp))
                    OutlinedTextField(
                        value = birthdayInput,
                        onValueChange = { birthdayInput = it; errorMessage = null },
                        label = { Text("Aniversário (DD/MM)", color = Color(0xFF8E95A5)) },
                        placeholder = { Text("DD/MM", color = Color(0xFF5F6675)) },
                        singleLine = true,
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedTextColor = Color.White,
                            unfocusedTextColor = Color.White,
                            focusedBorderColor = Color(0xFF4E75FF),
                            unfocusedBorderColor = Color(0xFF333842),
                            focusedContainerColor = Color(0xFF0D0F12),
                            unfocusedContainerColor = Color(0xFF0D0F12)
                        ),
                        modifier = Modifier.fillMaxWidth()
                    )
                }

                if (errorMessage != null) {
                    Spacer(modifier = Modifier.height(8.dp))
                    Text(
                        text = errorMessage!!,
                        color = Color(0xFFFF6B6B),
                        fontSize = 12.sp
                    )
                }

                Spacer(modifier = Modifier.height(16.dp))

                if (onOpenAudioSettings != null) {
                    OutlinedButton(
                        onClick = {
                            onDismiss()
                            onOpenAudioSettings()
                        },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(
                            imageVector = Icons.Default.Tune,
                            contentDescription = null,
                            tint = Color(0xFF4E75FF),
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Dispositivos de Áudio", fontSize = 14.sp)
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                }

                if (onCheckUpdates != null) {
                    OutlinedButton(
                        onClick = { onCheckUpdates() },
                        colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                        shape = RoundedCornerShape(8.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(
                            imageVector = Icons.Default.SystemUpdate,
                            contentDescription = null,
                            tint = Color(0xFF4E75FF),
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.width(8.dp))
                        Text("Atualizações (${BuildConfig.VERSION_NAME})", fontSize = 13.sp, maxLines = 1)
                    }
                    Spacer(modifier = Modifier.height(8.dp))
                }

                OutlinedButton(
                    onClick = { showDevicesDialog = true },
                    colors = ButtonDefaults.outlinedButtonColors(contentColor = Color.White),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(
                        imageVector = Icons.Default.Devices,
                        contentDescription = null,
                        tint = Color(0xFF4E75FF),
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Dispositivos e Senha", fontSize = 14.sp)
                }
                Spacer(modifier = Modifier.height(8.dp))

                TextButton(onClick = { showSignOutConfirm = true }) {
                    Text(
                        text = "Sair desta conta",
                        color = Color(0xFFE53935),
                        fontSize = 13.sp
                    )
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val trimmed = nameInput.trim()
                    if (trimmed.isEmpty()) {
                        errorMessage = "O nome não pode estar em branco."
                        return@Button
                    }
                    if (trimmed.length > 32) {
                        errorMessage = "O nome deve ter no máximo 32 caracteres."
                        return@Button
                    }
                    val bdayTrimmed = birthdayInput.trim()
                    val parsedBday = if (bdayTrimmed.isNotEmpty() && bdayTrimmed != formatBirthdayDdMm(currentBirthday)) {
                        val parts = bdayTrimmed.split("/")
                        val d = parts.getOrNull(0)?.toIntOrNull()
                        val m = parts.getOrNull(1)?.toIntOrNull()
                        val mmDd = if (parts.size == 2 && d != null && m != null) parseBirthdayMmDd(d, m) else null
                        if (mmDd == null) {
                            errorMessage = "Aniversário inválido. Use DD/MM."
                            return@Button
                        }
                        mmDd
                    } else null

                    if (trimmed == currentName && parsedBday == null) {
                        onDismiss()
                        return@Button
                    }
                    isSaving = true
                    scope.launch {
                        var err: String? = if (trimmed != currentName) onSaveName(trimmed) else null
                        if (err == null && parsedBday != null && onSaveBirthday != null) {
                            err = onSaveBirthday(parsedBday)
                        }
                        isSaving = false
                        if (err != null) {
                            errorMessage = err
                        } else {
                            onDismiss()
                        }
                    }
                },
                enabled = !isSaving && nameInput.isNotBlank(),
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                shape = RoundedCornerShape(8.dp)
            ) {
                if (isSaving) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(16.dp),
                        strokeWidth = 2.dp,
                        color = Color.White
                    )
                } else {
                    Text("Salvar", color = Color.White)
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !isSaving) {
                Text("Fechar", color = Color(0xFF8E95A5))
            }
        }
    )
}

@Composable
private fun DevicesAndPasswordDialog(onDismiss: () -> Unit) {
    val apiClient = remember { ZoiaApp.instance.apiClient }
    val scope = rememberCoroutineScope()
    var devices by remember { mutableStateOf<List<DeviceInfo>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var currentPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }
    var message by remember { mutableStateOf<String?>(null) }
    var isError by remember { mutableStateOf(false) }

    fun reload() {
        scope.launch {
            loading = true
            try {
                devices = apiClient.getMyDevices()
            } catch (_: Exception) {}
            loading = false
        }
    }

    LaunchedEffect(Unit) { reload() }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920),
        title = {
            Text("Dispositivos e Senha", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
        },
        text = {
            Column(
                modifier = Modifier.fillMaxWidth().verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                Text("Aparelhos conectados", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                if (loading) {
                    CircularProgressIndicator(color = Color(0xFF4E75FF), modifier = Modifier.size(20.dp))
                } else {
                    devices.forEach { dev ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(Color(0xFF222630))
                                .padding(10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(
                                    text = if (dev.current) "${dev.name} (este)" else dev.name,
                                    color = Color.White,
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.Medium
                                )
                                Text(
                                    text = "Visto: ${(dev.lastSeen ?: dev.createdAt).take(10)}",
                                    color = Color(0xFF8E95A5),
                                    fontSize = 11.sp
                                )
                            }
                            if (!dev.current) {
                                IconButton(onClick = {
                                    scope.launch {
                                        try {
                                            apiClient.revokeDevice(dev.id)
                                            reload()
                                        } catch (_: Exception) {}
                                    }
                                }) {
                                    Icon(Icons.Default.Delete, contentDescription = "Remover aparelho", tint = Color(0xFFFF6B6B), modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                }

                HorizontalDivider(modifier = Modifier.padding(vertical = 6.dp), color = Color(0xFF262A34))
                Text("Alterar senha", color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                OutlinedTextField(
                    value = currentPw,
                    onValueChange = { currentPw = it; message = null },
                    label = { Text("Senha atual") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                OutlinedTextField(
                    value = newPw,
                    onValueChange = { newPw = it; message = null },
                    label = { Text("Nova senha") },
                    visualTransformation = PasswordVisualTransformation(),
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Button(
                    onClick = {
                        if (!PasswordRules.isStrong(newPw)) {
                            isError = true
                            message = "A nova senha não atende aos requisitos mínimos."
                            return@Button
                        }
                        scope.launch {
                            try {
                                val res = apiClient.changePassword(currentPw, newPw)
                                isError = false
                                message = "Senha alterada (${res.signedOut} outro(s) aparelho(s) desconectado(s))."
                                currentPw = ""
                                newPw = ""
                                reload()
                            } catch (e: Exception) {
                                isError = true
                                message = e.message ?: "Não foi possível alterar a senha."
                            }
                        }
                    },
                    enabled = currentPw.isNotEmpty() && newPw.isNotEmpty(),
                    colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text("Atualizar Senha", color = Color.White)
                }
                message?.let {
                    Text(
                        text = it,
                        color = if (isError) Color(0xFFFF6B6B) else Color(0xFF23A55A),
                        fontSize = 12.sp
                    )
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
