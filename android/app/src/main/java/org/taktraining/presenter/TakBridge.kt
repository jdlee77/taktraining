package org.taktraining.presenter

import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

/**
 * Exposed to the console as window.TakNative. Each call() is answered asynchronously
 * through window.__takNative.settle(id, ok, json); see src/app/bridge.ts.
 */
class TakBridge(
    private val webView: WebView,
    private val certs: CertStore,
    /** Opens the QR scanner; calls back with the scanned text, or null if cancelled. */
    private val scanQr: ((String?) -> Unit) -> Unit,
    /** Asks where to save a file and writes it; calls back with the name it was saved as. */
    private val saveFile: (String, ByteArray, String, (Result<String>) -> Unit) -> Unit,
    private val clientUid: String,
) {
    private val work = Executors.newSingleThreadExecutor()
    private val server = TakServer(certs) { reason -> event("disconnected", JSONObject.quote(reason)) }

    @JavascriptInterface
    fun call(id: String, method: String, argsJson: String) {
        val args = JSONArray(argsJson)
        when (method) {
            "scanAndEnroll" -> webView.post {
                scanQr { text ->
                    if (text == null) return@scanQr settle(id, false, JSONObject.quote("Scan cancelled."))
                    run(id) {
                        val code = EnrollmentCode.parse(text)
                        Enroller(certs).enroll(code, clientUid)
                        enrollmentJson()
                    }
                }
            }
            "enrollment" -> run(id) {
                if (certs.hasOutdatedKey) {
                    val host = certs.enrollment?.host ?: "the TAK Server"
                    certs.forget()
                    event(
                        "notice",
                        JSONObject.quote(
                            "This tablet's certificate was made by an earlier version of the app and can't be used. " +
                                "Scan an enrollment QR code again (you may need a new one from the TAK Server).",
                        ),
                    )
                }
                enrollmentJson()
            }
            "saveFile" -> {
                val name = args.getString(0)
                val bytes = Base64.decode(args.getString(1), Base64.DEFAULT)
                val mimeType = args.optString(2, "application/zip")
                webView.post {
                    saveFile(name, bytes, mimeType) { result ->
                        result.fold(
                            { saved -> settle(id, true, JSONObject.quote(saved)) },
                            { e -> settle(id, false, JSONObject.quote(e.message ?: "Couldn't save the file.")) },
                        )
                    }
                }
            }
            "forgetEnrollment" -> run(id) { server.disconnect(); certs.forget(); "null" }
            "connect" -> run(id) { server.connect(); "null" }
            "disconnect" -> run(id) { server.disconnect(); "null" }
            "request" -> run(id) {
                val headers = args.optJSONObject(3)?.let { h -> h.keys().asSequence().associateWith { h.getString(it) } } ?: emptyMap()
                server.request(args.getString(0), args.getString(1), if (args.isNull(2)) null else args.getString(2), headers).toString()
            }
            "download" -> run(id) { server.download(args.getString(0)).toString() }
            else -> settle(id, false, JSONObject.quote("unknown method $method"))
        }
    }

    @JavascriptInterface
    fun send(cotXml: String) = server.send(cotXml)

    fun shutdown() {
        work.execute { server.disconnect() }
        work.shutdown()
    }

    private fun enrollmentJson(): String =
        certs.enrollment?.let {
            JSONObject().put("host", it.host).put("username", it.username).put("clientUid", clientUid).toString()
        } ?: "null"

    /** Run off the UI thread and report the result (a JSON string) or the error to the console. */
    private fun run(id: String, block: () -> String) {
        work.execute {
            try {
                settle(id, true, block())
            } catch (e: Exception) {
                settle(id, false, JSONObject.quote(describe(e)))
            }
        }
    }

    private fun describe(e: Exception): String = when (e) {
        is java.net.UnknownHostException -> "Can't find the TAK Server ${e.message}. Check the tablet's network."
        is java.net.SocketTimeoutException, is java.net.ConnectException -> "Can't reach the TAK Server (${e.message}). Check the network and that its ports 8089 and 8443 are open."
        is javax.net.ssl.SSLException -> "Secure connection to the TAK Server failed: ${e.message}"
        else -> e.message ?: e.toString()
    }

    private fun settle(id: String, ok: Boolean, json: String) {
        webView.post {
            webView.evaluateJavascript("window.__takNative&&window.__takNative.settle(${JSONObject.quote(id)},$ok,${JSONObject.quote(json)})", null)
        }
    }

    private fun event(name: String, json: String) {
        webView.post {
            webView.evaluateJavascript("window.__takNative&&window.__takNative.event(${JSONObject.quote(name)},${JSONObject.quote(json)})", null)
        }
    }
}
