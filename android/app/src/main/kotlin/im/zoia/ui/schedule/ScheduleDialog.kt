package im.zoia.ui.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Cake
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Event
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import im.zoia.api.RoomInfo
import im.zoia.schedule.*
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

@Composable
fun ScheduleDialog(
    scheduleManager: ScheduleManager,
    rooms: List<RoomInfo>,
    myAccountId: String,
    isAdmin: Boolean,
    onJoinChannel: (RoomInfo) -> Unit,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val events by scheduleManager.events.collectAsState()
    val birthdays by scheduleManager.birthdays.collectAsState()

    var selectedTab by remember { mutableIntStateOf(0) }
    var editingEvent by remember { mutableStateOf<ScheduledEvent?>(null) }
    var createInitialDate by remember { mutableStateOf<LocalDate?>(null) }
    var showCreateDialog by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        scheduleManager.refresh()
    }

    if (showCreateDialog || editingEvent != null) {
        EventEditorDialog(
            initial = editingEvent,
            initialDate = createInitialDate ?: LocalDate.now(),
            rooms = rooms,
            onSave = { req ->
                val target = editingEvent
                val res = if (target != null) {
                    scheduleManager.updateEvent(target.id, req)
                } else {
                    scheduleManager.createEvent(req)
                }
                if (res.isSuccess) {
                    showCreateDialog = false
                    editingEvent = null
                    createInitialDate = null
                    null
                } else {
                    res.exceptionOrNull()?.message ?: "Não foi possível salvar o evento."
                }
            },
            onDismiss = {
                showCreateDialog = false
                editingEvent = null
                createInitialDate = null
            }
        )
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Color(0xFF161920),
        title = {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Icon(Icons.Default.Event, contentDescription = null, tint = Color(0xFF4E75FF))
                    Spacer(modifier = Modifier.width(8.dp))
                    Text("Agenda e Calendário", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                }
                IconButton(onClick = {
                    createInitialDate = LocalDate.now()
                    showCreateDialog = true
                }) {
                    Icon(Icons.Default.Add, contentDescription = "Novo evento", tint = Color(0xFF4E75FF))
                }
            }
        },
        text = {
            Column(modifier = Modifier.fillMaxWidth().heightIn(min = 340.dp, max = 520.dp)) {
                TabRow(
                    selectedTabIndex = selectedTab,
                    containerColor = Color(0xFF161920),
                    contentColor = Color(0xFF4E75FF)
                ) {
                    Tab(
                        selected = selectedTab == 0,
                        onClick = { selectedTab = 0 },
                        text = { Text("Eventos (${events.size})") }
                    )
                    Tab(
                        selected = selectedTab == 1,
                        onClick = { selectedTab = 1 },
                        text = { Text("Calendário") }
                    )
                }

                Spacer(modifier = Modifier.height(10.dp))

                when (selectedTab) {
                    0 -> {
                        if (events.isEmpty()) {
                            Box(modifier = Modifier.fillMaxWidth().weight(1f), contentAlignment = Alignment.Center) {
                                Text("Nenhum evento agendado.", color = Color(0xFF8E95A5), fontSize = 14.sp)
                            }
                        } else {
                            LazyColumn(
                                modifier = Modifier.fillMaxWidth().weight(1f),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                items(events, key = { it.id }) { ev ->
                                    EventCard(
                                        event = ev,
                                        rooms = rooms,
                                        myAccountId = myAccountId,
                                        canEdit = ev.kind != "birthday" && (ev.createdBy == myAccountId || isAdmin),
                                        onRsvp = { ans ->
                                            val next = if (ev.rsvps[myAccountId] == ans) null else ans
                                            scope.launch { scheduleManager.rsvp(ev.id, next) }
                                        },
                                        onJoinChannel = { chId ->
                                            rooms.find { it.id == chId }?.let {
                                                onJoinChannel(it)
                                                onDismiss()
                                            }
                                        },
                                        onEdit = { editingEvent = ev },
                                        onDelete = { scope.launch { scheduleManager.deleteEvent(ev.id) } }
                                    )
                                }
                            }
                        }
                    }
                    1 -> {
                        CalendarTabContent(
                            events = events,
                            birthdays = birthdays,
                            onScheduleOnDay = { date ->
                                createInitialDate = date
                                showCreateDialog = true
                            },
                            onSelectEvent = { ev ->
                                if (ev.kind != "birthday" && (ev.createdBy == myAccountId || isAdmin)) {
                                    editingEvent = ev
                                }
                            },
                            modifier = Modifier.fillMaxWidth().weight(1f)
                        )
                    }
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

@Composable
private fun EventCard(
    event: ScheduledEvent,
    rooms: List<RoomInfo>,
    myAccountId: String,
    canEdit: Boolean,
    onRsvp: (String) -> Unit,
    onJoinChannel: (String) -> Unit,
    onEdit: () -> Unit,
    onDelete: () -> Unit
) {
    val isLive = isEventLive(event)
    val myAnswer = event.rsvps[myAccountId]
    val goingCount = event.rsvps.values.count { it == "going" }
    val maybeCount = event.rsvps.values.count { it == "maybe" }
    val channelName = rooms.find { it.id == event.channelId }?.name

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Color(0xFF222630))
            .border(
                width = if (isLive) 1.5.dp else 1.dp,
                color = if (isLive) Color(0xFF23A55A) else Color(0xFF2E3340),
                shape = RoundedCornerShape(10.dp)
            )
            .padding(12.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                if (event.kind == "birthday") {
                    Icon(Icons.Default.Cake, contentDescription = null, tint = Color(0xFFFFB74D), modifier = Modifier.size(16.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                }
                Text(
                    text = event.title,
                    color = Color.White,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
            if (isLive) {
                Text(
                    text = "AO VIVO",
                    color = Color(0xFF23A55A),
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold
                )
            }
        }

        Spacer(modifier = Modifier.height(4.dp))
        Text(
            text = buildString {
                append(formatEventTime(event.startsAt))
                if (channelName != null) append(" • #$channelName")
                if (event.recurrence != null) {
                    val rec = when (event.recurrence) {
                        "daily" -> "diário"
                        "weekly" -> "semanal"
                        "monthly" -> "mensal"
                        else -> event.recurrence
                    }
                    append(" • $rec")
                }
            },
            color = Color(0xFF8E95A5),
            fontSize = 11.sp
        )

        if (!event.description.isNullOrBlank()) {
            Spacer(modifier = Modifier.height(4.dp))
            Text(text = event.description, color = Color(0xFFD0D5DD), fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }

        if (event.kind != "birthday") {
            Spacer(modifier = Modifier.height(8.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                RsvpChip("Vou ($goingCount)", myAnswer == "going", Color(0xFF23A55A)) { onRsvp("going") }
                RsvpChip("Talvez ($maybeCount)", myAnswer == "maybe", Color(0xFFF0B232)) { onRsvp("maybe") }
                RsvpChip("Não", myAnswer == "no", Color(0xFF8E95A5)) { onRsvp("no") }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            if (isLive && event.channelId != null) {
                TextButton(
                    onClick = { onJoinChannel(event.channelId) },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text("Entrar no canal", color = Color(0xFF4E75FF), fontSize = 12.sp, fontWeight = FontWeight.Bold)
                }
            } else {
                Spacer(modifier = Modifier.width(1.dp))
            }

            if (canEdit) {
                Row {
                    IconButton(onClick = onEdit, modifier = Modifier.size(28.dp)) {
                        Icon(Icons.Default.Edit, contentDescription = "Editar", tint = Color(0xFF8E95A5), modifier = Modifier.size(16.dp))
                    }
                    IconButton(onClick = onDelete, modifier = Modifier.size(28.dp)) {
                        Icon(Icons.Default.Delete, contentDescription = "Excluir", tint = Color(0xFFFF6B6B), modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun RsvpChip(label: String, selected: Boolean, activeColor: Color, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(14.dp))
            .background(if (selected) activeColor.copy(alpha = 0.25f) else Color(0xFF161920))
            .border(1.dp, if (selected) activeColor else Color(0xFF333842), RoundedCornerShape(14.dp))
            .clickable { onClick() }
            .padding(horizontal = 8.dp, vertical = 4.dp)
    ) {
        Text(
            text = label,
            color = if (selected) Color.White else Color(0xFFB0B7C3),
            fontSize = 11.sp,
            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal
        )
    }
}

@Composable
private fun CalendarTabContent(
    events: List<ScheduledEvent>,
    birthdays: List<PersonBirthday>,
    onScheduleOnDay: (LocalDate) -> Unit,
    onSelectEvent: (ScheduledEvent) -> Unit,
    modifier: Modifier = Modifier
) {
    var currentMonth by remember { mutableStateOf(YearMonth.now()) }
    var selectedDate by remember { mutableStateOf(LocalDate.now()) }

    val eventsByDate = remember(events, currentMonth) {
        val map = mutableMapOf<LocalDate, MutableList<ScheduledEvent>>()
        events.forEach { ev ->
            eventDaysInMonth(ev, currentMonth).forEach { day ->
                map.getOrPut(day) { mutableListOf() }.add(ev)
            }
        }
        map
    }

    val birthdaysByDate = remember(birthdays, currentMonth) {
        val map = mutableMapOf<LocalDate, MutableList<PersonBirthday>>()
        birthdays.forEach { b ->
            birthdayDayInMonth(b.birthday, currentMonth)?.let { day ->
                map.getOrPut(day) { mutableListOf() }.add(b)
            }
        }
        map
    }

    val monthTitle = remember(currentMonth) {
        val m = currentMonth.month.getDisplayName(TextStyle.FULL, Locale("pt", "BR"))
            .replaceFirstChar { it.uppercase() }
        "$m ${currentMonth.year}"
    }

    Column(modifier = modifier) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            IconButton(onClick = { currentMonth = currentMonth.minusMonths(1) }, modifier = Modifier.size(30.dp)) {
                Icon(Icons.Default.ChevronLeft, contentDescription = "Mês anterior", tint = Color.White)
            }
            Text(text = monthTitle, color = Color.White, fontSize = 14.sp, fontWeight = FontWeight.Bold)
            IconButton(onClick = { currentMonth = currentMonth.plusMonths(1) }, modifier = Modifier.size(30.dp)) {
                Icon(Icons.Default.ChevronRight, contentDescription = "Próximo mês", tint = Color.White)
            }
        }

        // Weekday headers (Dom..Sab)
        Row(modifier = Modifier.fillMaxWidth()) {
            listOf("D", "S", "T", "Q", "Q", "S", "S").forEach { d ->
                Text(
                    text = d,
                    color = Color(0xFF8E95A5),
                    fontSize = 11.sp,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.weight(1f)
                )
            }
        }
        Spacer(modifier = Modifier.height(4.dp))

        val firstDay = currentMonth.atDay(1)
        val startOffset = firstDay.dayOfWeek.value % 7 // Sunday = 0
        val totalDays = currentMonth.lengthOfMonth()
        val rows = (startOffset + totalDays + 6) / 7

        for (r in 0 until rows) {
            Row(modifier = Modifier.fillMaxWidth()) {
                for (c in 0 until 7) {
                    val cellIndex = r * 7 + c
                    val dayNum = cellIndex - startOffset + 1
                    if (dayNum in 1..totalDays) {
                        val date = currentMonth.atDay(dayNum)
                        val isSelected = date == selectedDate
                        val isToday = date == LocalDate.now()
                        val hasEv = !eventsByDate[date].isNullOrEmpty()
                        val hasBday = !birthdaysByDate[date].isNullOrEmpty()

                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            modifier = Modifier
                                .weight(1f)
                                .padding(2.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(
                                    when {
                                        isSelected -> Color(0xFF2E5BFF)
                                        isToday -> Color(0xFF22293A)
                                        else -> Color.Transparent
                                    }
                                )
                                .clickable { selectedDate = date }
                                .padding(vertical = 4.dp)
                        ) {
                            Text(
                                text = "$dayNum",
                                color = if (isSelected || isToday) Color.White else Color(0xFFCCCCCC),
                                fontSize = 12.sp,
                                fontWeight = if (isToday) FontWeight.Bold else FontWeight.Normal
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                if (hasEv) {
                                    Box(modifier = Modifier.size(4.dp).clip(CircleShape).background(Color(0xFF4E75FF)))
                                }
                                if (hasBday) {
                                    Box(modifier = Modifier.size(4.dp).clip(CircleShape).background(Color(0xFFFFB74D)))
                                }
                            }
                        }
                    } else {
                        Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
        }

        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp), color = Color(0xFF262A34))

        val dayEvents = eventsByDate[selectedDate].orEmpty()
        val dayBirthdays = birthdaysByDate[selectedDate].orEmpty()

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = "Dia ${selectedDate.dayOfMonth}/${selectedDate.monthValue}",
                color = Color.White,
                fontSize = 13.sp,
                fontWeight = FontWeight.Bold
            )
            if (!selectedDate.isBefore(LocalDate.now())) {
                TextButton(
                    onClick = { onScheduleOnDay(selectedDate) },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text("+ Agendar", color = Color(0xFF4E75FF), fontSize = 12.sp)
                }
            }
        }

        LazyColumn(modifier = Modifier.fillMaxWidth().weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            items(dayBirthdays, key = { "bday_${it.accountId}" }) { b ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xFF241F16))
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                ) {
                    Icon(Icons.Default.Cake, contentDescription = null, tint = Color(0xFFFFB74D), modifier = Modifier.size(14.dp))
                    Spacer(modifier = Modifier.width(6.dp))
                    Text("Aniversário de ${b.name ?: "Alguém"}", color = Color(0xFFFFE0A3), fontSize = 12.sp)
                }
            }
            items(dayEvents, key = { "cal_${it.id}" }) { ev ->
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(Color(0xFF222630))
                        .clickable { onSelectEvent(ev) }
                        .padding(horizontal = 8.dp, vertical = 6.dp)
                ) {
                    Text(
                        text = "${formatEventTime(ev.startsAt)} • ${ev.title}",
                        color = Color.White,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                }
            }
        }
    }
}

@Composable
private fun EventEditorDialog(
    initial: ScheduledEvent?,
    initialDate: LocalDate,
    rooms: List<RoomInfo>,
    onSave: suspend (CreateOrUpdateEventRequest) -> String?,
    onDismiss: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val defaultZdt = remember(initial, initialDate) {
        if (initial != null) {
            Instant.parse(initial.startsAt).atZone(ZoneId.systemDefault())
        } else {
            initialDate.atTime(LocalTime.of(21, 0)).atZone(ZoneId.systemDefault())
        }
    }

    var title by remember { mutableStateOf(initial?.title ?: "") }
    var dateText by remember { mutableStateOf("%02d/%02d/%04d".format(defaultZdt.dayOfMonth, defaultZdt.monthValue, defaultZdt.year)) }
    var timeText by remember { mutableStateOf("%02d:%02d".format(defaultZdt.hour, defaultZdt.minute)) }
    var durationText by remember { mutableStateOf((initial?.durationMinutes ?: 120).toString()) }
    var selectedChannelId by remember { mutableStateOf(initial?.channelId ?: rooms.firstOrNull { it.isDefault }?.id ?: rooms.firstOrNull()?.id) }
    var recurrence by remember { mutableStateOf(initial?.recurrence) }
    var description by remember { mutableStateOf(initial?.description ?: "") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = Color(0xFF161920),
        title = {
            Text(
                text = if (initial != null) "Editar Evento" else "Novo Evento",
                color = Color.White,
                fontSize = 17.sp,
                fontWeight = FontWeight.Bold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it; error = null },
                    label = { Text("Título") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = dateText,
                        onValueChange = { dateText = it; error = null },
                        label = { Text("Data (DD/MM/AAAA)") },
                        singleLine = true,
                        modifier = Modifier.weight(1.2f)
                    )
                    OutlinedTextField(
                        value = timeText,
                        onValueChange = { timeText = it; error = null },
                        label = { Text("Hora (HH:MM)") },
                        singleLine = true,
                        modifier = Modifier.weight(1f)
                    )
                }
                OutlinedTextField(
                    value = durationText,
                    onValueChange = { durationText = it.filter(Char::isDigit) },
                    label = { Text("Duração (minutos)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    listOf(null to "Uma vez", "daily" to "Diário", "weekly" to "Semanal", "monthly" to "Mensal").forEach { (rec, lbl) ->
                        FilterChip(
                            selected = recurrence == rec,
                            onClick = { recurrence = rec },
                            label = { Text(lbl, fontSize = 11.sp) }
                        )
                    }
                }
                OutlinedTextField(
                    value = description,
                    onValueChange = { description = it },
                    label = { Text("Descrição (opcional)") },
                    maxLines = 3,
                    modifier = Modifier.fillMaxWidth()
                )
                error?.let { Text(text = it, color = Color(0xFFFF6B6B), fontSize = 12.sp) }
            }
        },
        confirmButton = {
            Button(
                onClick = {
                    val dParts = dateText.trim().split("/")
                    val tParts = timeText.trim().split(":")
                    if (title.isBlank() || dParts.size != 3 || tParts.size != 2) {
                        error = "Preencha título, data (DD/MM/AAAA) e hora (HH:MM)."
                        return@Button
                    }
                    val iso = try {
                        val date = LocalDate.of(dParts[2].toInt(), dParts[1].toInt(), dParts[0].toInt())
                        val time = LocalTime.of(tParts[0].toInt(), tParts[1].toInt())
                        date.atTime(time).atZone(ZoneId.systemDefault()).toInstant().toString()
                    } catch (_: Exception) {
                        error = "Data ou hora inválida."
                        return@Button
                    }
                    val duration = (durationText.toIntOrNull() ?: 120).coerceIn(5, 14 * 24 * 60)
                    busy = true
                    scope.launch {
                        val err = onSave(
                            CreateOrUpdateEventRequest(
                                title = title.trim(),
                                startsAt = iso,
                                durationMinutes = duration,
                                recurrence = recurrence,
                                channelId = selectedChannelId,
                                description = description.trim().ifEmpty { null }
                            )
                        )
                        busy = false
                        if (err != null) error = err
                    }
                },
                enabled = !busy,
                colors = ButtonDefaults.buttonColors(containerColor = Color(0xFF2E5BFF))
            ) {
                Text("Salvar", color = Color.White)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, enabled = !busy) {
                Text("Cancelar", color = Color(0xFF8E95A5))
            }
        }
    )
}
