package im.zoia.schedule

import kotlinx.serialization.Serializable

@Serializable
data class PresenceStateResponse(
    val status: String = "online",
    val people: Map<String, String> = emptyMap()
)

@Serializable
data class SetPresenceRequest(val status: String)

@Serializable
data class SetPresenceResponse(val status: String)

@Serializable
data class IdleReportRequest(val idle: Boolean)

@Serializable
data class ScheduledEvent(
    val id: String,
    val title: String,
    val description: String? = null,
    val startsAt: String,
    val durationMinutes: Int = 120,
    val recurrence: String? = null,
    val channelId: String? = null,
    val createdBy: String? = null,
    val creatorName: String? = null,
    val kind: String? = null,
    val subjectId: String? = null,
    val subjectName: String? = null,
    val rsvps: Map<String, String> = emptyMap()
)

@Serializable
data class ScheduleListResponse(
    val events: List<ScheduledEvent> = emptyList()
)

@Serializable
data class EventResponse(
    val event: ScheduledEvent
)

@Serializable
data class CreateOrUpdateEventRequest(
    val title: String,
    val startsAt: String,
    val durationMinutes: Int = 120,
    val recurrence: String? = null,
    val channelId: String? = null,
    val description: String? = null
)

@Serializable
data class RsvpRequest(val answer: String?)

@Serializable
data class PersonBirthday(
    val accountId: String,
    val name: String? = null,
    val birthday: String
)

@Serializable
data class BirthdaysResponse(
    val birthdays: List<PersonBirthday> = emptyList()
)

@Serializable
data class SetBirthdayRequest(val birthday: String)

@Serializable
data class SetBirthdayResponse(
    val ok: Boolean = true,
    val birthday: String
)
