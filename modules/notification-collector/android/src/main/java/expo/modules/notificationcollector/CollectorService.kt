package expo.modules.notificationcollector

import android.app.Notification
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Parcelable
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import android.util.Log
import org.json.JSONObject

/**
 * 폰에 알림이 올 때마다 안드로이드가 불러 주는 서비스(사용자가 '알림 읽기 허용'을 켜야 동작).
 * 허용 목록에 있는 앱만 제목·대화방·본문(앞 textLimit자)을 폰 안에 기록하고,
 * 그 밖의 앱은 내용 없이 앱 이름과 횟수만 센다. 서버로 보내는 일은 하지 않는다(JS가 판단).
 */
class CollectorService : NotificationListenerService() {

  override fun onNotificationPosted(sbn: StatusBarNotification?) {
    try {
      if (sbn == null) return
      val ctx = applicationContext
      val cfg = CollectorStore.config(ctx)
      if (!cfg.optBoolean("enabled", false)) return
      val pkg = sbn.packageName ?: return
      if (pkg == ctx.packageName) return // 이 앱 자신의 알림(일정 알림)은 제외
      val n = sbn.notification ?: return
      // 묶음 요약·진행 중(음악·다운로드 등) 알림은 내용이 없거나 반복이라 제외
      if ((n.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return
      if ((n.flags and Notification.FLAG_ONGOING_EVENT) != 0) return

      val at = if (sbn.postTime > 0) sbn.postTime else System.currentTimeMillis()
      val allowed = cfg.optJSONArray("packages")
      var ok = false
      if (allowed != null) for (i in 0 until allowed.length()) if (allowed.optString(i) == pkg) { ok = true; break }
      val label = appLabel(pkg)
      if (!ok) { CollectorStore.noteSeen(ctx, pkg, label, at); return }

      val ex = n.extras ?: Bundle()
      val title = cs(ex, Notification.EXTRA_TITLE)
      val convTitle = cs(ex, Notification.EXTRA_CONVERSATION_TITLE)
      val subText = cs(ex, Notification.EXTRA_SUB_TEXT)
      val isGroupFlag = ex.getBoolean(Notification.EXTRA_IS_GROUP_CONVERSATION, false)
      var sender = ""
      var text = ""
      // 메시지 앱(MessagingStyle): 마지막 메시지가 이번에 온 것
      val msgs: Array<Parcelable>? = try {
        @Suppress("DEPRECATION") ex.getParcelableArray(Notification.EXTRA_MESSAGES)
      } catch (e: Exception) { null }
      if (msgs != null && msgs.isNotEmpty()) {
        val last = msgs.last()
        if (last is Bundle) {
          text = last.getCharSequence("text")?.toString() ?: ""
          sender = last.getCharSequence("sender")?.toString() ?: ""
          if (sender.isEmpty() && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            try {
              @Suppress("DEPRECATION")
              val person = last.getParcelable<android.app.Person>("sender_person")
              sender = person?.name?.toString() ?: ""
            } catch (e: Exception) { }
          }
        }
      }
      if (text.isEmpty()) text = cs(ex, Notification.EXTRA_BIG_TEXT).ifEmpty { cs(ex, Notification.EXTRA_TEXT) }
      if (text.isEmpty() && title.isEmpty()) return

      val room = convTitle.ifEmpty { if (subText.isNotEmpty() && subText != title) subText else "" }
      val isGroup = isGroupFlag || (convTitle.isNotEmpty() && convTitle != title)
      if (sender.isEmpty()) sender = title
      val limit = cfg.optInt("textLimit", 50).coerceIn(10, 2000)

      val rec = JSONObject()
      rec.put("at", at)
      rec.put("pkg", pkg)
      rec.put("app", label)
      rec.put("title", title.take(80))
      rec.put("sender", sender.take(80))
      rec.put("room", room.take(80))
      rec.put("isGroup", isGroup)
      rec.put("text", text.take(limit))
      rec.put("len", text.length)
      CollectorStore.append(ctx, rec)
    } catch (e: Exception) {
      Log.w("NotifyCollector", "알림 기록 실패: ${e.message}")
    }
  }

  private fun cs(b: Bundle, key: String): String = try { b.getCharSequence(key)?.toString()?.trim() ?: "" } catch (e: Exception) { "" }

  private fun appLabel(pkg: String): String = try {
    val pm = packageManager
    pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString()
  } catch (e: PackageManager.NameNotFoundException) { pkg } catch (e: Exception) { pkg }
}
