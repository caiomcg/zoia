package im.zoia.ui.schedule

import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cake
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import im.zoia.schedule.parseBirthdayMmDd
import kotlinx.coroutines.launch

@Composable
fun BirthdayPromptDialog(
    onSave: suspend (String) -> Result<String>,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    var dayText by remember { mutableStateOf("") }
    var monthText by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = Color(0xFF161920),
        title = {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.Cake, contentDescription = null, tint = Color(0xFFFFB74D))
                Spacer(modifier = Modifier.width(8.dp))
                Text("Qual é o seu aniversário?", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            }
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Informe apenas o dia e o mês (sem ano) para aparecer no calendário do grupo.",
                    color = Color(0xFF8E95A5),
                    fontSize = 13.sp
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = dayText,
                        onValueChange = { dayText = it.filter(Char::isDigit).take(2); error = null },
                        label = { Text("Dia") },
                        placeholder = { Text("DD") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                    OutlinedTextField(
                        value = monthText,
                        onValueChange = { monthText = it.filter(Char::isDigit).take(2); error = null },
                        label = { Text("Mês") },
                        placeholder = { Text("MM") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                }
                error?.let {
                    Text(text = it, color = Color(0xFFFF6B6B), fontSize = 12.sp)
                }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val d = dayText.toIntOrNull()
                    val m = monthText.toIntOrNull()
                    val mmDd = if (d != null && m != null) parseBirthdayMmDd(d, m) else null
                    if (mmDd == null) {
                        error = "Informe um dia e mês válidos."
                        return@Button
                    }
                    busy = true
                    scope.launch {
                        val res = onSave(mmDd)
                        busy = false
                        if (res.isSuccess) {
                            onDismiss()
                        } else {
                            error = res.exceptionOrNull()?.message ?: "Falha ao salvar aniversário."
                        }
                    }
                },
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF)),
                shape = RoundedCornerShape(8.dp)
            ) {
                Text("Salvar", color = Color.White)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) {
                Text("Depois", color = Color(0xFF8E95A5))
            }
        }
    )
}
