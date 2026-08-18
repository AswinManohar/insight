package dev.insight.app

import android.app.Application
import dev.insight.app.ai.Embedder
import dev.insight.app.ai.LlmEngine
import dev.insight.app.ai.ModelManager
import dev.insight.app.data.AppDatabase
import dev.insight.app.data.Repository
import dev.insight.app.ocr.OcrEngine
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Tiny manual DI container. */
class InsightApp : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val ocr by lazy { OcrEngine() }
    val embedder by lazy { Embedder(this) }
    val llm by lazy { LlmEngine(this) }
    val models by lazy { ModelManager(this) }
    val repo by lazy { Repository(this, AppDatabase.get(this), embedder, llm) }

    override fun onCreate() {
        super.onCreate()
        // Warm the LLM in the background if the user already installed one.
        models.activeModelPath?.let { path -> scope.launch { llm.load(path) } }
        // Warm the embedder (loads the 6MB USE model) so first save is snappy.
        scope.launch { runCatching { embedder.embed("warm up") } }
    }

    companion object {
        fun from(ctx: android.content.Context) = ctx.applicationContext as InsightApp
    }
}
