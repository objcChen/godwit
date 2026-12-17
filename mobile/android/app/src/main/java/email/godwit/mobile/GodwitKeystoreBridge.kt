package email.godwit.mobile

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import godwitmobile.KeyringBridge
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Real Android KeyStore-backed AES-256-GCM credential bridge implementing
 * gomobile `godwitmobile.KeyringBridge`.
 */
class GodwitKeystoreBridge(context: Context) : KeyringBridge {

    companion object {
        const val SECRET_NOT_FOUND_SENTINEL = "GODWIT_SECRET_NOT_FOUND"
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val MASTER_KEY_ALIAS = "email.godwit.mobile.keyring.aes256gcm"
        private const val PREFS_NAME = "godwit_secure_keyring"
        private const val TRANSFORMATION = "AES/GCM/NoPadding"
        private const val GCM_IV_LENGTH = 12
        private const val GCM_TAG_BITS = 128
    }

    private val prefs = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    private val lock = Any()

    private fun entryKey(service: String?, user: String?): String {
        val svc = if (!service.isNullOrEmpty()) service else "default"
        val usr = user ?: ""
        return "$svc:$usr"
    }

    private fun getOrCreateSecretKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }
        val existing = keyStore.getKey(MASTER_KEY_ALIAS, null) as? SecretKey
        if (existing != null) {
            return existing
        }

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            MASTER_KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    override fun get(service: String?, user: String?): String {
        synchronized(lock) {
            val key = entryKey(service, user)
            val encoded = prefs.getString(key, null)
                ?: throw Exception(SECRET_NOT_FOUND_SENTINEL)

            val combined = Base64.decode(encoded, Base64.NO_WRAP)
            if (combined.size <= GCM_IV_LENGTH) {
                throw Exception("Corrupted keystore entry for $key")
            }

            val iv = combined.copyOfRange(0, GCM_IV_LENGTH)
            val ciphertext = combined.copyOfRange(GCM_IV_LENGTH, combined.size)

            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            val plaintext = cipher.doFinal(ciphertext)
            return String(plaintext, StandardCharsets.UTF_8)
        }
    }

    override fun set(service: String?, user: String?, secret: String?) {
        synchronized(lock) {
            val key = entryKey(service, user)
            val plaintext = (secret ?: "").toByteArray(StandardCharsets.UTF_8)

            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey())
            val iv = cipher.iv
            val ciphertext = cipher.doFinal(plaintext)

            val combined = ByteArray(iv.size + ciphertext.size)
            System.arraycopy(iv, 0, combined, 0, iv.size)
            System.arraycopy(ciphertext, 0, combined, iv.size, ciphertext.size)

            val encoded = Base64.encodeToString(combined, Base64.NO_WRAP)
            if (!prefs.edit().putString(key, encoded).commit()) {
                throw Exception("Failed to persist encrypted credential for $key")
            }
        }
    }

    override fun delete(service: String?, user: String?) {
        synchronized(lock) {
            val key = entryKey(service, user)
            if (!prefs.contains(key)) {
                throw Exception(SECRET_NOT_FOUND_SENTINEL)
            }
            if (!prefs.edit().remove(key).commit()) {
                throw Exception("Failed to remove encrypted credential for $key")
            }
        }
    }
}
