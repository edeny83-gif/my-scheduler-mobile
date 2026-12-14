package expo.modules.notificationcollector

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** JS(src/services/collector.js)에서 쓰는 알림 수집 기능 */
class NotificationCollectorModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("NotificationCollector")

    /** '알림 읽기 허용'이 켜져 있는지 */
    Function("hasAccess") {
      val flat = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners") ?: ""
      val me = ComponentName(context, CollectorService::class.java)
      flat.split(":").any { ComponentName.unflattenFromString(it) == me }
    }

    /** 배터리 절전 예외(백그라운드 제한 없음)인지 */
    Function("isIgnoringBattery") {
      val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      pm.isIgnoringBatteryOptimizations(context.packageName)
    }

    Function("setConfig") { json: String -> CollectorStore.setConfig(context, json) }
    Function("readRecords") { afterSeq: Double -> CollectorStore.read(context, afterSeq.toLong()) }
    Function("readSeen") { CollectorStore.seen(context) }
    Function("clearRecords") { CollectorStore.clear(context) }

    /** 설정 > 알림 읽기 허용 화면 */
    Function("openAccessSettings") { open(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)) }
    /** 앱 정보 화면(오른쪽 위 메뉴 → '제한된 설정 허용') */
    Function("openAppDetails") {
      open(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + context.packageName)))
    }
    /** 배터리 최적화 예외 목록 */
    Function("openBatterySettings") { open(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) }
  }

  private fun open(intent: Intent): Boolean = try {
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    context.startActivity(intent)
    true
  } catch (e: Exception) {
    try {
      context.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); false
    } catch (e2: Exception) { false }
  }
}
