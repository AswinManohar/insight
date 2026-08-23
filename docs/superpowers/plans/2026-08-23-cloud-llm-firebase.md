# Cloud LLM via Firebase + Export/Import Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the on-device MediaPipe LLM with Gemini via Firebase AI Logic (anonymous auth, daily quota, App Check), and let users export their library (Markdown/JSON) and import JSON.

**Architecture:** `Repository` keeps its `analyze` / `analyzeShared` / `ask` signatures but talks to an `LlmGateway` interface instead of `LlmEngine`. `CloudLlm` implements it on top of Firebase AI Logic (Gemini Developer API), reading model/temperature/quota from Remote Config (`LlmSettings`), counting calls per anonymous UID per local day in DataStore (`QuotaGate` over pure `QuotaRules`), and falling back to `Heuristics` whenever offline / over quota / on error. Export/import are pure functions over entity lists (`MarkdownExporter`, `JsonExporter`, `ImportPlanner`) driven from a new `SettingsScreen` via the Storage Access Framework.

**Tech Stack:** Kotlin, Jetpack Compose (Material3), Room, kotlinx.serialization, Firebase BoM (`firebase-ai`, `firebase-auth`, `firebase-config`, `firebase-appcheck-playintegrity` / `-debug`), Preferences DataStore, `kotlinx-coroutines-play-services`.

**Spec:** `docs/superpowers/specs/2026-08-21-cloud-llm-firebase-design.md`

