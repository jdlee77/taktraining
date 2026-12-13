package org.taktraining.presenter

import java.net.URI
import java.net.URLDecoder

/** What a TAK Server enrollment QR code carries. Plain Kotlin, so it is unit tested on the JVM. */
data class EnrollmentCode(val host: String, val username: String, val token: String, val port: Int = 8446) {
    companion object {
        /**
         * Reads TAK's enrollment QR format:
         * tak://com.atakmap.app/enroll?host=HOST&username=USER&token=TOKEN
         * (`password` is accepted in place of `token`, and HOST may carry a port.)
         */
        fun parse(text: String): EnrollmentCode {
            val uri = runCatching { URI(text.trim()) }.getOrNull()
            require(uri != null && uri.scheme.equals("tak", ignoreCase = true) && uri.path?.trimEnd('/') == "/enroll") {
                "That QR code isn't a TAK Server enrollment code."
            }
            val query = (uri.rawQuery ?: "").split("&").filter { it.contains("=") }.associate {
                val (k, v) = it.split("=", limit = 2)
                URLDecoder.decode(k, "UTF-8") to URLDecoder.decode(v, "UTF-8")
            }
            val hostParam = query["host"]
            val username = query["username"]
            val token = query["token"] ?: query["password"]
            require(!hostParam.isNullOrBlank() && !username.isNullOrBlank() && !token.isNullOrBlank()) {
                "The enrollment code is missing its host, username or token."
            }
            val host = hostParam.substringBefore(":")
            val port = hostParam.substringAfter(":", "").toIntOrNull() ?: 8446
            return EnrollmentCode(host, username, token, port)
        }
    }
}

/**
 * The certificate fields a TAK Server requires, from its /Marti/api/tls/config response:
 * the name/value pairs of its <nameEntry> elements, in either attribute order. CN is left
 * out because it is always the username.
 */
fun requiredNameEntries(configXml: String): List<Pair<String, String>> =
    Regex("""<(?:\w+:)?nameEntry\b([^>]*?)/?>""").findAll(configXml).mapNotNull { m ->
        val attrs = Regex("""(\w+)\s*=\s*"([^"]*)"""").findAll(m.groupValues[1])
            .associate { it.groupValues[1] to unescapeXml(it.groupValues[2]) }
        val name = attrs["name"] ?: return@mapNotNull null
        name to (attrs["value"] ?: "")
    }.filter { !it.first.equals("CN", ignoreCase = true) }.toList()

private fun unescapeXml(s: String) =
    s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
