package expo.modules.notificationcollector

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * 알림 수집 기록을 폰 안에만 보관한다(앱 전용 폴더, 다른 앱은 읽을 수 없음).
 * - config: JS 설정 화면이 넣어 주는 값 { enabled, packages[], textLimit }
 * - records.jsonl: 허용 목록 앱의 알림 한 줄씩(최근 MAX_RECORDS개만)
 * - seen: 허용 목록에 없는 앱은 내용 없이 "어떤 앱이 몇 번 알림을 보냈는지"만 기록 → 앱 고르기에 씀
 */
object CollectorStore {
  private const val PREFS = "myscheduler.notifyCollector"
  private const val MAX_RECORDS = 1000
  private val lock = Any()

  private fun dir(ctx: Context) = File(ctx.filesDir, "notify_collector").apply { mkdirs() }
  private fun recordsFile(ctx: Context) = File(dir(ctx), "records.jsonl")
  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  fun setConfig(ctx: Context, json: String) {
    JSONObject(json) // 형식 확인(틀리면 예외)
    prefs(ctx).edit().putString("config", json).apply()
  }

  fun config(ctx: Context): JSONObject =
    try { JSONObject(prefs(ctx).getString("config", null) ?: "{}") } catch (e: Exception) { JSONObject() }

  fun append(ctx: Context, rec: JSONObject) = synchronized(lock) {
    val p = prefs(ctx)
    val seq = p.getLong("seq", 0) + 1
    p.edit().putLong("seq", seq).apply()
    rec.put("seq", seq)
    val f = recordsFile(ctx)
    f.appendText(rec.toString() + "\n")
    // 너무 길어지면 앞쪽(오래된 것)을 잘라 낸다
    if (seq % 100 == 0L) {
      val lines = f.readLines().filter { it.isNotBlank() }
      if (lines.size > MAX_RECORDS) f.writeText(lines.takeLast(MAX_RECORDS).joinToString("\n", postfix = "\n"))
    }
  }

  fun read(ctx: Context, afterSeq: Long): String = synchronized(lock) {
    val f = recordsFile(ctx)
    val out = JSONArray()
    if (f.exists()) {
      for (line in f.readLines()) {
        if (line.isBlank()) continue
        try {
          val o = JSONObject(line)
          if (o.optLong("seq") > afterSeq) out.put(o)
        } catch (e: Exception) { /* 깨진 줄은 건너뜀 */ }
      }
    }
    out.toString()
  }

  fun noteSeen(ctx: Context, pkg: String, label: String, at: Long) = synchronized(lock) {
    val p = prefs(ctx)
    val seen = try { JSONObject(p.getString("seen", null) ?: "{}") } catch (e: Exception) { JSONObject() }
    val o = seen.optJSONObject(pkg) ?: JSONObject()
    o.put("label", label)
    o.put("count", o.optInt("count") + 1)
    o.put("last", at)
    seen.put(pkg, o)
    p.edit().putString("seen", seen.toString()).apply()
  }

  fun seen(ctx: Context): String = prefs(ctx).getString("seen", null) ?: "{}"

  /** 수집한 기록 전체 삭제(설정은 남김) */
  fun clear(ctx: Context) = synchronized(lock) {
    recordsFile(ctx).delete()
    prefs(ctx).edit().remove("seen").apply()
  }
}
