package dev.insight.app.ai

import android.content.Context
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.text.textembedder.TextEmbedder
import dev.insight.app.data.Vectors
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * On-device sentence embeddings via MediaPipe Text Embedder. The Universal Sentence Encoder
 * (6 MB) ships in assets so semantic search works out of the box; embeddings are L2-normalised
 * so cosine similarity is a dot product.
 */
class Embedder(private val context: Context) {
    @Volatile private var embedder: TextEmbedder? = null

    private fun get(): TextEmbedder = embedder ?: synchronized(this) {
        embedder ?: TextEmbedder.createFromOptions(
            context,
            TextEmbedder.TextEmbedderOptions.builder()
                .setBaseOptions(BaseOptions.builder().setModelAssetPath(MODEL_ASSET).build())
                .setL2Normalize(true)
                .build(),
        ).also { embedder = it }
    }

    suspend fun embed(text: String): FloatArray = withContext(Dispatchers.Default) {
        val clipped = text.take(MAX_CHARS)
        val res = get().embed(clipped)
        Vectors.normalize(res.embeddingResult().embeddings()[0].floatEmbedding())
    }

    companion object {
        const val MODEL_ASSET = "universal_sentence_encoder.tflite"
        private const val MAX_CHARS = 2000
    }
}
