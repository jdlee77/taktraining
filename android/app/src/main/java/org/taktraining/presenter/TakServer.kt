package org.taktraining.presenter

import android.util.Base64
import org.json.JSONObject
import java.net.InetSocketAddress
import java.net.URL
import java.util.concurrent.LinkedBlockingQueue
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLSocket

/**
 * Talks to the enrolled TAK Server: a TLS connection on port 8089 for CoT, and its
 * HTTPS API on port 8443 for Data Syncs. Both use the enrolled client certificate.
 */
class TakServer(private val certs: CertStore, private val onDisconnected: (String) -> Unit) {
    private var socket: SSLSocket? = null
    private var writer: Thread? = null
    private val outgoing = LinkedBlockingQueue<String>()
    @Volatile private var closing = false

    private fun host() = certs.enrollment?.host ?: throw IllegalStateException("This tablet isn't enrolled with a TAK Server.")

    @Synchronized
    fun connect() {
        disconnect()
        val s = certs.sslContext().socketFactory.createSocket() as SSLSocket
        s.connect(InetSocketAddress(host(), COT_PORT), 15_000)
        s.soTimeout = 0
        s.startHandshake()
        socket = s
        closing = false
        outgoing.clear()

        writer = Thread({
            try {
                val out = s.outputStream
                while (true) {
                    val msg = outgoing.take()
                    if (msg === STOP) break
                    out.write(msg.toByteArray())
                    out.write('\n'.code)
                    out.flush()
                }
            } catch (e: Exception) {
                if (!closing) onDisconnected(e.message ?: "write failed")
            }
        }, "cot-writer").apply { start() }

        // The server sends other clients' traffic back; we only need to notice when it hangs up.
        Thread({
            try {
                val buf = ByteArray(8192)
                while (s.inputStream.read(buf) >= 0) { /* discard */ }
                if (!closing) onDisconnected("the server closed the connection")
            } catch (e: Exception) {
                if (!closing) onDisconnected(e.message ?: "read failed")
            }
        }, "cot-reader").apply { start() }
    }

    fun send(cotXml: String) {
        if (socket != null) outgoing.put(cotXml)
    }

    /** Sends anything still queued (such as Reset's deletes), then closes. */
    @Synchronized
    fun disconnect() {
        val s = socket ?: return
        closing = true
        outgoing.put(STOP)
        writer?.join(5_000)
        runCatching { s.close() }
        socket = null
        writer = null
    }

    /** One request to the TAK Server API. Returns {status, body} for the console. */
    fun request(method: String, path: String, jsonBody: String?, headers: Map<String, String> = emptyMap()): JSONObject {
        require(path.startsWith("/Marti/")) { "only TAK Server API paths are allowed" }
        require(headers.keys.all { it in ALLOWED_HEADERS }) { "header not allowed: ${headers.keys - ALLOWED_HEADERS}" }
        val conn = URL("https://${host()}:$API_PORT$path").openConnection() as HttpsURLConnection
        conn.sslSocketFactory = certs.sslContext().socketFactory
        // TAK Server certificates rarely name the host they're reached by; trust comes from
        // the chain ending at the server's own CA instead.
        conn.hostnameVerifier = javax.net.ssl.HostnameVerifier { _, _ -> true }
        conn.connectTimeout = 15_000
        conn.readTimeout = 30_000
        conn.requestMethod = method
        conn.setRequestProperty("Accept", "application/json")
        headers.forEach { (k, v) -> conn.setRequestProperty(k, v) }
        if (jsonBody != null) {
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(jsonBody.toByteArray()) }
        }
        val status = conn.responseCode
        val stream = if (status >= 400) conn.errorStream else conn.inputStream
        val body = stream?.bufferedReader()?.use { it.readText() } ?: ""
        return JSONObject().put("status", status).put("body", body)
    }

    /** A GET whose answer is a file (such as a Data Sync archive), returned as base64. */
    fun download(path: String): JSONObject {
        require(path.startsWith("/Marti/")) { "only TAK Server API paths are allowed" }
        val conn = URL("https://${host()}:$API_PORT$path").openConnection() as HttpsURLConnection
        conn.sslSocketFactory = certs.sslContext().socketFactory
        conn.hostnameVerifier = javax.net.ssl.HostnameVerifier { _, _ -> true }
        conn.connectTimeout = 15_000
        conn.readTimeout = 120_000
        conn.requestMethod = "GET"
        val status = conn.responseCode
        val stream = if (status >= 400) conn.errorStream else conn.inputStream
        val bytes = stream?.use { it.readBytes() } ?: ByteArray(0)
        return JSONObject().put("status", status).put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
    }

    companion object {
        const val COT_PORT = 8089
        const val API_PORT = 8443
        /** The console may only add a Data Sync owner token to API requests. */
        private val ALLOWED_HEADERS = setOf("MissionAuthorization")
        private val STOP = String(charArrayOf('\u0000'))
    }
}
