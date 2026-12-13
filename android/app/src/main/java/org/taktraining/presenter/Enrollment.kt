package org.taktraining.presenter

import android.net.Uri
import android.util.Base64
import org.bouncycastle.asn1.x500.X500NameBuilder
import org.bouncycastle.asn1.x500.style.BCStyle
import org.bouncycastle.asn1.x509.SubjectPublicKeyInfo
import org.bouncycastle.operator.ContentSigner
import org.bouncycastle.operator.DefaultSignatureAlgorithmIdentifierFinder
import org.bouncycastle.pkcs.PKCS10CertificationRequestBuilder
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.OutputStream
import java.net.URL
import java.security.PrivateKey
import java.security.Signature
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.X509TrustManager

/** What a TAK Server enrollment QR code carries. */
data class EnrollmentCode(val host: String, val username: String, val token: String, val port: Int = 8446) {
    companion object {
        /**
         * Reads TAK's enrollment QR format:
         * tak://com.atakmap.app/enroll?host=HOST&username=USER&token=TOKEN
         */
        fun parse(text: String): EnrollmentCode {
            val uri = Uri.parse(text.trim())
            require(uri.scheme == "tak" && uri.path?.trimEnd('/') == "/enroll") {
                "That QR code isn't a TAK Server enrollment code."
            }
            val hostParam = uri.getQueryParameter("host")
            val username = uri.getQueryParameter("username")
            val token = uri.getQueryParameter("token")
            require(!hostParam.isNullOrBlank() && !username.isNullOrBlank() && !token.isNullOrBlank()) {
                "The enrollment code is missing its host, username or token."
            }
            val (host, port) = hostParam.split(":").let { it[0] to (it.getOrNull(1)?.toIntOrNull() ?: 8446) }
            return EnrollmentCode(host, username, token, port)
        }
    }
}

/**
 * TAK Server certificate enrollment: the same exchange ATAK uses on port 8446.
 * 1. Ask the server what the certificate's subject should contain.
 * 2. Send it a certificate signing request for a key generated in Android's keystore.
 * 3. Keep the signed certificate and the server's CA certificates.
 */
class Enroller(private val certs: CertStore) {

    fun enroll(code: EnrollmentCode, clientUid: String) {
        val base = "https://${code.host}:${code.port}"
        val auth = "Basic " + Base64.encodeToString("${code.username}:${code.token}".toByteArray(), Base64.NO_WRAP)

        val config = request("$base/Marti/api/tls/config", auth, "GET", accept = "application/xml")
        val subject = X500NameBuilder(BCStyle.INSTANCE).apply {
            addRDN(BCStyle.CN, code.username)
            Regex("""<nameEntry[^>]*name="(\w+)"[^>]*value="([^"]*)"""").findAll(config).forEach { m ->
                when (m.groupValues[1]) {
                    "O" -> addRDN(BCStyle.O, m.groupValues[2])
                    "OU" -> addRDN(BCStyle.OU, m.groupValues[2])
                }
            }
        }.build()

        val keyPair = certs.newKeyPair()
        val csr = PKCS10CertificationRequestBuilder(subject, SubjectPublicKeyInfo.getInstance(keyPair.public.encoded))
            .build(KeystoreSigner(keyPair.private))
        // The CSR body without PEM header lines, wrapped at 64 characters: servers add the headers themselves.
        val csrBase64 = Base64.encodeToString(csr.encoded, Base64.NO_WRAP).chunked(64).joinToString("\n") + "\n"

        val query = "clientUid=${Uri.encode(clientUid)}&version=${Uri.encode(BuildConfigVersion)}"
        val response = JSONObject(request("$base/Marti/api/tls/signClient/v2?$query", auth, "POST", csrBase64, accept = "application/json"))

        val factory = CertificateFactory.getInstance("X.509")
        fun decode(b64: String) =
            factory.generateCertificate(Base64.decode(b64.replace(Regex("-----[^-]+-----|\\s"), ""), Base64.DEFAULT).inputStream()) as X509Certificate

        val signed = decode(response.getString("signedCert"))
        val cas = response.keys().asSequence().filter { it.startsWith("ca") }.sorted().map { decode(response.getString(it)) }
            .distinctBy { it.encoded.toList() } // servers may repeat the same CA as ca0 and ca1
            .toList()
        require(cas.isNotEmpty()) { "The TAK Server didn't return its CA certificate." }
        certs.save(code.host, code.username, signed, cas)
    }

    private fun request(url: String, auth: String, method: String, body: String? = null, accept: String): String {
        val conn = URL(url).openConnection() as HttpsURLConnection
        // The tablet doesn't know this server's CA until enrollment returns it, so the
        // enrollment exchange itself trusts the server on first use, as ATAK does.
        conn.sslSocketFactory = trustOnFirstUse.socketFactory
        conn.hostnameVerifier = javax.net.ssl.HostnameVerifier { _, _ -> true }
        conn.connectTimeout = 15_000
        conn.readTimeout = 30_000
        conn.requestMethod = method
        conn.setRequestProperty("Authorization", auth)
        // Exactly one type: servers pick JSON or XML by exact match on this header.
        conn.setRequestProperty("Accept", accept)
        if (body != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "text/plain; charset=utf-8")
            conn.outputStream.use { it.write(body.toByteArray()) }
        }
        val status = conn.responseCode
        if (status == 401 || status == 403) throw IllegalStateException("The TAK Server refused the enrollment code (HTTP $status). It may have expired; generate a new one.")
        if (status == 400) throw IllegalStateException("The TAK Server rejected the certificate request (HTTP 400): " + (conn.errorStream?.bufferedReader()?.use { it.readText() } ?: ""))
        if (status !in 200..299) throw IllegalStateException("The TAK Server's enrollment failed (HTTP $status).")
        return conn.inputStream.bufferedReader().use { it.readText() }
    }

    /** Signs the CSR with the keystore key, which can't be exported to BouncyCastle. */
    private class KeystoreSigner(private val key: PrivateKey) : ContentSigner {
        private val buffer = ByteArrayOutputStream()
        override fun getAlgorithmIdentifier() = DefaultSignatureAlgorithmIdentifierFinder().find("SHA256withRSA")
        override fun getOutputStream(): OutputStream = buffer
        override fun getSignature(): ByteArray =
            Signature.getInstance("SHA256withRSA").run {
                initSign(key)
                update(buffer.toByteArray())
                sign()
            }
    }

    companion object {
        private const val BuildConfigVersion = "TAK Training Presenter"

        private val trustOnFirstUse: SSLContext = SSLContext.getInstance("TLS").apply {
            init(null, arrayOf(object : X509TrustManager {
                override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {}
                override fun getAcceptedIssuers(): Array<X509Certificate> = arrayOf()
            }), null)
        }
    }
}
