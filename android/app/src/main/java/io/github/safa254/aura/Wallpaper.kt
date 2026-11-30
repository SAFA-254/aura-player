package io.github.safa254.aura

import android.app.WallpaperManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Shader
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/**
 * Обои под музыку: на экран блокировки и/или рабочий стол ставим обложку текущего трека
 * поверх её же размытой версии. Настройки: {on, target: "lock" | "home" | "both"}.
 */
object Wallpaper {
    private val io = Executors.newSingleThreadExecutor()
    @Volatile private var lastUrl = ""

    private fun prefs(ctx: Context) = ctx.getSharedPreferences("aura", Context.MODE_PRIVATE)

    fun get(ctx: Context): JSONObject =
        prefs(ctx).getString("wall", null)?.let { try { JSONObject(it) } catch (_: Exception) { null } }
            ?: JSONObject().put("on", false).put("target", "lock")

    fun set(ctx: Context, json: String) {
        prefs(ctx).edit().putString("wall", json).apply()
        lastUrl = "" // применить сразу к текущему треку
    }

    /** Сменился трек — обновить обои (в фоне, не чаще одного раза на обложку). */
    fun update(ctx: Context, url: String?) {
        if (url.isNullOrEmpty() || url == lastUrl) return
        val cfg = get(ctx)
        if (!cfg.optBoolean("on")) return
        lastUrl = url
        val app = ctx.applicationContext
        io.execute {
            try {
                val cover = (URL(url).openConnection() as HttpURLConnection).run {
                    connectTimeout = 10_000; readTimeout = 10_000
                    inputStream.use { BitmapFactory.decodeStream(it) }
                } ?: return@execute
                val wm = WallpaperManager.getInstance(app)
                val dm = app.resources.displayMetrics
                val w = dm.widthPixels.coerceAtMost(1440)
                val h = dm.heightPixels.coerceAtMost(3200)
                val flags = when (cfg.optString("target")) {
                    "home" -> WallpaperManager.FLAG_SYSTEM
                    "both" -> WallpaperManager.FLAG_SYSTEM or WallpaperManager.FLAG_LOCK
                    else -> WallpaperManager.FLAG_LOCK
                }
                wm.setBitmap(compose(cover, w, h), null, true, flags)
            } catch (_: Exception) {
                lastUrl = ""
            }
        }
    }

    // Размытая обложка на весь экран, затемнение и сама обложка по центру со скруглением и тенью
    private fun compose(cover: Bitmap, w: Int, h: Int): Bitmap {
        val out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val c = Canvas(out)
        val tiny = Bitmap.createScaledBitmap(cover, 24, 24, true)
        val soft = Bitmap.createScaledBitmap(Bitmap.createScaledBitmap(tiny, 8, 8, true), 48, 48, true)
        val p = Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG)
        val side = maxOf(w, h).toFloat()
        c.drawBitmap(soft, null, RectF((w - side) / 2, (h - side) / 2, (w + side) / 2, (h + side) / 2), p)
        c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), Paint().apply {
            shader = LinearGradient(0f, 0f, 0f, h.toFloat(), Color.argb(70, 0, 0, 0), Color.argb(170, 0, 0, 0), Shader.TileMode.CLAMP)
        })
        val size = w * 0.72f
        val left = (w - size) / 2
        val top = h * 0.48f - size / 2
        val rect = RectF(left, top, left + size, top + size)
        c.drawRoundRect(RectF(rect).apply { offset(0f, size * 0.05f) }, size * 0.06f, size * 0.06f,
            Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.argb(110, 0, 0, 0); maskFilter = android.graphics.BlurMaskFilter(size * 0.08f, android.graphics.BlurMaskFilter.Blur.NORMAL) })
        val save = c.save()
        c.clipPath(android.graphics.Path().apply { addRoundRect(rect, size * 0.06f, size * 0.06f, android.graphics.Path.Direction.CW) })
        c.drawBitmap(cover, null, rect, p)
        c.restoreToCount(save)
        return out
    }
}
