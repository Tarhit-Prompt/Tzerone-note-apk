package com.tzerone.notes

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.util.Base64
import android.webkit.JavascriptInterface
import android.widget.Toast

/** Exposed to the page as `TZNative`. Saves exported notes (PDF / TXT) into Downloads. */
class NativeBridge(private val context: Context) {

    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun saveFile(filename: String, mime: String, base64: String) {
        try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val safeName = filename.replace(Regex("[\\\\/:*?\"<>|]+"), " ").trim().ifEmpty { "Untitled" }
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                put(MediaStore.Downloads.MIME_TYPE, mime.ifEmpty { "application/octet-stream" })
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                if (Build.VERSION.SDK_INT >= 29) put(MediaStore.Downloads.IS_PENDING, 1)
            }
            val resolver = context.contentResolver
            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create file")
            resolver.openOutputStream(uri)?.use { it.write(bytes) }
            values.clear()
            values.put(MediaStore.Downloads.IS_PENDING, 0)
            resolver.update(uri, values, null, null)
            toast("Saved to Downloads: $safeName")
        } catch (e: Exception) {
            toast("Download failed")
        }
    }

    private fun toast(msg: String) =
        main.post { Toast.makeText(context, msg, Toast.LENGTH_SHORT).show() }
}
