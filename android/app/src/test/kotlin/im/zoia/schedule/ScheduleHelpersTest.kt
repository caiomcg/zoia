package im.zoia.schedule

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate
import java.time.YearMonth
import java.time.ZoneOffset

class ScheduleHelpersTest {

    @Test
    fun `parses and formats birthdays including leap day`() {
        assertEquals("02-29", parseBirthdayMmDd(29, 2))
        assertNull(parseBirthdayMmDd(31, 4))
        assertNull(parseBirthdayMmDd(10, 13))
        assertEquals("29/02", formatBirthdayDdMm("02-29"))
    }

    @Test
    fun `expands weekly recurring events inside target month`() {
        val ev = ScheduledEvent(
            id = "e1",
            title = "Jogatina",
            startsAt = "2026-11-06T21:00:00Z",
            recurrence = "weekly"
        )
        val days = eventDaysInMonth(ev, YearMonth.of(2026, 11), ZoneOffset.UTC)
        assertEquals(
            setOf(
                LocalDate.of(2026, 11, 6),
                LocalDate.of(2026, 11, 13),
                LocalDate.of(2026, 11, 20),
                LocalDate.of(2026, 11, 27)
            ),
            days
        )
    }

    @Test
    fun `birthdayDayInMonth handles feb 29 in non leap year`() {
        val day = birthdayDayInMonth("02-29", YearMonth.of(2026, 2))
        assertEquals(LocalDate.of(2026, 2, 28), day)
    }

    @Test
    fun `isEventLive detects active time window`() {
        val ev = ScheduledEvent(
            id = "e2",
            title = "Live",
            startsAt = "2026-11-27T12:00:00Z",
            durationMinutes = 60
        )
        assertTrue(isEventLive(ev, java.time.Instant.parse("2026-11-27T12:30:00Z").toEpochMilli()))
        assertFalse(isEventLive(ev, java.time.Instant.parse("2026-11-27T13:05:00Z").toEpochMilli()))
    }
}
