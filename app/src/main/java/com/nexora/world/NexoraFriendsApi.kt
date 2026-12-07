package com.nexora.world

import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

data class NexoraFriend(val id: String, val username: String)
data class NexoraFriendRequest(val id: String, val accountId: String, val username: String, val createdAt: String)
data class NexoraFriendsSnapshot(
    val friends: List<NexoraFriend>,
    val incoming: List<NexoraFriendRequest>,
    val outgoing: List<NexoraFriendRequest>
)

/** Authenticated REST client. Call methods from a worker thread, never the Android main thread. */
object NexoraFriendsApi {
    fun list(serverUrl: String, token: String): NexoraFriendsSnapshot {
        val json = request(serverUrl, token, "GET", "/api/friends")
        return NexoraFriendsSnapshot(
            friends = json.optJSONArray("friends").toFriendList(),
            incoming = json.optJSONArray("incoming").toRequestList(),
            outgoing = json.optJSONArray("outgoing").toRequestList()
        )
    }

    fun sendRequest(serverUrl: String, token: String, username: String): String {
        val normalized = username.trim()
        require(normalized.matches(Regex("[A-Za-z0-9_]{3,20}"))) {
            "أدخل اسم لاعب صحيحاً من 3 إلى 20 حرفاً أو رقماً"
        }
        val response = request(serverUrl, token, "POST", "/api/friends/requests",
            JSONObject().put("username", normalized))
        return response.optJSONObject("request")?.optString("id")?.takeIf { it.isNotBlank() }
            ?: throw IOException("استجابة الخادم لا تحتوي على رقم طلب الصداقة")
    }

    fun respond(serverUrl: String, token: String, requestId: String, accept: Boolean) {
        require(requestId.matches(Regex("[0-9a-fA-F-]{36}"))) { "رقم طلب الصداقة غير صالح" }
        request(serverUrl, token, "POST", "/api/friends/requests/$requestId/respond",
            JSONObject().put("action", if (accept) "accepted" else "declined"))
    }

    private fun request(serverUrl: String, token: String, method: String, path: String, body: JSONObject? = null): JSONObject {
        require(token.isNotBlank()) { "جلسة الدخول غير صالحة؛ سجل الدخول مجدداً" }
        val base = serverUrl.trim().trimEnd('/')
        val parsed = runCatching { URL(base) }.getOrElse { throw IllegalArgumentException("عنوان الخادم غير صالح", it) }
        require(parsed.protocol.equals("https", ignoreCase = true) && !parsed.host.isNullOrBlank()) {
            "الاتصال الآمن مطلوب؛ استخدم عنوان خادم يبدأ بـ https://"
        }
        require(parsed.userInfo == null && parsed.query == null && parsed.ref == null) {
            "عنوان الخادم يجب أن يحتوي على الأصل فقط دون بيانات دخول أو معاملات"
        }
        val endpoint = URL(parsed, path)
        val connection = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = 10_000
            readTimeout = 10_000
            instanceFollowRedirects = false
            setRequestProperty("Accept", "application/json")
            setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
        }
        try {
            if (body != null) connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
            val status = connection.responseCode
            if (status in 300..399) throw IOException("رفض تحويل الاتصال؛ تحقق من عنوان HTTPS للخادم")
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
            val json = runCatching { JSONObject(text) }.getOrNull()
            if (status !in 200..299 || json == null) {
                val message = json?.optString("error")?.takeIf { it.isNotBlank() }
                    ?: "تعذر الاتصال بخدمة الأصدقاء (HTTP $status)"
                throw IOException(message)
            }
            return json
        } finally {
            connection.disconnect()
        }
    }

    private fun JSONArray?.toFriendList(): List<NexoraFriend> {
        if (this == null) return emptyList()
        return buildList {
            for (index in 0 until length()) {
                val item = optJSONObject(index) ?: continue
                val id = item.optString("id")
                val username = item.optString("username")
                if (id.isNotBlank() && username.isNotBlank()) add(NexoraFriend(id, username))
            }
        }
    }

    private fun JSONArray?.toRequestList(): List<NexoraFriendRequest> {
        if (this == null) return emptyList()
        return buildList {
            for (index in 0 until length()) {
                val item = optJSONObject(index) ?: continue
                val id = item.optString("id")
                val accountId = item.optString("accountId")
                val username = item.optString("username")
                if (id.isNotBlank() && username.isNotBlank()) {
                    add(NexoraFriendRequest(id, accountId, username, item.optString("createdAt")))
                }
            }
        }
    }
}
