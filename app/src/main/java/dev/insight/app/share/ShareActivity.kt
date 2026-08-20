package dev.insight.app.share

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import dev.insight.app.InsightApp
import dev.insight.app.data.SourceEntity
import dev.insight.app.ui.share.QuickSaveSheet
import dev.insight.app.ui.theme.InsightTheme

class ShareActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = InsightApp.from(this)

        val rawText = when (intent.action) {
            Intent.ACTION_PROCESS_TEXT -> intent.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT)?.toString()
            else -> intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString() ?: intent.getStringExtra(Intent.EXTRA_TEXT)
        }?.take(50_000)
        val subject = intent.getStringExtra(Intent.EXTRA_SUBJECT) ?: intent.getStringExtra(Intent.EXTRA_TITLE)
        val senderPackage = if (intent.action == Intent.ACTION_PROCESS_TEXT) callingPackage else referrer?.host
        val senderLabel = senderPackage?.let { pkg ->
            try { packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString() }
            catch (_: PackageManager.NameNotFoundException) { null }
        }
        val capture = ShareParser.parse(rawText, subject, senderLabel)
        // origin for source-hint memory: url domain if we have one, else sender package
        val origin = capture.url?.substringAfter("://")?.substringBefore('/')?.removePrefix("www.") ?: senderPackage

        setContent {
            var hint by remember { mutableStateOf<SourceEntity?>(null) }
            InsightTheme {
                LaunchedEffect(Unit) {
                    hint = origin?.let { app.repo.sourceHint(it) }
                }
                QuickSaveSheet(capture = capture, hint = hint, origin = origin, onDone = {
                    setResult(Activity.RESULT_OK); finish()
                })
            }
        }
    }
}
