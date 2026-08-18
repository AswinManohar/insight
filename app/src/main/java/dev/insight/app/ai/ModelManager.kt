package dev.insight.app.ai

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.withContext
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** A known on-device LLM the user can install. Any .task/.litertlm file works, these are presets. */
data class ModelPreset(
    val id: String,
    val name: String,
    val description: String,
    val fileName: String,
    val url: String,
    val approxGb: Double,
    val gated: Boolean,
)

object ModelPresets {
    val LLMS = listOf(
        ModelPreset(
            id = "gemma-3n-e4b", name = "Gemma 3n E4B (best quality)",
            description = "Google's flagship on-device model. ~4B effective params, int4. Needs a 2024+ flagship phone (8 GB RAM).",
            fileName = "gemma-3n-E4B-it-int4.litertlm",
            url = "https://huggingface.co/google/gemma-3n-E4B-it-litert-lm/resolve/main/gemma-3n-E4B-it-int4.litertlm",
            approxGb = 4.4, gated = true,
        ),
        ModelPreset(
            id = "gemma-3n-e2b", name = "Gemma 3n E2B (recommended)",
            description = "Same family, ~2B effective params. Great quality/speed balance for most phones (6 GB RAM+).",
            fileName = "gemma-3n-E2B-it-int4.litertlm",
            url = "https://huggingface.co/google/gemma-3n-E2B-it-litert-lm/resolve/main/gemma-3n-E2B-it-int4.litertlm",
            approxGb = 3.1, gated = true,
        ),
        ModelPreset(
            id = "gemma-3-1b", name = "Gemma 3 1B (fastest)",
            description = "Tiny and quick; tags/summary are fine, book recognition weaker.",
            fileName = "gemma3-1b-it-int4.task",
            url = "https://huggingface.co/litert-community/Gemma3-1B-IT/resolve/main/gemma3-1b-it-int4.task",
            approxGb = 0.55, gated = true,
        ),
        ModelPreset(
            id = "phi-4-mini", name = "Phi-4 mini (3.8B, q8)",
            description = "Microsoft Phi-class model. Strong reasoning, larger download.",
            fileName = "Phi-4-mini-instruct_multi-prefill-seq_q8_ekv1280.task",
            url = "https://huggingface.co/litert-community/Phi-4-mini-instruct/resolve/main/Phi-4-mini-instruct_multi-prefill-seq_q8_ekv1280.task",
            approxGb = 3.9, gated = false,
        ),
    )
}

sealed interface DownloadState {
    data object Idle : DownloadState
    data class Running(val presetId: String, val downloaded: Long, val total: Long) : DownloadState {
        val fraction: Float get() = if (total > 0) downloaded.toFloat() / total else 0f
    }
    data class Failed(val presetId: String, val message: String) : DownloadState
}

/**
 * Stores LLM model files under filesDir/models. Users can either download a preset in-app
 * (Hugging Face token needed for gated Gemma models) or push a file with adb:
 *   adb push model.litertlm /sdcard/Download/ && (import via the Models screen)
 */
class ModelManager(private val context: Context) {
    val dir: File = File(context.filesDir, "models").apply { mkdirs() }
    private val prefs = context.getSharedPreferences("models", Context.MODE_PRIVATE)

    val download = MutableStateFlow<DownloadState>(DownloadState.Idle)
    private val _installed = MutableStateFlow(listInstalled())
    val installed: StateFlow<List<File>> = _installed

    var activeModelPath: String?
        get() = prefs.getString("active", null)?.takeIf { File(it).exists() }
        set(v) { prefs.edit().putString("active", v).apply() }

    var hfToken: String
        get() = prefs.getString("hf_token", "") ?: ""
        set(v) { prefs.edit().putString("hf_token", v).apply() }

    fun listInstalled(): List<File> =
        dir.listFiles { f -> f.isFile && (f.name.endsWith(".task") || f.name.endsWith(".litertlm") || f.name.endsWith(".bin")) }
            ?.sortedBy { it.name } ?: emptyList()

    fun refresh() { _installed.value = listInstalled() }

    fun delete(file: File) {
        if (activeModelPath == file.absolutePath) activeModelPath = null
        file.delete(); refresh()
    }

    /** Copy an arbitrary model file (e.g. picked from Downloads) into the models dir. */
    suspend fun import(name: String, open: () -> java.io.InputStream) = withContext(Dispatchers.IO) {
        val target = File(dir, name.substringAfterLast('/'))
        open().use { input -> target.outputStream().use { input.copyTo(it) } }
        refresh()
        activeModelPath = target.absolutePath
    }

    suspend fun downloadPreset(preset: ModelPreset) = withContext(Dispatchers.IO) {
        val target = File(dir, preset.fileName)
        val tmp = File(dir, preset.fileName + ".part")
        try {
            val existing = if (tmp.exists()) tmp.length() else 0L
            val conn = (URL(preset.url).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = true
                connectTimeout = 20_000
                readTimeout = 60_000
                if (hfToken.isNotBlank()) setRequestProperty("Authorization", "Bearer $hfToken")
                if (existing > 0) setRequestProperty("Range", "bytes=$existing-")
            }
            val code = conn.responseCode
            if (code == 401 || code == 403) {
                throw IllegalStateException("Access denied (HTTP $code). This model is gated: accept the licence on huggingface.co and paste a HF access token.")
            }
            if (code !in 200..299) throw IllegalStateException("HTTP $code")
            val resume = code == 206
            val total = conn.contentLengthLong.let { if (resume) it + existing else it }
            var done = if (resume) existing else 0L
            download.value = DownloadState.Running(preset.id, done, total)
            conn.inputStream.use { input ->
                java.io.FileOutputStream(tmp, resume).use { out ->
                    val buf = ByteArray(1 shl 16)
                    var lastEmit = 0L
                    while (true) {
                        val n = input.read(buf); if (n < 0) break
                        out.write(buf, 0, n); done += n
                        if (done - lastEmit > (4L shl 20)) {
                            download.value = DownloadState.Running(preset.id, done, total); lastEmit = done
                        }
                    }
                }
            }
            tmp.renameTo(target)
            activeModelPath = target.absolutePath
            refresh()
            download.value = DownloadState.Idle
        } catch (t: Throwable) {
            download.value = DownloadState.Failed(preset.id, t.message ?: t.toString())
        }
    }
}
