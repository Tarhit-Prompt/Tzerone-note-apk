package com.tzerone.notes

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest

/**
 * The web app loads Firebase (gstatic) and jsPDF (cdnjs / jsdelivr / unpkg) from CDNs.
 * Those URLs are version-pinned, so they are cached on disk after the first successful
 * load. That makes the app start and export PDFs fully offline afterwards, exactly like
 * the web app does with its browser cache — only more reliably.
 */
class CdnCache(context: Context) {

    private val dir = File(context.cacheDir, "cdn").apply { mkdirs() }

    private val hosts = setOf(
        "www.gstatic.com",
        "cdnjs.cloudflare.com",
        "cdn.jsdelivr.net",
        "unpkg.com"
    )

    fun handles(request: WebResourceRequest): Boolean =
        request.method == "GET" && request.url.scheme == "https" && request.url.host in hosts

    fun load(request: WebResourceRequest): WebResourceResponse? {
        val url = request.url.toString()
        val key = sha256(url)
        val body = File(dir, "$key.bin")
        val meta = File(dir, "$key.meta")

        if (body.exists() && meta.exists()) {
            runCatching {
                val (mime, enc) = meta.readText().split("\n").let { it[0] to it.getOrElse(1) { "" } }
                return build(mime, enc.ifEmpty { null }, body.readBytes())
            }
        }

        return try {
            val conn = (URL(url).openConnection() as HttpURLConnection).apply {
                connectTimeout = 15000
                readTimeout = 30000
                instanceFollowRedirects = true
                setRequestProperty("User-Agent", request.requestHeaders["User-Agent"] ?: "Mozilla/5.0")
            }
            if (conn.responseCode != 200) { conn.disconnect(); return null }
            val bytes = conn.inputStream.use { it.readBytes() }
            val ct = conn.contentType ?: guessMime(url)
            val mime = ct.substringBefore(';').trim().ifEmpty { guessMime(url) }
            val enc = Regex("charset=([^;]+)", RegexOption.IGNORE_CASE).find(ct)?.groupValues?.get(1)?.trim()
            conn.disconnect()
            runCatching {
                body.writeBytes(bytes)
                meta.writeText(mime + "\n" + (enc ?: ""))
            }
            build(mime, enc, bytes)
        } catch (_: Exception) {
            null // offline and not cached yet -> let the WebView report the normal failure
        }
    }

    private fun build(mime: String, enc: String?, bytes: ByteArray) =
        WebResourceResponse(mime, enc ?: "utf-8", 200, "OK",
            mapOf("Access-Control-Allow-Origin" to "*", "Cache-Control" to "max-age=31536000"),
            ByteArrayInputStream(bytes))

    private fun guessMime(url: String) =
        if (url.substringBefore('?').endsWith(".js") || url.contains(".js")) "text/javascript" else "application/octet-stream"

    private fun sha256(s: String) =
        MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
}
