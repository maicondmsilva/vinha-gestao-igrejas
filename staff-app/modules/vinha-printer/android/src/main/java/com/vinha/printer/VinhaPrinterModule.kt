package com.vinha.printer

import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Typeface
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/** Serviço serial padrão das impressoras térmicas Bluetooth. */
private val SERIAL: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

/**
 * Impressora térmica: lista as pareadas, transforma o desenho da etiqueta em pontos e envia os bytes.
 * O desenho e a linguagem de cada impressora ficam no aplicativo (shared/kids-label.ts).
 */
class VinhaPrinterModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun adapter(): BluetoothAdapter {
    val manager = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    val adapter = manager?.adapter ?: throw CodedException("BT_UNAVAILABLE", "Este aparelho não tem Bluetooth.", null)
    if (!adapter.isEnabled) throw CodedException("BT_OFF", "O Bluetooth está desligado.", null)
    return adapter
  }

  private fun <T> guarded(run: () -> T): T =
    try {
      run()
    } catch (e: SecurityException) {
      throw CodedException("BT_PERMISSION", "Permita o acesso a dispositivos próximos.", e)
    }

  @SuppressLint("MissingPermission")
  override fun definition() = ModuleDefinition {
    Name("VinhaPrinter")

    AsyncFunction("paired") {
      guarded {
        adapter().bondedDevices.map { mapOf("name" to (it.name ?: "Impressora"), "address" to it.address) }
      }
    }

    AsyncFunction("render") { width: Int, height: Int, ops: String ->
      render(width, height, JSONArray(ops))
    }

    AsyncFunction("write") { address: String, data: String ->
      guarded {
        val bytes = Base64.decode(data, Base64.DEFAULT)
        val device = adapter().getRemoteDevice(address)
        var socket = device.createRfcommSocketToServiceRecord(SERIAL)
        try {
          try {
            socket.connect()
          } catch (first: IOException) {
            // Parte das impressoras só aceita a ligação simples.
            runCatching { socket.close() }
            socket = device.createInsecureRfcommSocketToServiceRecord(SERIAL)
            socket.connect()
          }
          val out = socket.outputStream
          var at = 0
          while (at < bytes.size) {
            val size = minOf(1024, bytes.size - at)
            out.write(bytes, at, size)
            at += size
          }
          out.flush()
          // Fechar cedo demais corta o fim da etiqueta em impressoras lentas.
          Thread.sleep((400L + bytes.size / 16).coerceAtMost(4000L))
        } catch (e: IOException) {
          throw CodedException("BT_CONNECT", "Não foi possível falar com a impressora.", e)
        } finally {
          runCatching { socket.close() }
        }
      }
      true
    }
  }

  private fun render(width: Int, height: Int, ops: JSONArray): Map<String, String> {
    if (width !in 8..1000 || height !in 8..2000 || width % 8 != 0) throw CodedException("BAD_SIZE", "Tamanho de etiqueta inválido.", null)
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    try {
      val canvas = Canvas(bitmap)
      canvas.drawColor(Color.WHITE)
      for (i in 0 until ops.length()) draw(canvas, ops.getJSONObject(i))
      val pixels = IntArray(width * height)
      bitmap.getPixels(pixels, 0, width, 0, 0, width, height)
      val raster = ByteArray(width / 8 * height)
      for (p in pixels.indices) {
        val dark = (Color.red(pixels[p]) + Color.green(pixels[p]) + Color.blue(pixels[p])) < 384
        if (dark) raster[p / 8] = (raster[p / 8].toInt() or (0x80 shr (p % 8))).toByte()
      }
      val png = ByteArrayOutputStream()
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, png)
      return mapOf(
        "raster" to Base64.encodeToString(raster, Base64.NO_WRAP),
        "png" to Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP)
      )
    } finally {
      bitmap.recycle()
    }
  }

  private fun draw(canvas: Canvas, op: JSONObject) {
    val x = op.getDouble("x").toFloat()
    val y = op.getDouble("y").toFloat()
    val paint = Paint().apply { color = if (op.optBoolean("white")) Color.WHITE else Color.BLACK }
    when (op.getString("k")) {
      "box" -> canvas.drawRect(x, y, x + op.getDouble("w").toFloat(), y + op.getDouble("h").toFloat(), paint)
      "qr" -> {
        val rows = op.getJSONArray("rows")
        val cell = op.getDouble("cell").toFloat()
        for (r in 0 until rows.length()) {
          val row = rows.getString(r)
          for (c in row.indices) {
            if (row[c] == '1') canvas.drawRect(x + c * cell, y + r * cell, x + (c + 1) * cell, y + (r + 1) * cell, paint)
          }
        }
      }
      "text" -> {
        val max = op.getDouble("w").toFloat()
        val text = op.getString("t")
        paint.isAntiAlias = true
        paint.typeface = if (op.optBoolean("bold")) Typeface.DEFAULT_BOLD else Typeface.DEFAULT
        var size = op.getDouble("s").toFloat()
        val least = op.optDouble("min", size.toDouble()).toFloat()
        paint.textSize = size
        // Nome comprido diminui até caber; se ainda passar, corta com reticências.
        while (size > least && paint.measureText(text) > max) {
          size -= 1f
          paint.textSize = size
        }
        var shown = text
        if (paint.measureText(shown) > max) {
          while (shown.isNotEmpty() && paint.measureText("$shown…") > max) shown = shown.dropLast(1)
          shown = shown.trimEnd() + "…"
        }
        val left = when (op.optString("align")) {
          "center" -> x + (max - paint.measureText(shown)) / 2
          "right" -> x + max - paint.measureText(shown)
          else -> x
        }
        canvas.drawText(shown, left, y - paint.fontMetrics.ascent, paint)
      }
    }
  }
}
