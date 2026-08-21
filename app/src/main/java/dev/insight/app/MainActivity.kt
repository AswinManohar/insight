package dev.insight.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import dev.insight.app.ui.capture.CaptureScreen
import dev.insight.app.ui.highlight.HighlightScreen
import dev.insight.app.ui.library.ClipDetailScreen
import dev.insight.app.ui.library.FolderScreen
import dev.insight.app.ui.library.LibraryScreen
import dev.insight.app.ui.models.ModelsScreen
import dev.insight.app.ui.theme.InsightTheme

object Routes {
    const val LIBRARY = "library"
    const val CAPTURE = "capture"
    const val HIGHLIGHT = "highlight"
    const val CLIP = "clip/{id}"
    const val MODELS = "models"
    const val FOLDER = "folder/{id}"
    fun clip(id: Long) = "clip/$id"
    fun folder(id: Long) = "folder/$id"
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val openClipId = intent?.getLongExtra("openClipId", -1L) ?: -1L
        setContent { InsightTheme { AppNav(openClipId) } }
    }
}

@Composable
private fun AppNav(openClipId: Long = -1L) {
    val nav = rememberNavController()
    LaunchedEffect(openClipId) { if (openClipId > 0) nav.navigate(Routes.clip(openClipId)) }
    NavHost(navController = nav, startDestination = Routes.LIBRARY) {
        composable(Routes.LIBRARY) {
            LibraryScreen(
                onCapture = { nav.navigate(Routes.CAPTURE) },
                onOpenClip = { nav.navigate(Routes.clip(it)) },
                onOpenModels = { nav.navigate(Routes.MODELS) },
                onOpenFolder = { nav.navigate(Routes.folder(it)) },
            )
        }
        composable(Routes.CAPTURE) {
            CaptureScreen(
                onBack = { nav.popBackStack() },
                onCaptured = { nav.navigate(Routes.HIGHLIGHT) },
            )
        }
        composable(Routes.HIGHLIGHT) {
            HighlightScreen(
                onBack = { nav.popBackStack() },
                onSaved = { nav.popBackStack(Routes.LIBRARY, inclusive = false) },
            )
        }
        composable(Routes.CLIP, arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
            ClipDetailScreen(
                clipId = entry.arguments!!.getLong("id"),
                onBack = { nav.popBackStack() },
                onOpenClip = { nav.navigate(Routes.clip(it)) },
                onOpenFolder = { nav.navigate(Routes.folder(it)) },
            )
        }
        composable(Routes.MODELS) { ModelsScreen(onBack = { nav.popBackStack() }) }
        composable(Routes.FOLDER, arguments = listOf(navArgument("id") { type = NavType.LongType })) { entry ->
            FolderScreen(
                folderId = entry.arguments!!.getLong("id"),
                onBack = { nav.popBackStack() },
                onOpenClip = { nav.navigate(Routes.clip(it)) },
            )
        }
    }
}
