package dev.insight.app.ai

import android.content.Context
import android.util.Log
import com.google.mediapipe.tasks.genai.llminference.LlmInference
import com.google.mediapipe.tasks.genai.llminference.LlmInferenceSession
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

sealed interface LlmState {
    data object NotLoaded : LlmState
    data object Loading : LlmState
    data class Ready(val modelPath: String) : LlmState
    data class Error(val message: String) : LlmState
}

/**
 * Thin wrapper over MediaPipe LLM Inference (LiteRT). Loads Gemma 3n / Gemma 3 / Phi .task or
 * .litertlm files from the app's model directory and runs fully on-device.
 */
class LlmEngine(private val context: Context) {
    private var llm: LlmInference? = null
    private val mutex = Mutex()
    private val _state = MutableStateFlow<LlmState>(LlmState.NotLoaded)
    val state: StateFlow<LlmState> = _state
    val isReady: Boolean get() = _state.value is LlmState.Ready

    suspend fun load(modelPath: String) = withContext(Dispatchers.IO) {
        mutex.withLock {
            if ((_state.value as? LlmState.Ready)?.modelPath == modelPath) return@withLock
            unloadLocked()
            _state.value = LlmState.Loading
            try {
                val opts = LlmInference.LlmInferenceOptions.builder()
                    .setModelPath(modelPath)
                    .setMaxTokens(2048)
                    .setMaxTopK(64)
                    .build()
                llm = LlmInference.createFromOptions(context, opts)
                _state.value = LlmState.Ready(modelPath)
            } catch (t: Throwable) {
                Log.e(TAG, "LLM load failed", t)
                _state.value = LlmState.Error(t.message ?: t.toString())
            }
        }
    }

    suspend fun unload() = withContext(Dispatchers.IO) { mutex.withLock { unloadLocked() } }

    private fun unloadLocked() {
        try { llm?.close() } catch (_: Throwable) {}
        llm = null
        _state.value = LlmState.NotLoaded
    }

    /** One fresh session per request so prompts never bleed into each other. */
    suspend fun generate(prompt: String, temperature: Float = 0.2f): String = withContext(Dispatchers.IO) {
        mutex.withLock {
            val engine = llm ?: throw IllegalStateException("No LLM loaded")
            val sessOpts = LlmInferenceSession.LlmInferenceSessionOptions.builder()
                .setTemperature(temperature)
                .setTopK(40)
                .setTopP(0.95f)
                .build()
            LlmInferenceSession.createFromOptions(engine, sessOpts).use { session ->
                session.addQueryChunk(prompt)
                session.generateResponse()
            }
        }
    }

    companion object { private const val TAG = "LlmEngine" }
}
