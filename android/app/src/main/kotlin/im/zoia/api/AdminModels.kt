package im.zoia.api

import kotlinx.serialization.Serializable

@Serializable
data class AdminAccount(
    val id: String,
    val email: String,
    val name: String,
    val role: String,
    val status: String,
    val createdAt: String,
    val lastSeen: String? = null,
    val signupIp: String? = null,
    val devices: Int = 0,
    val avatar: String? = null,
    val avatarIdentity: String? = null
)

@Serializable
data class AdminAccountsResponse(
    val accounts: List<AdminAccount>
)

@Serializable
data class IssuedResetCode(
    val code: String? = null,
    val expiresAt: String? = null
)

@Serializable
data class AdminRoleRequest(
    val role: String
)

@Serializable
data class AvatarResponse(
    val ok: Boolean = true,
    val avatar: String
)

@Serializable
data class DeviceInfo(
    val id: String,
    val name: String,
    val createdAt: String,
    val lastSeen: String? = null,
    val current: Boolean = false
)

@Serializable
data class DevicesResponse(
    val devices: List<DeviceInfo> = emptyList()
)

@Serializable
data class ChangePasswordRequest(
    val currentPassword: String,
    val newPassword: String
)

@Serializable
data class ChangePasswordResponse(
    val ok: Boolean = true,
    val signedOut: Int = 0
)

@Serializable
data class SetRoomsLimitRequest(val max: Int)

@Serializable
data class SetAwayRoomRequest(val channel: String?)

@Serializable
data class MoveDeviceRequest(val channel: String)