**Base branch:** `feature/folders` (contains PR #1 share-capture and PR #2 folders). Create `feature/cloud-llm` from it: `git checkout -b feature/cloud-llm feature/folders`.

## Global Constraints

- Android `minSdk 26`, `targetSdk 35`, `compileSdk 35`, JVM 17, Kotlin 2.0.21, AGP 8.9.1. Build: `./gradlew :app:assembleDebug`; unit tests: `./gradlew :app:testDebugUnitTest`.
- Dependencies only via `gradle/libs.versions.toml` aliases; manual DI in `InsightApp` (no Hilt/Koin).
- Remote Config keys and in-app defaults, exactly: `llm_daily_quota=30`, `llm_model=gemini-2.5-flash`, `llm_temperature=0.2`.
- `analyze` / `analyzeShared` call Gemini in JSON mode (`responseMimeType = "application/json"`); `ask` is plain text. All LLM output still goes through `Prompts.parseAnalysis`.
- Every **successful** Gemini call increments the quota; failures do not. No network / quota exhausted / Gemini error / safety block / malformed JSON → heuristics, never a crash. Save never blocks.
- Anonymous sign-in happens silently; if it fails the app works with heuristics and retries on the next call.
- Privacy line (verbatim, used in README/Settings/onboarding): "Only the highlighted passage (plus page context for book recognition) is sent to Google's Gemini to organise it; your library stays on your phone."
- Export formats: Markdown grouped by folder then source, each clip a blockquote with tags/note/date; JSON with sources, clips, folders, memberships — **no embeddings**. Import = merge; duplicate clips detected by exact text; sources matched by (kind, author/title), folders by name.
- `google-services.json` lives in `app/` and is **git-ignored**. The build fails without it — follow "Firebase project setup" in the spec once per machine.
- No subscriptions, no Google-account linking, no server-side quota, no multi-device sync (v1.1).
- Commit after every task, author AswinManohar <aswinbio@gmail.com>, **no** Claude co-author trailer.
- On-device LLM code (`LlmEngine`, `ModelManager`, `ModelsScreen`, MediaPipe `tasks-genai`) is deleted, not kept behind a flag; `Embedder` (MediaPipe `tasks-text` + USE tflite) stays.

---

### Task 1: Gradle + Firebase wiring, drop MediaPipe GenAI

**Files:**
- Modify: `gradle/libs.versions.toml`
- Modify: `build.gradle.kts` (root)
- Modify: `app/build.gradle.kts`
- Modify: `.gitignore`
- Modify: `app/src/main/AndroidManifest.xml`

**Interfaces:**
- Produces: Gradle aliases used by later tasks — `libs.firebase.bom`, `libs.firebase.ai`, `libs.firebase.auth`, `libs.firebase.config`, `libs.firebase.appcheck.playintegrity`, `libs.firebase.appcheck.debug`, `libs.datastore.preferences`, `libs.kotlinx.coroutines.play.services`; `BuildConfig` enabled; `ACCESS_NETWORK_STATE` permission.

- [ ] **Step 1: Add versions, libraries and the google-services plugin to the catalog**

In `gradle/libs.versions.toml`, `[versions]` — keep `mediapipe` (`mediapipe-text` still powers `Embedder`) and add:

```toml
firebaseBom = "33.16.0"
googleServices = "4.4.3"
datastore = "1.1.7"
coroutinesPlayServices = "1.9.0"
```

`[libraries]` — keep `mediapipe-genai` for now (it is removed in Task 6 together with `LlmEngine`, so the module keeps compiling in between), add:

```toml
firebase-bom = { group = "com.google.firebase", name = "firebase-bom", version.ref = "firebaseBom" }
firebase-ai = { group = "com.google.firebase", name = "firebase-ai" }
firebase-auth = { group = "com.google.firebase", name = "firebase-auth" }
firebase-config = { group = "com.google.firebase", name = "firebase-config" }
firebase-appcheck-playintegrity = { group = "com.google.firebase", name = "firebase-appcheck-playintegrity" }
firebase-appcheck-debug = { group = "com.google.firebase", name = "firebase-appcheck-debug" }
datastore-preferences = { group = "androidx.datastore", name = "datastore-preferences", version.ref = "datastore" }
kotlinx-coroutines-play-services = { group = "org.jetbrains.kotlinx", name = "kotlinx-coroutines-play-services", version.ref = "coroutinesPlayServices" }
```

`[plugins]` — add:

```toml
google-services = { id = "com.google.gms.google-services", version.ref = "googleServices" }
```

- [ ] **Step 2: Apply the plugin**

Root `build.gradle.kts`:

```kotlin
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.kotlin.android) apply false
    alias(libs.plugins.kotlin.compose) apply false
    alias(libs.plugins.ksp) apply false
    alias(libs.plugins.kotlin.serialization) apply false
    alias(libs.plugins.google.services) apply false
}
```

`app/build.gradle.kts` plugins block — append `alias(libs.plugins.google.services)`.

- [ ] **Step 3: Update `app/build.gradle.kts` android {} and dependencies**

In `defaultConfig` delete the two lines:

```kotlin
        // On-device LLM / TFLite native libs are 64-bit only.
        ndk { abiFilters += listOf("arm64-v8a", "x86_64") }
```

Change `buildFeatures { compose = true }` to `buildFeatures { compose = true; buildConfig = true }` (needed for `BuildConfig.DEBUG`... actually `BuildConfig.DEBUG` is not needed — Task 4 uses per-build-type source sets; still enable buildConfig so `BuildConfig.VERSION_NAME` can go into the JSON export header in Task 8).

Leave `packaging { jniLibs.useLegacyPackaging = true }` and `androidResources { noCompress += "tflite" }` — both serve the embedder.

Dependencies: keep `implementation(libs.mediapipe.genai)` until Task 6; add:

```kotlin
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.ai)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.config)
    implementation(libs.firebase.appcheck.playintegrity)
    debugImplementation(libs.firebase.appcheck.debug)
    implementation(libs.datastore.preferences)
    implementation(libs.kotlinx.coroutines.play.services)
```

Keep `implementation(libs.mediapipe.text)`.

- [ ] **Step 4: Git-ignore the Firebase config and declare the network permission**

Append to `.gitignore`:

```
app/google-services.json
```

In `AndroidManifest.xml` replace

```xml
    <!-- Only used to download optional LLM model files chosen by the user. -->
    <uses-permission android:name="android.permission.INTERNET" />
```

with

```xml
    <!-- Gemini via Firebase AI Logic (passage + page context only), anonymous auth, Remote Config. -->
    <uses-permission android:name="android.permission.INTERNET" />
    <!-- Lets the app skip the cloud call and organise locally when offline. -->
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
```

- [ ] **Step 5: Put a `google-services.json` in `app/` and sync**

Download it from the Firebase console (project with Android app `dev.insight.app`, see spec "Firebase project setup"). Then run: `./gradlew :app:assembleDebug`
Expected: BUILD SUCCESSFUL (the on-device LLM still compiles; it is removed in Task 6).

- [ ] **Step 6: Commit**

```bash
git add gradle/libs.versions.toml build.gradle.kts app/build.gradle.kts .gitignore app/src/main/AndroidManifest.xml
git commit -m "build: Firebase AI Logic/Auth/Remote Config/App Check + DataStore; drop 64-bit-only abiFilters"
```

---

### Task 2: `LlmGateway` interface, `LlmSettings` defaults, status label

**Files:**
- Create: `app/src/main/java/dev/insight/app/ai/LlmGateway.kt`
- Create: `app/src/main/java/dev/insight/app/ai/LlmSettings.kt`
- Test: `app/src/test/java/dev/insight/app/LlmSettingsTest.kt`
- Test: `app/src/test/java/dev/insight/app/LlmStatusTest.kt`

**Interfaces:**
- Produces (used by Tasks 5, 6, 7):

```kotlin
sealed interface LlmState {
    data object Ready : LlmState
    data object Offline : LlmState
    data class QuotaExhausted(val resetsAt: Long) : LlmState   // epoch millis, local midnight
    data class Error(val message: String) : LlmState
}
class LlmUnavailable(val state: LlmState) : Exception(...)
data class LlmUsage(val used: Int, val limit: Int)
interface LlmGateway {
    val isReady: Boolean
    val state: StateFlow<LlmState>
    val usage: StateFlow<LlmUsage>
    suspend fun generate(prompt: String, json: Boolean = false, temperature: Float? = null): String
}
fun llmStatusLabel(analyzing: Boolean, source: String?, state: LlmState): String
data class LlmSettings(val model: String, val dailyQuota: Int, val temperature: Float)
object LlmSettingsDefaults { const val MODEL; const val DAILY_QUOTA; const val TEMPERATURE; const val KEY_MODEL; KEY_QUOTA; KEY_TEMPERATURE; fun from(model: String?, dailyQuota: Long?, temperature: Double?): LlmSettings; val asRemoteConfigDefaults: Map<String, Any> }
```

- [ ] **Step 1: Write the failing tests**

`app/src/test/java/dev/insight/app/LlmSettingsTest.kt`:

```kotlin
package dev.insight.app

import dev.insight.app.ai.LlmSettings
import dev.insight.app.ai.LlmSettingsDefaults
import org.junit.Assert.assertEquals
import org.junit.Test

class LlmSettingsTest {
    @Test fun defaultsWhenNothingRemote() {
        val s = LlmSettingsDefaults.from(model = null, dailyQuota = null, temperature = null)
        assertEquals(LlmSettings("gemini-2.5-flash", 30, 0.2f), s)
    }

    @Test fun usesRemoteValues() {
        val s = LlmSettingsDefaults.from(model = "gemini-2.5-pro", dailyQuota = 100L, temperature = 0.7)
        assertEquals(LlmSettings("gemini-2.5-pro", 100, 0.7f), s)
    }

    @Test fun rejectsBlankModelAndNonPositiveQuota() {
        val s = LlmSettingsDefaults.from(model = "  ", dailyQuota = 0L, temperature = -1.0)
        assertEquals("gemini-2.5-flash", s.model)
        assertEquals(30, s.dailyQuota)
        assertEquals(0.2f, s.temperature, 1e-6f)
    }

    @Test fun remoteConfigDefaultsMapCarriesSpecKeys() {
        val m = LlmSettingsDefaults.asRemoteConfigDefaults
        assertEquals("gemini-2.5-flash", m["llm_model"])
        assertEquals(30L, m["llm_daily_quota"])
        assertEquals(0.2, m["llm_temperature"])
    }
}
```

`app/src/test/java/dev/insight/app/LlmStatusTest.kt`:

```kotlin
package dev.insight.app

import dev.insight.app.ai.LlmState
import dev.insight.app.ai.llmStatusLabel
import org.junit.Assert.assertEquals
import org.junit.Test

class LlmStatusTest {
    @Test fun analysingWithGemini() = assertEquals("Organising with Gemini…", llmStatusLabel(true, null, LlmState.Ready))
    @Test fun analysingLocally() = assertEquals("Organising…", llmStatusLabel(true, null, LlmState.Offline))
    @Test fun organisedByLlm() = assertEquals("Organised", llmStatusLabel(false, "llm", LlmState.Ready))
    @Test fun offlineFallback() = assertEquals("Offline — organised locally", llmStatusLabel(false, "heuristic", LlmState.Offline))
    @Test fun quotaFallback() = assertEquals(
        "Daily limit reached — organised locally (resets at midnight)",
        llmStatusLabel(false, "heuristic", LlmState.QuotaExhausted(0L)),
    )
    @Test fun errorFallback() = assertEquals("Organised locally", llmStatusLabel(false, "heuristic", LlmState.Error("boom")))
}
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.LlmSettingsTest' --tests 'dev.insight.app.LlmStatusTest'`
Expected: compilation failure — `LlmSettingsDefaults`, `llmStatusLabel` unresolved.

- [ ] **Step 3: Write `LlmGateway.kt`**

```kotlin
package dev.insight.app.ai

import kotlinx.coroutines.flow.StateFlow

/** Whether the cloud LLM can be used right now, and if not, why. */
sealed interface LlmState {
    data object Ready : LlmState
    data object Offline : LlmState
    /** [resetsAt] is epoch millis of the next local midnight. */
    data class QuotaExhausted(val resetsAt: Long) : LlmState
    data class Error(val message: String) : LlmState
}

/** Thrown by [LlmGateway.generate] when the gateway is not usable; callers fall back to heuristics. */
class LlmUnavailable(val state: LlmState) : Exception("LLM unavailable: $state")

data class LlmUsage(val used: Int, val limit: Int)

/** The seam between [dev.insight.app.data.Repository] and whatever produces text. */
interface LlmGateway {
    /** Network is up and quota remains. Cheap; safe to call from the UI. */
    val isReady: Boolean
    val state: StateFlow<LlmState>
    val usage: StateFlow<LlmUsage>

    /**
     * Run one prompt. [json] requests JSON-mode output (for [Prompts.parseAnalysis]);
     * [temperature] null means "use the configured default".
     *
     * @throws LlmUnavailable when offline or over quota
     * @throws Exception on provider errors (safety block, network, malformed response)
     */
    suspend fun generate(prompt: String, json: Boolean = false, temperature: Float? = null): String
}

/** Status line shown in both save sheets. [source] is `Analysis.source` ("llm" | "heuristic"), null while analysing. */
fun llmStatusLabel(analyzing: Boolean, source: String?, state: LlmState): String = when {
    analyzing && state is LlmState.Ready -> "Organising with Gemini…"
    analyzing -> "Organising…"
    source == "llm" -> "Organised"
    state is LlmState.Offline -> "Offline — organised locally"
    state is LlmState.QuotaExhausted -> "Daily limit reached — organised locally (resets at midnight)"
    else -> "Organised locally"
}
```

- [ ] **Step 4: Write `LlmSettings.kt`**

```kotlin
package dev.insight.app.ai

/** Remote-Config-driven knobs for the cloud LLM, with in-app defaults. */
data class LlmSettings(val model: String, val dailyQuota: Int, val temperature: Float)

object LlmSettingsDefaults {
    const val KEY_MODEL = "llm_model"
    const val KEY_QUOTA = "llm_daily_quota"
    const val KEY_TEMPERATURE = "llm_temperature"

    const val MODEL = "gemini-2.5-flash"
    const val DAILY_QUOTA = 30
    const val TEMPERATURE = 0.2f

    val DEFAULT = LlmSettings(MODEL, DAILY_QUOTA, TEMPERATURE)

    /** Map shape expected by `FirebaseRemoteConfig.setDefaultsAsync`. */
    val asRemoteConfigDefaults: Map<String, Any> = mapOf(
        KEY_MODEL to MODEL,
        KEY_QUOTA to DAILY_QUOTA.toLong(),
        KEY_TEMPERATURE to TEMPERATURE.toDouble(),
    )

    /** Sanitises raw Remote Config values; anything blank / non-positive falls back to the default. */
    fun from(model: String?, dailyQuota: Long?, temperature: Double?): LlmSettings = LlmSettings(
        model = model?.trim()?.takeIf { it.isNotEmpty() } ?: MODEL,
        dailyQuota = dailyQuota?.takeIf { it > 0 }?.toInt() ?: DAILY_QUOTA,
        temperature = temperature?.takeIf { it in 0.0..2.0 }?.toFloat() ?: TEMPERATURE,
    )
}
```

- [ ] **Step 5: Run the two test classes**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.LlmSettingsTest' --tests 'dev.insight.app.LlmStatusTest'`
Expected: PASS (10 tests).

- [ ] **Step 6: Commit**

```bash
git add app/src/main/java/dev/insight/app/ai/LlmGateway.kt app/src/main/java/dev/insight/app/ai/LlmSettings.kt app/src/test/java/dev/insight/app/LlmSettingsTest.kt app/src/test/java/dev/insight/app/LlmStatusTest.kt
git commit -m "feat: LlmGateway interface, LlmSettings defaults, save-sheet status label"
```

---

### Task 3: Quota — pure `QuotaRules` + DataStore `QuotaGate`

**Files:**
- Create: `app/src/main/java/dev/insight/app/ai/Quota.kt`
- Test: `app/src/test/java/dev/insight/app/QuotaRulesTest.kt`

**Interfaces:**
- Produces:

```kotlin
data class QuotaUsage(val uid: String, val day: String /* ISO-8601 local date */, val used: Int)
object QuotaRules {
    fun current(stored: QuotaUsage?, uid: String, today: LocalDate): QuotaUsage
    fun remaining(usage: QuotaUsage, limit: Int): Int
    fun nextMidnightMillis(today: LocalDate, zone: ZoneId): Long
}
class QuotaGate(context: Context) {
    val usage: Flow<QuotaUsage?>
    suspend fun current(uid: String): QuotaUsage
    suspend fun consume(uid: String): QuotaUsage
}
```

- [ ] **Step 1: Write the failing tests**

```kotlin
package dev.insight.app

import dev.insight.app.ai.QuotaRules
import dev.insight.app.ai.QuotaUsage
import java.time.LocalDate
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Test

class QuotaRulesTest {
    private val today = LocalDate.of(2026, 8, 23)

    @Test fun freshWhenNothingStored() {
        assertEquals(QuotaUsage("u1", "2026-08-23", 0), QuotaRules.current(null, "u1", today))
    }

    @Test fun keepsCountSameUidSameDay() {
        val stored = QuotaUsage("u1", "2026-08-23", 12)
        assertEquals(stored, QuotaRules.current(stored, "u1", today))
    }

    @Test fun resetsOnDayRollover() {
        val stored = QuotaUsage("u1", "2026-08-22", 30)
        assertEquals(QuotaUsage("u1", "2026-08-23", 0), QuotaRules.current(stored, "u1", today))
    }

    @Test fun resetsWhenUidChanges() {
        val stored = QuotaUsage("u1", "2026-08-23", 30)
        assertEquals(QuotaUsage("u2", "2026-08-23", 0), QuotaRules.current(stored, "u2", today))
    }

    @Test fun remainingNeverNegative() {
        assertEquals(18, QuotaRules.remaining(QuotaUsage("u", "2026-08-23", 12), 30))
        assertEquals(0, QuotaRules.remaining(QuotaUsage("u", "2026-08-23", 31), 30))
    }

    @Test fun nextMidnightIsStartOfTomorrow() {
        val millis = QuotaRules.nextMidnightMillis(today, ZoneOffset.UTC)
        assertEquals(LocalDate.of(2026, 8, 24).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(), millis)
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.QuotaRulesTest'`
Expected: compile error, `QuotaRules` unresolved.

- [ ] **Step 3: Write `Quota.kt`**

```kotlin
package dev.insight.app.ai

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import java.time.LocalDate
import java.time.ZoneId
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

/** Calls made today by one anonymous UID. [day] is an ISO local date, e.g. "2026-08-23". */
data class QuotaUsage(val uid: String, val day: String, val used: Int)

/** Pure day-rollover / UID-change rules so they can be unit-tested off-device. */
object QuotaRules {
    fun current(stored: QuotaUsage?, uid: String, today: LocalDate): QuotaUsage {
        val day = today.toString()
        return if (stored != null && stored.uid == uid && stored.day == day) stored else QuotaUsage(uid, day, 0)
    }

    fun remaining(usage: QuotaUsage, limit: Int): Int = (limit - usage.used).coerceAtLeast(0)

    fun nextMidnightMillis(today: LocalDate, zone: ZoneId): Long =
        today.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli()
}

private val Context.quotaStore: DataStore<Preferences> by preferencesDataStore(name = "llm_quota")

/** Persists [QuotaUsage] in Preferences DataStore. Reinstall wipes it (accepted for v1). */
class QuotaGate(private val context: Context, private val zone: ZoneId = ZoneId.systemDefault()) {
    private val keyUid = stringPreferencesKey("uid")
    private val keyDay = stringPreferencesKey("day")
    private val keyUsed = intPreferencesKey("used")

    val usage: Flow<QuotaUsage?> = context.quotaStore.data.map { p ->
        val uid = p[keyUid] ?: return@map null
        QuotaUsage(uid, p[keyDay] ?: "", p[keyUsed] ?: 0)
    }

    suspend fun current(uid: String): QuotaUsage =
        QuotaRules.current(usage.first(), uid, LocalDate.now(zone))

    /** Records one successful call and returns the new usage. */
    suspend fun consume(uid: String): QuotaUsage {
        var result: QuotaUsage? = null
        context.quotaStore.edit { p ->
            val stored = p[keyUid]?.let { QuotaUsage(it, p[keyDay] ?: "", p[keyUsed] ?: 0) }
            val now = QuotaRules.current(stored, uid, LocalDate.now(zone))
            val next = now.copy(used = now.used + 1)
            p[keyUid] = next.uid; p[keyDay] = next.day; p[keyUsed] = next.used
            result = next
        }
        return result!!
    }

    fun resetsAt(): Long = QuotaRules.nextMidnightMillis(LocalDate.now(zone), zone)
}
```

- [ ] **Step 4: Run tests**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.QuotaRulesTest'`
Expected: PASS (6 tests).

- [ ] **Step 5: Commit**

```bash
git add app/src/main/java/dev/insight/app/ai/Quota.kt app/src/test/java/dev/insight/app/QuotaRulesTest.kt
git commit -m "feat: daily quota rules + DataStore gate"
```

---

### Task 4: `FirebaseSession` (anonymous auth, Remote Config, App Check)

**Files:**
- Create: `app/src/main/java/dev/insight/app/ai/FirebaseSession.kt`
- Create: `app/src/debug/java/dev/insight/app/ai/AppCheckInstaller.kt`
- Create: `app/src/release/java/dev/insight/app/ai/AppCheckInstaller.kt`

**Interfaces:**
- Produces (used by Task 5, 6):

```kotlin
object AppCheckInstaller { fun install() }
class FirebaseSession {
    suspend fun uid(): String?                  // anonymous UID, signs in if needed; null if it fails
    suspend fun settings(): LlmSettings         // Remote Config (fetchAndActivate, defaults applied), cached
}
```

No unit tests: these wrap Firebase singletons. Verified manually (Task 11 checklist).

- [ ] **Step 1: Debug App Check installer**

`app/src/debug/java/dev/insight/app/ai/AppCheckInstaller.kt`:

```kotlin
package dev.insight.app.ai

import com.google.firebase.Firebase
import com.google.firebase.appcheck.appCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory

/** Debug builds use the debug provider; print the token from logcat and register it in the Firebase console. */
object AppCheckInstaller {
    fun install() {
        Firebase.appCheck.installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance())
    }
}
```

- [ ] **Step 2: Release App Check installer**

`app/src/release/java/dev/insight/app/ai/AppCheckInstaller.kt`:

```kotlin
package dev.insight.app.ai

import com.google.firebase.Firebase
import com.google.firebase.appcheck.appCheck
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory

object AppCheckInstaller {
    fun install() {
        Firebase.appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance())
    }
}
```

- [ ] **Step 3: `FirebaseSession.kt`**

```kotlin
package dev.insight.app.ai

import android.util.Log
import com.google.firebase.Firebase
import com.google.firebase.auth.auth
import com.google.firebase.remoteconfig.remoteConfig
import com.google.firebase.remoteconfig.remoteConfigSettings
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await

/**
 * Anonymous identity + Remote Config. Sign-in is silent; when it fails (no network) callers
 * get null and simply try again on the next call.
 */
class FirebaseSession {
    private val authMutex = Mutex()
    @Volatile private var cachedSettings: LlmSettings? = null
    private val configMutex = Mutex()

    suspend fun uid(): String? {
        Firebase.auth.currentUser?.uid?.let { return it }
        return authMutex.withLock {
            Firebase.auth.currentUser?.uid ?: try {
                Firebase.auth.signInAnonymously().await().user?.uid
            } catch (t: Throwable) {
                Log.w(TAG, "anonymous sign-in failed", t); null
            }
        }
    }

    /** Fetches once per process (fetch interval 1h), falls back to in-app defaults. */
    suspend fun settings(): LlmSettings {
        cachedSettings?.let { return it }
        return configMutex.withLock {
            cachedSettings ?: run {
                val rc = Firebase.remoteConfig
                try {
                    rc.setConfigSettingsAsync(remoteConfigSettings { minimumFetchIntervalInSeconds = 3600 }).await()
                    rc.setDefaultsAsync(LlmSettingsDefaults.asRemoteConfigDefaults).await()
                    rc.fetchAndActivate().await()
                } catch (t: Throwable) {
                    Log.w(TAG, "remote config fetch failed; using defaults", t)
                }
                LlmSettingsDefaults.from(
                    model = runCatching { rc.getString(LlmSettingsDefaults.KEY_MODEL) }.getOrNull(),
                    dailyQuota = runCatching { rc.getLong(LlmSettingsDefaults.KEY_QUOTA) }.getOrNull(),
                    temperature = runCatching { rc.getDouble(LlmSettingsDefaults.KEY_TEMPERATURE) }.getOrNull(),
                ).also { cachedSettings = it }
            }
        }
    }

    companion object { private const val TAG = "FirebaseSession" }
}
```

- [ ] **Step 4: Commit**

```bash
git add app/src/main/java/dev/insight/app/ai/FirebaseSession.kt app/src/debug/java/dev/insight/app/ai/AppCheckInstaller.kt app/src/release/java/dev/insight/app/ai/AppCheckInstaller.kt
git commit -m "feat: FirebaseSession (anonymous auth + remote config) and App Check installers"
```

---

### Task 5: `CloudLlm` — Gemini via Firebase AI Logic

**Files:**
- Create: `app/src/main/java/dev/insight/app/ai/CloudLlm.kt`

**Interfaces:**
- Consumes: `LlmGateway`, `LlmState`, `LlmUnavailable`, `LlmUsage` (Task 2); `QuotaGate`, `QuotaRules` (Task 3); `FirebaseSession` (Task 4).
- Produces: `class CloudLlm(context: Context, session: FirebaseSession, quota: QuotaGate, scope: CoroutineScope) : LlmGateway` plus `suspend fun refresh()`.

No unit test (Android + Firebase bound); logic that can be pure already lives in `QuotaRules`/`LlmSettingsDefaults`.

- [ ] **Step 1: Write `CloudLlm.kt`**

```kotlin
package dev.insight.app.ai

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.util.Log
import com.google.firebase.Firebase
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.GenerativeBackend
import com.google.firebase.ai.type.generationConfig
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch

/**
 * Gemini through Firebase AI Logic (Gemini Developer API). Network + quota decide [state];
 * every successful call consumes one quota unit. App Check is attached by the SDK.
 */
class CloudLlm(
    context: Context,
    private val session: FirebaseSession,
    private val quota: QuotaGate,
    private val scope: CoroutineScope,
) : LlmGateway {
    private val cm = context.getSystemService(ConnectivityManager::class.java)
    private val _state = MutableStateFlow<LlmState>(LlmState.Offline)
    private val _usage = MutableStateFlow(LlmUsage(0, LlmSettingsDefaults.DAILY_QUOTA))
    override val state: StateFlow<LlmState> = _state
    override val usage: StateFlow<LlmUsage> = _usage
    override val isReady: Boolean get() = _state.value is LlmState.Ready

    init {
        cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { scope.launch { refresh() } }
            override fun onLost(network: Network) { _state.value = LlmState.Offline }
        })
        scope.launch { refresh() }
    }

    private fun online(): Boolean {
        val caps = cm.getNetworkCapabilities(cm.activeNetwork ?: return false) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    /** Recomputes [state]/[usage]; cheap enough to call after every generate. */
    suspend fun refresh() {
        if (!online()) { _state.value = LlmState.Offline; return }
        val settings = session.settings()
        val uid = session.uid()
        if (uid == null) { _state.value = LlmState.Error("Sign-in failed"); return }
        val u = quota.current(uid)
        _usage.value = LlmUsage(u.used, settings.dailyQuota)
        _state.value = if (QuotaRules.remaining(u, settings.dailyQuota) > 0) LlmState.Ready
            else LlmState.QuotaExhausted(quota.resetsAt())
    }

    override suspend fun generate(prompt: String, json: Boolean, temperature: Float?): String {
        if (!online()) { _state.value = LlmState.Offline; throw LlmUnavailable(LlmState.Offline) }
        val settings = session.settings()
        val uid = session.uid() ?: run {
            _state.value = LlmState.Error("Sign-in failed"); throw LlmUnavailable(_state.value)
        }
        val before = quota.current(uid)
        if (QuotaRules.remaining(before, settings.dailyQuota) <= 0) {
            val s = LlmState.QuotaExhausted(quota.resetsAt())
            _state.value = s; throw LlmUnavailable(s)
        }
        val model = Firebase.ai(backend = GenerativeBackend.googleAI()).generativeModel(
            modelName = settings.model,
            generationConfig = generationConfig {
                this.temperature = temperature ?: settings.temperature
                if (json) responseMimeType = "application/json"
            },
        )
        val text = try {
            model.generateContent(prompt).text ?: throw IllegalStateException("empty response")
        } catch (t: Throwable) {
            Log.w(TAG, "Gemini call failed", t)
            throw t
        }
        val after = quota.consume(uid)
        _usage.value = LlmUsage(after.used, settings.dailyQuota)
        _state.value = if (QuotaRules.remaining(after, settings.dailyQuota) > 0) LlmState.Ready
            else LlmState.QuotaExhausted(quota.resetsAt())
        return text
    }

    companion object { private const val TAG = "CloudLlm" }
}
```

- [ ] **Step 2: Commit**

```bash
git add app/src/main/java/dev/insight/app/ai/CloudLlm.kt
git commit -m "feat: CloudLlm — Gemini via Firebase AI Logic with quota + connectivity gating"
```

---

### Task 6: Wire `Repository`/`InsightApp` to `LlmGateway`, delete the on-device LLM, Settings route

**Files:**
- Modify: `app/src/main/java/dev/insight/app/data/Repository.kt`
- Modify: `app/src/main/java/dev/insight/app/InsightApp.kt`
- Modify: `app/src/main/java/dev/insight/app/MainActivity.kt`
- Modify: `app/src/main/java/dev/insight/app/ui/library/LibraryScreen.kt`
- Create: `app/src/main/java/dev/insight/app/ui/settings/SettingsScreen.kt` (skeleton; completed in Task 10)
- Delete: `app/src/main/java/dev/insight/app/ai/LlmEngine.kt`, `app/src/main/java/dev/insight/app/ai/ModelManager.kt`, `app/src/main/java/dev/insight/app/ui/models/ModelsScreen.kt`
- Modify: `gradle/libs.versions.toml`, `app/build.gradle.kts` (drop `mediapipe-genai`)

**Interfaces:**
- Consumes: `LlmGateway`, `LlmUnavailable`, `LlmState` (Task 2), `CloudLlm`, `FirebaseSession`, `QuotaGate`, `AppCheckInstaller`.
- Produces: `InsightApp.llm: CloudLlm`, `InsightApp.session`, `InsightApp.quota`; `Routes.SETTINGS = "settings"`; `LibraryScreen(onCapture, onOpenClip, onOpenSettings, onOpenFolder)`; `SettingsScreen(onBack: () -> Unit)`.

- [ ] **Step 1: Delete the on-device LLM files and dependency**

```bash
git rm app/src/main/java/dev/insight/app/ai/LlmEngine.kt app/src/main/java/dev/insight/app/ai/ModelManager.kt app/src/main/java/dev/insight/app/ui/models/ModelsScreen.kt
```

Remove the `mediapipe-genai = { … }` line from `gradle/libs.versions.toml` `[libraries]` (keep the `mediapipe` version and `mediapipe-text` — `Embedder` uses it) and `implementation(libs.mediapipe.genai)` from `app/build.gradle.kts`.

- [ ] **Step 2: `Repository.kt` — swap `LlmEngine` for `LlmGateway`**

Imports: replace `import dev.insight.app.ai.LlmEngine` with

```kotlin
import dev.insight.app.ai.LlmGateway
import dev.insight.app.ai.LlmState
import dev.insight.app.ai.LlmUnavailable
```

Constructor param: `private val llm: LlmGateway,`. Update the class KDoc first sentence to "The brain: persists highlights, asks the LLM gateway (Gemini, or heuristics when it is unavailable) for organisation, and does hybrid (semantic + keyword) retrieval. Storage and retrieval are offline."

`analyze` — replace the `if (llm.isReady) { … }` block with:

```kotlin
        if (llm.isReady) {
            try {
                val raw = llm.generate(
                    Prompts.analyze(passage, pageContext, known.map { it.title + (if (it.author.isNotBlank()) " — ${it.author}" else "") }),
                    json = true,
                )
                a = Prompts.parseAnalysis(raw)
                if (a == null) Log.w(TAG, "LLM returned unparsable output: $raw")
            } catch (e: LlmUnavailable) {
                Log.i(TAG, "LLM unavailable: ${e.state}")
            } catch (t: Throwable) {
                Log.e(TAG, "LLM analyze failed", t)
            }
        }
```

`analyzeShared` — replace the body's `if (llm.isReady)` block with:

```kotlin
        if (llm.isReady) {
            try {
                val raw = llm.generate(Prompts.analyzeShared(passage, sourceHintText), json = true)
                Prompts.parseAnalysis(raw)?.let { return it.copy(title = "", author = "") }
            } catch (e: LlmUnavailable) {
                Log.i(TAG, "LLM unavailable: ${e.state}")
            } catch (t: Throwable) { Log.e(TAG, "LLM analyzeShared failed", t) }
        }
```

`ask` — replace from `if (!llm.isReady) {` to the end of the function with:

```kotlin
        if (!llm.isReady) return fallbackAskMessage(llm.state.value) to hits.map { it.clip }
        val ctx = hits.map { h ->
            val meta = listOfNotNull(h.clip.sourceTitle, h.clip.sourceAuthor?.takeIf { it.isNotBlank() }).joinToString(", ").ifBlank { "unknown book" }
            meta to h.clip.clip.text.take(600)
        }
        val answer = try {
            llm.generate(Prompts.ask(question, ctx), json = false, temperature = 0.3f).trim()
        } catch (e: LlmUnavailable) {
            fallbackAskMessage(e.state)
        } catch (t: Throwable) {
            Log.e(TAG, "LLM ask failed", t)
            "AI answer unavailable right now. Here are the most relevant highlights:"
        }
        return answer to hits.map { it.clip }
    }

    private fun fallbackAskMessage(state: LlmState): String = when (state) {
        is LlmState.Offline -> "You're offline — here are the most relevant highlights:"
        is LlmState.QuotaExhausted -> "Daily AI limit reached (resets at midnight) — here are the most relevant highlights:"
        else -> "AI answers are unavailable right now — here are the most relevant highlights:"
    }
```

- [ ] **Step 3: `InsightApp.kt`**

```kotlin
package dev.insight.app

import android.app.Application
import dev.insight.app.ai.AppCheckInstaller
import dev.insight.app.ai.CloudLlm
import dev.insight.app.ai.Embedder
import dev.insight.app.ai.FirebaseSession
import dev.insight.app.ai.QuotaGate
import dev.insight.app.data.AppDatabase
import dev.insight.app.data.Repository
import dev.insight.app.ocr.OcrEngine
import java.io.File
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

/** Tiny manual DI container. */
class InsightApp : Application() {
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    val ocr by lazy { OcrEngine() }
    val embedder by lazy { Embedder(this) }
    val session by lazy { FirebaseSession() }
    val quota by lazy { QuotaGate(this) }
    val llm: CloudLlm by lazy { CloudLlm(this, session, quota, scope) }
    val repo by lazy { Repository(this, AppDatabase.get(this), embedder, llm) }

    override fun onCreate() {
        super.onCreate()
        AppCheckInstaller.install()
        // Silent anonymous sign-in + first Remote Config fetch; CloudLlm.refresh() runs via its init.
        scope.launch { session.uid(); llm.refresh() }
        // Warm the embedder (loads the 6MB USE model) so first save is snappy.
        scope.launch { runCatching { embedder.embed("warm up") } }
        // Older builds stored multi-GB on-device LLM files here; reclaim the space once.
        scope.launch { runCatching { File(filesDir, "models").deleteRecursively() } }
    }

    companion object {
        fun from(ctx: android.content.Context) = ctx.applicationContext as InsightApp
    }
}
```

- [ ] **Step 4: `MainActivity.kt` — route rename**

Replace `import dev.insight.app.ui.models.ModelsScreen` with `import dev.insight.app.ui.settings.SettingsScreen`. In `Routes`, replace `const val MODELS = "models"` with `const val SETTINGS = "settings"`. In `AppNav`: `onOpenModels = { nav.navigate(Routes.MODELS) }` → `onOpenSettings = { nav.navigate(Routes.SETTINGS) }`, and `composable(Routes.MODELS) { ModelsScreen(onBack = { nav.popBackStack() }) }` → `composable(Routes.SETTINGS) { SettingsScreen(onBack = { nav.popBackStack() }) }`.

- [ ] **Step 5: `LibraryScreen.kt`**

- Signature: `fun LibraryScreen(onCapture: () -> Unit, onOpenClip: (Long) -> Unit, onOpenSettings: () -> Unit, onOpenFolder: (Long) -> Unit)`.
- Delete `import dev.insight.app.ai.LlmState` and the line `val llmState by app.llm.state.collectAsState()`.
- In `TopAppBar.actions`, delete the `if (llmState is LlmState.Ready) Icon(...)` line and change the settings button to `IconButton(onClick = onOpenSettings) { Icon(Icons.Default.Settings, "Settings") }`.
- If `Icons.Default.AutoAwesome` is now unused in this file, remove its import (it is still used for the Ask leading icon — check with grep before removing).

- [ ] **Step 6: `SettingsScreen.kt` skeleton**

```kotlin
package dev.insight.app.ui.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.insight.app.InsightApp

const val PRIVACY_LINE = "Only the highlighted passage (plus page context for book recognition) is sent to Google's Gemini to organise it; your library stays on your phone."

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(onBack: () -> Unit) {
    val app = InsightApp.from(LocalContext.current)
    val usage by app.llm.usage.collectAsState()
    Scaffold(topBar = {
        TopAppBar(
            title = { Text("Settings") },
            navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
        )
    }) { pad ->
        Column(Modifier.fillMaxSize().padding(pad).padding(horizontal = 20.dp)) {
            Text("AI organisation", style = MaterialTheme.typography.titleMedium)
            Text("${usage.used} of ${usage.limit} AI calls used today", style = MaterialTheme.typography.bodyMedium)
            Text(PRIVACY_LINE, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
        }
    }
}
```

- [ ] **Step 7: Build and run all unit tests**

Run: `./gradlew :app:assembleDebug :app:testDebugUnitTest`
Expected: BUILD SUCCESSFUL; `LlmSettingsTest`, `LlmStatusTest`, `QuotaRulesTest`, `PromptsTest`, `SelectionTest`, `VectorsTest`, `FoldersTest`, `RepositoryMatchingTest`, `ShareParserTest` all pass. Fix any stray reference to `LlmEngine`/`ModelManager`/`LlmState.NotLoaded`/`Loading` the compiler reports (SaveSheet still compiles because `LlmState.Ready` exists; its copy is rewritten in Task 7).

- [ ] **Step 8: Commit**

```bash
git add -A app/src/main/java/dev/insight/app gradle/libs.versions.toml app/build.gradle.kts
git commit -m "feat: route Repository through LlmGateway/CloudLlm; remove on-device LLM (MediaPipe GenAI), models screen; Settings route"
```

---

### Task 7: Save-sheet status lines (SaveSheet + QuickSaveSheet)

**Files:**
- Modify: `app/src/main/java/dev/insight/app/ui/highlight/SaveSheet.kt`
- Modify: `app/src/main/java/dev/insight/app/ui/share/QuickSaveSheet.kt`

**Interfaces:**
- Consumes: `llmStatusLabel(analyzing, source, state)` and `LlmState` from Task 2; `app.llm.state`.

- [ ] **Step 1: `SaveSheet.kt`**

Replace `import dev.insight.app.ai.LlmState` with `import dev.insight.app.ai.llmStatusLabel`. Replace the status `Text(when { … })` call's `when` expression with:

```kotlin
                Text(
                    llmStatusLabel(analyzing, analysis?.source, llmState),
                    style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f),
                )
```

Change the `supportingText` for the title field from `"Model guess · …% confident"` to `"Gemini's guess · ${(a.confidence * 100).toInt()}% confident"` (the heuristic branch stays "Guessed from the page header — please check").

- [ ] **Step 2: `QuickSaveSheet.kt` — add the same status row above the kind chips**

Add imports (ASCII-sorted into the existing list): `androidx.compose.material.icons.Icons`, `androidx.compose.material.icons.filled.AutoAwesome`, `androidx.compose.material3.CircularProgressIndicator`, `androidx.compose.material3.Icon`, `dev.insight.app.ai.llmStatusLabel`.

State: after `var analysis by remember { mutableStateOf<Analysis?>(null) }` add

```kotlin
    var analyzing by remember { mutableStateOf(capture.text.isNotBlank()) }
    val llmState by app.llm.state.collectAsState()
```

In `LaunchedEffect(capture.text)`, set `analyzing = false` after `analysis = a` (and keep the early return when blank — `analyzing` is already false then).

Immediately before the `Spacer(Modifier.height(8.dp))` that precedes the `KINDS.forEach` row, insert:

```kotlin
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Default.AutoAwesome, null, tint = MaterialTheme.colorScheme.primary)
                Spacer(Modifier.width(8.dp))
                Text(
                    llmStatusLabel(analyzing, analysis?.source, llmState),
                    style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f),
                )
                if (analyzing) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
            }
```

- [ ] **Step 3: Build**

Run: `./gradlew :app:assembleDebug`
Expected: BUILD SUCCESSFUL.

- [ ] **Step 4: Commit**

```bash
git add app/src/main/java/dev/insight/app/ui/highlight/SaveSheet.kt app/src/main/java/dev/insight/app/ui/share/QuickSaveSheet.kt
git commit -m "feat: Gemini/offline/quota status line in both save sheets"
```

---

### Task 8: Export — `LibrarySnapshot`, `MarkdownExporter`, `JsonExporter` (pure)

**Files:**
- Create: `app/src/main/java/dev/insight/app/data/Export.kt`
- Modify: `app/src/main/java/dev/insight/app/data/Daos.kt` (add two `all()` queries)
- Modify: `app/src/main/java/dev/insight/app/data/Repository.kt` (add `snapshot()`)
- Test: `app/src/test/java/dev/insight/app/ExportTest.kt`

**Interfaces:**
- Produces:

```kotlin
data class LibrarySnapshot(val sources: List<SourceEntity>, val clips: List<ClipEntity>, val folders: List<FolderEntity>, val memberships: List<ClipFolderEntity>)
object MarkdownExporter {
    fun render(s: LibrarySnapshot, zone: ZoneId = ZoneId.systemDefault()): String
    fun renderFolder(s: LibrarySnapshot, folderId: Long, zone: ZoneId = ZoneId.systemDefault()): String
}
@Serializable data class LibraryExport(version: Int, exportedAt: Long, appVersion: String, sources: List<ExportSource>, clips: List<ExportClip>, folders: List<ExportFolder>, memberships: List<ExportMembership>)
object JsonExporter {
    fun toExport(s: LibrarySnapshot, exportedAt: Long, appVersion: String): LibraryExport
    fun render(e: LibraryExport): String
    fun parse(json: String): LibraryExport   // throws IllegalArgumentException on garbage
}
// DAOs: FolderDao.all(): List<FolderEntity>; ClipFolderDao.all(): List<ClipFolderEntity>
// Repository.snapshot(): LibrarySnapshot
```

- [ ] **Step 1: Write the failing tests**

```kotlin
package dev.insight.app

import dev.insight.app.data.ClipEntity
import dev.insight.app.data.ClipFolderEntity
import dev.insight.app.data.FolderEntity
import dev.insight.app.data.JsonExporter
import dev.insight.app.data.LibrarySnapshot
import dev.insight.app.data.MarkdownExporter
import dev.insight.app.data.SourceEntity
import java.time.ZoneOffset
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExportTest {
    // 2026-08-23T10:00:00Z
    private val t = 1787479200000L
    private val snapshot = LibrarySnapshot(
        sources = listOf(SourceEntity(id = 1, kind = "book", title = "Meditations", author = "Marcus Aurelius", createdAt = t)),
        clips = listOf(
            ClipEntity(id = 10, sourceId = 1, text = "Begin each day\nexpecting difficulty.", tags = "stoicism,anger", note = "morning", embedding = byteArrayOf(1, 2), createdAt = t),
            ClipEntity(id = 11, sourceId = null, text = "Unfiled thought", createdAt = t),
        ),
        folders = listOf(FolderEntity(id = 5, name = "Stoicism", createdAt = t)),
        memberships = listOf(ClipFolderEntity(clipId = 10, folderId = 5, addedAt = t)),
    )

    @Test fun markdownGroupsByFolderThenSource() {
        val md = MarkdownExporter.render(snapshot, ZoneOffset.UTC)
        val folderIdx = md.indexOf("## Stoicism")
        val sourceIdx = md.indexOf("### Meditations — Marcus Aurelius")
        val quoteIdx = md.indexOf("> Begin each day\n> expecting difficulty.")
        assertTrue(folderIdx in 0 until sourceIdx)
        assertTrue(sourceIdx < quoteIdx)
        assertTrue(md.contains("Tags: stoicism, anger"))
        assertTrue(md.contains("Note: morning"))
        assertTrue(md.contains("2026-08-23"))
        assertTrue(md.contains("## Unfiled"))
        assertTrue(md.contains("> Unfiled thought"))
    }

    @Test fun markdownFolderOnlyContainsThatFolder() {
        val md = MarkdownExporter.renderFolder(snapshot, 5, ZoneOffset.UTC)
        assertTrue(md.startsWith("# Stoicism"))
        assertTrue(md.contains("> Begin each day"))
        assertFalse(md.contains("Unfiled thought"))
    }

    @Test fun jsonRoundTripsWithoutEmbeddings() {
        val export = JsonExporter.toExport(snapshot, exportedAt = t, appVersion = "0.2.0")
        val json = JsonExporter.render(export)
        assertFalse(json.contains("embedding"))
        val back = JsonExporter.parse(json)
        assertEquals(1, back.version)
        assertEquals(listOf("Meditations"), back.sources.map { it.title })
        assertEquals(listOf(listOf("stoicism", "anger"), emptyList()), back.clips.map { it.tags })
        assertEquals(10L to 5L, back.memberships.single().let { it.clipId to it.folderId })
    }

    @Test(expected = IllegalArgumentException::class)
    fun parseRejectsGarbage() {
        JsonExporter.parse("{not json")
    }

    @Test(expected = IllegalArgumentException::class)
    fun parseRejectsWrongShape() {
        JsonExporter.parse("""{"hello":"world"}""")
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.ExportTest'`
Expected: compile error (unresolved `LibrarySnapshot`, `MarkdownExporter`, `JsonExporter`).

- [ ] **Step 3: Write `Export.kt`**

```kotlin
package dev.insight.app.data

import java.time.Instant
import java.time.ZoneId
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/** Everything the user owns, as stored — the input to both exporters and to import planning. */
data class LibrarySnapshot(
    val sources: List<SourceEntity>,
    val clips: List<ClipEntity>,
    val folders: List<FolderEntity>,
    val memberships: List<ClipFolderEntity>,
)

/** Markdown: folders → sources → clips as blockquotes. Clips in no folder go under "Unfiled". */
object MarkdownExporter {
    fun render(s: LibrarySnapshot, zone: ZoneId = ZoneId.systemDefault()): String = buildString {
        appendLine("# Insight library")
        appendLine()
        val byFolder = s.memberships.groupBy({ it.folderId }, { it.clipId })
        val filed = s.memberships.map { it.clipId }.toSet()
        for (folder in s.folders.sortedBy { it.name.lowercase() }) {
            val ids = byFolder[folder.id].orEmpty().toSet()
            if (ids.isEmpty()) continue
            appendLine("## ${folder.name}")
            appendLine()
            appendSources(s, s.clips.filter { it.id in ids }, zone)
        }
        val unfiled = s.clips.filter { it.id !in filed }
        if (unfiled.isNotEmpty()) {
            appendLine("## Unfiled")
            appendLine()
            appendSources(s, unfiled, zone)
        }
    }

    fun renderFolder(s: LibrarySnapshot, folderId: Long, zone: ZoneId = ZoneId.systemDefault()): String = buildString {
        val folder = s.folders.firstOrNull { it.id == folderId } ?: return@buildString
        val ids = s.memberships.filter { it.folderId == folderId }.map { it.clipId }.toSet()
        appendLine("# ${folder.name}")
        appendLine()
        appendSources(s, s.clips.filter { it.id in ids }, zone)
    }

    private fun StringBuilder.appendSources(s: LibrarySnapshot, clips: List<ClipEntity>, zone: ZoneId) {
        val sourcesById = s.sources.associateBy { it.id }
        val grouped = clips.groupBy { it.sourceId }
        val orderedKeys = grouped.keys.sortedWith(compareBy(nullsLast()) { id -> sourcesById[id]?.title?.lowercase() })
        for (key in orderedKeys) {
            val src = key?.let { sourcesById[it] }
            val heading = when {
                src == null -> "Unknown source"
                src.author.isNotBlank() -> "${src.title} — ${src.author}"
                else -> src.title
            }
            appendLine("### $heading")
            appendLine()
            for (c in grouped.getValue(key).sortedBy { it.createdAt }) appendClip(c, zone)
        }
    }

    private fun StringBuilder.appendClip(c: ClipEntity, zone: ZoneId) {
        c.text.trim().lines().forEach { appendLine("> $it") }
        val meta = buildList {
            if (c.tagList.isNotEmpty()) add("Tags: " + c.tagList.joinToString(", "))
            if (c.note.isNotBlank()) add("Note: " + c.note.trim())
            add(Instant.ofEpochMilli(c.createdAt).atZone(zone).toLocalDate().toString())
        }
        appendLine()
        appendLine(meta.joinToString(" · "))
        appendLine()
    }
}

@Serializable data class ExportSource(val id: Long, val kind: String, val title: String, val author: String, val url: String?, val createdAt: Long)
@Serializable data class ExportClip(
    val id: Long, val sourceId: Long?, val text: String, val pageContext: String, val summary: String,
    val chapter: String, val kind: String, val note: String, val tags: List<String>, val url: String?, val createdAt: Long,
)
@Serializable data class ExportFolder(val id: Long, val name: String, val createdAt: Long)
@Serializable data class ExportMembership(val clipId: Long, val folderId: Long, val addedAt: Long)

/** On-disk JSON shape. Embeddings are deliberately absent — they are recomputed on import. */
@Serializable
data class LibraryExport(
    val version: Int = 1,
    val exportedAt: Long,
    val appVersion: String,
    val sources: List<ExportSource>,
    val clips: List<ExportClip>,
    val folders: List<ExportFolder>,
    val memberships: List<ExportMembership>,
)

object JsonExporter {
    private val json = Json { prettyPrint = true; ignoreUnknownKeys = true; encodeDefaults = true }

    fun toExport(s: LibrarySnapshot, exportedAt: Long, appVersion: String) = LibraryExport(
        exportedAt = exportedAt,
        appVersion = appVersion,
        sources = s.sources.map { ExportSource(it.id, it.kind, it.title, it.author, it.url, it.createdAt) },
        clips = s.clips.map {
            ExportClip(it.id, it.sourceId, it.text, it.pageContext, it.summary, it.chapter, it.kind, it.note, it.tagList, it.url, it.createdAt)
        },
        folders = s.folders.map { ExportFolder(it.id, it.name, it.createdAt) },
        memberships = s.memberships.map { ExportMembership(it.clipId, it.folderId, it.addedAt) },
    )

    fun render(e: LibraryExport): String = json.encodeToString(LibraryExport.serializer(), e)

    /** @throws IllegalArgumentException when the text is not a LibraryExport. */
    fun parse(text: String): LibraryExport = try {
        json.decodeFromString(LibraryExport.serializer(), text)
    } catch (e: SerializationException) {
        throw IllegalArgumentException("Not an Insight export: ${e.message}", e)
    }
}
```

- [ ] **Step 4: DAO + Repository additions**

`Daos.kt` — in `FolderDao` add `@Query("SELECT * FROM folders ORDER BY name") suspend fun all(): List<FolderEntity>`; in `ClipFolderDao` add `@Query("SELECT * FROM clip_folders") suspend fun all(): List<ClipFolderEntity>`.

`Repository.kt` — under `// ---------- persistence ----------` add:

```kotlin
    suspend fun snapshot(): LibrarySnapshot = withContext(Dispatchers.IO) {
        LibrarySnapshot(db.sources().all(), db.clips().all(), db.folders().all(), db.clipFolders().all())
    }
```

- [ ] **Step 5: Run tests**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.ExportTest'`
Expected: PASS (5 tests).

- [ ] **Step 6: Commit**

```bash
git add app/src/main/java/dev/insight/app/data/Export.kt app/src/main/java/dev/insight/app/data/Daos.kt app/src/main/java/dev/insight/app/data/Repository.kt app/src/test/java/dev/insight/app/ExportTest.kt
git commit -m "feat: Markdown + JSON library export (pure) and Repository.snapshot()"
```

---

### Task 9: Import — pure `ImportPlanner` + `Repository.importLibrary`

**Files:**
- Create: `app/src/main/java/dev/insight/app/data/Import.kt`
- Modify: `app/src/main/java/dev/insight/app/data/Repository.kt`
- Test: `app/src/test/java/dev/insight/app/ImportPlannerTest.kt`

**Interfaces:**
- Consumes: `LibrarySnapshot`, `LibraryExport`, `JsonExporter.parse` (Task 8); `matchesSource` (existing, `Repository.kt` top-level internal fun).
- Produces:

```kotlin
sealed interface Ref { data class Existing(val id: Long) : Ref; data class New(val index: Int) : Ref }
fun Ref.resolve(newIds: List<Long>): Long
data class PlannedClip(val clip: ClipEntity /* id=0, sourceId=null, embedding=null */, val source: Ref?)
data class PlannedMembership(val clip: Ref, val folder: Ref, val addedAt: Long)
data class ImportPlan(val newSources: List<SourceEntity>, val newFolders: List<FolderEntity>, val newClips: List<PlannedClip>, val memberships: List<PlannedMembership>, val skippedDuplicates: Int)
object ImportPlanner { fun plan(existing: LibrarySnapshot, incoming: LibraryExport): ImportPlan }
data class ImportResult(val added: Int, val skipped: Int)
suspend fun Repository.importLibrary(json: String): ImportResult   // member, throws IllegalArgumentException on bad JSON
```

- [ ] **Step 1: Write the failing tests**

```kotlin
package dev.insight.app

import dev.insight.app.data.ClipEntity
import dev.insight.app.data.ClipFolderEntity
import dev.insight.app.data.ExportClip
import dev.insight.app.data.ExportFolder
import dev.insight.app.data.ExportMembership
import dev.insight.app.data.ExportSource
import dev.insight.app.data.FolderEntity
import dev.insight.app.data.ImportPlanner
import dev.insight.app.data.LibraryExport
import dev.insight.app.data.LibrarySnapshot
import dev.insight.app.data.Ref
import dev.insight.app.data.SourceEntity
import org.junit.Assert.assertEquals
import org.junit.Test

class ImportPlannerTest {
    private fun clip(id: Long, sourceId: Long?, text: String) =
        ExportClip(id, sourceId, text, "", "", "", "quote", "", listOf("t"), null, 1L)

    private val existing = LibrarySnapshot(
        sources = listOf(SourceEntity(id = 1, kind = "book", title = "Meditations", author = "Marcus Aurelius")),
        clips = listOf(ClipEntity(id = 10, sourceId = 1, text = "Already here")),
        folders = listOf(FolderEntity(id = 5, name = "Stoicism")),
        memberships = listOf(ClipFolderEntity(10, 5)),
    )

    private fun export(vararg clips: ExportClip, sources: List<ExportSource> = emptyList(), folders: List<ExportFolder> = emptyList(), memberships: List<ExportMembership> = emptyList()) =
        LibraryExport(exportedAt = 0L, appVersion = "t", sources = sources, clips = clips.toList(), folders = folders, memberships = memberships)

    @Test fun skipsExactTextDuplicatesAndCountsThem() {
        val plan = ImportPlanner.plan(existing, export(clip(100, null, "  Already here "), clip(101, null, "Brand new")))
        assertEquals(listOf("Brand new"), plan.newClips.map { it.clip.text })
        assertEquals(1, plan.skippedDuplicates)
    }

    @Test fun matchesExistingSourceByKindTitleAuthor() {
        val plan = ImportPlanner.plan(
            existing,
            export(clip(100, 77, "Fresh"), sources = listOf(ExportSource(77, "book", "meditations", "Marcus Aurelius", null, 1L))),
        )
        assertEquals(emptyList<SourceEntity>(), plan.newSources)
        assertEquals(Ref.Existing(1), plan.newClips.single().source)
    }

    @Test fun createsUnknownSourceOnceAndRefsIt() {
        val plan = ImportPlanner.plan(
            existing,
            export(clip(100, 78, "A"), clip(101, 78, "B"), sources = listOf(ExportSource(78, "tweet", "X", "@naval", null, 1L))),
        )
        assertEquals(listOf("@naval"), plan.newSources.map { it.author })
        assertEquals(listOf(Ref.New(0), Ref.New(0)), plan.newClips.map { it.source })
    }

    @Test fun matchesFolderByNameCaseInsensitiveAndRemapsMemberships() {
        val plan = ImportPlanner.plan(
            existing,
            export(
                clip(100, null, "Fresh"),
                folders = listOf(ExportFolder(9, "stoicism", 1L), ExportFolder(8, "Habits", 1L)),
                memberships = listOf(ExportMembership(100, 9, 1L), ExportMembership(100, 8, 1L)),
            ),
        )
        assertEquals(listOf("Habits"), plan.newFolders.map { it.name })
        assertEquals(setOf(Ref.Existing(5), Ref.New(0)), plan.memberships.map { it.folder }.toSet())
        assertEquals(setOf(Ref.New(0)), plan.memberships.map { it.clip }.toSet())
    }

    @Test fun duplicateClipMembershipsAttachToExistingClip() {
        val plan = ImportPlanner.plan(
            existing,
            export(
                clip(100, null, "Already here"),
                folders = listOf(ExportFolder(8, "Habits", 1L)),
                memberships = listOf(ExportMembership(100, 8, 1L)),
            ),
        )
        assertEquals(Ref.Existing(10), plan.memberships.single().clip)
    }

    @Test fun dedupesWithinIncoming() {
        val plan = ImportPlanner.plan(existing, export(clip(100, null, "Twice"), clip(101, null, "Twice")))
        assertEquals(1, plan.newClips.size)
        assertEquals(1, plan.skippedDuplicates)
    }

    @Test fun resolveRefs() {
        assertEquals(42L, Ref.Existing(42).resolve(listOf(7L)))
        assertEquals(7L, Ref.New(0).resolve(listOf(7L)))
    }
}
```

- [ ] **Step 2: Run to verify failure**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.ImportPlannerTest'`
Expected: compile error (unresolved `ImportPlanner`, `Ref`).

- [ ] **Step 3: Write `Import.kt`**

```kotlin
package dev.insight.app.data

/** Where an imported row lands: an existing DB id, or the index of a row this plan will insert. */
sealed interface Ref {
    data class Existing(val id: Long) : Ref
    data class New(val index: Int) : Ref
}

fun Ref.resolve(newIds: List<Long>): Long = when (this) {
    is Ref.Existing -> id
    is Ref.New -> newIds[index]
}

data class PlannedClip(val clip: ClipEntity, val source: Ref?)
data class PlannedMembership(val clip: Ref, val folder: Ref, val addedAt: Long)

data class ImportPlan(
    val newSources: List<SourceEntity>,
    val newFolders: List<FolderEntity>,
    val newClips: List<PlannedClip>,
    val memberships: List<PlannedMembership>,
    val skippedDuplicates: Int,
)

/**
 * Pure merge planning: sources matched via [matchesSource] (kind + author/title), folders by name
 * (case-insensitive), clips deduplicated by exact trimmed text against the library and within the
 * import. Nothing here touches the database.
 */
object ImportPlanner {
    fun plan(existing: LibrarySnapshot, incoming: LibraryExport): ImportPlan {
        // Sources
        val newSources = ArrayList<SourceEntity>()
        val sourceRef = HashMap<Long, Ref>()
        for (s in incoming.sources) {
            val title = s.title.trim(); val author = s.author.trim()
            val hit = existing.sources.firstOrNull { it.kind == s.kind && matchesSource(it, s.kind, title, author) }
            if (hit != null) { sourceRef[s.id] = Ref.Existing(hit.id); continue }
            val planned = newSources.indexOfFirst { it.kind == s.kind && matchesSource(it, s.kind, title, author) }
            if (planned >= 0) { sourceRef[s.id] = Ref.New(planned); continue }
            newSources += SourceEntity(kind = s.kind, title = title, author = author, url = s.url, createdAt = s.createdAt)
            sourceRef[s.id] = Ref.New(newSources.lastIndex)
        }
        // Folders
        val newFolders = ArrayList<FolderEntity>()
        val folderRef = HashMap<Long, Ref>()
        for (f in incoming.folders) {
            val name = normalizeFolderName(f.name) ?: continue
            val hit = existing.folders.firstOrNull { it.name.equals(name, ignoreCase = true) }
            if (hit != null) { folderRef[f.id] = Ref.Existing(hit.id); continue }
            val planned = newFolders.indexOfFirst { it.name.equals(name, ignoreCase = true) }
            if (planned >= 0) { folderRef[f.id] = Ref.New(planned); continue }
            newFolders += FolderEntity(name = name, createdAt = f.createdAt)
            folderRef[f.id] = Ref.New(newFolders.lastIndex)
        }
        // Clips
        val existingByText = existing.clips.associateBy { it.text.trim() }
        val plannedByText = HashMap<String, Int>()
        val newClips = ArrayList<PlannedClip>()
        val clipRef = HashMap<Long, Ref>()
        var skipped = 0
        for (c in incoming.clips) {
            val text = c.text.trim()
            if (text.isEmpty()) { skipped++; continue }
            existingByText[text]?.let { clipRef[c.id] = Ref.Existing(it.id); skipped++; return@let }
            if (c.id in clipRef) continue
            plannedByText[text]?.let { clipRef[c.id] = Ref.New(it); skipped++; return@let }
            if (c.id in clipRef) continue
            newClips += PlannedClip(
                ClipEntity(
                    text = text, pageContext = c.pageContext, summary = c.summary, chapter = c.chapter,
                    kind = c.kind, note = c.note, tags = c.tags.joinToString(","), url = c.url, createdAt = c.createdAt,
                ),
                source = c.sourceId?.let { sourceRef[it] },
            )
            plannedByText[text] = newClips.lastIndex
            clipRef[c.id] = Ref.New(newClips.lastIndex)
        }
        // Memberships — only for clips/folders we could resolve
        val memberships = incoming.memberships.mapNotNull { m ->
            val clip = clipRef[m.clipId] ?: return@mapNotNull null
            val folder = folderRef[m.folderId] ?: return@mapNotNull null
            PlannedMembership(clip, folder, m.addedAt)
        }.distinct()
        return ImportPlan(newSources, newFolders, newClips, memberships, skipped)
    }
}

data class ImportResult(val added: Int, val skipped: Int)
```

- [ ] **Step 4: `Repository.importLibrary`**

Add `import androidx.room.withTransaction` to `Repository.kt` and, after `snapshot()`:

```kotlin
    /**
     * Merge a JSON export into the library. Validates the whole file first, embeds new clips,
     * then writes everything in one transaction.
     *
     * @throws IllegalArgumentException when [json] is not an Insight export
     */
    suspend fun importLibrary(json: String): ImportResult = withContext(Dispatchers.IO) {
        val incoming = JsonExporter.parse(json)
        val plan = ImportPlanner.plan(snapshot(), incoming)
        val embeddings = plan.newClips.map { Vectors.toBytes(embedder.embed(it.clip.text)) }
        db.withTransaction {
            val sourceIds = plan.newSources.map { db.sources().insert(it) }
            val folderIds = plan.newFolders.map { db.folders().insert(it) }
            val clipIds = plan.newClips.mapIndexed { i, p ->
                db.clips().insert(p.clip.copy(sourceId = p.source?.resolve(sourceIds), embedding = embeddings[i]))
            }
            plan.memberships.forEach { m ->
                db.clipFolders().add(ClipFolderEntity(m.clip.resolve(clipIds), m.folder.resolve(folderIds), m.addedAt))
            }
        }
        ImportResult(added = plan.newClips.size, skipped = plan.skippedDuplicates)
    }
```

- [ ] **Step 5: Run tests + build**

Run: `./gradlew :app:testDebugUnitTest --tests 'dev.insight.app.ImportPlannerTest' :app:assembleDebug`
Expected: 7 tests PASS, BUILD SUCCESSFUL.

- [ ] **Step 6: Commit**

```bash
git add app/src/main/java/dev/insight/app/data/Import.kt app/src/main/java/dev/insight/app/data/Repository.kt app/src/test/java/dev/insight/app/ImportPlannerTest.kt
git commit -m "feat: JSON import — pure merge planner + transactional Repository.importLibrary"
```

---

### Task 10: Settings screen (usage, export, import) + folder export

**Files:**
- Modify: `app/src/main/java/dev/insight/app/ui/settings/SettingsScreen.kt`
- Modify: `app/src/main/java/dev/insight/app/ui/library/FolderScreen.kt`

**Interfaces:**
- Consumes: `app.repo.snapshot()`, `MarkdownExporter.render/renderFolder`, `JsonExporter.toExport/render`, `app.repo.importLibrary`, `ImportResult`, `app.llm.usage`, `BuildConfig.VERSION_NAME`.

- [ ] **Step 1: Full `SettingsScreen.kt`**

```kotlin
package dev.insight.app.ui.settings

import android.net.Uri
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import dev.insight.app.BuildConfig
import dev.insight.app.InsightApp
import dev.insight.app.data.JsonExporter
import dev.insight.app.data.MarkdownExporter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

const val PRIVACY_LINE = "Only the highlighted passage (plus page context for book recognition) is sent to Google's Gemini to organise it; your library stays on your phone."

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(onBack: () -> Unit) {
    val ctx = LocalContext.current
    val app = InsightApp.from(ctx)
    val scope = rememberCoroutineScope()
    val usage by app.llm.usage.collectAsState()
    var busy by remember { mutableStateOf(false) }

    fun write(uri: Uri?, produce: suspend () -> String) {
        uri ?: return
        busy = true
        scope.launch {
            val result = runCatching {
                val text = produce()
                withContext(Dispatchers.IO) {
                    ctx.contentResolver.openOutputStream(uri, "wt")!!.bufferedWriter().use { it.write(text) }
                }
            }
            busy = false
            Toast.makeText(ctx, if (result.isSuccess) "Exported" else "Export failed: ${result.exceptionOrNull()?.message}", Toast.LENGTH_LONG).show()
        }
    }

    val exportMd = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { uri ->
        write(uri) { MarkdownExporter.render(app.repo.snapshot()) }
    }
    val exportJson = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        write(uri) { JsonExporter.render(JsonExporter.toExport(app.repo.snapshot(), System.currentTimeMillis(), BuildConfig.VERSION_NAME)) }
    }
    val importJson = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        busy = true
        scope.launch {
            val result = runCatching {
                val text = withContext(Dispatchers.IO) { ctx.contentResolver.openInputStream(uri)!!.bufferedReader().use { it.readText() } }
                app.repo.importLibrary(text)
            }
            busy = false
            val msg = result.fold(
                onSuccess = { "Imported ${it.added} highlights (${it.skipped} already in your library)" },
                onFailure = { if (it is IllegalArgumentException) "That file is not an Insight export" else "Import failed: ${it.message}" },
            )
            Toast.makeText(ctx, msg, Toast.LENGTH_LONG).show()
        }
    }

    Scaffold(topBar = {
        TopAppBar(
            title = { Text("Settings") },
            navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back") } },
        )
    }) { pad ->
        Column(Modifier.fillMaxSize().padding(pad).verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 8.dp)) {
            Text("AI organisation", style = MaterialTheme.typography.titleMedium)
            Text("${usage.used} of ${usage.limit} AI calls used today", style = MaterialTheme.typography.bodyMedium)
            Text(PRIVACY_LINE, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 4.dp))
            Spacer(Modifier.height(16.dp))
            HorizontalDivider()
            Spacer(Modifier.height(16.dp))
            Text("Your library", style = MaterialTheme.typography.titleMedium)
            Text("Take your notes anywhere. Markdown for reading, JSON for moving to another phone.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(8.dp))
            OutlinedButton(enabled = !busy, onClick = { exportMd.launch("insight-library.md") }, modifier = Modifier.fillMaxWidth()) { Text("Export library (Markdown)") }
            OutlinedButton(enabled = !busy, onClick = { exportJson.launch("insight-library.json") }, modifier = Modifier.fillMaxWidth()) { Text("Export library (JSON)") }
            OutlinedButton(enabled = !busy, onClick = { importJson.launch(arrayOf("application/json", "text/plain", "*/*")) }, modifier = Modifier.fillMaxWidth()) { Text("Import JSON") }
        }
    }
}
```

- [ ] **Step 2: `FolderScreen.kt` — "Export folder as Markdown" overflow item**

Add imports (ASCII-sorted into the list): `android.widget.Toast`, `androidx.activity.compose.rememberLauncherForActivityResult`, `androidx.activity.result.contract.ActivityResultContracts`, `dev.insight.app.data.MarkdownExporter`, `kotlinx.coroutines.Dispatchers`, `kotlinx.coroutines.withContext`.

Inside `FolderScreen`, after the existing `val scope = rememberCoroutineScope()` / `val ctx = LocalContext.current` lines (add `val ctx = LocalContext.current` if the file only has `LocalContext.current` inline), add:

```kotlin
    val exportFolder = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("text/markdown")) { uri ->
        uri ?: return@rememberLauncherForActivityResult
        scope.launch {
            val ok = runCatching {
                val text = MarkdownExporter.renderFolder(app.repo.snapshot(), folderId)
                withContext(Dispatchers.IO) { ctx.contentResolver.openOutputStream(uri, "wt")!!.bufferedWriter().use { it.write(text) } }
            }.isSuccess
            Toast.makeText(ctx, if (ok) "Exported" else "Export failed", Toast.LENGTH_SHORT).show()
        }
    }
```

In the `DropdownMenu`, after the `Rename` item add:

```kotlin
                        DropdownMenuItem(text = { Text("Export folder as Markdown") }, onClick = {
                            menuOpen = false
                            exportFolder.launch("${folder?.name ?: "folder"}.md")
                        })
```

(`folder` is whatever local holds the `FolderEntity`/name in that screen — check the existing `title = { Text(...) }` of the TopAppBar and reuse the same value.)

- [ ] **Step 3: Build and install**

Run: `./gradlew :app:assembleDebug && adb install -r app/build/outputs/apk/debug/app-debug.apk`
Expected: installs. Manually: Settings → Export (Markdown), Export (JSON), Import the JSON back → toast "Imported 0 highlights (N already in your library)". Folder → ⋮ → Export folder as Markdown writes a file.

- [ ] **Step 4: Commit**

```bash
git add app/src/main/java/dev/insight/app/ui/settings/SettingsScreen.kt app/src/main/java/dev/insight/app/ui/library/FolderScreen.kt
git commit -m "feat: Settings — usage counter, export Markdown/JSON, import JSON; export folder as Markdown"
```

---

### Task 11: Docs, manifest comment, CLAUDE.md, manual verification

**Files:**
- Modify: `README.md`
- Modify: `CLAUDE.md` (untracked local file — edit in place; commit only if the user tracks it)
- Modify: `app/src/main/AndroidManifest.xml` (already done in Task 1; verify)

- [ ] **Step 1: README**

- Line 6: replace "Everything — OCR, the language model, embeddings, search — runs **on-device**. No account, no cloud." with: "OCR, embeddings, search and storage run **on-device**. Organising a highlight (tags, summary, book recognition, Ask) uses **Gemini via Firebase AI Logic** with a free daily quota; offline or over quota, the app organises locally with heuristics. Only the highlighted passage (plus page context for book recognition) is sent to Google's Gemini to organise it; your library stays on your phone."
- Table row "Recognise the book, tag, summarise, classify": replace the "On-device LLM via MediaPipe …" cell with "**Gemini (Firebase AI Logic)**, JSON mode; Remote-Config-driven model/temperature/quota (defaults `gemini-2.5-flash`, 0.2, 30/day)" and keep "Falls back to heuristics" wording → "…if offline, over quota, or on error".
- Replace the whole "## Installing an on-device LLM" section (through the "64-bit only" line) with:

```markdown
## Firebase setup (one-time, per machine)

Create a Firebase project → add Android app `dev.insight.app` (debug + release SHA-256) →
download `google-services.json` into `app/` (git-ignored) → enable **Anonymous** sign-in →
enable **Firebase AI Logic** (Gemini Developer API) → Remote Config keys `llm_model`,
`llm_daily_quota`, `llm_temperature` → **App Check**: Play Integrity for release; for the
emulator/debug builds copy the debug token from logcat into the console.

No sign-in UI: an anonymous Firebase user is created silently on first launch. The daily
quota is counted per anonymous UID on the device and resets at local midnight.

## Export / import

Settings → **Export library** as Markdown (folders → sources → blockquotes) or JSON
(sources, clips, folders, memberships — no embeddings). **Import JSON** merges: duplicate
highlights (exact text) are skipped, sources and folders are matched by name. Each folder's
⋮ menu has **Export folder as Markdown**. Moving phones: Android Auto Backup / device
transfer, or Export → Import.
```

- Layout section: `ai/  CloudLlm (Gemini via Firebase AI Logic) · FirebaseSession (anon auth, Remote Config) · Quota · Embedder (USE) · Prompts + Heuristics`; `ui/ … settings/` replaces `models/`.
- Notes: replace the "model size" bullet with "Book recognition quality depends on the page carrying running heads / chapter titles; the user can always correct the title."

- [ ] **Step 2: CLAUDE.md**

- Project paragraph: "…an on-device LLM tags/summarises…" → "Gemini (Firebase AI Logic) tags/summarises/identifies the book, with heuristic fallback".
- Replace "**Everything runs on-device.** No accounts, no network calls other than optional model downloads from Hugging Face. Do not introduce cloud inference, telemetry, or analytics." with "**Storage, OCR, embeddings and search are on-device.** The only network use is Gemini via Firebase AI Logic (passage + page context only), anonymous Firebase auth, Remote Config and App Check. No telemetry or analytics."
- Layout: `ai/  CloudLlm (Firebase AI Logic) · FirebaseSession · Quota · LlmGateway · Embedder (USE tflite) · Prompts (+heuristic fallbacks)`; routes list: `MODELS` → `SETTINGS`; add `ui/settings/`.
- Conventions: "**64-bit only.**" bullet → "`noCompress += "tflite"` keeps the bundled USE model memory-mappable; `abiFilters` were dropped with the on-device LLM." "Graceful degradation" bullet: "…when no model is installed" → "…when offline, over quota, or Gemini errors". Add bullet: "`google-services.json` is machine-local and git-ignored; the build needs it."
- Build & test: note `./gradlew :app:assembleDebug` requires `app/google-services.json`.

- [ ] **Step 3: Manual verification (emulator with real Firebase project + debug App Check token)**

Run `adb logcat -s FirebaseSession CloudLlm Repository DebugAppCheckProvider` alongside:
1. Fresh install → logcat shows no sign-in error; Firebase console → Authentication lists a new anonymous user.
2. Capture a page → save sheet shows "Organising with Gemini…" then "Organised"; title/tags filled. Settings counter reads "1 of 30 AI calls used today".
3. Share text from another app → QuickSaveSheet shows the same status line; tags filled.
4. Ask your library → answer with citations.
5. Set Remote Config `llm_daily_quota=2`, relaunch, save twice more → next save shows "Daily limit reached — organised locally (resets at midnight)"; Ask shows the quota message + highlights. Reset the key afterwards.
6. Airplane mode → save shows "Offline — organised locally"; no quota increment; Ask shows the offline message.
7. Settings → Export Markdown + JSON; open them in Files. Uninstall, reinstall, Import JSON → sources/clips/folders restored; search works on imported clips (embeddings recomputed).
8. Corrupt the JSON file (delete a brace) → Import toast "That file is not an Insight export", library unchanged.
9. `./gradlew :app:testDebugUnitTest` → all green.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: cloud LLM via Firebase, quota, export/import; drop on-device LLM instructions"
```

Then open a PR `feature/cloud-llm` → `feature/folders` (or master once #1/#2 merge).

---

## Self-review notes

- Spec coverage: provider/SDK (T1, T5); on-device removal incl. abiFilters (T1, T6) and `Heuristics` kept (T6); anonymous auth (T4, T6); quota with Remote Config keys/defaults + DataStore + reinstall reset (T2, T3, T5); App Check debug/release (T4); privacy line (T6 skeleton, T10, T11); Export Markdown/JSON + folder export (T8, T10); Import merge/dedupe/transactional (T9, T10); phone-switch story (T11 README); UX status lines (T7), Ask fallbacks with reason (T6), Settings counter (T10), first-launch background sign-in (T6); error-handling table (T5/T6/T9/T10); testing list — QuotaRules, settings mapping, exporters, import planner, existing PromptsTest (T2, T3, T8, T9); out-of-scope items untouched.
- Not in the spec but required: `ACCESS_NETWORK_STATE` permission (T1), one-time deletion of leftover `filesDir/models` (T6), `buildConfig = true` for the export header (T1/T10).
- The 64-bit `abiFilters` removal follows the spec; `Embedder` still loads MediaPipe `tasks-text`, whose AAR ABIs were not verified on this machine. After Task 1, check `unzip -l app/build/outputs/apk/debug/app-debug.apk | grep 'lib/'` — if only `arm64-v8a`/`x86_64` appear, Play will still only serve 64-bit devices (fine); if `armeabi-v7a` appears, smoke-test the embedder on a 32-bit emulator image or restore the filter.
