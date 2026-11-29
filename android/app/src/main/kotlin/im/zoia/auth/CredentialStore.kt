package im.zoia.auth

import android.content.Context
import android.content.SharedPreferences
import android.util.Log
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import java.io.File

class CredentialStore(context: Context) {
    private val prefs: SharedPreferences = openPrefs(context.applicationContext)

    private fun openPrefs(appContext: Context): SharedPreferences {
        try {
            return createEncryptedPrefs(appContext)
        } catch (e: Exception) {
            Log.w("CredentialStore", "EncryptedSharedPreferences failed, resetting corrupted prefs", e)
            deletePrefsFile(appContext, PREFS_NAME)
        }
        return try {
            createEncryptedPrefs(appContext)
        } catch (e: Exception) {
            Log.w("CredentialStore", "Keystore unusable on device, falling back to private prefs", e)
            appContext.getSharedPreferences(FALLBACK_PREFS_NAME, Context.MODE_PRIVATE)
        }
    }

    private fun createEncryptedPrefs(appContext: Context): SharedPreferences {
        val masterKey = MasterKey.Builder(appContext)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build()

        return EncryptedSharedPreferences.create(
            appContext,
            PREFS_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        )
    }

    private fun deletePrefsFile(appContext: Context, name: String) {
        try {
            appContext.deleteSharedPreferences(name)
        } catch (_: Exception) {
            try {
                File(appContext.filesDir.parentFile, "shared_prefs/$name.xml").delete()
            } catch (_: Exception) {}
        }
    }

    /**
     * What a sign-in leaves behind: the server and this machine's credential,
     * so the password is typed once per device. The server address and last
     * name are kept across sign-out so the sign-in screen starts with them.
     */
    fun saveSignIn(serverUrl: String, deviceCredential: String, deviceName: String) {
        prefs.edit()
            .putString(KEY_SERVER_URL, serverUrl)
            .putString(KEY_DEVICE_CREDENTIAL, deviceCredential)
            .putString(KEY_DEVICE_NAME, deviceName)
            .putString(KEY_LAST_NAME, deviceName)
            .putString(KEY_LAST_SERVER, serverUrl)
            .apply()
    }

    /** The server last signed in to, for the sign-in screen to start with. */
    fun getLastServerUrl(): String? = prefs.getString(KEY_LAST_SERVER, null)

    fun saveDeviceName(deviceName: String) {
        prefs.edit()
            .putString(KEY_DEVICE_NAME, deviceName)
            .putString(KEY_LAST_NAME, deviceName)
            .apply()
    }

    fun getServerUrl(): String? = prefs.getString(KEY_SERVER_URL, null)

    fun getDeviceCredential(): String? = prefs.getString(KEY_DEVICE_CREDENTIAL, null)

    fun getDeviceName(): String? = prefs.getString(KEY_DEVICE_NAME, null) ?: prefs.getString(KEY_LAST_NAME, null)

    fun getLastDisplayName(): String? = prefs.getString(KEY_LAST_NAME, null)

    fun hasCredential(): Boolean = !getDeviceCredential().isNullOrEmpty() && !getServerUrl().isNullOrEmpty()

    fun clear() {
        prefs.edit()
            .remove(KEY_SERVER_URL)
            .remove(KEY_DEVICE_CREDENTIAL)
            .remove(KEY_DEVICE_NAME)
            .apply()
    }

    companion object {
        private const val PREFS_NAME = "zoia_secure_credentials"
        private const val FALLBACK_PREFS_NAME = "zoia_credentials_fallback"
        private const val KEY_SERVER_URL = "server_url"
        private const val KEY_DEVICE_CREDENTIAL = "device_credential"
        private const val KEY_DEVICE_NAME = "device_name"
        private const val KEY_LAST_NAME = "last_display_name"
        private const val KEY_LAST_SERVER = "last_server_url"
    }
}
