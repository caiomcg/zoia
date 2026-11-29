package im.zoia.schedule

import java.time.Instant
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

val BIRTHDAY_GREETINGS = listOf(
    "Parabéns, chuchuzinho!",
    "Feliz aniversário, meu docinho!",
    "Felicidades, fofura!"
)

private val DAYS_IN_MONTH = intArrayOf(31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)

fun parseBirthdayMmDd(day: Int, month: Int): String? {
    if (month !in 1..12) return null
    if (day !in 1..DAYS_IN_MONTH[month - 1]) return null
    return "%02d-%02d".format(month, day)
}

fun formatBirthdayDdMm(mmDd: String?): String {
    if (mmDd == null || !Regex("""^\d{2}-\d{2}$""").matches(mmDd)) return ""
    val parts = mmDd.split("-")
    return "${parts[1]}/${parts[0]}"
}

fun isEventLive(event: ScheduledEvent, nowMs: Long = System.currentTimeMillis()): Boolean {
    return try {
        val startMs = Instant.parse(event.startsAt).toEpochMilli()
        val endMs = startMs + event.durationMinutes * 60_000L
        nowMs in startMs..endMs
    } catch (_: Exception) {
        false
    }
}

/**
 * Returns all days in [month] on which [event] occurs (including recurring occurrences).
 */
fun eventDaysInMonth(
    event: ScheduledEvent,
    month: YearMonth,
    zone: ZoneId = ZoneId.systemDefault()
): Set<LocalDate> {
    val startZdt = try {
        ZonedDateTime.ofInstant(Instant.parse(event.startsAt), zone)
    } catch (_: Exception) {
        return emptySet()
    }
    val startDate = startZdt.toLocalDate()
    val monthStart = month.atDay(1)
    val monthEnd = month.atEndOfMonth()

    if (event.recurrence == null) {
        return if (!startDate.isBefore(monthStart) && !startDate.isAfter(monthEnd)) {
            setOf(startDate)
        } else {
            emptySet()
        }
    }

    val days = mutableSetOf<LocalDate>()
    var cur = startDate
    var guard = 0
    while (!cur.isAfter(monthEnd) && guard < 400) {
        guard++
        if (!cur.isBefore(monthStart)) {
            days.add(cur)
        }
        cur = when (event.recurrence) {
            "daily" -> cur.plusDays(1)
            "weekly" -> cur.plusWeeks(1)
            "monthly" -> {
                val nextMonth = cur.plusMonths(1)
                val targetDay = startDate.dayOfMonth.coerceAtMost(nextMonth.lengthOfMonth())
                nextMonth.withDayOfMonth(targetDay)
            }
            else -> break
        }
    }
    return days
}

fun birthdayDayInMonth(birthdayMmDd: String, month: YearMonth): LocalDate? {
    if (!Regex("""^\d{2}-\d{2}$""").matches(birthdayMmDd)) return null
    val m = birthdayMmDd.substring(0, 2).toIntOrNull() ?: return null
    val d = birthdayMmDd.substring(3, 5).toIntOrNull() ?: return null
    if (m != month.monthValue) return null
    val clampedDay = d.coerceAtMost(month.lengthOfMonth())
    return month.atDay(clampedDay)
}

private val EVENT_DATE_FMT: DateTimeFormatter =
    DateTimeFormatter.ofPattern("dd/MM HH:mm").withZone(ZoneId.systemDefault())

fun formatEventTime(startsAt: String): String {
    return try {
        EVENT_DATE_FMT.format(Instant.parse(startsAt))
    } catch (_: Exception) {
        startsAt.take(16)
    }
}
