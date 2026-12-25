package com.nexora.world

import android.app.Activity
import android.app.AlertDialog
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast

/** In-world friends panel; network work is kept off the Android UI thread. */
object NexoraFriendsUi {
    fun createButton(activity: Activity, serverUrl: () -> String, token: () -> String?): Button =
        Button(activity).apply {
            text = "الأصدقاء"
            textSize = 10f
            minHeight = 0
            minimumHeight = 0
            minWidth = 0
            minimumWidth = 0
            setPadding(7, 2, 7, 2)
            setOnClickListener { show(activity, serverUrl, token) }
        }

    private fun show(activity: Activity, serverUrl: () -> String, token: () -> String?) {
        val accessToken = token()?.takeIf { it.isNotBlank() }
        if (accessToken == null || serverUrl().isBlank()) {
            Toast.makeText(activity, "سجّل الدخول أولاً لفتح الأصدقاء", Toast.LENGTH_SHORT).show()
            return
        }

        val content = LinearLayout(activity).apply { orientation = LinearLayout.VERTICAL; setPadding(18, 8, 18, 8) }
        val status = TextView(activity).apply { textSize = 12f; setPadding(4, 6, 4, 6) }
        val dialog = AlertDialog.Builder(activity)
            .setTitle("أصدقاء NEXORA")
            .setView(ScrollView(activity).apply { addView(content) })
            .setPositiveButton("إغلاق", null)
            .setNeutralButton("إضافة صديق", null)
            .setNegativeButton("تحديث", null)
            .create()

        lateinit var reload: () -> Unit

        fun render(snapshot: NexoraFriendsSnapshot) {
            if (activity.isFinishing) return
            content.removeAllViews()
            status.text = "تم تحديث القائمة"
            content.addView(status)
            content.addView(section(activity, "الأصدقاء (" + snapshot.friends.size + ")"))
            if (snapshot.friends.isEmpty()) content.addView(line(activity, "لم تضف أصدقاء بعد"))
            snapshot.friends.forEach { friend ->
                content.addView(profileRow(activity, friend.username) {
                    openProfile(activity, serverUrl, accessToken, friend.username)
                })
            }

            content.addView(section(activity, "الطلبات الواردة (" + snapshot.incoming.size + ")"))
            if (snapshot.incoming.isEmpty()) content.addView(line(activity, "لا توجد طلبات واردة"))
            snapshot.incoming.forEach { request ->
                val row = LinearLayout(activity).apply { orientation = LinearLayout.HORIZONTAL }
                row.addView(profileRow(activity, request.username) {
                    openProfile(activity, serverUrl, accessToken, request.username)
                }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                row.addView(Button(activity).apply {
                    text = "قبول"
                    setOnClickListener {
                        perform(activity, { NexoraFriendsApi.respond(serverUrl(), accessToken, request.id, true) }) { reload() }
                    }
                })
                row.addView(Button(activity).apply {
                    text = "رفض"
                    setOnClickListener {
                        perform(activity, { NexoraFriendsApi.respond(serverUrl(), accessToken, request.id, false) }) { reload() }
                    }
                })
                content.addView(row)
            }

            content.addView(section(activity, "الطلبات المرسلة (" + snapshot.outgoing.size + ")"))
            if (snapshot.outgoing.isEmpty()) content.addView(line(activity, "لا توجد طلبات معلقة"))
            snapshot.outgoing.forEach { request ->
                content.addView(profileRow(activity, request.username) {
                    openProfile(activity, serverUrl, accessToken, request.username)
                })
            }
        }

        reload = {
            status.text = "جارٍ تحميل الأصدقاء والطلبات..."
            if (content.indexOfChild(status) < 0) content.addView(status, 0)
            perform(activity, { NexoraFriendsApi.list(serverUrl(), accessToken) }, onError = { error ->
                status.text = error.localizedMessage ?: "تعذر تحميل قائمة الأصدقاء"
                if (content.indexOfChild(status) < 0) content.addView(status, 0)
            }) { result ->
                if (result is NexoraFriendsSnapshot) render(result)
            }
        }

        dialog.setOnShowListener {
            dialog.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener {
                val input = EditText(activity).apply { hint = "اسم اللاعب"; setSingleLine(true) }
                AlertDialog.Builder(activity)
                    .setTitle("إضافة صديق")
                    .setView(input)
                    .setPositiveButton("إرسال") { _, _ ->
                        perform(activity, { NexoraFriendsApi.sendRequest(serverUrl(), accessToken, input.text.toString()) }) {
                            Toast.makeText(activity, "تم إرسال الطلب", Toast.LENGTH_SHORT).show()
                            reload()
                        }
                    }
                    .setNegativeButton("إلغاء", null)
                    .show()
            }
            dialog.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener { reload() }
        }
        dialog.show()
        reload()
    }

    private fun openProfile(activity: Activity, serverUrl: () -> String, token: String, username: String) {
        Toast.makeText(activity, "جارٍ تحميل ملف @$username", Toast.LENGTH_SHORT).show()
        Thread {
            try {
                val profile = NexoraProfileApi.byUsername(serverUrl(), token, username)
                activity.runOnUiThread {
                    if (activity.isFinishing) return@runOnUiThread
                    val details = LinearLayout(activity).apply {
                        orientation = LinearLayout.VERTICAL
                        setPadding(22, 12, 22, 8)
                        addView(NexoraAvatarPreview(activity), LinearLayout.LayoutParams(
                            ViewGroup.LayoutParams.MATCH_PARENT, (220 * activity.resources.displayMetrics.density).toInt()
                        ))
                        addView(TextView(activity).apply {
                            text = "الاسم الظاهر: " + profile.displayName + "  (@" + profile.username + ")"
                            textSize = 16f
                            setPadding(0, 10, 0, 6)
                        })
                        addView(TextView(activity).apply {
                            text = "النبذة: " + profile.bio.ifBlank { "لم يضف نبذة بعد" }
                            textSize = 14f
                            setPadding(0, 6, 0, 6)
                        })
                        addView(TextView(activity).apply {
                            text = "مظهر الشخصية: " + (profile.avatarKey ?: "الافتراضي")
                            textSize = 12f
                        })
                    }
                    AlertDialog.Builder(activity)
                        .setTitle("ملف اللاعب")
                        .setView(ScrollView(activity).apply { addView(details) })
                        .setPositiveButton("حسناً", null)
                        .show()
                }
            } catch (error: Exception) {
                activity.runOnUiThread {
                    if (!activity.isFinishing) Toast.makeText(
                        activity, error.localizedMessage ?: "تعذر تحميل ملف اللاعب", Toast.LENGTH_LONG
                    ).show()
                }
            }
        }.start()
    }

    private fun profileRow(activity: Activity, username: String, onClick: () -> Unit) =
        TextView(activity).apply {
            text = "●  $username   ›"
            textSize = 14f
            setPadding(8, 10, 8, 10)
            setTextColor(0xFF172B40.toInt())
            isClickable = true
            setOnClickListener { onClick() }
        }

    private fun perform(
        activity: Activity,
        operation: () -> Any?,
        onError: ((Exception) -> Unit)? = null,
        onSuccess: (Any?) -> Unit
    ) {
        Thread {
            try {
                val result = operation()
                activity.runOnUiThread { if (!activity.isFinishing) onSuccess(result) }
            } catch (error: Exception) {
                activity.runOnUiThread {
                    if (!activity.isFinishing) {
                        if (onError != null) onError(error) else Toast.makeText(
                            activity, error.localizedMessage ?: "تعذر تنفيذ طلب الأصدقاء", Toast.LENGTH_LONG
                        ).show()
                    }
                }
            }
        }.start()
    }

    private fun section(activity: Activity, title: String) = TextView(activity).apply {
        text = title
        textSize = 15f
        setPadding(0, 14, 0, 5)
        setTextColor(0xFF1E4268.toInt())
    }

    private fun line(activity: Activity, value: String) = TextView(activity).apply {
        text = value
        textSize = 14f
        setPadding(4, 7, 4, 7)
        setTextColor(0xFF172B40.toInt())
    }
}
