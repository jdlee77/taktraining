package org.taktraining.presenter

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.io.File
import java.net.Socket
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.Principal
import java.security.PrivateKey
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLEngine
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509ExtendedKeyManager
import javax.net.ssl.X509TrustManager

/**
 * The platform's TAK Server identity on this tablet: a private key that never leaves
 * Android's keystore, the certificate the TAK Server signed for it, and the server's
 * CA certificates (used as the only trust anchors for TAK Server connections).
 */
class CertStore(context: Context) {
    private val prefs = context.getSharedPreferences("enrollment", Context.MODE_PRIVATE)
    private val caFile = File(context.filesDir, "tak-ca.pem")
    private val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

    data class Enrollment(val host: String, val username: String)

    val enrollment: Enrollment?
        get() {
            val host = prefs.getString("host", null) ?: return null
            if (!keyStore.containsAlias(ALIAS) || !caFile.exists() || hasOutdatedKey) return null
            return Enrollment(host, prefs.getString("username", "") ?: "")
        }

    /** True if this tablet enrolled with a key made by an earlier app version that TLS can't use. */
    val hasOutdatedKey: Boolean
        get() = prefs.getString("host", null) != null && prefs.getInt("keyFormat", 1) < KEY_FORMAT

    /** Make a fresh key pair for enrollment, replacing any previous one. */
    fun newKeyPair(): java.security.KeyPair {
        if (keyStore.containsAlias(ALIAS)) keyStore.deleteEntry(ALIAS)
        val generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, ANDROID_KEYSTORE)
        generator.initialize(
            // Android's TLS (Conscrypt) can't read this key, so it signs through upcalls
            // (CryptoUpcalls.rsaOpWithPrivateKey): PKCS#1 via Cipher("RSA/ECB/PKCS1Padding"), and
            // RSA-PSS (always in TLS 1.3, and offered by TAK Server in TLS 1.2) by padding the
            // digest itself, then a raw private-key operation via Cipher("RSA/ECB/NoPadding").
            // The keystore allows that raw operation only if the key permits padding NONE, which
            // can only be granted as an encryption padding (hence PURPOSE_DECRYPT). Without it the
            // handshake fails with "RSA routines:OPENSSL_internal:internal error".
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(2048)
                .setDigests(KeyProperties.DIGEST_NONE, KeyProperties.DIGEST_SHA256, KeyProperties.DIGEST_SHA384, KeyProperties.DIGEST_SHA512)
                .setSignaturePaddings(KeyProperties.SIGNATURE_PADDING_RSA_PKCS1, KeyProperties.SIGNATURE_PADDING_RSA_PSS)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(false)
                .build(),
        )
        return generator.generateKeyPair()
    }

    /** Keep the certificate the TAK Server signed, and its CAs, after a successful enrollment. */
    fun save(host: String, username: String, clientCert: X509Certificate, cas: List<X509Certificate>) {
        val key = keyStore.getKey(ALIAS, null) as PrivateKey
        keyStore.setKeyEntry(ALIAS, key, null, arrayOf(clientCert, *cas.toTypedArray()))
        caFile.writeText(cas.joinToString("") { toPem(it) })
        prefs.edit().putString("host", host).putString("username", username).putInt("keyFormat", KEY_FORMAT).apply()
    }

    fun forget() {
        if (keyStore.containsAlias(ALIAS)) keyStore.deleteEntry(ALIAS)
        caFile.delete()
        prefs.edit().clear().apply()
    }

    /** TLS for TAK Server connections: our client certificate, trusting only the server's CA. */
    fun sslContext(): SSLContext {
        val ctx = SSLContext.getInstance("TLS")
        ctx.init(arrayOf(KeystoreKeyManager()), arrayOf(caTrustManager()), null)
        return ctx
    }

    private fun caTrustManager(): X509TrustManager {
        val trust = KeyStore.getInstance(KeyStore.getDefaultType()).apply { load(null) }
        val factory = CertificateFactory.getInstance("X.509")
        caFile.inputStream().use { input ->
            factory.generateCertificates(input).forEachIndexed { i, c -> trust.setCertificateEntry("ca$i", c) }
        }
        val tmf = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
        tmf.init(trust)
        return tmf.trustManagers.filterIsInstance<X509TrustManager>().first()
    }

    /** Presents the keystore key and its certificate chain as our TLS client identity. */
    private inner class KeystoreKeyManager : X509ExtendedKeyManager() {
        override fun chooseClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, socket: Socket?) = ALIAS
        override fun chooseEngineClientAlias(keyType: Array<out String>?, issuers: Array<out Principal>?, engine: SSLEngine?) = ALIAS
        override fun getClientAliases(keyType: String?, issuers: Array<out Principal>?) = arrayOf(ALIAS)
        override fun getCertificateChain(alias: String?): Array<X509Certificate> =
            keyStore.getCertificateChain(ALIAS).map { it as X509Certificate }.toTypedArray()
        override fun getPrivateKey(alias: String?) = keyStore.getKey(ALIAS, null) as PrivateKey
        override fun getServerAliases(keyType: String?, issuers: Array<out Principal>?): Array<String>? = null
        override fun chooseServerAlias(keyType: String?, issuers: Array<out Principal>?, socket: Socket?): String? = null
    }

    companion object {
        private const val ANDROID_KEYSTORE = "AndroidKeyStore"
        private const val ALIAS = "taktraining-presenter"
        /** 2: the key also allows raw RSA operations, which TLS needs for RSA-PSS signatures. */
        private const val KEY_FORMAT = 2

        fun toPem(cert: X509Certificate): String =
            "-----BEGIN CERTIFICATE-----\n" +
                android.util.Base64.encodeToString(cert.encoded, android.util.Base64.DEFAULT) +
                "-----END CERTIFICATE-----\n"
    }
}
